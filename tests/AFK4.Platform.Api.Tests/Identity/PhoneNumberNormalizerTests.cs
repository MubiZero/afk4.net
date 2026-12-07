using AFK4.Platform.Api.Identity;

namespace AFK4.Platform.Api.Tests.Identity;

public sealed class PhoneNumberNormalizerTests
{
    [Theory]
    [InlineData("+992 93 738-00-70", "992937380070")]
    [InlineData("992937380070", "992937380070")]
    [InlineData("+992-93-738-00-70", "992937380070")]
    [InlineData("  +7 (916) 123-45-67 ", "79161234567")]
    public void Normalize_StripsFormatting_KeepsDigits(string raw, string expected)
    {
        Assert.Equal(expected, PhoneNumberNormalizer.Normalize(raw));
    }

    // Приложение шлёт девять местных цифр: это номер в Таджикистане, и код страны дописывает сервер.
    [Theory]
    [InlineData("937380070", "992937380070")]
    [InlineData("93 738-00-70", "992937380070")]
    [InlineData("(93) 738 00 70", "992937380070")]
    public void Normalize_NineLocalDigits_AreTajik(string raw, string expected)
    {
        Assert.Equal(expected, PhoneNumberNormalizer.Normalize(raw));
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("   ")]
    [InlineData("93738007")]             // 8 digits: neither local nor with a code
    [InlineData("9373800701")]           // 10 digits: not a Tajik local form
    [InlineData("12345")]                // too short
    [InlineData("9929373800701234567")]  // 19 digits — too long
    [InlineData("abc-def")]              // no digits
    public void Normalize_RejectsInvalid_ReturnsNull(string? raw)
    {
        Assert.Null(PhoneNumberNormalizer.Normalize(raw));
    }
}
