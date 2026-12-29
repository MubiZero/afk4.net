import { formatMinorUnits } from '@afk4/i18n';
import { useState } from 'react';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Field, Switch, Alert, Dialog, useToast } from '@afk4/ui/react';
import { Select } from '@afk4/ui/react';
import { useLoadable } from '../useLoadable';
import { describeApiError } from '@/api/describeApiError';
import { PartialFailure } from '@/components/ui/states';
import { useI18n } from '@/i18n/I18nProvider';
import { formatMoneyInput, parseMoneyInput } from '@afk4/money';
import type { PlansApi } from '@/api/platformClients/plans';
import type { SubscriptionsApi } from '@/api/platformClients/subscriptions';
import type { OrganizationSubscription, SubscriptionPlan } from '@/api/types';
import { SUBSCRIPTION_STATUS_LABEL } from '@/platform/billing/billingModel';
import {
  BILLING_INTERVAL_OPTIONS,
  SUBSCRIPTION_STATUS_OPTIONS,
  subscriptionFormToRequest,
  subscriptionToForm,
  validateSubscriptionForm,
  type DiscountKind
} from './subscriptionForm';

type Client = Pick<SubscriptionsApi, 'updateSubscription'>;
type Plans = Pick<PlansApi, 'listPlans'>;

const DISCOUNT_KINDS: readonly DiscountKind[] = ['none', 'percent', 'amount'];

interface Props {
  client: Client;
  /// Каталог тарифов. Без него список планов пуст, и клуб остаётся на своём — именно так панель
  /// и работала: `planCode` всегда уходил пустым, и перевести клуб с «Старта» было негде.
  plansClient: Plans;
  organizationId: string;
  subscription: OrganizationSubscription;
  onClose: () => void;
  onUpdated: (next: OrganizationSubscription) => void;
}

const NO_PLANS: SubscriptionPlan[] = [];

export function SubscriptionDialog({ client, plansClient, organizationId, subscription, onClose, onUpdated }: Props) {
  const { t } = useI18n();
  const toast = useToast();
  const [form, setForm] = useState(() => subscriptionToForm(subscription));
  const [pending, setPending] = useState(false);

  // Каталог не доехал — остальные поля подписки правятся как прежде, а список планов
  // покажет только текущий: молча подставлять чужой план нельзя. Но и молчать нельзя:
  // диалог с одним пунктом в списке выглядит рабочим, и человек решает, что тариф сменить
  // не даёт правило платформы, а не потерянный запрос.
  const loadedPlans = useLoadable(() => plansClient.listPlans(true), [plansClient]);
  const plans = loadedPlans.status === 'ready' ? loadedPlans.data : NO_PLANS;
  const plansFailed = loadedPlans.status === 'error';

  const problem = validateSubscriptionForm(form);
  // У тарифа за ПК цены в каталоге нет: сумму считает сервер по числу ПК, и вписывать её нечего.
  const perDevice = (plans.find(plan => plan.planCode === form.planCode)?.pricePerDeviceMinorUnits ?? 0) > 0;

  function choosePlan(planCode: string) {
    const plan = plans.find(candidate => candidate.planCode === planCode);
    const fixedPrice = plan !== undefined && planCode !== subscription.planCode && !((plan.pricePerDeviceMinorUnits ?? 0) > 0);
    // Сумма едет за тарифом: оставшаяся от прежнего уходила бы на сервер вместе с новым.
    setForm(current => ({ ...current, planCode, amount: formatMoneyInput(fixedPrice ? plan.priceMinorUnits : subscription.amountMinorUnits) }));
  }
  // Скрытый тариф предлагается только тому клубу, что уже на нём: по имени и с пометкой.
  const offered = plans
    .filter(plan => plan.isActive || plan.planCode === subscription.planCode)
    .map(plan => ({ value: plan.planCode, label: plan.isActive ? plan.name : `${plan.name} (${t('platform.billing.plans.state.hidden').toLocaleLowerCase()})` }));
  const planOptions = offered.some(option => option.value === subscription.planCode)
    ? offered
    : [...offered, { value: subscription.planCode, label: subscription.planCode }];

  async function submit() {
    if (problem !== null) return;
    setPending(true);
    try {
      const request = subscriptionFormToRequest(form, subscription);
      const next = await client.updateSubscription(organizationId, perDevice ? { ...request, amountMinorUnits: null } : request);
      onUpdated(next);
      toast.success(t('platform.organization.subscriptionDialog.updated'));
    } catch (cause) {
      toast.error(describeApiError(cause, t));
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog
      open
      title={t('platform.organization.subscriptionDialog.title')}
      onClose={onClose}
      footer={
        <>
          <Button variant="outline" disabled={pending} onClick={onClose}>{t('common.cancel')}</Button>
          <Button disabled={pending || problem !== null} onClick={() => void submit()}>{t('common.save')}</Button>
        </>
      }
    >
      <div className="mgmt-form">
        <Field label={t('platform.organization.subscriptionForm.plan')} htmlFor="subscription-plan">
          <Select
            id="subscription-plan"
            value={form.planCode}
            onChange={choosePlan}
            options={planOptions}
          />
        </Field>
        {/* Полоса вне поля намеренно: внутри <label> её текст стал бы частью подписи «Тариф», а
            кнопка «Повторить» — кликом по самому полю. */}
        {plansFailed ? (
          <PartialFailure
            title={t('platform.organization.subscriptionDialog.plansError')}
            retryLabel={t('state.retry')}
            onRetry={loadedPlans.retry}
          />
        ) : null}

        <Field label={t('platform.organization.subscriptionForm.interval')} htmlFor="subscription-interval">
          <Select
            id="subscription-interval"
            value={form.billingInterval}
            onChange={billingInterval => setForm(current => ({ ...current, billingInterval }))}
            options={BILLING_INTERVAL_OPTIONS.map(option => ({
              value: option,
              label: t(option === 'monthly' ? 'platform.billing.interval.monthly' : 'platform.billing.interval.yearly')
            }))}
          />
        </Field>

        <Field label={t('common.status')} htmlFor="subscription-status">
          <Select
            id="subscription-status"
            value={form.status}
            onChange={status => setForm(current => ({ ...current, status }))}
            options={SUBSCRIPTION_STATUS_OPTIONS.map(option => ({ value: option, label: t(SUBSCRIPTION_STATUS_LABEL[option]) }))}
          />
        </Field>

        <label className="pc-check-row">
          <Switch
            checked={form.cancelAtPeriodEnd}
            onCheckedChange={value => setForm(current => ({ ...current, cancelAtPeriodEnd: value }))}
          />
          {t('platform.organization.subscriptionForm.cancelAtPeriodEnd')}
        </label>

        {perDevice ? (
          <p className="mgmt-drawer-hint">{t('platform.organization.subscriptionDialog.perPc')}</p>
        ) : (
          <Field
            label={t('platform.organization.subscriptionDialog.amount')}
            htmlFor="subscription-amount"
            hint={problem === null ? formatMinorUnits(parseMoneyInput(form.amount) ?? 0, subscription.currencyCode) : undefined}
          >
            <Input
              id="subscription-amount"
              inputMode="decimal"
              value={form.amount}
              onChange={event => setForm(current => ({ ...current, amount: event.target.value }))}
            />
          </Field>
        )}

        <Field label={t('platform.organization.subscriptionDialog.currentPeriodEnd')} htmlFor="subscription-period-end">
          <Input
            id="subscription-period-end"
            type="date"
            value={form.currentPeriodEnd}
            onChange={event => setForm(current => ({ ...current, currentPeriodEnd: event.target.value }))}
          />
        </Field>

        {/* Скидку сервер принимал всегда, а панель её не показывала и не давала задать: клуб с
            персональной ценой выглядел как клуб по прайсу. */}
        <Field label={t('platform.organization.subscriptionForm.discount')} htmlFor="subscription-discount-kind">
          <Select
            id="subscription-discount-kind"
            value={form.discountKind}
            onChange={discountKind => setForm(current => ({ ...current, discountKind: discountKind as DiscountKind }))}
            options={DISCOUNT_KINDS.map(kind => ({
              value: kind,
              label: t(kind === 'none'
                ? 'platform.organization.subscriptionForm.discount.none'
                : kind === 'percent'
                  ? 'platform.organization.subscriptionForm.discount.percent'
                  : 'platform.organization.subscriptionForm.discount.amount')
            }))}
          />
        </Field>

        {form.discountKind !== 'none' ? (
          <>
            <Field
              label={t(form.discountKind === 'percent'
                ? 'platform.organization.subscriptionForm.discountPercentValue'
                : 'platform.organization.subscriptionForm.discountAmountValue')}
              htmlFor="subscription-discount-value"
            >
              <Input
                id="subscription-discount-value"
                inputMode="decimal"
                value={form.discountValue}
                onChange={event => setForm(current => ({ ...current, discountValue: event.target.value }))}
              />
            </Field>

            <Field label={t('platform.organization.subscriptionForm.discountUntil')} htmlFor="subscription-discount-until">
              <Input
                id="subscription-discount-until"
                type="date"
                value={form.discountUntil}
                onChange={event => setForm(current => ({ ...current, discountUntil: event.target.value }))}
              />
            </Field>

            <Field label={t('platform.organization.subscriptionForm.discountReason')} htmlFor="subscription-discount-reason">
              <Input
                id="subscription-discount-reason"
                value={form.discountReason}
                onChange={event => setForm(current => ({ ...current, discountReason: event.target.value }))}
              />
            </Field>
          </>
        ) : null}

        {subscription.discountPercent !== null || subscription.discountAmountMinorUnits !== null ? (
          <p className="mgmt-drawer-hint">
            {t('platform.organization.subscriptionForm.discountCurrent', {
              value: subscription.discountPercent !== null
                ? `${subscription.discountPercent}%`
                : formatMinorUnits(subscription.discountAmountMinorUnits ?? 0, subscription.currencyCode)
            })}
          </p>
        ) : null}

        {problem !== null ? <Alert>{t(problem)}</Alert> : null}
      </div>
    </Dialog>
  );
}
