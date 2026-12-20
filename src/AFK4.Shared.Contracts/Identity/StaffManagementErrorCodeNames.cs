namespace AFK4.Shared.Contracts.Identity;

/// <summary>
/// Почему сервер не дал изменить сотрудника: роли, филиалы, отключение. Отказы по правилу, а не
/// по сбою, поэтому Панель называет причину и того, кто может сделать это вместо человека.
/// </summary>
public static class StaffManagementErrorCodeNames
{
    /// <summary>Себя из филиала не убирают: так легко остаться без доступа.</summary>
    public const string RemoveSelf = "staff_remove_self";

    /// <summary>Владельца клуба из филиала не убирают.</summary>
    public const string RemoveOwner = "staff_remove_owner";

    /// <summary>Владельца и управляющего филиалом меняет только владелец клуба.</summary>
    public const string TargetOutranks = "staff_target_outranks";

    /// <summary>Свою учётную запись не отключают: выйти из неё обратно будет нельзя.</summary>
    public const string DeactivateSelf = "staff_deactivate_self";
}
