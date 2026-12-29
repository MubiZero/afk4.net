using AFK4.Platform.Api.Audit;
using AFK4.Platform.Api.Data;
using AFK4.Shared.Contracts.Platform.Health;
using Microsoft.EntityFrameworkCore;

namespace AFK4.Platform.Api.Platform.Tenancy;

public sealed class EfPlatformOrganizationHealthService(
    PlatformDbContext dbContext,
    TimeProvider timeProvider)
{
    private const int RecentErrorWindowDays = 7;
    private const int RecentErrorLimit = 10;

    public async Task<OrganizationHealthDto?> GetAsync(Guid organizationId, CancellationToken cancellationToken)
    {
        var organization = await dbContext.Organizations
            .AsNoTracking()
            .SingleOrDefaultAsync(org => org.OrganizationId == organizationId, cancellationToken);
        if (organization is null)
        {
            return null;
        }

        var branchCount = await dbContext.Branches
            .CountAsync(branch => branch.OrganizationId == organizationId, cancellationToken);
        var deviceCount = await dbContext.Devices
            .CountAsync(device => device.OrganizationId == organizationId, cancellationToken);
        var activeStaffUserCount = await dbContext.StaffUsers
            .CountAsync(staff => staff.OrganizationId == organizationId && staff.IsActive, cancellationToken);

        var latestStaffSignInAtUtc = await dbContext.StaffAccessTokens
            .Where(token => token.OrganizationId == organizationId)
            .OrderByDescending(token => token.CreatedAtUtc)
            .Select(token => (DateTimeOffset?)token.CreatedAtUtc)
            .FirstOrDefaultAsync(cancellationToken);

        var latestMigration = await TryGetLatestMigrationAsync(cancellationToken);

        var since = timeProvider.GetUtcNow().AddDays(-RecentErrorWindowDays);
        // Отказы сотрудникам самой платформы — не беда клуба: поддержка, открывшая карточку без права
        // на подписку, читала в ней свои же отказы.
        var denials = dbContext.AuditRecords
            .AsNoTracking()
            .Where(record =>
                record.OrganizationId == organizationId &&
                record.ActorPlatformAdminUserId == null &&
                record.Outcome == AuditOutcome.Denied &&
                record.CreatedAtUtc >= since);
        var recentErrorCount = await denials.CountAsync(cancellationToken);
        var recentErrorEntities = await denials
            .OrderByDescending(record => record.CreatedAtUtc)
            .Take(RecentErrorLimit)
            .ToListAsync(cancellationToken);
        var recentErrors = recentErrorEntities
            .Select(record => new OrganizationHealthErrorDto(
                CreatedAtUtc: record.CreatedAtUtc,
                Source: record.SourceApp,
                Action: record.Action,
                Outcome: record.Outcome))
            .ToList();

        return new OrganizationHealthDto(
            OrganizationId: organization.OrganizationId,
            Status: organization.Status,
            BranchCount: branchCount,
            DeviceCount: deviceCount,
            ActiveStaffUserCount: activeStaffUserCount,
            LatestStaffSignInAtUtc: latestStaffSignInAtUtc,
            LatestMigration: latestMigration,
            RecentErrorCount: recentErrorCount,
            RecentErrors: recentErrors);
    }

    private async Task<string?> TryGetLatestMigrationAsync(CancellationToken cancellationToken)
    {
        try
        {
            var migrations = await dbContext.Database.GetAppliedMigrationsAsync(cancellationToken);
            return migrations
                .OrderBy(name => name, StringComparer.Ordinal)
                .LastOrDefault();
        }
        catch
        {
            // EF in-memory and other non-relational providers don't support migration history.
            return null;
        }
    }
}
