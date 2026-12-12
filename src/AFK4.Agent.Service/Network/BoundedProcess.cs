using System.Diagnostics;

namespace AFK4.Agent.Service.Network;

/// <summary>
/// Короткая системная команда (netsh, ipconfig, icacls) с пределом ожидания. Не уложилась — дерево процесса
/// снимается, а не остаётся висеть на ПК клуба: зависшая команда держит блокировки и копится при каждом запуске.
/// </summary>
public static class BoundedProcess
{
    /// <returns>Код выхода; null — не запустилась или не уложилась в срок.</returns>
    public static int? Run(ProcessStartInfo startInfo, TimeSpan timeout)
    {
        startInfo.RedirectStandardOutput = true;
        startInfo.RedirectStandardError = true;
        try
        {
            using var process = Process.Start(startInfo);
            if (process is null)
            {
                return null;
            }

            // Вывод вычитывается сразу: полный буфер канала держал бы команду, даже когда она уже всё сделала.
            _ = process.StandardOutput.ReadToEndAsync();
            _ = process.StandardError.ReadToEndAsync();
            if (!process.WaitForExit(timeout))
            {
                Kill(process);
                return null;
            }

            return process.ExitCode;
        }
        catch (Exception exception) when (exception is System.ComponentModel.Win32Exception or InvalidOperationException)
        {
            return null;
        }
    }

    private static void Kill(Process process)
    {
        try
        {
            process.Kill(entireProcessTree: true);
            process.WaitForExit(2_000);
        }
        catch (Exception exception) when (exception is InvalidOperationException or System.ComponentModel.Win32Exception or NotSupportedException)
        {
            // Уже завершился сам или недоступен: убирать нечего.
        }
    }
}
