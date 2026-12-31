using System.Net.Sockets;
using System.Text.Json;
using AFK4.Platform.Api.Billing;
using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Devices;
using AFK4.Platform.Api.Identity;
using AFK4.Platform.Api.Payments;
using AFK4.Platform.Api.Platform.Analytics;
using AFK4.Platform.Api.Platform.Entitlements;
using AFK4.Platform.Api.Platform.Idempotency;
using AFK4.Platform.Api.Reservations;
using AFK4.Platform.Api.Players;
using AFK4.Platform.Api.Sessions;
using AFK4.Shared.Contracts.Billing;
using AFK4.Shared.Contracts.Common;
using AFK4.Shared.Contracts.Devices;
using AFK4.Shared.Contracts.Identity;
using AFK4.Shared.Contracts.Players;
using AFK4.Shared.Contracts.Install;
using AFK4.Shared.Contracts.Localization;
using AFK4.Shared.Contracts.Platform.Features;
using AFK4.Shared.Contracts.Reservations;
using AFK4.Shared.Contracts.Sessions;
using Microsoft.AspNetCore.SignalR;
using Microsoft.EntityFrameworkCore;
using static AFK4.Platform.Api.Endpoints.EndpointHelpers;

namespace AFK4.Platform.Api.Endpoints;

internal static class PlayerSelfServiceEndpoints
{
    /// Сколько броней раздел показывает вперёд и назад. Вперёд запас с избытком: столько
    /// активных броней игроку всё равно не даст завести правило клуба. Назад — недавнее;
    /// полная история визитов живёт в своём разделе и листается курсором.
    private const int UpcomingReservationsLimit = 50;
    private const int PastReservationsLimit = 20;

    public static void MapPlayerSelfServiceEndpoints(this WebApplication app)
    {
        app.MapGet("/api/me/profile", async (
            PlayerContextAccessor playerContextAccessor,
            PlatformDbContext dbContext,
            CancellationToken cancellationToken) =>
        {
            var player = playerContextAccessor.Current;
            if (player is null)
            {
                return Results.Unauthorized();
            }

            var account = await dbContext.PlayerAccounts.SingleOrDefaultAsync(
                p => p.PlayerAccountId == player.PlayerAccountId, cancellationToken);
            if (account is null)
            {
                return Results.Unauthorized();
            }

            return Results.Ok(await ToProfileDtoAsync(dbContext, account, player.PhoneVerified, cancellationToken));
        }).RequireRateLimiting("player-me");

        app.MapPatch("/api/me/profile", async (
            UpdatePlayerProfileRequest request,
            PlayerContextAccessor playerContextAccessor,
            PlatformDbContext dbContext,
            TimeProvider timeProvider,
            CancellationToken cancellationToken) =>
        {
            var player = playerContextAccessor.Current;
            if (player is null)
            {
                return Results.Unauthorized();
            }

            var account = await dbContext.PlayerAccounts.SingleOrDefaultAsync(
                candidate => candidate.PlayerAccountId == player.PlayerAccountId, cancellationToken);
            if (account is null)
            {
                return Results.Unauthorized();
            }

            if (request.PreferredLocale is not null)
            {
                var locale = request.PreferredLocale.Trim();
                if (!SupportedLocales.IsSupported(locale))
                {
                    return Results.BadRequest(new { error = PlayerProfileErrorCodeNames.UnsupportedLocale });
                }

                // Язык принадлежит человеку, а не клубу: сменил в одном клубе, и он тот же во всех.
                // Карточка без личности держит язык у себя, как раньше.
                var person = account.PlatformPersonId is { } platformPersonId
                    ? await dbContext.PlatformPersons.SingleOrDefaultAsync(
                        candidate => candidate.PlatformPersonId == platformPersonId, cancellationToken)
                    : null;
                if (person is null)
                {
                    account.PreferredLocale = locale;
                }
                else
                {
                    person.PreferredLocale = locale;
                    person.UpdatedAtUtc = timeProvider.GetUtcNow();
                }
            }

            if (request.MarketingOptIn is not null)
            {
                account.MarketingOptIn = request.MarketingOptIn.Value;
            }

            await dbContext.SaveChangesAsync(cancellationToken);

            return Results.Ok(await ToProfileDtoAsync(dbContext, account, player.PhoneVerified, cancellationToken));
        }).RequireRateLimiting("player-me").WorksWhenClubSuspended();

        app.MapGet("/api/me/dashboard", async (
            PlayerContextAccessor playerContextAccessor,
            PlatformDbContext dbContext,
            TimeProvider timeProvider,
            CancellationToken cancellationToken) =>
        {
            var player = playerContextAccessor.Current;
            if (player is null)
            {
                return Results.Unauthorized();
            }

            var dashboard = await PlayerDashboardProjector.GetDashboardAsync(
                dbContext, player.PlayerAccountId, timeProvider.GetUtcNow(), cancellationToken);
            return Results.Ok(dashboard);
        }).RequireRateLimiting("player-me");

        // Выписка по кошельку. Три ленты истории рядом построены не на деньгах: визиты берутся
        // из сессий, покупки — из чеков магазина, и пополнение, кешбэк, реферальный бонус, ручная
        // правка оператора и погашение долга не видны там нигде. Человек видит, за что списали, и
        // не видит, откуда пришло, — кошелёк у него не сходится, и объяснить нечем.
        app.MapGet("/api/me/wallet/ledger", async (
            // `cursor`, а не `before`: так называются страницы у трёх соседних лент игрока.
            // У стойки свой край и своё имя — переучивать надо кого-то одного, и это не игрок.
            string? cursor,
            int? limit,
            PlayerContextAccessor playerContextAccessor,
            PlatformDbContext dbContext,
            CancellationToken cancellationToken) =>
        {
            var player = playerContextAccessor.Current;
            if (player is null)
            {
                return Results.Unauthorized();
            }

            var page = await PlayerLedgerProjector.GetPlayerLedgerPageAsync(
                dbContext, player.PlayerAccountId, cursor, limit, cancellationToken);
            return Results.Ok(page);
        }).RequireRateLimiting("player-me");

        app.MapGet("/api/me/visits", async (
            string? cursor,
            PlayerContextAccessor playerContextAccessor,
            PlatformDbContext dbContext,
            CancellationToken cancellationToken) =>
        {
            var player = playerContextAccessor.Current;
            if (player is null)
            {
                return Results.Unauthorized();
            }

            var page = await PlayerHistoryProjector.GetVisitsAsync(
                dbContext, player.PlayerAccountId, cursor, cancellationToken);
            return Results.Ok(page);
        }).RequireRateLimiting("player-me");

        app.MapGet("/api/me/visits/{sessionId:guid}/receipt", async (
            Guid sessionId,
            PlayerContextAccessor playerContextAccessor,
            PlatformDbContext dbContext,
            CancellationToken cancellationToken) =>
        {
            var player = playerContextAccessor.Current;
            if (player is null)
            {
                return Results.Unauthorized();
            }

            var receipt = await PlayerHistoryProjector.GetVisitReceiptAsync(
                dbContext, player.PlayerAccountId, sessionId, cancellationToken);
            return receipt is null ? Results.NotFound() : Results.Ok(receipt);
        }).RequireRateLimiting("player-me");

        app.MapGet("/api/me/purchases", async (
            string? cursor,
            PlayerContextAccessor playerContextAccessor,
            PlatformDbContext dbContext,
            CancellationToken cancellationToken) =>
        {
            var player = playerContextAccessor.Current;
            if (player is null)
            {
                return Results.Unauthorized();
            }

            var page = await PlayerHistoryProjector.GetPurchasesAsync(
                dbContext, player.PlayerAccountId, cursor, cancellationToken);
            return Results.Ok(page);
        }).RequireRateLimiting("player-me");

        app.MapPost("/api/me/wallet/top-up-intent", async (
            PlayerTopUpIntentRequest request,
            PlayerContextAccessor playerContextAccessor,
            PlatformPersonContextAccessor personContextAccessor,
            EfPlayerClubMembershipService clubMembership,
            PlayerTopUpIntentService topUpIntentService,
            IOrganizationEntitlements entitlements,
            PlatformDbContext dbContext,
            CancellationToken cancellationToken) =>
        {
            // Клуб известен до счёта. Порядок здесь важен: отказ клуба и кривая сумма не должны
            // оставлять после себя карточку гостя, который в клуб так и не пришёл.
            var selectedOrganizationId = playerContextAccessor.Current?.OrganizationId
                ?? personContextAccessor.Current?.SelectedOrganizationId;
            if (selectedOrganizationId is null)
            {
                return Results.Unauthorized();
            }

            var featureDenial = await entitlements.RequireAsync(
                selectedOrganizationId.Value, PlatformFeatureNames.OnlineTopUp, cancellationToken);
            if (featureDenial is not null)
            {
                return featureDenial;
            }

            var validationError = PlayerTopUpIntentService.Validate(request);
            if (validationError is not null)
            {
                return Results.BadRequest(new { Error = validationError });
            }

            var clubDenial = await OpenClubAccountIfNeededAsync(
                playerContextAccessor, personContextAccessor, clubMembership,
                request.BranchId, cancellationToken);
            if (clubDenial is not null)
            {
                return clubDenial;
            }

            var player = playerContextAccessor.Current;
            if (player is null)
            {
                return Results.Unauthorized();
            }

            var account = await dbContext.PlayerAccounts.SingleOrDefaultAsync(
                candidate => candidate.PlayerAccountId == player.PlayerAccountId, cancellationToken);
            if (account is null)
            {
                return Results.Unauthorized();
            }

            var result = await topUpIntentService.CreateAsync(player, account, request, cancellationToken);
            return result.Status switch
            {
                PlayerTopUpIntentStatus.BadRequest => Results.BadRequest(new { result.Error }),
                PlayerTopUpIntentStatus.Conflict => Results.Json(
                    new { result.Error },
                    statusCode: StatusCodes.Status409Conflict),
                _ => Results.Ok(result.Intent)
            };
        }).RequireRateLimiting("player-me").OpensClubAccount();

        // Чем клуб принимает деньги. Спрашивается до того, как человек выбрал способ: кнопка,
        // которая откажет, хуже отсутствующей кнопки.
        app.MapGet("/api/me/wallet/top-up-methods", async (
            PlayerContextAccessor playerContextAccessor,
            IOrganizationEntitlements entitlements,
            AFK4.Platform.Api.Payments.Eskhata.IEskhataMerchantClientFactory eskhataClientFactory,
            PlatformDbContext dbContext,
            CancellationToken cancellationToken) =>
        {
            var player = playerContextAccessor.Current;
            if (player is null)
            {
                return Results.Unauthorized();
            }

            // Онлайн держится на двух вещах сразу, и обе спрашиваются здесь же: тариф платформы
            // и живой мерчант банка. Проверять только одну значит обещать половину.
            var planAllows = await entitlements.IsEnabledAsync(
                player.OrganizationId, PlatformFeatureNames.OnlineTopUp, cancellationToken);
            var online = planAllows
                && await eskhataClientFactory.CreateForOrganizationAsync(
                    player.OrganizationId, cancellationToken) is not null
                && await PlayerTopUpIntentService.ResolveEskhataMerchantIdAsync(
                    dbContext, player.OrganizationId, cancellationToken) is not null;

            // Стойка есть всегда: это наличные в кассе, им не нужен ни банк, ни тариф.
            return Results.Ok(new PlayerTopUpMethodsDto(Counter: true, Online: online));
        }).RequireRateLimiting("player-me");

        // Погасить долг собственными деньгами с кошелька. Раньше долг игрок только видел, а
        // надпись отправляла его на стойку клуба — при том, что деньги могли лежать на его же
        // кошельке, и закрыть долг до следующего визита было нечем.
        //
        // Смена здесь не нужна и не спрашивается, в отличие от того же действия на стойке:
        // наличные не двигаются, ящик не открывается. Записей две — долг минус и кошелёк минус, —
        // иначе сумма возникала бы из ниоткуда.
        app.MapPost("/api/me/wallet/debt-payment", async (
            PlayerDebtPaymentRequest request,
            PlayerContextAccessor playerContextAccessor,
            PlatformDbContext dbContext,
            EfBillingCommandService billingCommandService,
            CancellationToken cancellationToken) =>
        {
            var player = playerContextAccessor.Current;
            if (player is null)
            {
                return Results.Unauthorized();
            }

            if (string.IsNullOrWhiteSpace(request.IdempotencyKey))
            {
                return Results.BadRequest(new { Error = "IdempotencyKey is required." });
            }

            // Филиал берётся домашний: долг принадлежит счёту в клубе, а не тому залу, из которого
            // человек сейчас смотрит в телефон.
            var branchId = await dbContext.PlayerAccounts
                .AsNoTracking()
                .Where(account => account.PlayerAccountId == player.PlayerAccountId)
                .Select(account => (Guid?)account.HomeBranchId)
                .SingleOrDefaultAsync(cancellationToken);
            if (branchId is null)
            {
                return Results.NotFound(new { Error = "Player account was not found." });
            }

            var result = await billingCommandService.PayDebtFromWalletAsync(
                player.PlayerAccountId,
                player.OrganizationId,
                branchId.Value,
                SystemActorIds.PlayerSelfService,
                request.Amount,
                request.IdempotencyKey,
                cancellationToken);

            return result.Succeeded
                ? Results.Ok(result.Response)
                : ToHttpResult(result);
        }).RequireRateLimiting("player-me");

        app.MapGet("/api/me/wallet/top-up-intents", async (
            PlayerContextAccessor playerContextAccessor,
            PlatformDbContext dbContext,
            TimeProvider timeProvider,
            CancellationToken cancellationToken) =>
        {
            var player = playerContextAccessor.Current;
            if (player is null)
            {
                return Results.Unauthorized();
            }

            var now = timeProvider.GetUtcNow();

            var intents = await dbContext.PaymentIntents
                .AsNoTracking()
                .Where(intent => intent.PlayerAccountId == player.PlayerAccountId)
                .OrderByDescending(intent => intent.CreatedAtUtc)
                .ToListAsync(cancellationToken);

            var dtos = intents.Select(intent => PlayerTopUpIntentService.ToDto(
                intent,
                isExpired: PaymentIntentPolicy.IsExpired(intent, now)))
                .ToList();

            return Results.Ok(dtos);
        }).RequireRateLimiting("player-me");

        // Отменить свою же незавершённую заявку на пополнение. Раньше отказаться от неё игрок не
        // мог никак: заявка висела в карточке кошелька «вы пополняете» ровно сутки, пока её не
        // признавали просроченной по времени создания.
        //
        // Гонка с завершением на стойке существует и здесь такая же, как у стойки: обе стороны
        // читают состояние и пишут своё, побеждает последняя запись. Денег это не двигает — их
        // двигает журнал, а не эта строка, — но состояние может разойтись с фактом. Убрать гонку
        // можно только условным UPDATE, которого не поддерживает провайдер в тестах.
        app.MapDelete("/api/me/wallet/top-up-intents/{intentId:guid}", async (
            Guid intentId,
            PlayerContextAccessor playerContextAccessor,
            PlatformDbContext dbContext,
            TimeProvider timeProvider,
            CancellationToken cancellationToken) =>
        {
            var player = playerContextAccessor.Current;
            if (player is null)
            {
                return Results.Unauthorized();
            }

            var intent = await dbContext.PaymentIntents.SingleOrDefaultAsync(
                candidate => candidate.PaymentIntentId == intentId
                    && candidate.PlayerAccountId == player.PlayerAccountId,
                cancellationToken);
            if (intent is null)
            {
                return Results.NotFound(new { Error = "Top-up request was not found." });
            }

            if (intent.State != PaymentIntentStateNames.Pending && intent.State != PaymentIntentStateNames.Cancelled)
            {
                return Results.Conflict(new { Error = "Only a pending top-up request can be cancelled." });
            }

            // Уже отменённая отвечает собой: повторное нажатие и вторая вкладка — не ошибка.
            //
            // А вот завершение, успевшее между чтением выше и этой записью, — ошибка: игрок увидел
            // бы отменённую заявку при пополненном кошельке. Условие живёт внутри самой записи.
            if (intent.State == PaymentIntentStateNames.Pending
                && !await PaymentIntentClaim.TryMoveFromPendingAsync(
                    dbContext, intent, PaymentIntentClaim.Cancelled, null, cancellationToken))
            {
                return Results.Conflict(new { Error = "Only a pending top-up request can be cancelled." });
            }

            // Ответ несёт саму заявку, как отмена заказа и брони: экрану нужно новое состояние, а
            // не пустота, за которой пришлось бы идти вторым запросом.
            return Results.Ok(PlayerTopUpIntentService.ToDto(intent));
        }).RequireRateLimiting("player-me").WorksWhenClubSuspended();

        // Intentionally no online_topup feature gate on this route. The intent behind it was
        // already legally created while the feature was on (that creation path IS gated, at
        // POST .../top-up-intent) — the player may already have paid the bank by the time this
        // polls the gateway. Gating here would mean the club's card charge succeeds but the wallet
        // credit doesn't: the player paid into a switch flipped between their tap and their bank
        // confirmation. Disabling the feature stops new intents, not payments already in flight.
        // See FeatureGateTests.TopUp_StillCreditsInFlightPayment_WhenDisabledAfterIntentCreated —
        // that test fails on purpose if this route grows a gate later.
        app.MapPost("/api/me/wallet/top-up-intents/{intentId:guid}/eskhata-status", async (
            Guid intentId,
            PlayerContextAccessor playerContextAccessor,
            AFK4.Platform.Api.Payments.Eskhata.IEskhataMerchantClientFactory eskhataClientFactory,
            EfBillingCommandService billingCommandService,
            PlatformDbContext dbContext,
            TimeProvider timeProvider,
            ILoggerFactory loggerFactory,
            CancellationToken cancellationToken) =>
        {
            var player = playerContextAccessor.Current;
            if (player is null)
            {
                return Results.Unauthorized();
            }

            var intent = await dbContext.PaymentIntents.SingleOrDefaultAsync(
                x => x.PaymentIntentId == intentId && x.PlayerAccountId == player.PlayerAccountId,
                cancellationToken);
            if (intent is null || intent.Method != TopUpMethodNames.Eskhata)
            {
                return Results.NotFound();
            }

            if (intent.State == PaymentIntentStateNames.Fulfilled)
            {
                return Results.Ok(new BankPaymentStatusDto(BankPaymentStatusNames.Paid));
            }
            if (intent.State is PaymentIntentStateNames.Cancelled or PaymentIntentStateNames.Expired)
            {
                return Results.Ok(new BankPaymentStatusDto(BankPaymentStatusNames.Failed));
            }

            var eskhataClient = await eskhataClientFactory.CreateForOrganizationAsync(
                intent.OrganizationId, cancellationToken);
            if (eskhataClient is null)
            {
                return Results.Ok(new BankPaymentStatusDto(BankPaymentStatusNames.Pending));
            }

            var status = await AFK4.Platform.Api.Payments.Eskhata.EskhataSettlement.FetchStatusAsync(
                eskhataClient, intent, cancellationToken);

            if (status == "COMPLETED")
            {
                // Не вышло зачислить — «ожидает»: следующий опрос, вебхук или сверка повторят.
                return await AFK4.Platform.Api.Payments.Eskhata.EskhataSettlement.SettleConfirmedAsync(
                        billingCommandService, dbContext, intent, timeProvider.GetUtcNow(),
                        loggerFactory.CreateLogger(AFK4.Platform.Api.Payments.Eskhata.EskhataSettlement.LogCategory))
                    ? Results.Ok(new BankPaymentStatusDto(BankPaymentStatusNames.Paid))
                    : Results.Ok(new BankPaymentStatusDto(BankPaymentStatusNames.Pending));
            }

            if (status is "CANCELED" or "REFUNDED")
            {
                return Results.Ok(new BankPaymentStatusDto(BankPaymentStatusNames.Failed));
            }

            return Results.Ok(new BankPaymentStatusDto(BankPaymentStatusNames.Pending));
        }).RequireRateLimiting("player-me").WorksWhenClubSuspended();

        app.MapPost("/api/me/reservations", async (
            CreatePlayerReservationRequest request,
            PlayerContextAccessor playerContextAccessor,
            PlatformPersonContextAccessor personContextAccessor,
            EfPlayerClubMembershipService clubMembership,
            EfReservationService reservationService,
            IOrganizationEntitlements entitlements,
            PlatformDbContext dbContext,
            TimeProvider timeProvider,
            CancellationToken cancellationToken) =>
        {
            // Порядок: сначала всё, из-за чего бронь может не состояться, и только потом счёт.
            // Иначе каждая отклонённая попытка оставляла бы клубу карточку несуществующего гостя.
            var selectedOrganizationId = playerContextAccessor.Current?.OrganizationId
                ?? personContextAccessor.Current?.SelectedOrganizationId;
            if (selectedOrganizationId is null)
            {
                return Results.Unauthorized();
            }

            var featureDenial = await entitlements.RequireAsync(
                selectedOrganizationId.Value, PlatformFeatureNames.OnlineBooking, cancellationToken);
            if (featureDenial is not null)
            {
                return featureDenial;
            }

            // D8 gate: бронировать может только подтверждённый номер. Подтверждение принадлежит
            // человеку, а не клубной карточке, поэтому спрашиваем его до открытия счёта.
            var phoneVerified = playerContextAccessor.Current?.PhoneVerified
                ?? personContextAccessor.Current?.PhoneVerified ?? false;
            if (!phoneVerified)
            {
                return Results.StatusCode(StatusCodes.Status403Forbidden);
            }

            var now = timeProvider.GetUtcNow();
            if (request.StartsAtUtc >= request.EndsAtUtc)
            {
                return Results.BadRequest(new { Error = "End time must be after start time." });
            }

            if (request.StartsAtUtc <= now)
            {
                return Results.BadRequest(new { Error = "Start time must be in the future." });
            }

            var clubDenial = await OpenClubAccountIfNeededAsync(
                playerContextAccessor, personContextAccessor, clubMembership,
                request.BranchId, cancellationToken);
            if (clubDenial is not null)
            {
                return clubDenial;
            }

            var player = playerContextAccessor.Current;
            if (player is null)
            {
                return Results.Unauthorized();
            }

            var account = await dbContext.PlayerAccounts
                .AsNoTracking()
                .SingleOrDefaultAsync(a => a.PlayerAccountId == player.PlayerAccountId, cancellationToken);
            if (account is null)
            {
                return Results.Unauthorized();
            }

            var result = await reservationService.CreateOnlineAsync(
                player.PlayerAccountId,
                player.OrganizationId,
                account.HomeBranchId,
                request,
                cancellationToken);

            if (!result.Succeeded)
            {
                if (result.Conflict)
                {
                    return Results.Conflict(new { Error = result.Error });
                }

                if (result.NotFound)
                {
                    return Results.NotFound(new { Error = result.Error });
                }

                // Отказ по решению клуба — это состояние, а не кривой запрос: приложению нужен
                // код, по которому оно скажет «так решил клуб», а не «проверьте поля».
                return PlayerBookingRules.IsClubRuleRefusal(result.Error)
                    ? Results.Conflict(new { Error = result.Error })
                    : Results.BadRequest(new { Error = result.Error });
            }

            return Results.Ok(ToPlayerReservationDto(result.Response!));
        }).RequireRateLimiting("player-me").OpensClubAccount();

        // Бронь на компанию: несколько мест на одно время одним действием. Мест здесь количество,
        // а не список, — конкретную машину игроку в приложении не выбирают, её назначает клуб.
        app.MapPost("/api/me/reservations/group", async (
            CreatePlayerReservationGroupRequest request,
            PlayerContextAccessor playerContextAccessor,
            PlatformPersonContextAccessor personContextAccessor,
            EfPlayerClubMembershipService clubMembership,
            EfReservationService reservationService,
            IOrganizationEntitlements entitlements,
            PlatformDbContext dbContext,
            TimeProvider timeProvider,
            CancellationToken cancellationToken) =>
        {
            // Порядок: сначала всё, из-за чего бронь может не состояться, и только потом счёт.
            // Иначе каждая отклонённая попытка оставляла бы клубу карточку несуществующего гостя.
            var selectedOrganizationId = playerContextAccessor.Current?.OrganizationId
                ?? personContextAccessor.Current?.SelectedOrganizationId;
            if (selectedOrganizationId is null)
            {
                return Results.Unauthorized();
            }

            var featureDenial = await entitlements.RequireAsync(
                selectedOrganizationId.Value, PlatformFeatureNames.OnlineBooking, cancellationToken);
            if (featureDenial is not null)
            {
                return featureDenial;
            }

            var phoneVerified = playerContextAccessor.Current?.PhoneVerified
                ?? personContextAccessor.Current?.PhoneVerified ?? false;
            if (!phoneVerified)
            {
                return Results.StatusCode(StatusCodes.Status403Forbidden);
            }

            var now = timeProvider.GetUtcNow();
            if (request.StartsAtUtc >= request.EndsAtUtc)
            {
                return Results.BadRequest(new { Error = "End time must be after start time." });
            }

            if (request.StartsAtUtc <= now)
            {
                return Results.BadRequest(new { Error = "Start time must be in the future." });
            }

            var clubDenial = await OpenClubAccountIfNeededAsync(
                playerContextAccessor, personContextAccessor, clubMembership,
                request.BranchId, cancellationToken);
            if (clubDenial is not null)
            {
                return clubDenial;
            }

            var player = playerContextAccessor.Current;
            if (player is null)
            {
                return Results.Unauthorized();
            }

            var account = await dbContext.PlayerAccounts
                .AsNoTracking()
                .SingleOrDefaultAsync(a => a.PlayerAccountId == player.PlayerAccountId, cancellationToken);
            if (account is null)
            {
                return Results.Unauthorized();
            }

            var result = await reservationService.CreateOnlineGroupAsync(
                player.PlayerAccountId,
                player.OrganizationId,
                account.HomeBranchId,
                request,
                cancellationToken);

            if (!result.Succeeded)
            {
                if (result.Conflict)
                {
                    return Results.Conflict(new { Error = result.Error });
                }

                if (result.NotFound)
                {
                    return Results.NotFound(new { Error = result.Error });
                }

                // Отказ по деньгам, по числу мест и по решению клуба — машинные коды, интерфейсы
                // их переводят.
                return result.Error is BillingErrorCodeNames.InsufficientFunds or PlayerReservationGroupLimits.InvalidSeatCountCode
                    || PlayerBookingRules.IsClubRuleRefusal(result.Error)
                    ? Results.Conflict(new { Error = result.Error })
                    : Results.BadRequest(new { Error = result.Error });
            }

            var reservations = result.Response!.Select(ToPlayerReservationDto).ToList();
            var first = reservations[0];
            return Results.Ok(new PlayerReservationGroupDto(
                first.ReservationGroupId!.Value,
                reservations,
                // Сумма по всей компании — то, что действительно заморожено.
                first.EstimatedCostMinorUnits is { } perSeat ? perSeat * reservations.Count : null,
                first.CurrencyCode));
        }).RequireRateLimiting("player-me").OpensClubAccount();

        // Отмена всей компании разом: передумали идти все, и четыре отдельных отмены — это четыре
        // шанса оборваться на полпути, оставив часть денег замороженной.
        app.MapDelete("/api/me/reservations/group/{reservationGroupId:guid}", async (
            Guid reservationGroupId,
            PlayerContextAccessor playerContextAccessor,
            EfReservationService reservationService,
            CancellationToken cancellationToken) =>
        {
            var player = playerContextAccessor.Current;
            if (player is null)
            {
                return Results.Unauthorized();
            }

            var result = await reservationService.CancelOnlineGroupAsync(
                reservationGroupId, player.PlayerAccountId, cancellationToken);

            if (result.NotFound)
            {
                return Results.NotFound();
            }

            if (!result.Succeeded)
            {
                return Results.BadRequest(new { Error = result.Error });
            }

            return Results.Ok(result.Response!.Select(ToPlayerReservationDto).ToList());
        }).RequireRateLimiting("player-me").WorksWhenNetworkBanned();

        app.MapGet("/api/me/reservations", async (
            PlayerContextAccessor playerContextAccessor,
            PlatformDbContext dbContext,
            TimeProvider timeProvider,
            CancellationToken cancellationToken) =>
        {
            var player = playerContextAccessor.Current;
            if (player is null)
            {
                return Results.Unauthorized();
            }

            // Раздел броней — про то, что впереди. Впереди берём всё: там свой предел, правило
            // клуба о числе активных броней. Позади — последние несколько: человеку важно
            // увидеть недавнее, а архив за все годы он и так никогда не пролистывал, зато
            // список рос с каждым визитом и однажды перестал бы влезать в ответ.
            var now = timeProvider.GetUtcNow();
            var upcoming = await dbContext.Reservations
                .AsNoTracking()
                .Where(reservation => reservation.PlayerAccountId == player.PlayerAccountId &&
                    reservation.StartsAtUtc >= now)
                .OrderByDescending(reservation => reservation.StartsAtUtc)
                .Take(UpcomingReservationsLimit)
                .ToListAsync(cancellationToken);

            var past = await dbContext.Reservations
                .AsNoTracking()
                .Where(reservation => reservation.PlayerAccountId == player.PlayerAccountId &&
                    reservation.StartsAtUtc < now)
                .OrderByDescending(reservation => reservation.StartsAtUtc)
                .Take(PastReservationsLimit)
                .ToListAsync(cancellationToken);

            var reservations = upcoming.Concat(past).ToList();

            var seatIds = reservations
                .Where(r => r.SeatId is not null)
                .Select(r => r.SeatId!.Value)
                .Distinct()
                .ToList();

            var seatNames = seatIds.Count == 0
                ? new Dictionary<Guid, string>()
                : await dbContext.Seats
                    .AsNoTracking()
                    .Where(seat => seatIds.Contains(seat.SeatId))
                    .ToDictionaryAsync(seat => seat.SeatId, seat => seat.Name, cancellationToken);

            // Имя тарифа берётся по версии, а не по действующему прайсу: версия могла быть снята
            // с публикации после брони, а показать надо то, на что игрок согласился.
            var tariffVersionIds = reservations
                .Where(r => r.TariffVersionId is not null)
                .Select(r => r.TariffVersionId!.Value)
                .Distinct()
                .ToList();

            var tariffNames = tariffVersionIds.Count == 0
                ? new Dictionary<Guid, string>()
                : await dbContext.TariffVersions
                    .AsNoTracking()
                    .Where(version => tariffVersionIds.Contains(version.TariffVersionId))
                    .Join(
                        dbContext.Tariffs.AsNoTracking(),
                        version => version.TariffId,
                        tariff => tariff.TariffId,
                        (version, tariff) => new { version.TariffVersionId, tariff.Name })
                    .ToDictionaryAsync(row => row.TariffVersionId, row => row.Name, cancellationToken);

            var sessionIds = reservations
                .Where(r => r.State == ReservationStateNames.Seated && r.StartedSessionId is not null)
                .Select(r => r.StartedSessionId!.Value)
                .ToList();
            var endedSessionIds = sessionIds.Count == 0
                ? []
                : await dbContext.Sessions
                    .AsNoTracking()
                    .Where(session => sessionIds.Contains(session.SessionId) &&
                        (session.State == SessionStateNames.Ended || session.State == SessionStateNames.Reconciled))
                    .Select(session => session.SessionId)
                    .ToListAsync(cancellationToken);

            var dtos = reservations.Select(r => new PlayerReservationDto(
                r.ReservationId,
                r.SeatId,
                r.SeatId is not null ? seatNames.GetValueOrDefault(r.SeatId.Value) : null,
                r.StartsAtUtc,
                r.EndsAtUtc,
                r.State,
                string.IsNullOrEmpty(r.Note) ? null : r.Note,
                r.TariffVersionId,
                r.TariffVersionId is not null ? tariffNames.GetValueOrDefault(r.TariffVersionId.Value) : null,
                r.EstimatedCostMinorUnits,
                r.CurrencyCode,
                r.ReservationGroupId,
                r.RespondByUtc,
                r.RejectReasonCode,
                r.RejectReasonNote,
                r.BranchId,
                r.State == ReservationStateNames.Seated &&
                    (r.StartedSessionId is { } sessionId ? endedSessionIds.Contains(sessionId) : r.EndsAtUtc <= now)))
                .ToList();

            return Results.Ok(dtos);
        }).RequireRateLimiting("player-me");

        // Перенос собственной брони. До него переносили отменой и повторной бронью: место на те
        // секунды, что человек ищет новое время, уходило в общий доступ, а замороженная предоплата
        // возвращалась и замораживалась заново — и если денег за эти секунды не осталось, второй
        // брони уже не было.
        app.MapPatch("/api/me/reservations/{reservationId:guid}", async (
            Guid reservationId,
            MovePlayerReservationRequest request,
            PlayerContextAccessor playerContextAccessor,
            EfReservationService reservationService,
            CancellationToken cancellationToken) =>
        {
            var player = playerContextAccessor.Current;
            if (player is null)
            {
                return Results.Unauthorized();
            }

            var result = await reservationService.MoveOnlineAsync(
                reservationId,
                player.PlayerAccountId,
                request.StartsAtUtc,
                request.SeatId,
                request.ExpectedVersion,
                cancellationToken);

            if (result.NotFound)
            {
                return Results.NotFound();
            }

            // Занятый слот — это не ошибка запроса, а ответ «не получилось, выберите другое»:
            // экран показывает их по-разному.
            if (result.Conflict)
            {
                return Results.Conflict(new { Error = result.Error, result.Code });
            }

            if (!result.Succeeded)
            {
                return Results.BadRequest(new { Error = result.Error, result.Code });
            }

            return Results.Ok(ToPlayerReservationDto(result.Response!));
        }).RequireRateLimiting("player-me");

        app.MapDelete("/api/me/reservations/{reservationId:guid}", async (
            Guid reservationId,
            PlayerContextAccessor playerContextAccessor,
            EfReservationService reservationService,
            CancellationToken cancellationToken) =>
        {
            var player = playerContextAccessor.Current;
            if (player is null)
            {
                return Results.Unauthorized();
            }

            var result = await reservationService.CancelOnlineAsync(
                reservationId,
                player.PlayerAccountId,
                cancellationToken);

            if (result.NotFound)
            {
                return Results.NotFound();
            }

            if (!result.Succeeded)
            {
                return Results.BadRequest(new { Error = result.Error, result.Code });
            }

            return Results.Ok(ToPlayerReservationDto(result.Response!));
        }).RequireRateLimiting("player-me").WorksWhenNetworkBanned();

        app.MapPost("/api/me/sessions/start", async (
            PlayerSelfStartRequest request,
            PlayerContextAccessor playerContextAccessor,
            PlatformPersonContextAccessor personContextAccessor,
            EfPlayerClubMembershipService clubMembership,
            PlatformDbContext dbContext,
            ISessionCommandService sessionCommandService,
            EfSeatingCodeService seatingCodes,
            SeatingCodeAttemptGuard attemptGuard,
            PlayerSignInClaimService claims,
            IHubContext<DeviceHub> hubContext,
            TimeProvider timeProvider,
            CancellationToken cancellationToken) =>
        {
            // Клуб известен ещё до счёта: человек стоит у конкретного ПК конкретного клуба.
            // Проверка принадлежности устройства этому клубу остаётся на месте — иначе по номеру
            // чужой машины можно было бы сесть в клубе, который тебя не звал.
            var organizationId = playerContextAccessor.Current?.OrganizationId
                ?? personContextAccessor.Current?.SelectedOrganizationId;
            if (organizationId is null) return Results.Unauthorized();

            // Повтор после обрыва связи отдаёт записанный ответ раньше, чем проверяется код: код
            // одноразовый и погашен удачным стартом, и без этого повтор получил бы «код неверен»
            // вместо своей же сессии.
            // Тот же ключ с другим телом — не повтор, а конфликт: молча отдать старую сессию значило бы
            // показать человеку чужую покупку под видом новой. Тело сверяется по хешу, как в самой команде.
            var startReplayPlayerId = playerContextAccessor.Current?.PlayerAccountId;
            var replay = await FindSessionCommandReplayAsync(
                dbContext, organizationId.Value, branchId: null, "start", request.IdempotencyKey,
                startReplayPlayerId, timeProvider,
                stored => startReplayPlayerId is { } replayPlayerId
                    ? BuildSelfStartRequest(organizationId.Value, replayPlayerId, stored.Session.SeatId, request)
                    : null,
                cancellationToken);
            if (replay.IsConflict) return Results.Conflict(new { error = CommonErrorCodeNames.IdempotencyConflict });
            if (replay.Response is not null) return Results.Ok(replay.Response);

            // Код с монитора и есть доказательство, что человек стоит перед этой машиной. Не
            // подошёл — отвечаем одним отказом на все случаи: чужой клуб, истёкший код и опечатка
            // снаружи неразличимы, иначе перебор шестизначных цифр становится осмысленным. Оболочка
            // кода не шлёт: её токен привязан к ПК.
            var (deviceId, refusal) = await ResolveSeatDeviceAsync(
                request.SeatingCode, organizationId.Value, playerContextAccessor, personContextAccessor,
                seatingCodes, attemptGuard, cancellationToken);
            if (refusal is not null) return refusal;

            var assignment = await (
                from a in dbContext.DeviceSeatAssignments.AsNoTracking().Active()
                join d in dbContext.Devices.AsNoTracking() on a.DeviceId equals d.DeviceId
                where a.DeviceId == deviceId &&
                      a.OrganizationId == organizationId &&
                      d.EnrollmentState == DeviceEnrollmentStateNames.Approved
                orderby a.AttachedAtUtc descending
                select a).FirstOrDefaultAsync(cancellationToken);
            if (assignment is null) return Results.NotFound(new { error = PlayerOfferErrorCodeNames.DeviceNotAssigned });

            // По пакету тариф не нужен: у пакета своя цена, уже заплаченная, а минуты и остаток
            // проверяет тот же путь списания, что у стойки.
            var byPackage = request.PlayerPackageId is not null;
            Guid? tariffVersionId = null;
            TariffComputation? charge = null;
            if (byPackage)
            {
                if (request.DurationMinutes <= 0) return Results.BadRequest(new { error = PlayerOfferErrorCodeNames.InvalidDuration });
            }
            else
            {
                if (!Guid.TryParse(request.TariffRuleVersionId, out var parsedTariffVersionId))
                    return Results.BadRequest(new { error = PlayerOfferErrorCodeNames.InvalidTariff });
                tariffVersionId = parsedTariffVersionId;

                var version = await dbContext.TariffVersions.AsNoTracking().SingleOrDefaultAsync(
                    v => v.OrganizationId == organizationId &&
                         v.BranchId == assignment.BranchId &&
                         v.TariffVersionId == parsedTariffVersionId, cancellationToken);
                if (version is null) return Results.BadRequest(new { error = PlayerOfferErrorCodeNames.InvalidTariff });

                var pricing = new TariffPricing(
                    version.PricePerHourMinorUnits, version.MinimumBillableMinutes,
                    version.RoundingIncrementMinutes, version.CurrencyCode);
                charge = TariffBilling.ComputeForMinutes(request.DurationMinutes, pricing);
                if (charge is null) return Results.BadRequest(new { error = PlayerOfferErrorCodeNames.InvalidDuration });
            }

            // Счёт открывается последним шагом перед делом, и филиал берётся из привязки машины,
            // а не угадывается: человек сидит именно здесь. Отклонённая попытка не должна
            // оставлять клубу карточку гостя, который так и не сел.
            var clubDenial = await OpenClubAccountIfNeededAsync(
                playerContextAccessor, personContextAccessor, clubMembership,
                assignment.BranchId, cancellationToken);
            if (clubDenial is not null) return clubDenial;

            var player = playerContextAccessor.Current;
            if (player is null) return Results.Unauthorized();

            if (charge is not null)
            {
                var wallet = await LedgerBalanceProjector.GetWalletSummaryAsync(
                    dbContext, player.PlayerAccountId, cancellationToken);
                var walletBalance = wallet?.WalletBalance.MinorUnits ?? 0;
                // Придержанное под свою бронь, по которой человек сейчас садится, — тоже его деньги на игру.
                if (await SeatClaims.OwnAsync(
                        dbContext, player.OrganizationId, assignment.BranchId, player.PlayerAccountId,
                        assignment.SeatId, request.DurationMinutes, timeProvider.GetUtcNow(),
                        cancellationToken) is { } booked)
                    walletBalance += await ReservationHold.HeldAsync(dbContext, booked.ReservationId, cancellationToken);
                if (walletBalance < charge.AmountMinorUnits)
                    return Results.Conflict(new { error = BillingErrorCodeNames.InsufficientBalance });
            }

            var startRequest = BuildSelfStartRequest(player.OrganizationId, player.PlayerAccountId, assignment.SeatId, request);

            // Guid.Empty в акторе и есть весь смысл этого маршрута: сотрудника здесь нет, человек
            // сел сам — и записать это посадкой оператора значит соврать смене и отчётам.
            var result = await sessionCommandService.StartGuestSessionAsync(
                assignment.BranchId,
                Guid.Empty,
                startRequest,
                SessionOriginNames.SelfService,
                cancellationToken);

            // Код отказа, если он есть, а не английская фраза: приложение отличает «место заняли»
            // от «ПК на обслуживании» по нему.
            if (result.Conflict) return Results.Conflict(new { error = result.Code ?? result.Error });
            if (result.NotFound) return Results.NotFound(new { error = result.Error });
            if (!result.Succeeded) return Results.BadRequest(new { error = result.Code ?? result.Error, code = result.Code });

            // Сели — код своё отработал. Машина получит новый на ближайшем сердцебиении.
            if (!string.IsNullOrWhiteSpace(request.SeatingCode))
            {
                await seatingCodes.TryConsumeAsync(deviceId, request.SeatingCode, cancellationToken);

                // Начал с телефона — ПК впускает его сам, как и при «выбрать время на ПК»: без этого
                // встать или продлить с машины можно было только по номеру и ПИН-коду. У старого
                // клубного входа нет личности, и токенов на ПК ему не выдать.
                if ((personContextAccessor.Current?.PlatformPersonId ?? player.PlatformPersonId) is { } personId)
                {
                    var claim = await claims.CreateAsync(
                        player.OrganizationId, assignment.BranchId, deviceId, personId, player.PlayerAccountId,
                        $"start:{request.IdempotencyKey}", cancellationToken);
                    await SignalSignInClaimAsync(hubContext, claim, cancellationToken);
                }
            }
            return Results.Ok(result.Response);
        }).RequireRateLimiting("player-me").OpensClubAccount();

        // Что можно купить, сев за этот ПК (спека оболочки, §5.3, §5.5): действующие тарифы филиала
        // с готовыми суммами и пакеты игрока. Токен привязан к машине и сам доказывает, где человек
        // сидит. Код с монитора оболочке не годится — вход по QR его гасит, а новый приходит только
        // со следующим сердцебиением.
        app.MapGet("/api/me/this-pc/start-offers", StartOffersAsync).RequireRateLimiting("player-me");

        // Чем продлить идущую сессию — по тарифу, на котором она началась, с готовыми суммами.
        app.MapGet("/api/me/sessions/{sessionId:guid}/extend-offers", async (
            Guid sessionId,
            PlayerContextAccessor playerContextAccessor,
            PlatformDbContext dbContext,
            TimeProvider timeProvider,
            CancellationToken cancellationToken) =>
        {
            var player = playerContextAccessor.Current;
            if (player is null) return Results.Unauthorized();

            var session = await dbContext.Sessions.AsNoTracking().SingleOrDefaultAsync(
                s => s.SessionId == sessionId, cancellationToken);
            if (session is null
                || session.PlayerAccountId != player.PlayerAccountId
                || session.State != SessionStateNames.Active)
            {
                return Results.NotFound();
            }

            var wallet = await LedgerBalanceProjector.GetWalletSummaryAsync(dbContext, player.PlayerAccountId, cancellationToken);
            var balance = wallet?.WalletBalance ?? new MoneyDto(CurrencyCodes.Default, 0);

            var reason = await PlayerOffers.ExtendUnavailableReasonAsync(dbContext, session, cancellationToken);
            if (reason is not null)
            {
                return Results.Ok(new PlayerExtendOffersDto(sessionId, balance, [], reason));
            }

            var tariffVersionId = Guid.Parse(session.TariffRuleVersionId);
            var version = await dbContext.TariffVersions.AsNoTracking().SingleOrDefaultAsync(
                v => v.OrganizationId == session.OrganizationId
                     && v.BranchId == session.BranchId
                     && v.TariffVersionId == tariffVersionId,
                cancellationToken);
            if (version is null) return Results.BadRequest(new { error = PlayerOfferErrorCodeNames.InvalidTariff });

            var pricing = new TariffPricing(
                version.PricePerHourMinorUnits, version.MinimumBillableMinutes,
                version.RoundingIncrementMinutes, version.CurrencyCode);
            var now = timeProvider.GetUtcNow();
            var timeZoneId = await dbContext.Branches.AsNoTracking()
                .Where(branch => branch.BranchId == session.BranchId)
                .Select(branch => branch.PreferredTimeZone)
                .SingleOrDefaultAsync(cancellationToken) ?? "UTC";
            var currentEnd = session.EndsAtUtc ?? now;
            var claim = await SeatClaims.NextForeignAsync(
                dbContext, session.OrganizationId, session.BranchId, session.SeatId, session.PlayerAccountId,
                now, cancellationToken);
            var all = PlayerOffers.ForExtension(pricing, balance.MinorUnits, currentEnd);
            var options = all
                .Where(option => claim is null || currentEnd.AddMinutes(option.Minutes) <= claim.StartsAtUtc)
                .ToList();
            // О брони говорят, только когда она что-то срезала: «с 18:00 занят» о брони через неделю
            // читалось бы как «сегодня».
            var reservedFrom = options.Count < all.Count ? claim!.StartsAtUtc : (DateTimeOffset?)null;
            return Results.Ok(new PlayerExtendOffersDto(
                sessionId,
                balance,
                options,
                reservedFrom is not null && options.Count == 0 ? PlayerOfferUnavailableReasonNames.SeatReserved : null,
                reservedFrom,
                (int)BranchLocalTime.ResolveZone(timeZoneId).GetUtcOffset(now).TotalMinutes));
        }).RequireRateLimiting("player-me");

        // Вход на ПК с телефона: приложение отсканировало QR с монитора — в нём код посадки — и
        // просит впустить своего человека на эту машину (спека оболочки, §5.4). ПК забирает
        // заявку ключом устройства; номер и ПИН-код у машины не набираются вовсе.
        app.MapPost("/api/me/devices/sign-in-claims", async (
            CreatePlayerSignInClaimRequest request,
            PlayerContextAccessor playerContextAccessor,
            PlatformPersonContextAccessor personContextAccessor,
            EfPlayerClubMembershipService clubMembership,
            PlatformDbContext dbContext,
            EfSeatingCodeService seatingCodes,
            SeatingCodeAttemptGuard attemptGuard,
            PlayerSignInClaimService claims,
            IHubContext<DeviceHub> hubContext,
            CancellationToken cancellationToken) =>
        {
            var organizationId = playerContextAccessor.Current?.OrganizationId
                ?? personContextAccessor.Current?.SelectedOrganizationId;
            if (organizationId is null) return Results.Unauthorized();

            if (string.IsNullOrWhiteSpace(request.IdempotencyKey))
            {
                return Results.BadRequest(new { error = CommonErrorCodeNames.IdempotencyKeyRequired });
            }

            // Токены на ПК выдаются личности, а у старого клубного входа её нет.
            var platformPersonId = personContextAccessor.Current?.PlatformPersonId
                ?? playerContextAccessor.Current?.PlatformPersonId;
            if (platformPersonId is null)
            {
                return Results.Conflict(new { error = SeatingCodeErrorCodeNames.PlatformAccountRequired });
            }

            // Повтор после обрыва — та же заявка, а не вторая: код уже погашен первой.
            var repeat = await claims.FindRepeatAsync(
                platformPersonId.Value, organizationId.Value, request.IdempotencyKey, cancellationToken);
            if (repeat is not null) return Results.Ok(await claims.ToDtoAsync(repeat, cancellationToken));

            var blockedUntil = await attemptGuard.TryBeginAsync(
                platformPersonId.Value, organizationId.Value, cancellationToken);
            if (blockedUntil is not null)
            {
                return Results.Json(
                    new { error = SeatingCodeErrorCodeNames.AttemptsExceeded, retryAfterUtc = blockedUntil },
                    statusCode: StatusCodes.Status429TooManyRequests);
            }

            var deviceId = await seatingCodes.FindDeviceAsync(
                organizationId.Value, request.SeatingCode, cancellationToken);
            if (deviceId is null)
            {
                return Results.BadRequest(new { error = SeatingCodeErrorCodeNames.Invalid });
            }

            await attemptGuard.ReturnAsync(platformPersonId.Value, organizationId.Value, cancellationToken);

            var assignment = await (
                from a in dbContext.DeviceSeatAssignments.AsNoTracking().Active()
                join d in dbContext.Devices.AsNoTracking() on a.DeviceId equals d.DeviceId
                where a.DeviceId == deviceId.Value &&
                      a.OrganizationId == organizationId &&
                      d.EnrollmentState == DeviceEnrollmentStateNames.Approved
                orderby a.AttachedAtUtc descending
                select a).FirstOrDefaultAsync(cancellationToken);
            if (assignment is null) return Results.NotFound(new { error = PlayerOfferErrorCodeNames.DeviceNotAssigned });

            var clubDenial = await OpenClubAccountIfNeededAsync(
                playerContextAccessor, personContextAccessor, clubMembership,
                assignment.BranchId, cancellationToken);
            if (clubDenial is not null) return clubDenial;

            var player = playerContextAccessor.Current;
            if (player is null) return Results.Unauthorized();

            // Чужая сессия на этой машине — открывать на ней заявителя нечего.
            var liveSessionOwner = await dbContext.Sessions
                .AsNoTracking()
                .Where(session => session.DeviceId == deviceId.Value
                    && SessionStateNames.Occupying.Contains(session.State))
                .Select(session => new { session.PlayerAccountId })
                .FirstOrDefaultAsync(cancellationToken);
            if (liveSessionOwner is not null && liveSessionOwner.PlayerAccountId != player.PlayerAccountId)
            {
                return Results.Conflict(new { error = DevicePlayerSignInErrorCodeNames.SessionNotYours });
            }

            // Код одноразовый: вторая заявка по нему же — или старт — проиграет здесь.
            if (!await seatingCodes.TryConsumeAsync(deviceId.Value, request.SeatingCode, cancellationToken))
            {
                return Results.BadRequest(new { error = SeatingCodeErrorCodeNames.Invalid });
            }

            var claim = await claims.CreateAsync(
                organizationId.Value, assignment.BranchId, deviceId.Value,
                platformPersonId.Value, player.PlayerAccountId, request.IdempotencyKey, cancellationToken);

            await SignalSignInClaimAsync(hubContext, claim, cancellationToken);

            return Results.Ok(await claims.ToDtoAsync(claim, cancellationToken));
        }).RequireRateLimiting("player-me").OpensClubAccount();

        // Что стало с заявкой: приложение показывает «Вы вошли на ПК 07», когда ПК её забрал.
        app.MapGet("/api/me/devices/sign-in-claims/{claimId:guid}", async (
            Guid claimId,
            PlayerContextAccessor playerContextAccessor,
            PlatformPersonContextAccessor personContextAccessor,
            PlayerSignInClaimService claims,
            CancellationToken cancellationToken) =>
        {
            var platformPersonId = personContextAccessor.Current?.PlatformPersonId
                ?? playerContextAccessor.Current?.PlatformPersonId;
            if (platformPersonId is null) return Results.Unauthorized();

            var claim = await claims.DescribeAsync(claimId, platformPersonId.Value, cancellationToken);
            return claim is null ? Results.NotFound() : Results.Ok(claim);
        }).RequireRateLimiting("player-me");

        app.MapPost("/api/me/sessions/{sessionId:guid}/extend", async (
            Guid sessionId,
            PlayerSelfExtendRequest request,
            PlayerContextAccessor playerContextAccessor,
            PlatformDbContext dbContext,
            ISessionCommandService sessionCommandService,
            TimeProvider timeProvider,
            CancellationToken cancellationToken) =>
        {
            var player = playerContextAccessor.Current;
            if (player is null) return Results.Unauthorized();

            var session = await dbContext.Sessions.AsNoTracking().SingleOrDefaultAsync(
                s => s.SessionId == sessionId, cancellationToken);

            // Ownership-scoped: a session the caller does not own is indistinguishable from a missing one.
            if (session is null ||
                session.PlayerAccountId != player.PlayerAccountId ||
                session.State != SessionStateNames.Active)
            {
                return Results.NotFound();
            }

            // Повтор после обрыва отдаёт записанный ответ раньше проверки баланса: деньги за
            // продление уже списаны, и повтор упёрся бы в «не хватает денег» вместо своего ответа.
            var replay = await FindSessionCommandReplayAsync(
                dbContext, session.OrganizationId, session.BranchId, "extend", request.IdempotencyKey,
                player.PlayerAccountId, timeProvider,
                stored => BuildSelfExtendRequest(session, player.PlayerAccountId, request),
                cancellationToken);
            if (replay.IsConflict) return Results.Conflict(new { error = CommonErrorCodeNames.IdempotencyConflict });
            if (replay.Response is not null && replay.Response.Session.SessionId == sessionId) return Results.Ok(replay.Response);

            if (!Guid.TryParse(session.TariffRuleVersionId, out var tariffVersionId))
                return Results.BadRequest(new { error = PlayerOfferErrorCodeNames.InvalidTariff });

            var version = await dbContext.TariffVersions.AsNoTracking().SingleOrDefaultAsync(
                v => v.OrganizationId == session.OrganizationId &&
                     v.BranchId == session.BranchId &&
                     v.TariffVersionId == tariffVersionId, cancellationToken);
            if (version is null) return Results.BadRequest(new { error = PlayerOfferErrorCodeNames.InvalidTariff });

            var pricing = new TariffPricing(
                version.PricePerHourMinorUnits, version.MinimumBillableMinutes,
                version.RoundingIncrementMinutes, version.CurrencyCode);
            var charge = TariffBilling.ComputeForExtension(request.AdditionalMinutes, pricing);
            if (charge is null) return Results.BadRequest(new { error = PlayerOfferErrorCodeNames.InvalidDuration });

            var wallet = await LedgerBalanceProjector.GetWalletSummaryAsync(
                dbContext, player.PlayerAccountId, cancellationToken);
            if ((wallet?.WalletBalance.MinorUnits ?? 0) < charge.AmountMinorUnits)
                return Results.Conflict(new { error = BillingErrorCodeNames.InsufficientBalance });

            var extendRequest = BuildSelfExtendRequest(session, player.PlayerAccountId, request);

            var result = await sessionCommandService.ExtendSessionAsync(
                sessionId, Guid.Empty, extendRequest, cancellationToken);

            // Код отказа не теряется ни на одной ветке: приложение отличает «не хватает денег» и «тариф
            // изменился» по нему, а английская фраза из Error для человека бесполезна.
            if (result.Conflict) return Results.Conflict(new { error = result.Code ?? result.Error, code = result.Code });
            if (result.NotFound) return Results.NotFound();
            if (!result.Succeeded) return Results.BadRequest(new { error = result.Code ?? result.Error, code = result.Code });
            return Results.Ok(result.Response);
        }).RequireRateLimiting("player-me");

        // Игрок сам встаёт из-за ПК.
        //
        // До этого «пульт места» не умел главную команду пульта: сесть можно было из приложения,
        // а встать — только позвав оператора. Предоплаченная сессия при этом списывается ЦЕЛИКОМ
        // в момент старта, поэтому ранний выход — не «доплатить разницу», а «вернуть переплату»:
        // расчёт в PrepaidEarlyEndSettlement, цена фактического времени — по правилам ТАРИФА
        // (минимальная тарифицируемая длительность и шаг округления), ровно как у стойки.
        app.MapPost("/api/me/sessions/{sessionId:guid}/end", async (
            Guid sessionId,
            PlayerSelfEndSessionRequest request,
            PlayerContextAccessor playerContextAccessor,
            PlatformDbContext dbContext,
            ISessionCommandService sessionCommandService,
            CancellationToken cancellationToken) =>
        {
            var player = playerContextAccessor.Current;
            if (player is null) return Results.Unauthorized();

            if (string.IsNullOrWhiteSpace(request.IdempotencyKey))
            {
                return Results.BadRequest(new { error = CommonErrorCodeNames.IdempotencyKeyRequired });
            }

            var session = await dbContext.Sessions.AsNoTracking().SingleOrDefaultAsync(
                s => s.SessionId == sessionId, cancellationToken);

            // Чужая сессия неотличима от несуществующей — тем же правилом, что и продление. Закрытая —
            // тоже, кроме повтора того самого запроса, что её закрыл: ответ мог потеряться по дороге.
            if (session is null || session.PlayerAccountId != player.PlayerAccountId)
            {
                return Results.NotFound();
            }

            if (!SessionStateNames.Live.Contains(session.State))
            {
                var keyHash = IdempotencyRules.HashKey(request.IdempotencyKey);
                var closedByThisRequest = await dbContext.SessionCommandIdempotency.AsNoTracking().AnyAsync(
                    record => record.OrganizationId == session.OrganizationId
                        && record.BranchId == session.BranchId
                        && record.Operation == "end"
                        && record.IdempotencyKeyHash == keyHash,
                    cancellationToken);
                if (!closedByThisRequest) return Results.NotFound();
            }

            // Возврат считает и записывает само завершение — в той же транзакции, что закрывает
            // сессию (EfSessionCommandService.EndSessionAsync): так он не может случиться дважды.
            var endResult = await sessionCommandService.EndSessionAsync(
                sessionId,
                SystemActorIds.PlayerSelfService,
                new EndSessionRequest("player ended the session", request.IdempotencyKey),
                cancellationToken);

            if (endResult.NotFound) return Results.NotFound();
            if (endResult.Conflict) return Results.Conflict(new { error = endResult.Error });
            if (!endResult.Succeeded) return Results.BadRequest(new { error = endResult.Error });

            return Results.Ok((endResult.RecordedEarlyEnd ?? PlayerEarlyEnd.ResponseFor(endResult.EarlyEnd)) with
            {
                AwaitingCheckout = endResult.Response?.Session.State == SessionStateNames.Paused
            });
        }).RequireRateLimiting("player-me").WorksWhenClubSuspended();

        // «Сколько вернётся, если встать сейчас» — до нажатия (спека оболочки, §5.5). Тот же
        // расчёт, что у самого выхода, без записи: экран не должен обещать одну сумму, а вернуть
        // другую.
        app.MapGet("/api/me/sessions/{sessionId:guid}/end-quote", async (
            Guid sessionId,
            PlayerContextAccessor playerContextAccessor,
            PlatformDbContext dbContext,
            ISessionBillingService sessionBillingService,
            TimeProvider timeProvider,
            CancellationToken cancellationToken) =>
        {
            var player = playerContextAccessor.Current;
            if (player is null) return Results.Unauthorized();

            var session = await dbContext.Sessions.AsNoTracking().SingleOrDefaultAsync(
                s => s.SessionId == sessionId, cancellationToken);
            if (session is null
                || session.PlayerAccountId != player.PlayerAccountId
                || !SessionStateNames.Live.Contains(session.State))
            {
                return Results.NotFound();
            }

            var quote = await PlayerEarlyEnd.QuoteAsync(
                dbContext, session, player.PlayerAccountId, timeProvider.GetUtcNow(), cancellationToken);
            return Results.Ok(new PlayerEndQuoteDto(
                quote.BilledMinutes,
                new MoneyDto(quote.CurrencyCode, quote.Money.RefundMinorUnits),
                quote.PackageSecondsReturned / 60,
                // То же правило, что у самого выхода: неоплаченная сессия не закроется, а будет ждать кассу.
                session.PauseReason == SessionPauseReasonNames.Checkout
                    || await SessionUnpaid.ComputeAsync(
                        dbContext, sessionBillingService, session.SessionId, timeProvider.GetUtcNow(), cancellationToken) > 0));
        }).RequireRateLimiting("player-me");

    }

    // Сигнал доходит за доли секунды; если он потеряется, заявку принесёт сердцебиение.
    private static Task SignalSignInClaimAsync(
        IHubContext<DeviceHub> hubContext, PlayerSignInClaimEntity claim, CancellationToken cancellationToken) =>
        hubContext.Clients
            .Group(DeviceHubGroups.Device(claim.DeviceId))
            .SendAsync(
                DeviceRealtimeEvents.PlayerSignInClaimed,
                new PlayerSignInClaimedDto(claim.ClaimId, claim.ExpiresAtUtc),
                cancellationToken);

    private static async Task<IResult> StartOffersAsync(
        string? seatingCode,
        PlayerContextAccessor playerContextAccessor,
        PlatformPersonContextAccessor personContextAccessor,
        PlatformDbContext dbContext,
        EfSeatingCodeService seatingCodes,
        SeatingCodeAttemptGuard attemptGuard,
        EfOperatorReferenceDataService referenceData,
        TimeProvider timeProvider,
        CancellationToken cancellationToken)
    {
        var organizationId = playerContextAccessor.Current?.OrganizationId
            ?? personContextAccessor.Current?.SelectedOrganizationId;
        if (organizationId is null) return Results.Unauthorized();

        var (deviceId, refusal) = await ResolveSeatDeviceAsync(
            seatingCode, organizationId.Value, playerContextAccessor, personContextAccessor,
            seatingCodes, attemptGuard, cancellationToken);
        if (refusal is not null) return refusal;

        var seat = await (
            from a in dbContext.DeviceSeatAssignments.AsNoTracking().Active()
            join d in dbContext.Devices.AsNoTracking() on a.DeviceId equals d.DeviceId
            join seatRow in dbContext.Seats.AsNoTracking() on a.SeatId equals seatRow.SeatId
            where a.DeviceId == deviceId &&
                  a.OrganizationId == organizationId &&
                  d.EnrollmentState == DeviceEnrollmentStateNames.Approved
            orderby a.AttachedAtUtc descending
            select new
            {
                a.BranchId,
                a.SeatId,
                Label = seatRow.Name,
                ZoneName = dbContext.Zones.Where(zone => zone.ZoneId == seatRow.ZoneId).Select(zone => zone.Name).FirstOrDefault()
            }).FirstOrDefaultAsync(cancellationToken);
        if (seat is null) return Results.NotFound(new { error = PlayerOfferErrorCodeNames.DeviceNotAssigned });

        var now = timeProvider.GetUtcNow();
        var timeZoneId = await dbContext.Branches.AsNoTracking()
            .Where(branch => branch.BranchId == seat.BranchId)
            .Select(branch => branch.PreferredTimeZone)
            .SingleOrDefaultAsync(cancellationToken) ?? "UTC";
        var zone = BranchLocalTime.ResolveZone(timeZoneId);

        // Счёта ещё может не быть — тогда баланс ноль и пакетов нет; открывать счёт ради
        // просмотра цен не нужно.
        var player = playerContextAccessor.Current;
        var wallet = player is null
            ? null
            : await LedgerBalanceProjector.GetWalletSummaryAsync(dbContext, player.PlayerAccountId, cancellationToken);
        var tariffs = await referenceData.GetTariffOptionsAsync(organizationId.Value, seat.BranchId, cancellationToken);
        var currency = wallet?.WalletBalance.CurrencyCode ?? tariffs.FirstOrDefault()?.CurrencyCode ?? CurrencyCodes.Default;
        var balance = wallet?.WalletBalance.MinorUnits ?? 0;

        var own = player is null
            ? null
            : await SeatClaims.OwnAsync(
                dbContext, organizationId.Value, seat.BranchId, player.PlayerAccountId, seat.SeatId,
                durationMinutes: 0, now, cancellationToken);
        if (own is not null)
            balance += await ReservationHold.HeldAsync(dbContext, own.ReservationId, cancellationToken);
        var claim = await SeatClaims.NextForeignAsync(
            dbContext, organizationId.Value, seat.BranchId, seat.SeatId, player?.PlayerAccountId, now, cancellationToken);
        // Сколько минут влезает до чужой брони; без неё предела нет.
        var freeMinutes = claim is null
            ? int.MaxValue
            : Math.Max(0, (int)(claim.StartsAtUtc - now).TotalMinutes);
        // О брони говорят, только когда она что-то срезала (как и в продлении).
        var cut = false;
        int Fitting(int minutes)
        {
            cut |= minutes > freeMinutes;
            return Math.Min(freeMinutes, minutes);
        }

        var packages = new List<PlayerPackageOfferDto>();
        if (player is not null)
        {
            var owned = await dbContext.PlayerPackages.AsNoTracking()
                .Where(package => package.PlayerAccountId == player.PlayerAccountId
                    && package.BranchId == seat.BranchId
                    && (package.ExpiresAtUtc == null || package.ExpiresAtUtc > now))
                .Select(package => new
                {
                    package.PlayerPackageId,
                    package.Name,
                    package.ExpiresAtUtc,
                    Hours = dbContext.PackageDefinitions
                        .Where(definition => definition.PackageDefinitionId == package.PackageDefinitionId
                            && definition.BranchId == package.BranchId)
                        .Select(definition => new { definition.AppliesFromMinuteOfDay, definition.AppliesToMinuteOfDay })
                        .FirstOrDefault()
                })
                .ToListAsync(cancellationToken);
            var remaining = await LedgerBalanceProjector.GetPackageRemainingSecondsAsync(
                dbContext, owned.Select(package => package.PlayerPackageId).ToList(), cancellationToken);
            packages = owned
                .Select(package => new
                {
                    package,
                    Minutes = (remaining[package.PlayerPackageId].IncludedSeconds + remaining[package.PlayerPackageId].BonusSeconds) / 60
                })
                .Where(row => row.Minutes > 0)
                .Select(row => new PlayerPackageOfferDto(
                    row.package.PlayerPackageId,
                    row.package.Name,
                    row.Minutes,
                    row.package.ExpiresAtUtc,
                    Fitting(PackageHours.UsableMinutes(
                        row.package.Hours?.AppliesFromMinuteOfDay, row.package.Hours?.AppliesToMinuteOfDay,
                        now, zone, row.Minutes))))
                .ToList();
        }

        var tariffOffers = tariffs.Select(tariff => PlayerOffers.ForTariff(tariff, balance, now, zone))
            .Select(offer =>
            {
                var options = offer.Options.Where(option => option.Minutes <= freeMinutes).ToList();
                cut |= options.Count < offer.Options.Count;
                return offer with { Options = options };
            })
            .ToList();

        return Results.Ok(new PlayerStartOffersDto(
            seat.Label,
            seat.ZoneName,
            timeZoneId,
            new MoneyDto(currency, balance),
            tariffOffers,
            packages,
            cut ? claim!.StartsAtUtc : null,
            own?.StartsAtUtc,
            (int)zone.GetUtcOffset(now).TotalMinutes));
    }

    /// <summary>
    /// За каким ПК стоит человек. Код с монитора — пропуск телефона: неверный считается попыткой, и
    /// перебор упирается в предел. Без кода — только токен, привязанный к ПК: вход был ключом этой
    /// машины, другой ПК им не открыть.
    /// </summary>
    private static async Task<(Guid DeviceId, IResult? Refusal)> ResolveSeatDeviceAsync(
        string? seatingCode,
        Guid organizationId,
        PlayerContextAccessor playerContextAccessor,
        PlatformPersonContextAccessor personContextAccessor,
        EfSeatingCodeService seatingCodes,
        SeatingCodeAttemptGuard attemptGuard,
        CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(seatingCode))
        {
            return personContextAccessor.Current?.DeviceId is { } boundDevice
                ? (boundDevice, null)
                : (Guid.Empty, Results.BadRequest(new { error = SeatingCodeErrorCodeNames.Invalid }));
        }

        var attemptScope = SeatingCodeAttemptScopeId(playerContextAccessor, personContextAccessor);
        if (attemptScope is null) return (Guid.Empty, Results.Unauthorized());
        var blockedUntil = await attemptGuard.TryBeginAsync(attemptScope.Value, organizationId, cancellationToken);
        if (blockedUntil is not null)
        {
            return (Guid.Empty, Results.Json(
                new { error = SeatingCodeErrorCodeNames.AttemptsExceeded, retryAfterUtc = blockedUntil },
                statusCode: StatusCodes.Status429TooManyRequests));
        }

        var deviceId = await seatingCodes.FindDeviceAsync(organizationId, seatingCode, cancellationToken);
        if (deviceId is null)
        {
            return (Guid.Empty, Results.BadRequest(new { error = SeatingCodeErrorCodeNames.Invalid }));
        }

        await attemptGuard.ReturnAsync(attemptScope.Value, organizationId, cancellationToken);
        return (deviceId.Value, null);
    }

    /// <summary>
    /// Профиль игрока вместе с его филиалом. Имя филиала может не найтись (аккаунт заведён до того,
    /// как филиал появился, или филиал удалён) — тогда возвращается только идентификатор: он и есть
    /// то, ради чего филиал отдаётся клиенту, а имя лишь подпись на экране.
    /// </summary>
    /// <summary>
    /// Открывает человеку счёт в выбранном клубе, если его там ещё нет, и делает этот счёт
    /// текущим для остатка запроса. Ничего не делает, когда счёт уже есть, — то есть в
    /// подавляющем большинстве запросов.
    ///
    /// Возвращает готовый отказ, если счёт открыть невозможно (клуб не найден, филиал не назван
    /// у клуба с несколькими филиалами), и null, когда путь свободен.
    /// </summary>
    /// <summary>
    /// Счёт попыток ввода кода ведётся на личность, а у старого клубного входа — на карточку.
    /// </summary>
    private static Guid? SeatingCodeAttemptScopeId(
        PlayerContextAccessor playerContextAccessor,
        PlatformPersonContextAccessor personContextAccessor) =>
        personContextAccessor.Current?.PlatformPersonId
            ?? playerContextAccessor.Current?.PlatformPersonId
            ?? playerContextAccessor.Current?.PlayerAccountId;

    /// <summary>Что нашлось по ключу: свой повтор, конфликт тела или ничего.</summary>
    private readonly record struct SessionCommandReplay(SessionCommandResponse? Response, bool IsConflict);

    private static StartGuestSessionRequest BuildSelfStartRequest(
        Guid organizationId, Guid playerAccountId, Guid seatId, PlayerSelfStartRequest request)
    {
        var byPackage = request.PlayerPackageId is not null;
        Guid? tariffVersionId = !byPackage && Guid.TryParse(request.TariffRuleVersionId, out var parsedTariffVersionId)
            ? parsedTariffVersionId
            : null;
        return new StartGuestSessionRequest(
            OrganizationId: organizationId,
            SeatId: seatId,
            TariffRuleVersionId: byPackage ? $"package:{request.PlayerPackageId:D}" : request.TariffRuleVersionId,
            IdempotencyKey: request.IdempotencyKey,
            DurationMode: SessionDurationModes.Fixed,
            DurationMinutes: request.DurationMinutes,
            PlayerAccountId: playerAccountId,
            BillingMode: byPackage ? BillingModeNames.Package : BillingModeNames.PrepaidWallet,
            TariffVersionId: tariffVersionId,
            PlayerPackageId: request.PlayerPackageId);
    }

    private static ExtendSessionRequest BuildSelfExtendRequest(
        SessionEntity session, Guid playerAccountId, PlayerSelfExtendRequest request) =>
        new(
            AdditionalMinutes: request.AdditionalMinutes,
            TariffRuleVersionId: session.TariffRuleVersionId,
            IdempotencyKey: request.IdempotencyKey,
            PlayerAccountId: playerAccountId,
            BillingMode: BillingModeNames.PrepaidWallet,
            TariffVersionId: Guid.TryParse(session.TariffRuleVersionId, out var tariffVersionId) ? tariffVersionId : null);

    /// <summary>
    /// Записанный ответ команды сессии с этим ключом, если он есть и сессия — этого игрока. Старт
    /// ищется по клубу, а не по филиалу: филиал знает только код, а код после удачного старта
    /// погашен. Тело повтора сверяется с записанным хешем: тот же ключ с другим телом — конфликт.
    /// </summary>
    /// <param name="candidateRequest">Команда, которой повтор был бы, собранная из записанного ответа.</param>
    private static async Task<SessionCommandReplay> FindSessionCommandReplayAsync(
        PlatformDbContext dbContext,
        Guid organizationId,
        Guid? branchId,
        string operation,
        string? idempotencyKey,
        Guid? playerAccountId,
        TimeProvider timeProvider,
        Func<SessionCommandResponse, object?> candidateRequest,
        CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(idempotencyKey) || playerAccountId is null)
        {
            return default;
        }

        var keyHash = IdempotencyRules.HashKey(idempotencyKey);
        var now = timeProvider.GetUtcNow();
        var stored = await dbContext.SessionCommandIdempotency
            .AsNoTracking()
            .Where(record => record.OrganizationId == organizationId
                && (branchId == null || record.BranchId == branchId)
                && record.Operation == operation
                && record.IdempotencyKeyHash == keyHash
                && record.ExpiresAtUtc > now)
            .Select(record => new { record.ResponseJson, record.RequestHash })
            .FirstOrDefaultAsync(cancellationToken);
        if (stored is null)
        {
            return default;
        }

        var response = JsonSerializer.Deserialize<SessionCommandResponse>(stored.ResponseJson, JsonSerializerOptions.Web);
        if (response is null)
        {
            return default;
        }

        // Ключ чужой — не наш повтор: отдавать чужую сессию нельзя ни при каком совпадении.
        var ownsSession = await dbContext.Sessions
            .AsNoTracking()
            .AnyAsync(
                session => session.SessionId == response.Session.SessionId && session.PlayerAccountId == playerAccountId,
                cancellationToken);
        if (!ownsSession)
        {
            return default;
        }

        var candidate = candidateRequest(response);
        return candidate is not null
            && !string.Equals(stored.RequestHash, IdempotencyRules.HashRequest(candidate), StringComparison.Ordinal)
            ? new SessionCommandReplay(null, IsConflict: true)
            : new SessionCommandReplay(response, IsConflict: false);
    }

    private static async Task<IResult?> OpenClubAccountIfNeededAsync(
        PlayerContextAccessor playerContextAccessor,
        PlatformPersonContextAccessor personContextAccessor,
        EfPlayerClubMembershipService clubMembership,
        Guid? branchId,
        CancellationToken cancellationToken)
    {
        if (playerContextAccessor.Current is not null)
        {
            return null;
        }

        var person = personContextAccessor.Current;
        if (person?.SelectedOrganizationId is not { } organizationId)
        {
            // Ни счёта, ни выбранного клуба — отвечать будет сам эндпоинт, как и раньше.
            return null;
        }

        var membership = await clubMembership.EnsureAsync(
            person.PlatformPersonId, organizationId, branchId, cancellationToken);
        if (!membership.Succeeded)
        {
            return Results.Conflict(new { error = membership.Error });
        }

        playerContextAccessor.Current = new PlayerContext(
            membership.Account!.PlayerAccountId,
            organizationId,
            person.PhoneVerified,
            person.PlatformPersonId);
        return null;
    }

    private static async Task<PlayerProfileDto> ToProfileDtoAsync(
        PlatformDbContext dbContext,
        PlayerAccountEntity account,
        bool phoneVerified,
        CancellationToken cancellationToken)
    {
        var homeBranchId = account.HomeBranchId == Guid.Empty ? (Guid?)null : account.HomeBranchId;
        var branchName = homeBranchId is null
            ? null
            : await dbContext.Branches.AsNoTracking()
                .Where(branch => branch.BranchId == homeBranchId.Value)
                .Select(branch => branch.Name)
                .FirstOrDefaultAsync(cancellationToken);

        // Язык личности главнее клубного: см. PlayerNotificationLocale.
        var personLocale = account.PlatformPersonId is { } platformPersonId
            ? await dbContext.PlatformPersons.AsNoTracking()
                .Where(person => person.PlatformPersonId == platformPersonId)
                .Select(person => person.PreferredLocale)
                .FirstOrDefaultAsync(cancellationToken)
            : null;

        return new PlayerProfileDto(
            account.PlayerAccountId,
            account.DisplayName,
            account.PhoneNumber,
            phoneVerified,
            string.IsNullOrWhiteSpace(personLocale) ? account.PreferredLocale : personLocale,
            account.MarketingOptIn,
            homeBranchId,
            branchName);
    }
}
