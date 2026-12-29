using AFK4.Agent.Service.Cleanup;

namespace AFK4.Agent.Service.Tests.Cleanup;

public sealed class VdfTextTests
{
    private const string Config = """
        "InstallConfigStore"
        {
        	"Software"
        	{
        		"Valve"
        		{
        			"Steam"
        			{
        				"CellID"		"52"
        				"ConnectCache"
        				{
        					"a1b2c3"		"0200000062616e61{}6e61"
        				}
        				"BaseInstallFolder_1"		"D:\\Games\\Steam"
        			}
        		}
        	}
        }
        """;

    // Вход следующего игрока держится на ConnectCache; всё остальное в файле — настройки клиента и
    // папки библиотек, и их надо оставить как были.
    [Fact]
    public void RemovesTheLoginCache_AndKeepsEverythingElse()
    {
        var trimmed = VdfText.RemoveBlocks(Config, "ConnectCache", out var removed);

        Assert.Equal(1, removed);
        Assert.DoesNotContain("ConnectCache", trimmed, StringComparison.Ordinal);
        Assert.DoesNotContain("a1b2c3", trimmed, StringComparison.Ordinal);
        Assert.Contains("\"CellID\"\t\t\"52\"", trimmed, StringComparison.Ordinal);
        Assert.Contains("\"BaseInstallFolder_1\"\t\t\"D:\\\\Games\\\\Steam\"", trimmed, StringComparison.Ordinal);
        // Файл остаётся цельным: скобки сходятся, и Steam его прочитает.
        Assert.Equal(trimmed.Count(character => character == '{'), trimmed.Count(character => character == '}'));
        Assert.Equal(Config.Count(character => character == '{') - 2, trimmed.Count(character => character == '{'));
    }

    [Fact]
    public void WithoutTheBlock_TheFileIsUntouched()
    {
        const string text = "\"Steam\"\n{\n\t\"CellID\"\t\t\"52\"\n}\n";

        Assert.Equal(text, VdfText.RemoveBlocks(text, "ConnectCache", out var removed));
        Assert.Equal(0, removed);
    }

    // Ключ со значением-строкой — не блок: вырезать его значило бы сломать файл.
    [Fact]
    public void AKeyWithAStringValue_IsNotABlock()
    {
        const string text = "\"Steam\"\n{\n\t\"ConnectCache\"\t\t\"x\"\n}\n";

        Assert.Equal(text, VdfText.RemoveBlocks(text, "ConnectCache", out var removed));
        Assert.Equal(0, removed);
    }

    [Fact]
    public void BracesInsideQuotes_DoNotEndTheBlockEarly()
    {
        const string text = "\"A\"\n{\n\t\"ConnectCache\"\n\t{\n\t\t\"k\"\t\"}{\"\n\t}\n\t\"Keep\"\t\"1\"\n}\n";

        var trimmed = VdfText.RemoveBlocks(text, "connectcache", out var removed);

        Assert.Equal(1, removed);
        Assert.Equal("\"A\"\n{\n\t\"Keep\"\t\"1\"\n}\n", trimmed);
    }

    // Вход игрока в Steam снимается одним блоком: ключи входа, без настроек клиента клуба.
    [Fact]
    public void TheLoginCache_IsExtractedAsOneBlock()
    {
        var block = VdfText.ExtractBlock(Config, "ConnectCache");

        Assert.NotNull(block);
        Assert.StartsWith("\"ConnectCache\"", block, StringComparison.Ordinal);
        Assert.EndsWith("}", block, StringComparison.Ordinal);
        Assert.Contains("a1b2c3", block, StringComparison.Ordinal);
        Assert.DoesNotContain("CellID", block, StringComparison.Ordinal);
        Assert.Null(VdfText.ExtractBlock("\"Steam\"\n{\n\t\"ConnectCache\"\t\"x\"\n}\n", "ConnectCache"));
    }

    // На другом ПК вход вклеивается в config.vdf этого клуба: его настройки остаются как были.
    [Fact]
    public void TheLoginCache_GoesBackIntoAnotherClubsConfig_KeepingItsSettings()
    {
        var block = VdfText.ExtractBlock(Config, "ConnectCache")!;
        var otherClub = VdfText.RemoveBlocks(Config, "ConnectCache", out _).Replace("\"52\"", "\"7\"", StringComparison.Ordinal);

        var merged = VdfText.UpsertBlock(otherClub, "Steam", "ConnectCache", block);

        Assert.NotNull(merged);
        Assert.Equal(block, VdfText.ExtractBlock(merged, "ConnectCache"));
        Assert.Equal(otherClub, VdfText.RemoveBlocks(merged, "ConnectCache", out _));
        Assert.Equal(merged.Count(character => character == '{'), merged.Count(character => character == '}'));
    }

    [Fact]
    public void AnOldLoginCache_IsReplaced_NotDoubled()
    {
        const string text = "\"Steam\"\n{\n\t\"ConnectCache\"\n\t{\n\t\t\"old\"\t\"1\"\n\t}\n\t\"CellID\"\t\"52\"\n}\n";
        const string block = "\"ConnectCache\"\n\t{\n\t\t\"new\"\t\"2\"\n\t}";

        var merged = VdfText.UpsertBlock(text, "Steam", "ConnectCache", block);

        Assert.Equal("\"Steam\"\n{\n\t\"CellID\"\t\"52\"\n\t\"ConnectCache\"\n\t{\n\t\t\"new\"\t\"2\"\n\t}\n}\n", merged);
    }

    // Без блока Steam вклеивать некуда: файл не дописывается наугад.
    [Fact]
    public void WithoutTheParent_NothingIsMerged()
    {
        Assert.Null(VdfText.UpsertBlock("\"Other\"\n{\n}\n", "Steam", "ConnectCache", "\"ConnectCache\"\n{\n}"));
    }
}
