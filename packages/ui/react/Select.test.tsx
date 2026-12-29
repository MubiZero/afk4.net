import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, mock } from 'bun:test';
import { useState } from 'react';
import { I18nProvider } from '@afk4/i18n';
import { Dialog } from './Dialog';
import { Select, type SelectOption } from './Select';
import { chooseOption } from './testing';

const OPTIONS: SelectOption[] = [
  { value: 'cash', label: 'Наличные' },
  { value: 'card', label: 'Карта' },
  { value: 'dc', label: 'Перевод', disabled: true },
  { value: 'bonus', label: 'Бонусы' }
];

function Harness({ onChange = () => {} }: { onChange?: (value: string) => void }) {
  const [value, setValue] = useState('cash');
  return (
    <>
      <label htmlFor="method">Способ</label>
      <Select id="method" value={value} options={OPTIONS} onChange={next => { setValue(next); onChange(next); }} />
    </>
  );
}

const combobox = () => screen.getByRole('combobox', { name: 'Способ' });
const key = (target: Element, name: string) => fireEvent.keyDown(target, { key: name });

describe('Select', () => {
  it('is named by its <label> and shows the chosen label', () => {
    render(<Harness />);
    expect(combobox()).toHaveTextContent('Наличные');
  });

  it('chooses by click and returns focus to the button', () => {
    const onChange = mock((_: string) => {});
    render(<Harness onChange={onChange} />);
    chooseOption(combobox(), 'Карта');
    expect(onChange).toHaveBeenCalledWith('card');
    expect(combobox()).toHaveTextContent('Карта');
    expect(document.activeElement).toBe(combobox());
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('walks with arrows, skips a disabled option and commits on Enter', () => {
    render(<Harness />);
    key(combobox(), 'ArrowDown');
    const list = screen.getByRole('listbox');
    key(list, 'ArrowDown');
    key(list, 'ArrowDown');
    key(list, 'Enter');
    expect(combobox()).toHaveTextContent('Бонусы');
  });

  // Формы оборачивают список в <label>: клик по пункту не должен «нажать» кнопку снова.
  it('stays closed after a choice inside a <label>', () => {
    render(<label>Способ<Select value="cash" options={OPTIONS} onChange={() => {}} /></label>);
    chooseOption(screen.getByRole('combobox', { name: /Способ/ }), 'Карта');
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('ignores a click on a disabled option', () => {
    const onChange = mock((_: string) => {});
    render(<Harness onChange={onChange} />);
    fireEvent.click(combobox());
    fireEvent.click(screen.getByRole('option', { name: 'Перевод' }));
    expect(onChange).not.toHaveBeenCalled();
  });

  it('jumps to an option by its first letters', () => {
    render(<Harness />);
    key(combobox(), 'Enter');
    const list = screen.getByRole('listbox');
    key(list, 'б');
    key(list, 'Enter');
    expect(combobox()).toHaveTextContent('Бонусы');
  });

  it('closes only the list on Escape, not the dialog around it', () => {
    const onClose = mock(() => {});
    render(<I18nProvider initialLocale="ru"><Dialog title="Оплата" onClose={onClose}><Harness /></Dialog></I18nProvider>);
    key(combobox(), 'ArrowDown');
    key(screen.getByRole('listbox'), 'Escape');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('shows the placeholder until something is chosen', () => {
    render(<Select aria-label="Зал" placeholder="Выберите зал" value="" options={OPTIONS} onChange={() => {}} />);
    expect(screen.getByRole('combobox', { name: 'Зал' })).toHaveTextContent('Выберите зал');
  });
});

describe('Select: длинный список', () => {
  const many: SelectOption[] = Array.from({ length: 30 }, (_, index) => ({ value: `a${index}`, label: index === 17 ? 'Вернул деньги' : `Действие ${index}` }));

  it('ищет по любой части названия и выбирает с клавиатуры', () => {
    const onChange = mock((_: string) => {});
    render(<I18nProvider initialLocale="ru"><Select aria-label="Действие" value="a0" options={many} onChange={onChange} /></I18nProvider>);
    const trigger = screen.getByRole('combobox', { name: 'Действие' });
    key(trigger, 'Enter');
    const search = screen.getByRole('textbox', { name: 'Поиск' });
    expect(document.activeElement).toBe(search);
    fireEvent.change(search, { target: { value: 'деньги' } });
    expect(screen.getAllByRole('option')).toHaveLength(1);
    key(search, 'Enter');
    expect(onChange).toHaveBeenCalledWith('a17');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('говорит, когда ничего не нашлось, и Escape закрывает только список', () => {
    render(<I18nProvider initialLocale="ru"><Select aria-label="Действие" value="a0" options={many} onChange={() => {}} /></I18nProvider>);
    fireEvent.click(screen.getByRole('combobox', { name: 'Действие' }));
    const search = screen.getByRole('textbox', { name: 'Поиск' });
    fireEvent.change(search, { target: { value: 'щщщ' } });
    expect(screen.getByText('Ничего не найдено')).toBeTruthy();
    key(search, 'Enter');
    expect(screen.getByRole('listbox')).toBeTruthy();
    key(search, 'Escape');
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('щелчок мимо пункта внутри подписи поля не закрывает список', () => {
    render(<I18nProvider initialLocale="ru"><label>Действие<Select value="a0" options={many} onChange={() => {}} /></label></I18nProvider>);
    fireEvent.click(screen.getByRole('combobox'));
    fireEvent.change(screen.getByRole('textbox', { name: 'Поиск' }), { target: { value: 'щщщ' } });
    // Браузер «нажимает» подписанную кнопку, только если щелчок не отменён. happy-dom делает это раньше
    // обработчиков, поэтому проверяется сама отмена.
    expect(fireEvent.click(screen.getByText('Ничего не найдено'))).toBe(false);
  });
});
