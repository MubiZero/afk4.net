import { afterEach, describe, expect, it, mock } from 'bun:test';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { I18nProvider } from '@afk4/i18n';
import { optionLabels } from '@afk4/ui/react/testing';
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
        signOffCandidates={[{ staffUserId: 'staff-2', displayName: 'Мадина К.' }]}
        signOffStaffUserId=""
        signOffReason=""
        signOffPin=""
        onChangeSignOffPin={() => {}}
        signOffDemanded={false}
        onChangeCounted={() => {}}
        onChangeNote={() => {}}
        onChangeSignOffStaffUserId={() => {}}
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

  // Подписать некому только тогда, когда единственный старший и есть открывший смену: совет один.
  it('когда подписать некому, велит закрыть смену тому, кто её открыл', () => {
    renderModal({ counted: '0', signOffCandidates: [] });
    expect(screen.getByText(/Пусть он закроет смену сам/)).toBeInTheDocument();
  });

  it('пока состав подписантов не прочитан, не говорит, что подписать некому', () => {
    renderModal({ counted: '0', signOffCandidates: [], toleranceMinorUnits: null, signOffDemanded: true });
    expect(screen.queryByText(/Подписать некому/)).toBeNull();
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

  /**
   * Расхождение больше допуска филиала не закрывает смену без подписи второго менеджера.
   * Раньше отправить подпись было нечем вовсе: сервер отказывал, и смена не закрывалась никак —
   * ни в этот вечер, ни на следующий день.
   */
  it('сверх допуска требует подпись и держит кнопку закрытой, пока её не выбрали', () => {
    // Ожидается 115.00, насчитали 120.00 — расхождение 500 при допуске 2000: подпись не нужна.
    renderModal();
    expect(screen.queryByLabelText('Кто подписывает')).toBeNull();
    cleanup();

    // Насчитали 150.00 — расхождение 3500, больше допуска.
    renderModal({ counted: '150.00' });
    const picker = screen.getByRole('combobox', { name: 'Кто подписывает' });
    expect(picker).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Закрыть смену/ })).toBeDisabled();
    expect(optionLabels(picker)).toContain('Мадина К.');
  });

  // Одного имени из списка мало: кассир выбрал бы старшего за него самого.
  it('выбранный подписант вводит свой ПИН-код, и только тогда кнопка доступна', () => {
    renderModal({ counted: '150.00', signOffStaffUserId: 'staff-2' });
    expect(screen.getByRole('button', { name: /Закрыть смену/ })).toBeDisabled();
    expect(screen.getByLabelText('ПИН-код подписывающего')).toHaveAttribute('type', 'password');
    cleanup();

    renderModal({ counted: '150.00', signOffStaffUserId: 'staff-2', signOffPin: '246810' });
    expect(screen.getByRole('button', { name: /Закрыть смену/ })).not.toBeDisabled();
  });

  it('свою подпись без причины не принимает', () => {
    const own = { counted: '150.00', selfSigner: { staffUserId: 'me', displayName: 'Фаррух' }, signOffCandidates: [], signOffStaffUserId: 'me', signOffPin: '246810' };
    renderModal(own);
    expect(screen.getByRole('button', { name: /Закрыть смену/ })).toBeDisabled();
    expect(screen.getByLabelText('Ваш ПИН-код')).toBeInTheDocument();
    cleanup();

    renderModal({ ...own, signOffReason: 'обсчитался' });
    expect(screen.getByRole('button', { name: /Закрыть смену/ })).not.toBeDisabled();
  });

  // Допуск ещё не загружен — подпись не навязываем: решает сервер, как и до этой правки.
  it('без известного допуска подпись не требует', () => {
    renderModal({ counted: '150.00', toleranceMinorUnits: null });
    expect(screen.queryByLabelText('Кто подписывает')).toBeNull();
    expect(screen.getByRole('button', { name: /Закрыть смену/ })).not.toBeDisabled();
  });

  // Допуск филиала мог не подгрузиться — тогда посчитать необходимость подписи заранее нечем,
  // поле не появлялось, сервер каждый раз отказывал, и смену с недостачей было не закрыть.
  it('показывает подпись, когда сервер её потребовал, даже без допуска', () => {
    renderModal({ toleranceMinorUnits: null, signOffDemanded: true, counted: '10.00' });

    expect(screen.getByText('Сервер требует подпись старшего: расхождение больше допустимого по этому филиалу.')).toBeInTheDocument();
    expect(screen.getByLabelText('Кто подписывает')).toBeInTheDocument();
  });

  it('без требования сервера и без допуска подпись не спрашивается', () => {
    renderModal({ toleranceMinorUnits: null, signOffDemanded: false, counted: '10.00' });

    expect(screen.queryByLabelText('Кто подписывает')).toBeNull();
  });
});
