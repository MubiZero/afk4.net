using System.Diagnostics;

namespace AFK4.SetupWizard.Core;

/// <summary>
/// Запуск системной команды мастера с пределом ожидания. Зависший msiexec или sc не должен вешать мастер:
/// в тихой установке его никто не прервёт, а окно мастера ждёт ответа моста. Не уложилась — дерево процесса
/// снимается, а вызывающий видит <see cref="TimedOutExitCode"/>.
/// </summary>
public sealed class SystemProcessRunner : IProcessRunner
{
    /// <summary>ERROR_TIMEOUT: команда не завершилась за отведённое время и была остановлена.</summary>
    public const int TimedOutExitCode = 1460;

    /// <summary>Для команд, у которых срок не задан: даже самая долгая установка не идёт столько.</summary>
    public static readonly TimeSpan DefaultTimeout = TimeSpan.FromMinutes(10);

    public ProcessRunResult Run(string fileName, IReadOnlyList<string> arguments) => Run(fileName, arguments, DefaultTimeout);

    public ProcessRunResult Run(string fileName, IReadOnlyList<string> arguments, TimeSpan timeout)
    {
        var startInfo = new ProcessStartInfo
        {
            FileName = fileName,
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true
        };

        foreach (var argument in arguments)
        {
            startInfo.ArgumentList.Add(argument);
        }

        using var process = Process.Start(startInfo)
            ?? throw new InvalidOperationException($"{fileName} could not be started.");
        var stdoutTask = process.StandardOutput.ReadToEndAsync();
        var stderrTask = process.StandardError.ReadToEndAsync();
        if (!process.WaitForExit(timeout))
        {
            Kill(process);
            var partial = Collect(stdoutTask, stderrTask);
            var message = $"{Path.GetFileName(fileName)} did not finish within {timeout.TotalSeconds:0} s and was stopped.";
            return new ProcessRunResult(TimedOutExitCode, partial.Length == 0 ? message : $"{message} {partial}");
        }

        // Ожидание с пределом не гарантирует, что вывод дочитан: добираем остаток.
        process.WaitForExit();
        return new ProcessRunResult(process.ExitCode, Collect(stdoutTask, stderrTask));
    }

    private static string Collect(Task<string> stdout, Task<string> stderr)
    {
        // Внуки могут держать трубы открытыми: ждём вывод недолго, а не до их конца.
        Task.WaitAll([stdout, stderr], TimeSpan.FromSeconds(2));
        var output = (stdout.IsCompletedSuccessfully ? stdout.Result : string.Empty)
            + (stderr.IsCompletedSuccessfully ? stderr.Result : string.Empty);
        return output.Trim();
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
            // Уже завершилась сама: убирать нечего.
        }
    }
}
