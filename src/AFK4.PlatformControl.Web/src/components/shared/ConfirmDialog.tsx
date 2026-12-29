import { useEffect, useState } from 'react';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Field, Dialog } from '@afk4/ui/react';

export interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description?: string;
  confirmLabel: string;
  cancelLabel: string;
  reasonLabel?: string;
  /// Нужна ли причина, чтобы подтвердить. По умолчанию да — её спрашивают там, где она попадёт в
  /// журнал и объяснит соседу, почему клуб приостановлен. Но «Референс платежа (необязательно)»
  /// с неактивной кнопкой — обещание, которого интерфейс не выполняет.
  reasonRequired?: boolean;
  destructive?: boolean;
  pending: boolean;
  onConfirm: (reason: string) => void;
  onOpenChange: (open: boolean) => void;
}

export function ConfirmDialog(props: ConfirmDialogProps) {
  const [reason, setReason] = useState('');
  useEffect(() => { if (props.open) setReason(''); }, [props.open]);

  return (
    <Dialog
      open={props.open}
      title={props.title}
      tone={props.destructive === true ? 'danger' : undefined}
      onClose={() => props.onOpenChange(false)}
      footer={
        <>
          <Button variant="outline" disabled={props.pending} onClick={() => props.onOpenChange(false)}>
            {props.cancelLabel}
          </Button>
          <Button
            variant={props.destructive === true ? 'destructive' : 'default'}
            disabled={props.pending
              || (props.reasonLabel !== undefined && props.reasonRequired !== false && reason.trim().length === 0)}
            onClick={() => props.onConfirm(reason)}
          >
            {props.confirmLabel}
          </Button>
        </>
      }
    >
      {/* В теле окна, а не подзаголовком: подзаголовок режется в одну строку, а здесь последствия. */}
      {props.description !== undefined ? <p>{props.description}</p> : null}
      {props.reasonLabel !== undefined ? (
        <Field label={props.reasonLabel} htmlFor="confirm-reason">
          <Input id="confirm-reason" aria-label={props.reasonLabel} value={reason} onChange={event => setReason(event.target.value)} />
        </Field>
      ) : null}
    </Dialog>
  );
}
