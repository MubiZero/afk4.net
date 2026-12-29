using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using AFK4.Platform.Api.Audit;
using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Identity;
using AFK4.Platform.Api.Tests.Shop;
using AFK4.Shared.Contracts.Billing;
using AFK4.Shared.Contracts.Inventory;
using AFK4.Shared.Contracts.Payments;
using AFK4.Shared.Contracts.Pos;
using AFK4.Shared.Contracts.Receipts;
using AFK4.Shared.Contracts.Sessions;
using AFK4.Shared.Contracts.Shifts;
using AFK4.Shared.Contracts.Shop;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.DependencyInjection;

namespace AFK4.Platform.Api.Tests;

public sealed class PosEndpointTests
{
    private static readonly Guid UnknownShiftId = Guid.Parse("11111111-aaaa-4111-8111-111111111111");
    private static readonly Guid UnknownSaleId = Guid.Parse("22222222-aaaa-4222-8222-222222222222");
    private static readonly Guid UnknownReceiptId = Guid.Parse("33333333-aaaa-4333-8333-333333333333");
    private static readonly Guid UnknownProductId = Guid.Parse("77777777-aaaa-4777-8777-777777777777");
    private static readonly Guid UnknownBarcodeId = Guid.Parse("88888888-aaaa-4888-8888-888888888888");

    [Fact]
    public async Task Phase6Endpoints_WithoutBearer_ReturnUnauthorized()
    {
        await using var factory = new PlatformApiFactory();
        using var client = factory.CreateClient();

        foreach (var endpoint in CreateEndpointCases(UnknownShiftId, UnknownSaleId, UnknownReceiptId, UnknownProductId, UnknownBarcodeId))
        {
            using var response = await SendAsync(client, endpoint);

            Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
        }
    }

    [Fact]
    public async Task Phase6Endpoints_WithUnauthorizedRole_ReturnForbidden()
    {
        await using var factory = new PlatformApiFactory();
        using var client = factory.CreateClient();
        await StaffAuthTestHelper.AuthorizeAsAsync(factory, client, OrganizationRoleNames.Technician);

        // Technician has ViewInventory but not ManageInventoryStock.
        // GET endpoints requiring only ViewInventory (catalog, stock-movements, barcodes) return 200 for Technician, so they are excluded.
        foreach (var endpoint in CreateEndpointCases(UnknownShiftId, UnknownSaleId, UnknownReceiptId, UnknownProductId, UnknownBarcodeId)
                     .Where(endpoint =>
                         endpoint.Path != $"/api/organizations/{TestIds.OrganizationId:D}/branches/{TestIds.BranchId:D}/pos/catalog" &&
                         endpoint.Path != $"/api/organizations/{TestIds.OrganizationId:D}/branches/{TestIds.BranchId:D}/inventory/stock-movements" &&
                         !(endpoint.Method == HttpMethod.Get &&
                           endpoint.Path == $"/api/organizations/{TestIds.OrganizationId:D}/branches/{TestIds.BranchId:D}/pos/products/{UnknownProductId:D}/barcodes")))
        {
            using var response = await SendAsync(client, endpoint);

            Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
        }
    }

    // Продавец читает то, что продаёт; журнал склада и закупочные цены остаются складу.
    [Fact]
    public async Task InventoryReads_WithCashierWithoutInventoryView_ServeOnlyTheSalesCatalog()
    {
        await using var factory = new PlatformApiFactory();
        using var client = factory.CreateClient();
        await StaffAuthTestHelper.AuthorizeAsAsync(factory, client, OrganizationRoleNames.Operator);
        var branch = $"/api/organizations/{TestIds.OrganizationId:D}/branches/{TestIds.BranchId:D}";

        var catalogResponse = await client.GetAsync($"{branch}/pos/catalog");
        var categoriesResponse = await client.GetAsync($"{branch}/pos/categories");
        var stockHistoryResponse = await client.GetAsync($"{branch}/inventory/stock-movements");

        Assert.Equal(HttpStatusCode.OK, catalogResponse.StatusCode);
        Assert.Equal(HttpStatusCode.OK, categoriesResponse.StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, stockHistoryResponse.StatusCode);
    }

    [Fact]
    public async Task SettleSale_WithMultipartPayment_ReturnsPaidSaleAndAuditsPartCount()
    {
        await using var factory = new PlatformApiFactory();
        using var client = factory.CreateClient();
        await StaffAuthTestHelper.AuthorizeAsAsync(factory, client, OrganizationRoleNames.BranchManager);
        var saleId = await SeedDraftSaleAsync(factory, totalMinorUnits: 10_000);

        using var response = await client.PostAsJsonAsync(
            $"/api/organizations/{TestIds.OrganizationId:D}/pos/sales/{saleId:D}/settlements",
            new SettlePosSaleRequest(
                TestIds.OrganizationId,
                [
                    new PaymentPartDto(PaymentMethodNames.CardManual, new MoneyDto("TJS", 2_000)),
                    new PaymentPartDto(PaymentMethodNames.Cash, new MoneyDto("TJS", 8_000))
                ],
                "operator POS checkout",
                "settlement-multipart-001"));

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var paid = await response.Content.ReadFromJsonAsync<PosSaleDto>();
        Assert.NotNull(paid);
        Assert.Equal(PosSaleStateNames.Paid, paid.State);

        await using var scope = factory.Services.CreateAsyncScope();
        var dbContext = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        var payments = await dbContext.Payments
            .Where(payment => payment.PosSaleId == saleId && payment.PaymentKind == "payment")
            .OrderBy(payment => payment.PaymentMethod)
            .ToListAsync();
        Assert.Equal(2, payments.Count);
        Assert.Equal(10_000, payments.Sum(payment => payment.AmountMinorUnits));

        var audit = await dbContext.AuditRecords
            .SingleAsync(record => record.Action == AuditActionNames.PayPosSale && record.TargetId == saleId.ToString("D"));
        using var details = JsonDocument.Parse(audit.DetailsJson);
        Assert.Equal(2, details.RootElement.GetProperty("paymentPartCount").GetInt32());
    }

    [Fact]
    public async Task SettleSale_WithWrongOrganization_ReturnsStableBadRequest()
    {
        await using var factory = new PlatformApiFactory();
        using var client = factory.CreateClient();
        await StaffAuthTestHelper.AuthorizeAsAsync(factory, client, OrganizationRoleNames.BranchManager);
        var saleId = await SeedDraftSaleAsync(factory, totalMinorUnits: 1_200);

        using var response = await client.PostAsJsonAsync(
            $"/api/organizations/{TestIds.OrganizationId:D}/pos/sales/{saleId:D}/settlements",
            new SettlePosSaleRequest(
                Guid.NewGuid(),
                [new PaymentPartDto(PaymentMethodNames.Cash, new MoneyDto("TJS", 1_200))],
                "wrong organization",
                "settlement-wrong-org-001"));

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Equal(
            "organization_scope_mismatch",
            (await response.Content.ReadFromJsonAsync<PosErrorBody>())!.Error);
    }

    [Fact]
    public async Task SettleSale_WithInvalidSplit_ReturnsStableCodeWithoutInternalDetail()
    {
        await using var factory = new PlatformApiFactory();
        using var client = factory.CreateClient();
        await StaffAuthTestHelper.AuthorizeAsAsync(factory, client, OrganizationRoleNames.BranchManager);
        var saleId = await SeedDraftSaleAsync(factory, totalMinorUnits: 1_200);

        using var response = await client.PostAsJsonAsync(
            $"/api/organizations/{TestIds.OrganizationId:D}/pos/sales/{saleId:D}/settlements",
            new SettlePosSaleRequest(
                TestIds.OrganizationId,
                [new PaymentPartDto(PaymentMethodNames.Cash, new MoneyDto("TJS", 1_100))],
                "invalid split",
                "settlement-invalid-001"));

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Equal(
            "invalid_payment_split",
            (await response.Content.ReadFromJsonAsync<PosErrorBody>())!.Error);
    }

    [Fact]
    public async Task SettleSale_WithoutIdempotencyKey_ReturnsStableBadRequest()
    {
        await using var factory = new PlatformApiFactory();
        using var client = factory.CreateClient();
        await StaffAuthTestHelper.AuthorizeAsAsync(factory, client, OrganizationRoleNames.BranchManager);
        var saleId = await SeedDraftSaleAsync(factory, totalMinorUnits: 1_200);

        using var response = await client.PostAsJsonAsync(
            $"/api/organizations/{TestIds.OrganizationId:D}/pos/sales/{saleId:D}/settlements",
            new SettlePosSaleRequest(
                TestIds.OrganizationId,
                [new PaymentPartDto(PaymentMethodNames.Cash, new MoneyDto("TJS", 1_200))],
                "missing key",
                " "));

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Equal(
            "idempotency_key_required",
            (await response.Content.ReadFromJsonAsync<PosErrorBody>())!.Error);
    }

    [Fact]
    public async Task SettleSale_ReusedKeyWithDifferentPayment_ReturnsStableIdempotencyConflict()
    {
        await using var factory = new PlatformApiFactory();
        using var client = factory.CreateClient();
        await StaffAuthTestHelper.AuthorizeAsAsync(factory, client, OrganizationRoleNames.BranchManager);
        var saleId = await SeedDraftSaleAsync(factory, totalMinorUnits: 1_200);
        const string key = "settlement-idempotency-conflict-001";

        using var first = await client.PostAsJsonAsync(
            $"/api/organizations/{TestIds.OrganizationId:D}/pos/sales/{saleId:D}/settlements",
            new SettlePosSaleRequest(
                TestIds.OrganizationId,
                [new PaymentPartDto(PaymentMethodNames.Cash, new MoneyDto("TJS", 1_200))],
                "first payload",
                key));
        using var conflict = await client.PostAsJsonAsync(
            $"/api/organizations/{TestIds.OrganizationId:D}/pos/sales/{saleId:D}/settlements",
            new SettlePosSaleRequest(
                TestIds.OrganizationId,
                [new PaymentPartDto(PaymentMethodNames.CardManual, new MoneyDto("TJS", 1_200))],
                "different payload",
                key));

        Assert.Equal(HttpStatusCode.OK, first.StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, conflict.StatusCode);
        Assert.Equal(
            "idempotency_conflict",
            (await conflict.Content.ReadFromJsonAsync<PosErrorBody>())!.Error);
    }

    [Fact]
    public async Task SettleSale_WithMixedCurrency_ReturnsStableBadRequest()
    {
        await using var factory = new PlatformApiFactory();
        using var client = factory.CreateClient();
        await StaffAuthTestHelper.AuthorizeAsAsync(factory, client, OrganizationRoleNames.BranchManager);
        var saleId = await SeedDraftSaleAsync(factory, totalMinorUnits: 1_200);

        using var response = await client.PostAsJsonAsync(
            $"/api/organizations/{TestIds.OrganizationId:D}/pos/sales/{saleId:D}/settlements",
            new SettlePosSaleRequest(
                TestIds.OrganizationId,
                [
                    new PaymentPartDto(PaymentMethodNames.Cash, new MoneyDto("TJS", 600)),
                    new PaymentPartDto(PaymentMethodNames.CardManual, new MoneyDto("USD", 600))
                ],
                "mixed currency",
                "settlement-mixed-currency-001"));

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Equal(
            "mixed_currency",
            (await response.Content.ReadFromJsonAsync<PosErrorBody>())!.Error);
    }

    [Fact]
    public async Task Phase6Endpoints_WithBranchManager_RunPosWorkflowAndWriteAudit()
    {
        await using var factory = new PlatformApiFactory();
        using var client = factory.CreateClient();
        await StaffAuthTestHelper.AuthorizeAsAsync(factory, client, OrganizationRoleNames.BranchManager);

        var shift = await PostOkAsync<ShiftDto>(
            client,
            $"/api/organizations/{TestIds.OrganizationId:D}/branches/{TestIds.BranchId:D}/shifts/open",
            new OpenShiftRequest(
                TestIds.OrganizationId,
                new MoneyDto("TJS", 50000),
                "front register",
                "shift-open-001"));
        Assert.Equal(ShiftStateNames.Open, shift.State);

        var currentShift = await client.GetFromJsonAsync<ShiftDto>(
            $"/api/organizations/{TestIds.OrganizationId:D}/branches/{TestIds.BranchId:D}/shifts/current");
        Assert.NotNull(currentShift);
        Assert.Equal(shift.ShiftId, currentShift.ShiftId);

        var cashMovement = await PostOkAsync<CashMovementDto>(
            client,
            $"/api/organizations/{TestIds.OrganizationId:D}/shifts/{shift.ShiftId:D}/cash-movements",
            new RecordCashMovementRequest(
                TestIds.OrganizationId,
                CashMovementTypeNames.CashIn,
                new MoneyDto("TJS", 5000),
                "cash drawer correction",
                "cash-in-001"));
        Assert.Equal(CashMovementTypeNames.CashIn, cashMovement.MovementType);

        var category = await PostOkAsync<PosProductCategoryDto>(
            client,
            $"/api/organizations/{TestIds.OrganizationId:D}/branches/{TestIds.BranchId:D}/pos/categories",
            new CreateProductCategoryRequest(TestIds.OrganizationId, "Drinks", "category-001"));

        var product = await PostOkAsync<PosProductDto>(
            client,
            $"/api/organizations/{TestIds.OrganizationId:D}/branches/{TestIds.BranchId:D}/pos/products",
            new CreateProductRequest(
                TestIds.OrganizationId,
                category.CategoryId,
                "Cola 0.5",
                "COLA-05",
                new MoneyDto("TJS", 1200),
                trackStock: true,
                allowNegativeStock: false,
                "product-001"));
        Assert.Equal("COLA-05", product.Sku);

        var stock = await PostOkAsync<StockMovementDto>(
            client,
            $"/api/organizations/{TestIds.OrganizationId:D}/branches/{TestIds.BranchId:D}/inventory/stock-movements",
            new CreateStockMovementRequest(
                TestIds.OrganizationId,
                product.ProductId,
                StockMovementTypeNames.Purchase,
                24,
                new MoneyDto("TJS", 900),
                "initial stock",
                "stock-001"));
        Assert.Equal(24, stock.QuantityDelta);

        var stockHistory = await client.GetFromJsonAsync<IReadOnlyList<StockMovementDto>>(
            $"/api/organizations/{TestIds.OrganizationId:D}/branches/{TestIds.BranchId:D}/inventory/stock-movements?productId={product.ProductId:D}&limit=10");
        Assert.NotNull(stockHistory);
        var stockHistoryRow = Assert.Single(stockHistory);
        Assert.Equal(stock.StockMovementId, stockHistoryRow.StockMovementId);
        Assert.Equal(24, stockHistoryRow.QuantityDelta);

        var updatedProduct = await PatchOkAsync<PosProductDto>(
            client,
            $"/api/organizations/{TestIds.OrganizationId:D}/branches/{TestIds.BranchId:D}/pos/products/{product.ProductId:D}",
            new UpdateProductRequest(
                TestIds.OrganizationId,
                category.CategoryId,
                "Cola Zero 0.5",
                "COLA-ZERO-05",
                new MoneyDto("TJS", 1300),
                TrackStock: true,
                AllowNegativeStock: true,
                IsActive: true));
        Assert.Equal("COLA-ZERO-05", updatedProduct.Sku);
        Assert.Equal(24, updatedProduct.StockOnHand);

        using var currencyChangeResponse = await client.PatchAsJsonAsync(
            $"/api/organizations/{TestIds.OrganizationId:D}/branches/{TestIds.BranchId:D}/pos/products/{product.ProductId:D}",
            new UpdateProductRequest(
                TestIds.OrganizationId,
                category.CategoryId,
                updatedProduct.Name,
                updatedProduct.Sku,
                new MoneyDto("USD", updatedProduct.Price.MinorUnits),
                TrackStock: true,
                AllowNegativeStock: true,
                IsActive: true));
        Assert.Equal(HttpStatusCode.BadRequest, currencyChangeResponse.StatusCode);
        Assert.Equal(
            "product_currency_immutable",
            (await currencyChangeResponse.Content.ReadFromJsonAsync<PosErrorBody>())!.Error);

        var player = await PostOkAsync<PlayerAccountDto>(
            client,
            $"/api/organizations/{TestIds.OrganizationId:D}/branches/{TestIds.BranchId:D}/players",
            new CreatePlayerAccountRequest(
                TestIds.OrganizationId,
                "Player One",
                "+992000000001",
                "player-create-001"));

        var catalog = await client.GetFromJsonAsync<IReadOnlyList<PosProductDto>>(
            $"/api/organizations/{TestIds.OrganizationId:D}/branches/{TestIds.BranchId:D}/pos/catalog");
        Assert.NotNull(catalog);
        Assert.Single(catalog);
        Assert.Equal("COLA-ZERO-05", catalog[0].Sku);
        Assert.Equal(24, catalog[0].StockOnHand);

        var sale = await PostOkAsync<PosSaleDto>(
            client,
            $"/api/organizations/{TestIds.OrganizationId:D}/branches/{TestIds.BranchId:D}/pos/sales",
            new CreatePosSaleRequest(
                TestIds.OrganizationId,
                shift.ShiftId,
                [new CreatePosSaleLineDto(product.ProductId, 2)],
                "sale-001",
                player.PlayerAccountId));
        Assert.Equal(PosSaleStateNames.Draft, sale.State);
        Assert.Equal(player.PlayerAccountId, sale.PlayerAccountId);

        var paid = await PostOkAsync<PosSaleDto>(
            client,
            $"/api/organizations/{TestIds.OrganizationId:D}/pos/sales/{sale.PosSaleId:D}/settlements",
            new SettlePosSaleRequest(
                TestIds.OrganizationId,
                [new PaymentPartDto(PaymentMethodNames.Cash, new MoneyDto("TJS", 2600))],
                "cash drawer",
                "pay-001"));
        Assert.Equal(PosSaleStateNames.Paid, paid.State);
        Assert.NotNull(paid.LatestReceipt);
        Assert.StartsWith("POS-", paid.LatestReceipt.ReceiptNumber, StringComparison.Ordinal);

        var readSale = await client.GetFromJsonAsync<PosSaleDto>($"/api/organizations/{TestIds.OrganizationId:D}/pos/sales/{sale.PosSaleId:D}");
        Assert.NotNull(readSale);
        Assert.Equal(PosSaleStateNames.Paid, readSale.State);
        Assert.Equal(player.PlayerAccountId, readSale.PlayerAccountId);
        Assert.NotNull(readSale.LatestReceipt);
        Assert.Equal(paid.LatestReceipt.ReceiptNumber, readSale.LatestReceipt.ReceiptNumber);

        var receiptId = await LoadReceiptIdAsync(factory, sale.PosSaleId, "sale");
        var receipt = await client.GetFromJsonAsync<ReceiptDto>($"/api/organizations/{TestIds.OrganizationId:D}/receipts/{receiptId:D}");
        Assert.NotNull(receipt);
        Assert.StartsWith("POS-", receipt.ReceiptNumber, StringComparison.Ordinal);
        Assert.EndsWith("-0001", receipt.ReceiptNumber, StringComparison.Ordinal);

        var refunded = await PostOkAsync<PosSaleDto>(
            client,
            $"/api/organizations/{TestIds.OrganizationId:D}/pos/sales/{sale.PosSaleId:D}/refunds",
            new RefundPosSaleRequest(
                TestIds.OrganizationId,
                "customer returned unopened item",
                "refund-001"));
        Assert.Equal(PosSaleStateNames.Refunded, refunded.State);
        Assert.NotNull(refunded.LatestReceipt);
        Assert.StartsWith("REF-", refunded.LatestReceipt.ReceiptNumber, StringComparison.Ordinal);

        var draftToVoid = await PostOkAsync<PosSaleDto>(
            client,
            $"/api/organizations/{TestIds.OrganizationId:D}/branches/{TestIds.BranchId:D}/pos/sales",
            new CreatePosSaleRequest(
                TestIds.OrganizationId,
                shift.ShiftId,
                [new CreatePosSaleLineDto(product.ProductId, 1)],
                "sale-void-001"));
        var voided = await PostOkAsync<PosSaleDto>(
            client,
            $"/api/organizations/{TestIds.OrganizationId:D}/pos/sales/{draftToVoid.PosSaleId:D}/void",
            new VoidPosSaleRequest(TestIds.OrganizationId, "mistaken draft", "void-001"));
        Assert.Equal(PosSaleStateNames.Voided, voided.State);

        var closed = await PostOkAsync<ShiftDto>(
            client,
            $"/api/organizations/{TestIds.OrganizationId:D}/shifts/{shift.ShiftId:D}/close",
            new CloseShiftRequest(
                TestIds.OrganizationId,
                new MoneyDto("TJS", 55000),
                "end of shift",
                "shift-close-001"));
        Assert.Equal(ShiftStateNames.Closed, closed.State);

        await using var scope = factory.Services.CreateAsyncScope();
        var dbContext = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        var auditActions = await dbContext.AuditRecords
            .Select(audit => audit.Action)
            .ToListAsync();
        Assert.Contains(AuditActionNames.OpenShift, auditActions);
        Assert.Contains(AuditActionNames.RecordCashMovement, auditActions);
        Assert.Contains(AuditActionNames.CreateProductCategory, auditActions);
        Assert.Contains(AuditActionNames.CreateProduct, auditActions);
        Assert.Contains(AuditActionNames.CreateStockMovement, auditActions);
        Assert.Contains(AuditActionNames.UpdateProduct, auditActions);
        Assert.Contains(AuditActionNames.CreatePlayerAccount, auditActions);
        Assert.Contains(AuditActionNames.CreatePosSale, auditActions);
        Assert.Contains(AuditActionNames.PayPosSale, auditActions);
        Assert.Contains(AuditActionNames.RefundPosSale, auditActions);
        Assert.Contains(AuditActionNames.VoidPosSale, auditActions);
        Assert.Contains(AuditActionNames.CloseShift, auditActions);
    }

    [Fact]
    public async Task BarcodeEndpoints_WithBranchManager_HappyPath()
    {
        await using var factory = new PlatformApiFactory();
        using var client = factory.CreateClient();
        await StaffAuthTestHelper.AuthorizeAsAsync(factory, client, OrganizationRoleNames.BranchManager);

        var category = await PostOkAsync<PosProductCategoryDto>(
            client,
            $"/api/organizations/{TestIds.OrganizationId:D}/branches/{TestIds.BranchId:D}/pos/categories",
            new CreateProductCategoryRequest(TestIds.OrganizationId, "Drinks", "barcode-cat-001"));

        var product = await PostOkAsync<PosProductDto>(
            client,
            $"/api/organizations/{TestIds.OrganizationId:D}/branches/{TestIds.BranchId:D}/pos/products",
            new CreateProductRequest(
                TestIds.OrganizationId,
                category.CategoryId,
                "Cola 0.5",
                "BARCODE-SKU-01",
                new MoneyDto("TJS", 1200),
                trackStock: true,
                allowNegativeStock: false,
                "barcode-product-001"));

        // GET → пустой список
        var initialBarcodes = await client.GetFromJsonAsync<IReadOnlyList<ProductBarcodeDto>>(
            $"/api/organizations/{TestIds.OrganizationId:D}/branches/{TestIds.BranchId:D}/pos/products/{product.ProductId:D}/barcodes");
        Assert.NotNull(initialBarcodes);
        Assert.Empty(initialBarcodes);

        // POST → добавить штрихкод
        var barcode = await PostOkAsync<ProductBarcodeDto>(
            client,
            $"/api/organizations/{TestIds.OrganizationId:D}/branches/{TestIds.BranchId:D}/pos/products/{product.ProductId:D}/barcodes",
            new AddProductBarcodeRequest(TestIds.OrganizationId, "4600001234567"));
        Assert.Equal("4600001234567", barcode.Code);
        Assert.Equal(product.ProductId, barcode.ProductId);

        // GET → список с одним штрихкодом
        var barcodes = await client.GetFromJsonAsync<IReadOnlyList<ProductBarcodeDto>>(
            $"/api/organizations/{TestIds.OrganizationId:D}/branches/{TestIds.BranchId:D}/pos/products/{product.ProductId:D}/barcodes");
        Assert.NotNull(barcodes);
        Assert.Single(barcodes);
        Assert.Equal(barcode.BarcodeId, barcodes[0].BarcodeId);

        // DELETE → удалить
        using var deleteResponse = await client.DeleteAsync(
            $"/api/organizations/{TestIds.OrganizationId:D}/branches/{TestIds.BranchId:D}/pos/products/{product.ProductId:D}/barcodes/{barcode.BarcodeId:D}");
        Assert.Equal(HttpStatusCode.OK, deleteResponse.StatusCode);

        // GET → снова пустой список
        var afterDelete = await client.GetFromJsonAsync<IReadOnlyList<ProductBarcodeDto>>(
            $"/api/organizations/{TestIds.OrganizationId:D}/branches/{TestIds.BranchId:D}/pos/products/{product.ProductId:D}/barcodes");
        Assert.NotNull(afterDelete);
        Assert.Empty(afterDelete);

        // Audit: оба action должны быть записаны
        await using var scope = factory.Services.CreateAsyncScope();
        var dbContext = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        var auditActions = await dbContext.AuditRecords
            .Select(a => a.Action)
            .ToListAsync();
        Assert.Contains(AuditActionNames.AddProductBarcode, auditActions);
        Assert.Contains(AuditActionNames.DeleteProductBarcode, auditActions);
    }

    [Fact]
    public async Task BarcodeEndpoints_WithoutManageInventoryStock_ReturnForbidden()
    {
        await using var factory = new PlatformApiFactory();
        using var client = factory.CreateClient();
        await StaffAuthTestHelper.AuthorizeAsAsync(factory, client, OrganizationRoleNames.Operator);

        var productId = Guid.NewGuid();
        var barcodeId = Guid.NewGuid();

        using var postResponse = await client.PostAsJsonAsync(
            $"/api/organizations/{TestIds.OrganizationId:D}/branches/{TestIds.BranchId:D}/pos/products/{productId:D}/barcodes",
            new AddProductBarcodeRequest(TestIds.OrganizationId, "4600001234567"));
        Assert.Equal(HttpStatusCode.Forbidden, postResponse.StatusCode);

        using var deleteResponse = await client.DeleteAsync(
            $"/api/organizations/{TestIds.OrganizationId:D}/branches/{TestIds.BranchId:D}/pos/products/{productId:D}/barcodes/{barcodeId:D}");
        Assert.Equal(HttpStatusCode.Forbidden, deleteResponse.StatusCode);
    }

    [Fact]
    public async Task AddProductBarcode_WithForeignOrganizationId_ReturnsBadRequest()
    {
        await using var factory = new PlatformApiFactory();
        using var client = factory.CreateClient();
        await StaffAuthTestHelper.AuthorizeAsAsync(factory, client, OrganizationRoleNames.BranchManager);

        var productId = Guid.NewGuid();

        // OrganizationId в теле не совпадает с организацией аутентифицированного стаффа —
        // IDOR-guard должен отклонить запрос с 400 BadRequest.
        using var response = await client.PostAsJsonAsync(
            $"/api/organizations/{TestIds.OrganizationId:D}/branches/{TestIds.BranchId:D}/pos/products/{productId:D}/barcodes",
            new AddProductBarcodeRequest(TestIds.OtherOrganizationId, "4600009999999"));

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    [Fact]
    public async Task GetPosSale_ForCrossBranchSale_ReturnsNotFound()
    {
        await using var factory = new PlatformApiFactory();
        using var client = factory.CreateClient();
        await StaffAuthTestHelper.AuthorizeAsAsync(factory, client, OrganizationRoleNames.BranchManager);
        var saleId = await SeedCrossBranchSaleAsync(factory);

        var response = await client.GetAsync($"/api/organizations/{TestIds.OrganizationId:D}/pos/sales/{saleId:D}");

        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);

        await using var scope = factory.Services.CreateAsyncScope();
        var dbContext = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        Assert.Empty(await dbContext.AuditRecords.ToListAsync());
    }

    // Касса проводит чек сразу оплаченным: свою опечатку администратор исправляет полным возвратом,
    // пока она своя, в открытой смене и не старше пяти минут.
    [Fact]
    public async Task Refund_OwnFreshPaidSale_ByOperator_ReturnsMoneyAndStock()
    {
        await using var factory = new PlatformApiFactory();
        using var client = factory.CreateClient();
        await StaffAuthTestHelper.AuthorizeAsAsync(factory, client, OrganizationRoleNames.Operator);
        var saleId = await SellForCashAsync(factory, client);

        var response = await RefundAsync(client, saleId);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        Assert.Equal(PosSaleStateNames.Refunded, (await db.PosSales.SingleAsync()).State);
        Assert.Equal(0, await db.Payments.SumAsync(payment => payment.AmountMinorUnits));
        Assert.Equal(0, await db.StockMovements.SumAsync(movement => movement.QuantityDelta));
        Assert.Contains(await db.AuditRecords.ToListAsync(), record => record.Action == AuditActionNames.RefundPosSale && record.Outcome == AuditOutcome.Succeeded);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task Refund_ByOperator_OldOrSomeoneElsesSale_IsForbiddenWithItsOwnCode(bool tooOld)
    {
        await using var factory = new PlatformApiFactory();
        using var client = factory.CreateClient();
        await StaffAuthTestHelper.AuthorizeAsAsync(factory, client, OrganizationRoleNames.Operator);
        var saleId = await SellForCashAsync(factory, client);
        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
            var sale = await db.PosSales.SingleAsync();
            if (tooOld) sale.CreatedAtUtc = sale.CreatedAtUtc.AddMinutes(-6);
            else sale.CreatedByStaffUserId = Guid.NewGuid();
            await db.SaveChangesAsync();
        }

        var response = await RefundAsync(client, saleId);

        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
        Assert.Contains(PosErrorCodeNames.SelfRefundWindowClosed, await response.Content.ReadAsStringAsync());
        await using var verification = factory.Services.CreateAsyncScope();
        Assert.Equal(PosSaleStateNames.Paid, (await verification.ServiceProvider.GetRequiredService<PlatformDbContext>().PosSales.SingleAsync()).State);
    }

    // Бар, оплаченный вместе с сессией: карточка чека показывает возврат ровно тогда, когда сервер его проведёт.
    [Theory]
    [InlineData(PaymentMethodNames.Cash, true)]
    [InlineData(PaymentMethodNames.Wallet, false)]
    public async Task GetPosSale_PaidWithSession_ShowsPaymentOnlyWhenRefundable(string method, bool refundable)
    {
        await using var factory = new PlatformApiFactory();
        using var client = factory.CreateClient();
        await StaffAuthTestHelper.AuthorizeAsAsync(factory, client, OrganizationRoleNames.BranchManager);
        var saleId = await SeedDraftSaleAsync(factory, 1_200);
        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
            var sale = await db.PosSales.SingleAsync();
            sale.State = PosSaleStateNames.Paid;
            sale.PaidAtUtc = DateTimeOffset.UtcNow;
            sale.SessionId = Guid.NewGuid();
            db.Payments.Add(new PaymentEntity
            {
                PaymentId = Guid.NewGuid(),
                OrganizationId = sale.OrganizationId,
                BranchId = sale.BranchId,
                SessionId = sale.SessionId,
                ShiftId = sale.ShiftId,
                CreatedByStaffUserId = TestIds.TechnicianStaffUserId,
                PaymentKind = PaymentKindNames.Payment,
                Provider = "manual",
                PaymentMethod = method,
                CurrencyCode = "TJS",
                AmountMinorUnits = 5_400,
                Note = "session checkout",
                CreatedAtUtc = DateTimeOffset.UtcNow
            });
            await db.SaveChangesAsync();
        }

        var shown = await client.GetFromJsonAsync<PosSaleDto>($"/api/organizations/{TestIds.OrganizationId:D}/pos/sales/{saleId:D}");
        var refund = await RefundAsync(client, saleId);

        Assert.Equal(refundable ? 1_200 : 0, shown!.Payments!.Sum(payment => payment.Amount.MinorUnits));
        Assert.Equal(refundable, refund.StatusCode == HttpStatusCode.OK);
    }

    private static Task<HttpResponseMessage> RefundAsync(HttpClient client, Guid saleId) =>
        client.PostAsJsonAsync(
            $"/api/organizations/{TestIds.OrganizationId:D}/pos/sales/{saleId:D}/refunds",
            new RefundPosSaleRequest(TestIds.OrganizationId, "wrong product", "self-refund-001"));

    private static async Task<Guid> SellForCashAsync(PlatformApiFactory factory, HttpClient client)
    {
        var draftId = await SeedDraftSaleAsync(factory, 1_200);
        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
            (await db.PosSales.SingleAsync()).CreatedAtUtc = DateTimeOffset.UtcNow;
            await db.SaveChangesAsync();
        }

        var settled = await client.PostAsJsonAsync(
            $"/api/organizations/{TestIds.OrganizationId:D}/pos/sales/{draftId:D}/settlements",
            new SettlePosSaleRequest(
                TestIds.OrganizationId,
                [new PaymentPartDto(PaymentMethodNames.Cash, new MoneyDto("TJS", 1_200))],
                "cash",
                "self-refund-settle"));
        Assert.Equal(HttpStatusCode.OK, settled.StatusCode);
        return draftId;
    }

    [Fact]
    public async Task RefundLinkedReceipt_CancelsOrderAndRefundsSaleOnce()
    {
        await using var factory = new PlatformApiFactory();
        using var playerClient = factory.CreateClient();
        using var staffClient = factory.CreateClient();
        var seeded = await ShopTestSeed.SeedActivePlayerWithProductsAsync(factory);
        await ShopTestSeed.AuthenticatePlayerAsync(playerClient, seeded);
        var order = await (await playerClient.PostAsJsonAsync("/api/me/shop/orders",
            new PlaceShopOrderRequest([new ShopOrderLineInput(seeded.ColaProductId, 2)], "pos-refund-linked-001")))
            .Content.ReadFromJsonAsync<ShopOrderDto>();
        await ShopTestSeed.AuthorizeStaffForBranchAsync(
            factory, staffClient, seeded.OrganizationId, seeded.BranchId, withShopPermission: true);
        var request = new RefundPosSaleRequest(
            seeded.OrganizationId,
            "customer changed mind",
            "pos-refund-linked-001");

        var first = await staffClient.PostAsJsonAsync($"/api/organizations/{seeded.OrganizationId:D}/pos/sales/{order!.PosSaleId:D}/refunds", request);
        var second = await staffClient.PostAsJsonAsync($"/api/organizations/{seeded.OrganizationId:D}/pos/sales/{order.PosSaleId:D}/refunds", request);

        Assert.Equal(HttpStatusCode.OK, first.StatusCode);
        Assert.Equal(HttpStatusCode.OK, second.StatusCode);
        var refunded = await first.Content.ReadFromJsonAsync<PosSaleDto>();
        Assert.Equal(order.Id, refunded!.ShopOrderId);
        Assert.Equal(order.Id, refunded.LatestReceipt!.ShopOrderId);
        await PlayerShopEndpointTests.AssertLinkedRefundStateAsync(
            factory, order.Id, order.PosSaleId!.Value);

        var readSale = await staffClient.GetFromJsonAsync<PosSaleDto>($"/api/organizations/{seeded.OrganizationId:D}/pos/sales/{order.PosSaleId:D}");
        Assert.Equal(order.Id, readSale!.ShopOrderId);
        Assert.Equal(order.Id, readSale.LatestReceipt!.ShopOrderId);
        var receipt = await staffClient.GetFromJsonAsync<ReceiptDto>(
            $"/api/organizations/{seeded.OrganizationId:D}/receipts/{readSale.LatestReceipt.ReceiptId:D}");
        Assert.Equal(order.Id, receipt!.ShopOrderId);
    }

    [Fact]
    public async Task RefundLinkedReceipt_SaveConcurrencyFailure_ReturnsConflictWithoutPartialFinance()
    {
        var interceptor = new ArmedConcurrencyInterceptor();
        await using var factory = new PlatformApiFactory(extraServices: services =>
            services.ConfigureDbContext<PlatformDbContext>(options => options.AddInterceptors(interceptor)));
        using var playerClient = factory.CreateClient();
        using var staffClient = factory.CreateClient();
        var seeded = await ShopTestSeed.SeedActivePlayerWithProductsAsync(factory);
        await ShopTestSeed.AuthenticatePlayerAsync(playerClient, seeded);
        var order = await (await playerClient.PostAsJsonAsync("/api/me/shop/orders",
            new PlaceShopOrderRequest([new ShopOrderLineInput(seeded.ColaProductId, 2)], "pos-refund-concurrency-place")))
            .Content.ReadFromJsonAsync<ShopOrderDto>();
        await ShopTestSeed.AuthorizeStaffForBranchAsync(
            factory, staffClient, seeded.OrganizationId, seeded.BranchId, withShopPermission: true);

        int paymentCount;
        int receiptCount;
        int ledgerCount;
        int movementCount;
        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
            paymentCount = await db.Payments.CountAsync();
            receiptCount = await db.Receipts.CountAsync();
            ledgerCount = await db.LedgerEntries.CountAsync();
            movementCount = await db.StockMovements.CountAsync();
        }

        interceptor.Armed = true;
        using var response = await staffClient.PostAsJsonAsync(
            $"/api/organizations/{seeded.OrganizationId:D}/pos/sales/{order!.PosSaleId:D}/refunds",
            new RefundPosSaleRequest(seeded.OrganizationId, "concurrent acceptance won", "pos-refund-concurrency"));

        Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
        using var body = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        Assert.Equal("version_conflict", body.RootElement.GetProperty("error").GetString());
        await using var verificationScope = factory.Services.CreateAsyncScope();
        var verificationDb = verificationScope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        Assert.Equal(paymentCount, await verificationDb.Payments.CountAsync());
        Assert.Equal(receiptCount, await verificationDb.Receipts.CountAsync());
        Assert.Equal(ledgerCount, await verificationDb.LedgerEntries.CountAsync());
        Assert.Equal(movementCount, await verificationDb.StockMovements.CountAsync());
        var persistedOrder = await verificationDb.ShopOrders.AsNoTracking()
            .SingleAsync(candidate => candidate.ShopOrderId == order.Id);
        Assert.Equal(ShopOrderStatusNames.Placed, persistedOrder.Status);
        Assert.DoesNotContain(verificationDb.ChangeTracker.Entries(), entry =>
            entry.State is EntityState.Added or EntityState.Modified or EntityState.Deleted);
    }

    private static IReadOnlyList<EndpointCase> CreateEndpointCases(Guid shiftId, Guid saleId, Guid receiptId, Guid productId, Guid barcodeId)
    {
        return
        [
            new EndpointCase(
                HttpMethod.Post,
                $"/api/organizations/{TestIds.OrganizationId:D}/branches/{TestIds.BranchId:D}/shifts/open",
                new OpenShiftRequest(TestIds.OrganizationId, new MoneyDto("TJS", 50000), "front register", "shift-open-001")),
            new EndpointCase(
                HttpMethod.Get,
                $"/api/organizations/{TestIds.OrganizationId:D}/branches/{TestIds.BranchId:D}/shifts/current",
                null),
            new EndpointCase(
                HttpMethod.Post,
                $"/api/organizations/{TestIds.OrganizationId:D}/shifts/{shiftId:D}/cash-movements",
                new RecordCashMovementRequest(TestIds.OrganizationId, CashMovementTypeNames.CashIn, new MoneyDto("TJS", 1000), "cash in", "cash-in-001")),
            new EndpointCase(
                HttpMethod.Post,
                $"/api/organizations/{TestIds.OrganizationId:D}/shifts/{shiftId:D}/close",
                new CloseShiftRequest(TestIds.OrganizationId, new MoneyDto("TJS", 51000), "close", "shift-close-001")),
            new EndpointCase(
                HttpMethod.Post,
                $"/api/organizations/{TestIds.OrganizationId:D}/branches/{TestIds.BranchId:D}/pos/categories",
                new CreateProductCategoryRequest(TestIds.OrganizationId, "Drinks", "category-001")),
            new EndpointCase(
                HttpMethod.Post,
                $"/api/organizations/{TestIds.OrganizationId:D}/branches/{TestIds.BranchId:D}/pos/products",
                new CreateProductRequest(TestIds.OrganizationId, Guid.NewGuid(), "Cola 0.5", "COLA-05", new MoneyDto("TJS", 1200), true, false, "product-001")),
            new EndpointCase(
                HttpMethod.Patch,
                $"/api/organizations/{TestIds.OrganizationId:D}/branches/{TestIds.BranchId:D}/pos/products/{Guid.NewGuid():D}",
                new UpdateProductRequest(TestIds.OrganizationId, Guid.NewGuid(), "Cola 0.5", "COLA-05", new MoneyDto("TJS", 1200), true, false, true)),
            new EndpointCase(
                HttpMethod.Get,
                $"/api/organizations/{TestIds.OrganizationId:D}/branches/{TestIds.BranchId:D}/pos/catalog",
                null),
            new EndpointCase(
                HttpMethod.Get,
                $"/api/organizations/{TestIds.OrganizationId:D}/branches/{TestIds.BranchId:D}/inventory/stock-movements",
                null),
            new EndpointCase(
                HttpMethod.Post,
                $"/api/organizations/{TestIds.OrganizationId:D}/branches/{TestIds.BranchId:D}/inventory/stock-movements",
                new CreateStockMovementRequest(TestIds.OrganizationId, Guid.NewGuid(), StockMovementTypeNames.Purchase, 24, new MoneyDto("TJS", 900), "initial stock", "stock-001")),
            new EndpointCase(
                HttpMethod.Get,
                $"/api/organizations/{TestIds.OrganizationId:D}/branches/{TestIds.BranchId:D}/pos/products/{productId:D}/barcodes",
                null),
            new EndpointCase(
                HttpMethod.Post,
                $"/api/organizations/{TestIds.OrganizationId:D}/branches/{TestIds.BranchId:D}/pos/products/{productId:D}/barcodes",
                new AddProductBarcodeRequest(TestIds.OrganizationId, "4600001234567")),
            new EndpointCase(
                HttpMethod.Delete,
                $"/api/organizations/{TestIds.OrganizationId:D}/branches/{TestIds.BranchId:D}/pos/products/{productId:D}/barcodes/{barcodeId:D}",
                null),
            new EndpointCase(
                HttpMethod.Post,
                $"/api/organizations/{TestIds.OrganizationId:D}/branches/{TestIds.BranchId:D}/pos/sales",
                new CreatePosSaleRequest(TestIds.OrganizationId, shiftId, [new CreatePosSaleLineDto(Guid.NewGuid(), 1)], "sale-001")),
            new EndpointCase(
                HttpMethod.Post,
                $"/api/organizations/{TestIds.OrganizationId:D}/pos/sales/{saleId:D}/settlements",
                new SettlePosSaleRequest(
                    TestIds.OrganizationId,
                    [new PaymentPartDto(PaymentMethodNames.Cash, new MoneyDto("TJS", 1200))],
                    "cash drawer",
                    "settle-001")),
            new EndpointCase(
                HttpMethod.Post,
                $"/api/organizations/{TestIds.OrganizationId:D}/pos/sales/{saleId:D}/refunds",
                new RefundPosSaleRequest(TestIds.OrganizationId, "customer return", "refund-001")),
            new EndpointCase(
                HttpMethod.Post,
                $"/api/organizations/{TestIds.OrganizationId:D}/pos/sales/{saleId:D}/void",
                new VoidPosSaleRequest(TestIds.OrganizationId, "mistaken draft", "void-001")),
            new EndpointCase(
                HttpMethod.Get,
                $"/api/organizations/{TestIds.OrganizationId:D}/pos/sales/{saleId:D}",
                null),
            new EndpointCase(
                HttpMethod.Get,
                $"/api/organizations/{TestIds.OrganizationId:D}/receipts/{receiptId:D}",
                null)
        ];
    }

    private sealed record PosErrorBody(string Error);

    private static async Task<HttpResponseMessage> SendAsync(HttpClient client, EndpointCase endpoint)
    {
        if (endpoint.Method == HttpMethod.Get)
        {
            return await client.GetAsync(endpoint.Path);
        }

        if (endpoint.Method == HttpMethod.Delete)
        {
            return await client.DeleteAsync(endpoint.Path);
        }

        if (endpoint.Method == HttpMethod.Patch)
        {
            return await client.PatchAsJsonAsync(endpoint.Path, endpoint.Body);
        }

        return await client.PostAsJsonAsync(endpoint.Path, endpoint.Body);
    }

    private static async Task<TResponse> PostOkAsync<TResponse>(
        HttpClient client,
        string path,
        object request)
    {
        using var response = await client.PostAsJsonAsync(path, request);
        var body = await response.Content.ReadFromJsonAsync<TResponse>();

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.NotNull(body);

        return body;
    }

    private static async Task<TResponse> PatchOkAsync<TResponse>(
        HttpClient client,
        string path,
        object request)
    {
        using var response = await client.PatchAsJsonAsync(path, request);
        var body = await response.Content.ReadFromJsonAsync<TResponse>();

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.NotNull(body);

        return body;
    }

    private static async Task<Guid> LoadReceiptIdAsync(
        PlatformApiFactory factory,
        Guid saleId,
        string receiptType)
    {
        await using var scope = factory.Services.CreateAsyncScope();
        var dbContext = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        return await dbContext.Receipts
            .Where(receipt => receipt.PosSaleId == saleId && receipt.ReceiptType == receiptType)
            .Select(receipt => receipt.ReceiptId)
            .SingleAsync();
    }

    private static async Task<Guid> SeedCrossBranchSaleAsync(PlatformApiFactory factory)
    {
        var crossBranchId = Guid.Parse("44444444-aaaa-4444-8444-444444444444");
        var shiftId = Guid.Parse("55555555-aaaa-4555-8555-555555555555");
        var saleId = Guid.Parse("66666666-aaaa-4666-8666-666666666666");
        await using var scope = factory.Services.CreateAsyncScope();
        var dbContext = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        dbContext.Branches.Add(new BranchEntity
        {
            BranchId = crossBranchId,
            OrganizationId = TestIds.OrganizationId,
            Name = "Other Branch",
            CreatedAtUtc = DateTimeOffset.Parse("2026-05-13T10:00:00Z")
        });
        dbContext.Shifts.Add(new ShiftEntity
        {
            ShiftId = shiftId,
            OrganizationId = TestIds.OrganizationId,
            BranchId = crossBranchId,
            OpenedByStaffUserId = TestIds.TechnicianStaffUserId,
            State = ShiftStateNames.Open,
            CurrencyCode = "TJS",
            StartingCashMinorUnits = 50000,
            OpeningNote = "cross branch",
            ClosingNote = string.Empty,
            OpenedAtUtc = DateTimeOffset.Parse("2026-05-13T10:00:00Z")
        });
        dbContext.PosSales.Add(new PosSaleEntity
        {
            PosSaleId = saleId,
            OrganizationId = TestIds.OrganizationId,
            BranchId = crossBranchId,
            ShiftId = shiftId,
            CreatedByStaffUserId = TestIds.TechnicianStaffUserId,
            State = PosSaleStateNames.Draft,
            CurrencyCode = "TJS",
            TotalMinorUnits = 1200,
            CreatedAtUtc = DateTimeOffset.Parse("2026-05-13T10:00:00Z")
        });
        await dbContext.SaveChangesAsync();

        return saleId;
    }

    private static async Task<Guid> SeedDraftSaleAsync(PlatformApiFactory factory, long totalMinorUnits)
    {
        var shiftId = Guid.NewGuid();
        var saleId = Guid.NewGuid();
        var productId = Guid.NewGuid();
        await using var scope = factory.Services.CreateAsyncScope();
        var dbContext = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        dbContext.Shifts.Add(new ShiftEntity
        {
            ShiftId = shiftId,
            OrganizationId = TestIds.OrganizationId,
            BranchId = TestIds.BranchId,
            OpenedByStaffUserId = TestIds.TechnicianStaffUserId,
            State = ShiftStateNames.Open,
            CurrencyCode = "TJS",
            StartingCashMinorUnits = 50_000,
            OpeningNote = "settlement endpoint test",
            OpenedAtUtc = DateTimeOffset.Parse("2026-07-14T08:00:00Z")
        });
        dbContext.PosSales.Add(new PosSaleEntity
        {
            PosSaleId = saleId,
            OrganizationId = TestIds.OrganizationId,
            BranchId = TestIds.BranchId,
            ShiftId = shiftId,
            CreatedByStaffUserId = TestIds.TechnicianStaffUserId,
            State = PosSaleStateNames.Draft,
            CurrencyCode = "TJS",
            TotalMinorUnits = totalMinorUnits,
            CreatedAtUtc = DateTimeOffset.Parse("2026-07-14T08:01:00Z")
        });
        dbContext.PosSaleLines.Add(new PosSaleLineEntity
        {
            PosSaleLineId = Guid.NewGuid(),
            PosSaleId = saleId,
            ProductId = productId,
            ProductName = "Endpoint test product",
            Quantity = 1,
            CurrencyCode = "TJS",
            UnitPriceMinorUnits = totalMinorUnits,
            UnitCostMinorUnits = 0,
            LineTotalMinorUnits = totalMinorUnits,
            TracksStock = false,
            AllowNegativeStock = false
        });
        await dbContext.SaveChangesAsync();
        return saleId;
    }

    private sealed record EndpointCase(
        HttpMethod Method,
        string Path,
        object? Body);

    private sealed class ArmedConcurrencyInterceptor : SaveChangesInterceptor
    {
        public bool Armed { get; set; }

        public override ValueTask<InterceptionResult<int>> SavingChangesAsync(
            DbContextEventData eventData,
            InterceptionResult<int> result,
            CancellationToken cancellationToken = default) =>
            Armed
                ? ValueTask.FromException<InterceptionResult<int>>(
                    new DbUpdateConcurrencyException("deterministic linked refund conflict"))
                : ValueTask.FromResult(result);
    }
}
