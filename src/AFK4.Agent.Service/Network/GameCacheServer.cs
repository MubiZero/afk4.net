using System.Collections.Concurrent;
using System.Diagnostics;
using System.Runtime.CompilerServices;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using AFK4.Shared.Contracts.Games;

namespace AFK4.Agent.Service.Network;

/// <summary>Пределы кеша игр: сколько запросов разом и сколько ждать зависшую сторону.</summary>
public sealed record GameCacheLimits
{
    /// <summary>Запросов одновременно: Steam открывает десятки соединений с ПК, но не тысячи. Лишние получают 503.</summary>
    public int MaxConcurrentRequests { get; init; } = 256;

    /// <summary>Игровой ПК не принимает данные столько подряд — соединение рвём, а кеш докачиваем без него.</summary>
    public TimeSpan ClientWriteTimeout { get; init; } = TimeSpan.FromSeconds(30);

    /// <summary>Интернет не присылает ни байта столько подряд — кусок бросаем, недокачанный файл удаляем.</summary>
    public TimeSpan UpstreamStallTimeout { get; init; } = TimeSpan.FromSeconds(30);

    /// <summary>Сколько ждать, пока тот же кусок докачает другой ПК; не дождались — качаем в обход кеша.</summary>
    public TimeSpan GateWaitTimeout { get; init; } = TimeSpan.FromSeconds(30);

    /// <summary>Как часто сверять квоту со свободным местом диска: другие программы тоже занимают место.</summary>
    public TimeSpan QuotaRefreshInterval { get; init; } = TimeSpan.FromSeconds(30);
}

/// <summary>
/// Кеш игр клуба, встроенный в агента ПК администратора (docs/operations/game-cache-lancache.md): клубу
/// ничего не ставить. Отвечает как LANCache: Steam и Epic игровых ПК (их hosts ведёт
/// <see cref="GameCacheService"/>) приходят сюда с настоящим именем CDN в Host, кусок игры качается из
/// интернета один раз и дальше отдаётся с диска. Чужим в сети и чужим сайтам не прокси: только частные
/// адреса и только имена Steam и Epic.
/// </summary>
public sealed class GameCacheServer(
    IHttpClientFactory httpClientFactory,
    ILogger<GameCacheServer> logger,
    string? cacheRoot = null,
    string listenPrefix = "http://+:80/",
    long? fixedQuotaBytes = null,
    GameCacheLimits? limits = null,
    IClubNetworkFirewall? firewall = null,
    Func<string, (long Total, long Free)>? driveSpace = null) : BackgroundService
{
    public const string UpstreamClientName = "game-cache-upstream";
    internal const string FirewallRuleName = "AFK4.NET Agent (game cache)";

    /// <summary>Кусок Steam — около мегабайта, Epic — тоже; больше этого в кеш не кладём, просто отдаём.</summary>
    private const long MaxCachedObjectBytes = 64L * 1024 * 1024;

    private readonly GameCacheLimits limit = limits ?? new GameCacheLimits();
    private readonly ConcurrentDictionary<string, SemaphoreSlim> fetches = new(StringComparer.Ordinal);
    private readonly SemaphoreSlim enabledChanged = new(0, 1);
    private readonly SemaphoreSlim requestSlots = new((limits ?? new GameCacheLimits()).MaxConcurrentRequests);
    private volatile bool enabled;
    private string? directory;
    private long storedBytes;
    private long quotaBytes;
    private long quotaCheckedAt;

    /// <summary>Кеш поднят и слушает сеть клуба. Уходит в сердцебиение: сервер называет этот ПК кешем филиала.</summary>
    public bool Serving { get; private set; }

    public long StoredBytes => Interlocked.Read(ref storedBytes);

    /// <summary>Из сердцебиения: этот ПК — кеш филиала (ПК администратора, кеш в Панели не выключен).</summary>
    public void Configure(bool host)
    {
        if (host == enabled) return;
        enabled = host;
        if (enabledChanged.CurrentCount == 0) enabledChanged.Release();
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                if (enabled) await ServeAsync(stoppingToken);
                else await enabledChanged.WaitAsync(stoppingToken);
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                return;
            }
        }
    }

    private async Task ServeAsync(CancellationToken stoppingToken)
    {
        directory = cacheRoot ?? ChooseDirectory();
        Directory.CreateDirectory(directory);
        DeleteOrphanParts(directory);
        storedBytes = Directory.EnumerateFiles(directory, "*", SearchOption.AllDirectories)
            .Sum(path => new FileInfo(path).Length);
        var (driveTotal, driveFree) = DriveSpace(directory);
        var driveName = Path.GetPathRoot(Path.GetFullPath(directory));
        Interlocked.Exchange(ref quotaBytes, fixedQuotaBytes ?? GameCacheStore.QuotaBytes(driveTotal, driveFree, StoredBytes));
        quotaCheckedAt = Stopwatch.GetTimestamp();
        if (Interlocked.Read(ref quotaBytes) < GameCacheStore.MinUsefulQuotaBytes)
        {
            // Кеш на пару гигабайт вытеснял бы каждый кусок сразу, а игровые ПК ходили бы через этот ПК без
            // всякой пользы: лучше не подниматься, пусть качают напрямую. Место могут освободить — проверим позже.
            logger.LogWarning("Game cache not started: only {Quota} bytes may be used on {Drive}.", Interlocked.Read(ref quotaBytes), driveName);
            Serving = false;
            await enabledChanged.WaitAsync(TimeSpan.FromHours(1), stoppingToken);
            return;
        }

        // Правило брандмауэра живёт ровно столько, сколько кеш слушает сеть: выключили кеш в Панели или
        // остановили службу — порт 80 закрывается обратно, а не висит открытым до удаления агента.
        var rules = firewall ?? (OperatingSystem.IsWindows() && cacheRoot is null ? SystemClubNetworkFirewall.Instance : null);
        if (rules is not null) EnsureFirewallRule(rules);
        try
        {
            await ListenAsync(stoppingToken);
        }
        finally
        {
            Serving = false;
            rules?.RemoveRule(FirewallRuleName);
        }
    }

    private async Task ListenAsync(CancellationToken stoppingToken)
    {
        using var listener = new HttpListener();
        listener.Prefixes.Add(listenPrefix);
        try
        {
            listener.Start();
        }
        catch (HttpListenerException exception)
        {
            // Порт 80 занят чужой программой: кеша не будет, игровые ПК качают как раньше.
            logger.LogWarning("Game cache did not start on {Prefix}: {Reason}. Retrying in 5 minutes.", listenPrefix, exception.Message);
            Serving = false;
            await enabledChanged.WaitAsync(TimeSpan.FromMinutes(5), stoppingToken);
            return;
        }

        Serving = true;
        logger.LogInformation("Game cache serves from {Directory}: {Stored} of {Quota} bytes.", directory, StoredBytes, Interlocked.Read(ref quotaBytes));
        using var stopToken = CancellationTokenSource.CreateLinkedTokenSource(stoppingToken);
        using var stop = stopToken.Token.Register(listener.Stop);
        _ = Task.Run(async () =>
        {
            try
            {
                while (enabled && !stopToken.IsCancellationRequested)
                {
                    await enabledChanged.WaitAsync(stopToken.Token);
                }

                await stopToken.CancelAsync();
            }
            catch (OperationCanceledException)
            {
                // Остановка службы: слушатель уже снимается.
            }
        }, CancellationToken.None);

        while (!stopToken.IsCancellationRequested)
        {
            HttpListenerContext context;
            try
            {
                context = await listener.GetContextAsync();
            }
            catch (Exception) when (stopToken.IsCancellationRequested)
            {
                break;
            }
            catch (HttpListenerException exception)
            {
                logger.LogWarning("Game cache listener failed: {Reason}", exception.Message);
                continue;
            }

            // Проверка «кеш жив» дешёвая и не должна упираться в занятые закачки: иначе ПК решит, что кеша нет.
            if (context.Request.Url?.AbsolutePath == GameCacheNames.HeartbeatPath)
            {
                _ = HandleAsync(context, stopToken.Token);
            }
            else if (requestSlots.Wait(0))
            {
                _ = HandleLimitedAsync(context, stopToken.Token);
            }
            else
            {
                Reject(context);
            }
        }
    }

    private async Task HandleLimitedAsync(HttpListenerContext context, CancellationToken cancellationToken)
    {
        try
        {
            await HandleAsync(context, cancellationToken);
        }
        finally
        {
            requestSlots.Release();
        }
    }

    // Занято: Steam повторит позже или пойдёт напрямую, а ПК администратора не захлебнётся задачами.
    private static void Reject(HttpListenerContext context)
    {
        try
        {
            context.Response.StatusCode = (int)HttpStatusCode.ServiceUnavailable;
            context.Response.AddHeader("Retry-After", "5");
            context.Response.Close();
        }
        catch (Exception exception) when (exception is HttpListenerException or ObjectDisposedException or InvalidOperationException)
        {
        }
    }

    private async Task HandleAsync(HttpListenerContext context, CancellationToken cancellationToken)
    {
        var request = context.Request;
        var response = context.Response;
        var aborted = false;
        var committed = new StrongBox<bool>();
        try
        {
            if (request.Url?.AbsolutePath == GameCacheNames.HeartbeatPath)
            {
                response.AddHeader(GameCacheNames.HeartbeatHeader, Environment.MachineName);
                response.StatusCode = (int)HttpStatusCode.NoContent;
                return;
            }

            var host = request.UserHostName?.Split(':')[0] ?? string.Empty;
            if (request.HttpMethod != "GET"
                || !GameCacheStore.IsAllowedHost(host)
                || request.RemoteEndPoint is not { } remote
                || !(IPAddress.IsLoopback(remote.Address) || GameCacheNames.IsValidAddress(remote.Address.MapToIPv4().ToString())))
            {
                response.StatusCode = (int)HttpStatusCode.Forbidden;
                return;
            }

            var key = GameCacheStore.Key(request.UserAgent, host, request.Url!.AbsolutePath);
            var path = GameCacheStore.PathFor(directory!, key);
            if (request.Headers["Range"] is null && await TryServeFromDiskAsync(path, response, committed, cancellationToken))
            {
                return;
            }

            await FetchAsync(request, response, committed, host, key, path, cancellationToken);
        }
        catch (Exception exception) when (exception is HttpRequestException or IOException or HttpListenerException or OperationCanceledException)
        {
            if (!cancellationToken.IsCancellationRequested) logger.LogDebug(exception, "Game cache request failed.");
            if (committed.Value)
            {
                // Заголовки уже ушли, а тело оборвалось: честно закрыть ответ нельзя, рвём соединение, чтобы ПК
                // не ждал недостающие байты до обрыва по таймауту.
                aborted = true;
                response.Abort();
            }
            else
            {
                try { response.StatusCode = (int)HttpStatusCode.BadGateway; } catch (InvalidOperationException) { }
            }
        }
        finally
        {
            if (!aborted)
            {
                try { response.Close(); } catch (Exception closing) when (closing is HttpListenerException or ObjectDisposedException or InvalidOperationException) { }
            }
        }
    }

    private async Task<bool> TryServeFromDiskAsync(string path, HttpListenerResponse response, StrongBox<bool> committed, CancellationToken cancellationToken)
    {
        FileStream file;
        try
        {
            file = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read | FileShare.Delete, 81920, useAsync: true);
        }
        catch (Exception exception) when (exception is FileNotFoundException or DirectoryNotFoundException)
        {
            return false;
        }

        using (file)
        {
            // Отметка «брали недавно»: вытеснение уберёт то, что давно никто не качал.
            try { File.SetLastWriteTimeUtc(path, DateTime.UtcNow); } catch (IOException) { }
            committed.Value = true;
            response.StatusCode = (int)HttpStatusCode.OK;
            response.ContentType = "application/octet-stream";
            response.ContentLength64 = file.Length;
            response.AddHeader("X-Cache-Status", "HIT");
            using var client = new StallGuard(cancellationToken, response.Abort);
            var buffer = new byte[81920];
            int read;
            while ((read = await file.ReadAsync(buffer, cancellationToken)) > 0)
            {
                if (!await TryWriteToClientAsync(response, buffer.AsMemory(0, read), client, cancellationToken)) break;
            }
        }

        return true;
    }

    /// <summary>Запись игровому ПК с пределом: ПК встал, не читая, — соединение рвём. false — клиента больше нет.</summary>
    private async Task<bool> TryWriteToClientAsync(HttpListenerResponse response, ReadOnlyMemory<byte> data, StallGuard client, CancellationToken cancellationToken)
    {
        try
        {
            client.Arm(limit.ClientWriteTimeout);
            await response.OutputStream.WriteAsync(data, client.Token);
            client.Disarm();
            return true;
        }
        catch (Exception exception) when (!cancellationToken.IsCancellationRequested
            && exception is IOException or HttpListenerException or OperationCanceledException or ObjectDisposedException)
        {
            response.Abort();
            return false;
        }
    }

    private async Task FetchAsync(HttpListenerRequest request, HttpListenerResponse response, StrongBox<bool> committed, string host, string key, string path, CancellationToken cancellationToken)
    {
        var cacheable = request.Headers["Range"] is null;
        // Один кусок качается из интернета один раз, даже если его разом попросили пять ПК. Ждать чужую
        // закачку вечно нельзя: не дождались — качаем свой экземпляр в обход кеша.
        var gate = fetches.GetOrAdd(key, _ => new SemaphoreSlim(1, 1));
        var owner = cacheable && await gate.WaitAsync(limit.GateWaitTimeout, cancellationToken);
        try
        {
            if (cacheable && await TryServeFromDiskAsync(path, response, committed, cancellationToken)) return;

            using var upstream = new HttpRequestMessage(HttpMethod.Get, $"http://{host}{request.Url!.PathAndQuery}");
            if (request.UserAgent is { } userAgent) upstream.Headers.TryAddWithoutValidation("User-Agent", userAgent);
            if (request.Headers["Range"] is { } range) upstream.Headers.TryAddWithoutValidation("Range", range);
            var httpClient = httpClientFactory.CreateClient(UpstreamClientName);
            using var answer = await httpClient.SendAsync(upstream, HttpCompletionOption.ResponseHeadersRead, cancellationToken);

            committed.Value = true;
            response.StatusCode = (int)answer.StatusCode;
            response.ContentType = answer.Content.Headers.ContentType?.ToString() ?? "application/octet-stream";
            var length = answer.Content.Headers.ContentLength;
            if (length is { } known) response.ContentLength64 = known;
            response.AddHeader("X-Cache-Status", "MISS");

            using var body = await answer.Content.ReadAsStreamAsync(cancellationToken);
            using var client = new StallGuard(cancellationToken, response.Abort);
            using var internet = new StallGuard(cancellationToken, null);
            if (!owner || answer.StatusCode != HttpStatusCode.OK || length is not ({ } size and > 0 and <= MaxCachedObjectBytes))
            {
                await PumpAsync(body, null, response, client, internet, cancellationToken);
                return;
            }

            Directory.CreateDirectory(Path.GetDirectoryName(path)!);
            var part = path + ".part";
            var stored = false;
            try
            {
                using (var file = new FileStream(part, FileMode.Create, FileAccess.Write, FileShare.None, 81920, useAsync: true))
                {
                    await PumpAsync(body, file, response, client, internet, cancellationToken);
                }

                // Кладём в кеш только целый кусок: оборванный в кеше отдавался бы всем ПК битым.
                if (new FileInfo(part).Length == size)
                {
                    File.Move(part, path, overwrite: true);
                    stored = true;
                    if (Interlocked.Add(ref storedBytes, size) > RefreshedQuota()) Evict();
                }
            }
            finally
            {
                // Оборвали интернет или остановили службу — недокачанный файл не остаётся копить место.
                if (!stored) TryDelete(part);
            }
        }
        finally
        {
            if (owner)
            {
                gate.Release();
                fetches.TryRemove(new KeyValuePair<string, SemaphoreSlim>(key, gate));
            }
        }
    }

    /// <summary>
    /// Тянет тело из интернета на диск и игровому ПК. Ушёл или завис игровой ПК — кеш всё равно докачиваем,
    /// чтобы следующий ПК не ждал; нет файла для кеша — на этом всё. Молчит интернет — исключение, закачка брошена.
    /// </summary>
    private async Task PumpAsync(Stream body, FileStream? file, HttpListenerResponse response, StallGuard client, StallGuard internet, CancellationToken cancellationToken)
    {
        var clientAlive = true;
        var buffer = new byte[81920];
        while (true)
        {
            internet.Arm(limit.UpstreamStallTimeout);
            var read = await body.ReadAsync(buffer, internet.Token);
            internet.Disarm();
            if (read == 0) return;

            if (file is not null) await file.WriteAsync(buffer.AsMemory(0, read), cancellationToken);
            if (clientAlive) clientAlive = await TryWriteToClientAsync(response, buffer.AsMemory(0, read), client, cancellationToken);
            if (!clientAlive && file is null) return;
        }
    }

    private static void TryDelete(string path)
    {
        try { File.Delete(path); } catch (Exception exception) when (exception is IOException or UnauthorizedAccessException) { }
    }

    // Служба упала посреди закачки: такие огрызки не учтены и не вытесняются, поэтому при старте их убираем.
    private static void DeleteOrphanParts(string root)
    {
        foreach (var part in Directory.EnumerateFiles(root, "*.part", SearchOption.AllDirectories)) TryDelete(part);
    }

    private (long Total, long Free) DriveSpace(string directoryPath)
    {
        if (driveSpace is not null) return driveSpace(directoryPath);
        var drive = new DriveInfo(Path.GetPathRoot(Path.GetFullPath(directoryPath))!);
        return (drive.TotalSize, drive.AvailableFreeSpace);
    }

    /// <summary>
    /// Квота по свободному месту диска сейчас, а не на старте: за часы работы диск занимают игры, обновления и
    /// чужие программы. Сверяем не чаще раза в интервал, чтобы не дёргать диск на каждый кусок.
    /// </summary>
    private long RefreshedQuota()
    {
        if (fixedQuotaBytes is not null) return fixedQuotaBytes.Value;
        var checkedAt = Interlocked.Read(ref quotaCheckedAt);
        if (Stopwatch.GetElapsedTime(checkedAt) >= limit.QuotaRefreshInterval
            && Interlocked.CompareExchange(ref quotaCheckedAt, Stopwatch.GetTimestamp(), checkedAt) == checkedAt)
        {
            var (total, free) = DriveSpace(directory!);
            Interlocked.Exchange(ref quotaBytes, GameCacheStore.QuotaBytes(total, free, StoredBytes));
        }

        return Interlocked.Read(ref quotaBytes);
    }

    private readonly object evicting = new();

    /// <summary>Место кончилось — уходит то, что дольше всех никто не качал, пока кеш не опустится до 90 % квоты.</summary>
    private void Evict()
    {
        if (!Monitor.TryEnter(evicting)) return;
        try
        {
            var target = Interlocked.Read(ref quotaBytes) * 9 / 10;
            var files = new DirectoryInfo(directory!).EnumerateFiles("*", SearchOption.AllDirectories)
                .Where(file => file.Extension != ".part")
                .OrderBy(file => file.LastWriteTimeUtc);
            foreach (var file in files)
            {
                if (Interlocked.Read(ref storedBytes) <= target) break;
                var length = file.Length;
                try
                {
                    file.Delete();
                    Interlocked.Add(ref storedBytes, -length);
                }
                catch (IOException)
                {
                    // Файл сейчас отдаётся — уйдёт в следующий раз.
                }
            }
        }
        finally
        {
            Monitor.Exit(evicting);
        }
    }

    // Кеш — на диске, где больше всего свободного места: системный SSD ПК администратора часто мал.
    private static string ChooseDirectory()
    {
        var drive = DriveInfo.GetDrives()
            .Where(candidate => candidate.DriveType == DriveType.Fixed && candidate.IsReady)
            .OrderByDescending(candidate => candidate.AvailableFreeSpace)
            .First();
        return Path.Combine(drive.RootDirectory.FullName, "AFK4GameCache");
    }

    private void EnsureFirewallRule(IClubNetworkFirewall rules)
    {
        if (!rules.EnsureRule(FirewallRuleName, 80))
        {
            logger.LogWarning("Could not open TCP 80 for the game cache; club PCs may not reach it.");
        }
    }

    /// <summary>Предел бездействия одной операции: взводится перед ней и снимается после; сработал — токен отменён.</summary>
    private sealed class StallGuard : IDisposable
    {
        private readonly CancellationTokenSource source;
        private readonly CancellationTokenRegistration registration;

        public StallGuard(CancellationToken outer, Action? onStall)
        {
            source = CancellationTokenSource.CreateLinkedTokenSource(outer);
            if (onStall is not null) registration = source.Token.Register(onStall);
        }

        public CancellationToken Token => source.Token;

        public void Arm(TimeSpan timeout) => source.CancelAfter(timeout);

        public void Disarm() => source.CancelAfter(Timeout.InfiniteTimeSpan);

        public void Dispose()
        {
            registration.Dispose();
            source.Dispose();
        }
    }
}

/// <summary>Правила кеша без сети и диска — ключ, допустимые имена, квота.</summary>
public static class GameCacheStore
{
    private const long GiB = 1024L * 1024 * 1024;

    /// <summary>Меньше этого кеш не поднимается: одна крупная игра — уже десятки гигабайт.</summary>
    public const long MinUsefulQuotaBytes = 20 * GiB;

    /// <summary>
    /// Ключ — как у LANCache (cache_key «$cacheidentifier$uri»): клиент Steam качает одни и те же куски с
    /// разных серверов CDN, поэтому у него ключ — «steam» и путь; у остальных — имя и путь. Строка запроса
    /// в ключ не входит: в ней у CDN подписи, а содержимое куска то же.
    /// </summary>
    public static string Key(string? userAgent, string host, string path) =>
        (userAgent?.StartsWith("Valve/Steam HTTP Client 1.0", StringComparison.Ordinal) == true ? "steam" : host.ToLowerInvariant()) + path;

    public static string PathFor(string directory, string key)
    {
        var hash = Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(key)));
        return Path.Combine(directory, hash[..2], hash);
    }

    /// <summary>Только Steam и Epic: иначе ПК администратора стал бы открытым прокси для всей сети клуба.</summary>
    public static bool IsAllowedHost(string host) =>
        host.EndsWith(".steamcontent.com", StringComparison.OrdinalIgnoreCase)
        || GameCacheNames.HostsEntries.Contains(host.ToLowerInvariant());

    /// <summary>
    /// Сколько кеш может занять: не больше половины места, что у него есть (своё + свободное), и всегда
    /// оставляя запас — 30 ГБ или 15 % диска, что больше: ПК администратора должен работать и дальше.
    /// </summary>
    public static long QuotaBytes(long driveTotalBytes, long driveFreeBytes, long cacheBytes)
    {
        var reserve = Math.Max(30 * GiB, driveTotalBytes * 15 / 100);
        var available = cacheBytes + driveFreeBytes;
        return Math.Max(0, Math.Min(available - reserve, available / 2));
    }
}
