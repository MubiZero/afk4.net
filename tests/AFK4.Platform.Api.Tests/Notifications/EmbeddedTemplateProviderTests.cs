using AFK4.Localization;
using AFK4.Platform.Api.Notifications;
using AFK4.Shared.Contracts.Notifications;

namespace AFK4.Platform.Api.Tests.Notifications;

public sealed class EmbeddedTemplateProviderTests
{
    private static readonly EmbeddedTemplateProvider Provider = new EmbeddedTemplateProvider(defaultLocale: "ru");

    [Fact]
    public void Get_ReturnsTemplateForRequestedLocale()
    {
        var ru = Provider.Get(NotificationTemplateKeys.Test, "ru");
        var en = Provider.Get(NotificationTemplateKeys.Test, "en");

        Assert.Equal("Проверка почты AFK4.net", ru.Subject);
        Assert.Equal("AFK4.net email check", en.Subject);
        Assert.Contains("test email", en.BodyText, StringComparison.Ordinal);
        Assert.Contains("<p>", en.BodyHtml, StringComparison.Ordinal);
    }

    [Fact]
    public void Get_FallsBackToDefaultLocaleWhenRequestedLocaleMissing()
    {
        var fallback = Provider.Get(NotificationTemplateKeys.Test, "fr");

        Assert.Equal("Проверка почты AFK4.net", fallback.Subject);
    }

    [Fact]
    public void Get_ThrowsForUnknownTemplateKey()
    {
        var exception = Assert.Throws<InvalidOperationException>(() =>
            Provider.Get("nope.does_not_exist", "ru"));

        Assert.Contains("nope.does_not_exist", exception.Message, StringComparison.Ordinal);
    }

    [Fact]
    public void EnsureKeysPresent_PassesForRegistryKeys()
    {
        var exception = Record.Exception(() => Provider.EnsureKeysPresent(NotificationTemplateKeys.All));

        Assert.Null(exception);
    }

    [Fact]
    public void EnsureKeysPresent_ThrowsListingMissingKeys()
    {
        var exception = Assert.Throws<InvalidOperationException>(() =>
            Provider.EnsureKeysPresent(["notification.test", "ghost.key"]));

        Assert.Contains("ghost.key", exception.Message, StringComparison.Ordinal);
    }

    // Мёртвый текст уведомления: ключ notify.* в каталоге, которого не читает ни один шаблон из
    // реестра (шаблон удалили или переименовали, а три перевода остались).
    [Fact]
    public void Catalog_HasNoNotificationKeysOutsideTheRegistry()
    {
        var known = NotificationTemplateKeys.All
            .SelectMany(key => new[] { "subject", "text", "html" }.Select(part => $"{EmbeddedTemplateProvider.KeyPrefix}{key}.{part}"))
            .ToHashSet(StringComparer.Ordinal);

        var orphans = LocalizationService.ReadEmbeddedCatalogs()
            .SelectMany(catalog => catalog.Value.Keys)
            .Where(key => key.StartsWith(EmbeddedTemplateProvider.KeyPrefix, StringComparison.Ordinal) && !known.Contains(key))
            .Distinct()
            .ToArray();

        Assert.Empty(orphans);
    }

    [Fact]
    public void EveryRegistryTemplateExistsInEveryLocale()
    {
        var catalogs = LocalizationService.ReadEmbeddedCatalogs();
        var missing = Locales.Supported
            .SelectMany(locale => NotificationTemplateKeys.All
                .Where(key => !catalogs[locale].Keys
                    .Any(catalogKey => catalogKey.StartsWith($"{EmbeddedTemplateProvider.KeyPrefix}{key}.", StringComparison.Ordinal)))
                .Select(key => $"{locale}:{key}"))
            .ToArray();

        Assert.Empty(missing);
    }
}
