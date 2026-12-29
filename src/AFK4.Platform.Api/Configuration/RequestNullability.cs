using System.Text.Json.Serialization.Metadata;
using AFK4.Shared.Contracts.Sessions;

namespace AFK4.Platform.Api.Configuration;

/// <summary>
/// <c>"amount": null</c> в обязательном поле запроса — это 400, а не <see cref="NullReferenceException"/>
/// где-то в сервисе. Объект или список, которого в теле нет вовсе, тоже: без него запрос не выполнить.
/// Ответы не проверяются: там пустое значение из базы не должно превращаться в ошибку.
/// </summary>
public static class RequestNullability
{
    public static void Apply(JsonTypeInfo type)
    {
        foreach (var property in type.Properties)
        {
            // У значимых типов признака нет: null в них и так не разбирается, а выставить его нельзя.
            if (property.PropertyType.IsValueType)
            {
                continue;
            }

            if (property.Get is not null)
            {
                property.IsGetNullable = true;
            }

            // Запись офлайн-журнала проверяется по одной: одна испорченная не должна отвергнуть всю пачку.
            if (type.Type == typeof(OfflineJournalRecordDto))
            {
                if (property.Set is not null || property.AssociatedParameter is not null)
                {
                    property.IsSetNullable = true;
                }

                continue;
            }

            if (!property.IsSetNullable
                && property.PropertyType != typeof(string)
                && property.AssociatedParameter is { HasDefaultValue: false })
            {
                property.IsRequired = true;
            }
        }
    }
}
