using Microsoft.EntityFrameworkCore;

namespace AFK4.Platform.Api.Data;

/// <summary>
/// Строка длиннее своей колонки. Наследует <see cref="DbUpdateException"/>: раньше это же самое приходило
/// из базы, и все, кто такой отказ уже переживает, переживают его по-прежнему.
/// </summary>
public sealed class FieldTooLongException(string field, int maxLength)
    : DbUpdateException($"{field} is longer than {maxLength} characters.")
{
    public string Field { get; } = field;

    public int MaxLength { get; } = maxLength;
}
