import { fireEvent, within } from '@testing-library/react';

/** Выбрать пункт в Select кита так, как это делает человек: открыть список и нажать пункт. */
export function chooseOption(combobox: HTMLElement, label: string | RegExp) {
  fireEvent.click(combobox);
  const listbox = document.getElementById(combobox.getAttribute('aria-controls') ?? '');
  if (listbox === null) throw new Error(`Список не открылся: ${combobox.textContent ?? ''}`);
  fireEvent.click(within(listbox).getByRole('option', { name: label }));
}

/** Подписи всех пунктов Select кита: список открывается, читается и закрывается обратно. */
export function optionLabels(combobox: HTMLElement): string[] {
  fireEvent.click(combobox);
  const listbox = document.getElementById(combobox.getAttribute('aria-controls') ?? '');
  if (listbox === null) throw new Error('Список не открылся');
  const labels = within(listbox).getAllByRole('option').map(option => option.textContent ?? '');
  fireEvent.click(combobox);
  return labels;
}
