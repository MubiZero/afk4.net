import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, mock } from 'bun:test';
import { I18nProvider } from '@afk4/i18n';
import { Alert } from './Alert';
import { Button, CloseButton, IconButton } from './Button';
import { CountChip, FilterChip, StatusBadge } from './chips';
import { EmptyState, LoadFailure } from './states';
import { Money, Num } from './numbers';
import { SectionHeader } from './SectionHeader';
import { Inspector } from './Inspector';
import { useBlockedReason } from './BlockedReason';
import { Field, fieldErrorId } from './Field';
import { PhoneField } from './PhoneField';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './Table';

describe('Button', () => {
  it('maps a role onto the kit classes and is never a stray submit', () => {
    render(<Button variant="primary" size="lg" block>Сохранить</Button>);
    const button = screen.getByRole('button', { name: 'Сохранить' });
    expect(button.className).toBe('ui-btn ui-btn--primary ui-btn--lg ui-btn--block');
    expect(button).toHaveAttribute('type', 'button');
  });

  it('defaults to secondary: the main button has to be chosen on purpose', () => {
    render(<Button>Отмена</Button>);
    expect(screen.getByRole('button', { name: 'Отмена' }).className).toBe('ui-btn');
  });

  it('busy: крутилка, кнопка заблокирована и помечена занятой', () => {
    render(<Button busy>Сохранить</Button>);
    const button = screen.getByRole('button', { name: 'Сохранить' });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute('aria-busy', 'true');
    expect(button.querySelector('.ui-spinner')).not.toBeNull();
  });

  it('names an icon-only button for the screen reader and the mouse alike', () => {
    render(<IconButton label="Обновить" icon={<svg />} size="sm" />);
    const button = screen.getByRole('button', { name: 'Обновить' });
    expect(button).toHaveAttribute('title', 'Обновить');
    expect(button.className).toBe('ui-btn ui-btn--icon ui-btn--sm');
  });

  it('closes with one shared ✕', () => {
    const onClick = mock(() => {});
    render(<CloseButton label="Закрыть карточку" onClick={onClick} />);
    fireEvent.click(screen.getByRole('button', { name: 'Закрыть карточку' }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });
});

describe('chips', () => {
  it('tells a pressed filter by aria-pressed, not by colour alone', () => {
    render(<FilterChip label="Есть долг" count={3} pressed onClick={() => {}} />);
    expect(screen.getByRole('button', { name: 'Есть долг 3' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('draws a count and a status from the fixed vocabulary', () => {
    const { container } = render(<><CountChip label="Долги" value="35 с." tone="critical" /><StatusBadge tone="danger">Долг</StatusBadge></>);
    expect(container.querySelector('.ui-chip--count.is-critical')).toHaveTextContent('Долги35 с.');
    expect(screen.getByText('Долг')).toHaveClass('ui-chip--status', 'is-danger');
  });
});

describe('EmptyState', () => {
  it('offers the next step as a button', () => {
    const onClick = mock(() => {});
    render(<EmptyState title="Товаров пока нет" next={{ kind: 'action', label: 'Добавить товар', onClick }} />);
    fireEvent.click(screen.getByRole('button', { name: 'Добавить товар' }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('names who holds the right instead of a button that would be refused', () => {
    const { container } = render(<EmptyState title="Сотрудников нет" next={{ kind: 'denied', hint: 'Пригласить может управляющий.' }} />);
    expect(container.querySelector('.empty-state button')).toBeNull();
    expect(screen.getByText('Пригласить может управляющий.')).toBeInTheDocument();
  });

  it('fits in one line when the panel has room for one', () => {
    const { container } = render(<EmptyState inline className="x" title="Броней нет." next={{ kind: 'calm', hint: 'Новые появятся здесь.' }} />);
    expect(container.querySelector('p.x')).toHaveTextContent('Броней нет. Новые появятся здесь.');
  });
});

describe('LoadFailure', () => {
  it('says what failed, why, and retries only when retry can help', () => {
    const onClick = mock(() => {});
    const { rerender } = render(<LoadFailure title="Счета не загрузились" detail="Сервер не ответил." retry={{ label: 'Повторить', onClick }} />);
    expect(screen.getByRole('alert')).toHaveTextContent('Счета не загрузилисьСервер не ответил.');
    // Заголовок панели состояния — заголовок и для диктора: по нему прыгают, как по заголовкам страницы.
    expect(screen.getByRole('heading', { level: 2, name: 'Счета не загрузились' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
    expect(onClick).toHaveBeenCalledTimes(1);
    rerender(<LoadFailure title="Счета не загрузились" detail="Недостаточно прав." hint="Доступ выдаёт владелец." />);
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByRole('alert')).toHaveTextContent('Доступ выдаёт владелец.');
  });

  it('marks a failed part with one line and keeps the rest on screen', () => {
    render(<p>Баланс 450 с.</p>);
    render(<LoadFailure inline detail="История не загрузилась." retry={{ label: 'Повторить', onClick: () => {} }} />);
    expect(screen.getByRole('alert')).toHaveClass('ui-alert');
    expect(screen.getByText('Баланс 450 с.')).toBeInTheDocument();
  });
});

describe('numbers', () => {
  it('writes an unknown amount as a dash, not as a free «0 с.»', () => {
    render(<Money minorUnits={null} currencyCode="TJS" />);
    expect(screen.getByText('—')).toHaveClass('ui-money', 'ui-money--muted');
  });

  it('signs a movement with a real minus', () => {
    render(<><Money minorUnits={-1200} currencyCode="TJS" signed /><Money minorUnits={1200} currencyCode="TJS" signed /></>);
    expect(screen.getByText(/^−/)).toHaveClass('ui-money--neg');
    expect(screen.getByText(/^\+/)).toHaveClass('ui-money--pos');
  });

  it('keeps any other number in tabular figures', () => {
    render(<Num>3 из 10</Num>);
    expect(screen.getByText('3 из 10')).toHaveClass('ui-num');
  });
});

describe('SectionHeader', () => {
  it('lays out title, counts and one action, then tabs and tools', () => {
    const { container } = render(
      <SectionHeader
        title="Клиенты"
        counts={[{ label: 'Клиентов', value: 6 }, { label: 'Долги', value: '35 с.', tone: 'warning' }]}
        action={<Button variant="primary">Новый клиент</Button>}
        tabs={<div role="tablist" />}
        tools={<input aria-label="Поиск" />}
      />,
    );
    expect(screen.getByRole('heading', { level: 1, name: 'Клиенты' })).toBeInTheDocument();
    expect(container.querySelectorAll('.ui-section-header-aside .ui-chip--count')).toHaveLength(2);
    const order = [...container.querySelector('.ui-section-header')!.children].map((node) => node.className || node.getAttribute('role'));
    expect(order).toEqual(['ui-section-header-main', 'tablist', 'ui-section-header-tools']);
  });
});

describe('Inspector', () => {
  it('is a region named by its title, with the menu and close in the head', () => {
    const onClose = mock(() => {});
    render(
      <I18nProvider initialLocale="ru">
      <Inspector
        title="Фариза Назарова"
        subtitle="+992 93 100 20 30"
        close={{ onClose }}
        menu={{ label: 'Ещё', actions: [{ id: 'x', label: 'Ручная корректировка', onSelect: () => {} }] }}
        figure={{ label: 'Баланс', value: <Money minorUnits={45000} currencyCode="TJS" /> }}
      >
        <Inspector.Actions
          primary={<Button variant="primary" block>Пополнить</Button>}
          secondary={[<Button key="a">Бронь</Button>, <Button key="b">Сесть</Button>]}
        />
        <Inspector.Facts items={[{ label: 'Тариф', value: 'Growth' }]} />
        <Inspector.Section label="Пакеты"><p>Ночной 5ч</p></Inspector.Section>
      </Inspector>
      </I18nProvider>,
    );
    expect(screen.getByRole('complementary', { name: 'Фариза Назарова' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Закрыть' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Ещё' })).toBeInTheDocument();
    expect(screen.getByRole('term')).toHaveTextContent('Тариф');
    expect(screen.getByRole('definition')).toHaveTextContent('Growth');
    expect(screen.getByRole('heading', { level: 3, name: 'Пакеты' })).toHaveClass('ui-section-label');
  });
});

describe('useBlockedReason', () => {
  function Pay({ reason }: { reason: string | null }) {
    const blocked = useBlockedReason(reason);
    return <><Button disabled={reason !== null} aria-describedby={blocked.describedBy}>Принять</Button>{blocked.hint}</>;
  }

  it('ties the reason to the button so it is read together with it', () => {
    render(<Pay reason="Сначала откройте смену." />);
    expect(screen.getByRole('button', { name: 'Принять' })).toHaveAccessibleDescription('Сначала откройте смену.');
  });

  it('says nothing when nothing blocks', () => {
    render(<Pay reason={null} />);
    expect(screen.getByRole('button', { name: 'Принять' })).not.toHaveAttribute('aria-describedby');
  });
});

describe('Field', () => {
  it('names the control by its label and keeps the error next to it', () => {
    render(
      <Field label="Название" htmlFor="name" error="Введите название.">
        <input id="name" aria-describedby={fieldErrorId('name')} />
      </Field>
    );
    // Ошибка не входит в имя поля: имя — только подпись.
    const input = screen.getByRole('textbox', { name: 'Название' });
    expect(input).toHaveAccessibleDescription('Введите название.');
    expect(input.parentElement?.className).toBe('ui-field');
  });

  it('without htmlFor the label wraps the control and nesting links them', () => {
    render(<Field label="Заметка"><textarea /></Field>);
    expect(screen.getByRole('textbox', { name: 'Заметка' }).closest('label')?.className).toBe('ui-field');
  });

  it('keeps the screen class next to ui-field in both markups', () => {
    render(<><Field label="Сумма" className="top-up__custom"><input /></Field><Field label="Имя" htmlFor="n" className="wide"><input id="n" /></Field></>);
    expect(screen.getByRole('textbox', { name: 'Сумма' }).closest('.ui-field')?.className).toBe('ui-field top-up__custom');
    expect(screen.getByRole('textbox', { name: 'Имя' }).closest('.ui-field')?.className).toBe('ui-field wide');
  });
});

describe('Table', () => {
  it('is a real table in the kit panel, headers scoped to columns', () => {
    const { container } = render(
      <Table>
        <TableHeader><TableRow><TableHead>Счёт</TableHead></TableRow></TableHeader>
        <TableBody><TableRow><TableCell>№1</TableCell></TableRow></TableBody>
      </Table>
    );
    expect(container.querySelector('.table-panel > table.pc-table')).not.toBeNull();
    expect(screen.getByRole('columnheader', { name: 'Счёт' })).toHaveAttribute('scope', 'col');
  });
});

describe('Alert', () => {
  it('error is announced at once, a warning politely; icon and dismiss are opt-in', () => {
    const onDismiss = mock(() => {});
    const { rerender } = render(<Alert spaced>Не вышло</Alert>);
    expect(screen.getByRole('alert')).toHaveClass('ui-alert', 'ui-alert--spaced');
    expect(screen.getByRole('alert').querySelector('svg')).toBeNull();
    rerender(<Alert tone="warning" icon>Есть последствия</Alert>);
    expect(screen.getByRole('status')).toHaveClass('ui-alert--warning');
    expect(screen.getByRole('status').querySelector('svg')).not.toBeNull();
    rerender(<I18nProvider initialLocale="ru"><Alert onDismiss={onDismiss}>Не вышло</Alert></I18nProvider>);
    fireEvent.click(screen.getByRole('button', { name: 'Закрыть' }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});

describe('PhoneField', () => {
  it('prefixes the country code, masks the number and gives raw input back formatted', () => {
    const onChange = mock((_value: string) => {});
    render(<PhoneField label="Телефон" value="937380070" onChange={onChange} />);
    const input = screen.getByRole('textbox', { name: 'Телефон' });
    expect(input).toHaveValue('93 738 00 70');
    expect(screen.getByText('+992')).toHaveClass('ui-phone-prefix');
    fireEvent.change(input, { target: { value: '+992 90 111' } });
    expect(onChange).toHaveBeenCalledWith('90 111');
  });

  it('a hint marks the field invalid and describes it', () => {
    render(<PhoneField label="Телефон" value="93" onChange={() => {}} hint="Номер неполный" />);
    const input = screen.getByRole('textbox', { name: 'Телефон' });
    expect(input).toBeInvalid();
    expect(input).toHaveAccessibleDescription('Номер неполный');
  });
});

describe('EmptyState в строку', () => {
  it('не слепляет заголовок без точки со следующим предложением', () => {
    const { container } = render(<EmptyState inline title="Все уже здесь" next={{ kind: 'calm', hint: 'Добавьте нового кнопкой.' }} />);
    expect(container.textContent).toBe('Все уже здесь. Добавьте нового кнопкой.');
  });
});
