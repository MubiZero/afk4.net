using System.Net.Http.Json;
using System.Text.Json;
using AFK4.Shared.Contracts.Devices;
using AFK4.Shared.Contracts.Players;
using Microsoft.Extensions.Options;

namespace AFK4.Agent.Service.LauncherSignIns;

/// <summary>Сервер хранит входы игроков в лаунчеры; агент только снимает и возвращает их.</summary>
public interface ILauncherSignInClient
{
    /// <summary>Что вернуть на ПК в начале этой сессии. Решает сервер: согласие игрока, разрешение клуба, владелец.</summary>
    Task<DeviceLauncherSignInsDto> GetAsync(Guid sessionId, CancellationToken cancellationToken);

    /// <summary>Отправить снятое после сессии. Отказ сервера (не тот владелец, игрок не согласен) — исключение.</summary>
    Task UploadAsync(CaptureDeviceLauncherSignInsRequest request, CancellationToken cancellationToken);
}

public sealed class HttpLauncherSignInClient(
    IHttpClientFactory httpClientFactory,
    IOptions<AgentOptions> options,
    IDeviceCredentialStore credentialStore) : ILauncherSignInClient
{
    public async Task<DeviceLauncherSignInsDto> GetAsync(Guid sessionId, CancellationToken cancellationToken)
    {
        var agentOptions = options.Value;
        using var message = Authorized(new HttpRequestMessage(
            HttpMethod.Get,
            LauncherSignInRoutes.Device(agentOptions.DeviceId, agentOptions.OrganizationId, agentOptions.BranchId, sessionId)));
        using var response = await Client().SendAsync(message, cancellationToken);
        response.EnsureSuccessStatusCode();
        return await response.Content.ReadFromJsonAsync(AgentJson.Default.DeviceLauncherSignInsDto, cancellationToken)
            ?? throw new JsonException("The platform returned an empty launcher sign-in answer.");
    }

    public async Task UploadAsync(CaptureDeviceLauncherSignInsRequest request, CancellationToken cancellationToken)
    {
        using var message = Authorized(new HttpRequestMessage(HttpMethod.Put, LauncherSignInRoutes.DeviceUpload(options.Value.DeviceId))
        {
            Content = JsonContent.Create(request, AgentJson.Default.CaptureDeviceLauncherSignInsRequest)
        });
        using var response = await Client().SendAsync(message, cancellationToken);
        response.EnsureSuccessStatusCode();
    }

    private HttpClient Client()
    {
        var client = httpClientFactory.CreateClient("platform");
        client.BaseAddress = options.Value.PlatformBaseUrl;
        return client;
    }

    private HttpRequestMessage Authorized(HttpRequestMessage message)
    {
        // Ключ берётся из хранилища, а не из конфига: после смены в конфиге лежит старый.
        var credentialSecret = credentialStore.Current;
        if (!string.IsNullOrWhiteSpace(credentialSecret))
        {
            message.Headers.Add(DeviceCredentialHeaders.CredentialSecret, credentialSecret);
        }

        return message;
    }
}
