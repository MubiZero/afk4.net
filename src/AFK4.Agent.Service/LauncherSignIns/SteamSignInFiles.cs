using System.Globalization;
using System.Security;
using AFK4.Agent.Service.Cleanup;

namespace AFK4.Agent.Service.LauncherSignIns;

/// <summary>
/// Что составляет вход в Steam на ПК (§3 дизайна): <c>loginusers.vdf</c>, блок <c>ConnectCache</c> из
/// <c>config.vdf</c>, <c>local.vdf</c> в <c>%LOCALAPPDATA%\Steam</c> и автовход в кусте игрока. Список
/// закрыт: вернуть можно только эти пути и значения, что бы ни пришло с сервера, — иначе подменённое
/// тело записало бы в папку Steam что угодно, хоть <c>steam.exe</c>.
/// </summary>
public static class SteamSignInFiles
{
    public const string ConnectCacheBlock = "ConnectCache";

    /// <summary>Блок, внутри которого Steam держит <c>ConnectCache</c>.</summary>
    private const string ConfigParentKey = "Steam";

    private const string ConfigPath = "config/config.vdf";

    private const string SteamKey = @"Software\Valve\Steam";

    /// <summary>Пустой <c>config.vdf</c> в той же вложенности, что пишет сам Steam.</summary>
    private const string EmptyConfig =
        "\"InstallConfigStore\"\n{\n\t\"Software\"\n\t{\n\t\t\"Valve\"\n\t\t{\n\t\t\t\"Steam\"\n\t\t\t{\n\t\t\t}\n\t\t}\n\t}\n}\n";

    private static readonly (string Root, string Path)[] WholeFiles =
    [
        (LauncherSignInRoots.Steam, "config/loginusers.vdf"),
        (LauncherSignInRoots.LocalAppData, "Steam/local.vdf")
    ];

    private static readonly (string Name, string Kind)[] RegistryValues =
    [
        ("AutoLoginUser", LauncherSignInRegistryKinds.String),
        ("RememberPassword", LauncherSignInRegistryKinds.Dword)
    ];

    /// <summary>
    /// Снять вход. null — снимать нечего: ни списка аккаунтов, ни ключей входа. Реестр без файлов
    /// входа не вход, его одного не хранят.
    /// </summary>
    public static LauncherSignInPayload? Capture(IPlayerSessionHost host, PlayerSessionUser user, string steamDirectory)
    {
        var files = new List<LauncherSignInFile>();
        foreach (var (root, path) in WholeFiles)
        {
            if (Resolve(root, path, user, steamDirectory) is { } full && File.Exists(full))
            {
                files.Add(new LauncherSignInFile(root, path, Convert.ToBase64String(File.ReadAllBytes(full))));
            }
        }

        var blocks = new List<LauncherSignInVdfBlock>();
        if (Resolve(LauncherSignInRoots.Steam, ConfigPath, user, steamDirectory) is { } config
            && File.Exists(config)
            && VdfText.ExtractBlock(File.ReadAllText(config), ConnectCacheBlock) is { } block)
        {
            blocks.Add(new LauncherSignInVdfBlock(LauncherSignInRoots.Steam, ConfigPath, ConnectCacheBlock, block));
        }

        if (files.Count == 0 && blocks.Count == 0)
        {
            return null;
        }

        var registry = new List<LauncherSignInRegistryValue>();
        foreach (var (name, kind) in RegistryValues)
        {
            var value = kind == LauncherSignInRegistryKinds.String
                ? host.ReadUserString(user, SteamKey, name)
                : host.ReadUserDword(user, SteamKey, name)?.ToString(CultureInfo.InvariantCulture);
            if (!string.IsNullOrEmpty(value))
            {
                registry.Add(new LauncherSignInRegistryValue(SteamKey, name, kind, value));
            }
        }

        return new LauncherSignInPayload(LauncherSignInPayload.CurrentFormat, files, blocks, registry);
    }

    /// <summary>
    /// Вернуть вход в профиль игрока и папку Steam. Steam к этому времени закрыт. Каждый пункт
    /// пишется сам по себе: не записался один — остальные всё равно на месте.
    /// </summary>
    /// <returns>Сколько пунктов записано. 0 — вход не вернулся.</returns>
    public static int Restore(
        IPlayerSessionHost host,
        PlayerSessionUser user,
        string steamDirectory,
        LauncherSignInPayload payload,
        ILogger logger)
    {
        var written = 0;
        // Тело пришло с сервера: пустое поле — пустой список, а не сбой.
        foreach (var file in payload.Files ?? [])
        {
            if (!WholeFiles.Contains((file.Root, file.Path)) || Resolve(file.Root, file.Path, user, steamDirectory) is not { } full)
            {
                logger.LogWarning("A saved Steam sign-in names a file outside the known list; it is skipped.");
                continue;
            }

            written += TryWrite(logger, () =>
            {
                var bytes = Convert.FromBase64String(file.Base64);
                Directory.CreateDirectory(Path.GetDirectoryName(full)!);
                File.WriteAllBytes(full, bytes);
            });
        }

        foreach (var block in payload.VdfBlocks ?? [])
        {
            if (block.Root != LauncherSignInRoots.Steam
                || block.Path != ConfigPath
                || string.IsNullOrEmpty(block.Text)
                || block.Block != ConnectCacheBlock
                // Текст — ровно один блок с этим ключом, а не что-то вокруг него.
                || VdfText.ExtractBlock(block.Text, ConnectCacheBlock) != block.Text
                || Resolve(block.Root, block.Path, user, steamDirectory) is not { } config)
            {
                logger.LogWarning("A saved Steam sign-in has a config block that does not fit; it is skipped.");
                continue;
            }

            written += TryWrite(logger, () =>
            {
                var current = File.Exists(config) ? File.ReadAllText(config) : EmptyConfig;
                var merged = VdfText.UpsertBlock(current, ConfigParentKey, ConnectCacheBlock, block.Text)
                    ?? throw new InvalidDataException("config.vdf has no Steam block.");
                Directory.CreateDirectory(Path.GetDirectoryName(config)!);
                File.WriteAllText(config, merged);
            });
        }

        // Реестр — только вместе с файлами: автовход без них ведёт Steam на пустой экран входа.
        if (written == 0)
        {
            return 0;
        }

        foreach (var value in payload.Registry ?? [])
        {
            if (!string.Equals(value.SubKey, SteamKey, StringComparison.OrdinalIgnoreCase)
                || !RegistryValues.Contains((value.Name, value.Kind)))
            {
                logger.LogWarning("A saved Steam sign-in names a registry value outside the known list; it is skipped.");
                continue;
            }

            written += TryWrite(logger, () =>
            {
                if (value.Kind == LauncherSignInRegistryKinds.String)
                {
                    host.WriteUserString(user, SteamKey, value.Name, value.Value);
                }
                else if (int.TryParse(value.Value, NumberStyles.Integer, CultureInfo.InvariantCulture, out var number))
                {
                    host.WriteUserDword(user, SteamKey, value.Name, number);
                }
                else
                {
                    throw new InvalidDataException($"{value.Name} is not a number.");
                }
            });
        }

        return written;
    }

    /// <summary>
    /// Полный путь пункта или null, если корень неизвестен или путь уводит из корня. Последний
    /// сторож перед записью, как <see cref="SessionTraceCatalog.IsInside"/> перед удалением.
    /// </summary>
    public static string? Resolve(string root, string path, PlayerSessionUser user, string steamDirectory)
    {
        var rootDirectory = root switch
        {
            LauncherSignInRoots.Steam => steamDirectory,
            LauncherSignInRoots.LocalAppData => Path.Combine(user.ProfileDirectory, "AppData", "Local"),
            _ => null
        };
        if (rootDirectory is null || string.IsNullOrWhiteSpace(path) || Path.IsPathRooted(path))
        {
            return null;
        }

        var full = Path.Combine(rootDirectory, path.Replace('/', Path.DirectorySeparatorChar));
        return SessionTraceCatalog.IsInside(full, rootDirectory) ? full : null;
    }

    // Тело входа в журнал не попадает: только что именно не записалось.
    private static int TryWrite(ILogger logger, Action write)
    {
        try
        {
            write();
            return 1;
        }
        catch (Exception exception) when (exception is IOException or UnauthorizedAccessException or SecurityException
                                              or FormatException or InvalidDataException or ArgumentException)
        {
            logger.LogWarning("Part of a saved Steam sign-in could not be written: {Error}.", exception.GetType().Name);
            return 0;
        }
    }
}
