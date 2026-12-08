using AFK4.Platform.Api.Data;
using AFK4.Shared.Contracts.Players;
using AFK4.Shared.Contracts.Sessions;
using Microsoft.EntityFrameworkCore;

namespace AFK4.Platform.Api.Players;

/// <summary>
/// Связь человека с клубом и его счёт в этом клубе. Клуб человека не заводит — он получает доступ
/// к уже существующей личности в тот момент, когда она впервые что-то у него просит: бронь,
/// пополнение или посадку за ПК.
/// </summary>
public sealed class EfPlayerClubMembershipService(PlatformDbContext dbContext, TimeProvider timeProvider)
{
    /// <summary>
    /// Возвращает счёт человека в клубе, открывая его при необходимости. Идемпотентно по самой
    /// природе задачи: у человека в клубе ровно один счёт, и это обещание держит уникальный
    /// индекс `(PlatformPersonId, OrganizationId)`, а не аккуратность вызывающего.
    /// <paramref name="branchId"/> можно не называть, если филиал у клуба один.
    /// </summary>
    public async Task<PlayerClubMembershipResult> EnsureAsync(
        Guid platformPersonId,
        Guid organizationId,
        Guid? branchId,
        CancellationToken cancellationToken)
    {
        var existing = await FindAttachedAsync(platformPersonId, organizationId, cancellationToken);
        if (existing is not null)
        {
            // Закрытая карточка остаётся закрытой. Отдать её как рабочую значило бы вернуть
            // человеку ровно то, что клуб у него забрал кнопкой «Деактивировать».
            return existing.IsActive
                ? PlayerClubMembershipResult.Existing(existing)
                : PlayerClubMembershipResult.Refused(PlayerClubMembershipErrors.ClubAccountClosed);
        }

        var person = await dbContext.PlatformPersons
            .AsNoTracking()
            .SingleOrDefaultAsync(
                candidate => candidate.PlatformPersonId == platformPersonId && candidate.IsActive,
                cancellationToken);
        if (person is null)
        {
            return PlayerClubMembershipResult.Refused(PlayerClubMembershipErrors.PersonNotFound);
        }

        var organizationExists = await dbContext.Organizations
            .AsNoTracking()
            .AnyAsync(organization => organization.OrganizationId == organizationId, cancellationToken);
        if (!organizationExists)
        {
            return PlayerClubMembershipResult.Refused(PlayerClubMembershipErrors.OrganizationNotFound);
        }

        var homeBranch = await ResolveHomeBranchAsync(organizationId, branchId, cancellationToken);
        if (homeBranch.Error is not null)
        {
            return PlayerClubMembershipResult.Refused(homeBranch.Error);
        }

        // Карточка, которую оператор завёл руками по тому же номеру, — это тот же человек. Завести
        // рядом вторую значит разделить его деньги надвое и заставить стойку гадать, какая живая.
        var counterCard = (await PickOnePerClubAsync(
                await UnclaimedCounterCards(person.PhoneNumber)
                    .Where(account => account.OrganizationId == organizationId)
                    .ToListAsync(cancellationToken),
                cancellationToken))
            .SingleOrDefault();
        if (counterCard is not null)
        {
            counterCard.PlatformPersonId = platformPersonId;
            await dbContext.SaveChangesAsync(cancellationToken);
            return PlayerClubMembershipResult.Existing(counterCard);
        }

        // Живой карточки нет, а закрытая по тому же номеру есть — это запрет, а не пустое место.
        // Свежая карточка рядом с ней обошла бы решение клуба через регистрацию в приложении.
        if (await HasClosedCounterCardAsync(person.PhoneNumber, organizationId, cancellationToken))
        {
            return PlayerClubMembershipResult.Refused(PlayerClubMembershipErrors.ClubAccountClosed);
        }

        var now = timeProvider.GetUtcNow();
        var account = new PlayerAccountEntity
        {
            PlayerAccountId = Guid.NewGuid(),
            OrganizationId = organizationId,
            PlatformPersonId = platformPersonId,
            HomeBranchId = homeBranch.BranchId,
            DisplayName = person.DisplayName,
            PhoneNumber = person.PhoneNumber,
            PreferredLocale = person.PreferredLocale,
            IsActive = true,
            CreatedFromApp = true,
            CreatedAtUtc = now
        };
        dbContext.PlayerAccounts.Add(account);

        try
        {
            await dbContext.SaveChangesAsync(cancellationToken);
        }
        catch (DbUpdateException)
        {
            // Второй одновременный вызов уже открыл счёт и упёрся в уникальный индекс. Ответ на
            // это — перечитать чужую работу, а не заводить вторую связь.
            dbContext.Entry(account).State = EntityState.Detached;
            var winner = await FindAttachedAsync(platformPersonId, organizationId, cancellationToken);
            if (winner is null)
            {
                // Индекс сработал не на связь — значит сломалось что-то другое, и молчать об этом
                // нельзя.
                throw;
            }

            return winner.IsActive
                ? PlayerClubMembershipResult.Existing(winner)
                : PlayerClubMembershipResult.Refused(PlayerClubMembershipErrors.ClubAccountClosed);
        }

        return PlayerClubMembershipResult.Opened(account);
    }

    /// <summary>
    /// Подшивает к человеку живые карточки стойки с его номером во всех клубах, где у него ещё нет
    /// счёта. Зовётся при каждом входе: деньги, которые положили у стойки, видны в приложении сразу,
    /// а не после первого действия в клубе. Новых счетов не открывает, закрытых карточек не трогает,
    /// деньги не двигает. Номер без подтверждения ничего не доказывает и ничего не подшивает.
    /// </summary>
    public async Task ClaimCounterCardsAsync(PlatformPersonEntity person, CancellationToken cancellationToken)
    {
        if (person.PhoneVerifiedAtUtc is null || !person.IsActive)
        {
            return;
        }

        var platformPersonId = person.PlatformPersonId;
        // ponytail: regexp по всей player_accounts на каждый вход; индекс по номеру, когда карточек станут сотни тысяч.
        var candidates = await UnclaimedCounterCards(person.PhoneNumber)
            .Where(account => !dbContext.PlayerAccounts.Any(mine =>
                mine.PlatformPersonId == platformPersonId && mine.OrganizationId == account.OrganizationId))
            .ToListAsync(cancellationToken);
        if (candidates.Count == 0)
        {
            return;
        }

        var chosen = await PickOnePerClubAsync(candidates, cancellationToken);
        foreach (var card in chosen)
        {
            card.PlatformPersonId = platformPersonId;
        }

        try
        {
            await dbContext.SaveChangesAsync(cancellationToken);
        }
        catch (DbUpdateException)
        {
            // Стойка или первое действие в ту же секунду подшили клуб сами и заняли уникальный
            // индекс. Вход из-за этого не падает: следующий вход подошьёт остальное.
            foreach (var card in candidates)
            {
                dbContext.Entry(card).State = EntityState.Detached;
            }
        }
    }

    private Task<PlayerAccountEntity?> FindAttachedAsync(
        Guid platformPersonId, Guid organizationId, CancellationToken cancellationToken) =>
        dbContext.PlayerAccounts.SingleOrDefaultAsync(
            account => account.PlatformPersonId == platformPersonId
                && account.OrganizationId == organizationId,
            cancellationToken);

    /// <summary>Закрытая ничейная карточка с тем же номером: решение клуба, а не пустое место.</summary>
    private Task<bool> HasClosedCounterCardAsync(
        string phoneNumber, Guid organizationId, CancellationToken cancellationToken) =>
        CounterCardsWithPhone(phoneNumber)
            .AsNoTracking()
            .AnyAsync(
                account => account.OrganizationId == organizationId && !account.IsActive,
                cancellationToken);

    /// <summary>Живые ничейные карточки с этим номером во всех клубах.</summary>
    private IQueryable<PlayerAccountEntity> UnclaimedCounterCards(string phoneNumber) =>
        CounterCardsWithPhone(phoneNumber).Where(account => account.IsActive);

    /// <summary>
    /// Ничейные карточки с этим номером. Сравниваются цифры, а не символы: стойка раньше хранила
    /// номер как набрали («+992 93 000-00-00»), и старый экземпляр во время выкладки может записать
    /// так же; обычно такую карточку уже привела к канону миграция NormalizeFrontDeskPhones.
    /// Разделители снимаются цепочкой Replace, а не Regex.Replace: Npgsql переводит его в
    /// regexp_replace без флага 'g', и тот убирает только первый лишний символ.
    /// </summary>
    private IQueryable<PlayerAccountEntity> CounterCardsWithPhone(string phoneNumber)
    {
        var digits = phoneNumber.TrimStart('+');
        return dbContext.PlayerAccounts.Where(account => account.PlatformPersonId == null
            && account.PhoneNumber != null
            && account.PhoneNumber.Replace("+", "").Replace(" ", "").Replace("-", "")
                .Replace("(", "").Replace(")", "") == digits);
    }

    /// <summary>
    /// По одной карточке на клуб. Если их в клубе несколько, берётся та, за которой человек
    /// действительно играл последней, а при равенстве заведённая позже. Одно правило и для входа,
    /// и для первого действия, чтобы в системе не жило двух ответов на один вопрос.
    /// </summary>
    private async Task<IReadOnlyList<PlayerAccountEntity>> PickOnePerClubAsync(
        IReadOnlyList<PlayerAccountEntity> candidates, CancellationToken cancellationToken)
    {
        var contestedIds = candidates
            .GroupBy(account => account.OrganizationId)
            .Where(club => club.Count() > 1)
            .SelectMany(club => club.Select(account => account.PlayerAccountId))
            .ToList();
        var lastSeen = contestedIds.Count == 0
            ? new Dictionary<Guid, DateTimeOffset>()
            : await dbContext.Sessions
                .AsNoTracking()
                .Where(session => session.PlayerAccountId != null
                    && contestedIds.Contains(session.PlayerAccountId!.Value)
                    && session.State == SessionStateNames.Ended)
                .GroupBy(session => session.PlayerAccountId!.Value)
                .Select(group => new
                {
                    PlayerAccountId = group.Key,
                    LastSeen = group.Max(session => session.StartedAtUtc ?? session.RequestedAtUtc)
                })
                .ToDictionaryAsync(row => row.PlayerAccountId, row => row.LastSeen, cancellationToken);

        return candidates
            .GroupBy(account => account.OrganizationId)
            .Select(club => club
                .OrderByDescending(account => lastSeen.GetValueOrDefault(account.PlayerAccountId))
                .ThenByDescending(account => account.CreatedAtUtc)
                .ThenByDescending(account => account.PlayerAccountId)
                .First())
            .ToList();
    }

    private async Task<(Guid BranchId, string? Error)> ResolveHomeBranchAsync(
        Guid organizationId, Guid? branchId, CancellationToken cancellationToken)
    {
        if (branchId is { } requested)
        {
            var known = await dbContext.Branches
                .AsNoTracking()
                .AnyAsync(
                    branch => branch.BranchId == requested && branch.OrganizationId == organizationId,
                    cancellationToken);
            return known
                ? (requested, null)
                : (Guid.Empty, PlayerClubMembershipErrors.BranchNotFound);
        }

        var branches = await dbContext.Branches
            .AsNoTracking()
            .Where(branch => branch.OrganizationId == organizationId)
            .OrderBy(branch => branch.CreatedAtUtc)
            .Take(2)
            .Select(branch => branch.BranchId)
            .ToListAsync(cancellationToken);

        // Гадать филиал за человека нельзя: он придёт в тот, который выбрал, а счёт окажется в
        // другом, и в отчётах клуба это будет выглядеть как два разных гостя. Клуб вовсе без
        // филиалов назвать тоже нечего — ответ тот же.
        return branches.Count == 1
            ? (branches[0], null)
            : (Guid.Empty, PlayerClubMembershipErrors.BranchRequired);
    }
}
