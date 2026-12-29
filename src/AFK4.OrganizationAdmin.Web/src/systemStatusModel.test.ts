import { createTranslator } from '@afk4/i18n';
import { describe, expect, it } from 'bun:test';
import { buildSystemStatusModel } from './systemStatusModel';

const t = createTranslator('ru');

describe('systemStatusModel', () => {
  it('projects real roles and one connection state', () => {
    const model = buildSystemStatusModel({
      operatorName: 'Иванов И.И.',
      roleNames: ['operator', 'shift_supervisor'],
      clubName: 'Арена',
      realtimeState: 'connected',
      serverUnreachable: false,
      appVersion: '2.45.1'
    }, t);

    expect(model.left.map((field) => field.value)).toEqual([
      'Иванов И.И.',
      'Администратор, Старший смены',
      'Арена'
    ]);
    expect(model.connection.tone).toBe('ok');
    expect(model.version?.value).toBe('2.45.1');
  });

  it('keeps an unknown backend role visible and never fabricates missing data', () => {
    const model = buildSystemStatusModel({
      operatorName: '',
      roleNames: ['future_role'],
      clubName: '',
      realtimeState: 'disconnected',
      serverUnreachable: false,
      appVersion: ''
    }, t);

    expect(model.left.map((field) => field.value)).toEqual(['—', 'future_role', '—']);
    expect(model.connection.value).toBe('Офлайн');
    expect(model.connection.tone).toBe('bad');
    // Приёмка 30.09.2026: в браузере версии нет, и «Вер.: —» в строке состояния ничего не говорил.
    expect(model.version).toBeNull();
  });

  it('uses warning tone while realtime is connecting', () => {
    const model = buildSystemStatusModel({
      operatorName: 'Operator',
      roleNames: [],
      clubName: 'Club',
      realtimeState: 'reconnecting',
      serverUnreachable: false,
      appVersion: '1.0.0'
    }, t);

    expect(model.left[1]?.value).toBe('—');
    expect(model.connection.value).toBe('Переподключение');
    expect(model.connection.tone).toBe('warn');
  });

  // API погашен, а канал событий ещё «подключён»: в строке не должно быть ни «Онлайн», ни «Сервер: OK».
  it('says offline as soon as the server stops answering', () => {
    const model = buildSystemStatusModel({
      operatorName: 'Operator', roleNames: [], clubName: 'Club', realtimeState: 'connected', serverUnreachable: true, appVersion: ''
    }, t);

    expect(model.connection).toEqual({ value: 'Офлайн', tone: 'bad' });
  });
});
