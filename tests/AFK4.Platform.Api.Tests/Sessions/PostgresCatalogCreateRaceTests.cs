using AFK4.Platform.Api.Inventory;
using AFK4.Shared.Contracts.Common;
using AFK4.Shared.Contracts.Billing;
using AFK4.Shared.Contracts.Inventory;
using AFK4.Shared.Contracts.Pos;
using Microsoft.EntityFrameworkCore;

namespace AFK4.Platform.Api.Tests.Sessions;

public sealed class PostgresCatalogCreateRaceTests
{
    // Двойное нажатие «Создать»: раньше проигравший получал 409 version_conflict вместо записанного ответа.
    [PostgresSessionFact]
    public async Task ParallelCreatesWithTheSameKey_AllAnswerWithTheRecordedResult()
    {
        await using var database = await SessionStartPostgresFixture.CreateAsync(
            Environment.GetEnvironmentVariable(PostgresSessionFactAttribute.EnvironmentVariable)!);
        await database.SeedAsync();

        async Task<T[]> RaceAsync<T>(Func<EfInventoryService, Task<T>> create) =>
            await Task.WhenAll(Enumerable.Range(0, 6).Select(_ => Task.Run(async () =>
            {
                await using var db = database.CreateDbContext();
                return await create(new EfInventoryService(db, TimeProvider.System));
            })));

        for (var round = 0; round < 5; round++)
        {
            var categories = await RaceAsync(service => service.CreateCategoryAsync(
                database.BranchId, database.StaffUserId,
                new CreateProductCategoryRequest(database.OrganizationId, $"Напитки {round}", $"category-{round}"),
                CancellationToken.None));
            Assert.All(categories, result => Assert.True(result.Succeeded, result.Code ?? result.Error));
            var categoryId = Assert.Single(categories.Select(result => result.Response!.CategoryId).Distinct());

            var products = await RaceAsync(service => service.CreateProductAsync(
                database.BranchId, database.StaffUserId,
                new CreateProductRequest(
                    database.OrganizationId, categoryId, "Кола", $"cola-{round}", new MoneyDto("TJS", 1000),
                    trackStock: true, allowNegativeStock: false, idempotencyKey: $"product-{round}"),
                CancellationToken.None));
            Assert.All(products, result => Assert.True(result.Succeeded, result.Code ?? result.Error));
            var productId = Assert.Single(products.Select(result => result.Response!.ProductId).Distinct());

            var movements = await RaceAsync(service => service.CreateStockMovementAsync(
                database.BranchId, database.StaffUserId,
                new CreateStockMovementRequest(
                    database.OrganizationId, productId, StockMovementTypeNames.Purchase, 5, new MoneyDto("TJS", 500),
                    "приход", $"stock-{round}"),
                CancellationToken.None));
            Assert.All(movements, result => Assert.True(result.Succeeded, result.Code ?? result.Error));
        }

        await using var verification = database.CreateDbContext();
        Assert.Equal(5, await verification.PosProducts.CountAsync());
        Assert.Equal(25, await verification.StockMovements.SumAsync(movement => movement.QuantityDelta));
    }
}
