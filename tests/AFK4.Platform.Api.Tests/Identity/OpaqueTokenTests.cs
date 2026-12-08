using System.Security.Cryptography;
using System.Text;
using AFK4.Platform.Api.Identity;

namespace AFK4.Platform.Api.Tests.Identity;

public sealed class OpaqueTokenTests
{
    // Токены, уже выданные клиентам, должны пережить обновление сервера: формат и хеш менять нельзя.
    [Fact]
    public void Create_IsGuidWithoutDashesDotAnd64HexCharacters()
    {
        var tokenId = Guid.NewGuid();

        var token = OpaqueToken.Create(tokenId);

        var parts = token.Split('.');
        Assert.Equal(tokenId.ToString("N"), parts[0]);
        Assert.Equal(64, parts[1].Length);
        Assert.Matches("^[0-9A-F]{64}$", parts[1]);
    }

    [Fact]
    public void Hash_IsSha256OfTheWholeTokenString()
    {
        var token = OpaqueToken.Create(Guid.NewGuid());

        Assert.Equal(SHA256.HashData(Encoding.UTF8.GetBytes(token)), OpaqueToken.Hash(token));
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("not-a-token")]
    [InlineData("a.b.c")]
    public void TryReadId_RejectsMalformedTokens(string? token)
    {
        Assert.False(OpaqueToken.TryReadId(token, out _));
    }

    [Fact]
    public void TryReadId_ReadsTheIdOfAFreshToken()
    {
        var (tokenId, token) = OpaqueToken.CreateNew();

        Assert.True(OpaqueToken.TryReadId(token, out var read));
        Assert.Equal(tokenId, read);
    }
}
