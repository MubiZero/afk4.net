import { formatMinorUnits } from '@afk4/i18n';
import { useState } from 'react';
import { Dialog } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { useToast } from '@/components/ui/toast';
import { Field, Select, useBlockedReason } from '@afk4/ui/react';
import { describeApiError } from '@/api/describeApiError';
import { useAttemptKey } from '@afk4/http';
import { useI18n } from '@/i18n/I18nProvider';
import { parseMoneyInput } from '@afk4/money';
import type { InvoicesApi } from '@/api/platformClients/invoices';
import type { Invoice } from '@/api/types';
import { INVOICE_KIND_LABEL } from '@/platform/billing/billingModel';

type Client = Pick<InvoicesApi, 'createInvoice'>;

// Автоматика выставляет только счета подписки. Руками заводят то, чего в подписке нет: разовую
// работу — счётом, уступку клубу — кредит-нотой.
const KIND_OPTIONS = ['one_off', 'credit'] as const;

export function ManualInvoiceDialog({ client, organizationId, currencyCode, onClose, onCreated }: {
  client: Client;
  organizationId: string;
  /** Валюта берётся из уже выставленных счетов клуба; у клуба без счетов её ещё нет — тогда
   *  подсказку с суммой не показываем вовсе, вместо того чтобы назвать валюту наугад. */
  currencyCode: string | null;
  onClose: () => void;
  onCreated: (invoice: Invoice) => void;
}) {
  const { t } = useI18n();
  const toast = useToast();
  const [kind, setKind] = useState<string>('one_off');
  const [amount, setAmount] = useState('');
  const [description, setDescription] = useState('');
  const [dueAt, setDueAt] = useState('');
  const [pending, setPending] = useState(false);
  const attempt = useAttemptKey();

  const amountMinor = parseMoneyInput(amount);
  const amountValid = amountMinor !== null && amountMinor > 0;
  const descriptionValid = description.trim().length > 0;
  // Пустое поле видно и так, а «0» или «сто» выглядят заполненными — их и называем.
  const amountBlocked = useBlockedReason(amount.trim() !== '' && !amountValid ? t('platform.organization.invoiceDialog.blocked.amount') : null);
  const isCredit = kind === 'credit';
  const formattedAmount = amountValid && currencyCode !== null ? formatMinorUnits(amountMinor, currencyCode) : null;
  const amountHint = isCredit
    ? [formattedAmount, t('platform.organization.invoiceDialog.amountCreditHint')].filter(part => part !== null).join(' · ')
    : formattedAmount ?? undefined;

  async function submit() {
    if (!amountValid || !descriptionValid) return;
    setPending(true);
    try {
      // Сумму всегда вводят положительной, а знак ставит вид счёта: минус в поле — верный способ
      // однажды стереть настоящий долг опечаткой.
      const minorUnits = amountMinor * (isCredit ? -1 : 1);
      const request = {
        kind,
        amountMinorUnits: minorUnits,
        description: description.trim(),
        dueAtUtc: dueAt.length > 0 ? new Date(`${dueAt}T00:00:00Z`).toISOString() : null
      };
      const invoice = await client.createInvoice(organizationId, request, attempt.forSubject({ organizationId, ...request }));
      attempt.settle();
      onCreated(invoice);
      toast.success(t('platform.organization.invoiceDialog.created'));
    } catch (cause) {
      // Исход неизвестен (обрыв, 5xx): ключ остаётся, повтор не задвоит. Отказ сервера: ключ новый.
      attempt.settle(cause);
      toast.error(describeApiError(cause, t));
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog
      open
      title={t('platform.organization.invoiceDialog.title')}
      onClose={onClose}
      footer={
        <>
          <Button variant="outline" disabled={pending} onClick={onClose}>{t('platform.billing.action.cancel')}</Button>
          <Button disabled={pending || !amountValid || !descriptionValid} aria-describedby={amountBlocked.describedBy} onClick={() => void submit()}>
            {t('platform.organization.invoiceDialog.submit')}
          </Button>
        </>
      }
    >
      <div className="mgmt-form">
        <Field label={t('platform.organization.invoiceDialog.kind')} htmlFor="invoice-kind">
          <Select
            id="invoice-kind"
            value={kind}
            onChange={setKind}
            options={KIND_OPTIONS.map(option => ({ value: option, label: t(INVOICE_KIND_LABEL[option]) }))}
          />
        </Field>

        <Field
          label={t('platform.organization.invoiceDialog.amount')}
          htmlFor="invoice-amount"
          hint={amountHint}
        >
          <Input id="invoice-amount" inputMode="decimal" value={amount} onChange={event => setAmount(event.target.value)} />
        </Field>
        {amountBlocked.hint}

        <Field label={t('platform.organization.invoiceDialog.description')} htmlFor="invoice-description">
          <Input
            id="invoice-description"
            value={description}
            placeholder={t('platform.organization.invoiceDialog.descriptionPlaceholder')}
            onChange={event => setDescription(event.target.value)}
          />
        </Field>

        {isCredit ? null : (
          <Field
            label={t('platform.organization.invoiceDialog.dueAt')}
            htmlFor="invoice-due"
            hint={t('platform.organization.invoiceDialog.dueAtHint')}
          >
            <Input id="invoice-due" type="date" value={dueAt} onChange={event => setDueAt(event.target.value)} />
          </Field>
        )}
      </div>
    </Dialog>
  );
}
