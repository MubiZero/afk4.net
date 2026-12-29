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

    /// <summary>Два действия встретились: это не принято, а первое могло пройти. Повтор с тем же ключом безопасен.</summary>
    public const string ConcurrentChange = "concurrent_change";

    /// <summary>Строка длиннее, чем вмещает поле.</summary>
    public const string TooLong = "too_long";

    /// <summary>Запрос нельзя разобрать: не тот тип, пустое обязательное поле, непригодный символ или дата.</summary>
    public const string InvalidRequest = "invalid_request";

    /// <summary>Сбой сервера: в ответе есть traceId, по нему его находят в журнале.</summary>
    public const string ServerError = "server_error";
}
