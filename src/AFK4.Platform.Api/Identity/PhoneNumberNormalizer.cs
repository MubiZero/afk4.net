using System.Diagnostics.CodeAnalysis;
using System.Text;

namespace AFK4.Platform.Api.Identity;

/// <summary>
/// Normalizes a human-typed phone number to E.164 digits-only form (no '+', spaces, dashes,
/// or parentheses), e.g. "+992 93 738-00-70" -> "992937380070". Other countries need their code
/// (+7/+998 = 11–12 digits). The one local form accepted is the nine digits of a Tajik mobile
/// without a code: it gets +992. That is the single rule for every client (web, app, import).
/// Returns null when the input is missing or not a plausible international number.
/// </summary>
public static class PhoneNumberNormalizer
{
    // E.164 allows up to 15 digits; require a country code so we never store ambiguous locals.
    private const int MinDigits = 11;
    private const int MaxDigits = 15;
    private const int LocalTajikDigits = 9;
    private const string TajikCountryCode = "992";

    public static string? Normalize(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw))
        {
            return null;
        }

        var builder = new StringBuilder(raw.Length);
        foreach (var character in raw)
        {
            if (character >= '0' && character <= '9')
            {
                builder.Append(character);
            }
        }

        if (builder.Length == LocalTajikDigits)
        {
            builder.Insert(0, TajikCountryCode);
        }

        return builder.Length is >= MinDigits and <= MaxDigits ? builder.ToString() : null;
    }

    /// <summary>
    /// Номер так, как его хранят карточки и показывают люди: цифры из <see cref="Normalize"/> с «+».
    /// Нет цифр — нет и номера, а не одинокий «+».
    /// </summary>
    [return: NotNullIfNotNull(nameof(normalizedDigits))]
    public static string? ToE164(string? normalizedDigits) => normalizedDigits is null ? null : "+" + normalizedDigits;

    /// <summary>
    /// Номер для карточки, которую ведёт стойка. Правдоподобный номер хранится в форме
    /// <see cref="ToE164"/>: по ней вход по телефону находит карточку, а набранный с пробелами
    /// номер иначе дал бы вторую карточку и разделил деньги человека. Номер стойка не проверяет,
    /// поэтому огрызок остаётся как ввели; пусто — номера нет.
    /// </summary>
    public static string? ForCard(string? raw) =>
        string.IsNullOrWhiteSpace(raw) ? null : ToE164(Normalize(raw)) ?? raw.Trim();
}
