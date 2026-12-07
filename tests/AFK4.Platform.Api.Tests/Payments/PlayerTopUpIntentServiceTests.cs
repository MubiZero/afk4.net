using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Identity;
using AFK4.Platform.Api.Payments;
using AFK4.Platform.Api.Payments.Eskhata;
using AFK4.Shared.Contracts.Players;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;

namespace AFK4.Platform.Api.Tests.Payments;

/// <summary>Заявка игрока на пополнение без HTTP: повтор попытки и отказ банка.</summary>
public sealed class PlayerTopUpIntentServiceTests
{
    private static readonly PlayerContext Player = new(Guid.NewGuid(), Guid.NewGuid(), PhoneVerified: true);

    private static readonly PlayerAccountEntity Account = new()
    {
        PlayerAccountId = Player.PlayerAccountId,
        OrganizationId = Player.OrganizationId,
        HomeBranchId = Guid.NewGuid()
    };

    [Theory]
    [InlineData(0, "counter", "Amount must be greater than zero.")]
    [InlineData(100, "card", "Method must be 'counter' or 'eskhata'.")]
    [InlineData(100, " Eskhata ", null)]
    [InlineData(100, null, null)]
    public void Validate_ChecksAmountAndMethod(long amount, string? method, string? expectedError)
    {
        Assert.Equal(expectedError, PlayerTopUpIntentService.Validate(new PlayerTopUpIntentRequest(amount, null, method)));
    }

    [Fact]
    public async Task CreateAsync_SameAttemptTwice_ReplaysTheFirstIntent()
    {
        await using var factory = new PlatformApiFactory();
        var request = new PlayerTopUpIntentRequest(5000, null, IdempotencyKey: "attempt-1");

        var first = await CreateAsync(factory, request);
        var repeat = await CreateAsync(factory, request);

        Assert.Equal(PlayerTopUpIntentStatus.Created, first.Status);
        Assert.Equal("TJS", first.Intent!.CurrencyCode);
        Assert.Equal(PlayerTopUpIntentStatus.Replayed, repeat.Status);
        Assert.Equal(first.Intent.PaymentIntentId, repeat.Intent!.PaymentIntentId);
        Assert.Equal(1, await CountIntentsAsync(factory));
    }

    [Fact]
    public async Task CreateAsync_BankBusy_IsConflictAndKeepsNoIntent()
    {
        await using var factory = new PlatformApiFactory(extraServices: services =>
        {
            services.RemoveAll<IEskhataMerchantClientFactory>();
            services.AddSingleton<IEskhataMerchantClientFactory>(new BusyBankFactory());
        });
        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var dbContext = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
            dbContext.EskhataMerchantConfigs.Add(new EskhataMerchantConfigEntity
            {
                EskhataMerchantConfigId = Guid.NewGuid(),
                OrganizationId = Player.OrganizationId,
                BaseUrl = "https://bank.test",
                CompanyId = "test-company",
                MerchantId = 7,
                HashKeyEncrypted = "unused",
                Status = EskhataMerchantConfigStatus.Configured,
                CreatedAtUtc = DateTimeOffset.UtcNow,
                UpdatedAtUtc = DateTimeOffset.UtcNow
            });
            await dbContext.SaveChangesAsync();
        }

        var result = await CreateAsync(factory, new PlayerTopUpIntentRequest(5000, null, "eskhata"));

        Assert.Equal(PlayerTopUpIntentStatus.Conflict, result.Status);
        Assert.Equal("online_payment_busy", result.Error);
        Assert.Equal(0, await CountIntentsAsync(factory));
    }

    private static async Task<PlayerTopUpIntentResult> CreateAsync(PlatformApiFactory factory, PlayerTopUpIntentRequest request)
    {
        await using var scope = factory.Services.CreateAsyncScope();
        var service = scope.ServiceProvider.GetRequiredService<PlayerTopUpIntentService>();
        return await service.CreateAsync(Player, Account, request, CancellationToken.None);
    }

    private static async Task<int> CountIntentsAsync(PlatformApiFactory factory)
    {
        await using var scope = factory.Services.CreateAsyncScope();
        var dbContext = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        return await dbContext.PaymentIntents.CountAsync();
    }

    private sealed class BusyBankFactory : IEskhataMerchantClientFactory
    {
        public Task<IEskhataMerchantClient?> CreateForOrganizationAsync(Guid organizationId, CancellationToken ct) =>
            Task.FromResult<IEskhataMerchantClient?>(new BusyBank());
    }

    private sealed class BusyBank : IEskhataMerchantClient
    {
        public Task<EskhataCreateOrderResult> CreateOrderAsync(
            string invoiceId, long amountMinor, string currencyCode, string description, int merchantId, CancellationToken ct) =>
            throw new HttpRequestException("отсутствует свободная касса");

        public Task<string?> GetOrderStatusAsync(
            string invoiceId, string orderId, long amountMinor, string currencyCode, int posId, CancellationToken ct) =>
            Task.FromResult<string?>(null);
    }
}
