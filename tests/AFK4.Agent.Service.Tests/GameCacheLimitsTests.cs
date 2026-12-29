using System.Diagnostics;
using System.Net;
using System.Net.Sockets;
using System.Text;
using AFK4.Agent.Service.Network;
using Microsoft.Extensions.Logging.Abstractions;

namespace AFK4.Agent.Service.Tests;

/// <summary>
/// Кеш игр на ПК администратора не виснет на чужих сбоях и возвращает системе всё, что менял
/// (аудит 2026-12: находки 31, 35, 46, 48): правило брандмауэра, недокачанные файлы, квота по месту на диске.
/// </summary>
public sealed class GameCacheLimitsTests : IAsyncDisposable
{
    private const string SteamUserAgent = "Valve/Steam HTTP Client 1.0";
    private const long GiB = 1024L * 1024 * 1024;
    private readonly string root = Directory.CreateTempSubdirectory("afk4-game-cache-limits-").FullName;
    private readonly int port = FreePort();
    private readonly CancellationTokenSource stop = new();
    private GameCacheServer? server;
    private int upstreamCalls;
    private Func<HttpRequestMessage, CancellationToken, Task<HttpResponseMessage>> upstream =
        (_, _) => Task.FromResult(Chunk(new byte[1000]));

    public async ValueTask DisposeAsync()
    {
        await stop.CancelAsync();
        if (server is not null) await server.StopAsync(CancellationToken.None);

        // Докачка последнего куска может ещё дописывать файл, пока папка удаляется.
        for (var attempt = 1; ; attempt++)
        {
            try
            {
                Directory.Delete(root, recursive: true);
                return;
            }
            catch (IOException) when (attempt < 20)
            {
                await Task.Delay(50);
            }
        }
    }

    [Fact]
    public async Task TheFirewallRuleLivesOnlyWhileTheCacheServes()
    {
        var firewall = new RecordingFirewall();
        await StartAsync(firewall: firewall);
        Assert.Equal([("AFK4.NET Agent (game cache)", 80)], firewall.Ensured);
        Assert.Empty(firewall.Removed);

        // Кеш выключили в Панели: правило уходит сразу, не ждёт удаления агента.
        server!.Configure(host: false);
        await WaitAsync(() => !server.Serving);
        await WaitAsync(() => firewall.Removed.Count == 1);

        server.Configure(host: true);
        await WaitAsync(() => server.Serving);
        Assert.Equal(2, firewall.Ensured.Count);

        // Служба остановлена: правило тоже снято.
        await server.StopAsync(CancellationToken.None);
        Assert.Equal(2, firewall.Removed.Count);
    }

    [Fact]
    public async Task APartFileLeftByACrashIsRemovedAtStart()
    {
        var orphan = Path.Combine(root, "ab", "abcdef.part");
        Directory.CreateDirectory(Path.GetDirectoryName(orphan)!);
        await File.WriteAllBytesAsync(orphan, new byte[5000]);

        await StartAsync();

        Assert.False(File.Exists(orphan));
        Assert.Equal(0, server!.StoredBytes);
    }

    [Fact]
    public async Task AnInternetCutMidChunk_LeavesNoPartFile_AndTheNextTryWorks()
    {
        var broken = true;
        upstream = (_, _) => Task.FromResult(broken
            ? Chunk(new FaultyStream(10_000, hang: false), declared: 300_000)
            : Chunk(new byte[300_000]));
        await StartAsync();
        using var client = new HttpClient { Timeout = TimeSpan.FromSeconds(20) };

        await Assert.ThrowsAnyAsync<Exception>(async () => await (await GetAsync(client, "/depot/1/chunk/cut")).Content.ReadAsByteArrayAsync());

        Assert.Empty(Directory.GetFiles(root, "*.part", SearchOption.AllDirectories));
        Assert.Empty(Directory.GetFiles(root, "*", SearchOption.AllDirectories));

        broken = false;
        using var retry = await GetAsync(client, "/depot/1/chunk/cut");
        Assert.Equal(300_000, (await retry.Content.ReadAsByteArrayAsync()).Length);
    }

    [Fact]
    public async Task AnInternetThatGoesSilentIsDroppedAfterTheStallTimeout_AndFreesTheChunk()
    {
        var silent = true;
        upstream = (_, _) => Task.FromResult(silent
            ? Chunk(new FaultyStream(1_000, hang: true), declared: 300_000)
            : Chunk(new byte[300_000]));
        await StartAsync(limits: new GameCacheLimits { UpstreamStallTimeout = TimeSpan.FromMilliseconds(500) });
        using var client = new HttpClient { Timeout = TimeSpan.FromSeconds(30) };

        var timer = Stopwatch.StartNew();
        await Assert.ThrowsAnyAsync<Exception>(async () => await (await GetAsync(client, "/depot/1/chunk/silent")).Content.ReadAsByteArrayAsync());
        Assert.True(timer.Elapsed < TimeSpan.FromSeconds(15), $"waited {timer.Elapsed}");
        Assert.Empty(Directory.GetFiles(root, "*.part", SearchOption.AllDirectories));

        silent = false;
        using var retry = await GetAsync(client, "/depot/1/chunk/silent");
        Assert.Equal(300_000, (await retry.Content.ReadAsByteArrayAsync()).Length);
    }

    [Fact]
    public async Task AClientThatStopsReading_DoesNotBlockOtherPcs_AndTheCacheIsStillFilled()
    {
        var body = new byte[48 * 1024 * 1024];
        upstream = (_, _) => Task.FromResult(Chunk(body));
        await StartAsync(limits: new GameCacheLimits
        {
            ClientWriteTimeout = TimeSpan.FromMilliseconds(500),
            GateWaitTimeout = TimeSpan.FromMinutes(5)
        });

        // Первый ПК просит кусок и не читает ответ: буфер сокета забивается, запись встаёт.
        using var stuck = new TcpClient();
        await stuck.ConnectAsync(IPAddress.Loopback, port);
        var request = Encoding.ASCII.GetBytes(
            $"GET /depot/1/chunk/big HTTP/1.1\r\nHost: cache1.steamcontent.com\r\nUser-Agent: {SteamUserAgent}\r\n\r\n");
        await stuck.GetStream().WriteAsync(request);

        using var client = new HttpClient { Timeout = TimeSpan.FromSeconds(40) };
        using var response = await GetAsync(client, "/depot/1/chunk/big");

        Assert.Equal(body.Length, (await response.Content.ReadAsByteArrayAsync()).Length);
        Assert.Equal(1, upstreamCalls);
    }

    [Fact]
    public async Task WhenAllSlotsAreBusy_TheNextRequestGetsServiceUnavailable_ButTheHeartbeatStillAnswers()
    {
        var release = new TaskCompletionSource();
        upstream = async (_, token) =>
        {
            await release.Task.WaitAsync(token);
            return Chunk(new byte[1000]);
        };
        await StartAsync(limits: new GameCacheLimits { MaxConcurrentRequests = 2 });
        using var client = new HttpClient { Timeout = TimeSpan.FromSeconds(30) };

        var first = GetAsync(client, "/depot/1/chunk/one");
        var second = GetAsync(client, "/depot/1/chunk/two");
        await WaitAsync(() => Volatile.Read(ref upstreamCalls) == 2);

        using var third = await GetAsync(client, "/depot/1/chunk/three");
        Assert.Equal(HttpStatusCode.ServiceUnavailable, third.StatusCode);

        using var heartbeat = await client.GetAsync($"http://127.0.0.1:{port}{AFK4.Shared.Contracts.Games.GameCacheNames.HeartbeatPath}");
        Assert.Equal(HttpStatusCode.NoContent, heartbeat.StatusCode);

        release.SetResult();
        Assert.Equal(HttpStatusCode.OK, (await first).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await second).StatusCode);
    }

    // Диск заняли другие программы уже после старта: квота считается заново, а не по цифрам запуска.
    [Fact]
    public async Task TheQuotaFollowsTheFreeSpaceOfTheDriveNow()
    {
        var free = 600 * GiB;
        await StartAsync(
            limits: new GameCacheLimits { QuotaRefreshInterval = TimeSpan.Zero },
            quota: null,
            driveSpace: _ => (1000 * GiB, Volatile.Read(ref free)));
        using var client = new HttpClient { Timeout = TimeSpan.FromSeconds(20) };

        using var first = await GetAsync(client, "/depot/1/chunk/a");
        await first.Content.ReadAsByteArrayAsync();
        // Кусок кладётся в кеш уже после того, как клиент дочитал тело: ждём учёта, а не гадаем по таймингу.
        await WaitAsync(() => server!.StoredBytes == 1000);

        Volatile.Write(ref free, 0);
        using var second = await GetAsync(client, "/depot/1/chunk/b");
        await second.Content.ReadAsByteArrayAsync();

        // Свободного места нет, запас важнее кеша: прежние куски вытеснены, а не лежат по старой квоте.
        await WaitAsync(() => server!.StoredBytes == 0);
        Assert.Empty(Directory.GetFiles(root, "*", SearchOption.AllDirectories));
    }

    [Fact]
    public void AHungExternalCommandIsKilledAfterItsTimeout()
    {
        var info = OperatingSystem.IsWindows()
            ? new ProcessStartInfo("ping", "-n 60 127.0.0.1")
            : new ProcessStartInfo("sleep", "60");
        info.UseShellExecute = false;
        info.CreateNoWindow = true;

        var timer = Stopwatch.StartNew();
        var exit = BoundedProcess.Run(info, TimeSpan.FromMilliseconds(500));

        Assert.Null(exit);
        Assert.True(timer.Elapsed < TimeSpan.FromSeconds(15), $"waited {timer.Elapsed}");
    }

    [Fact]
    public void AFinishedExternalCommandReturnsItsExitCode()
    {
        var info = OperatingSystem.IsWindows()
            ? new ProcessStartInfo("cmd", "/c exit 3")
            : new ProcessStartInfo("sh", "-c \"exit 3\"");
        info.UseShellExecute = false;

        Assert.Equal(3, BoundedProcess.Run(info, TimeSpan.FromSeconds(10)));
    }

    private async Task StartAsync(
        IClubNetworkFirewall? firewall = null,
        GameCacheLimits? limits = null,
        long? quota = GameCacheStore.MinUsefulQuotaBytes,
        Func<string, (long Total, long Free)>? driveSpace = null)
    {
        server = new GameCacheServer(
            new StubFactory((request, token) =>
            {
                Interlocked.Increment(ref upstreamCalls);
                return upstream(request, token);
            }),
            NullLogger<GameCacheServer>.Instance,
            root,
            $"http://+:{port}/",
            quota,
            limits,
            firewall,
            driveSpace);
        await server.StartAsync(stop.Token);
        server.Configure(host: true);
        await WaitAsync(() => server.Serving);
    }

    private Task<HttpResponseMessage> GetAsync(HttpClient client, string pathAndQuery)
    {
        var request = new HttpRequestMessage(HttpMethod.Get, $"http://127.0.0.1:{port}{pathAndQuery}");
        request.Headers.Host = "cache1-fra1.steamcontent.com";
        request.Headers.TryAddWithoutValidation("User-Agent", SteamUserAgent);
        return client.SendAsync(request);
    }

    private static async Task WaitAsync(Func<bool> condition)
    {
        // Подъём слушателя на macOS бывает долгим: ждём до 30 с.
        for (var attempt = 0; attempt < 600 && !condition(); attempt++) await Task.Delay(50);
        Assert.True(condition());
    }

    private static HttpResponseMessage Chunk(byte[] body) => new(HttpStatusCode.OK) { Content = new ByteArrayContent(body) };

    private static HttpResponseMessage Chunk(Stream body, long declared)
    {
        var content = new StreamContent(body);
        content.Headers.ContentLength = declared;
        return new HttpResponseMessage(HttpStatusCode.OK) { Content = content };
    }

    private static int FreePort()
    {
        using var socket = new TcpListener(IPAddress.Loopback, 0);
        socket.Start();
        return ((IPEndPoint)socket.LocalEndpoint).Port;
    }

    private sealed class RecordingFirewall : IClubNetworkFirewall
    {
        public List<(string Name, int Port)> Ensured { get; } = [];

        public List<string> Removed { get; } = [];

        public bool EnsureRule(string ruleName, int port)
        {
            lock (Ensured) Ensured.Add((ruleName, port));
            return true;
        }

        public void RemoveRule(string ruleName)
        {
            lock (Removed) Removed.Add(ruleName);
        }
    }

    /// <summary>Отдаёт часть тела и потом рвёт соединение или молчит.</summary>
    private sealed class FaultyStream(int bytes, bool hang) : Stream
    {
        private int sent;

        public override bool CanRead => true;

        public override bool CanSeek => false;

        public override bool CanWrite => false;

        public override long Length => throw new NotSupportedException();

        public override long Position { get => throw new NotSupportedException(); set => throw new NotSupportedException(); }

        public override void Flush()
        {
        }

        public override int Read(byte[] buffer, int offset, int count) => throw new NotSupportedException();

        public override async ValueTask<int> ReadAsync(Memory<byte> buffer, CancellationToken cancellationToken = default)
        {
            if (sent >= bytes)
            {
                if (hang) await Task.Delay(Timeout.Infinite, cancellationToken);
                throw new IOException("The upstream connection was cut.");
            }

            var count = Math.Min(buffer.Length, bytes - sent);
            sent += count;
            return count;
        }

        public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();

        public override void SetLength(long value) => throw new NotSupportedException();

        public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();
    }

    private sealed class StubFactory(Func<HttpRequestMessage, CancellationToken, Task<HttpResponseMessage>> onCall) : IHttpClientFactory
    {
        public HttpClient CreateClient(string name) => new(new Handler(onCall));

        private sealed class Handler(Func<HttpRequestMessage, CancellationToken, Task<HttpResponseMessage>> onCall) : HttpMessageHandler
        {
            protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken) =>
                onCall(request, cancellationToken);
        }
    }
}
