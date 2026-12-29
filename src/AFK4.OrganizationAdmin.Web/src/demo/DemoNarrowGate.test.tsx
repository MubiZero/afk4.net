import { afterEach, describe, expect, it } from 'bun:test';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { I18nProvider } from '@afk4/i18n';
import { DemoNarrowGate } from './DemoNarrowGate';

afterEach(cleanup);

const open = (screenWidth: number) => render(
  <I18nProvider>
    <DemoNarrowGate screenWidth={screenWidth}><p>панель</p></DemoNarrowGate>
  </I18nProvider>
);

// Ссылку на демо открывают из Telegram с телефона: Панель рассчитана на 960 px и без предупреждения
// выглядит сломанной.
describe('DemoNarrowGate', () => {
  it('warns on a phone, offers the player screen and still lets the visitor in', () => {
    open(360);

    expect(screen.queryByText('панель')).toBeNull();
    expect(screen.getByRole('heading').textContent).toBe('Панель рассчитана на большой экран');
    expect(screen.getByRole('link', { name: 'Экран игрока' }).getAttribute('href')).toBe('./shell/');
    fireEvent.click(screen.getByRole('button', { name: 'Всё равно открыть' }));
    expect(screen.getByText('панель')).toBeDefined();
  });

  it('stays out of the way on a computer', () => {
    open(1366);

    expect(screen.getByText('панель')).toBeDefined();
    expect(screen.queryByRole('heading')).toBeNull();
  });
});
