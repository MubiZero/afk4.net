namespace AFK4.Shared.Contracts.Devices;

/// <summary>
/// Как выглядит код посадки с монитора ПК и как его читают из набранного. Шесть цифр — столько
/// человек удерживает в голове между экраном и телефоном. Набранное принимается как есть:
/// пробелы и дефисы («123 456») к делу не относятся и отбрасываются.
///
/// Живёт в контрактах, потому что то же правило применяют экраны, прежде чем звать сервер:
/// приложение, которое требует «ровно шесть цифр подряд», отвергнет код, который сервер принял бы.
/// </summary>
public static class SeatingCodeFormat
{
    public const int Length = 6;

    /// <summary>Только ASCII-цифры из набранного, остальное выбрасывается.</summary>
    public static string Normalize(string? typed) =>
        new((typed ?? string.Empty).Where(char.IsAsciiDigit).ToArray());
}
