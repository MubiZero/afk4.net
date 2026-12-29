using System.Diagnostics;

namespace AFK4.Agent.Service.Tests;

/// <summary>Сценарии выпуска на настоящем git: scripts/release-state.sh против временного репозитория.</summary>
public sealed class ReleaseStateScriptTests : IDisposable
{
    private readonly string root = Path.Combine(Path.GetTempPath(), "afk4-release-" + Guid.NewGuid().ToString("N"));
    private readonly string work;
    private readonly string script;

    public ReleaseStateScriptTests()
    {
        work = Path.Combine(root, "work");
        Directory.CreateDirectory(work);

        // Windows-checkout может принести CRLF, а bash на прод-раннере читает LF.
        var source = Path.Combine(RepositoryRoot(), "scripts", "release-state.sh");
        script = Path.Combine(root, "release-state.sh");
        File.WriteAllText(script, File.ReadAllText(source).Replace("\r\n", "\n", StringComparison.Ordinal));

        Git(root, "init", "--quiet", "--bare", "origin.git");
        Git(work, "init", "--quiet", "--initial-branch=main");
        Git(work, "remote", "add", "origin", Path.Combine(root, "origin.git"));
    }

    [Fact]
    public void RollbackHoldsUntilANewerTag()
    {
        var good = Release("v2026.12.22");
        Deploy("");
        Release("v2026.12.22.2");
        Deploy("");

        var rollback = Deploy("v2026.12.22");
        Assert.Equal(good, rollback["commit"]);

        // Утро после отката: снятый релиз не возвращается.
        Assert.Equal("false", Pick("")["deploy"]);

        var fix = Release("v2026.12.23");
        var morning = Deploy("");
        Assert.Equal(fix, morning["commit"]);
        Assert.Equal("", RemoteRef("release-hold"));
    }

    [Fact]
    public void RollbackThatFailedHalfwayStillHolds()
    {
        Release("v2026.12.22");
        Deploy("");
        Release("v2026.12.22.2");
        Deploy("");

        Pick("v2026.12.22"); // выкладка упала, `done` не было

        Assert.Equal("false", Pick("")["deploy"]);
    }

    [Fact]
    public void FailedReleaseIsRetriedNextMorningAndADeployedOneIsNot()
    {
        var commit = Release("v2026.12.22");

        Assert.Equal("true", Pick("")["deploy"]);
        Git(work, "push", "--quiet", "--force", "origin", $"{commit}:refs/heads/production"); // ветка уже передвинута, API упал

        Assert.Equal("true", Pick("")["deploy"]);
        Done("", commit);
        Assert.Equal("false", Pick("")["deploy"]);
    }

    [Fact]
    public void ReleasingTheNewestTagByNameLiftsTheHold()
    {
        Release("v2026.12.22");
        Deploy("");
        Release("v2026.12.22.2");
        Deploy("v2026.12.22");

        Deploy("v2026.12.22.2");

        Assert.Equal("", RemoteRef("release-hold"));
    }

    // Пересборка того, что уже в проде (сменили переменную), не откат: ждущий тег не удерживается.
    [Fact]
    public void RedeployingTheLiveVersionDoesNotHoldAPendingTag()
    {
        Release("v2026.12.22");
        Deploy("");
        var pending = Release("v2026.12.23");

        Deploy("v2026.12.22");

        Assert.Equal("", RemoteRef("release-hold"));
        Assert.Equal(pending, Pick("")["commit"]);
    }

    [Fact]
    public void RollbackAfterAFailedReleaseHoldsIt()
    {
        Release("v2026.12.22");
        Deploy("");
        var broken = Release("v2026.12.22.2");
        Git(work, "push", "--quiet", "--force", "origin", $"{broken}:refs/heads/production"); // API упал, `done` не было

        Deploy("v2026.12.22");

        Assert.Equal("false", Pick("")["deploy"]);
    }

    public void Dispose()
    {
        // Объекты git только для чтения: на Windows Delete без этого падает.
        foreach (var file in Directory.EnumerateFiles(root, "*", SearchOption.AllDirectories))
        {
            File.SetAttributes(file, FileAttributes.Normal);
        }

        Directory.Delete(root, recursive: true);
    }

    private string Release(string tag)
    {
        Git(work, "commit", "--quiet", "--allow-empty", "-m", tag);
        Git(work, "tag", tag);
        Git(work, "push", "--quiet", "origin", "main", tag);
        return Git(work, "rev-parse", "HEAD");
    }

    private Dictionary<string, string> Deploy(string requested)
    {
        var picked = Pick(requested);
        Assert.Equal("true", picked["deploy"]);
        // Как шаг workflow перед выкладкой: ветку production двигают на выбранный коммит.
        Git(work, "push", "--quiet", "--force", "origin", $"{picked["commit"]}:refs/heads/production");
        Done(requested, picked["commit"]);
        return picked;
    }

    private Dictionary<string, string> Pick(string requested)
    {
        var output = Path.Combine(root, Guid.NewGuid().ToString("N"));
        State(requested, output, "pick");
        return File.ReadAllLines(output).Select(line => line.Split('=', 2)).ToDictionary(pair => pair[0], pair => pair[1]);
    }

    private void Done(string requested, string commit) => State(requested, Path.Combine(root, "done"), "done", commit);

    private void State(string requested, string output, params string[] arguments)
    {
        var bash = OperatingSystem.IsWindows() ? @"C:\Program Files\Git\bin\bash.exe" : "bash";
        Run(bash, work, [script.Replace('\\', '/'), .. arguments], new()
        {
            ["REQUESTED_TAG"] = requested,
            ["GITHUB_OUTPUT"] = output.Replace('\\', '/'),
            ["COOLIFY_FORCE_REBUILD"] = "false",
        });
    }

    private string RemoteRef(string branch) =>
        Git(work, "ls-remote", "origin", "refs/heads/" + branch);

    private static string Git(string directory, params string[] arguments) =>
        Run("git", directory, ["-c", "user.name=test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", "-c", "tag.gpgsign=false", .. arguments], []);

    private static string Run(string file, string directory, string[] arguments, Dictionary<string, string> environment)
    {
        var start = new ProcessStartInfo(file, arguments)
        {
            WorkingDirectory = directory,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
        };
        // Из git-хука тест получает GIT_DIR настоящего репозитория, и «origin» здесь стал бы настоящим.
        foreach (var name in start.Environment.Keys.Where(name => name.StartsWith("GIT_", StringComparison.OrdinalIgnoreCase)).ToArray())
        {
            start.Environment.Remove(name);
        }

        foreach (var (name, value) in environment)
        {
            start.Environment[name] = value;
        }

        using var process = Process.Start(start)!;
        var error = process.StandardError.ReadToEndAsync();
        var output = process.StandardOutput.ReadToEnd();
        process.WaitForExit();
        Assert.True(process.ExitCode == 0, $"{file} {string.Join(' ', arguments)}: {output}{error.Result}");
        return output.Trim();
    }

    private static string RepositoryRoot()
    {
        var directory = new DirectoryInfo(AppContext.BaseDirectory);
        while (directory is not null && !File.Exists(Path.Combine(directory.FullName, "AFK4.sln")))
        {
            directory = directory.Parent;
        }

        return directory?.FullName ?? throw new InvalidOperationException("Repository root was not found.");
    }
}
