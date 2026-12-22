namespace AFK4.Shared.Contracts.Devices;

/// <summary>
/// Почему сервер не принял решение по устройству в очереди на подключение. Без кода Панель
/// показывала английскую фразу сервера или общее «данные не приняты».
/// </summary>
public static class DeviceEnrollmentErrorCodeNames
{
    /// <summary>Устройство уже отклонили или удалили: одобрить его нельзя, только подключить заново.</summary>
    public const string NotApprovable = "device_not_approvable";

    /// <summary>Устройство уже одобрено: отклонять поздно, его можно только удалить.</summary>
    public const string AlreadyApproved = "device_already_approved";

    /// <summary>Устройство уже удалено.</summary>
    public const string AlreadyRemoved = "device_already_removed";
}
