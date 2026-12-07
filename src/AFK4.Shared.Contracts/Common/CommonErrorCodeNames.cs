namespace AFK4.Shared.Contracts.Common;

/// <summary>
/// Коды отказа, общие для многих команд: повтор запроса, гонка версий, чужая организация.
/// Живут здесь, а не в каждом сервисе строкой: экраны переводят их по этим константам.
/// </summary>
public static class CommonErrorCodeNames
{
    /// <summary>Тот же ключ повтора пришёл с другим запросом.</summary>
    public const string IdempotencyConflict = "idempotency_conflict";

    /// <summary>Команда с деньгами пришла без ключа повтора.</summary>
    public const string IdempotencyKeyRequired = "idempotency_key_required";

    /// <summary>Запись изменили с тех пор, как экран её прочитал.</summary>
    public const string VersionConflict = "version_conflict";

    /// <summary>Ссылка ведёт в другую организацию.</summary>
    public const string OrganizationMismatch = "organization_mismatch";
}
