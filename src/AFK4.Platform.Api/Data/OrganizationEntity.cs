using AFK4.Shared.Contracts.Platform.Organizations;

namespace AFK4.Platform.Api.Data;

public sealed class OrganizationEntity
{
    public Guid OrganizationId { get; set; }

    public string Slug { get; set; } = string.Empty;

    public string Name { get; set; } = string.Empty;

    public string? ContactEmail { get; set; }

    public string? ContactPhone { get; set; }

    public string? LegalDetails { get; set; }

    public string? LogoUrl { get; set; }

    public string? AccentColor { get; set; }

    public string Status { get; set; } = OrganizationStatusNames.Active;

    public string? StatusReason { get; set; }

    public DateTimeOffset? StatusChangedAtUtc { get; set; }

    public string PlanCode { get; set; } = "starter";

    /// <summary>Код «Приведи клуб»: клуб, подключившийся по нему и начавший платить, дарит месяц.</summary>
    public string? ReferralCode { get; set; }

    /// <summary>Кто привёл этот клуб.</summary>
    public Guid? ReferredByOrganizationId { get; set; }

    /// <summary>Когда пригласившему начислен бесплатный месяц — один раз за клуб.</summary>
    public DateTimeOffset? ReferralRewardedAtUtc { get; set; }

    public string SubscriptionStatus { get; set; } = "trial";

    public string LimitsJson { get; set; } = "{}";

    /// <summary>
    /// Раньше этой даты стирать нельзя. Ставится при переводе в «уходит», по умолчанию через
    /// месяц: всё это время данные целы и клуб возвращается в работу сменой статуса. Передумать —
    /// нормальный сценарий, а не исключение.
    /// </summary>
    public DateTimeOffset? PurgeEligibleAtUtc { get; set; }

    /// <summary>Когда клуб стёрли. Вместе со статусом отличает «ушёл и стёрт» от «собирается уйти».</summary>
    public DateTimeOffset? PurgedAtUtc { get; set; }

    public DateTimeOffset CreatedAtUtc { get; set; }

    public DateTimeOffset UpdatedAtUtc { get; set; }

    /// <summary>
    /// Канал обновлений клуба (<see cref="AFK4.Shared.Contracts.Updates.UpdateChannelNames"/>). Задан: проверка
    /// обновлений берёт его вместо канала, с которым ПК поставили. Пусто: канал установки ПК. Именно пустая
    /// строка, а не null: прошлая версия сервера обязана читать эту строку после отката выпуска.
    /// </summary>
    public string UpdateChannel { get; set; } = string.Empty;

    /// <summary>Версия, выше которой ПК клуба ничего не предлагается; null: последняя версия канала.</summary>
    public string? PinnedClientVersion { get; set; }
}
