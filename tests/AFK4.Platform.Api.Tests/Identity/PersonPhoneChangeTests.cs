using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using AFK4.Platform.Api.Audit;
using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Identity;
using AFK4.Platform.Api.Notifications;
using AFK4.Platform.Api.Tests.Platform;
using AFK4.Shared.Contracts.Identity;
using AFK4.Shared.Contracts.Notifications;
using AFK4.Shared.Contracts.Platform.Auth;
using AFK4.Shared.Contracts.Platform.People;
using AFK4.Shared.Contracts.Players;
using AFK4.Shared.Contracts.Sessions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;

namespace AFK4.Platform.Api.Tests.Identity;

/// <summary>
/// Смена номера аккаунта: код на новый номер и PIN у самого человека, причина и проверка личности у
/// поддержки. Номер и есть ключ входа, поэтому каждая проверка здесь про угон: занятый номер, чужой
/// код, чужой PIN, человек за ПК.
/// </summary>
public sealed class PersonPhoneChangeTests
{
    private const string OldPhone = "+992900000901";
    private const string NewPhone = "+992900000902";
    private const string Pin = "135790";

    private sealed class RecordingSmsTransport : ISmsTransport
    {
        public List<SmsMessage> Sent { get; } = [];

        public Task SendAsync(SmsMessage message, CancellationToken cancellationToken)
        {
            Sent.Add(message);
            return Task.CompletedTask;
        }
    }

    private sealed class Fixture : IAsyncDisposable
    {
        public RecordingSmsTransport Sms { get; } = new();

        public PlatformApiFactory Factory { get; }

        public HttpClient Client { get; }

        public Fixture()
        {
            Factory = new PlatformApiFactory(extraServices: services =>
            {
                services.RemoveAll<ISmsTransport>();
                services.AddSingleton<ISmsTransport>(Sms);
            });
            Client = Factory.CreateClient();
        }

        public string LastCode => Sms.Sent[^1].Variables["code-1"];

        public async ValueTask DisposeAsync()
        {
            Client.Dispose();
            await Factory.DisposeAsync();
        }
    }

    /// <param name="freshPin">PIN задан только что; по умолчанию он старше выдержки и номер менять можно.</param>
    private static async Task<(PlatformPersonEntity Person, PlayerAccountEntity Club)> SignedInPersonAsync(
        Fixture fixture, bool withPin = true, bool freshPin = false)
    {
        var person = await PlatformPersonTestData.AddPersonAsync(fixture.Factory, OldPhone);
        var club = await PlatformPersonTestData.AddClubAsync(fixture.Factory, person.PlatformPersonId);
        await SetAccountPhoneAsync(fixture.Factory, club.PlayerAccountId, OldPhone);

        await using (var scope = fixture.Factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
            var tokens = scope.ServiceProvider.GetRequiredService<OpaquePlatformPersonTokenService>();
            var session = await tokens.IssueAsync(
                await db.PlatformPersons.SingleAsync(candidate => candidate.PlatformPersonId == person.PlatformPersonId),
                await db.PlayerAccounts.SingleAsync(candidate => candidate.PlayerAccountId == club.PlayerAccountId),
                CancellationToken.None);
            fixture.Client.DefaultRequestHeaders.Authorization =
                new AuthenticationHeaderValue("Bearer", session.AccessToken);
        }

        if (withPin)
        {
            var pin = await fixture.Client.PutAsJsonAsync("/api/me/pin", new SetMyPinRequest(Pin));
            Assert.Equal(HttpStatusCode.NoContent, pin.StatusCode);
            if (!freshPin)
            {
                await AgePinAsync(fixture.Factory, person.PlatformPersonId);
            }
        }

        return (person, club);
    }

    private static Task<HttpResponseMessage> StartAsync(Fixture fixture, string phone) =>
        fixture.Client.PostAsJsonAsync("/api/me/phone-change/start", new StartPhoneChangeRequest(phone));

    private static Task<HttpResponseMessage> ConfirmAsync(Fixture fixture, string phone, string code, string pin = Pin) =>
        fixture.Client.PostAsJsonAsync("/api/me/phone-change/confirm", new ConfirmPhoneChangeRequest(phone, code, pin));

    // Карточки клубов, подшитые к личности, получают новый номер в той же транзакции: стойка ищет
    // гостя по новому номеру. Чужая карточка со старым номером и деньги не трогаются.
    [Fact]
    public async Task Change_MovesThePersonAndItsClubCards_AndClubsSeeTheNewNumber()
    {
        await using var fixture = new Fixture();
        var (person, club) = await SignedInPersonAsync(fixture);
        var secondClub = await PlatformPersonTestData.AddClubAsync(fixture.Factory, person.PlatformPersonId, "Второй");
        var strangersCard = await PlatformPersonTestData.AddClubAsync(fixture.Factory, platformPersonId: null);
        await SetAccountPhoneAsync(fixture.Factory, strangersCard.PlayerAccountId, OldPhone);
        await PlatformPersonTestData.AddLedgerEntryAsync(fixture.Factory, club, "top_up", "wallet", 5000);

        var started = await StartAsync(fixture, "992 900 00 09 02");
        Assert.Equal(HttpStatusCode.OK, started.StatusCode);
        Assert.Equal("992900000902", fixture.Sms.Sent[^1].ToPhoneNumber.TrimStart('+'));

        var confirmed = await ConfirmAsync(fixture, NewPhone, fixture.LastCode);

        Assert.Equal(HttpStatusCode.OK, confirmed.StatusCode);
        var dto = await confirmed.Content.ReadFromJsonAsync<MePersonDto>();
        Assert.Equal(NewPhone, dto!.PhoneNumber);
        Assert.True(dto.PhoneVerified);

        await using var scope = fixture.Factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        Assert.Equal(NewPhone, (await db.PlatformPersons.SingleAsync(p => p.PlatformPersonId == person.PlatformPersonId)).PhoneNumber);
        Assert.Equal(NewPhone, (await db.PlayerAccounts.SingleAsync(a => a.PlayerAccountId == club.PlayerAccountId)).PhoneNumber);
        Assert.Equal(NewPhone, (await db.PlayerAccounts.SingleAsync(a => a.PlayerAccountId == secondClub.PlayerAccountId)).PhoneNumber);
        Assert.Equal(OldPhone, (await db.PlayerAccounts.SingleAsync(a => a.PlayerAccountId == strangersCard.PlayerAccountId)).PhoneNumber);
        Assert.Equal(1, await db.LedgerEntries.CountAsync());
        Assert.Equal(club.OrganizationId, (await db.PlayerAccounts.SingleAsync(a => a.PlayerAccountId == club.PlayerAccountId)).OrganizationId);

        // Прежний номер узнаёт о смене: если это был не владелец, он узнает сразу.
        var notice = await db.NotificationOutbox.SingleAsync(row => row.TemplateKey == NotificationTemplateKeys.PlayerPhoneChanged);
        Assert.Equal(OldPhone, notice.RecipientAddress);

        var audit = await db.AuditRecords.SingleAsync(record => record.Action == AuditActionNames.ChangeOwnPhone);
        Assert.Equal(AuditOutcome.Succeeded, audit.Outcome);
        Assert.Contains(NewPhone, System.Text.RegularExpressions.Regex.Unescape(audit.DetailsJson));
    }

    // Занятость узнаёт только тот, кто прочитал код с этого номера: иначе смена номера была бы
    // справочником «у кого есть аккаунт».
    [Fact]
    public async Task TakenNumber_IsRefusedOnlyAfterTheCode_AndNothingMoves()
    {
        await using var fixture = new Fixture();
        var (person, club) = await SignedInPersonAsync(fixture);
        await PlatformPersonTestData.AddPersonAsync(fixture.Factory, NewPhone, "Другой");

        var started = await StartAsync(fixture, NewPhone);
        Assert.Equal(HttpStatusCode.OK, started.StatusCode);

        var confirmed = await ConfirmAsync(fixture, NewPhone, fixture.LastCode);

        Assert.Equal(HttpStatusCode.Conflict, confirmed.StatusCode);
        Assert.Contains(PhoneVerificationErrorCodeNames.PhoneAlreadyInUse, await confirmed.Content.ReadAsStringAsync());
        await AssertUnchangedAsync(fixture, person, club);
    }

    [Fact]
    public async Task WrongCode_SaysHowManyAttemptsAreLeft_AndNothingMoves()
    {
        await using var fixture = new Fixture();
        var (person, club) = await SignedInPersonAsync(fixture);
        await StartAsync(fixture, NewPhone);
        var wrong = fixture.LastCode == "000000" ? "111111" : "000000";

        var confirmed = await ConfirmAsync(fixture, NewPhone, wrong);

        Assert.Equal(HttpStatusCode.BadRequest, confirmed.StatusCode);
        var body = await confirmed.Content.ReadAsStringAsync();
        Assert.Contains(PhoneVerificationErrorCodeNames.InvalidCode, body);
        Assert.Contains("\"remainingAttempts\":2", body);
        await AssertUnchangedAsync(fixture, person, club);
    }

    // Код с чужого телефона без PIN владельца ничего не меняет, а промах PIN считается тем же
    // счётчиком, что у ПК, и не сжигает код.
    [Fact]
    public async Task WrongPin_IsCountedAndRefused_AndTheCodeSurvives()
    {
        await using var fixture = new Fixture();
        var (person, club) = await SignedInPersonAsync(fixture);
        await StartAsync(fixture, NewPhone);
        var code = fixture.LastCode;

        var refused = await ConfirmAsync(fixture, NewPhone, code, pin: "000000");

        Assert.Equal(HttpStatusCode.BadRequest, refused.StatusCode);
        Assert.Contains(PhoneChangeErrorCodeNames.PinRefused, await refused.Content.ReadAsStringAsync());
        await AssertUnchangedAsync(fixture, person, club);
        await using (var scope = fixture.Factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
            Assert.Equal(1, (await db.PlatformPersons.SingleAsync(p => p.PlatformPersonId == person.PlatformPersonId)).PinFailedCount);
            Assert.True(await db.AuditRecords.AnyAsync(record =>
                record.Action == AuditActionNames.ChangeOwnPhone && record.Outcome == AuditOutcome.Denied));
        }

        var confirmed = await ConfirmAsync(fixture, NewPhone, code);
        Assert.Equal(HttpStatusCode.OK, confirmed.StatusCode);
    }

    // Подобравший открытое приложение без PIN может задать свой, но сменить им номер сразу не
    // может: сутки выдержки дают владельцу время заметить чужой PIN и вернуть аккаунт.
    [Fact]
    public async Task FreshPin_CannotChangeThePhone_UntilTheHoldPasses()
    {
        await using var fixture = new Fixture();
        var (person, club) = await SignedInPersonAsync(fixture, freshPin: true);

        var refused = await StartAsync(fixture, NewPhone);

        Assert.Equal(HttpStatusCode.Conflict, refused.StatusCode);
        var body = await refused.Content.ReadAsStringAsync();
        Assert.Contains(PhoneChangeErrorCodeNames.PinTooFresh, body);
        Assert.Contains("\"retryAfterSeconds\":", body);
        Assert.Empty(fixture.Sms.Sent);
        await AssertUnchangedAsync(fixture, person, club);

        await AgePinAsync(fixture.Factory, person.PlatformPersonId);
        var started = await StartAsync(fixture, NewPhone);
        Assert.Equal(HttpStatusCode.OK, started.StatusCode);
    }

    // PIN, сменённый между кодом и подтверждением, тоже свежий: проверка стоит и на втором шаге.
    [Fact]
    public async Task PinResetAfterTheCode_StillWaitsForTheHold()
    {
        await using var fixture = new Fixture();
        var (person, club) = await SignedInPersonAsync(fixture);
        await StartAsync(fixture, NewPhone);
        var code = fixture.LastCode;
        var reset = await fixture.Client.PutAsJsonAsync(
            "/api/me/pin", new SetMyPinRequest("567890", CurrentPin: Pin));
        Assert.Equal(HttpStatusCode.NoContent, reset.StatusCode);

        var confirmed = await ConfirmAsync(fixture, NewPhone, code, pin: "567890");

        Assert.Equal(HttpStatusCode.Conflict, confirmed.StatusCode);
        Assert.Contains(PhoneChangeErrorCodeNames.PinTooFresh, await confirmed.Content.ReadAsStringAsync());
        await AssertUnchangedAsync(fixture, person, club);
    }

    [Fact]
    public async Task WithoutAPin_NoCodeIsSent()
    {
        await using var fixture = new Fixture();
        await SignedInPersonAsync(fixture, withPin: false);

        var started = await StartAsync(fixture, NewPhone);

        Assert.Equal(HttpStatusCode.Conflict, started.StatusCode);
        Assert.Contains(PhoneChangeErrorCodeNames.PinNotSet, await started.Content.ReadAsStringAsync());
        Assert.Empty(fixture.Sms.Sent);
    }

    [Fact]
    public async Task DuringAPcSession_TheNumberDoesNotChange()
    {
        await using var fixture = new Fixture();
        var (_, club) = await SignedInPersonAsync(fixture);
        await AddOpenSessionAsync(fixture.Factory, club);

        var started = await StartAsync(fixture, NewPhone);

        Assert.Equal(HttpStatusCode.Conflict, started.StatusCode);
        Assert.Contains(PhoneChangeErrorCodeNames.ActiveSession, await started.Content.ReadAsStringAsync());
        Assert.Empty(fixture.Sms.Sent);
    }

    [Fact]
    public async Task SameNumber_IsRefusedWithoutAnSms()
    {
        await using var fixture = new Fixture();
        await SignedInPersonAsync(fixture);

        var started = await StartAsync(fixture, OldPhone);

        Assert.Equal(HttpStatusCode.BadRequest, started.StatusCode);
        Assert.Contains(PhoneChangeErrorCodeNames.SamePhone, await started.Content.ReadAsStringAsync());
        Assert.Empty(fixture.Sms.Sent);
    }

    // Поддержка меняет номер потерявшему SIM: тот же сервис, причина в журнале, все входы обрываются,
    // а новый номер подтвердит первый вход по коду.
    [Fact]
    public async Task Support_ChangesThePhoneWithAReason_AndSignsEveryoneOut()
    {
        await using var fixture = new Fixture();
        var (person, club) = await SignedInPersonAsync(fixture, withPin: false);
        using var control = fixture.Factory.CreateClient();
        await PlatformAdminTestHelper.AuthorizeAsAsync(fixture.Factory, control);

        var response = await control.PostAsJsonAsync(
            $"/api/platform/people/{person.PlatformPersonId}/phone",
            new ChangeNetworkPersonPhoneRequest(NewPhone, "Потерял SIM, паспорт у стойки", IdentityConfirmed: true));

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal(NewPhone, (await response.Content.ReadFromJsonAsync<NetworkPersonDto>())!.PhoneNumber);
        await using (var scope = fixture.Factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
            var stored = await db.PlatformPersons.SingleAsync(p => p.PlatformPersonId == person.PlatformPersonId);
            Assert.Null(stored.PhoneVerifiedAtUtc);
            Assert.Equal(NewPhone, (await db.PlayerAccounts.SingleAsync(a => a.PlayerAccountId == club.PlayerAccountId)).PhoneNumber);
            var audit = await db.AuditRecords.SingleAsync(record =>
                record.Action == AuditActionNames.ChangePersonPhone && record.Outcome == AuditOutcome.Succeeded);
            Assert.NotNull(audit.ActorPlatformAdminUserId);
            Assert.Contains("Потерял SIM", System.Text.RegularExpressions.Regex.Unescape(audit.DetailsJson));
        }

        Assert.Equal(HttpStatusCode.Unauthorized, (await fixture.Client.GetAsync("/api/me")).StatusCode);
    }

    // Смена номера — своё право, а не одолженное у сетевого запрета: поддержка меняет номер
    // потерявшему SIM, но закрыть человеку сеть по-прежнему не может.
    [Fact]
    public async Task SupportRole_FindsAndChangesThePhone_ButCannotBan()
    {
        await using var fixture = new Fixture();
        var (person, _) = await SignedInPersonAsync(fixture, withPin: false);
        using var control = fixture.Factory.CreateClient();
        await PlatformAdminTestHelper.AuthorizeAsAsync(
            fixture.Factory, control, roles: [PlatformAdminRoleNames.PlatformSupport]);

        var found = await control.PostAsJsonAsync(
            "/api/platform/people/lookup", new NetworkPersonLookupRequest(OldPhone));
        var changed = await control.PostAsJsonAsync(
            $"/api/platform/people/{person.PlatformPersonId}/phone",
            new ChangeNetworkPersonPhoneRequest(NewPhone, "Потерял SIM, паспорт у стойки", IdentityConfirmed: true));
        var banned = await control.PostAsJsonAsync(
            $"/api/platform/people/{person.PlatformPersonId}/network-ban", new SetNetworkBanRequest("Проверка"));

        Assert.Equal(HttpStatusCode.OK, found.StatusCode);
        Assert.Equal(HttpStatusCode.OK, changed.StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, banned.StatusCode);
    }

    [Fact]
    public async Task Support_WithoutTheIdentityCheck_ChangesNothing()
    {
        await using var fixture = new Fixture();
        var (person, club) = await SignedInPersonAsync(fixture);
        using var control = fixture.Factory.CreateClient();
        await PlatformAdminTestHelper.AuthorizeAsAsync(fixture.Factory, control);

        var response = await control.PostAsJsonAsync(
            $"/api/platform/people/{person.PlatformPersonId}/phone",
            new ChangeNetworkPersonPhoneRequest(NewPhone, "Просит по телефону", IdentityConfirmed: false));

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        await AssertUnchangedAsync(fixture, person, club);
    }

    private static async Task AssertUnchangedAsync(Fixture fixture, PlatformPersonEntity person, PlayerAccountEntity club)
    {
        await using var scope = fixture.Factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        Assert.Equal(OldPhone, (await db.PlatformPersons.SingleAsync(p => p.PlatformPersonId == person.PlatformPersonId)).PhoneNumber);
        Assert.Equal(OldPhone, (await db.PlayerAccounts.SingleAsync(a => a.PlayerAccountId == club.PlayerAccountId)).PhoneNumber);
        Assert.False(await db.NotificationOutbox.AnyAsync(row => row.TemplateKey == NotificationTemplateKeys.PlayerPhoneChanged));
    }

    private static async Task AgePinAsync(PlatformApiFactory factory, Guid platformPersonId)
    {
        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        var person = await db.PlatformPersons.SingleAsync(candidate => candidate.PlatformPersonId == platformPersonId);
        person.PinSetAtUtc = person.PinSetAtUtc!.Value.AddDays(-2);
        await db.SaveChangesAsync();
    }

    private static async Task SetAccountPhoneAsync(PlatformApiFactory factory, Guid playerAccountId, string phone)
    {
        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        var account = await db.PlayerAccounts.SingleAsync(candidate => candidate.PlayerAccountId == playerAccountId);
        account.PhoneNumber = phone;
        await db.SaveChangesAsync();
    }

    private static async Task AddOpenSessionAsync(PlatformApiFactory factory, PlayerAccountEntity account)
    {
        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        db.Sessions.Add(new SessionEntity
        {
            SessionId = Guid.NewGuid(),
            OrganizationId = account.OrganizationId,
            BranchId = account.HomeBranchId,
            SeatId = Guid.NewGuid(),
            DeviceId = Guid.NewGuid(),
            CreatedByStaffUserId = Guid.Empty,
            PlayerKind = "member",
            PlayerAccountId = account.PlayerAccountId,
            TariffRuleVersionId = "v1",
            BillingMode = "prepaid_wallet",
            State = SessionStateNames.Active,
            RequestedAtUtc = PlatformPersonTestData.Now,
            StartedAtUtc = PlatformPersonTestData.Now,
            UpdatedAtUtc = PlatformPersonTestData.Now,
        });
        await db.SaveChangesAsync();
    }
}
