import { Component, type ReactNode } from 'react';
import { Button } from './Button';

// Последняя защита от белого экрана: ошибка отрисовки одного куска не должна ронять всё остальное
// (рельс и шапку Панели, соседние вкладки, окно мастера без адресной строки). Вместо упавшего куска
// человек видит сообщение и, если есть `retryLabel`, кнопку «попробовать ещё раз».
//
// Строки приходят готовыми: граница — класс, а хук локали в нём не вызвать.
// `resetKey` — что считать другим содержимым, на котором стоит попробовать заново (например,
// `${organizationId}:${tab}`). Не `children`: JSX новый почти на каждой отрисовке родителя, и граница
// сбрасывалась бы раньше, чем человек увидит сообщение, а при повторном падении — крутилась бы в петле.
// Без `resetKey` сбрасывает только кнопка (или перемонтирование границы через `key`).
// `onCatch` — что сделать ещё при падении (оболочка игрока по нему сама перезагружает страницу).
// `className` — вид сообщения у приложения; без него `.ui-crash`.
interface Props {
  message: string;
  retryLabel?: string;
  resetKey?: unknown;
  onCatch?: (error: unknown) => void;
  className?: string;
  children: ReactNode;
}

interface State {
  failed: boolean;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { failed: false };

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    this.props.onCatch?.(error);
  }

  componentDidUpdate(prevProps: Props) {
    if (this.state.failed && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ failed: false });
    }
  }

  render() {
    if (!this.state.failed) {
      return this.props.children;
    }
    const { message, retryLabel, className = 'ui-crash' } = this.props;
    return (
      <div className={className} role="alert">
        {retryLabel === undefined ? message : (
          <>
            <p>{message}</p>
            <Button onClick={() => this.setState({ failed: false })}>{retryLabel}</Button>
          </>
        )}
      </div>
    );
  }
}
