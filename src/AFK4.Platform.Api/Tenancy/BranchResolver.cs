using AFK4.Platform.Api.Data;
using Microsoft.EntityFrameworkCore;

namespace AFK4.Platform.Api.Tenancy;

public sealed class BranchResolver(PlatformDbContext dbContext)
{
    public Task<BranchEntity?> FindAsync(Guid branchId, CancellationToken cancellationToken)
    {
        return dbContext.Branches
            .AsNoTracking()
            .SingleOrDefaultAsync(branch => branch.BranchId == branchId, cancellationToken);
    }

    /// <summary>Принадлежит ли филиал организации. Чужой и несуществующий неразличимы: так и должно быть.</summary>
    public static Task<bool> ExistsInOrganizationAsync(
        PlatformDbContext dbContext, Guid organizationId, Guid branchId, CancellationToken cancellationToken) =>
        dbContext.Branches.AsNoTracking().AnyAsync(
            branch => branch.OrganizationId == organizationId && branch.BranchId == branchId,
            cancellationToken);
}
