using System.Data;
using System.Text.Json;
using AFK4.Platform.Api.Billing;
using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Media;
using AFK4.Platform.Api.Platform.Idempotency;
using AFK4.Shared.Contracts.Billing;
using AFK4.Shared.Contracts.Common;
using AFK4.Shared.Contracts.Inventory;
using AFK4.Shared.Contracts.Pos;
using Microsoft.EntityFrameworkCore;

namespace AFK4.Platform.Api.Inventory;

public sealed class EfInventoryService(
    PlatformDbContext dbContext,
    TimeProvider timeProvider,
    ILowStockNotifier? lowStockNotifier = null,
    IInventoryCostService? inventoryCostService = null) : IInventoryService
{
    private const string CategoryCreateOperation = "pos-category-create";
    private const string ProductCreateOperation = "pos-product-create";
    private const string StockMovementCreateOperation = "stock-movement-create";

    public async Task<IReadOnlyList<PosProductCategoryDto>> ListCategoriesAsync(
        Guid organizationId,
        Guid branchId,
        CancellationToken cancellationToken)
    {
        var categories = await dbContext.PosProductCategories
            .AsNoTracking()
            .Where(category => category.OrganizationId == organizationId && category.BranchId == branchId)
            // Имя вторым ключом: у категорий, заведённых до первой перестановки, SortOrder один
            // и тот же, и без него порядок списка был бы произвольным от запроса к запросу.
            .OrderBy(category => category.SortOrder)
            .ThenBy(category => category.Name)
            .ToListAsync(cancellationToken);
        return categories.Select(ToDto).ToList();
    }

    public async Task<BillingCommandServiceResult<PosProductCategoryDto>> UpdateCategoryAsync(
        Guid branchId,
        Guid categoryId,
        Guid actorStaffUserId,
        UpdateProductCategoryRequest request,
        CancellationToken cancellationToken)
    {
        // Пустой запрос — не ошибка клиента, а бессмысленная команда: отвечать на неё «готово» значит
        // подтвердить изменение, которого не было.
        if (request.Name is null && request.IsActive is null)
        {
            return BillingCommandServiceResult<PosProductCategoryDto>.Invalid(
                "Category update must carry a name or a visibility change.");
        }

        if (request.Name is not null && string.IsNullOrWhiteSpace(request.Name))
        {
            return BillingCommandServiceResult<PosProductCategoryDto>.Invalid("Category name is required.");
        }

        var category = await dbContext.PosProductCategories.SingleOrDefaultAsync(
            candidate => candidate.CategoryId == categoryId
                && candidate.OrganizationId == request.OrganizationId
                && candidate.BranchId == branchId,
            cancellationToken);
        if (category is null)
        {
            return BillingCommandServiceResult<PosProductCategoryDto>.Missing("Product category was not found.");
        }

        if (request.Name is not null)
        {
            var normalizedName = NormalizeName(request.Name);
            // Себя исключаем: смена регистра в собственном имени — не столкновение с самим собой.
            var taken = await dbContext.PosProductCategories
                .AsNoTracking()
                .AnyAsync(
                    candidate => candidate.OrganizationId == request.OrganizationId
                        && candidate.BranchId == branchId
                        && candidate.CategoryId != categoryId
                        && candidate.Name.ToUpper() == normalizedName,
                    cancellationToken);
            if (taken)
            {
                return BillingCommandServiceResult<PosProductCategoryDto>.Invalid("Product category name already exists.", InventoryErrorCodeNames.CategoryNameTaken);
            }

            category.Name = request.Name.Trim();
        }

        if (request.IsActive is bool isActive)
        {
            category.IsActive = isActive;
        }

        await dbContext.SaveChangesAsync(cancellationToken);
        return BillingCommandServiceResult<PosProductCategoryDto>.Ok(ToDto(category));
    }

    public async Task<BillingCommandServiceResult<IReadOnlyList<PosProductCategoryDto>>> ReorderCategoriesAsync(
        Guid branchId,
        Guid actorStaffUserId,
        ReorderProductCategoriesRequest request,
        CancellationToken cancellationToken)
    {
        if (request.CategoryIds.Count == 0)
        {
            return BillingCommandServiceResult<IReadOnlyList<PosProductCategoryDto>>.Invalid(
                "Category order must list at least one category.");
        }

        if (request.CategoryIds.Distinct().Count() != request.CategoryIds.Count)
        {
            return BillingCommandServiceResult<IReadOnlyList<PosProductCategoryDto>>.Invalid(
                "Category order must not repeat a category.");
        }

        var categories = await dbContext.PosProductCategories
            .Where(category => category.OrganizationId == request.OrganizationId && category.BranchId == branchId)
            .ToListAsync(cancellationToken);

        // Прислан должен быть весь список. Частичный значит, что кто-то завёл или убрал категорию,
        // пока этот экран был открыт: расставить по устаревшему списку — тихо уронить чужую работу в конец.
        var known = categories.Select(category => category.CategoryId).ToHashSet();
        if (!known.SetEquals(request.CategoryIds))
        {
            return BillingCommandServiceResult<IReadOnlyList<PosProductCategoryDto>>.Invalid(
                "Category order must list every category of the branch exactly once.");
        }

        var byId = categories.ToDictionary(category => category.CategoryId);
        for (var index = 0; index < request.CategoryIds.Count; index += 1)
        {
            byId[request.CategoryIds[index]].SortOrder = index;
        }

        await dbContext.SaveChangesAsync(cancellationToken);

        IReadOnlyList<PosProductCategoryDto> response = request.CategoryIds
            .Select(categoryId => ToDto(byId[categoryId]))
            .ToList();
        return BillingCommandServiceResult<IReadOnlyList<PosProductCategoryDto>>.Ok(response);
    }

    public async Task<BillingCommandServiceResult<PosProductCategoryDto>> CreateCategoryAsync(
        Guid branchId,
        Guid actorStaffUserId,
        CreateProductCategoryRequest request,
        CancellationToken cancellationToken)
    {
        var idempotency = await GetExistingIdempotencyAsync<PosProductCategoryDto, CreateProductCategoryRequest>(
            request.OrganizationId,
            branchId,
            CategoryCreateOperation,
            request.IdempotencyKey,
            request,
            cancellationToken);

        if (idempotency is not null)
        {
            return idempotency;
        }

        if (request.OrganizationId == Guid.Empty)
        {
            return BillingCommandServiceResult<PosProductCategoryDto>.Invalid("Organization id is required.");
        }

        if (string.IsNullOrWhiteSpace(request.Name))
        {
            return BillingCommandServiceResult<PosProductCategoryDto>.Invalid("Category name is required.");
        }

        var normalizedName = NormalizeName(request.Name);
        var exists = await dbContext.PosProductCategories
            .AsNoTracking()
            .AnyAsync(
                category =>
                    category.OrganizationId == request.OrganizationId &&
                    category.BranchId == branchId &&
                    category.Name.ToUpper() == normalizedName,
                cancellationToken);

        if (exists)
        {
            return BillingCommandServiceResult<PosProductCategoryDto>.Invalid("Product category name already exists.", InventoryErrorCodeNames.CategoryNameTaken);
        }

        return await ExecuteInTransactionAsync(async () =>
        {
            var now = timeProvider.GetUtcNow();
            // Новая категория встаёт в конец, а не в начало: порядок на стойке расставлен руками,
            // и свежезаведённый «Мерч» не должен прыгать перед «Напитками» только потому, что он новый.
            var lastSortOrder = await dbContext.PosProductCategories
                .Where(candidate =>
                    candidate.OrganizationId == request.OrganizationId && candidate.BranchId == branchId)
                .MaxAsync(candidate => (int?)candidate.SortOrder, cancellationToken);
            var category = new PosProductCategoryEntity
            {
                CategoryId = Guid.NewGuid(),
                OrganizationId = request.OrganizationId,
                BranchId = branchId,
                SortOrder = (lastSortOrder ?? -1) + 1,
                // Хранится введённое имя, а не приведённое к верхнему регистру: NormalizeName нужен
                // для сравнения «такая уже есть», и запись его результата в отображаемое поле
                // превращала «Снеки» в «СНЕКИ» на всех экранах разом.
                Name = request.Name.Trim(),
                IsActive = true,
                CreatedAtUtc = now
            };

            dbContext.PosProductCategories.Add(category);
            await dbContext.SaveChangesAsync(cancellationToken);

            var response = ToDto(category);
            AddIdempotencyRecord(
                request.OrganizationId,
                branchId,
                CategoryCreateOperation,
                request.IdempotencyKey,
                request,
                response,
                now);
            await dbContext.SaveChangesAsync(cancellationToken);

            return BillingCommandServiceResult<PosProductCategoryDto>.Ok(response);
        }, () => GetExistingIdempotencyAsync<PosProductCategoryDto, CreateProductCategoryRequest>(
            request.OrganizationId,
            branchId,
            CategoryCreateOperation,
            request.IdempotencyKey,
            request,
            cancellationToken), cancellationToken);
    }

    public async Task<BillingCommandServiceResult<PosProductDto>> CreateProductAsync(
        Guid branchId,
        Guid actorStaffUserId,
        CreateProductRequest request,
        CancellationToken cancellationToken)
    {
        var idempotency = await GetExistingIdempotencyAsync<PosProductDto, CreateProductRequest>(
            request.OrganizationId,
            branchId,
            ProductCreateOperation,
            request.IdempotencyKey,
            request,
            cancellationToken);

        if (idempotency is not null)
        {
            return idempotency;
        }

        var validation = ValidateCreateProductRequest(request);
        if (validation is not null)
        {
            return BillingCommandServiceResult<PosProductDto>.Invalid(validation);
        }

        var categoryExists = await dbContext.PosProductCategories
            .AsNoTracking()
            .AnyAsync(
                category =>
                    category.OrganizationId == request.OrganizationId &&
                    category.BranchId == branchId &&
                    category.CategoryId == request.CategoryId &&
                    category.IsActive,
                cancellationToken);

        if (!categoryExists)
        {
            return BillingCommandServiceResult<PosProductDto>.Missing("Product category was not found.");
        }

        var normalizedSku = NormalizeSku(request.Sku);
        var skuExists = await dbContext.PosProducts
            .AsNoTracking()
            .AnyAsync(
                product =>
                    product.OrganizationId == request.OrganizationId &&
                    product.BranchId == branchId &&
                    product.Sku == normalizedSku,
                cancellationToken);

        if (skuExists)
        {
            return BillingCommandServiceResult<PosProductDto>.Invalid("Product SKU already exists.", InventoryErrorCodeNames.SkuTaken);
        }

        return await ExecuteInTransactionAsync(async () =>
        {
            var now = timeProvider.GetUtcNow();
            var product = new PosProductEntity
            {
                ProductId = Guid.NewGuid(),
                OrganizationId = request.OrganizationId,
                BranchId = branchId,
                CategoryId = request.CategoryId,
                Name = request.Name.Trim(),
                Sku = normalizedSku,
                CurrencyCode = CurrencyCodes.Normalize(request.Price.CurrencyCode),
                PriceMinorUnits = request.Price.MinorUnits,
                TrackStock = request.TrackStock,
                AllowNegativeStock = request.AllowNegativeStock,
                ReorderThreshold = request.ReorderThreshold,
                AvailableInShell = request.AvailableInShell,
                FeaturedOnPcs = request.FeaturedOnPcs,
                ImageUrl = ImageUrlRules.Normalize(request.ImageUrl),
                IsActive = true,
                CreatedAtUtc = now
            };

            dbContext.PosProducts.Add(product);
            await dbContext.SaveChangesAsync(cancellationToken);

            var response = ToDto(product, stockOnHand: 0);
            AddIdempotencyRecord(
                request.OrganizationId,
                branchId,
                ProductCreateOperation,
                request.IdempotencyKey,
                request,
                response,
                now);
            await dbContext.SaveChangesAsync(cancellationToken);

            return BillingCommandServiceResult<PosProductDto>.Ok(response);
        }, () => GetExistingIdempotencyAsync<PosProductDto, CreateProductRequest>(
            request.OrganizationId,
            branchId,
            ProductCreateOperation,
            request.IdempotencyKey,
            request,
            cancellationToken), cancellationToken);
    }

    public async Task<BillingCommandServiceResult<PosProductDto>> UpdateProductAsync(
        Guid branchId,
        Guid productId,
        Guid actorStaffUserId,
        UpdateProductRequest request,
        CancellationToken cancellationToken)
    {
        if (productId == Guid.Empty)
        {
            return BillingCommandServiceResult<PosProductDto>.Invalid("Product id is required.");
        }

        var validation = ValidateUpdateProductRequest(request);
        if (validation is not null)
        {
            return BillingCommandServiceResult<PosProductDto>.Invalid(validation);
        }

        return await ExecuteInTransactionAsync(async () =>
        {
            var product = await dbContext.PosProducts
            .SingleOrDefaultAsync(
                candidate =>
                    candidate.OrganizationId == request.OrganizationId &&
                    candidate.BranchId == branchId &&
                    candidate.ProductId == productId,
                cancellationToken);

            if (product is null)
            {
                return BillingCommandServiceResult<PosProductDto>.Missing("Product was not found.");
            }

            var requestedCurrency = CurrencyCodes.Normalize(request.Price.CurrencyCode);
            if (!string.Equals(product.CurrencyCode, requestedCurrency, StringComparison.OrdinalIgnoreCase))
            {
                var hasInventoryOrFinancialHistory = await dbContext.StockMovements
                    .AsNoTracking()
                    .AnyAsync(movement =>
                        movement.OrganizationId == request.OrganizationId &&
                        movement.BranchId == branchId &&
                        movement.ProductId == productId,
                        cancellationToken) ||
                    await dbContext.PosSaleLines
                        .AsNoTracking()
                        .AnyAsync(line => line.ProductId == productId, cancellationToken);
                if (hasInventoryOrFinancialHistory)
                {
                    return BillingCommandServiceResult<PosProductDto>.Invalid("product_currency_immutable");
                }
            }

            var categoryExists = await dbContext.PosProductCategories
                .AsNoTracking()
                .AnyAsync(
                    category =>
                        category.OrganizationId == request.OrganizationId &&
                        category.BranchId == branchId &&
                        category.CategoryId == request.CategoryId &&
                        category.IsActive,
                    cancellationToken);

            if (!categoryExists)
            {
                return BillingCommandServiceResult<PosProductDto>.Missing("Product category was not found.");
            }

            var normalizedSku = NormalizeSku(request.Sku);
            var skuExists = await dbContext.PosProducts
                .AsNoTracking()
                .AnyAsync(
                    candidate =>
                        candidate.OrganizationId == request.OrganizationId &&
                        candidate.BranchId == branchId &&
                        candidate.ProductId != productId &&
                        candidate.Sku == normalizedSku,
                    cancellationToken);

            if (skuExists)
            {
                return BillingCommandServiceResult<PosProductDto>.Invalid("Product SKU already exists.", InventoryErrorCodeNames.SkuTaken);
            }

            product.CategoryId = request.CategoryId;
            product.Name = request.Name.Trim();
            product.Sku = normalizedSku;
            product.CurrencyCode = requestedCurrency;
            product.PriceMinorUnits = request.Price.MinorUnits;
            product.TrackStock = request.TrackStock;
            product.AllowNegativeStock = request.AllowNegativeStock;
            product.ReorderThreshold = request.ReorderThreshold;
            product.AvailableInShell = request.AvailableInShell;
            product.FeaturedOnPcs = request.FeaturedOnPcs;
            product.ImageUrl = ImageUrlRules.Normalize(request.ImageUrl);
            product.IsActive = request.IsActive;

            await dbContext.SaveChangesAsync(cancellationToken);

            var stockOnHand = await dbContext.StockMovements
                .AsNoTracking()
                .Where(movement =>
                    movement.OrganizationId == request.OrganizationId &&
                    movement.BranchId == branchId &&
                    movement.ProductId == productId)
                .SumAsync(movement => (int?)movement.QuantityDelta, cancellationToken) ?? 0;

            return BillingCommandServiceResult<PosProductDto>.Ok(ToDto(product, stockOnHand));
        }, recoverIdempotencyRaceAsync: null, cancellationToken);
    }

    public async Task<BillingCommandServiceResult<StockMovementDto>> CreateStockMovementAsync(
        Guid branchId,
        Guid actorStaffUserId,
        CreateStockMovementRequest request,
        CancellationToken cancellationToken)
    {
        var requestHashInput = new
        {
            BranchId = branchId,
            Request = request
        };
        var idempotency = await GetExistingIdempotencyAsync<StockMovementDto, object>(
            request.OrganizationId,
            branchId,
            StockMovementCreateOperation,
            request.IdempotencyKey,
            requestHashInput,
            cancellationToken);

        if (idempotency is not null)
        {
            return idempotency;
        }

        var validation = ValidateCreateStockMovementRequest(request);
        if (validation is not null)
        {
            return BillingCommandServiceResult<StockMovementDto>.Invalid(validation);
        }

        return await ExecuteInTransactionAsync(async () =>
        {
            var product = await dbContext.PosProducts
                .SingleOrDefaultAsync(
                    candidate =>
                        candidate.OrganizationId == request.OrganizationId &&
                        candidate.BranchId == branchId &&
                        candidate.ProductId == request.ProductId &&
                        candidate.IsActive,
                    cancellationToken);

            if (product is null)
            {
                return BillingCommandServiceResult<StockMovementDto>.Missing("Product was not found.");
            }

            if (!product.TrackStock)
            {
                return BillingCommandServiceResult<StockMovementDto>.Invalid("Stock movements require a tracked product.");
            }

            // Пересчёт шёл от остатка, который уже изменился (продажа в баре, пока считали): провести
            // такую корректировку значит списать эту продажу второй раз.
            if (request.ExpectedStockOnHand is { } expected)
            {
                var onHand = await dbContext.StockMovements
                    .Where(candidate =>
                        candidate.OrganizationId == product.OrganizationId &&
                        candidate.BranchId == product.BranchId &&
                        candidate.ProductId == product.ProductId)
                    .SumAsync(candidate => (int?)candidate.QuantityDelta, cancellationToken) ?? 0;
                if (onHand != expected)
                {
                    return BillingCommandServiceResult<StockMovementDto>.RequestConflict(
                        "Stock changed since it was counted.", InventoryErrorCodeNames.StockChanged);
                }
            }

            var now = timeProvider.GetUtcNow();
            if (request.MovementType.Trim() == StockMovementTypeNames.Purchase)
            {
                await (inventoryCostService ?? new EfInventoryCostService(dbContext)).ReconcileInboundAsync(
                    product.OrganizationId,
                    product.BranchId,
                    product.ProductId,
                    request.QuantityDelta,
                    request.UnitCost.CurrencyCode,
                    request.UnitCost.MinorUnits,
                    cancellationToken);
            }

            var movement = new StockMovementEntity
            {
                StockMovementId = Guid.NewGuid(),
                OrganizationId = product.OrganizationId,
                BranchId = product.BranchId,
                ProductId = product.ProductId,
                MovementType = request.MovementType.Trim(),
                QuantityDelta = request.QuantityDelta,
                CurrencyCode = CurrencyCodes.Normalize(request.UnitCost.CurrencyCode),
                UnitCostMinorUnits = request.UnitCost.MinorUnits,
                Reason = request.Reason.Trim(),
                CreatedByStaffUserId = actorStaffUserId,
                CreatedAtUtc = now
            };

            dbContext.StockMovements.Add(movement);

            await dbContext.SaveChangesAsync(cancellationToken);

            if (lowStockNotifier is not null)
            {
                await lowStockNotifier.EvaluateProductsAsync(
                    product.OrganizationId, product.BranchId, [product.ProductId], cancellationToken);
            }

            var response = ToDto(movement);
            AddIdempotencyRecord(
                request.OrganizationId,
                branchId,
                StockMovementCreateOperation,
                request.IdempotencyKey,
                requestHashInput,
                response,
                now);
            await dbContext.SaveChangesAsync(cancellationToken);

            return BillingCommandServiceResult<StockMovementDto>.Ok(response);
        }, () => GetExistingIdempotencyAsync<StockMovementDto, object>(
            request.OrganizationId,
            branchId,
            StockMovementCreateOperation,
            request.IdempotencyKey,
            requestHashInput,
            cancellationToken), cancellationToken);
    }

    public async Task<BillingCommandServiceResult<IReadOnlyList<PosProductDto>>> GetCatalogAsync(
        Guid organizationId,
        Guid branchId,
        CancellationToken cancellationToken)
    {
        var products = await dbContext.PosProducts
            .AsNoTracking()
            .Where(product =>
                product.OrganizationId == organizationId &&
                product.BranchId == branchId &&
                product.IsActive)
            .OrderBy(product => product.Name)
            .ToListAsync(cancellationToken);
        var productIds = products.Select(product => product.ProductId).ToHashSet();
        // Остаток складывает база: журнал движений растёт с каждой продажей, тащить его весь незачем.
        var stockByProductId = await dbContext.StockMovements
            .Where(movement =>
                movement.OrganizationId == organizationId &&
                movement.BranchId == branchId &&
                productIds.Contains(movement.ProductId))
            .GroupBy(movement => movement.ProductId)
            .Select(group => new { ProductId = group.Key, Quantity = group.Sum(movement => movement.QuantityDelta) })
            .ToDictionaryAsync(row => row.ProductId, row => row.Quantity, cancellationToken);
        var productIdList = products.Select(p => p.ProductId).ToList();
        var barcodeRows = await dbContext.ProductBarcodes.AsNoTracking()
            .Where(b => b.OrganizationId == organizationId && b.BranchId == branchId && productIdList.Contains(b.ProductId))
            .OrderByDescending(b => b.IsPrimary).ThenBy(b => b.CreatedAtUtc)
            .ToListAsync(cancellationToken);
        var barcodesByProduct = barcodeRows
            .GroupBy(b => b.ProductId)
            .ToDictionary(g => g.Key, g => (IReadOnlyList<string>)g.Select(b => b.Code).ToList());
        IReadOnlyList<PosProductDto> response = products
            .Select(product => ToDto(product, stockByProductId.GetValueOrDefault(product.ProductId),
                barcodesByProduct.GetValueOrDefault(product.ProductId)))
            .ToList();

        return BillingCommandServiceResult<IReadOnlyList<PosProductDto>>.Ok(response);
    }

    public async Task<BillingCommandServiceResult<InventoryStockDto>> GetStockAsync(
        Guid organizationId,
        Guid branchId,
        Guid productId,
        CancellationToken cancellationToken)
    {
        var product = await dbContext.PosProducts
            .AsNoTracking()
            .SingleOrDefaultAsync(
                candidate =>
                    candidate.OrganizationId == organizationId &&
                    candidate.BranchId == branchId &&
                    candidate.ProductId == productId &&
                    candidate.IsActive,
                cancellationToken);

        if (product is null)
        {
            return BillingCommandServiceResult<InventoryStockDto>.Missing("Product was not found.");
        }

        var stockOnHand = await dbContext.StockMovements
            .Where(movement =>
                movement.OrganizationId == organizationId &&
                movement.BranchId == branchId &&
                movement.ProductId == productId)
            .SumAsync(movement => (int?)movement.QuantityDelta, cancellationToken) ?? 0;

        return BillingCommandServiceResult<InventoryStockDto>.Ok(new InventoryStockDto(
            product.ProductId,
            product.Name,
            product.Sku,
            product.TrackStock,
            stockOnHand));
    }

    public async Task<BillingCommandServiceResult<IReadOnlyList<StockMovementDto>>> GetStockMovementsAsync(
        Guid organizationId,
        Guid branchId,
        Guid? productId,
        int limit,
        CancellationToken cancellationToken)
    {
        if (organizationId == Guid.Empty)
        {
            return BillingCommandServiceResult<IReadOnlyList<StockMovementDto>>.Invalid("Organization id is required.");
        }

        if (limit <= 0)
        {
            return BillingCommandServiceResult<IReadOnlyList<StockMovementDto>>.Invalid("Limit must be positive.");
        }

        var query = dbContext.StockMovements
            .AsNoTracking()
            .Where(movement =>
                movement.OrganizationId == organizationId &&
                movement.BranchId == branchId);

        if (productId is { } requestedProductId && requestedProductId != Guid.Empty)
        {
            query = query.Where(movement => movement.ProductId == requestedProductId);
        }

        var movements = await query
            .OrderByDescending(movement => movement.CreatedAtUtc)
            .ThenByDescending(movement => movement.StockMovementId)
            .Take(Math.Min(limit, 200))
            .ToListAsync(cancellationToken);

        var staffIds = movements.Select(movement => movement.CreatedByStaffUserId).Distinct().ToList();
        var staffNames = await dbContext.StaffUsers
            .AsNoTracking()
            .Where(staff => staff.OrganizationId == organizationId && staffIds.Contains(staff.StaffUserId))
            .ToDictionaryAsync(staff => staff.StaffUserId, staff => staff.DisplayName, cancellationToken);

        return BillingCommandServiceResult<IReadOnlyList<StockMovementDto>>.Ok(
            movements.Select(movement => ToDto(movement, staffNames.GetValueOrDefault(movement.CreatedByStaffUserId))).ToList());
    }

    public async Task<BillingCommandServiceResult<IReadOnlyList<ProductBarcodeDto>>> GetProductBarcodesAsync(
        Guid organizationId,
        Guid branchId,
        Guid productId,
        CancellationToken cancellationToken)
    {
        if (organizationId == Guid.Empty)
        {
            return BillingCommandServiceResult<IReadOnlyList<ProductBarcodeDto>>.Invalid("Organization id is required.");
        }

        var rows = await dbContext.ProductBarcodes.AsNoTracking()
            .Where(b => b.OrganizationId == organizationId && b.BranchId == branchId && b.ProductId == productId)
            .OrderByDescending(b => b.IsPrimary).ThenBy(b => b.CreatedAtUtc)
            .ToListAsync(cancellationToken);

        IReadOnlyList<ProductBarcodeDto> dtos = rows
            .Select(b => new ProductBarcodeDto(b.BarcodeId, b.ProductId, b.Code, b.IsPrimary))
            .ToList();

        return BillingCommandServiceResult<IReadOnlyList<ProductBarcodeDto>>.Ok(dtos);
    }

    public async Task<BillingCommandServiceResult<ProductBarcodeDto>> AddProductBarcodeAsync(
        Guid branchId,
        Guid actorStaffUserId,
        Guid productId,
        AddProductBarcodeRequest request,
        CancellationToken cancellationToken)
    {
        var code = (request.Code ?? "").Trim();
        if (code.Length == 0)
        {
            return BillingCommandServiceResult<ProductBarcodeDto>.Invalid("Barcode code is required.");
        }

        if (code.Length > 64)
        {
            return BillingCommandServiceResult<ProductBarcodeDto>.Invalid("Barcode code is too long.");
        }

        var product = await dbContext.PosProducts.AsNoTracking().FirstOrDefaultAsync(
            p => p.OrganizationId == request.OrganizationId && p.BranchId == branchId
              && p.ProductId == productId && p.IsActive,
            cancellationToken);

        if (product is null)
        {
            return BillingCommandServiceResult<ProductBarcodeDto>.Missing("Product not found.");
        }

        var clash = await dbContext.ProductBarcodes.AsNoTracking().AnyAsync(
            b => b.OrganizationId == request.OrganizationId && b.BranchId == branchId && b.Code == code,
            cancellationToken);

        if (clash)
        {
            return BillingCommandServiceResult<ProductBarcodeDto>.Invalid("Barcode is already bound to a product.", InventoryErrorCodeNames.BarcodeAlreadyBound);
        }

        var existing = await dbContext.ProductBarcodes
            .Where(b => b.OrganizationId == request.OrganizationId && b.BranchId == branchId && b.ProductId == productId)
            .ToListAsync(cancellationToken);

        var makePrimary = request.IsPrimary || existing.Count == 0;
        if (makePrimary)
        {
            foreach (var row in existing)
            {
                row.IsPrimary = false;
            }
        }

        var entity = new ProductBarcodeEntity
        {
            BarcodeId = Guid.NewGuid(),
            OrganizationId = request.OrganizationId,
            BranchId = branchId,
            ProductId = productId,
            Code = code,
            IsPrimary = makePrimary,
            CreatedAtUtc = timeProvider.GetUtcNow()
        };

        dbContext.ProductBarcodes.Add(entity);
        await dbContext.SaveChangesAsync(cancellationToken);

        return BillingCommandServiceResult<ProductBarcodeDto>.Ok(
            new ProductBarcodeDto(entity.BarcodeId, entity.ProductId, entity.Code, entity.IsPrimary));
    }

    public async Task<BillingCommandServiceResult<ProductBarcodeDto>> DeleteProductBarcodeAsync(
        Guid organizationId,
        Guid branchId,
        Guid productId,
        Guid barcodeId,
        CancellationToken cancellationToken)
    {
        var target = await dbContext.ProductBarcodes.FirstOrDefaultAsync(
            b => b.OrganizationId == organizationId && b.BranchId == branchId
              && b.ProductId == productId && b.BarcodeId == barcodeId,
            cancellationToken);

        if (target is null)
        {
            return BillingCommandServiceResult<ProductBarcodeDto>.Missing("Barcode not found.");
        }

        dbContext.ProductBarcodes.Remove(target);

        if (target.IsPrimary)
        {
            var promote = await dbContext.ProductBarcodes
                .Where(b => b.OrganizationId == organizationId && b.BranchId == branchId
                         && b.ProductId == productId && b.BarcodeId != barcodeId)
                .OrderBy(b => b.CreatedAtUtc)
                .FirstOrDefaultAsync(cancellationToken);

            if (promote is not null)
            {
                promote.IsPrimary = true;
            }
        }

        await dbContext.SaveChangesAsync(cancellationToken);

        return BillingCommandServiceResult<ProductBarcodeDto>.Ok(
            new ProductBarcodeDto(target.BarcodeId, target.ProductId, target.Code, target.IsPrimary));
    }

    private static string? ValidateCreateProductRequest(CreateProductRequest request) =>
        ValidateProductFields(request.OrganizationId, request.Name, request.Sku, request.Price, request.ReorderThreshold, request.ImageUrl);

    private static string? ValidateUpdateProductRequest(UpdateProductRequest request) =>
        ValidateProductFields(request.OrganizationId, request.Name, request.Sku, request.Price, request.ReorderThreshold, request.ImageUrl);

    private static string? ValidateProductFields(
        Guid organizationId,
        string? name,
        string? sku,
        MoneyDto price,
        int reorderThreshold,
        string? imageUrl)
    {
        if (organizationId == Guid.Empty)
        {
            return "Organization id is required.";
        }

        if (string.IsNullOrWhiteSpace(name))
        {
            return "Product name is required.";
        }

        if (string.IsNullOrWhiteSpace(sku))
        {
            return "Product SKU is required.";
        }

        if (string.IsNullOrWhiteSpace(price.CurrencyCode))
        {
            return "Currency code is required.";
        }

        if (price.MinorUnits < 0)
        {
            return "Product price cannot be negative.";
        }

        if (reorderThreshold < 0)
        {
            return "Reorder threshold cannot be negative.";
        }

        return ImageUrlRules.Validate(imageUrl);
    }

    private static string? ValidateCreateStockMovementRequest(CreateStockMovementRequest request)
    {
        if (request.QuantityDelta == 0)
        {
            return "Stock movement quantity delta cannot be zero.";
        }

        if (request.MovementType == StockMovementTypeNames.Purchase && request.QuantityDelta < 0)
        {
            return "Purchase quantity must be positive.";
        }

        if (request.MovementType is not
            StockMovementTypeNames.Purchase and not
            StockMovementTypeNames.Sale and not
            StockMovementTypeNames.Refund and not
            StockMovementTypeNames.Adjustment)
        {
            return "Unsupported stock movement type.";
        }

        if (string.IsNullOrWhiteSpace(request.UnitCost.CurrencyCode))
        {
            return "Currency code is required.";
        }

        if (request.UnitCost.MinorUnits < 0)
        {
            return "Unit cost cannot be negative.";
        }

        if (string.IsNullOrWhiteSpace(request.Reason))
        {
            return "Reason is required.";
        }

        return null;
    }

    private async Task<BillingCommandServiceResult<TResponse>?> GetExistingIdempotencyAsync<TResponse, TRequest>(
        Guid organizationId,
        Guid branchId,
        string operation,
        string idempotencyKey,
        TRequest request,
        CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(idempotencyKey))
        {
            return BillingCommandServiceResult<TResponse>.Invalid("Idempotency key is required.");
        }

        var requestHash = IdempotencyRules.HashRequest(request);
        var idempotencyKeyHash = IdempotencyRules.HashKey(idempotencyKey);
        var existing = await dbContext.BillingCommandIdempotency
            .AsNoTracking()
            .SingleOrDefaultAsync(
                candidate =>
                    candidate.OrganizationId == organizationId &&
                    candidate.BranchId == branchId &&
                    candidate.Operation == operation &&
                    candidate.IdempotencyKeyHash == idempotencyKeyHash,
                cancellationToken);

        if (existing is null)
        {
            return null;
        }

        if (!string.Equals(existing.RequestHash, requestHash, StringComparison.Ordinal))
        {
            return BillingCommandServiceResult<TResponse>.RequestConflict(
                "Idempotency key was already used for a different request.",
                CommonErrorCodeNames.IdempotencyConflict);
        }

        var response = JsonSerializer.Deserialize<TResponse>(existing.ResponseJson, JsonSerializerOptions.Web);

        return response is null
            ? BillingCommandServiceResult<TResponse>.Invalid("Stored idempotent response could not be read.")
            : BillingCommandServiceResult<TResponse>.Ok(response);
    }

    private void AddIdempotencyRecord<TRequest, TResponse>(
        Guid organizationId,
        Guid branchId,
        string operation,
        string idempotencyKey,
        TRequest request,
        TResponse response,
        DateTimeOffset now)
    {
        dbContext.BillingCommandIdempotency.Add(new BillingCommandIdempotencyEntity
        {
            BillingCommandIdempotencyId = Guid.NewGuid(),
            OrganizationId = organizationId,
            BranchId = branchId,
            Operation = operation,
            IdempotencyKeyHash = IdempotencyRules.HashKey(idempotencyKey),
            RequestHash = IdempotencyRules.HashRequest(request),
            ResponseJson = JsonSerializer.Serialize(response, JsonSerializerOptions.Web),
            CreatedAtUtc = now,
            ExpiresAtUtc = now.Add(IdempotencyRules.Retention)
        });
    }

    private async Task<BillingCommandServiceResult<TResponse>> ExecuteInTransactionAsync<TResponse>(
        Func<Task<BillingCommandServiceResult<TResponse>>> action,
        Func<Task<BillingCommandServiceResult<TResponse>?>>? recoverIdempotencyRaceAsync,
        CancellationToken cancellationToken)
    {
        if (!dbContext.Database.IsRelational())
        {
            try
            {
                return await action();
            }
            catch (DbUpdateException) when (recoverIdempotencyRaceAsync is not null)
            {
                dbContext.ChangeTracker.Clear();
                var recovered = await recoverIdempotencyRaceAsync();

                if (recovered is not null)
                {
                    return recovered;
                }

                throw;
            }
        }

        await using var transaction = await dbContext.Database.BeginTransactionAsync(IsolationLevel.Serializable, cancellationToken);
        try
        {
            var result = await action();
            await transaction.CommitAsync(cancellationToken);

            return result;
        }
        catch (Exception exception) when (RelationalFailureClassifier.IsSerializationFailure(exception))
        {
            await RelationalFailureClassifier.RollbackIfActiveAsync(transaction, cancellationToken);
            dbContext.ChangeTracker.Clear();
            return BillingCommandServiceResult<TResponse>.RequestConflict(CommonErrorCodeNames.VersionConflict);
        }
        catch (DbUpdateException) when (recoverIdempotencyRaceAsync is not null)
        {
            await RelationalFailureClassifier.RollbackIfActiveAsync(transaction, cancellationToken);
            dbContext.ChangeTracker.Clear();
            var recovered = await recoverIdempotencyRaceAsync();

            if (recovered is not null)
            {
                return recovered;
            }

            throw;
        }
        catch
        {
            await RelationalFailureClassifier.RollbackIfActiveAsync(transaction, cancellationToken);
            dbContext.ChangeTracker.Clear();
            throw;
        }
    }

    private static string NormalizeName(string name)
    {
        return name.Trim().ToUpperInvariant();
    }

    private static string NormalizeSku(string sku)
    {
        return sku.Trim().ToUpperInvariant();
    }

    private static PosProductCategoryDto ToDto(PosProductCategoryEntity category)
    {
        return new PosProductCategoryDto(
            category.CategoryId,
            category.OrganizationId,
            category.BranchId,
            category.Name,
            category.IsActive,
            category.SortOrder,
            category.CreatedAtUtc);
    }

    private static PosProductDto ToDto(PosProductEntity product, int stockOnHand, IReadOnlyList<string>? barcodes = null)
    {
        return new PosProductDto(
            product.ProductId,
            product.OrganizationId,
            product.BranchId,
            product.CategoryId,
            product.Name,
            product.Sku,
            new MoneyDto(product.CurrencyCode, product.PriceMinorUnits),
            product.TrackStock,
            product.AllowNegativeStock,
            product.IsActive,
            stockOnHand,
            product.CreatedAtUtc,
            product.ReorderThreshold,
            product.AvailableInShell,
            product.AvgCostMinorUnits,
            barcodes,
            product.FeaturedOnPcs,
            product.ImageUrl);
    }

    private static StockMovementDto ToDto(StockMovementEntity movement, string? createdByDisplayName = null)
    {
        return new StockMovementDto(
            movement.StockMovementId,
            movement.OrganizationId,
            movement.BranchId,
            movement.ProductId,
            movement.MovementType,
            movement.QuantityDelta,
            new MoneyDto(movement.CurrencyCode, movement.UnitCostMinorUnits),
            movement.Reason,
            movement.CreatedByStaffUserId,
            movement.CreatedAtUtc,
            createdByDisplayName);
    }
}
