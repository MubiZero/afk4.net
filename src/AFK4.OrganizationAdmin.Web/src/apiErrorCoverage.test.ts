import { describe, expect, it } from 'bun:test';
import * as contracts from '@afk4/contracts';
import { knownErrorMessage } from './apiErrors';
import { PlatformApiError } from './platformApi';

/**
 * Каждый отказ, который сервер шлёт Панели, должен иметь здесь человеческий текст.
 *
 * Без этой проверки новый код сервера тихо доезжал до стойки как «данные не приняты» или
 * «нет прав», и человек без опыта не понимал, что делать. Проверка идёт через настоящий путь
 * (`knownErrorMessage`), а не через список ключей: так ловится и опечатка в словаре.
 *
 * Группы ниже: те, чьи отказы видит человек в Панели. Внутренние (труба оболочки ПК, ключи
 * офлайн-аренды, мастер установки со своим словарём) сюда не входят намеренно.
 */
const PANEL_GROUPS = [
  'BillingErrorCodeNames',
  'ClubPlanErrorCodeNames',
  'CommonErrorCodeNames',
  'ConsoleSeatErrorCodeNames',
  'DeviceCommandErrorCodeNames',
  'DeviceEnrollmentErrorCodeNames',
  'GameLibraryErrorCodeNames',
  'InventoryErrorCodeNames',
  'LayoutErrorCodeNames',
  'OrganizationSuspendedErrorNames',
  'PackageErrorCodeNames',
  'PlayerCardErrorCodeNames',
  'PosErrorCodeNames',
  'ProtectionProfileErrorCodeNames',
  'ReservationErrorCodeNames',
  'SessionErrorCodeNames',
  'ShiftErrorCodeNames',
  'ShopOrderErrorCodeNames',
  'StaffInviteErrorCodeNames',
  'StaffManagementErrorCodeNames',
  'StaffTelegramErrorCodeNames',
  'TariffErrorCodeNames',
  'TipErrorCodeNames'
] as const;

/**
 * Коды из этих групп, которым общий словарь Панели текст не даёт. У каждого причина: список,
 * который пополняют молча, перестаёт что-либо значить.
 */
const NOT_IN_PANEL_DICTIONARY: Record<string, string> = {
  // Игрок, а не стойка: эти отказы видят приложение игрока и экран ПК, у них свои слова.
  insufficient_balance: 'Баланс игрока при самостоятельной покупке на ПК и в приложении.',
  locked_by_staff: 'Продление самим игроком под блокировкой администратора; стойке сервер так не отказывает.',
  tariff_not_available: 'Тариф пропал из онлайн-брони в приложении игрока.',
  placement_context_invalid: 'Заказ в баре с экрана ПК, Панель такой заказ не оформляет.',
  no_active_session: 'Заказ в баре с экрана ПК без идущей сессии.',
  // Экран сам называет причину точнее общего словаря.
  product_unavailable: 'Касса отвечает своей фразой (BackendPosWorkspace).',
  // Общий код проверки формы игры: поля форма проверяет до отправки.
  invalid_game: 'Форма библиотеки игр проверяет поля сама.'
};

function codesOf(group: string): string[] {
  const names = (contracts as Record<string, unknown>)[group];
  if (typeof names !== 'object' || names === null) throw new Error(`В контрактах нет группы ${group}.`);
  return Object.values(names).filter((value): value is string => typeof value === 'string');
}

describe('отказы сервера в Панели', () => {
  it('у каждого кода из групп Панели есть человеческий текст', () => {
    const missing: string[] = [];
    for (const group of PANEL_GROUPS) {
      for (const code of codesOf(group)) {
        if (code in NOT_IN_PANEL_DICTIONARY) continue;
        // Оба поля, как шлёт сервер: в одних ответах код лежит в `code`, в других в `error`.
        for (const body of [{ error: code }, { error: 'English phrase.', code }]) {
          const error = new PlatformApiError(409, 'refused', { body: JSON.stringify(body) });
          if (knownErrorMessage(error, (key) => key) === null) missing.push(`${group}: ${code} (${Object.keys(body).join('+')})`);
        }
      }
    }
    expect(missing).toEqual([]);
  });

  it('исключения не устарели: каждое ещё есть в контрактах и всё ещё без текста', () => {
    const all = new Set(PANEL_GROUPS.flatMap(codesOf));
    for (const code of Object.keys(NOT_IN_PANEL_DICTIONARY)) {
      expect(all.has(code)).toBe(true);
      const error = new PlatformApiError(409, 'refused', { body: JSON.stringify({ error: code }) });
      expect(knownErrorMessage(error, (key) => key)).toBeNull();
    }
  });
});
