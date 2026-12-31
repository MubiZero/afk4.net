import { afterEach, describe, expect, it, mock } from 'bun:test';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { I18nProvider } from '@afk4/i18n';
import { CloseShiftModal } from './CloseShiftModal';

afterEach(cleanup);

function renderModal(overrides: Partial<Parameters<typeof CloseShiftModal>[0]> = {}) {
  const onSubmit = mock(() => {});
  render(
    <I18nProvider initialLocale="ru">
      <CloseShiftModal
        expectedCash={{ currencyCode: 'TJS', minorUnits: 11500 }}
        counted="120.00"
        note="Закрытие смены"
        currencyCode="TJS"
        toleranceMinorUnits={2000}
        signOffReason=""
        signOffDemanded={false}
        onChangeCounted={() => {}}
        onChangeNote={() => {}}
        onChangeSignOffReason={() => {}}
        onClose={() => {}}
        onSubmit={onSubmit}
        busy={false}
        {...overrides}
      />
    </I18nProvider>
  );
  return { onSubmit };
}

describe('CloseShiftModal', () => {
  // Закрыть смену с невыданными чаевыми можно, но человек должен знать, что долг остаётся.
  it('говорит о невыданных чаевых, но закрыть не мешает', () => {
    const { onSubmit } = renderModal({ unpaidTips: { minorUnits: 1500, name: 'Шерзод' } });

    expect(screen.getByText(/Не выданы чаевые: 15\s?с\. для Шерзод/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Закрыть смену/ }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it('показывает ожидаемую сумму', () => {
    renderModal();
    expect(screen.getByText('Ожидается')).toBeInTheDocument();
    // formatMoney(11500 minor TJS) → '115 с.' (целые числа без дробной части, символ с.)
    expect(screen.getByText('115 с.')).toBeInTheDocument();
  });

  it('считает расхождение факт − ожидается (120 − 115 = +5 с.)', () => {
    renderModal();
    // 12000 − 11500 = 500 minor = 5 major → '5 с.'
    expect(screen.getByText('5 с.')).toBeInTheDocument();
  });

  it('submit вызывает onSubmit', () => {
    const { onSubmit } = renderModal();
    fireEvent.click(screen.getByRole('button', { name: 'Закрыть смену' }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it('при counted="" расхождение показывает «—» (пустой/невалидный ввод)', () => {
    renderModal({ counted: '' });
    expect(screen.getByText('—')).toBeInTheDocument();
  });

  it('при counted="0" расхождение = 0 − 115 = −115 с. (с настоящим минусом, не дефисом)', () => {
    renderModal({ counted: '0' });
    // -11500 minor TJS → '−115 с.' (минус U+2212, без дробной части)
    expect(screen.getByText('−115 с.')).toBeInTheDocument();
  });

  // Решение владельца 2026-12-29: недостачу подтверждает тот, кто закрывает смену, но не молча.
  it('сверх допуска просит причину и держит кнопку закрытой, пока её нет', () => {
    // Ожидается 115.00, насчитали 120.00: расхождение 5 с. при допуске 20 с.
    renderModal();
    expect(screen.queryByLabelText('Причина расхождения')).toBeNull();
    cleanup();

    renderModal({ counted: '150.00', signOffReason: '   ' });
    expect(screen.getByText('Расхождение больше допуска в 20 с. Напишите причину: её увидит владелец.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Закрыть смену/ })).toBeDisabled();
    cleanup();

    renderModal({ counted: '150.00', signOffReason: 'обсчитался' });
    expect(screen.getByRole('button', { name: /Закрыть смену/ })).not.toBeDisabled();
  });

  // Допуск ещё не загружен: причину не навязываем, решает сервер.
  it('без известного допуска причину не требует', () => {
    renderModal({ counted: '150.00', toleranceMinorUnits: null });
    expect(screen.queryByLabelText('Причина расхождения')).toBeNull();
    expect(screen.getByRole('button', { name: /Закрыть смену/ })).not.toBeDisabled();
  });

  // Допуск не подгрузился, а сервер отказал: без поля смену с недостачей было бы не закрыть.
  it('показывает причину, когда сервер её потребовал, даже без допуска', () => {
    renderModal({ toleranceMinorUnits: null, signOffDemanded: true, counted: '10.00' });
    expect(screen.getByText('Расхождение больше допустимого по этому филиалу. Напишите причину: её увидит владелец.')).toBeInTheDocument();
    expect(screen.getByLabelText('Причина расхождения')).toBeInTheDocument();
  });
});
