using System.Runtime.Versioning;
using System.Security.Principal;

namespace AFK4.SetupWizard.Core;

/// <summary>
/// Сужение прав на файл с секретом: только система и администраторы.
///
/// Общая для тех мест мастера, которые кладут на диск что-то, чем можно представиться от имени
/// этой машины: ключ устройства и bootstrap.json. Две копии этого кода разъехались бы — одна
/// сужала права, вторая (ключ) не сужала их вовсе.
/// </summary>
public static class RestrictedFile
{
    /// <summary>
    /// Лучшее из возможного: не удалось сузить права — установка всё равно продолжается, но
    /// молчать об этом нельзя. Файл с секретом, оставшийся открытым, должен оставить след.
    /// </summary>
    public static void RestrictToSystemAndAdministrators(string path, Action<Exception>? onFailure = null)
    {
        if (!OperatingSystem.IsWindows())
        {
            return;
        }

        try
        {
            RunIcacls(path);
        }
        catch (Exception exception)
        {
            onFailure?.Invoke(exception);
        }
    }

    [SupportedOSPlatform("windows")]
    private static void RunIcacls(string path)
    {
        var icacls = Path.Combine(Environment.SystemDirectory, "icacls.exe");
        List<string> arguments =
        [
            path,
            "/inheritance:r",
            "/grant:r",
            "*S-1-5-18:F",      // NT AUTHORITY\SYSTEM
            "/grant:r",
            "*S-1-5-32-544:F"   // BUILTIN\Administrators
        ];

        // Тот, от чьего имени идёт установка. Мастер работает с правами администратора, так что
        // запись обычно повторяет предыдущую. Нужна она для другого: без права перечитать и
        // переписать собственный файл повторный прогон мастера упёрся бы в им же поставленные
        // права и не смог бы переиспользовать ключ.
        var currentUser = WindowsIdentity.GetCurrent().User;
        if (currentUser is not null)
        {
            arguments.Add("/grant:r");
            arguments.Add($"*{currentUser.Value}:F");
        }

        // Зависший icacls снимается по сроку, а не остаётся висеть на ПК после мастера.
        var result = new SystemProcessRunner().Run(File.Exists(icacls) ? icacls : "icacls.exe", arguments, TimeSpan.FromSeconds(5));
        if (result.ExitCode == SystemProcessRunner.TimedOutExitCode)
        {
            throw new TimeoutException("icacls did not finish in time.");
        }

        if (result.ExitCode != 0)
        {
            throw new InvalidOperationException($"icacls exited with code {result.ExitCode} for '{path}'.");
        }
    }
}
