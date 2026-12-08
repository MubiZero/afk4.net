namespace AFK4.Platform.Api.Reviews;

public static class ClubRating
{
    /// <summary>Средняя оценка клуба с одним знаком: так её показывают и в каталоге, и на странице отзывов.</summary>
    public static double Round(double average) => Math.Round(average, 1);
}
