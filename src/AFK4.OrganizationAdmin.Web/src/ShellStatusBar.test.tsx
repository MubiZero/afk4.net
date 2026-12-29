import { I18nProvider } from '@afk4/i18n';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'bun:test';
import { ShellStatusBar } from './ShellStatusBar';

describe('ShellStatusBar', () => {
  it('renders the permanent authoritative system fields', () => {
    render(
      <I18nProvider initialLocale="ru">
        <ShellStatusBar
          operatorName="Иванов И.И."
          roleNames={['operator']}
          clubName="Арена"
          realtimeState="connected"
          realtimeError={null}
          dataSource="backend"
          serverUnreachable={false}
          appVersion="2.45.1"
          workspaceFeedback={null}
        />
      </I18nProvider>
    );

    expect(screen.getByText('Иванов И.И.')).toBeInTheDocument();
    expect(screen.getByText('Администратор')).toBeInTheDocument();
    expect(screen.getByText('Арена')).toBeInTheDocument();
    expect(screen.getByText('Онлайн')).toBeInTheDocument();
    expect(screen.getByText('2.45.1')).toBeInTheDocument();
    expect(screen.getByText(/^\d{2}:\d{2}$/)).toBeInTheDocument();
    expect(screen.queryByText(/Касса:/)).not.toBeInTheDocument();
  });

  // Приёмка 30.09.2026: в браузере версии нет, и строка «Вер.: —» только занимала место.
  it('не показывает поле версии, когда версии нет', () => {
    render(
      <I18nProvider initialLocale="ru">
        <ShellStatusBar
          operatorName="Иванов И.И."
          roleNames={['operator']}
          clubName="Арена"
          realtimeState="connected"
          realtimeError={null}
          dataSource="backend"
          serverUnreachable={false}
          appVersion=""
          workspaceFeedback={null}
        />
      </I18nProvider>
    );

    expect(screen.queryByText(/^Вер\.:/)).not.toBeInTheDocument();
  });
});
