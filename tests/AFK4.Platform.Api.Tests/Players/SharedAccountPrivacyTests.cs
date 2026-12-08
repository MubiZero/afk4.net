using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Identity;
using AFK4.Platform.Api.Tests.Identity;
using AFK4.Shared.Contracts.Billing;
using AFK4.Shared.Contracts.Operator;
using AFK4.Shared.Contracts.Reservations;
using AFK4.Shared.Contracts.Sessions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace AFK4.Platform.Api.Tests.Players;

/// <summary>
/// Один человек, две организации. Клуб A не должен узнать ничего из того, что про этого же человека
/// знает клуб B: ни остатка, ни пакета, ни истории, ни заметок, ни имени, которое записал B, ни
/// самого факта, что B существует. Тест обходит все маршруты стойки, отдающие данные игрока, и ищет
/// в ответах приметы клуба B (имена, суммы, идентификаторы). Приметы выдуманы и нигде больше не
/// встречаются, поэтому любое совпадение это утечка.
/// </summary>
public sealed class SharedAccountPrivacyTests
{
    private const string PersonPhone = "+992900000951";
    private const string BOnlyGuestPhone = "+992900000952";

    private const string ClubBName = "Клуб-Б-СЕКРЕТ";
    private const string CardNameB = "КарточкаБ-СЕКРЕТ";
    private const string GuestNameB = "ГостьБ-СЕКРЕТ";
    private const string PackageNameB = "ПакетБ-СЕКРЕТ";
    private const string NoteB = "ЗаметкаБ-СЕКРЕТ";
    private const string ReservationNameB = "БронюЗаписалБ-СЕКРЕТ";
    private const string PersonNameInAccount = "ИмяИзАккаунта";
    private const string CardNameA = "КарточкаА";

    private const long WalletB = 8_765_432;
    private const long DebtB = 3_333_333;
    private const long PackagePriceB = 6_543_210;
    private const long WalletA = 1_111;

    private static readonly DateTimeOffset Now = PlatformPersonTestData.Now;
    private static readonly string WideWindow =
        "fromUtc=2020-01-01T00:00:00Z&toUtc=2030-01-01T00:00:00Z";

    private sealed record World(
        PlatformPersonEntity Person,
        PlayerAccountEntity CardA,
        PlayerAccountEntity CardB,
        Guid GuestBId,
        Guid OrganizationBId,
        Guid BranchBId)
    {
        /// <summary>Всё, что принадлежит B и не должно оказаться в ответе клуба A.</summary>
        public string[] Secrets(bool includeIdentifiers = true)
        {
            var secrets = new List<string>
            {
                ClubBName, CardNameB, GuestNameB, PackageNameB, NoteB, ReservationNameB,
                BOnlyGuestPhone, BOnlyGuestPhone.TrimStart('+')
            };
            if (includeIdentifiers)
            {
                secrets.AddRange(
                [
                    CardB.PlayerAccountId.ToString("D"), GuestBId.ToString("D"),
                    OrganizationBId.ToString("D"), BranchBId.ToString("D"),
                    WalletB.ToString(), DebtB.ToString(), PackagePriceB.ToString()
                ]);
            }

            return [.. secrets];
        }
    }

    [Fact]
    public async Task StaffOfClubA_NeverSeesWhatClubBKnowsAboutTheSamePerson()
    {
        await using var factory = new PlatformApiFactory();
        using var client = factory.CreateClient();
        await StaffAuthTestHelper.AuthorizeAsAsync(factory, client, OrganizationRoleNames.OrganizationOwner);
        var world = await SeedWorldAsync(factory, closedInB: true);

        var a = $"/api/organizations/{TestIds.OrganizationId:D}/branches/{TestIds.BranchId:D}";
        var org = $"/api/organizations/{TestIds.OrganizationId:D}";
        var forbiddenForA = new[]
        {
            // чужой счёт по прямому идентификатору: «не найден», а не «не твой»
            $"{org}/players/{world.CardB.PlayerAccountId:D}/wallet-summary",
            $"{org}/players/{world.CardB.PlayerAccountId:D}/ledger",
            $"{org}/players/{world.CardB.PlayerAccountId:D}/packages",
            $"{org}/players/{world.GuestBId:D}/wallet-summary",
            // чужой филиал в собственной организации
            $"{org}/branches/{world.BranchBId:D}/players",
            $"{org}/branches/{world.BranchBId:D}/sessions?{WideWindow}",
            $"{org}/branches/{world.BranchBId:D}/reservations?{WideWindow}",
            $"{org}/branches/{world.BranchBId:D}/dashboard/summary"
        };
        var readable = new[]
        {
            // карточки, поиск, сводка
            $"{a}/players",
            $"{a}/players?includeInactive=true&limit=200",
            $"{a}/players?query={Uri.EscapeDataString(PersonPhone)}&includeInactive=true",
            $"{a}/players?query={Uri.EscapeDataString(PersonPhone.TrimStart('+'))}",
            $"{a}/players?query={Uri.EscapeDataString(BOnlyGuestPhone)}&includeInactive=true",
            $"{a}/players?query={Uri.EscapeDataString(GuestNameB)}&includeInactive=true",
            $"{a}/players?query={Uri.EscapeDataString(CardNameB)}&includeInactive=true",
            $"{a}/players?segment=debt",
            $"{a}/players?segment=inactive",
            $"{a}/players/summary",
            $"{a}/players/summary?query={Uri.EscapeDataString(PersonPhone)}",
            // кошелёк, пакеты, история своей карточки
            $"{org}/players/{world.CardA.PlayerAccountId:D}/wallet-summary",
            $"{org}/players/{world.CardA.PlayerAccountId:D}/ledger",
            $"{org}/players/{world.CardA.PlayerAccountId:D}/packages",
            // сессии, заявки
            $"{a}/sessions?{WideWindow}",
            $"{a}/reservations?{WideWindow}",
            $"{a}/reservations?{WideWindow}&playerAccountId={world.CardB.PlayerAccountId:D}",
            // отчёты и выгрузки
            $"{a}/dashboard/summary?{WideWindow}",
            $"{a}/reports/shifts?{WideWindow}",
            $"{a}/reports/sales?{WideWindow}",
            $"{a}/reports/gameplay-time?{WideWindow}",
            $"{a}/reports/cash-operations?{WideWindow}",
            $"{a}/reports/operator-actions?{WideWindow}",
            $"{a}/reports/shifts/export.csv?{WideWindow}",
            $"{a}/reports/sales/export.csv?{WideWindow}",
            $"{a}/reports/gameplay-time/export.csv?{WideWindow}",
            $"{a}/reports/cash-operations/export.csv?{WideWindow}",
            $"{a}/reports/operator-actions/export.csv?{WideWindow}",
            $"{a}/reports/workspace/summary?fromDate=2026-01-01&toDate=2026-12-31",
            $"{a}/reports/workspace/shifts-cash?fromDate=2026-01-01&toDate=2026-12-31",
            $"{a}/reports/workspace/revenue?fromDate=2026-01-01&toDate=2026-12-31",
            $"{a}/reports/workspace/shifts-cash/export.csv?fromDate=2026-01-01&toDate=2026-12-31",
            $"{a}/reports/workspace/revenue/export.csv?fromDate=2026-01-01&toDate=2026-12-31",
            // прочее, где мелькают игроки
            $"{a}/wallet/top-up-intents",
            $"{a}/wallet/top-up-intents?status=fulfilled",
            $"{a}/shop/orders",
            $"{a}/tournaments",
            // репутация: только пороги сети, без клубов
            $"{a}/players/reputation/{world.Person.PlatformPersonId:D}"
        };

        var leaks = new List<string>();
        var secrets = world.Secrets();
        // Журнал читаем первым: запросы к чужим идентификаторам ниже пишут в него собственные
        // строки клуба A, и эти идентификаторы клуб A ввёл сам, а не узнал от B.
        string[] audit = [$"{a}/audit", $"{org}/audit"];
        foreach (var path in audit.Concat(forbiddenForA).Concat(readable))
        {
            var response = await client.GetAsync(path);
            var body = await response.Content.ReadAsStringAsync();
            Assert.True((int)response.StatusCode < 500, $"{path} -> {(int)response.StatusCode}: {body}");
            leaks.AddRange(secrets.Where(body.Contains).Select(secret => $"{path} выдал «{secret}»"));
            // Маршрут обязан реально ответить: 400/404 на кривой запрос дал бы пустое «ничего не утекло».
            if (readable.Contains(path) && !path.Contains("/reputation/"))
            {
                Assert.True(response.StatusCode == HttpStatusCode.OK, $"{path} -> {(int)response.StatusCode}: {body}");
            }
        }

        foreach (var path in forbiddenForA)
        {
            var response = await client.GetAsync(path);
            Assert.True(
                response.StatusCode is HttpStatusCode.NotFound or HttpStatusCode.Forbidden or HttpStatusCode.BadRequest,
                $"{path} -> {(int)response.StatusCode}, ждали отказ");
        }

        var lookup = await client.PostAsJsonAsync($"{a}/players/reputation/lookup", new { PhoneNumber = PersonPhone });
        var lookupBody = await lookup.Content.ReadAsStringAsync();
        Assert.True((int)lookup.StatusCode < 500, lookupBody);
        leaks.AddRange(secrets.Where(lookupBody.Contains).Select(secret => $"reputation/lookup выдал «{secret}»"));

        Assert.True(leaks.Count == 0, string.Join("\n", leaks));
    }

    [Fact]
    public async Task StaffOfClubA_SearchByPersonPhone_ReturnsOnlyClubAsCardWithAsOwnNameAndMoney()
    {
        await using var factory = new PlatformApiFactory();
        using var client = factory.CreateClient();
        await StaffAuthTestHelper.AuthorizeAsAsync(factory, client, OrganizationRoleNames.OrganizationOwner);
        var world = await SeedWorldAsync(factory, closedInB: false);

        var a = $"/api/organizations/{TestIds.OrganizationId:D}/branches/{TestIds.BranchId:D}";
        var found = await client.GetFromJsonAsync<IReadOnlyList<PlayerSearchResultDto>>(
            $"{a}/players?query={Uri.EscapeDataString(PersonPhone)}&includeInactive=true");

        // Положительный контроль: без него «ничего не утекло» верно и для пустого ответа.
        var card = Assert.Single(found!);
        Assert.Equal(world.CardA.PlayerAccountId, card.PlayerAccountId);
        Assert.Equal(CardNameA, card.DisplayName);
        Assert.Equal(WalletA, card.WalletBalanceMinorUnits);
        Assert.Equal(0, card.DebtBalanceMinorUnits);
        Assert.True(card.IsActive);

        // По имени и номеру, известным только клубу B, клуб A не находит никого.
        foreach (var query in new[] { GuestNameB, CardNameB, BOnlyGuestPhone, ClubBName })
        {
            var hits = await client.GetFromJsonAsync<IReadOnlyList<PlayerSearchResultDto>>(
                $"{a}/players?query={Uri.EscapeDataString(query)}&includeInactive=true");
            Assert.Empty(hits!);
        }

        var otherPerson = await client.GetStringAsync($"{a}/players/summary?query={Uri.EscapeDataString(BOnlyGuestPhone)}");
        Assert.DoesNotContain(world.GuestBId.ToString("D"), otherPerson);
    }

    [Fact]
    public async Task PlayerInClubA_GetsNoMoneyOrDetailsOfClubB_OnAnyMeEndpointButTheSummary()
    {
        await using var factory = new PlatformApiFactory();
        var world = await SeedWorldAsync(factory, closedInB: false);
        using var client = factory.CreateClient();
        await AuthorizePlayerAsync(factory, client, world.Person.PlatformPersonId, world.CardA);
        client.DefaultRequestHeaders.Add(PlayerAuthenticationMiddleware.OrganizationHeader, TestIds.OrganizationId.ToString("D"));

        var branchA = TestIds.BranchId.ToString("D");
        var paths = new[]
        {
            "/api/me/profile", "/api/me/dashboard", "/api/me/wallet/ledger", "/api/me/visits",
            "/api/me/purchases", "/api/me/packages", "/api/me/loyalty", "/api/me/reservations",
            "/api/me/wallet/top-up-intents", "/api/me/wallet/top-up-methods", "/api/me/shop/orders",
            "/api/me/referral", "/api/me/notifications", "/api/me/friends",
            $"/api/me/branches/{branchA}/packages", $"/api/me/branches/{branchA}/tariffs",
            $"/api/me/branches/{branchA}/tournaments"
        };

        var leaks = new List<string>();
        var secrets = world.Secrets();
        foreach (var path in paths)
        {
            var response = await client.GetAsync(path);
            var body = await response.Content.ReadAsStringAsync();
            Assert.True((int)response.StatusCode < 500, $"{path} -> {(int)response.StatusCode}: {body}");
            leaks.AddRange(secrets.Where(body.Contains).Select(secret => $"{path} выдал «{secret}»"));
            // Положительный контроль: клуб A выбран заголовком, и главные маршруты отвечают 200.
            if (path is "/api/me/dashboard" or "/api/me/wallet/ledger" or "/api/me/profile")
            {
                Assert.True(response.StatusCode == HttpStatusCode.OK, $"{path} -> {(int)response.StatusCode}: {body}");
            }
        }

        Assert.True(leaks.Count == 0, string.Join("\n", leaks));

        // Сводка вправе назвать клубы и суммы по ним (раздел «Что уже есть» плана), но не то, что
        // записал про человека клуб B: имя карточки, заметки, пакеты, чужих гостей.
        var me = await client.GetStringAsync("/api/me");
        var onlyInTheClubsOwnBooks = world.Secrets(includeIdentifiers: false)
            .Where(secret => secret != ClubBName);
        Assert.All(onlyInTheClubsOwnBooks, secret => Assert.DoesNotContain(secret, me));
        Assert.DoesNotContain(world.GuestBId.ToString("D"), me);
        Assert.DoesNotContain(PackagePriceB.ToString(), me);
    }

    // ---- данные ----

    private static async Task<World> SeedWorldAsync(PlatformApiFactory factory, bool closedInB)
    {
        // Организацию A заводит вход сотрудника (StaffAuthTestHelper) или тест сам, если сотрудника нет.
        await EnsureClubAAsync(factory);
        var person = await PlatformPersonTestData.AddPersonAsync(factory, PersonPhone, PersonNameInAccount);
        var clubB = await PlatformPersonTestData.AddClubWithoutAccountsAsync(factory, ClubBName);

        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();

        var cardA = NewCard(TestIds.OrganizationId, TestIds.BranchId, person.PlatformPersonId, CardNameA, PersonPhone, true);
        // Клуб B записал человека под своим именем и закрыл карточку: ни имя, ни закрытие A не видны.
        var cardB = NewCard(clubB.OrganizationId, clubB.BranchId, person.PlatformPersonId, CardNameB, PersonPhone, !closedInB);
        // Гость, известный только клубу B: у A по нему нет ни строки.
        var guestB = NewCard(clubB.OrganizationId, clubB.BranchId, null, GuestNameB, BOnlyGuestPhone, true);
        db.PlayerAccounts.AddRange(cardA, cardB, guestB);

        AddLedger(db, cardA, "top_up", LedgerAccountTypeNames.Wallet, WalletA);
        AddLedger(db, cardB, "top_up", LedgerAccountTypeNames.Wallet, WalletB);
        AddLedger(db, cardB, "postpaid_debt", LedgerAccountTypeNames.Debt, DebtB);
        AddLedger(db, guestB, "top_up", LedgerAccountTypeNames.Wallet, WalletB);

        var packageB = new PlayerPackageEntity
        {
            PlayerPackageId = Guid.NewGuid(),
            PackageDefinitionId = Guid.NewGuid(),
            OrganizationId = clubB.OrganizationId,
            BranchId = clubB.BranchId,
            PlayerAccountId = cardB.PlayerAccountId,
            Name = PackageNameB,
            PurchasedPriceMinorUnits = PackagePriceB,
            IncludedSeconds = 7_200,
            BonusSeconds = 600,
            PurchasedAtUtc = Now,
            ExpiresAtUtc = Now.AddYears(5)
        };
        db.PlayerPackages.Add(packageB);

        AddSession(db, cardA);
        AddSession(db, cardB);
        AddReservation(db, cardA, "ЗаявкаА", "заметка А");
        AddReservation(db, cardB, ReservationNameB, NoteB);
        AddReservation(db, guestB, GuestNameB, NoteB);

        await db.SaveChangesAsync();
        return new World(person, cardA, cardB, guestB.PlayerAccountId, clubB.OrganizationId, clubB.BranchId);
    }

    private static async Task EnsureClubAAsync(PlatformApiFactory factory)
    {
        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        if (!await db.Organizations.AnyAsync(organization => organization.OrganizationId == TestIds.OrganizationId))
        {
            db.Organizations.Add(new OrganizationEntity
            {
                OrganizationId = TestIds.OrganizationId, Name = "Клуб А", CreatedAtUtc = Now
            });
        }

        if (!await db.Branches.AnyAsync(branch => branch.BranchId == TestIds.BranchId))
        {
            db.Branches.Add(new BranchEntity
            {
                BranchId = TestIds.BranchId, OrganizationId = TestIds.OrganizationId, Name = "Клуб А — филиал", CreatedAtUtc = Now
            });
        }

        await db.SaveChangesAsync();
    }

    private static PlayerAccountEntity NewCard(
        Guid organizationId, Guid branchId, Guid? personId, string name, string phone, bool active) =>
        new()
        {
            PlayerAccountId = Guid.NewGuid(),
            OrganizationId = organizationId,
            HomeBranchId = branchId,
            PlatformPersonId = personId,
            DisplayName = name,
            PhoneNumber = phone,
            IsActive = active,
            CreatedAtUtc = Now
        };

    private static void AddLedger(
        PlatformDbContext db, PlayerAccountEntity card, string entryType, string accountType, long amount) =>
        db.LedgerEntries.Add(new LedgerEntryEntity
        {
            LedgerEntryId = Guid.NewGuid(),
            OrganizationId = card.OrganizationId,
            BranchId = card.HomeBranchId,
            PlayerAccountId = card.PlayerAccountId,
            EntryType = entryType,
            AccountType = accountType,
            AmountMinorUnits = amount,
            CurrencyCode = "TJS",
            Description = entryType,
            Reason = entryType,
            CreatedByStaffUserId = Guid.Empty,
            CreatedAtUtc = Now
        });

    private static void AddSession(PlatformDbContext db, PlayerAccountEntity card) =>
        db.Sessions.Add(new SessionEntity
        {
            SessionId = Guid.NewGuid(),
            OrganizationId = card.OrganizationId,
            BranchId = card.HomeBranchId,
            SeatId = Guid.NewGuid(),
            DeviceId = Guid.NewGuid(),
            CreatedByStaffUserId = Guid.Empty,
            PlayerKind = "member",
            PlayerAccountId = card.PlayerAccountId,
            TariffRuleVersionId = "v1",
            BillingMode = "prepaid_wallet",
            State = SessionStateNames.Ended,
            RequestedAtUtc = Now,
            StartedAtUtc = Now,
            EndedAtUtc = Now.AddHours(1),
            UpdatedAtUtc = Now.AddHours(1)
        });

    private static void AddReservation(PlatformDbContext db, PlayerAccountEntity card, string customerName, string note) =>
        db.Reservations.Add(new ReservationEntity
        {
            ReservationId = Guid.NewGuid(),
            OrganizationId = card.OrganizationId,
            BranchId = card.HomeBranchId,
            PlayerAccountId = card.PlayerAccountId,
            CustomerName = customerName,
            PhoneNumber = card.PhoneNumber,
            Note = note,
            StartsAtUtc = Now.AddHours(2),
            EndsAtUtc = Now.AddHours(3),
            State = ReservationStateNames.Pending,
            Source = ReservationSourceNames.Operator,
            CreatedAtUtc = Now,
            UpdatedAtUtc = Now
        });

    private static async Task AuthorizePlayerAsync(
        PlatformApiFactory factory, HttpClient client, Guid platformPersonId, PlayerAccountEntity account)
    {
        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        var person = await db.PlatformPersons.SingleAsync(candidate => candidate.PlatformPersonId == platformPersonId);
        var tokens = await scope.ServiceProvider.GetRequiredService<OpaquePlatformPersonTokenService>()
            .IssueAsync(person, account, CancellationToken.None);
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", tokens.AccessToken);
    }
}
