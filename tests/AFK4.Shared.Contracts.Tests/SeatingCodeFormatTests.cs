using AFK4.Shared.Contracts.Devices;

namespace AFK4.Shared.Contracts.Tests;

public sealed class SeatingCodeFormatTests
{
    // Вставленный из сообщения или набранный с пробелом код — тот же код: клиенты чистят его так же.
    [Theory]
    [InlineData("482913", "482913")]
    [InlineData("482 913", "482913")]
    [InlineData(" 482-913 ", "482913")]
    [InlineData("٤٨٢٩١٣", "")]
    [InlineData(null, "")]
    public void Normalize_KeepsOnlyAsciiDigits(string? typed, string expected) =>
        Assert.Equal(expected, SeatingCodeFormat.Normalize(typed));

    [Fact]
    public void Length_IsSix() => Assert.Equal(6, SeatingCodeFormat.Length);
}
