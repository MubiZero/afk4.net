import { describe, expect, it } from 'bun:test';
import { fireEvent, render, screen } from '@testing-library/react';
import { useFormErrors } from './useFormErrors';

function Form({ subject }: { subject: string }) {
  const form = useFormErrors<'name'>(subject);
  return (
    <form {...form.formProps} onSubmit={(event) => { event.preventDefault(); form.check({ name: 'Заполните это поле' }); }}>
      <input {...form.fieldProps('name')} aria-label="name" />
      {form.note('name')}
      <button type="submit">save</button>
    </form>
  );
}

describe('useFormErrors', () => {
  // Правая панель одна на все строки списка: ошибка прошлой строки не должна переехать на следующую.
  it('drops the errors when the form turns to another object', () => {
    const view = render(<Form subject="a" />);
    fireEvent.click(screen.getByText('save'));
    expect(screen.queryByRole('alert')).not.toBeNull();

    view.rerender(<Form subject="b" />);

    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByLabelText('name').getAttribute('aria-invalid')).toBeNull();
  });
});
