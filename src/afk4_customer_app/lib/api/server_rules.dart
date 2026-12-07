/// Правила сервера, которых нет в сгенерированных контрактах: они живут в `AFK4.Platform.Api`,
/// а не в `Shared.Contracts`, и кодоген их не переносит. Каждое значение — копия с указанием
/// источника; когда правило переедет в контракты, копию надо заменить сгенерированной.
library;

/// Возраст по дню рождения. Источник: `Players/PlayerBirthdays.cs` (MinAge, MaxAge). Календарь
/// не даёт выбрать то, что сервер отвергнет как `invalid_birth_date`.
abstract final class PlayerBirthDateRules {
  static const int minAge = 5;
  static const int maxAge = 110;
}

/// Сколько мест в одной брони компании. Источник: `Reservations/PlayerReservationGroupLimits.cs`
/// (MaxSeats): больше восьми человек в клубе договариваются голосом, а не через форму.
abstract final class PlayerReservationGroupRules {
  static const int maxSeats = 8;
}
