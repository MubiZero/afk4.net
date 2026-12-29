import { afterEach, describe, expect, it } from 'bun:test';
import { cleanup, render, screen } from '@testing-library/react';
import { I18nProvider } from '@afk4/i18n';
import { WindowControls, WindowResizeHandles } from './WindowChrome';

const show = () => render(<I18nProvider><WindowControls /><WindowResizeHandles /></I18nProvider>);

afterEach(() => {
  cleanup();
  delete window.afk4Host;
});

describe('кнопки окна', () => {
  it('во вкладке браузера их нет: нажимать нечего', () => {
    const { container } = show();
    expect(screen.queryByRole('button')).toBeNull();
    expect(container.querySelector('.window-resize-handle')).toBeNull();
  });

  it('в программе на ПК они есть', () => {
    window.afk4Host = { postMessage: () => {}, addEventListener: () => {}, removeEventListener: () => {} };
    show();
    expect(screen.getAllByRole('button')).toHaveLength(3);
  });
});
