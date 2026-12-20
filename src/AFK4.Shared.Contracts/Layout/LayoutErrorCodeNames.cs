namespace AFK4.Shared.Contracts.Layout;

/// <summary>
/// Почему сервер не принял правку схемы залов и мест. Раньше отказ ехал английской фразой
/// («Zone must be empty before deletion.»), и владелец не понимал, что делать дальше: Панель
/// показывала одно «данные не приняты». По коду она называет причину и следующий шаг.
/// </summary>
public static class LayoutErrorCodeNames
{
    /// <summary>Зала нет: его удалили в другом окне или он из другого филиала.</summary>
    public const string ZoneNotFound = "zone_not_found";

    /// <summary>В филиале уже есть зал с таким названием.</summary>
    public const string ZoneNameTaken = "zone_name_taken";

    /// <summary>В зале есть места: удалять можно только пустой зал.</summary>
    public const string ZoneNotEmpty = "zone_not_empty";

    /// <summary>Места нет: его удалили в другом окне или оно из другого филиала.</summary>
    public const string SeatNotFound = "seat_not_found";

    /// <summary>В зале уже есть место с таким названием.</summary>
    public const string SeatNameTaken = "seat_name_taken";

    /// <summary>К месту привязано устройство: сначала его надо отвязать.</summary>
    public const string SeatHasDevice = "seat_has_device";

    /// <summary>На месте уже были сессии: удалить его нельзя, история нужна отчётам.</summary>
    public const string SeatHasSessionHistory = "seat_has_session_history";
}
