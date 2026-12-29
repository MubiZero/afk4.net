import { formatMinorUnits } from '@afk4/i18n';
import { formatDateParts } from '@afk4/formatting';
import { useState } from 'react';
import { Card, CardContent, CardToolbar } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { RowActions, useToast } from '@afk4/ui/react';
import { Badge } from '@/components/ui/badge';
import { ErrorState, EmptyState } from '@/components/ui/states';
import { DeferredSkeleton, SkeletonRows } from '@/components/ui/skeletons';
import { describeApiError } from '@/api/describeApiError';
import { useAttemptKey } from '@afk4/http';
import { useI18n } from '@/i18n/I18nProvider';
import type { InvoicesApi } from '@/api/platformClients/invoices';
import type { Invoice } from '@/api/types';
import { INVOICE_STATUS_VARIANT, INVOICE_STATUS_LABEL } from '@/platform/billing/billingModel';
import { ConfirmDialog } from '@/components/shared/ConfirmDialog';
import { useLoadable } from '../useLoadable';
import { ManualInvoiceDialog } from './ManualInvoiceDialog';

type Client = Pick<
  InvoicesApi,
  'listOrganizationInvoices' | 'previewInvoice' | 'generateInvoice' | 'createInvoice' | 'markInvoicePaid' | 'voidInvoice'
>;

/// Что делают со счётом прямо здесь. Раньше карточка клиента показывала список без единой
/// кнопки: отметить оплаченным или аннулировать просроченный счёт можно было только уйдя в
/// «Деньги» и найдя там этот же клуб заново.
type InvoiceAction = { kind: 'markPaid' | 'void'; invoice: Invoice };

export function OrganizationInvoicesSection({ client, organizationId, canManage = true, canManageInvoices = false }: {
  client: Client;
  organizationId: string;
  canManage?: boolean;
  /// Отметить оплаченным и аннулировать сервер спрашивает по отдельному праву на счета, а не по
  /// общему «управлению деньгами».
  canManageInvoices?: boolean;
}) {
  const { t, formatDate, locale } = useI18n();
  const toast = useToast();
  const state = useLoadable(() => client.listOrganizationInvoices(organizationId), [organizationId]);
  const [pending, setPending] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);
  const [action, setAction] = useState<InvoiceAction | null>(null);
  const attempt = useAttemptKey();
  // Счёт по подписке уходит клубу письмом, поэтому сумму и период сначала показывают.
  const [preview, setPreview] = useState<Invoice | null>(null);

  async function askGenerate() {
    setPending(true);
    try {
      setPreview(await client.previewInvoice(organizationId));
    } catch (cause) {
      toast.error(describeApiError(cause, t));
    } finally {
      setPending(false);
    }
  }

  async function generate() {
    setPending(true);
    try {
      await client.generateInvoice(organizationId, attempt.forSubject({ action: 'generate', organizationId }));
      attempt.settle();
      toast.success(t('platform.billing.generate.done'));
      setPreview(null);
      state.retry();
    } catch (cause) {
      // Исход неизвестен (обрыв, 5xx): ключ остаётся, повтор не задвоит. Отказ сервера: ключ новый.
      attempt.settle(cause);
      toast.error(describeApiError(cause, t));
    } finally {
      setPending(false);
    }
  }

  async function confirm(reason: string) {
    if (action === null) return;
    setPending(true);
    try {
      const key = attempt.forSubject({ action: action.kind, invoiceId: action.invoice.invoiceId, reason });
      if (action.kind === 'markPaid') {
        await client.markInvoicePaid(action.invoice.invoiceId, reason.length > 0 ? reason : null, key);
        toast.success(t('platform.billing.markPaid.done'));
      } else {
        await client.voidInvoice(action.invoice.invoiceId, reason, key);
        toast.success(t('platform.billing.void.done'));
      }
      attempt.settle();
      setAction(null);
      state.retry();
    } catch (cause) {
      // Исход неизвестен (обрыв, 5xx): ключ остаётся, повтор не задвоит. Отказ сервера: ключ новый.
      attempt.settle(cause);
      toast.error(describeApiError(cause, t));
    } finally {
      setPending(false);
    }
  }

  // Оплатить или аннулировать можно то, что ещё живо: у оплаченного и аннулированного счёта эти
  // кнопки только собирали бы отказ сервера.
  const actionable = (status: string) => status === 'issued' || status === 'overdue';

  return (
    <Card>
      {canManage ? (
        <CardToolbar>
          <span className="pc-cell-actions">
            <Button variant="outline" disabled={pending} onClick={() => void askGenerate()}>{t('platform.organization.invoices.generate')}</Button>
            <Button variant="outline" onClick={() => setManualOpen(true)}>{t('platform.organization.invoices.manual')}</Button>
          </span>
        </CardToolbar>
      ) : null}
      <CardContent>
        {state.status === 'error' ? (
          <ErrorState message={state.message} retryLabel={state.canRetry ? t('state.retry') : undefined} onRetry={state.canRetry ? state.retry : undefined} />
        ) : state.status === 'loading' ? (
          <DeferredSkeleton><SkeletonRows rows={2} rowClassName="pc-list-row" trailing={canManageInvoices} /></DeferredSkeleton>
        ) : state.data.length === 0 ? (
          <EmptyState message={t('platform.organization.invoices.empty')} next="calm" />
        ) : (
          state.data.map(inv => (
            <div key={inv.invoiceId} className="pc-list-row">
              <span className="ui-num">#{inv.number} · {formatDate(inv.issuedAtUtc)}</span>
              <span className="pc-cell-actions">
                <span className="ui-num">{formatMinorUnits(inv.amountMinorUnits, inv.currencyCode)}</span>
                <Badge variant={INVOICE_STATUS_VARIANT[inv.status] ?? 'outline'}>{INVOICE_STATUS_LABEL[inv.status] ? t(INVOICE_STATUS_LABEL[inv.status]) : inv.status}</Badge>
                {canManageInvoices && actionable(inv.status) ? (
                  <>
                    <Button variant="outline" size="sm" disabled={pending} onClick={() => setAction({ kind: 'markPaid', invoice: inv })}>
                      {t('platform.billing.action.markPaid')}
                    </Button>
                    <RowActions
                      label={t('platform.row.more', { name: `№${inv.number}` })}
                      actions={[{ id: 'void', label: t('platform.billing.action.void'), danger: true, disabled: pending, onSelect: () => setAction({ kind: 'void', invoice: inv }) }]}
                    />
                  </>
                ) : null}
              </span>
            </div>
          ))
        )}
      </CardContent>
      <ConfirmDialog
        open={preview !== null}
        title={t('platform.billing.generate.title')}
        description={preview === null ? undefined : t('platform.billing.generate.body', {
          amount: formatMinorUnits(preview.amountMinorUnits, preview.currencyCode),
          // Период считается днями: минуты в нём читались бы как обещание точного времени.
          from: formatDateParts(preview.periodStartUtc, locale, { dateStyle: 'medium' }),
          to: formatDateParts(preview.periodEndUtc, locale, { dateStyle: 'medium' })
        })}
        confirmLabel={t('platform.billing.generate.confirm')}
        cancelLabel={t('common.cancel')}
        pending={pending}
        onConfirm={() => void generate()}
        onOpenChange={open => { if (!open) setPreview(null); }}
      />
      <ConfirmDialog
        open={action !== null}
        title={action?.kind === 'void' ? t('platform.billing.void.title') : t('platform.billing.markPaid.title')}
        confirmLabel={action?.kind === 'void' ? t('platform.billing.void.confirm') : t('platform.billing.markPaid.confirm')}
        cancelLabel={t('common.cancel')}
        reasonLabel={action?.kind === 'void' ? t('common.reason') : t('platform.billing.markPaid.reference')}
        // Причина аннулирования уходит в журнал и потому обязательна; референс платежа подписан
        // «необязательно» и требовать его нельзя.
        reasonRequired={action?.kind === 'void'}
        destructive={action?.kind === 'void'}
        pending={pending}
        onConfirm={reason => void confirm(reason)}
        onOpenChange={open => { if (!open) setAction(null); }}
      />
      {manualOpen ? (
        <ManualInvoiceDialog
          client={client}
          organizationId={organizationId}
          currencyCode={state.status === 'ready' ? state.data[0]?.currencyCode ?? null : null}
          onClose={() => setManualOpen(false)}
          onCreated={() => { setManualOpen(false); state.retry(); }}
        />
      ) : null}
    </Card>
  );
}
