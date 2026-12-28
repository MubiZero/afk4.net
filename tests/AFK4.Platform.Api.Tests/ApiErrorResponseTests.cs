using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using AFK4.Platform.Api.Configuration;
using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Diagnostics;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.FileProviders;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging.Abstractions;

namespace AFK4.Platform.Api.Tests;

/// <summary>
/// Отказ приходит с кодом и номером запроса. Раньше сбой в Production был пустым 500, а негодное тело
/// ("null", null в обязательном поле, не объект) роняло обработчик вместо 400.
/// </summary>
public sealed class ApiErrorResponseTests
{
    private sealed class BrokenClock : TimeProvider
    {
        public bool Broken { get; set; }

        public override DateTimeOffset GetUtcNow() => Broken ? throw new InvalidOperationException("boom") : base.GetUtcNow();
    }

    [Fact]
    public async Task UnhandledFailure_AnswersWithCodeAndTraceId_AndIsCounted()
    {
        var clock = new BrokenClock();
        await using var factory = new PlatformApiFactory(extraServices: services =>
        {
            services.RemoveAll<TimeProvider>();
            services.AddSingleton<TimeProvider>(clock);
            services.AddSingleton(new ServerErrorCounter(TimeProvider.System));
        });
        using var client = factory.CreateClient();

        clock.Broken = true;
        var response = await client.GetAsync("/api/health");

        Assert.Equal(HttpStatusCode.InternalServerError, response.StatusCode);
        var body = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("server_error", body.GetProperty("code").GetString());
        Assert.Equal(response.Headers.GetValues("X-Trace-Id").Single(), body.GetProperty("traceId").GetString());
        Assert.DoesNotContain("boom", await response.Content.ReadAsStringAsync());
        Assert.Equal(1, factory.Services.GetRequiredService<ServerErrorCounter>().CountSince(DateTimeOffset.UtcNow.AddMinutes(-1)));
    }

    [Theory]
    [InlineData("/api/auth/staff/sign-in-by-login", "null")]
    [InlineData("/api/auth/staff/sign-in-by-login", """{"login":null,"password":"x"}""")]
    [InlineData("/api/auth/staff/sign-in-by-login", "[1]")]
    public async Task UnusableBody_Is400_NotServerError(string path, string json)
    {
        await using var factory = new PlatformApiFactory();
        using var client = factory.CreateClient();

        var response = await client.PostAsync(path, new StringContent(json, Encoding.UTF8, "application/json"));

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        var body = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("invalid_request", body.GetProperty("code").GetString());
        Assert.False(string.IsNullOrEmpty(body.GetProperty("traceId").GetString()));
    }

    [Theory]
    [InlineData("[1]")]
    [InlineData("""{"data":"x"}""")]
    [InlineData("""{"data":{"orderStatus":1}}""")]
    public async Task BankWebhook_WithUnexpectedShape_IsNotAServerError(string json)
    {
        await using var factory = new PlatformApiFactory();
        using var client = factory.CreateClient();

        var response = await client.PostAsync(
            "/api/public/payments/eskhata/webhook", new StringContent(json, Encoding.UTF8, "application/json"));

        Assert.True((int)response.StatusCode < 500, $"{(int)response.StatusCode}");
    }

    [Fact]
    public void RaceAndValueFailures_GetTheirOwnStatus()
    {
        Assert.Equal((409, "concurrent_change"), Short(new DbUpdateConcurrencyException("x")));
        Assert.Equal((400, "too_long"), Short(new FieldTooLongException("Name", 120)));
        Assert.Equal((400, "invalid_request"), Short(Record.Exception(() => DateTimeOffset.MaxValue.AddDays(1))!));
        Assert.Equal((500, "server_error"), Short(new ArgumentOutOfRangeException("index")));

        static (int, string) Short(Exception exception)
        {
            var (status, code, _, _) = ApiErrorMiddleware.Classify(exception);
            return (status, code);
        }
    }

    [Fact]
    public void Production_WithoutKeys_DoesNotStart_AndNamesThem()
    {
        var configuration = Settings(("ConnectionStrings:PlatformDatabase", "Host=db"));

        var failure = Assert.Throws<InvalidOperationException>(() =>
            StartupSettingsCheck.Run(configuration, new Env("Production"), NullLogger.Instance));

        Assert.Contains("Sessions:SigningPrivateKeyPem", failure.Message);
        Assert.Contains("Secrets:EncryptionKeyBase64", failure.Message);
        Assert.Contains("Sms:ApiToken", failure.Message);
        Assert.DoesNotContain("ConnectionStrings", failure.Message);
    }

    [Fact]
    public void CompleteSettings_Start_AndDevelopmentAndRestoreCheckMayStartWithoutThem()
    {
        using var key = System.Security.Cryptography.ECDsa.Create(System.Security.Cryptography.ECCurve.NamedCurves.nistP256);
        var complete = Settings(
            ("ConnectionStrings:PlatformDatabase", "Host=db"),
            ("Sessions:SigningPrivateKeyPem", key.ExportECPrivateKeyPem()),
            ("Secrets:EncryptionKeyBase64", Convert.ToBase64String(new byte[32])),
            ("Sms:ApiToken", "token"));

        StartupSettingsCheck.Run(complete, new Env("Staging"), NullLogger.Instance);
        StartupSettingsCheck.Run(Settings(), new Env("Development"), NullLogger.Instance);
        StartupSettingsCheck.Run(Settings(("Startup:AllowMissingSecrets", "true")), new Env("Production"), NullLogger.Instance);
    }

    private static IConfiguration Settings(params (string Key, string Value)[] pairs) =>
        new ConfigurationBuilder()
            .AddInMemoryCollection(pairs.Select(pair => new KeyValuePair<string, string?>(pair.Key, pair.Value)))
            .Build();

    private sealed class Env(string name) : IHostEnvironment
    {
        public string EnvironmentName { get; set; } = name;
        public string ApplicationName { get; set; } = "test";
        public string ContentRootPath { get; set; } = ".";
        public IFileProvider ContentRootFileProvider { get; set; } = new NullFileProvider();
    }
}
