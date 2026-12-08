using AFK4.Platform.Api.Identity;
using AFK4.Shared.Contracts.Branches;
using AFK4.Shared.Contracts.Common;
using AFK4.Shared.Contracts.Identity;
using AFK4.Shared.Contracts.Reports;
using Microsoft.EntityFrameworkCore;

namespace AFK4.Platform.Api.Endpoints;

internal static partial class EndpointHelpers
{
    public static string? ValidateCreateReportScheduleRequest(CreateReportScheduleRequest request)
    {
        if (request.OrganizationId == Guid.Empty)
        {
            return "OrganizationId is required.";
        }

        if (!ScheduledReportTypeNames.All.Contains(request.ReportType))
        {
            return $"ReportType must be one of: {string.Join(", ", ScheduledReportTypeNames.All)}.";
        }

        if (!ReportScheduleFrequencyNames.All.Contains(request.Frequency))
        {
            return $"Frequency must be one of: {string.Join(", ", ReportScheduleFrequencyNames.All)}.";
        }

        return null;
    }

    public static string? ValidateUpdateReportScheduleRequest(UpdateReportScheduleRequest request)
    {
        if (request.OrganizationId == Guid.Empty)
        {
            return "OrganizationId is required.";
        }

        // Пустая правка — не «готово»: ответить успехом значит подтвердить изменение, которого не было.
        if (request.Frequency is null && request.IsActive is null)
        {
            return "Schedule update must carry a frequency or a pause change.";
        }

        if (request.Frequency is not null && !ReportScheduleFrequencyNames.All.Contains(request.Frequency))
        {
            return $"Frequency must be one of: {string.Join(", ", ReportScheduleFrequencyNames.All)}.";
        }

        return null;
    }

    public static string? ValidateCreateStaffInviteRequest(CreateStaffInviteRequest request)
    {
        if (request.OrganizationId == Guid.Empty)
        {
            return "OrganizationId is required.";
        }

        if (string.IsNullOrWhiteSpace(request.UserName))
        {
            return "UserName is required.";
        }

        if (string.IsNullOrWhiteSpace(request.DisplayName))
        {
            return "DisplayName is required.";
        }

        // Телефон обязателен, почта — нет: приглашение едет SMS, а почты у администратора зала
        // может не быть вовсе. Названная почта обязана быть похожей на почту.
        //
        // Номер — единственная причина отказа, которую человек за мастером установки правит сам,
        // поэтому она называется кодом: остальные означают ошибку клиента, а не ввода.
        if (PhoneNumberNormalizer.Normalize(request.PhoneNumber) is null)
        {
            return "A valid PhoneNumber is required to send the invite.";
        }

        if (request.Email is not null
            && (string.IsNullOrWhiteSpace(request.Email) || !request.Email.Contains('@', StringComparison.Ordinal)))
        {
            return "Email must be a valid address when provided.";
        }

        return ValidateOrganizationRoleNames(request.RoleNames);
    }

    public static string? ValidateUpdateStaffUserProfileRequest(UpdateStaffUserProfileRequest request)
    {
        if (request.OrganizationId == Guid.Empty)
        {
            return "OrganizationId is required.";
        }

        if (string.IsNullOrWhiteSpace(request.UserName))
        {
            return "UserName is required.";
        }

        if (request.UserName.Trim().Length > NameLimits.UserNameMax)
        {
            return $"UserName must contain {NameLimits.UserNameMax} characters or fewer.";
        }

        if (string.IsNullOrWhiteSpace(request.DisplayName))
        {
            return "DisplayName is required.";
        }

        return request.DisplayName.Trim().Length <= 160
            ? null
            : "DisplayName must contain 160 characters or fewer.";
    }

    /// <summary>
    /// Вход сотрудника — тот же ПИН-код из шести цифр, что и у всех остальных
    /// (<see cref="PinFormat"/>). Не пароль: его набирают вручную на каждой машине при установке,
    /// а перебор коротких больше не бесконечен — пять промахов подряд запирают учётную запись на
    /// четверть часа (PasswordHashingStaffCredentialService). Экраны читают то же правило из
    /// @afk4/contracts, совпадение стережёт pinPolicy.test.ts.
    /// </summary>
    public static string? ValidateStaffPin(string pin)
    {
        return PinFormat.IsWellFormed(pin)
            ? null
            : $"PIN must contain exactly {PinFormat.Length} digits.";
    }

    public static string? ValidateOrganizationRoleNames(IReadOnlyList<string> roleNames)
    {
        if (roleNames.Count == 0)
        {
            return "At least one role is required.";
        }

        return roleNames.All(IsAssignableBranchStaffRole)
            ? null
            : "Unsupported branch staff role name.";
    }

    public static bool IsAssignableBranchStaffRole(string roleName)
    {
        return roleName.Trim() is
            OrganizationRoleNames.BranchManager or
            OrganizationRoleNames.ShiftSupervisor or
            OrganizationRoleNames.Operator or
            OrganizationRoleNames.Technician or
            OrganizationRoleNames.Accountant;
    }

    public static string? ValidateUpdateBranchProfileRequest(UpdateBranchProfileRequest request)
    {
        if (request.OrganizationId == Guid.Empty)
        {
            return "OrganizationId is required.";
        }

        if (string.IsNullOrWhiteSpace(request.Name))
        {
            return "Name is required.";
        }

        if (request.Name.Trim().Length > NameLimits.NameMax)
        {
            return $"Name must contain {NameLimits.NameMax} characters or fewer.";
        }

        if (string.IsNullOrWhiteSpace(request.City))
        {
            return "City is required.";
        }

        if (request.City.Trim().Length > 120)
        {
            return "City must contain 120 characters or fewer.";
        }

        if ((request.Description?.Length ?? 0) > 500) return "Description must contain 500 characters or fewer.";
        if ((request.Address?.Length ?? 0) > 300) return "Address must contain 300 characters or fewer.";
        if ((request.Phone?.Length ?? 0) > 40) return "Phone must contain 40 characters or fewer.";
        if ((request.Telegram?.Length ?? 0) > 120) return "Telegram must contain 120 characters or fewer.";
        if ((request.Website?.Length ?? 0) > 300) return "Website must contain 300 characters or fewer.";
        if ((request.CoverImageUrl?.Length ?? 0) > 600) return "CoverImageUrl must contain 600 characters or fewer.";

        var photos = AFK4.Platform.Api.Branches.BranchPhotos.Validate(request.Photos);
        if (photos is not null) return photos;

        // Координаты приходят из карты, но прийти могут и из формы: точка за пределами глобуса
        // поставит клуб в никуда, и на карте это будет выглядеть поломкой карты, а не опечаткой.
        if (request.Latitude is < -90 or > 90) return "Latitude must be between -90 and 90.";
        if (request.Longitude is < -180 or > 180) return "Longitude must be between -180 and 180.";
        if (request.Latitude is null != (request.Longitude is null))
        {
            return "Latitude and Longitude must be provided together.";
        }

        if (string.IsNullOrWhiteSpace(request.TimeZone) || request.TimeZone.Length > 64)
        {
            return "TimeZone is required and must contain 64 characters or fewer.";
        }

        if (string.IsNullOrWhiteSpace(request.Locale) || request.Locale.Length > 8)
        {
            return "Locale is required and must contain 8 characters or fewer.";
        }

        return AFK4.Platform.Api.Branches.BranchWorkingHours.Validate(request.WorkingHours);
    }
}
