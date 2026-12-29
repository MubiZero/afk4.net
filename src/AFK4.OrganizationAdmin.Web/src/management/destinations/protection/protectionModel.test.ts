import { describe, expect, it } from 'bun:test';
import { buildProtectionRequest, lines, minuteToTime, playerSettingGroups, protectionDefaults, protectionToForm, timeToMinute, toggleDrive, toggleIn, toggleTrace } from './protectionModel';

const dto = {
  organizationId: 'o1',
  branchId: 'b1',
  profile: {
    version: 4,
    blockRemovableStorage: true,
    blockBrowserDownloads: false,
    blockBrowserIncognito: true,
    disableRunDialog: false,
    hiddenDrives: ['D', 'E'],
    urlBlocklist: ['casino.example', '*.bet.example'],
    blockedWindows: [
      { titleContains: 'Командная строка', className: null },
      { titleContains: null, className: 'ConsoleWindowClass' }
    ],
    clearAfterSession: ['steam', 'messengers'],
    idleShutdownMinutes: 30,
    clubRules: 'Не есть за ПК.'
  },
  updatedAtUtc: '2026-09-25T10:00:00Z'
};

describe('protectionModel', () => {
  it('round-trips the profile through the form, keeping the version it was opened at', () => {
    const request = buildProtectionRequest('o1', protectionToForm(dto));

    expect(request).toEqual({
      organizationId: 'o1',
      expectedVersion: 4,
      blockRemovableStorage: true,
      blockBrowserDownloads: false,
      blockBrowserIncognito: true,
      disableRunDialog: false,
      hiddenDrives: ['D', 'E'],
      urlBlocklist: ['casino.example', '*.bet.example'],
      blockedWindows: [
        { titleContains: 'Командная строка', className: null },
        { titleContains: null, className: 'ConsoleWindowClass' }
      ],
      clearAfterSession: ['steam', 'messengers'],
      idleShutdownMinutes: 30,
      clubRules: 'Не есть за ПК.',
      wakeAtMinuteOfDay: null,
      shutdownAtMinuteOfDay: null,
      afterSessionAction: 'none',
      keepLauncherSignIns: [],
      playerSettings: ['mouse', 'sound', 'keyboard']
    });
  });

  it('round-trips what happens when the player leaves', () => {
    const form = protectionToForm({
      ...dto,
      profile: { ...dto.profile, afterSessionAction: 'restart', keepLauncherSignIns: ['steam'], playerSettings: ['keyboard', 'mouse'] }
    });

    expect(buildProtectionRequest('o1', form)).toMatchObject({
      afterSessionAction: 'restart',
      keepLauncherSignIns: ['steam'],
      // Порядок каталога, а не порядок с сервера: иначе пересохранение давало бы новую версию.
      playerSettings: ['mouse', 'keyboard']
    });
  });

  // Профиль, сохранённый до этих настроек, приходит без них: витрина, входы не помнятся, настройки
  // игрока все, как решает сервер для пустого списка.
  it('reads a profile saved before the leave settings existed as the server does', () => {
    const form = protectionToForm(dto);

    expect(form.afterSessionAction).toBe('none');
    expect(form.keepLauncherSignIns).toEqual([]);
    expect(form.playerSettings).toEqual([...playerSettingGroups]);
  });

  // Клуб, выключивший все группы, сохраняет пустой список, а не «все» по умолчанию.
  it('keeps an empty player settings list empty', () => {
    const form = protectionToForm({ ...dto, profile: { ...dto.profile, playerSettings: [] } });

    expect(buildProtectionRequest('o1', form).playerSettings).toEqual([]);
  });

  // Вход помнить нельзя, пока клуб сам не разрешил: следующий гость получает чистый лаунчер.
  it('remembers no sign-ins and keeps the showcase by default', () => {
    expect(protectionDefaults.keepLauncherSignIns).toEqual([]);
    expect(protectionDefaults.afterSessionAction).toBe('none');
    expect(toggleIn(playerSettingGroups, ['keyboard'], 'mouse', true)).toEqual(['mouse', 'keyboard']);
  });

  // Правило с заголовком и классом сразу Панель не правит — но и терять не должна: сохранённое
  // одним заголовком, оно закрывало бы лишние окна.
  it('keeps a rule with both a title and a class as it was', () => {
    const compound = { titleContains: 'Диспетчер', className: 'TaskManagerWindow' };
    const form = protectionToForm({ ...dto, profile: { ...dto.profile, blockedWindows: [...dto.profile.blockedWindows, compound] } });

    expect(form.blockedTitles).toBe('Командная строка');
    expect(buildProtectionRequest('o1', form).blockedWindows).toContainEqual(compound);
  });

  // Пустое поле — «не выключать» и «правил нет», а не ноль минут и пустая строка на экране ПК.
  it('an empty idle time and empty rules go out as nothing', () => {
    const request = buildProtectionRequest('o1', { ...protectionDefaults, clubRules: '   ' });

    expect(request.idleShutdownMinutes).toBeNull();
    expect(request.clubRules).toBeNull();
  });

  // Клуб, который страницу не открывал, всё равно стирает следы — как агент без профиля.
  it('clears every trace by default', () => {
    expect(protectionDefaults.clearAfterSession).toEqual(['steam', 'browsers', 'launchers', 'messengers']);
  });

  // Порядок пунктов — порядок каталога: иначе щелчки туда-обратно давали бы новую версию профиля.
  it('toggles a trace and keeps the catalog order', () => {
    expect(toggleTrace(['messengers'], 'steam', true)).toEqual(['steam', 'messengers']);
    expect(toggleTrace(['steam', 'messengers'], 'steam', false)).toEqual(['messengers']);
  });

  // Пустые строки и пробелы по краям — след ввода, а не адреса.
  it('reads one entry per line, ignoring blanks and edge spaces', () => {
    expect(lines('  casino.example \n\n *.bet.example\n   ')).toEqual(['casino.example', '*.bet.example']);
  });

  it('toggles a drive letter and keeps the letters in order', () => {
    expect(toggleDrive(['E'], 'D')).toEqual(['D', 'E']);
    expect(toggleDrive(['D', 'E'], 'D')).toEqual(['E']);
  });

  // Расписание ПК: сервер хранит минуту дня, человек видит часы; пустое поле — расписания нет.
  it('turns the PC schedule into minutes of the day and back', () => {
    expect(minuteToTime(9 * 60 + 5)).toBe('09:05');
    expect(minuteToTime(null)).toBe('');
    expect(timeToMinute('23:30')).toBe(23 * 60 + 30);
    expect(timeToMinute('')).toBeNull();
    expect(timeToMinute('25:00')).toBeNull();
    const request = buildProtectionRequest('o1', { ...protectionDefaults, wakeAt: '09:00', shutdownAt: '' });
    expect(request.wakeAtMinuteOfDay).toBe(540);
    expect(request.shutdownAtMinuteOfDay).toBeNull();
  });
});
