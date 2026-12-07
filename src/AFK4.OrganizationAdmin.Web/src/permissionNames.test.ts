import { OrganizationPermissionNames } from '@afk4/contracts';
import { describe, expect, it } from 'bun:test';
import { permissionNames } from './permissionNames';

describe('organization permission names', () => {
  it('uses the organization namespace exactly once for every permission', () => {
    const values = Object.values(permissionNames);

    expect(values.length).toBeGreaterThan(0);
    expect(values.every((value) => value.startsWith('organization.'))).toBe(true);
    expect(values.some((value) => value.startsWith('organization.organization.'))).toBe(false);
    expect(new Set(values).size).toBe(values.length);
  });

  // Сверка с сервером, а не с собой. Прошлая версия этого файла проверяла только форму строк и
  // была зелёной, пока в каталоге не хватало organization.shop.orders.manage: очередь заказов
  // бара гейтилась правом на создание продажи, кассир видел ленту и получал 403 на каждое
  // «Принять/Выдать/Отменить». Право, которого нет в каталоге, невозможно спросить — значит
  // раздел либо открыт всем, либо закрыт всем, и оба исхода неверны. Обратное (право, которого
  // сервер не объявляет) не пропустит компилятор: значения каталога — константы генератора.
  it('covers every permission the server declares', () => {
    const clientPermissions = new Set<string>(Object.values(permissionNames));
    const missing = Object.values(OrganizationPermissionNames).filter((permission) => !clientPermissions.has(permission));

    expect(missing).toEqual([]);
  });
});
