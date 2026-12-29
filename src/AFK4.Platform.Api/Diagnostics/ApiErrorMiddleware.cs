using System.Diagnostics;
using AFK4.Platform.Api.Data;
using AFK4.Shared.Contracts.Common;
using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace AFK4.Platform.Api.Diagnostics;

/// <summary>
/// Один ответ на любое необработанное исключение: <c>{ error, code, traceId }</c>. Раньше в Production
/// уходил пустой 500, и жалобу «не работает» было нечем связать со строкой журнала. Гонки, слишком длинные
/// и непригодные значения получают свой статус: это не сбой сервера, и совет «повторите позже» про них врёт.
/// </summary>
public sealed class ApiErrorMiddleware(
    RequestDelegate next,
    ILogger<ApiErrorMiddleware> logger,
    ServerErrorCounter serverErrors)
{
    public const string TraceIdHeader = "X-Trace-Id";

    public async Task InvokeAsync(HttpContext context)
    {
        var traceId = Activity.Current?.TraceId.ToHexString() ?? context.TraceIdentifier;
        context.Response.OnStarting(() =>
        {
            context.Response.Headers[TraceIdHeader] = traceId;
            return Task.CompletedTask;
        });

        try
        {
            await next(context);
        }
        catch (Exception exception) when (context.RequestAborted.IsCancellationRequested && exception is OperationCanceledException or IOException)
        {
            // Клиент ушёл сам: отвечать некому, и это не сбой сервера.
            if (!context.Response.HasStarted) context.Response.StatusCode = StatusCodes.Status499ClientClosedRequest;
        }
        catch (Exception exception) when (!context.Response.HasStarted)
        {
            var (status, code, field, maxLength) = Classify(exception);
            if (status >= 500)
            {
                serverErrors.Add();
                logger.LogError(exception, "Unhandled error in {Method} {Path}.", context.Request.Method, context.Request.Path);
            }
            else
            {
                logger.LogWarning(exception, "{Method} {Path} refused with {Status} {Code}.", context.Request.Method, context.Request.Path, status, code);
            }

            context.Response.Clear();
            context.Response.StatusCode = status;
            await context.Response.WriteAsJsonAsync(new ApiErrorBody(code, code, traceId, field, maxLength), context.RequestAborted);
        }
    }

    internal static (int Status, string Code, string? Field, int? MaxLength) Classify(Exception exception)
    {
        if (exception is FieldTooLongException tooLong)
        {
            return (StatusCodes.Status400BadRequest, CommonErrorCodeNames.TooLong, tooLong.Field, tooLong.MaxLength);
        }

        if (exception is BadHttpRequestException badRequest)
        {
            return (badRequest.StatusCode, CommonErrorCodeNames.InvalidRequest, null, null);
        }

        // Дата на краю календаря или длительность в миллиарды минут: арифметика дат отказывает сама.
        if (exception is ArgumentOutOfRangeException { TargetSite.DeclaringType: { } thrower }
            && (thrower == typeof(DateTime) || thrower == typeof(DateTimeOffset) || thrower == typeof(TimeSpan)))
        {
            return (StatusCodes.Status400BadRequest, CommonErrorCodeNames.InvalidRequest, null, null);
        }

        for (var current = exception; current is not null; current = current.InnerException)
        {
            if (current is DbUpdateConcurrencyException)
            {
                return Concurrent();
            }

            if (current is not PostgresException postgres)
            {
                continue;
            }

            switch (postgres.SqlState)
            {
                case PostgresErrorCodes.SerializationFailure:
                case PostgresErrorCodes.DeadlockDetected:
                case PostgresErrorCodes.UniqueViolation:
                    return Concurrent();
                case PostgresErrorCodes.StringDataRightTruncation:
                    return (StatusCodes.Status400BadRequest, CommonErrorCodeNames.TooLong, null, null);
                // Нулевой символ и прочее, чего в тексте базы не бывает.
                case PostgresErrorCodes.CharacterNotInRepertoire:
                case PostgresErrorCodes.UntranslatableCharacter:
                    return (StatusCodes.Status400BadRequest, CommonErrorCodeNames.InvalidRequest, null, null);
            }
        }

        return (StatusCodes.Status500InternalServerError, CommonErrorCodeNames.ServerError, null, null);

        static (int, string, string?, int?) Concurrent() =>
            (StatusCodes.Status409Conflict, CommonErrorCodeNames.ConcurrentChange, null, null);
    }

    private sealed record ApiErrorBody(string Error, string Code, string TraceId, string? Field, int? MaxLength);
}
