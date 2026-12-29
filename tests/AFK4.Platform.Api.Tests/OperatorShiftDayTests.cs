using System.Net;
using System.Net.Http.Json;
using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Identity;
using AFK4.Shared.Contracts.Billing;
using AFK4.Shared.Contracts.Payments;
using AFK4.Shared.Contracts.Pos;
using AFK4.Shared.Contracts.Reports;
using AFK4.Shared.Contracts.Sessions;
using AFK4.Shared.Contracts.Shifts;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace AFK4.Platform.Api.Tests;

/// <summary>
/// Весь день роли «Администратор» (operator) за стойкой: открыть смену, продать из бара, внести и изъять
/// наличные, снять X-отчёт, закрыть смену и получить Z. Раньше половина этих шагов отвечала 403.
/// </summary>
public sealed class OperatorShiftDayTests
{
    private static string Org => $"/api/organizations/{TestIds.OrganizationId:D}";
    private static string Branch => $"{Org}/branches/{TestIds.BranchId:D}";

    [Fact]
    public async Task Operator_WalksTheWholeShift()
    {
        await using var factory = new PlatformApiFactory();
        using var client = factory.CreateClient();
        await StaffAuthTestHelper.AuthorizeAsAsync(factory, client, OrganizationRoleNames.Operator);
        var productId = await SeedProductAsync(factory, price: 1200, cost: 700, stock: 5);
        await SeedSupervisorAsync(factory, "Старший смены", active: true);
        await SeedSupervisorAsync(factory, "Уволенный", active: false);

        Assert.Equal(HttpStatusCode.NotFound, (await client.GetAsync($"{Branch}/shifts/last-closed")).StatusCode);
        var shift = await PostAsync<ShiftDto>(client, $"{Branch}/shifts/open",
            new OpenShiftRequest(TestIds.OrganizationId, Tjs(10_000), "", "day-open"));

        var catalog = await client.GetFromJsonAsync<List<PosProductDto>>($"{Branch}/pos/catalog");
        var product = Assert.Single(catalog!);
        Assert.Equal(5, product.StockOnHand);
        Assert.Equal(0, product.AvgCostMinorUnits);
        (await client.GetAsync($"{Branch}/pos/categories")).EnsureSuccessStatusCode();

        var sale = await PostAsync<PosSaleDto>(client, $"{Branch}/pos/sales",
            new CreatePosSaleRequest(TestIds.OrganizationId, shift.ShiftId, [new CreatePosSaleLineDto(productId, 2)], "day-sale"));
        await PostAsync<PosSaleDto>(client, $"{Org}/pos/sales/{sale.PosSaleId:D}/settlements",
            new SettlePosSaleRequest(TestIds.OrganizationId, [new PaymentPartDto(PaymentMethodNames.Cash, Tjs(2_400))], "", "day-pay"));

        await PostAsync<CashMovementDto>(client, $"{Org}/shifts/{shift.ShiftId:D}/cash-movements",
            new RecordCashMovementRequest(TestIds.OrganizationId, CashMovementTypeNames.CashIn, Tjs(500), "размен", "day-in"));
        await PostAsync<CashMovementDto>(client, $"{Org}/shifts/{shift.ShiftId:D}/cash-movements",
            new RecordCashMovementRequest(TestIds.OrganizationId, CashMovementTypeNames.CashOut, Tjs(1_000), "инкассация", "day-out"));

        // X-отчёт: каждая строка сверки на месте и складывается в ожидаемое.
        var x = (await client.GetFromJsonAsync<ShiftRevenueDto>($"{Branch}/shifts/revenue/current"))!;
        Assert.Equal(2_400, x.Cash.CashSales.MinorUnits);
        Assert.Equal(500, x.Cash.CashIn.MinorUnits);
        Assert.Equal(1_000, x.Cash.CashOut.MinorUnits);
        Assert.Equal(11_900, x.Cash.Expected.MinorUnits);
        Assert.Equal(
            x.Cash.Expected.MinorUnits,
            x.Cash.Starting.MinorUnits + x.Cash.CashSales.MinorUnits + x.Cash.TopUps.MinorUnits
                + x.Cash.DebtPayments.MinorUnits + x.Cash.CashIn.MinorUnits - x.Cash.CashOut.MinorUnits);
        (await client.GetAsync($"{Org}/shifts/{shift.ShiftId:D}/tips")).EnsureSuccessStatusCode();
        (await client.GetAsync($"{Branch}/tips/owed")).EnsureSuccessStatusCode();
        var receipts = await client.GetFromJsonAsync<SalesReportResultDto>($"{Branch}/shifts/current/sales");
        Assert.Equal(sale.PosSaleId, Assert.Single(receipts!.Rows).PosSaleId);

        // Расхождение сверх допуска: подписанта есть из кого выбрать, себя и открывшего в списке нет.
        var context = (await client.GetFromJsonAsync<ShiftCloseContextDto>($"{Org}/shifts/{shift.ShiftId:D}/close-context"))!;
        var signer = Assert.Single(context.Signers);
        Assert.Equal("Старший смены", signer.DisplayName);
        // Уволенного не принимают и по идентификатору, мимо списка.
        Guid firedId;
        await using (var scope = factory.Services.CreateAsyncScope())
        {
            firedId = (await scope.ServiceProvider.GetRequiredService<PlatformDbContext>().StaffUsers
                .SingleAsync(user => user.DisplayName == "Уволенный")).StaffUserId;
        }

        var fired = await client.PostAsJsonAsync($"{Org}/shifts/{shift.ShiftId:D}/close",
            new CloseShiftRequest(TestIds.OrganizationId, Tjs(1_000), "недостача", "day-fired", firedId, "подпись уволенного", "246810"));
        Assert.Equal(HttpStatusCode.BadRequest, fired.StatusCode);

        await PostAsync<ShiftDto>(client, $"{Org}/shifts/{shift.ShiftId:D}/close",
            new CloseShiftRequest(TestIds.OrganizationId, Tjs(11_900), "сдал", "day-close"));

        var z = (await client.GetFromJsonAsync<ShiftRevenueDto>($"{Org}/shifts/{shift.ShiftId:D}/revenue"))!;
        Assert.Equal(ShiftStateNames.Closed, z.State);
        Assert.Equal(2_400, z.Earned.Goods.MinorUnits);
        Assert.Equal(11_900, z.Cash.Counted!.MinorUnits);
        Assert.Equal(0, z.Cash.Difference!.MinorUnits);
        var last = (await client.GetFromJsonAsync<ShiftDto>($"{Branch}/shifts/last-closed"))!;
        Assert.Equal(11_900, last.CountedCash!.MinorUnits);

        Assert.Empty((await client.GetFromJsonAsync<SalesReportResultDto>($"{Branch}/shifts/current/sales"))!.Rows);

        // Прошлые смены и отчёты клуба роли по-прежнему не видны.
        Assert.Equal(HttpStatusCode.Forbidden, (await client.GetAsync($"{Branch}/shifts/revenue")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await client.GetAsync($"{Branch}/reports/sales")).StatusCode);
    }

    // Наличные двигает только тот, чей это ящик; чужой итог смены без права на отчёты не отдаётся.
    [Fact]
    public async Task Operator_CannotTouchSomeoneElsesShift()
    {
        await using var factory = new PlatformApiFactory();
        using var client = factory.CreateClient();
        await StaffAuthTestHelper.AuthorizeAsAsync(factory, client, OrganizationRoleNames.Operator);
        var shift = await PostAsync<ShiftDto>(client, $"{Branch}/shifts/open",
            new OpenShiftRequest(TestIds.OrganizationId, Tjs(10_000), "", "other-open"));
        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
            (await db.Shifts.SingleAsync(candidate => candidate.ShiftId == shift.ShiftId)).OpenedByStaffUserId = Guid.NewGuid();
            await db.SaveChangesAsync();
        }

        var movement = await client.PostAsJsonAsync($"{Org}/shifts/{shift.ShiftId:D}/cash-movements",
            new RecordCashMovementRequest(TestIds.OrganizationId, CashMovementTypeNames.CashOut, Tjs(1_000), "чужое", "other-out"));

        Assert.Equal(HttpStatusCode.Forbidden, movement.StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await client.GetAsync($"{Org}/shifts/{shift.ShiftId:D}/revenue")).StatusCode);
    }

    private static MoneyDto Tjs(long minorUnits) => new("TJS", minorUnits);

    private static async Task<T> PostAsync<T>(HttpClient client, string url, object body)
    {
        var response = await client.PostAsJsonAsync<object>(url, body);
        Assert.True(response.IsSuccessStatusCode, $"{url}: {(int)response.StatusCode} {await response.Content.ReadAsStringAsync()}");
        return (await response.Content.ReadFromJsonAsync<T>())!;
    }

    private static async Task<Guid> SeedProductAsync(PlatformApiFactory factory, long price, long cost, int stock)
    {
        var categoryId = Guid.NewGuid();
        var productId = Guid.NewGuid();
        var now = DateTimeOffset.Parse("2026-05-13T10:00:00Z");
        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        db.PosProductCategories.Add(new PosProductCategoryEntity
        {
            CategoryId = categoryId, OrganizationId = TestIds.OrganizationId, BranchId = TestIds.BranchId,
            Name = "Напитки", IsActive = true, CreatedAtUtc = now
        });
        db.PosProducts.Add(new PosProductEntity
        {
            ProductId = productId, OrganizationId = TestIds.OrganizationId, BranchId = TestIds.BranchId,
            CategoryId = categoryId, Name = "Cola", Sku = "cola", CurrencyCode = "TJS", PriceMinorUnits = price,
            AvgCostMinorUnits = cost, TrackStock = true, IsActive = true, CreatedAtUtc = now
        });
        db.StockMovements.Add(new StockMovementEntity
        {
            StockMovementId = Guid.NewGuid(), OrganizationId = TestIds.OrganizationId, BranchId = TestIds.BranchId,
            ProductId = productId, MovementType = AFK4.Shared.Contracts.Inventory.StockMovementTypeNames.Purchase, QuantityDelta = stock, CreatedAtUtc = now
        });
        await db.SaveChangesAsync();
        return productId;
    }

    private static async Task SeedSupervisorAsync(PlatformApiFactory factory, string name, bool active)
    {
        var staffUserId = Guid.NewGuid();
        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        db.StaffUsers.Add(new StaffUserEntity
        {
            StaffUserId = staffUserId, OrganizationId = TestIds.OrganizationId, UserName = $"{staffUserId:N}@afk4.test",
            NormalizedUserName = $"{staffUserId:N}@AFK4.TEST", DisplayName = name, IsActive = active,
            PasswordHash = new Microsoft.AspNetCore.Identity.PasswordHasher<StaffUserEntity>().HashPassword(null!, "246810"),
            CreatedAtUtc = DateTimeOffset.Parse("2026-05-12T00:00:00Z")
        });
        db.StaffRoleAssignments.Add(new StaffRoleAssignmentEntity
        {
            StaffRoleAssignmentId = Guid.NewGuid(), StaffUserId = staffUserId, OrganizationId = TestIds.OrganizationId,
            BranchId = TestIds.BranchId, RoleName = OrganizationRoleNames.ShiftSupervisor
        });
        await db.SaveChangesAsync();
    }
}
