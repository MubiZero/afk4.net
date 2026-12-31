using AFK4.Shared.Contracts.Games;

namespace AFK4.Platform.Api.Data;

/// <summary>Игра в каталоге платформы. Не удаляется — снимается с публикации: на неё ссылаются клубы.</summary>
public sealed class CatalogGameEntity
{
    public Guid CatalogGameId { get; set; }

    public string Name { get; set; } = string.Empty;

    public string? Description { get; set; }

    public string? Genre { get; set; }

    public int? MinAge { get; set; }

    public string LaunchKind { get; set; } = string.Empty;

    public string? LaunchTarget { get; set; }

    public string? CoverUrl { get; set; }

    public bool IsPublished { get; set; }

    /// <summary>В игре античит: поверх неё окно клуба не рисуется (InGameAccess.Resolve).</summary>
    public bool HasAntiCheat { get; set; }

    /// <summary>Как игрок попадает в оболочку из игры: одно из InGameAccessNames.</summary>
    public string InGameAccess { get; set; } = InGameAccessNames.Auto;

    public DateTimeOffset CreatedAtUtc { get; set; }

    public DateTimeOffset UpdatedAtUtc { get; set; }

    public Guid? UpdatedByPlatformAdminUserId { get; set; }
}

/// <summary>Игра в библиотеке филиала.</summary>
public sealed class BranchGameEntity
{
    public Guid BranchGameId { get; set; }

    public Guid OrganizationId { get; set; }

    public Guid BranchId { get; set; }

    public Guid? CatalogGameId { get; set; }

    public string Name { get; set; } = string.Empty;

    public string? Genre { get; set; }

    public int? MinAge { get; set; }

    public string? CoverUrl { get; set; }

    public string LaunchKind { get; set; } = string.Empty;

    public string? LaunchTarget { get; set; }

    public string? ExecutablePath { get; set; }

    public string? Arguments { get; set; }

    public bool AvailableWithoutSession { get; set; }

    public bool IsEnabled { get; set; }

    /// <summary>Запускается сам в начале сессии.</summary>
    public bool LaunchOnSessionStart { get; set; }

    /// <summary>Признак своей игры клуба; у игры из каталога действует каталожный.</summary>
    public bool HasAntiCheat { get; set; }

    /// <summary>Выбор клуба (InGameAccessNames); auto у игры из каталога берёт выбор каталога.</summary>
    public string InGameAccess { get; set; } = InGameAccessNames.Auto;

    public int SortOrder { get; set; }

    public DateTimeOffset CreatedAtUtc { get; set; }

    public DateTimeOffset UpdatedAtUtc { get; set; }
}

/// <summary>
/// Версия библиотеки филиала: растёт с каждой правкой и едет в сердцебиении — по её смене агент
/// перечитывает список. Строки нет — библиотеку не трогали, версия 0.
/// </summary>
public sealed class BranchGameLibraryEntity
{
    public Guid BranchId { get; set; }

    public Guid OrganizationId { get; set; }

    public int Version { get; set; }

    public DateTimeOffset UpdatedAtUtc { get; set; }
}

