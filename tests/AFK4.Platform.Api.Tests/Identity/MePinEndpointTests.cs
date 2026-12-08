using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.RegularExpressions;
using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Identity;
using AFK4.Platform.Api.Notifications;
using AFK4.Shared.Contracts.Identity;
using AFK4.Shared.Contracts.Players;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;

namespace AFK4.Platform.Api.Tests.Identity;

/// <summary>
/// PIN задаёт сам человек и только в приложении. Первый раз — без доказательств: он уже вошёл по
/// коду. Сменить заданный можно только нынешним PIN или кодом из SMS на номер аккаунта: иначе
/// подобравший открытое приложение задал бы свой PIN и им же сменил номер аккаунта.
/// </summary>
public sealed class MePinEndpointTests
{
    private sealed class RecordingSmsTransport : ISmsTransport
    {
        public List<SmsMessage> Sent { get; } = [];

        public Task SendAsync(SmsMessage message, CancellationToken cancellationToken)
        {
            Sent.Add(message);
            return Task.CompletedTask;
        }
    }

    [Fact]
    public async Task SetPin_StoresHash_AndMeReportsPinSet()
    {
        await using var factory = new PlatformApiFactory();
        var person = await PlatformPersonTestData.AddPersonAsync(factory, "+992900000501");
        var club = await PlatformPersonTestData.AddClubAsync(factory, person.PlatformPersonId);

        using var client = factory.CreateClient();
        await AuthorizeAsync(factory, client, person.PlatformPersonId, club.PlayerAccountId);

        var response = await client.PutAsJsonAsync("/api/me/pin", new SetMyPinRequest("135790"));

        Assert.Equal(HttpStatusCode.NoContent, response.StatusCode);
        var stored = await ReadPersonAsync(factory, person.PlatformPersonId);
        Assert.NotNull(stored.PinHash);
        Assert.NotEqual("135790", stored.PinHash);
        Assert.NotNull(stored.PinSetAtUtc);

        var me = await client.GetFromJsonAsync<MeDto>("/api/me");
        Assert.True(me!.Person.PinSet);
    }

    // Сервер PIN не отдаёт никогда: наружу выходит только признак «задан или нет».
    [Fact]
    public async Task Me_NeverReturnsThePinItself()
    {
        await using var factory = new PlatformApiFactory();
        var person = await PlatformPersonTestData.AddPersonAsync(factory, "+992900000502");
        var club = await PlatformPersonTestData.AddClubAsync(factory, person.PlatformPersonId);

        using var client = factory.CreateClient();
        await AuthorizeAsync(factory, client, person.PlatformPersonId, club.PlayerAccountId);
        await client.PutAsJsonAsync("/api/me/pin", new SetMyPinRequest("097531"));

        var body = await client.GetStringAsync("/api/me");

        // Идентификаторы в ответе случайны, и четыре цифры PIN однажды совпадают с куском GUID —
        // проверка падала на ровном месте и уводила разбираться не туда. Ищем PIN в том, что
        // идентификатором не является.
        var withoutIdentifiers = Regex.Replace(
            body,
            "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}",
            "<id>");

        Assert.Contains("\"pinSet\":true", body);
        Assert.DoesNotContain("097531", withoutIdentifiers);
        Assert.DoesNotContain("pinHash", body, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public async Task ChangePin_WithoutTheCurrentPin_IsRefused()
    {
        await using var factory = new PlatformApiFactory();
        using var client = factory.CreateClient();
        await SignedInWithPinAsync(factory, client, "+992900000503");
        var person = await FindPersonAsync(factory, "+992900000503");

        var changed = await client.PutAsJsonAsync("/api/me/pin", new SetMyPinRequest("567890"));

        Assert.Equal(HttpStatusCode.BadRequest, changed.StatusCode);
        Assert.Contains(PlayerProfileErrorCodeNames.CurrentPinRequired, await changed.Content.ReadAsStringAsync());
        Assert.Equal(person.PinHash, (await ReadPersonAsync(factory, person.PlatformPersonId)).PinHash);
    }

    [Fact]
    public async Task ChangePin_WithTheCurrentPin_SetsTheNewOne()
    {
        await using var factory = new PlatformApiFactory();
        using var client = factory.CreateClient();
        await SignedInWithPinAsync(factory, client, "+992900000507");
        var person = await FindPersonAsync(factory, "+992900000507");

        var changed = await client.PutAsJsonAsync(
            "/api/me/pin", new SetMyPinRequest("567890", CurrentPin: "135790"));

        Assert.Equal(HttpStatusCode.NoContent, changed.StatusCode);
        Assert.NotEqual(person.PinHash, (await ReadPersonAsync(factory, person.PlatformPersonId)).PinHash);
    }

    // Подбор нынешнего PIN здесь считается тем же счётчиком, что у ПК: иначе приложение стало бы
    // дверью, где подбирать можно бесконечно.
    [Fact]
    public async Task ChangePin_WrongCurrentPin_CountsTowardTheLockout()
    {
        await using var factory = new PlatformApiFactory();
        using var client = factory.CreateClient();
        await SignedInWithPinAsync(factory, client, "+992900000508");
        var person = await FindPersonAsync(factory, "+992900000508");

        for (var attempt = 0; attempt < CredentialLockoutLimits.MaxFailedAttempts; attempt++)
        {
            var wrong = await client.PutAsJsonAsync(
                "/api/me/pin", new SetMyPinRequest("567890", CurrentPin: "000000"));
            Assert.Equal(HttpStatusCode.BadRequest, wrong.StatusCode);
            Assert.Contains(PlayerProfileErrorCodeNames.CurrentPinRefused, await wrong.Content.ReadAsStringAsync());
        }

        var locked = await ReadPersonAsync(factory, person.PlatformPersonId);
        Assert.NotNull(locked.PinLockedUntilUtc);

        // Заперт — значит заперт и для верного PIN.
        var right = await client.PutAsJsonAsync(
            "/api/me/pin", new SetMyPinRequest("567890", CurrentPin: "135790"));
        Assert.Equal(HttpStatusCode.BadRequest, right.StatusCode);
        Assert.Equal(person.PinHash, (await ReadPersonAsync(factory, person.PlatformPersonId)).PinHash);
    }

    // Забывший PIN доказывает себя кодом на номер аккаунта и выходит из блокировки сам.
    [Fact]
    public async Task ForgotPin_CodeToTheAccountPhone_SetsANewPin_AndClearsTheLockout()
    {
        var sms = new RecordingSmsTransport();
        await using var factory = WithSms(sms);
        using var client = factory.CreateClient();
        await SignedInWithPinAsync(factory, client, "+992900000509");
        var person = await FindPersonAsync(factory, "+992900000509");
        await LockOutAsync(factory, person.PlatformPersonId);

        var sent = await client.PostAsync("/api/me/pin/reset-code", content: null);
        Assert.Equal(HttpStatusCode.OK, sent.StatusCode);
        Assert.Equal("+992900000509", "+" + sms.Sent[^1].ToPhoneNumber.TrimStart('+'));

        var changed = await client.PutAsJsonAsync(
            "/api/me/pin", new SetMyPinRequest("567890", Code: sms.Sent[^1].Variables["code-1"]));

        Assert.Equal(HttpStatusCode.NoContent, changed.StatusCode);
        var stored = await ReadPersonAsync(factory, person.PlatformPersonId);
        Assert.NotEqual(person.PinHash, stored.PinHash);
        Assert.Equal(0, stored.PinFailedCount);
        Assert.Null(stored.PinLockedUntilUtc);
    }

    [Fact]
    public async Task ForgotPin_WrongCode_ChangesNothing()
    {
        var sms = new RecordingSmsTransport();
        await using var factory = WithSms(sms);
        using var client = factory.CreateClient();
        await SignedInWithPinAsync(factory, client, "+992900000510");
        var person = await FindPersonAsync(factory, "+992900000510");
        await client.PostAsync("/api/me/pin/reset-code", content: null);
        var wrong = sms.Sent[^1].Variables["code-1"] == "000000" ? "111111" : "000000";

        var changed = await client.PutAsJsonAsync("/api/me/pin", new SetMyPinRequest("567890", Code: wrong));

        Assert.Equal(HttpStatusCode.BadRequest, changed.StatusCode);
        Assert.Contains(PhoneVerificationErrorCodeNames.InvalidCode, await changed.Content.ReadAsStringAsync());
        Assert.Equal(person.PinHash, (await ReadPersonAsync(factory, person.PlatformPersonId)).PinHash);
    }

    // Пять неверных попыток у ПК запирают самопосадку на 15 минут. Человек, который для этого и
    // пришёл в приложение, обязан выйти из блокировки сам — иначе она бьёт по жертве, а не по
    // подбирающему.
    [Fact]
    public async Task SetPin_ClearsTheLockout()
    {
        await using var factory = new PlatformApiFactory();
        var person = await PlatformPersonTestData.AddPersonAsync(factory, "+992900000504");
        var club = await PlatformPersonTestData.AddClubAsync(factory, person.PlatformPersonId);
        await LockOutAsync(factory, person.PlatformPersonId);

        using var client = factory.CreateClient();
        await AuthorizeAsync(factory, client, person.PlatformPersonId, club.PlayerAccountId);

        await client.PutAsJsonAsync("/api/me/pin", new SetMyPinRequest("135790"));

        var stored = await ReadPersonAsync(factory, person.PlatformPersonId);
        Assert.Equal(0, stored.PinFailedCount);
        Assert.Null(stored.PinLockedUntilUtc);
    }

    // PIN принадлежит личности, а не клубному счёту. Человек, зарегистрировавшийся дома, задаёт его
    // до первого визита — и маршрут не имеет права требовать от него выбрать клуб.
    [Fact]
    public async Task SetPin_WorksForAPersonWithoutASingleClub()
    {
        await using var factory = new PlatformApiFactory();
        var person = await PlatformPersonTestData.AddPersonAsync(factory, "+992900000505");

        using var client = factory.CreateClient();
        await AuthorizeAsync(factory, client, person.PlatformPersonId, playerAccountId: null);

        var response = await client.PutAsJsonAsync("/api/me/pin", new SetMyPinRequest("135790"));

        Assert.Equal(HttpStatusCode.NoContent, response.StatusCode);
        Assert.NotNull((await ReadPersonAsync(factory, person.PlatformPersonId)).PinHash);
    }

    [Theory]
    [InlineData("")]
    [InlineData("123")]
    [InlineData("12345")]
    [InlineData("1234567")]
    [InlineData("123456789")]
    [InlineData("12a456")]
    [InlineData("12 456")]
    [InlineData("пароль")]
    public async Task SetPin_RefusesAnythingButSixDigits(string pin)
    {
        await using var factory = new PlatformApiFactory();
        var person = await PlatformPersonTestData.AddPersonAsync(factory, "+992900000506");
        var club = await PlatformPersonTestData.AddClubAsync(factory, person.PlatformPersonId);

        using var client = factory.CreateClient();
        await AuthorizeAsync(factory, client, person.PlatformPersonId, club.PlayerAccountId);

        var response = await client.PutAsJsonAsync("/api/me/pin", new SetMyPinRequest(pin));

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Contains("invalid_pin", await response.Content.ReadAsStringAsync());
        Assert.Null((await ReadPersonAsync(factory, person.PlatformPersonId)).PinHash);
    }

    [Fact]
    public async Task SetPin_WithoutAToken_Is401()
    {
        await using var factory = new PlatformApiFactory();
        using var client = factory.CreateClient();

        var response = await client.PutAsJsonAsync("/api/me/pin", new SetMyPinRequest("135790"));

        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }

    private static PlatformApiFactory WithSms(RecordingSmsTransport sms) =>
        new(extraServices: services =>
        {
            services.RemoveAll<ISmsTransport>();
            services.AddSingleton<ISmsTransport>(sms);
        });

    /// <summary>
    /// Вошедший в приложение человек с уже заданным PIN «135790». Клиента создаёт сам тест: часы
    /// фабрики живут в AsyncLocal и из async-помощника обратно не возвращаются.
    /// </summary>
    private static async Task SignedInWithPinAsync(PlatformApiFactory factory, HttpClient client, string phone)
    {
        var person = await PlatformPersonTestData.AddPersonAsync(factory, phone);
        var club = await PlatformPersonTestData.AddClubAsync(factory, person.PlatformPersonId);
        await AuthorizeAsync(factory, client, person.PlatformPersonId, club.PlayerAccountId);
        var set = await client.PutAsJsonAsync("/api/me/pin", new SetMyPinRequest("135790"));
        Assert.Equal(HttpStatusCode.NoContent, set.StatusCode);
    }

    private static async Task<PlatformPersonEntity> FindPersonAsync(PlatformApiFactory factory, string phone)
    {
        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        return await db.PlatformPersons.AsNoTracking().SingleAsync(candidate => candidate.PhoneNumber == phone);
    }

    private static async Task AuthorizeAsync(
        PlatformApiFactory factory, HttpClient client, Guid platformPersonId, Guid? playerAccountId)
    {
        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        var tokens = scope.ServiceProvider.GetRequiredService<OpaquePlatformPersonTokenService>();
        var person = await db.PlatformPersons.SingleAsync(
            candidate => candidate.PlatformPersonId == platformPersonId);
        var account = playerAccountId is { } id
            ? await db.PlayerAccounts.SingleAsync(candidate => candidate.PlayerAccountId == id)
            : null;
        var session = await tokens.IssueAsync(person, account, CancellationToken.None);
        client.DefaultRequestHeaders.Authorization =
            new AuthenticationHeaderValue("Bearer", session.AccessToken);
    }

    private static async Task<PlatformPersonEntity> ReadPersonAsync(
        PlatformApiFactory factory, Guid platformPersonId)
    {
        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        return await db.PlatformPersons.AsNoTracking().SingleAsync(
            candidate => candidate.PlatformPersonId == platformPersonId);
    }

    private static async Task LockOutAsync(PlatformApiFactory factory, Guid platformPersonId)
    {
        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        var person = await db.PlatformPersons.SingleAsync(
            candidate => candidate.PlatformPersonId == platformPersonId);
        person.PinFailedCount = 5;
        person.PinLockedUntilUtc = DateTimeOffset.UtcNow.AddMinutes(15);
        await db.SaveChangesAsync();
    }
}
