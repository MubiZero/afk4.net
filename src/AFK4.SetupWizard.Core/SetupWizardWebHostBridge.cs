using System.Net;
using System.Net.Http;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.Json.Serialization.Metadata;
using AFK4.Shared.Contracts.FloorMap;
using AFK4.Shared.Contracts.Install;
using AFK4.Shared.Contracts.Branding;
using AFK4.SetupWizard.Core.Kiosk;

namespace AFK4.SetupWizard.Core;

public sealed class SetupWizardWebHostBridge(
    ISetupWizardApiClient apiClient,
    IDeviceKeyStore deviceKeyStore,
    ISetupWizardBootstrapWriter bootstrapWriter,
    SetupWizardMachineInfo machineInfo,
    ISetupWizardCompletionAction completionAction,
    ISetupWizardShellProvisioner shellProvisioner,
    ISetupWizardShellProvisioner operatorProvisioner,
    ISetupWizardOperatorLauncher operatorLauncher,
    ILogoFilePicker? logoFilePicker = null,
    KioskProvisioner? kiosk = null,
    ISetupWizardRebootAction? reboot = null)
{
    // Потолок на один заход: зал в сотню мест — это уже не установка, а импорт, и такие вещи
    // делаются в панели, а не пачкой запросов из мастера.
    private const int MaxSeatsPerRun = 60;

    private readonly SetupWizardDeviceSetup deviceSetup = new(
        bootstrapWriter, completionAction, shellProvisioner, operatorProvisioner, operatorLauncher, kiosk);

    private string? accessToken;

    // Организация нужна для установочных запросов: у всех организационных маршрутов канонический
    // префикс с её идентификатором. Берётся из ответа входа — другого источника у мастера нет.
    private Guid? organizationId;

    public async Task<string?> HandleAsync(string webMessageJson, CancellationToken cancellationToken)
    {
        SetupWizardWebBridgeRequest? request;
        try
        {
            request = JsonSerializer.Deserialize(webMessageJson, SetupWizardBridgeJson.Default.SetupWizardWebBridgeRequest);
        }
        catch (JsonException)
        {
            return null;
        }

        if (request is null ||
            string.IsNullOrWhiteSpace(request.Type) ||
            string.IsNullOrWhiteSpace(request.RequestId) ||
            !request.Type.StartsWith("wizard:", StringComparison.Ordinal))
        {
            return null;
        }

        try
        {
            object payload = request.Type switch
            {
                "wizard:phoneSignIn" => await PhoneSignInAsync(request.Payload, cancellationToken),
                "wizard:signInByLogin" => await LoginSignInAsync(request.Payload, cancellationToken),
                "wizard:signInToClub" => await ClubSignInAsync(request.Payload, cancellationToken),
                "wizard:forgotByEmail" => await ForgotPasswordByEmailAsync(request.Payload, cancellationToken),
                "wizard:resetByEmail" => await ResetPasswordByEmailAsync(request.Payload, cancellationToken),
                "wizard:forgotByPhone" => await ForgotPasswordByPhoneAsync(request.Payload, cancellationToken),
                "wizard:resetByPhone" => await ResetPasswordByPhoneAsync(request.Payload, cancellationToken),
                "wizard:discoverAuth" => await DiscoverAuthenticatedAsync(cancellationToken),
                "wizard:createSeatAuth" => await CreateSeatAuthenticatedAsync(request.Payload, cancellationToken),
                "wizard:enrollAuth" => await EnrollAuthenticatedAsync(request.Payload, cancellationToken),
                "wizard:brandingPresets" => BrandingPresetList(),
                "wizard:inviteStaff" => await InviteStaffAsync(request.Payload, cancellationToken),
                "wizard:createSeats" => await CreateSeatsAsync(request.Payload, cancellationToken),
                "wizard:createTariff" => await CreateTariffAsync(request.Payload, cancellationToken),
                "wizard:saveBranding" => await SaveBrandingAsync(request.Payload, cancellationToken),
                "wizard:uploadLogo" => await UploadLogoAsync(request.Payload, cancellationToken),
                "wizard:provisionShell" => await FinalizeForRoleAsync(ReadProvisionRole(request.Payload), cancellationToken),
                "wizard:kioskStatus" => new WizardKioskStatus(deviceSetup.KioskInstalled),
                "wizard:removeKiosk" => await RemoveKioskAsync(cancellationToken),
                "wizard:reboot" => Reboot(),
                _ => throw new InvalidOperationException($"Unsupported host bridge request: {request.Type}.")
            };

            return CreateResponse(request.RequestId, ok: true, payload, error: null);
        }
        catch (SetupWizardApiException exception)
        {
            // Structured reset error (e.g. invalid_code with a remaining-attempts count):
            // forward the backend code and attempts so the inline SMS reset screen can show them.
            return CreateResponse(
                request.RequestId,
                ok: false,
                payload: null,
                new SetupWizardWebBridgeError(exception.Code, exception.Message, exception.RemainingAttempts));
        }
        catch (Exception exception) when (TransportCodeFor(exception) is not null)
        {
            // Обрыв связи не должен читаться как неверный ПИН или отказ шага: код общий для всех запросов.
            return CreateResponse(
                request.RequestId,
                ok: false,
                payload: null,
                new SetupWizardWebBridgeError(TransportCodeFor(exception)!, exception.Message));
        }
        catch (Exception exception) when (exception is InvalidOperationException or HttpRequestException or JsonException)
        {
            return CreateResponse(
                request.RequestId,
                ok: false,
                payload: null,
                new SetupWizardWebBridgeError(ErrorCodeFor(request.Type), exception.Message));
        }
        catch (Exception exception)
        {
            // General fallback: the enroll path can throw types not mapped above — File I/O under
            // %ProgramData% (UnauthorizedAccessException/IOException), SetEnvironmentVariable(Machine)
            // (SecurityException), a corrupt device key (CryptographicException). Return a structured
            // bridge error so the unknown type does not escape and crash the wizard.
            SetupWizardStartupLog.Write($"Unhandled host bridge error for '{request.Type}'.", exception);
            return CreateResponse(
                request.RequestId,
                ok: false,
                payload: null,
                new SetupWizardWebBridgeError(ErrorCodeFor(request.Type), exception.Message));
        }
    }

    // For gaming_pc: install the bundled Player Shell, then start the agent only on success.
    // For other roles: just start the agent. Returns the shell outcome for the finish screen.
    // The finish-screen retry sends the role so it re-runs the right install; default to gaming_pc
    // for backward compatibility when no role is supplied.
    private static string ReadProvisionRole(JsonElement payload)
    {
        if (payload.ValueKind == JsonValueKind.Object &&
            payload.TryGetProperty("role", out var role) &&
            role.ValueKind == JsonValueKind.String &&
            role.GetString() == DeviceRoleNames.ManagerWorkstation)
        {
            return DeviceRoleNames.ManagerWorkstation;
        }

        return DeviceRoleNames.GamingPc;
    }

    private Task<WizardShellOutcome> FinalizeForRoleAsync(string role, CancellationToken cancellationToken) =>
        deviceSetup.FinalizeForRoleAsync(role, cancellationToken);

    /// <summary>«Снять киоск» — см. <see cref="SetupWizardDeviceSetup.RemoveKiosk"/>.</summary>
    private Task<WizardKioskStatus> RemoveKioskAsync(CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        return Task.Run(() => new WizardKioskStatus(deviceSetup.RemoveKiosk()), CancellationToken.None);
    }

    private object Reboot()
    {
        (reboot ?? throw new InvalidOperationException("This wizard cannot restart the PC.")).Reboot();
        return new WizardEmpty();
    }

    private async Task<WizardPhoneSignInResult> PhoneSignInAsync(JsonElement payload, CancellationToken cancellationToken)
    {
        var request = DeserializePayload(payload, SetupWizardBridgeJson.Default.WizardPhoneSignInPayload);
        var phone = (request.Phone ?? string.Empty).Trim();
        var password = request.Password ?? string.Empty;
        if (phone.Length == 0 || password.Length == 0)
        {
            throw new InvalidOperationException("Phone and password are required.");
        }

        var response = await apiClient.SignInByPhoneAsync(phone, password, cancellationToken);
        accessToken = response.AccessToken;
        organizationId = response.OrganizationId;
        return new WizardPhoneSignInResult(response.DisplayName);
    }

    private async Task<object> LoginSignInAsync(JsonElement payload, CancellationToken cancellationToken)
    {
        var request = DeserializePayload(payload, SetupWizardBridgeJson.Default.WizardLoginPayload);
        var login = (request.Login ?? string.Empty).Trim();
        var password = request.Password ?? string.Empty;
        if (login.Length == 0 || password.Length == 0)
        {
            throw new InvalidOperationException("Login and password are required.");
        }

        var result = await apiClient.SignInByLoginAsync(login, password, cancellationToken);
        if (result.SignedIn is not null)
        {
            accessToken = result.SignedIn.AccessToken;
            organizationId = result.SignedIn.OrganizationId;
            return new WizardLoginResult(result.SignedIn.DisplayName, RequiresClubChoice: false, []);
        }

        // Several clubs share this login — the web shows a picker and re-submits via signInToClub.
        var clubs = result.Clubs.Select(club => new WizardClubChoice(club.OrganizationId, club.Name)).ToArray();
        return new WizardLoginResult(DisplayName: null, RequiresClubChoice: true, clubs);
    }

    private async Task<object> ClubSignInAsync(JsonElement payload, CancellationToken cancellationToken)
    {
        var request = DeserializePayload(payload, SetupWizardBridgeJson.Default.WizardClubSignInPayload);
        var login = (request.Login ?? string.Empty).Trim();
        var password = request.Password ?? string.Empty;
        var organizationId = ParseGuid(request.OrganizationId, nameof(request.OrganizationId));
        if (login.Length == 0 || password.Length == 0)
        {
            throw new InvalidOperationException("Login and password are required.");
        }

        var response = await apiClient.SignInToClubAsync(organizationId, login, password, cancellationToken);
        accessToken = response.AccessToken;
        this.organizationId = response.OrganizationId;
        return new WizardPhoneSignInResult(response.DisplayName);
    }

    private async Task<object> ForgotPasswordByEmailAsync(JsonElement payload, CancellationToken cancellationToken)
    {
        var request = DeserializePayload(payload, SetupWizardBridgeJson.Default.WizardForgotByEmailPayload);
        var userNameOrEmail = (request.UserNameOrEmail ?? string.Empty).Trim();
        if (userNameOrEmail.Length == 0)
        {
            throw new InvalidOperationException("Login or email is required.");
        }

        await apiClient.ForgotPasswordByEmailAsync(userNameOrEmail, cancellationToken);
        return new WizardOk(true);
    }

    private async Task<object> ResetPasswordByEmailAsync(JsonElement payload, CancellationToken cancellationToken)
    {
        var request = DeserializePayload(payload, SetupWizardBridgeJson.Default.WizardResetByEmailPayload);
        var userNameOrEmail = (request.UserNameOrEmail ?? string.Empty).Trim();
        var code = (request.Code ?? string.Empty).Trim();
        var newPassword = request.NewPassword ?? string.Empty;
        if (userNameOrEmail.Length == 0 || code.Length == 0 || newPassword.Length == 0)
        {
            throw new InvalidOperationException("Login or email, code, and new password are required.");
        }

        await apiClient.ResetPasswordByEmailAsync(userNameOrEmail, code, newPassword, cancellationToken);
        return new WizardOk(true);
    }

    private async Task<object> ForgotPasswordByPhoneAsync(JsonElement payload, CancellationToken cancellationToken)
    {
        var request = DeserializePayload(payload, SetupWizardBridgeJson.Default.WizardForgotByPhonePayload);
        var phone = (request.PhoneNumber ?? string.Empty).Trim();
        if (phone.Length == 0)
        {
            throw new InvalidOperationException("Phone number is required.");
        }

        await apiClient.ForgotPasswordByPhoneAsync(phone, cancellationToken);
        return new WizardOk(true);
    }

    private async Task<object> ResetPasswordByPhoneAsync(JsonElement payload, CancellationToken cancellationToken)
    {
        var request = DeserializePayload(payload, SetupWizardBridgeJson.Default.WizardResetByPhonePayload);
        var phone = (request.PhoneNumber ?? string.Empty).Trim();
        var code = (request.Code ?? string.Empty).Trim();
        var newPassword = request.NewPassword ?? string.Empty;
        if (phone.Length == 0 || code.Length == 0 || newPassword.Length == 0)
        {
            throw new InvalidOperationException("Phone, code, and new password are required.");
        }

        await apiClient.ResetPasswordByPhoneAsync(phone, code, newPassword, cancellationToken);
        return new WizardOk(true);
    }

    // Картинки пресетов лежат на платформе: сюда едет их адрес, а не копия графики, чтобы у
    // мастера и у приложения игрока логотип был одним и тем же файлом.
    private static object BrandingPresetList() =>
        new WizardBrandingPresets(
            BrandingPresets.Ids
                .Select(id => new WizardBrandingPreset(id, BrandingPresets.Url(SetupWizardDefaults.PlatformBaseUrl, id)))
                .ToArray());

    // Свой логотип: окно выбора файла открывает нативный хост — у WebView2 своего нет, а тащить
    // путь к файлу из веба было бы и небезопасно, и невозможно.
    private async Task<object> UploadLogoAsync(JsonElement payload, CancellationToken cancellationToken)
    {
        if (logoFilePicker is null)
        {
            throw new InvalidOperationException("File picker is unavailable in this host.");
        }

        var request = DeserializePayload(payload, SetupWizardBridgeJson.Default.WizardUploadLogoPayload);
        var filePath = logoFilePicker.PickImage();
        if (string.IsNullOrWhiteSpace(filePath))
        {
            // Человек закрыл диалог — это не ошибка, экран просто остаётся как был.
            return new WizardLogoUploaded(null);
        }

        var media = await apiClient.UploadOrganizationLogoAsync(
            RequireOrganizationId(),
            ParseGuid(request.BranchId, nameof(request.BranchId)),
            RequireAccessToken(),
            filePath,
            cancellationToken);

        return new WizardLogoUploaded(media.Url);
    }

    private async Task<object> SaveBrandingAsync(JsonElement payload, CancellationToken cancellationToken)
    {
        var request = DeserializePayload(payload, SetupWizardBridgeJson.Default.WizardBrandingPayload);
        await apiClient.UpdateBrandingAsync(
            RequireOrganizationId(),
            RequireAccessToken(),
            string.IsNullOrWhiteSpace(request.LogoUrl) ? null : request.LogoUrl.Trim(),
            string.IsNullOrWhiteSpace(request.AccentColor) ? null : request.AccentColor.Trim(),
            cancellationToken);

        return new WizardBrandingSaved(true);
    }

    private async Task<object> InviteStaffAsync(JsonElement payload, CancellationToken cancellationToken)
    {
        var request = DeserializePayload(payload, SetupWizardBridgeJson.Default.WizardStaffInvitePayload);
        var displayName = (request.DisplayName ?? string.Empty).Trim();
        var phoneNumber = (request.PhoneNumber ?? string.Empty).Trim();
        var roleName = (request.RoleName ?? string.Empty).Trim();
        if (displayName.Length == 0 || phoneNumber.Length == 0 || roleName.Length == 0)
        {
            throw new InvalidOperationException("Name, phone and role are required.");
        }

        var invite = await apiClient.InviteStaffAsync(
            RequireOrganizationId(),
            ParseGuid(request.BranchId, nameof(request.BranchId)),
            RequireAccessToken(),
            displayName,
            phoneNumber,
            roleName,
            cancellationToken);

        return new WizardStaffInvited(displayName, roleName, invite.Code, invite.ExpiresAtUtc);
    }

    // Зал заводится пачкой: «ПК-1»…«ПК-N». Сервер создаёт места по одному и идемпотентен по имени,
    // поэтому повтор шага не плодит дубликаты, а докладывает недостающие.
    private async Task<object> CreateSeatsAsync(JsonElement payload, CancellationToken cancellationToken)
    {
        var request = DeserializePayload(payload, SetupWizardBridgeJson.Default.WizardCreateSeatsPayload);
        var prefix = (request.NamePrefix ?? string.Empty).Trim();
        if (prefix.Length == 0)
        {
            throw new InvalidOperationException("Seat name prefix is required.");
        }

        if (request.Count is not > 0 or > MaxSeatsPerRun)
        {
            throw new InvalidOperationException($"Seat count must be between 1 and {MaxSeatsPerRun}.");
        }

        var organizationId = RequireOrganizationId();
        var branchId = ParseGuid(request.BranchId, nameof(request.BranchId));
        var zoneId = ParseGuid(request.ZoneId, nameof(request.ZoneId));
        var accessToken = RequireAccessToken();

        var created = new List<string>();
        for (var number = 1; number <= request.Count; number++)
        {
            var seat = await apiClient.CreateSeatAuthenticatedAsync(
                organizationId, accessToken, branchId, zoneId, $"{prefix}-{number}", cancellationToken);
            created.Add(seat.Name);
        }

        return new WizardSeatsCreated(created);
    }

    private async Task<object> CreateTariffAsync(JsonElement payload, CancellationToken cancellationToken)
    {
        var request = DeserializePayload(payload, SetupWizardBridgeJson.Default.WizardCreateTariffPayload);
        var name = (request.Name ?? string.Empty).Trim();
        if (name.Length == 0 || request.PricePerHourMinorUnits is not > 0)
        {
            throw new InvalidOperationException("Tariff name and price are required.");
        }

        var tariff = await apiClient.CreateTariffAsync(
            RequireOrganizationId(),
            ParseGuid(request.BranchId, nameof(request.BranchId)),
            RequireAccessToken(),
            name,
            request.PricePerHourMinorUnits.Value,
            cancellationToken);

        return new WizardTariffCreated(tariff.Name);
    }

    private Guid RequireOrganizationId() =>
        organizationId ?? throw new InvalidOperationException("Sign in before running install requests.");

    private string RequireAccessToken() =>
        string.IsNullOrEmpty(accessToken)
            ? throw new InvalidOperationException("Sign in with your phone before continuing.")
            : accessToken;

    private async Task<WizardDiscoverResult> DiscoverAuthenticatedAsync(CancellationToken cancellationToken)
    {
        var response = await apiClient.DiscoverAuthenticatedAsync(
            RequireOrganizationId(), RequireAccessToken(), cancellationToken);
        var branches = response.Branches
            .OrderBy(branch => branch.Name, StringComparer.OrdinalIgnoreCase)
            .Select(MapBranch)
            .ToArray();
        return new WizardDiscoverResult(response.OwnerDisplayName, branches, response.BrandingConfigured);
    }

    private async Task<WizardSeat> CreateSeatAuthenticatedAsync(JsonElement payload, CancellationToken cancellationToken)
    {
        var request = DeserializePayload(payload, SetupWizardBridgeJson.Default.WizardCreateSeatAuthPayload);
        var branchId = ParseGuid(request.BranchId, nameof(request.BranchId));
        var zoneId = ParseGuid(request.ZoneId, nameof(request.ZoneId));
        var name = (request.Name ?? string.Empty).Trim();
        if (name.Length == 0)
        {
            throw new InvalidOperationException("Seat name is required.");
        }

        var created = await apiClient.CreateSeatAuthenticatedAsync(
            RequireOrganizationId(), RequireAccessToken(), branchId, zoneId, name, cancellationToken);
        return new WizardSeat(
            created.SeatId,
            created.Name,
            created.ZoneId,
            ZoneName: request.ZoneName ?? string.Empty,
            created.SortOrder,
            Status: "Free",
            DeviceId: null,
            DeviceName: null,
            IsOnline: null);
    }

    private async Task<WizardEnrollResult> EnrollAuthenticatedAsync(JsonElement payload, CancellationToken cancellationToken)
    {
        var request = DeserializePayload(payload, SetupWizardBridgeJson.Default.WizardEnrollAuthPayload);
        var branchId = ParseGuid(request.BranchId, nameof(request.BranchId));
        var role = (request.Role ?? string.Empty).Trim();
        if (role is not (DeviceRoleNames.GamingPc or DeviceRoleNames.ManagerWorkstation))
        {
            throw new InvalidOperationException("Role must be GamingPc or ManagerWorkstation.");
        }

        Guid? seatId = null;
        if (role == DeviceRoleNames.GamingPc)
        {
            if (string.IsNullOrWhiteSpace(request.SeatId))
            {
                throw new InvalidOperationException("Seat is required for a gaming PC.");
            }
            seatId = ParseGuid(request.SeatId, nameof(request.SeatId));
        }

        var displayName = string.IsNullOrWhiteSpace(request.DisplayName)
            ? machineInfo.MachineName
            : request.DisplayName.Trim();

        var publicKey = await deviceKeyStore.GetOrCreatePublicKeyPemAsync(cancellationToken);
        var response = await apiClient.EnrollAuthenticatedAsync(
            RequireOrganizationId(),
            RequireAccessToken(),
            new AuthenticatedInstallEnrollRequest(
                branchId,
                seatId,
                role,
                displayName,
                machineInfo.MachineName,
                publicKey),
            cancellationToken);

        await deviceSetup.WriteBootstrapAsync(response, role);
        var shell = await FinalizeForRoleAsync(role, cancellationToken);

        return new WizardEnrollResult(
            response.OrganizationId,
            response.BranchId,
            response.DeviceId,
            role,
            displayName,
            machineInfo.MachineName,
            response.EnrollmentState,
            response.ApiBaseUrl,
            response.UpdateChannel,
            shell);
    }

    private static WizardBranch MapBranch(InstallBranchDto branch)
    {
        var zoneLookup = branch.FloorMap.Zones
            .OrderBy(zone => zone.SortOrder)
            .ToDictionary(zone => zone.ZoneId, zone => zone);

        var zones = branch.FloorMap.Zones
            .OrderBy(zone => zone.SortOrder)
            .Select(zone => new WizardZone(zone.ZoneId, zone.Name, zone.SortOrder))
            .ToArray();

        var seats = branch.FloorMap.Seats
            .OrderBy(seat => ZoneSortOrder(zoneLookup, seat.ZoneId))
            .ThenBy(seat => seat.SortOrder)
            .ThenBy(seat => seat.SeatName, StringComparer.OrdinalIgnoreCase)
            .Select(seat => new WizardSeat(
                seat.SeatId,
                seat.SeatName,
                seat.ZoneId,
                seat.ZoneName,
                seat.SortOrder,
                seat.State,
                seat.DeviceId,
                seat.DeviceName,
                seat.IsDeviceOnline))
            .ToArray();

        return new WizardBranch(
            branch.BranchId,
            branch.Slug,
            branch.Name,
            zones,
            seats,
            branch.FreeSeatIds.ToArray(),
            branch.HasTariff,
            branch.HasStaffBesidesOwner);
    }

    private static int ZoneSortOrder(IDictionary<Guid, FloorMapZoneDto> lookup, Guid zoneId) =>
        lookup.TryGetValue(zoneId, out var zone) ? zone.SortOrder : int.MaxValue;

    private static Guid ParseGuid(string? value, string fieldName)
    {
        if (!Guid.TryParse(value, out var parsed) || parsed == Guid.Empty)
        {
            throw new InvalidOperationException($"{fieldName} must be a valid GUID.");
        }

        return parsed;
    }

    private static T DeserializePayload<T>(JsonElement payload, JsonTypeInfo<T> typeInfo)
    {
        if (payload.ValueKind is JsonValueKind.Undefined or JsonValueKind.Null)
        {
            throw new InvalidOperationException("Host bridge payload is required.");
        }

        return payload.Deserialize(typeInfo)
            ?? throw new InvalidOperationException("Host bridge payload is invalid.");
    }

    /// <summary>Сервер не дозвались, не дождались или он отказал сам. null — это не про связь.</summary>
    private static string? TransportCodeFor(Exception exception) => exception switch
    {
        // Так HttpClient сообщает о своём пределе ожидания.
        OperationCanceledException { InnerException: TimeoutException } => "wizard_server_timeout",
        HttpRequestException { StatusCode: null } => "wizard_no_connection",
        HttpRequestException { StatusCode: HttpStatusCode.RequestTimeout or HttpStatusCode.GatewayTimeout } => "wizard_server_timeout",
        HttpRequestException { StatusCode: HttpStatusCode.TooManyRequests } => "wizard_rate_limited",
        HttpRequestException { StatusCode: >= HttpStatusCode.InternalServerError } => "wizard_server_error",
        // Не про связь, но и не про этот шаг: у роли нет права ставить ПК, повтор не поможет.
        HttpRequestException { StatusCode: HttpStatusCode.Forbidden } => "wizard_forbidden",
        _ => null
    };

    private static string ErrorCodeFor(string? requestType) => requestType switch
    {
        "wizard:phoneSignIn" => "wizard_phone_sign_in_failed",
        "wizard:signInByLogin" => "wizard_sign_in_failed",
        "wizard:signInToClub" => "wizard_sign_in_failed",
        "wizard:forgotByEmail" => "wizard_forgot_password_failed",
        "wizard:resetByEmail" => "wizard_reset_password_failed",
        "wizard:forgotByPhone" => "wizard_forgot_password_failed",
        "wizard:resetByPhone" => "wizard_reset_password_failed",
        "wizard:discoverAuth" => "wizard_discover_failed",
        "wizard:createSeatAuth" => "wizard_create_seat_failed",
        "wizard:enrollAuth" => "wizard_enroll_failed",
        "wizard:provisionShell" => "wizard_shell_provision_failed",
        "wizard:removeKiosk" => "wizard_kiosk_remove_failed",
        "wizard:reboot" => "wizard_reboot_failed",
        // Шаги настройки клуба. Без своих кодов все четыре падали в общий wizard_request_failed,
        // и экран не мог сказать даже, что именно не получилось.
        "wizard:brandingPresets" => "wizard_branding_presets_failed",
        "wizard:uploadLogo" => "wizard_upload_logo_failed",
        "wizard:saveBranding" => "wizard_save_branding_failed",
        "wizard:inviteStaff" => "wizard_invite_staff_failed",
        "wizard:createSeats" => "wizard_create_seats_failed",
        "wizard:createTariff" => "wizard_create_tariff_failed",
        _ => "wizard_request_failed"
    };

    private static string CreateResponse(
        string requestId,
        bool ok,
        object? payload,
        SetupWizardWebBridgeError? error)
    {
        return JsonSerializer.Serialize(
            new SetupWizardWebBridgeResponse("host:response", requestId, ok, payload, error),
            SetupWizardBridgeJson.Default.SetupWizardWebBridgeResponse);
    }

    internal sealed record SetupWizardWebBridgeRequest(
        string? Type,
        string? RequestId,
        JsonElement Payload);

    internal sealed record SetupWizardWebBridgeResponse(
        string Type,
        string RequestId,
        bool Ok,
        [property: JsonIgnore(Condition = JsonIgnoreCondition.Never)]
        object? Payload,
        SetupWizardWebBridgeError? Error);

    internal sealed record SetupWizardWebBridgeError(string Code, string Message, int? RemainingAttempts = null);

    internal sealed record WizardPhoneSignInPayload(string? Phone, string? Password);

    internal sealed record WizardLoginPayload(string? Login, string? Password);

    internal sealed record WizardClubSignInPayload(string? OrganizationId, string? Login, string? Password);

    internal sealed record WizardForgotByEmailPayload(string? UserNameOrEmail);

    internal sealed record WizardResetByEmailPayload(string? UserNameOrEmail, string? Code, string? NewPassword);

    internal sealed record WizardForgotByPhonePayload(string? PhoneNumber);

    internal sealed record WizardResetByPhonePayload(string? PhoneNumber, string? Code, string? NewPassword);

    internal sealed record WizardCreateSeatAuthPayload(
        string? BranchId,
        string? ZoneId,
        string? ZoneName,
        string? Name);

    internal sealed record WizardEnrollAuthPayload(
        string? BranchId,
        string? SeatId,
        string? Role,
        string? DisplayName);

    internal sealed record WizardPhoneSignInResult(string DisplayName);

    internal sealed record WizardLoginResult(
        string? DisplayName,
        bool RequiresClubChoice,
        IReadOnlyList<WizardClubChoice> Clubs);

    internal sealed record WizardClubChoice(Guid OrganizationId, string Name);

    internal sealed record WizardBrandingPayload(string? LogoUrl, string? AccentColor);

    internal sealed record WizardBrandingPreset(string Id, string Url);

    internal sealed record WizardBrandingPresets(IReadOnlyList<WizardBrandingPreset> Presets);

    internal sealed record WizardBrandingSaved(bool Saved);

    internal sealed record WizardUploadLogoPayload(string? BranchId);

    internal sealed record WizardLogoUploaded(string? LogoUrl);

    internal sealed record WizardStaffInvitePayload(string? BranchId, string? DisplayName, string? PhoneNumber, string? RoleName);

    internal sealed record WizardStaffInvited(string DisplayName, string RoleName, string Code, DateTimeOffset ExpiresAtUtc);

    internal sealed record WizardCreateSeatsPayload(string? BranchId, string? ZoneId, string? NamePrefix, int? Count);

    internal sealed record WizardSeatsCreated(IReadOnlyList<string> Names);

    internal sealed record WizardCreateTariffPayload(string? BranchId, string? Name, long? PricePerHourMinorUnits);

    internal sealed record WizardTariffCreated(string Name);

    internal sealed record WizardDiscoverResult(
        string OwnerName,
        IReadOnlyList<WizardBranch> Branches,
        bool BrandingConfigured);

    internal sealed record WizardBranch(
        Guid BranchId,
        string BranchSlug,
        string BranchName,
        IReadOnlyList<WizardZone> Zones,
        IReadOnlyList<WizardSeat> Seats,
        IReadOnlyList<Guid> FreeSeatIds,
        bool HasTariff,
        bool HasStaffBesidesOwner);

    internal sealed record WizardZone(Guid ZoneId, string Name, int SortOrder);

    internal sealed record WizardSeat(
        Guid SeatId,
        string PcName,
        Guid ZoneId,
        string ZoneName,
        int SortOrder,
        string Status,
        Guid? DeviceId,
        string? DeviceName,
        bool? IsOnline);

    internal sealed record WizardEnrollResult(
        Guid OrganizationId,
        Guid BranchId,
        Guid DeviceId,
        string Role,
        string DisplayName,
        string MachineName,
        string EnrollmentState,
        string ApiBaseUrl,
        string UpdateChannel,
        WizardShellOutcome Shell);

    internal sealed record WizardKioskStatus(bool Installed);

    internal sealed record WizardOk(bool Ok);

    internal sealed record WizardEmpty();
}
