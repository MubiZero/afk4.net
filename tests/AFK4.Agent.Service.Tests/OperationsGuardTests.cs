using System.Text.RegularExpressions;
using System.Xml.Linq;

namespace AFK4.Agent.Service.Tests;

/// <summary>Ворота эксплуатации: монитор, пути выкладки, шаблон окружения и образы не расходятся с кодом.</summary>
public sealed class OperationsGuardTests
{
    [Fact]
    public void UptimeMonitor_LooksForWhatTheSpaPagesReallyContain_AndWatchesBackups()
    {
        var worker = Read("deploy/cloudflare/staging-uptime-monitor/worker.js");

        foreach (var (monitor, page) in new[]
        {
            ("control-plane-spa-shell", "src/AFK4.PlatformControl.Web/index.html"),
            ("panel-spa-shell", "src/AFK4.OrganizationAdmin.Web/index.html"),
        })
        {
            var keyword = Regex.Match(worker, $@"name: '{monitor}',[^}}]*?expectBody: '([^']+)'").Groups[1].Value;
            Assert.NotEqual("", keyword);
            Assert.Contains(keyword, Read(page), StringComparison.Ordinal);
        }

        Assert.Contains("https://updates.afk4.net/", worker, StringComparison.Ordinal);
        Assert.Contains("kind: 'backup'", worker, StringComparison.Ordinal);
        Assert.Contains("'r2_bucket', 'name': 'BACKUPS'", Read("scripts/deploy-staging-uptime-monitor.sh"), StringComparison.Ordinal);
    }

    // Всё, из чего собирается образ API, обязано поднимать выкладку на staging: иначе тексты из
    // locales/ впервые увидят прод.
    [Fact]
    public void StagingDeploy_TriggersOnEverythingThePlatformApiImageIsBuiltFrom()
    {
        var workflow = Read(".github/workflows/coolify-staging-deploy.yml");
        var filters = Regex.Matches(workflow, "(?m)^\\s+- \"([^\"]+)\"\\s*$").Select(match => match.Groups[1].Value).ToArray();
        var pending = new Queue<string>(["src/AFK4.Platform.Api/AFK4.Platform.Api.csproj"]);
        var inputs = new List<string>();
        while (pending.TryDequeue(out var project))
        {
            inputs.Add(project);
            var folder = Path.GetDirectoryName(Path.Combine(RepositoryRoot(), project))!;
            var xml = XDocument.Load(Path.Combine(RepositoryRoot(), project));
            string Relative(string include) => Path.GetRelativePath(RepositoryRoot(),
                Path.GetFullPath(Path.Combine(folder, include.Replace('\\', '/')))).Replace('\\', '/');

            inputs.AddRange(xml.Descendants("EmbeddedResource").Select(item => Relative(item.Attribute("Include")!.Value)));
            foreach (var reference in xml.Descendants("ProjectReference"))
            {
                pending.Enqueue(Relative(reference.Attribute("Include")!.Value));
            }
        }

        var missed = inputs.Where(input => !filters.Any(filter =>
            filter.EndsWith("/**", StringComparison.Ordinal) ? input.StartsWith(filter[..^2], StringComparison.Ordinal) : input == filter));

        Assert.Empty(missed);
    }

    [Fact]
    public void EnvTemplate_NamesEveryConfigurationSectionOfThePlatformApi()
    {
        var template = Read("deploy/coolify/staging.env.template");
        var sections = Directory.EnumerateFiles(Path.Combine(RepositoryRoot(), "src", "AFK4.Platform.Api"), "*.cs", SearchOption.AllDirectories)
            .SelectMany(file => Regex.Matches(File.ReadAllText(file),
                "const string (?:SectionName|ConfigurationSection) = \"([^\"]+)\"|GetSection\\(\"([^\"]+)\"\\)"))
            .Select(match => (match.Groups[1].Value + match.Groups[2].Value).Replace(":", "__", StringComparison.Ordinal))
            .Distinct();

        Assert.Equal([], sections.Where(section => !template.Contains(section + "__", StringComparison.Ordinal)).ToArray());
    }

    // Откат на прежний тег пересобирает образ: плавающая база собрала бы уже не то, что работало.
    [Fact]
    public void Dockerfiles_PinBaseImagesAndUseTheSameBunAsCi()
    {
        var api = Read("src/AFK4.Platform.Api/Dockerfile");
        Assert.Matches(@"dotnet/sdk:10\.0\.\d+ ", api);
        Assert.Matches(@"dotnet/aspnet:10\.0\.\d+ ", api);
        Assert.Contains("ENV SOURCE_COMMIT=$SOURCE_COMMIT", api, StringComparison.Ordinal);

        var bun = Regex.Match(Read(".github/workflows/package-smoke.yml"), @"bun-version: (\S+)").Groups[1].Value;
        foreach (var path in new[] { "deploy/coolify/organization-admin.Dockerfile", "deploy/coolify/platform-control.Dockerfile" })
        {
            Assert.Contains($"FROM oven/bun:{bun} AS build", Read(path), StringComparison.Ordinal);
        }
    }

    // add_header в location отменяет серверные, поэтому набор обязан стоять в каждом таком блоке.
    [Theory]
    [InlineData("deploy/coolify/organization-admin.nginx.conf")]
    [InlineData("deploy/coolify/platform-control.nginx.conf")]
    public void SpaServers_SendSecurityHeadersFromEveryBlockThatAddsHeaders(string path)
    {
        var config = Read(path);
        var blocksWithHeaders = 1 + Regex.Count(config, "add_header Cache-Control");

        foreach (var header in new[] { "X-Content-Type-Options \"nosniff\"", "Referrer-Policy", "frame-ancestors 'self'" })
        {
            Assert.Equal(blocksWithHeaders, Regex.Count(config, $"add_header [^\\n]*{Regex.Escape(header)}"));
        }
    }

    private static string Read(string relativePath) =>
        File.ReadAllText(Path.Combine(RepositoryRoot(), relativePath)).Replace("\r\n", "\n", StringComparison.Ordinal);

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
