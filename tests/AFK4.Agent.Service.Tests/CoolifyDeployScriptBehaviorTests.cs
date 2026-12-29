using System.Management.Automation;
using System.Management.Automation.Runspaces;

namespace AFK4.Agent.Service.Tests;

/// <summary>
/// Настоящий scripts/coolify-deploy.ps1 с подставным Coolify: функции перекрывают командлеты, сети нет.
/// </summary>
public sealed class CoolifyDeployScriptBehaviorTests
{
    private const string Commit = "1111111111111111111111111111111111111111";
    private const string Previous = "2222222222222222222222222222222222222222";

    [Theory]
    // Deployment пропал (404): в проде успех только если отвечает именно выпускаемый коммит.
    [InlineData("gone", Commit, false, true)]
    [InlineData("gone", Previous, false, false)]
    [InlineData("gone", "", false, false)]
    // Staging: пропажа значит, что нас обогнал более свежий пуш.
    [InlineData("gone", Previous, true, true)]
    // Coolify сказал finished, а отвечает старый контейнер: провал.
    [InlineData("finished", Previous, false, false)]
    [InlineData("finished", Commit, false, true)]
    // Coolify не передаёт коммит в сборку: выпуск не ломаем, но предупреждаем.
    [InlineData("finished", "", false, true)]
    [InlineData("finished", "unknown", false, true)]
    public void DeploySucceedsOnlyWhenTheReleasedVersionAnswers(string deployment, string running, bool allowSupersede, bool succeeds)
    {
        Environment.SetEnvironmentVariable("COOLIFY_API_TOKEN", "test-token");
        Environment.SetEnvironmentVariable("COOLIFY_BASE_URL", "http://coolify.invalid");

        const string Fakes = """
            param($Deployment, $Running)
            class CoolifyGone : System.Exception { [object] $Response }
            $global:fakeState = $Deployment
            $global:fakeCommit = $Running
            function global:Write-Host { param([Parameter(ValueFromRemainingArguments)] $Rest) }
            function global:Start-Sleep { param($Seconds) }
            function global:Invoke-RestMethod {
                param($Method, $Uri, $Headers, $TimeoutSec)
                if ($Uri -like '*/api/v1/deploy[?]*') {
                    return [pscustomobject]@{ deployments = @([pscustomobject]@{ deployment_uuid = 'd1' }) }
                }
                if ($Uri -like '*/api/v1/deployments/*') {
                    if ($global:fakeState -eq 'gone') {
                        $failure = [CoolifyGone]::new()
                        $failure.Response = [pscustomobject]@{ StatusCode = [pscustomobject]@{ value__ = 404 } }
                        throw $failure
                    }
                    return [pscustomobject]@{ status = $global:fakeState }
                }
                return [pscustomobject]@{ status = 'ok'; commit = $global:fakeCommit }
            }
            """;

        // CreateDefault2: только ядро. Обычный набор требует ConsoleHost, которого в SDK-пакете нет.
        using var shell = PowerShell.Create(InitialSessionState.CreateDefault2());
        shell.AddScript(Fakes).AddParameter("Deployment", deployment).AddParameter("Running", running).Invoke();
        shell.Commands.Clear();
        shell.AddScript(File.ReadAllText(Path.Combine(RepositoryRoot(), "scripts", "coolify-deploy.ps1")))
            .AddParameter("AppUuid", "app")
            .AddParameter("HealthUrl", "http://api.invalid/api/health")
            .AddParameter("ExpectedCommit", Commit)
            .AddParameter("AllowSupersede", allowSupersede);

        Exception? failure = null;
        try
        {
            shell.Invoke();
        }
        catch (RuntimeException error)
        {
            failure = error;
        }

        Assert.True(succeeds == (failure is null && shell.Streams.Error.Count == 0),
            failure?.Message ?? string.Join("; ", shell.Streams.Error.Select(error => error.ToString())));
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
