import { formatMinuteOfDay } from '@afk4/formatting';
import { AfterSessionActionNames, LauncherSignInNames, PlayerSettingNames, SessionTraceNames } from '@afk4/contracts';
import type {
  AfterSessionActionName,
  BlockedWindowRuleDto,
  BranchProtectionProfileDto,
  UpdateBranchProtectionProfileRequest
} from '@afk4/contracts';

/** Что стирается после сессии, в том порядке, в каком пункты стоят на странице. */
export const sessionTraces = [
  SessionTraceNames.Steam,
  SessionTraceNames.Browsers,
  SessionTraceNames.Launchers,
  SessionTraceNames.Messengers
] as const;

/** Что ПК делает, когда игрок ушёл и следы стёрты (§4 дизайна пути игрока). */
export const afterSessionActions = [AfterSessionActionNames.None, AfterSessionActionNames.Restart] as const;

/** Лаунчеры, вход в которые можно помнить за игроком. Пока только Steam: остальные не проверены на стенде. */
export const launcherSignIns = [LauncherSignInNames.Steam] as const;

/** Группы «Моих настроек» игрока, которые клуб пускает на свои ПК. */
export const playerSettingGroups = [PlayerSettingNames.Mouse, PlayerSettingNames.Sound, PlayerSettingNames.Keyboard] as const;

/**
 * Форма профиля защиты. Списки — текстом, строка на пункт: адресов и окон у клуба десяток, и
 * поле с построчным вводом понятнее редактора строк с кнопками «добавить».
 */
export interface ProtectionForm {
  version: number;
  blockRemovableStorage: boolean;
  blockBrowserDownloads: boolean;
  blockBrowserIncognito: boolean;
  disableRunDialog: boolean;
  hiddenDrives: string[];
  urlBlocklist: string;
  blockedTitles: string;
  blockedClasses: string;
  /**
   * Правила с заголовком и классом сразу (заведены через API). Полей для них в Панели нет, но
   * терять их при сохранении нельзя: правило из одного заголовка шире и закрыло бы лишние окна.
   */
  compoundWindows: BlockedWindowRuleDto[];
  clearAfterSession: string[];
  /** Минуты простоя до выключения; '' — не выключать. */
  idleShutdownMinutes: string;
  clubRules: string;
  /** Расписание ПК по времени филиала, «ЧЧ:ММ»; '' — не включать / не выключать. */
  wakeAt: string;
  shutdownAt: string;
  /** Неизвестное значение с сервера новее экрана остаётся как есть: подмена молча переписала бы его. */
  afterSessionAction: AfterSessionActionName;
  keepLauncherSignIns: string[];
  playerSettings: string[];
}

/** «09:30» ↔ минута дня: так время хранит сервер, а человек видит часы. */
export function minuteToTime(minute: number | null | undefined): string {
  if (minute === null || minute === undefined) return '';
  return formatMinuteOfDay(minute);
}

export function timeToMinute(time: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(time.trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  return hours < 24 && minutes < 60 ? hours * 60 + minutes : null;
}

/** Что предложить в «выключать свободный ПК»: чаще получаса — лишние включения, реже двух часов — нет смысла. */
export const idleShutdownOptions = [15, 30, 60, 120] as const;

/** Диски, которые предлагаем скрыть. A и B — дисководы, которых давно нет. */
export const hideableDrives = 'CDEFGHIJKLMNOPQRSTUVWXYZ'.split('');

// Как на сервере у филиала, который ни разу не сохранял профиль (ProtectionProfileDefaults.Initial):
// «Выполнить» закрыто, консоль, Диспетчер задач и редактор реестра закрываются.
export const protectionDefaults: ProtectionForm = {
  version: 0,
  blockRemovableStorage: false,
  blockBrowserDownloads: false,
  blockBrowserIncognito: false,
  disableRunDialog: true,
  hiddenDrives: [],
  urlBlocklist: '',
  blockedTitles: '',
  blockedClasses: 'ConsoleWindowClass\nTaskManagerWindow\nRegEdit_RegEdit',
  compoundWindows: [],
  // Следующий игрок не входит в чужой Steam потому, что клуб не открыл эту страницу.
  clearAfterSession: [...sessionTraces],
  idleShutdownMinutes: '',
  clubRules: '',
  wakeAt: '',
  shutdownAt: '',
  afterSessionAction: AfterSessionActionNames.None,
  // Входы игроков не помнятся, пока клуб сам не разрешит (ProtectionProfileDefaults.Initial).
  keepLauncherSignIns: [],
  playerSettings: [...playerSettingGroups]
};

export function protectionToForm(dto: BranchProtectionProfileDto): ProtectionForm {
  const profile = dto.profile;
  return {
    version: profile.version,
    blockRemovableStorage: profile.blockRemovableStorage,
    blockBrowserDownloads: profile.blockBrowserDownloads,
    blockBrowserIncognito: profile.blockBrowserIncognito,
    disableRunDialog: profile.disableRunDialog,
    hiddenDrives: [...profile.hiddenDrives],
    urlBlocklist: profile.urlBlocklist.join('\n'),
    // Панель пишет правила по одному признаку; правило с обоими признаками (например, из API)
    // остаётся как есть: показать его заголовком и сохранить так значило бы расширить совпадение.
    blockedTitles: profile.blockedWindows.filter((rule) => rule.titleContains && !rule.className).map((rule) => rule.titleContains).join('\n'),
    blockedClasses: profile.blockedWindows.filter((rule) => !rule.titleContains && rule.className).map((rule) => rule.className).join('\n'),
    compoundWindows: profile.blockedWindows.filter((rule) => rule.titleContains && rule.className),
    clearAfterSession: [...profile.clearAfterSession],
    idleShutdownMinutes: profile.idleShutdownMinutes == null ? '' : String(profile.idleShutdownMinutes),
    clubRules: profile.clubRules ?? '',
    wakeAt: minuteToTime(profile.wakeAtMinuteOfDay),
    shutdownAt: minuteToTime(profile.shutdownAtMinuteOfDay),
    afterSessionAction: profile.afterSessionAction ?? AfterSessionActionNames.None,
    keepLauncherSignIns: [...(profile.keepLauncherSignIns ?? [])],
    // Профиль, сохранённый до этой настройки, приходит без списка: сервер тогда применяет все группы.
    playerSettings: profile.playerSettings == null ? [...playerSettingGroups] : [...profile.playerSettings]
  };
}

export function lines(text: string): string[] {
  return text.split('\n').map((line) => line.trim()).filter((line) => line.length > 0);
}

export function buildProtectionRequest(organizationId: string, form: ProtectionForm): UpdateBranchProtectionProfileRequest {
  const windows: BlockedWindowRuleDto[] = [
    ...form.compoundWindows,
    ...lines(form.blockedTitles).map((title) => ({ titleContains: title, className: null })),
    ...lines(form.blockedClasses).map((className) => ({ titleContains: null, className }))
  ];
  return {
    organizationId,
    expectedVersion: form.version,
    blockRemovableStorage: form.blockRemovableStorage,
    blockBrowserDownloads: form.blockBrowserDownloads,
    blockBrowserIncognito: form.blockBrowserIncognito,
    disableRunDialog: form.disableRunDialog,
    hiddenDrives: [...form.hiddenDrives].sort(),
    urlBlocklist: lines(form.urlBlocklist),
    blockedWindows: windows,
    clearAfterSession: sessionTraces.filter((item) => form.clearAfterSession.includes(item)),
    idleShutdownMinutes: form.idleShutdownMinutes === '' ? null : Number(form.idleShutdownMinutes),
    clubRules: form.clubRules.trim() === '' ? null : form.clubRules.trim(),
    wakeAtMinuteOfDay: timeToMinute(form.wakeAt),
    shutdownAtMinuteOfDay: timeToMinute(form.shutdownAt),
    afterSessionAction: form.afterSessionAction,
    keepLauncherSignIns: launcherSignIns.filter((item) => form.keepLauncherSignIns.includes(item)),
    playerSettings: playerSettingGroups.filter((item) => form.playerSettings.includes(item))
  };
}

/** Включить или выключить пункт списка, сохранив порядок каталога: щелчки туда-обратно не дают новой версии. */
export function toggleIn(catalog: readonly string[], items: string[], item: string, on: boolean): string[] {
  const next = on ? [...items, item] : items.filter((current) => current !== item);
  return catalog.filter((entry) => next.includes(entry));
}

export function toggleTrace(items: string[], item: string, on: boolean): string[] {
  return toggleIn(sessionTraces, items, item, on);
}

export function toggleDrive(drives: string[], drive: string): string[] {
  return drives.includes(drive) ? drives.filter((item) => item !== drive) : [...drives, drive].sort();
}
