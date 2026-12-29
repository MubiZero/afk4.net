namespace AFK4.Agent.Service.LauncherSignIns;

/// <summary>
/// Тело сохранённого входа в лаунчер (docs/design/2026-12-20-player-shell-journey.md, §3). Его видит
/// только агент: сервер хранит base64 этого JSON зашифрованным и не разбирает. На диске ПК тело не
/// лежит никогда: снято — отправлено — забыто.
/// </summary>
/// <param name="Format">Версия формата; агент, который её не знает, ничего не возвращает.</param>
public sealed record LauncherSignInPayload(
    int Format,
    IReadOnlyList<LauncherSignInFile> Files,
    IReadOnlyList<LauncherSignInVdfBlock> VdfBlocks,
    IReadOnlyList<LauncherSignInRegistryValue> Registry)
{
    public const int CurrentFormat = 1;
}

/// <summary>Файл целиком.</summary>
/// <param name="Root">Одно из <see cref="LauncherSignInRoots"/>.</param>
/// <param name="Path">Путь от корня через «/»: <c>config/loginusers.vdf</c>.</param>
public sealed record LauncherSignInFile(string Root, string Path, string Base64);

/// <summary>Один блок VDF из файла, где остальное — настройки клиента клуба.</summary>
public sealed record LauncherSignInVdfBlock(string Root, string Path, string Block, string Text);

/// <summary>Значение в кусте игрока.</summary>
/// <param name="Kind">Одно из <see cref="LauncherSignInRegistryKinds"/>.</param>
public sealed record LauncherSignInRegistryValue(string SubKey, string Name, string Kind, string Value);

public static class LauncherSignInRoots
{
    /// <summary>Папка Steam.</summary>
    public const string Steam = "steam";

    /// <summary><c>%LOCALAPPDATA%</c> игрока: <c>C:\Users\…\AppData\Local</c>.</summary>
    public const string LocalAppData = "localappdata";
}

public static class LauncherSignInRegistryKinds
{
    public const string String = "string";
    public const string Dword = "dword";
}
