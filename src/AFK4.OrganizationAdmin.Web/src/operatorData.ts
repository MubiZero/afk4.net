import type { LucideIcon } from 'lucide-react';
import {
  Box,
  CalendarClock,
  LayoutDashboard,
  Monitor,
  Network,
  ReceiptText,
  Settings,
  Users
} from 'lucide-react';
import type { MessageKey } from '@afk4/i18n';
import type { WorkspaceId } from './operatorTypes';

// Консолидированная модель: 6 состояний, цвет = действие оператора.
//  ready    — свободно (зелёный): посадить гостя
//  active   — в сессии (нейтральный): следить
//  pending  — ожидание команды (янтарь): подождать
//  offline  — нет связи / ПК недоступен (серый, требует внимания): мёртвый heartbeat или сессия
//             без связи с ПК. Конкретную причину несёт строка-тело плитки; активная сессия
//             (время/сумма) сохраняется.
//  failed   — ПК на связи, но последняя команда не выполнилась (тот же серый, своя подпись и
//             значок — это не обрыв связи). Посадка гостя по-прежнему доступна: см.
//             isSeatReadyForGuest. В фильтр «Нет связи» не попадает (только в «Все»), как service.
//  service  — обслуживание (тот же серый, но спокойный): ПК намеренно снят с линии. Это НЕ
//             сбой связи, поэтому в фильтр «Нет связи» не попадает (только в «Все»).
export type SeatTone = 'ready' | 'active' | 'pending' | 'offline' | 'failed' | 'service';

export interface SeatSummary {
  id: string;
  zone: string;
  name: string;
  tone: SeatTone;
  stateLabel: string;
  player: string;
  remaining: string;
  device: string;
  command: string;
  app: string;
  deviceId?: string | null;
  deviceName?: string | null;
  isDeviceOnline?: boolean | null;
  isDeviceLocked?: boolean | null;
  hasActiveSession?: boolean;
  activeSessionId?: string | null;
  /**
   * Версия идущей сессии — её клиент возвращает следующим действием над ней.
   *
   * Сервер везёт её в `SeatStatusDto.sessionVersion` именно для этого, и проверяет присланное.
   * Пока клиент её не возвращал, терялся не одновременный доступ (его ловит база), а устаревший
   * взгляд: оператор открыл карточку, второй в это время продлил сессию, первый завершил её по
   * своему прежнему виду — и продление молча затиралось.
   */
  sessionVersion?: number | null;
  /**
   * С какого момента клуб держит ПК на обслуживании. «Обслуживание» на карте бывает и у
   * неподтверждённого ПК; «Вернуть в зал» имеет смысл только для того, кого туда увели.
   */
  maintenanceSinceUtc?: string | null;
  /** Ближайшая бронь этого места: кого придётся пересадить, если посадить или продлить сейчас. */
  nextReservationAtUtc?: string | null;
  nextReservationName?: string | null;
  // Консоль без агента: сессию ведёт администратор, команд ПК у места нет.
  isConsole?: boolean;
  // ПК сверх предела бесплатного тарифа: новые сессии на нём не запускаются.
  isOutsidePlan?: boolean;
  /** За местом нет ПК: место заведено, привязки ещё не было. */
  isPcMissing?: boolean;
  // Киоск на ПК снят — это не игровое место: посадить и забронировать нельзя, команды для игрока
  // не нужны. Возвращается мастером установки заново.
  isKioskAbsent?: boolean;
  // Какая команда администратора упала на ПК последней и не сменилась успехом — её повторяет
  // «Повторить …» в панели места. Null — сбоя нет.
  lastFailedCommandType?: string | null;
  rawState?: string;
  remainingSeconds?: number | null;
  remainingDeadlineMs?: number | null;
  accruedCostMinorUnits?: number | null;
  currencyCode?: string | null;
  sortOrder?: number;
  // Real session identity (B1 DTO): the account player name, the billed tariff name, and
  // the start instant — null when the backend has none (guest, free seat) or on fixtures.
  playerDisplayName?: string | null;
  tariffName?: string | null;
  sessionStartedAtUtc?: string | null;
  // Зона места: карта группирует места по залам, и группировать надо по идентификатору, а не
  // по имени — два зала могут называться одинаково.
  zoneId?: string | null;
  // Когда с места позвали оператора. Null — не зовут. Время, а не флаг: стойке важно, кто ждёт
  // дольше, а не просто «кто-то зовёт».
  assistanceRequestedAtUtc?: string | null;
  // Состояние сессии с сервера как есть. Тон плитки его огрубляет (пауза и игра одинаково
  // «заняты»), а действиям нужна разница: паузу снимают, а не ставят второй раз.
  sessionState?: string | null;
  /** Почему пауза, если не по кнопке: 'power' — отключали свет, время гостя сохранено. */
  sessionPauseReason?: string | null;
  /** Худшая проблема здоровья ПК (DeviceHealthIssueNames): перегрев, отказывающий диск, мало места. */
  healthIssue?: string | null;
  // Как оплачена идущая сессия (BillingModeName). У гостя, заплатившего наличными, «+15 мин» — новая
  // оплата у стойки, и кнопка называет сумму, а не продлевает молча.
  sessionBillingMode?: string | null;
  // IPv4 ПК в сети клуба: по нему Панель без интернета передаёт ПК офлайн-аренду.
  deviceNetworkAddress?: string | null;
  // Гость посажен без связи: место занято по журналу кассы, а не по данным сервера.
  isOfflineSession?: boolean;
}

export interface NavItem {
  id: WorkspaceId;
  labelKey: MessageKey;
}

export interface NavSection {
  // Стабильный ключ раздела (для подсветки/aria); для одиночных совпадает с workspace id.
  key: string;
  labelKey: MessageKey;
  icon: LucideIcon;
  items: NavItem[];
}

// Рельс собран в разделы по смыслу и частоте. Часто используемые экраны (зал, брони, клиенты)
// остаются отдельными кнопками — без лишнего клика. Родственные «бэк-офисные» экраны слиты в
// разделы с вкладками: Касса (продажи/деньги), Отчёты, Управление (вся конфигурация клуба).
// Это сжимает рельс с 14 кнопок до 6. Права по-прежнему скрывают/глушат отдельные вкладки.
export const navSections: NavSection[] = [
  { key: 'map', labelKey: 'op.shell.nav.map', icon: Monitor, items: [{ id: 'map', labelKey: 'op.shell.nav.map' }] },
  {
    key: 'cashier',
    labelKey: 'op.shell.navGroup.cashier',
    icon: ReceiptText,
    items: [
      { id: 'cash', labelKey: 'op.shell.navGroup.cashier' }
    ]
  },
  { key: 'booking', labelKey: 'op.shell.nav.booking', icon: CalendarClock, items: [{ id: 'booking', labelKey: 'op.shell.nav.booking' }] },
  { key: 'players', labelKey: 'op.shell.nav.players', icon: Users, items: [{ id: 'players', labelKey: 'op.shell.nav.players' }] },
  {
    key: 'stock',
    labelKey: 'op.shell.navGroup.warehouse',
    icon: Box,
    items: [{ id: 'stock', labelKey: 'op.shell.navGroup.warehouse' }]
  },
  {
    key: 'reports',
    labelKey: 'op.shell.navGroup.reports',
    icon: LayoutDashboard,
    items: [
      { id: 'dashboard', labelKey: 'op.shell.navGroup.reports' }
    ]
  },
  {
    key: 'admin',
    labelKey: 'op.shell.navGroup.management',
    icon: Settings,
    items: [
      { id: 'management', labelKey: 'op.shell.navGroup.management' }
    ]
  },
  {
    key: 'network',
    labelKey: 'op.shell.navGroup.network',
    icon: Network,
    items: [{ id: 'network', labelKey: 'op.shell.navGroup.network' }]
  }
];
