import { useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { useI18n } from '@afk4/i18n';
import { cx } from './cx';
import { useDismiss } from './useDismiss';

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

// С какого числа пунктов над списком появляется поиск: дальше прокрутка и «первые буквы» уже не помогают.
const SEARCH_FROM = 15;

// Отдельным компонентом: переводы нужны только длинному списку, короткий живёт и без I18nProvider.
function SelectSearch({ value, onChange, listboxId, activeId, onKeyDown }: {
  value: string;
  onChange: (value: string) => void;
  listboxId: string;
  activeId: string | undefined;
  onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
}) {
  const { t } = useI18n();
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => { inputRef.current?.focus({ preventScroll: true }); }, []);
  return (
    <>
      <input
        ref={inputRef}
        type="text"
        className="ui-dropdown-search"
        value={value}
        placeholder={t('common.search')}
        aria-label={t('common.search')}
        aria-controls={listboxId}
        aria-activedescendant={activeId}
        autoComplete="off"
        spellCheck={false}
        onChange={event => onChange(event.currentTarget.value)}
        onKeyDown={onKeyDown}
      />
    </>
  );
}

function NothingFound() {
  const { t } = useI18n();
  return <p className="ui-dropdown-empty" role="status">{t('common.nothingFound')}</p>;
}

// Выпадающий список кита вместо нативного <select>: попап ОС не берёт тему и акцент приложения
// (белый список на тёмном фоне). Клавиатура как у нативного: стрелки, Home/End, Enter/пробел,
// Escape, поиск по первым буквам; фокус после выбора возвращается на кнопку. У длинного списка
// вместо первых букв — поле поиска по любой части названия.
// `id` уходит на кнопку, поэтому <label htmlFor> подписывает список, как и раньше.
export function Select({
  value,
  options,
  onChange,
  disabled = false,
  placeholder,
  id,
  className,
  size,
  'aria-label': ariaLabel,
  'aria-labelledby': ariaLabelledBy,
  'aria-describedby': ariaDescribedBy,
  'aria-invalid': ariaInvalid
}: {
  value: string;
  options: readonly SelectOption[];
  onChange: (value: string) => void;
  disabled?: boolean;
  placeholder?: string;
  id?: string;
  className?: string;
  size?: 'sm';
  'aria-label'?: string;
  'aria-labelledby'?: string;
  'aria-describedby'?: string;
  'aria-invalid'?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const typed = useRef({ text: '', at: 0 });
  const baseId = useId();
  const listboxId = `${baseId}-listbox`;
  const optionId = (index: number) => `${baseId}-option-${index}`;
  const searchable = options.length > SEARCH_FROM;
  const [query, setQuery] = useState('');
  const needle = query.trim().toLocaleLowerCase();
  const shown = needle ? options.filter(option => option.label.toLocaleLowerCase().includes(needle)) : options;

  const selected = options.find(option => option.value === value);
  const enabled = (index: number) => shown[index] !== undefined && shown[index].disabled !== true;
  const canOpen = !disabled && options.some(option => option.disabled !== true);

  useDismiss(open, () => setOpen(false), [rootRef], { closeOnEscape: false });

  // Внутри окна список выходит из его прокрутки: иначе от пятнадцати мест видно четыре, а низ
  // перекрыт краем окна. Встаёт под кнопкой или над ней — где места больше. Положение считается
  // до открытия: список, открывшийся сначала внутри окна, успевал бы прокрутить его под собой.
  const [floating, setFloating] = useState<CSSProperties>();
  const openList = () => {
    setQuery('');
    const trigger = triggerRef.current;
    if (trigger?.closest('.panel-modal')) {
      const rect = trigger.getBoundingClientRect();
      const below = window.innerHeight - rect.bottom - 8;
      const above = rect.top - 8;
      const up = below < 240 && above > below;
      setFloating({
        position: 'fixed',
        left: rect.left,
        width: rect.width,
        right: 'auto',
        top: up ? 'auto' : rect.bottom + 4,
        bottom: up ? window.innerHeight - rect.top + 4 : 'auto',
        maxHeight: Math.min(320, up ? above : below)
      });
    } else {
      setFloating(undefined);
    }
    setOpen(true);
  };

  // Прокрутили окно — кнопка уехала из-под списка: закрываем, а не оставляем его висеть в воздухе.
  useEffect(() => {
    if (!open || floating === undefined) return undefined;
    const onScroll = (event: Event) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    window.addEventListener('scroll', onScroll, true);
    return () => window.removeEventListener('scroll', onScroll, true);
  }, [open, floating]);

  // На открытии подсвечен уже выбранный пункт, и он прокручен в середину списка.
  useEffect(() => {
    if (!open) return;
    const selectedIndex = options.findIndex(option => option.value === value);
    const index = selectedIndex >= 0 ? selectedIndex : options.findIndex(option => option.disabled !== true);
    setActiveIndex(index);
    const list = listRef.current;
    if (!searchable) list?.focus({ preventScroll: true });
    const item = list?.children[index] as HTMLElement | undefined;
    if (list && item) list.scrollTop = item.offsetTop - list.clientHeight / 2 + item.clientHeight / 2;
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!open) return;
    // Крутим только сам список: scrollIntoView прокручивал бы и окно под ним.
    const list = listRef.current;
    const item = list?.children[activeIndex] as HTMLElement | undefined;
    if (!list || !item) return;
    if (item.offsetTop < list.scrollTop) list.scrollTop = item.offsetTop;
    else if (item.offsetTop + item.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = item.offsetTop + item.offsetHeight - list.clientHeight;
  }, [open, activeIndex]);

  const close = () => {
    setOpen(false);
    triggerRef.current?.focus();
  };

  const search = (next: string) => {
    setQuery(next);
    const wanted = next.trim().toLocaleLowerCase();
    const found = wanted ? options.filter(option => option.label.toLocaleLowerCase().includes(wanted)) : options;
    setActiveIndex(found.findIndex(option => option.disabled !== true));
    if (listRef.current) listRef.current.scrollTop = 0;
  };

  const commit = (index: number) => {
    if (!enabled(index)) return;
    if (shown[index].value !== value) onChange(shown[index].value);
    close();
  };

  // Шаг по стрелке перескакивает неактивные пункты; у края списка остаётся на месте.
  const step = (from: number, delta: 1 | -1) => {
    for (let index = from + delta; index >= 0 && index < shown.length; index += delta) {
      if (enabled(index)) return index;
    }
    return from;
  };

  const typeahead = (key: string) => {
    const now = Date.now();
    const text = now - typed.current.at < 700 ? typed.current.text + key.toLocaleLowerCase() : key.toLocaleLowerCase();
    typed.current = { text, at: now };
    const order = [...options.keys()].map(offset => (activeIndex + (text.length === 1 ? 1 : 0) + offset) % options.length);
    const match = order.find(index => enabled(index) && options[index].label.toLocaleLowerCase().startsWith(text));
    if (match !== undefined) setActiveIndex(match);
  };

  const onTriggerKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (!canOpen) return;
    if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(event.key)) {
      event.preventDefault();
      openList();
    }
  };

  const onListKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const keys: Record<string, () => void> = {
      // Escape закрывает только список, а не окно, в котором он стоит.
      Escape: () => { event.stopPropagation(); close(); },
      ArrowDown: () => setActiveIndex(index => step(index, 1)),
      ArrowUp: () => setActiveIndex(index => step(index, -1)),
      Home: () => setActiveIndex(step(-1, 1)),
      End: () => setActiveIndex(step(shown.length, -1)),
      Enter: () => commit(activeIndex),
      ' ': () => commit(activeIndex)
    };
    // В поле поиска пробел и Home/End принадлежат тексту.
    if (searchable && [' ', 'Home', 'End'].includes(event.key)) return;
    if (event.key === 'Tab') {
      setOpen(false);
      return;
    }
    const action = keys[event.key];
    if (action !== undefined) {
      event.preventDefault();
      action();
    } else if (!searchable && event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      typeahead(event.key);
    }
  };

  const list = (
    <ul
      ref={listRef}
      id={listboxId}
      className={searchable ? 'ui-dropdown-options' : 'ui-dropdown-list'}
      style={searchable ? undefined : floating}
      role="listbox"
      aria-label={ariaLabel}
      aria-labelledby={ariaLabel === undefined ? ariaLabelledBy : undefined}
      aria-activedescendant={shown[activeIndex] ? optionId(activeIndex) : undefined}
      tabIndex={-1}
      onKeyDown={searchable ? undefined : onListKeyDown}
    >
      {shown.map((option, index) => {
        const isSelected = option.value === value;
        return (
          <li
            key={option.value}
            id={optionId(index)}
            role="option"
            aria-selected={isSelected}
            aria-disabled={option.disabled === true || undefined}
            className={cx('ui-dropdown-option', index === activeIndex && 'is-active', isSelected && 'is-selected')}
            onPointerEnter={() => { if (enabled(index)) setActiveIndex(index); }}
            onClick={event => {
              // Пункт стоит внутри <label> формы: без отмены браузер «нажмёт» подписанную кнопку и откроет список снова.
              event.preventDefault();
              commit(index);
            }}
          >
            <span>{option.label}</span>
            {isSelected && <Check size={14} aria-hidden="true" />}
          </li>
        );
      })}
    </ul>
  );

  return (
    <div ref={rootRef} className={cx('ui-dropdown', size === 'sm' && 'ui-dropdown--sm', className)}>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        className="ui-select ui-dropdown-trigger"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        aria-describedby={ariaDescribedBy}
        aria-invalid={ariaInvalid}
        disabled={disabled}
        onClick={() => { if (!canOpen) return; if (open) setOpen(false); else openList(); }}
        onKeyDown={onTriggerKeyDown}
      >
        <span className={cx('ui-dropdown-value', !selected && 'is-placeholder')}>{selected?.label ?? placeholder ?? ''}</span>
        <ChevronDown size={15} aria-hidden="true" className="ui-dropdown-caret" />
      </button>
      {open && (searchable
        ? (
          // Список стоит внутри <label> формы: щелчок мимо пункта «нажал» бы подписанную кнопку и закрыл его.
          <div className="ui-dropdown-list ui-dropdown-list--search" style={floating} onClick={event => event.preventDefault()}>
            <SelectSearch
              value={query}
              onChange={search}
              listboxId={listboxId}
              activeId={shown[activeIndex] ? optionId(activeIndex) : undefined}
              onKeyDown={onListKeyDown}
            />
            {list}
            {shown.length === 0 && <NothingFound />}
          </div>
        )
        : list)}
    </div>
  );
}
