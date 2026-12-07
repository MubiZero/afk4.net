import '../api/contracts.dart';

/// Уведомление, пришедшее на телефон.
///
/// Сервер кладёт в него не только текст, но и `template` — имя события. По нему приложение
/// понимает, куда вести игрока: «сессия скоро кончится» и «заказ готов» требуют разных
/// экранов, а уведомление, которое просто открывает главную, заставляет искать заново то,
/// о чём само и сообщило.
class PushNotification {
  const PushNotification({this.title, this.body, this.template, this.branchId});

  /// Разбор данных FCM. Всё необязательно: чужое сообщение, старая версия сервера или
  /// уведомление без полезной нагрузки не должны ронять приложение.
  factory PushNotification.fromData({
    String? title,
    String? body,
    Map<String, dynamic> data = const {},
  }) {
    String? string(String key) {
      final value = data[key];
      if (value is String && value.trim().isNotEmpty) return value.trim();
      return null;
    }

    return PushNotification(
      title: title,
      body: body,
      template: string('template'),
      branchId: string('branchId'),
    );
  }

  final String? title;
  final String? body;

  /// Имя шаблона на сервере, например `player.session_ending`.
  final String? template;

  /// Филиал, к которому относится событие. Пока не используется для перехода, но приходит
  /// с сервера и понадобится, когда у игрока будет несколько залов в одном клубе.
  final String? branchId;
}

/// Раздел приложения, который открывает нажатие на уведомление.
enum PushDestination { home, reservations, wallet, shop, notifications }

/// Куда ведёт событие. `null` — событие не про игрока или незнакомое: тогда нажатие просто
/// открывает приложение, ничего не подменяя. Молча вести не туда хуже, чем не вести никуда.
PushDestination? pushDestinationFor(String? template) => switch (template) {
      // Продлить можно с главной, там же живая сессия с обратным отсчётом.
      NotificationTemplateKeys.playerSessionEnding => PushDestination.home,
      NotificationTemplateKeys.playerReservationSoon => PushDestination.reservations,
      // Ответ клуба на заявку: и подтверждение, и отказ ведут в тот же раздел, где заявка
      // ждала ответа и где видно, что стало с замороженными деньгами.
      NotificationTemplateKeys.playerReservationConfirmed ||
      NotificationTemplateKeys.playerReservationRejected =>
        PushDestination.reservations,
      NotificationTemplateKeys.playerBalanceToppedUp => PushDestination.wallet,
      // Подарок на день рождения лёг на баланс — там его и видно.
      NotificationTemplateKeys.playerBirthdayGift => PushDestination.wallet,
      // Заказ живёт в магазине: там его состояние и отмена.
      NotificationTemplateKeys.playerOrderReady => PushDestination.shop,
      // Ответ клуба на отзыв. Отзывы клуба открываются только из каталога клубов, и им нужен
      // клуб, а в пуше есть лишь филиал. Список уведомлений — место внутри приложения, где
      // этот ответ лежит: начало ответа и клуб, который его написал.
      NotificationTemplateKeys.playerReviewReplied => PushDestination.notifications,
      // Объявление клуба или платформы читается на главной, в ленте новостей.
      NotificationTemplateKeys.platformAnnouncement => PushDestination.home,
      _ => null,
    };
