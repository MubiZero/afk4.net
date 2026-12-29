import type { TariffOptionDto } from '../operatorApiClients';

// Тариф, который на этой стойке в прошлый раз выбрали для этого зала. Сервер отдаёт тарифы по
// алфавиту, и первым вставал «Ночной» среди дня; настройки «основной тариф» нет и не нужно —
// стойка помнит свой выбор сама. Хранится тариф, а не версия: смена цены выбор не сбивает.
const key = (zoneId: string) => `afk4.desk.tariff.${zoneId}`;

export function rememberDeskTariff(zoneId: string | null | undefined, tariffId: string): void {
  if (!zoneId || !tariffId) return;
  try { localStorage.setItem(key(zoneId), tariffId); } catch { /* хранилище закрыто — спросим снова */ }
}

/** Запомненный для зала тариф, если он сейчас предлагается; иначе первый из предложенных. */
export function preferredDeskTariff(zoneId: string | null | undefined, offered: TariffOptionDto[]): TariffOptionDto | undefined {
  let remembered: string | null = null;
  try { remembered = zoneId ? localStorage.getItem(key(zoneId)) : null; } catch { /* см. выше */ }
  return offered.find((item) => item.tariffId === remembered) ?? offered[0];
}
