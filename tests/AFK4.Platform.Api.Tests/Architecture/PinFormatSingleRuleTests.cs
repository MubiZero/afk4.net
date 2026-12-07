using System.Text.RegularExpressions;

namespace AFK4.Platform.Api.Tests.Architecture;

/// <summary>
/// Раньше порогов ПИН-кода было три — у сотрудника, у владельца клуба и у администратора
/// платформы, — и совпадали они только на бумаге. Теперь каждая из этих дверей обязана спрашивать
/// <c>PinFormat</c> и не заводить своего порога.
/// </summary>
public sealed class PinFormatSingleRuleTests
{
    [Theory]
    [InlineData("Endpoints/EndpointHelpers.Validation.cs")]
    [InlineData("Platform/Tenancy/EfPlatformOrganizationService.cs")]
    [InlineData("Platform/Identity/PlatformAdminDirectoryService.cs")]
    public void TheDoorAsksPinFormatAndKeepsNoThresholdOfItsOwn(string path)
    {
        var source = File.ReadAllText(SourcePath(path));

        Assert.Contains("PinFormat.IsWellFormed", source, StringComparison.Ordinal);
        Assert.DoesNotMatch(new Regex("MinP(assword|in)Length|MinimumStaffPasswordLength"), source);
    }

    private static string SourcePath(string relativePath)
    {
        var directory = new DirectoryInfo(AppContext.BaseDirectory);
        while (directory is not null && !File.Exists(Path.Combine(directory.FullName, "AFK4.sln")))
        {
            directory = directory.Parent;
        }

        Assert.NotNull(directory);
        return Path.Combine(directory!.FullName, "src", "AFK4.Platform.Api", relativePath);
    }
}
