using System.Diagnostics;
using AFK4.SetupWizard.Core;

namespace AFK4.SetupWizard.Tests;

/// <summary>
/// У каждой команды и каждого запроса мастера есть предел ожидания (аудит 2026-12, находки 43, 50): зависший
/// msiexec не вешает тихую установку навсегда, а зависшая сеть не держит экран сто секунд.
/// </summary>
public sealed class ProcessTimeoutTests
{
    private const string MsiPath = @"C:\Program Files\AFK4\Setup Wizard\payload\AFK4.Player.Shell.msi";

    [Fact]
    public void AHungCommand_IsStoppedAfterTheTimeout()
    {
        var (file, arguments) = OperatingSystem.IsWindows() ? ("ping", new[] { "-n", "60", "127.0.0.1" }) : ("sleep", ["60"]);

        var timer = Stopwatch.StartNew();
        var result = new SystemProcessRunner().Run(file, arguments, TimeSpan.FromMilliseconds(500));

        Assert.Equal(SystemProcessRunner.TimedOutExitCode, result.ExitCode);
        Assert.Contains("was stopped", result.Output, StringComparison.Ordinal);
        Assert.True(timer.Elapsed < TimeSpan.FromSeconds(15), $"waited {timer.Elapsed}");
    }

    [Fact]
    public void AFinishedCommand_ReturnsItsExitCodeAndOutput()
    {
        var (file, arguments) = OperatingSystem.IsWindows()
            ? ("cmd", new[] { "/c", "echo hello && exit 3" })
            : ("sh", ["-c", "echo hello; echo oops >&2; exit 3"]);

        var result = new SystemProcessRunner().Run(file, arguments, TimeSpan.FromSeconds(20));

        Assert.Equal(3, result.ExitCode);
        Assert.Contains("hello", result.Output, StringComparison.Ordinal);
    }

    // Вывод больше буфера трубы не вешает команду: его вычитывают, пока она работает.
    [Fact]
    public void ALongOutput_DoesNotBlockTheCommand()
    {
        if (OperatingSystem.IsWindows()) return;

        var result = new SystemProcessRunner().Run("sh", ["-c", "head -c 400000 /dev/zero | tr '\\0' 'x'"], TimeSpan.FromSeconds(20));

        Assert.Equal(0, result.ExitCode);
        Assert.Equal(400_000, result.Output.Length);
    }

    private sealed class RecordingRunner(int exitCode) : IProcessRunner
    {
        public List<TimeSpan> Timeouts { get; } = [];

        public ProcessRunResult Run(string fileName, IReadOnlyList<string> arguments) =>
            throw new InvalidOperationException("msiexec must be run with a timeout.");

        public ProcessRunResult Run(string fileName, IReadOnlyList<string> arguments, TimeSpan timeout)
        {
            Timeouts.Add(timeout);
            return new ProcessRunResult(exitCode, "msiexec output");
        }
    }

    [Fact]
    public void MsiexecIsAlwaysRunWithATimeout_AndAHungOneIsAFailure()
    {
        var runner = new RecordingRunner(SystemProcessRunner.TimedOutExitCode);
        var provisioner = new MsiexecPlayerShellProvisioner(new SetupWizardPayloadResolver(_ => true, _ => MsiPath), runner);

        var result = provisioner.Provision();

        Assert.Equal(ShellProvisionStatus.Failed, result.Status);
        Assert.Equal(SystemProcessRunner.TimedOutExitCode, result.ExitCode);
        Assert.Equal([TimeSpan.FromMinutes(10)], runner.Timeouts);
    }

    [Fact]
    public void TheWizardsPlatformClient_HasAnExplicitTimeoutShorterThanTheBridgeOne()
    {
        using var client = SetupWizardDefaults.CreateApiHttpClient();

        Assert.Equal(SetupWizardDefaults.ApiRequestTimeout, client.Timeout);
        Assert.True(client.Timeout < TimeSpan.FromSeconds(30));
        Assert.Equal(SetupWizardDefaults.PlatformBaseUrl, client.BaseAddress);
    }
}
