using AFK4.Localization;

namespace AFK4.Platform.Api.Notifications;

/// <summary>
/// Notification templates from the shared catalog <c>locales/*.json</c>: the template
/// <c>player.order_ready</c> is the keys <c>notify.player.order_ready.subject</c>, <c>.text</c> and
/// <c>.html</c> (an absent part is empty, an SMS has only <c>.text</c>). A requested locale with no
/// template falls back to the configured default locale (D12); a key missing even in the default
/// locale is a hard error.
/// </summary>
public sealed class EmbeddedTemplateProvider
{
    public const string KeyPrefix = "notify.";

    private static readonly IReadOnlyDictionary<string, IReadOnlyDictionary<string, string>> Catalogs =
        LocalizationService.ReadEmbeddedCatalogs();

    private readonly string defaultLocale;

    public EmbeddedTemplateProvider(string defaultLocale)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(defaultLocale);
        this.defaultLocale = defaultLocale;
    }

    public NotificationTemplate Get(string templateKey, string locale)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(templateKey);
        ArgumentException.ThrowIfNullOrWhiteSpace(locale);

        return TryLoad(templateKey, locale)
            ?? TryLoad(templateKey, defaultLocale)
            ?? throw new InvalidOperationException(
                $"No notification template found for key '{templateKey}' in locale '{locale}' or default locale '{defaultLocale}'.");
    }

    /// <summary>
    /// Throws if any of the supplied keys has no template in the default locale. Used at startup
    /// to fail fast on a missing template rather than dropping a send at runtime.
    /// </summary>
    public void EnsureKeysPresent(IEnumerable<string> templateKeys)
    {
        ArgumentNullException.ThrowIfNull(templateKeys);

        var missing = templateKeys
            .Where(key => TryLoad(key, defaultLocale) is null)
            .ToArray();

        if (missing.Length > 0)
        {
            throw new InvalidOperationException(
                $"Missing notification templates in default locale '{defaultLocale}': {string.Join(", ", missing)}.");
        }
    }

    private static NotificationTemplate? TryLoad(string templateKey, string locale)
    {
        if (!Catalogs.TryGetValue(locale, out var catalog))
        {
            return null;
        }

        string? Part(string part) => catalog.GetValueOrDefault($"{KeyPrefix}{templateKey}.{part}");

        var subject = Part("subject");
        var text = Part("text");
        var html = Part("html");
        if (subject is null && text is null && html is null)
        {
            return null;
        }

        return new NotificationTemplate(
            Subject: subject ?? string.Empty,
            BodyText: text ?? string.Empty,
            BodyHtml: html ?? string.Empty);
    }
}
