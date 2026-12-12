using System.Net;
using System.Text.Json;
using AFK4.Agent.Service.Enforcement;
using AFK4.Agent.Service.Network;
using AFK4.Shared.Contracts.Sessions;
using Microsoft.Extensions.Options;

namespace AFK4.Agent.Service;

/// <summary>
/// Приём офлайн-аренд от Панели по сети клуба. Подпись ключом ПК администратора и есть авторизация:
/// без него никто в сети ПК не откроет (проверяет <see cref="OfflineSeatCommands"/>). Порт открыт
/// в брандмауэре для локальной подсети при любом профиле сети (<see cref="ClubNetworkFirewall"/>).
/// </summary>
public sealed class OfflineLanListener(
    OfflineSeatCommands commands,
    IOptions<AgentOptions> options,
    ILogger<OfflineLanListener> logger,
    IClubNetworkFirewall? firewall = null,
    TimeSpan? requestTimeout = null) : BackgroundService
{
    internal const string FirewallRuleName = "AFK4.NET Agent (club network)";
    private const int MaxBodyBytes = 16 * 1024;

    /// <summary>Аренда — крошечный JSON: Панель, что молчит дольше, ушла или висит, ждать её незачем.</summary>
    private readonly TimeSpan requestDeadline = requestTimeout ?? TimeSpan.FromSeconds(15);
    private readonly TaskCompletionSource<bool> listening = new(TaskCreationOptions.RunContinuationsAsynchronously);

    /// <summary>
    /// Слушатель поднят (true) или не поднимется (false). Хост запускает <see cref="ExecuteAsync"/> в
    /// отдельной задаче, и до этого момента стучаться на порт бесполезно.
    /// </summary>
    public Task<bool> Listening => listening.Task;

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (!options.Value.IsConfigured || options.Value.OfflineLanPort <= 0)
        {
            listening.TrySetResult(false);
            return;
        }

        // Брандмауэр — только когда слушаем сеть клуба, а не одну петлю. Правило живёт, пока служба слушает:
        // служба встала — порт закрывается обратно.
        var rules = firewall ?? (OperatingSystem.IsWindows() ? SystemClubNetworkFirewall.Instance : null);
        var ruleOpened = rules is not null && options.Value.OfflineLanPrefixHost == "http://+";
        if (ruleOpened)
        {
            EnsureFirewallRule(rules!, options.Value.OfflineLanPort);
        }

        try
        {
            await ListenAsync(stoppingToken);
        }
        finally
        {
            if (ruleOpened) rules!.RemoveRule(FirewallRuleName);
        }
    }

    private async Task ListenAsync(CancellationToken stoppingToken)
    {
        using var listener = new HttpListener();
        listener.Prefixes.Add($"{options.Value.OfflineLanPrefixHost}:{options.Value.OfflineLanPort}/afk4/offline/");
        try
        {
            listener.Start();
        }
        catch (HttpListenerException exception)
        {
            logger.LogWarning("The club network listener did not start: {Reason}. Offline leases from the Panel will not arrive.", exception.Message);
            listening.TrySetResult(false);
            return;
        }

        listening.TrySetResult(true);

        using var stop = stoppingToken.Register(listener.Stop);
        while (!stoppingToken.IsCancellationRequested)
        {
            HttpListenerContext context;
            try
            {
                context = await listener.GetContextAsync();
            }
            catch (Exception) when (stoppingToken.IsCancellationRequested)
            {
                return;
            }
            catch (HttpListenerException exception)
            {
                logger.LogWarning("Club network listener failed: {Reason}", exception.Message);
                continue;
            }

            _ = HandleAsync(context, stoppingToken);
        }
    }

    public async Task HandleAsync(HttpListenerContext context, CancellationToken serviceToken)
    {
        var response = context.Response;
        var aborted = false;
        // Клиент из сети клуба, что присылает тело по байту или не читает ответ, не должен держать задачу вечно.
        using var deadline = CancellationTokenSource.CreateLinkedTokenSource(serviceToken);
        deadline.CancelAfter(requestDeadline);
        var cancellationToken = deadline.Token;
        // Чтение тела HttpListener не слушает токен отмены: по сроку рвём соединение, и чтение падает само.
        using var cut = cancellationToken.Register(response.Abort);
        try
        {
            if (context.Request.HttpMethod != "POST" || context.Request.Url?.AbsolutePath != OfflineLeaseSigning.AgentLeasePath)
            {
                await WriteAsync(response, HttpStatusCode.NotFound, commands.Refused("Unknown path.", OfflineSeatRefusalCodes.PcRefused), cancellationToken);
                return;
            }

            // Тело читается с потолком, а не по заголовку длины: клиент может слать его частями.
            var body = await ReadBoundedAsync(context.Request.InputStream, cancellationToken);
            SessionLeaseDto? lease;
            try
            {
                lease = body is null ? null : JsonSerializer.Deserialize(body, AgentJson.Default.SessionLeaseDto);
            }
            catch (JsonException)
            {
                lease = null;
            }

            if (lease is null)
            {
                await WriteAsync(response, HttpStatusCode.BadRequest, commands.Refused("The request is not a lease.", OfflineSeatRefusalCodes.LeaseInvalid), cancellationToken);
                return;
            }

            var result = await commands.ApplyAsync(lease, cancellationToken);
            await WriteAsync(response, result.Accepted ? HttpStatusCode.OK : HttpStatusCode.Conflict, result, cancellationToken);
        }
        catch (Exception) when (deadline.IsCancellationRequested && !serviceToken.IsCancellationRequested)
        {
            logger.LogWarning("Offline lease request timed out after {Seconds} s.", requestDeadline.TotalSeconds);
            aborted = true;
            response.Abort();
        }
        catch (Exception exception) when (!cancellationToken.IsCancellationRequested)
        {
            logger.LogWarning(exception, "Offline lease request failed.");
            try
            {
                await WriteAsync(response, HttpStatusCode.InternalServerError, commands.Refused("The PC failed to handle the lease.", OfflineSeatRefusalCodes.PcRefused), cancellationToken);
            }
            catch (Exception) when (!serviceToken.IsCancellationRequested)
            {
                // Ответить не вышло: Панель увидит оборванный ответ и скажет об этом сама.
            }
        }
        finally
        {
            if (!aborted) response.Close();
        }
    }

    // Тело есть всегда, даже у отказа: Панель разбирает ответ как JSON, и пустое тело роняло её разбор раньше,
    // чем она успевала показать причину.
    private static async Task WriteAsync(HttpListenerResponse response, HttpStatusCode status, OfflineSeatResponse body, CancellationToken cancellationToken)
    {
        response.StatusCode = (int)status;
        response.ContentType = "application/json";
        await JsonSerializer.SerializeAsync(response.OutputStream, body, AgentJson.Default.OfflineSeatResponse, cancellationToken);
    }

    private static async Task<byte[]?> ReadBoundedAsync(Stream input, CancellationToken cancellationToken)
    {
        using var buffer = new MemoryStream();
        var chunk = new byte[4096];
        int read;
        while ((read = await input.ReadAsync(chunk, cancellationToken)) > 0)
        {
            buffer.Write(chunk, 0, read);
            if (buffer.Length > MaxBodyBytes)
            {
                return null;
            }
        }

        return buffer.Length == 0 ? null : buffer.ToArray();
    }

    private void EnsureFirewallRule(IClubNetworkFirewall rules, int port)
    {
        if (!rules.EnsureRule(FirewallRuleName, port))
        {
            logger.LogWarning("Could not open TCP {Port} for the club network; the Panel may not reach this PC offline.", port);
        }
    }
}
