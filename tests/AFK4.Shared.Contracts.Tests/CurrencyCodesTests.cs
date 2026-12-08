using AFK4.Shared.Contracts.Billing;

namespace AFK4.Shared.Contracts.Tests;

public sealed class CurrencyCodesTests
{
    [Theory]
    [InlineData("TJS", true)]
    [InlineData(" usd ", true)]
    [InlineData("TJ", false)]
    [InlineData("TJS1", false)]
    [InlineData("T1S", false)]
    [InlineData("", false)]
    [InlineData(null, false)]
    public void IsValid_acceptsExactlyThreeLatinLetters(string? code, bool expected)
    {
        Assert.Equal(expected, CurrencyCodes.IsValid(code));
    }
}
