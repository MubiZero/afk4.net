import '../api/contracts.dart';
import '../api/player_api_client.dart';
import '../l10n/app_localizations.dart';

/// Отказ сервера словами: одно правило на все экраны.
///
/// Обрыв связи и причины, которые значат одно и то же на любом экране (платформа закрыла сеть,
/// клуб закрыл счёт, клуб выключил возможность), переводятся здесь. Экран называет только свои
/// причины: [codes] по коду из тела отказа, [statuses] по коду состояния и [fallback] на всё
/// остальное. Код важнее статуса: сервер кладёт причину в тело затем, чтобы один 409 не значил
/// всё сразу.
extension ApiErrorText on PlayerApiException {
  String describe(
    L l, {
    required String fallback,
    Map<String, String> codes = const {},
    Map<int, String> statuses = const {},
  }) {
    // «Попробуйте ещё раз» уместно только здесь: запрос не дошёл, а не получил отказ.
    if (isOffline) return l.customerErrorOffline;
    return codes[message] ?? _sharedCode(l) ?? statuses[statusCode] ?? fallback;
  }

  String? _sharedCode(L l) => switch (message) {
    // Запрет платформы и закрытый клубом счёт не лечатся повтором ни на каком экране:
    // «попробуйте ещё раз» звало бы повторять то, что не выйдет ни с какого раза.
    PlayerAccessErrorCodeNames.networkBanned => l.customerBanTitle,
    OrganizationSuspendedErrorNames.error => l.customerClubErrSuspended,
    PlayerClubMembershipErrors.clubAccountClosed => l.customerClubErrClosed,
    PlatformFeatureNames.disabledError => l.customerErrorFeatureOff,
    // Два действия встретились на сервере: «место занято» и прочие слова про 409 тут соврали бы.
    CommonErrorCodeNames.concurrentChange => l.customerErrorConcurrentChange,
    PackageErrorCodeNames.outsideItsHours => l.customerErrorPackageHours,
    PlayerBookingErrorCodeNames.outsideWorkingHours => l.customerErrorClubClosed,
    // Касса клуба не открыта: продлить и сесть не выйдет, пока её не откроет администратор.
    ShiftErrorCodeNames.openShiftRequired => l.commonPlayerNoShift,
    _ => null,
  };
}
