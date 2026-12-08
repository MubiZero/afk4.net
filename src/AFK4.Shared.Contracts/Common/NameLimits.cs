namespace AFK4.Shared.Contracts.Common;

/// <summary>
/// Длины имён, общие для сервера, колонок базы и форм. Раньше число жило в каждом сервисе и
/// в схеме отдельно: поправили бы одно, и форма пропускала бы то, что сервер отклоняет.
/// </summary>
public static class NameLimits
{
    /// <summary>Название клуба, филиала, тарифа и отображаемое имя человека.</summary>
    public const int NameMax = 160;

    /// <summary>Логин сотрудника.</summary>
    public const int UserNameMax = 256;
}
