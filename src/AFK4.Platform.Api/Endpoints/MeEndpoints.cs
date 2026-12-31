using AFK4.Platform.Api.Billing;
using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Identity;
using AFK4.Platform.Api.Identity.PhoneOtp;
using AFK4.Platform.Api.Players;
using AFK4.Shared.Contracts.Billing;
using AFK4.Shared.Contracts.Common;
using AFK4.Shared.Contracts.Identity;
using AFK4.Shared.Contracts.Localization;
using AFK4.Shared.Contracts.Notifications;
using AFK4.Shared.Contracts.Players;
using AFK4.Shared.Contracts.Sessions;
using Microsoft.EntityFrameworkCore;

namespace AFK4.Platform.Api.Endpoints;

/// <summary>
/// «Кто я и где у меня счета» — единственный маршрут игрока, которому клуб не нужен: он его как
/// раз и перечисляет. Общей суммы денег здесь нет: у каждого клуба своя касса, и число, которое
/// нельзя потратить ни в одном из них, врало бы человеку.
/// </summary>
internal static class MeEndpoints
{
    /// Сколько уведомлений держать в списке. Дальше человек не листает, а очередь растёт быстро.
    private const int NotificationFeedLimit = 50;

    public static void MapMeEndpoints(this WebApplication app)
    {
        app.MapGet("/api/me", async (
            PlatformPersonContextAccessor personContextAccessor,
            PlatformDbContext dbContext,
            CancellationToken cancellationToken) =>
        {
            var context = personContextAccessor.Current;
            if (context is null)
            {
                return Results.Unauthorized();
            }

            var person = await dbContext.PlatformPersons
                .AsNoTracking()
                .SingleOrDefaultAsync(
                    candidate => candidate.PlatformPersonId == context.PlatformPersonId,
                    cancellationToken);
            if (person is null)
            {
                return Results.Unauthorized();
            }

            var accounts = await dbContext.PlayerAccounts
                .AsNoTracking()
                .Where(account => account.PlatformPersonId == person.PlatformPersonId && account.IsActive)
                .OrderBy(account => account.CreatedAtUtc)
                .ToListAsync(cancellationToken);

            var organizationIds = accounts.Select(account => account.OrganizationId).Distinct().ToList();
            var organizationNames = await dbContext.Organizations
                .AsNoTracking()
                .Where(organization => organizationIds.Contains(organization.OrganizationId))
                .ToDictionaryAsync(
                    organization => organization.OrganizationId,
                    organization => organization.Name,
                    cancellationToken);

            var visitCounts = await CountVisitsAsync(dbContext, accounts, cancellationToken);

            var clubs = new List<MyClubDto>(accounts.Count);
            foreach (var account in accounts)
            {
                var balances = await LedgerBalanceProjector.GetClubBalancesAsync(
                    dbContext, account.PlayerAccountId, cancellationToken);
                clubs.Add(new MyClubDto(
                    account.OrganizationId,
                    organizationNames.GetValueOrDefault(account.OrganizationId, string.Empty),
                    account.PlayerAccountId,
                    account.HomeBranchId,
                    await ResolveCurrencyAsync(dbContext, account.PlayerAccountId, cancellationToken),
                    balances.WalletMinorUnits,
                    balances.HeldMinorUnits,
                    balances.DebtMinorUnits,
                    visitCounts.GetValueOrDefault(account.PlayerAccountId, 0)));
            }

            return Results.Ok(new MeDto(PersonDto(person), clubs));
        }).RequireRateLimiting("player-me");

        // Имя и язык — ровно те два поля, которые спрашиваются при регистрации, и единственные,
        // которые человек про себя называет сам. PIN сюда не входит: он задаётся отдельно и в ту
        // секунду, когда впервые нужен.
        // Центр уведомлений. Пуш до сих пор был единственным способом узнать о событии, и
        // пропущенный пуш — выключенные уведомления, переустановленное приложение, мёртвый
        // токен — было невозможно прочитать нигде.
        //
        // Отдельного хранилища у списка нет: текст уже отрисован и лежит в той же очереди, из
        // которой уходил пуш. Показываются и недоставленные — именно они и есть та дыра.
        app.MapGet("/api/me/notifications", async (
            PlatformPersonContextAccessor personContextAccessor,
            PlatformDbContext dbContext,
            CancellationToken cancellationToken) =>
        {
            var context = personContextAccessor.Current;
            if (context is null)
            {
                return Results.Unauthorized();
            }

            var person = await dbContext.PlatformPersons
                .AsNoTracking()
                .SingleOrDefaultAsync(
                    candidate => candidate.PlatformPersonId == context.PlatformPersonId,
                    cancellationToken);
            if (person is null)
            {
                return Results.Unauthorized();
            }

            var accountIds = await dbContext.PlayerAccounts
                .AsNoTracking()
                .Where(account => account.PlatformPersonId == person.PlatformPersonId)
                .Select(account => account.PlayerAccountId)
                .ToListAsync(cancellationToken);

            // Список — это копия пушей, и только их. В той же очереди на тот же аккаунт лежат SMS
            // с одноразовыми кодами (подтверждение номера): показать такой код в приложении значит
            // подтвердить номер, не держа в руках телефон с этим номером.
            var pushChannel = NotificationChannel.Push.ToString();
            var rows = await dbContext.NotificationOutbox
                .AsNoTracking()
                .Where(row => row.PlayerAccountId != null
                    && accountIds.Contains(row.PlayerAccountId.Value)
                    && row.Channel == pushChannel
                    // Подавленное — это то, от чего человек сам отказался: показывать его в
                    // списке значит вернуть ему то, что он выключил.
                    && row.Status != NotificationOutboxStatus.Suppressed
                    && row.BodyText != string.Empty)
                .OrderByDescending(row => row.CreatedUtc)
                .Take(NotificationFeedLimit)
                .ToListAsync(cancellationToken);

            var readAt = person.NotificationsReadAtUtc;
            var items = rows
                .Select(row => new PlayerNotificationDto(
                    row.NotificationOutboxId,
                    row.TemplateKey,
                    row.Subject,
                    row.BodyText,
                    row.BranchId,
                    row.CreatedUtc,
                    IsUnread: readAt is null || row.CreatedUtc > readAt.Value))
                .ToList();

            return Results.Ok(new PlayerNotificationsDto(items, items.Count(item => item.IsUnread)));
        }).RequireRateLimiting("player-me");

        // Открыл список — значит прочитал всё, что в нём было. Отметка одна на всё: список
        // уведомлений читают целиком, и строка «прочитано» на каждое сообщение здесь ничего бы не
        // добавила, кроме таблицы.
        app.MapPost("/api/me/notifications/read", async (
            PlatformPersonContextAccessor personContextAccessor,
            PlatformDbContext dbContext,
            TimeProvider timeProvider,
            CancellationToken cancellationToken) =>
        {
            var context = personContextAccessor.Current;
            if (context is null)
            {
                return Results.Unauthorized();
            }

            var person = await dbContext.PlatformPersons.SingleOrDefaultAsync(
                candidate => candidate.PlatformPersonId == context.PlatformPersonId,
                cancellationToken);
            if (person is null)
            {
                return Results.Unauthorized();
            }

            person.NotificationsReadAtUtc = timeProvider.GetUtcNow();
            person.UpdatedAtUtc = person.NotificationsReadAtUtc.Value;
            await dbContext.SaveChangesAsync(cancellationToken);
            return Results.NoContent();
        }).RequireRateLimiting("player-me").WorksWhenClubSuspended();

        // Удаление собственной учётной записи. Требование App Store к любому приложению с
        // регистрацией — и до сих пор его не было ни на одном слое.
        //
        // Отказ при долге и при остатке — не перестраховка. Деньги на кошельке принадлежат
        // человеку, а долг он должен клубу: обнулить нажатием в телефоне и то и другое значит
        // решить чужой денежный вопрос молча и необратимо. Поэтому сначала касса, потом удаление.
        //
        // Записи журнала остаются: это бухгалтерия клуба, а не личные данные. Обезличивается
        // личность — имя, телефон, PIN, — и номер освобождается: иначе «удалить аккаунт» навсегда
        // забирало бы у человека его же телефон.
        app.MapDelete("/api/me", async (
            PlatformPersonContextAccessor personContextAccessor,
            PlatformDbContext dbContext,
            TimeProvider timeProvider,
            CancellationToken cancellationToken) =>
        {
            var context = personContextAccessor.Current;
            if (context is null)
            {
                return Results.Unauthorized();
            }

            var person = await dbContext.PlatformPersons.SingleOrDefaultAsync(
                candidate => candidate.PlatformPersonId == context.PlatformPersonId,
                cancellationToken);
            if (person is null)
            {
                return Results.Unauthorized();
            }

            var accountIds = await dbContext.PlayerAccounts
                .Where(account => account.PlatformPersonId == person.PlatformPersonId)
                .Select(account => account.PlayerAccountId)
                .ToListAsync(cancellationToken);

            if (await dbContext.Sessions.AnyAsync(
                session => session.PlayerAccountId != null
                    && accountIds.Contains(session.PlayerAccountId.Value)
                    && SessionStateNames.Open.Contains(session.State),
                cancellationToken))
            {
                return Results.Conflict(new { Error = PlayerAccountDeletionBlockerNames.ActiveSession });
            }

            foreach (var accountId in accountIds)
            {
                var balances = await LedgerBalanceProjector.GetClubBalancesAsync(
                    dbContext, accountId, cancellationToken);
                if (balances.DebtMinorUnits > 0)
                {
                    return Results.Conflict(new { Error = PlayerAccountDeletionBlockerNames.OutstandingDebt });
                }

                // Придержанное под брони — тоже деньги человека, просто обещанные клубу. Остаток
                // ноль при замороженной тысяче не значит «денег нет».
                if (balances.WalletMinorUnits + balances.HeldMinorUnits > 0)
                {
                    return Results.Conflict(new { Error = PlayerAccountDeletionBlockerNames.RemainingBalance });
                }
            }

            var now = timeProvider.GetUtcNow();

            // Номер заменяется идентификатором самой личности: он уникален по построению, поэтому
            // уникальный индекс на телефон не подведёт, и на канонический номер («+» и цифры) не
            // похож ни одним символом — значит поиском по телефону эта запись больше не находится.
            person.PhoneNumber = person.PlatformPersonId.ToString("N");
            person.DisplayName = "Удалённая учётная запись";
            person.PreferredLocale = null;
            person.PhoneVerifiedAtUtc = null;
            person.PinHash = null;
            person.PinSetAtUtc = null;
            person.IsActive = false;
            person.UpdatedAtUtc = now;

            var accounts = await dbContext.PlayerAccounts
                .Where(account => account.PlatformPersonId == person.PlatformPersonId)
                .ToListAsync(cancellationToken);
            foreach (var account in accounts)
            {
                account.DisplayName = person.DisplayName;
                account.PhoneNumber = null;
                account.IsActive = false;
            }

            // Вход обрывается сразу: токены, выданные до удаления, иначе прожили бы свой срок.
            dbContext.PlatformPersonAccessTokens.RemoveRange(
                dbContext.PlatformPersonAccessTokens.Where(token => token.PlatformPersonId == person.PlatformPersonId));
            dbContext.PlatformPersonRefreshTokens.RemoveRange(
                dbContext.PlatformPersonRefreshTokens.Where(token => token.PlatformPersonId == person.PlatformPersonId));

            // Сохранённые входы в лаунчеры — ключи от чужих аккаунтов (Steam): держать их за удалённой
            // личностью незачем. «Мои настройки» уходят вместе с ними.
            dbContext.PlayerLauncherSignIns.RemoveRange(
                dbContext.PlayerLauncherSignIns.Where(signIn => signIn.PlatformPersonId == person.PlatformPersonId));
            dbContext.PlayerShellPreferences.RemoveRange(
                dbContext.PlayerShellPreferences.Where(preferences => preferences.PlatformPersonId == person.PlatformPersonId));

            await dbContext.SaveChangesAsync(cancellationToken);
            return Results.NoContent();
        }).RequireRateLimiting("player-me").WorksWhenClubSuspended();

        app.MapPatch("/api/me", async (
            UpdateMyProfileRequest request,
            PlatformPersonContextAccessor personContextAccessor,
            PlatformDbContext dbContext,
            TimeProvider timeProvider,
            CancellationToken cancellationToken) =>
        {
            var context = personContextAccessor.Current;
            if (context is null)
            {
                return Results.Unauthorized();
            }

            // Имени нет в запросе — оно не меняется: язык выбирают и те, кто в сети ещё не назвался.
            var displayName = request.DisplayName?.Trim();
            if (displayName is not null && displayName.Length is 0 or > MaxDisplayNameLength)
            {
                return Results.BadRequest(new { error = PlayerProfileErrorCodeNames.InvalidDisplayName });
            }

            // Язык, которого у нас нет, тихо превратился бы в русский — а человек думал бы, что
            // выбрал. Пустое значение — это «язык не выбран», и оно допустимо.
            var preferredLocale = string.IsNullOrWhiteSpace(request.PreferredLocale)
                ? null
                : request.PreferredLocale.Trim();
            if (preferredLocale is not null && !SupportedLocales.IsSupported(preferredLocale))
            {
                return Results.BadRequest(new { error = PlayerProfileErrorCodeNames.UnsupportedLocale });
            }

            var person = await dbContext.PlatformPersons.SingleOrDefaultAsync(
                candidate => candidate.PlatformPersonId == context.PlatformPersonId,
                cancellationToken);
            if (person is null)
            {
                return Results.Unauthorized();
            }

            person.DisplayName = displayName ?? person.DisplayName;
            person.PreferredLocale = preferredLocale;
            person.UpdatedAtUtc = timeProvider.GetUtcNow();

            // Карточка, заведённая до того, как человек назвался, осталась безымянной: стойка видела бы
            // «Игрок». Имя, которое клуб записал сам, не трогаем.
            var namelessCards = await dbContext.PlayerAccounts
                .Where(account => displayName != null
                    && account.PlatformPersonId == context.PlatformPersonId && account.DisplayName == "")
                .ToListAsync(cancellationToken);
            foreach (var card in namelessCards)
            {
                card.DisplayName = displayName!;
            }

            await dbContext.SaveChangesAsync(cancellationToken);

            return Results.Ok(PersonDto(person));
        }).RequireRateLimiting("player-me").WorksWhenClubSuspended();

        // День рождения — по желанию: для подарка клуба и игр с возрастом. Отдельным маршрутом, а не
        // в PATCH /api/me: там имя и язык заменяются целиком, и старое приложение стирало бы дату.
        app.MapPut("/api/me/birth-date", async (
            SetBirthDateRequest request,
            PlatformPersonContextAccessor personContextAccessor,
            PlatformDbContext dbContext,
            TimeProvider timeProvider,
            CancellationToken cancellationToken) =>
        {
            var context = personContextAccessor.Current;
            if (context is null)
            {
                return Results.Unauthorized();
            }

            var now = timeProvider.GetUtcNow();
            // Самый ранний часовой пояс опережает UTC на сутки — «сегодня» берём с его запасом.
            if (request.BirthDate is { } birthDate
                && PlayerBirthdays.Validate(birthDate, DateOnly.FromDateTime(now.UtcDateTime.AddDays(1))) is { } error)
            {
                return Results.BadRequest(new { error });
            }

            var person = await dbContext.PlatformPersons.SingleOrDefaultAsync(
                candidate => candidate.PlatformPersonId == context.PlatformPersonId,
                cancellationToken);
            if (person is null)
            {
                return Results.Unauthorized();
            }

            // Та же дата ещё раз — не смена: срок «введена заранее» для подарка не сбрасывается.
            if (person.BirthDate != request.BirthDate)
            {
                person.BirthDate = request.BirthDate;
                person.BirthDateSetAtUtc = request.BirthDate is null ? null : now;
                person.UpdatedAtUtc = now;
                await dbContext.SaveChangesAsync(cancellationToken);
            }

            return Results.Ok(PersonDto(person));
        }).RequireRateLimiting("player-me").WorksWhenClubSuspended();

        // PIN задаётся и меняется только здесь. Первый — без доказательств, заданный — нынешним PIN или
        // кодом из SMS на номер аккаунта (SetMyPinRequest объясняет почему).
        app.MapPut("/api/me/pin", async (
            SetMyPinRequest request,
            PlatformPersonContextAccessor personContextAccessor,
            EfPlatformPinService pinService,
            CancellationToken cancellationToken) =>
        {
            var context = personContextAccessor.Current;
            if (context is null)
            {
                return Results.Unauthorized();
            }

            var result = await pinService.SetAsync(context.PlatformPersonId, request, cancellationToken);

            return result.Status switch
            {
                SetPinStatus.Updated => Results.NoContent(),
                SetPinStatus.InvalidPin => Results.BadRequest(new { error = PlayerProfileErrorCodeNames.InvalidPin }),
                SetPinStatus.CurrentPinRequired => Results.BadRequest(new { error = PlayerProfileErrorCodeNames.CurrentPinRequired }),
                SetPinStatus.CurrentPinRefused => Results.BadRequest(new { error = PlayerProfileErrorCodeNames.CurrentPinRefused }),
                SetPinStatus.CodeRefused => CodeProblem(result.Code!),
                _ => Results.Unauthorized(),
            };
        }).RequireRateLimiting("player-me").WorksWhenClubSuspended();

        // Забывший PIN получает код на номер аккаунта и с ним задаёт новый в PUT /api/me/pin.
        app.MapPost("/api/me/pin/reset-code", async (
            PlatformPersonContextAccessor personContextAccessor,
            EfPlatformPinService pinService,
            PhoneKeyedOtpStore otpStore,
            CancellationToken cancellationToken) =>
        {
            if (personContextAccessor.Current is not { } context)
            {
                return Results.Unauthorized();
            }

            var sent = await pinService.SendResetCodeAsync(context.PlatformPersonId, cancellationToken);
            return sent?.Status switch
            {
                null => Results.Unauthorized(),
                PersonCodeSmsStatus.Sent => Results.Ok(new PlayerPhoneVerificationStartedResponse(
                    otpStore.ExpiresInSeconds, otpStore.ResendAfterSeconds)),
                PersonCodeSmsStatus.CooldownActive => Results.Json(
                    new { error = PhoneVerificationErrorCodeNames.CooldownActive, resendAfterSeconds = sent.RetryAfterSeconds },
                    statusCode: StatusCodes.Status429TooManyRequests),
                PersonCodeSmsStatus.RateLimited => Problem(StatusCodes.Status429TooManyRequests, PhoneVerificationErrorCodeNames.RateLimited),
                _ => Problem(StatusCodes.Status502BadGateway, PhoneVerificationErrorCodeNames.SmsUnavailable),
            };
        }).RequireRateLimiting("player-me").WorksWhenClubSuspended();

        // Смена номера аккаунта самим человеком: код на новый номер, затем код и PIN. Клуб не нужен:
        // номер принадлежит личности, а карточки клубов получают его вместе с ней.
        app.MapPost("/api/me/phone-change/start", async (
            StartPhoneChangeRequest request,
            PlatformPersonContextAccessor personContextAccessor,
            PersonPhoneChangeService phoneChange,
            CancellationToken cancellationToken) =>
        {
            if (personContextAccessor.Current is not { } context)
            {
                return Results.Unauthorized();
            }

            var result = await phoneChange.StartAsync(context.PlatformPersonId, request.Phone, cancellationToken);
            return result.Status == PhoneChangeStatus.CodeSent
                ? Results.Ok(new PlayerPhoneVerificationStartedResponse(result.ExpiresInSeconds, result.RetryAfterSeconds))
                : PhoneChangeProblem(result);
        }).RequireRateLimiting("player-me").WorksWhenClubSuspended();

        app.MapPost("/api/me/phone-change/confirm", async (
            ConfirmPhoneChangeRequest request,
            PlatformPersonContextAccessor personContextAccessor,
            PersonPhoneChangeService phoneChange,
            CancellationToken cancellationToken) =>
        {
            if (personContextAccessor.Current is not { } context)
            {
                return Results.Unauthorized();
            }

            var result = await phoneChange.ConfirmAsync(
                context.PlatformPersonId, request.Phone, request.Code, request.Pin, cancellationToken);
            return result is { Status: PhoneChangeStatus.Changed, Person: { } person }
                ? Results.Ok(PersonDto(person))
                : PhoneChangeProblem(result);
        }).RequireRateLimiting("player-me").WorksWhenClubSuspended();
    }

    /// <summary>Столько же, сколько отведено под имя в <c>platform_persons</c>.</summary>
    private const int MaxDisplayNameLength = NameLimits.NameMax;

    /// <summary>
    /// Отказ смены номера кодом: каждый ведёт к своему шагу человека (ждать, задать PIN, встать из-за
    /// ПК), поэтому общее «не удалось» здесь не годится. Нужна и поддержке в Control.
    /// </summary>
    internal static IResult PhoneChangeProblem(PhoneChangeResult result) => result.Status switch
    {
        PhoneChangeStatus.PersonNotFound => Results.Unauthorized(),
        PhoneChangeStatus.InvalidPhone => Problem(StatusCodes.Status400BadRequest, PhoneVerificationErrorCodeNames.InvalidPhone),
        PhoneChangeStatus.SamePhone => Problem(StatusCodes.Status400BadRequest, PhoneChangeErrorCodeNames.SamePhone),
        PhoneChangeStatus.PinNotSet => Problem(StatusCodes.Status409Conflict, PhoneChangeErrorCodeNames.PinNotSet),
        PhoneChangeStatus.PinTooFresh => Results.Json(
            new { error = PhoneChangeErrorCodeNames.PinTooFresh, retryAfterSeconds = result.RetryAfterSeconds },
            statusCode: StatusCodes.Status409Conflict),
        PhoneChangeStatus.PinRefused => Problem(StatusCodes.Status400BadRequest, PhoneChangeErrorCodeNames.PinRefused),
        PhoneChangeStatus.ActiveSession => Problem(StatusCodes.Status409Conflict, PhoneChangeErrorCodeNames.ActiveSession),
        PhoneChangeStatus.CooldownActive => Results.Json(
            new { error = PhoneVerificationErrorCodeNames.CooldownActive, resendAfterSeconds = result.RetryAfterSeconds },
            statusCode: StatusCodes.Status429TooManyRequests),
        PhoneChangeStatus.RateLimited => Problem(StatusCodes.Status429TooManyRequests, PhoneVerificationErrorCodeNames.RateLimited),
        PhoneChangeStatus.SmsFailed => Problem(StatusCodes.Status502BadGateway, PhoneVerificationErrorCodeNames.SmsUnavailable),
        PhoneChangeStatus.InvalidCode => Results.Json(
            new { error = PhoneVerificationErrorCodeNames.InvalidCode, remainingAttempts = result.RemainingAttempts },
            statusCode: StatusCodes.Status400BadRequest),
        PhoneChangeStatus.CodeExpired => Problem(StatusCodes.Status410Gone, PhoneVerificationErrorCodeNames.CodeExpired),
        PhoneChangeStatus.NoActiveCode => Problem(StatusCodes.Status410Gone, PhoneVerificationErrorCodeNames.NoActiveCode),
        PhoneChangeStatus.TooManyAttempts => Problem(StatusCodes.Status429TooManyRequests, PhoneVerificationErrorCodeNames.TooManyAttempts),
        PhoneChangeStatus.PhoneTaken => Problem(StatusCodes.Status409Conflict, PhoneVerificationErrorCodeNames.PhoneAlreadyInUse),
        PhoneChangeStatus.Conflict => Problem(StatusCodes.Status409Conflict, PhoneChangeErrorCodeNames.Conflict),
        _ => Results.StatusCode(StatusCodes.Status500InternalServerError),
    };

    /// <summary>Отказ кода из SMS теми же кодами и статусами, что при входе и смене номера.</summary>
    private static IResult CodeProblem(PhoneOtpCheckResult check) => check.Status switch
    {
        PhoneOtpCheckStatus.InvalidCode => Results.Json(
            new { error = PhoneVerificationErrorCodeNames.InvalidCode, remainingAttempts = check.RemainingAttempts },
            statusCode: StatusCodes.Status400BadRequest),
        PhoneOtpCheckStatus.Expired => Problem(StatusCodes.Status410Gone, PhoneVerificationErrorCodeNames.CodeExpired),
        PhoneOtpCheckStatus.TooManyAttempts => Problem(StatusCodes.Status429TooManyRequests, PhoneVerificationErrorCodeNames.TooManyAttempts),
        _ => Problem(StatusCodes.Status410Gone, PhoneVerificationErrorCodeNames.NoActiveCode),
    };

    private static IResult Problem(int statusCode, string error) => Results.Json(new { error }, statusCode: statusCode);

    /// <summary>Стаж считается так же, как на экране достижений: по закрытым визитам.</summary>
    private static MePersonDto PersonDto(PlatformPersonEntity person) => new(
        person.PlatformPersonId,
        person.PhoneNumber,
        person.DisplayName,
        person.PreferredLocale,
        person.PhoneVerifiedAtUtc is not null,
        person.PinHash is not null,
        person.NetworkBanAtUtc is not null,
        // Причина едет самому человеку: запрет, о котором он не может узнать, за что, читается как
        // поломка приложения — и он идёт спорить к стойке, которая его не ставила.
        person.NetworkBanReason,
        person.BirthDate);

    private static async Task<Dictionary<Guid, int>> CountVisitsAsync(
        PlatformDbContext dbContext,
        IReadOnlyCollection<PlayerAccountEntity> accounts,
        CancellationToken cancellationToken)
    {
        if (accounts.Count == 0)
        {
            return [];
        }

        var accountIds = accounts.Select(account => account.PlayerAccountId).ToList();
        return await dbContext.Sessions
            .AsNoTracking()
            .Where(session => session.PlayerAccountId != null
                && accountIds.Contains(session.PlayerAccountId!.Value)
                && session.State == SessionStateNames.Ended
                && session.StartedAtUtc != null
                && session.EndedAtUtc != null)
            .GroupBy(session => session.PlayerAccountId!.Value)
            .Select(group => new { PlayerAccountId = group.Key, Visits = group.Count() })
            .ToDictionaryAsync(row => row.PlayerAccountId, row => row.Visits, cancellationToken);
    }

    private static async Task<string> ResolveCurrencyAsync(
        PlatformDbContext dbContext,
        Guid playerAccountId,
        CancellationToken cancellationToken)
    {
        return await PlayerLedgerCurrency.OfAsync(dbContext, playerAccountId, cancellationToken)
            ?? CurrencyCodes.Default;
    }
}
