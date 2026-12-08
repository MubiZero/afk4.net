import { useState, type FormEvent } from 'react';
import { slugify } from '@/lib/slugify';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Page } from '@/components/layout/Page';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useToast } from '@/components/ui/toast';
import { Select, useBlockedReason } from '@afk4/ui/react';
import { describeApiError } from '@/api/describeApiError';
import { useAttemptKey } from '@afk4/http';
import { useI18n } from '@/i18n/I18nProvider';
import type { OrganizationsApi } from '@/api/platformClients/organizations';
import { OrganizationPlanCodeNames, SubscriptionStatusNames } from '@afk4/contracts';
import type { CreateOrganizationResponse, OrganizationLimits } from '@/api/types';

type Client = Pick<OrganizationsApi, 'createOrganization'>;

export interface NewOrganizationScreenProps {
  client: Client;
  onCreated: (response: CreateOrganizationResponse) => void;
  onCancel: () => void;
}

interface FormState {
  organizationSlug: string;
  organizationName: string;
  branchSlug: string;
  branchName: string;
  branchCity: string;
  planCode: string;
  subscriptionStatus: string;
  ownerUserName: string;
  ownerDisplayName: string;
  referralCode: string;
  maxBranches: string;
  maxDevicesPerBranch: string;
  maxConcurrentSessions: string;
  maxStaffUsersPerBranch: string;
  maxDevices: string;
}

const defaultState: FormState = {
  organizationSlug: '',
  organizationName: '',
  branchSlug: 'main',
  branchName: '',
  branchCity: '',
  // Новый клуб — на бесплатном тарифе; пробный период тарифа за ПК клуб начинает сам из Панели.
  planCode: OrganizationPlanCodeNames.Free,
  subscriptionStatus: SubscriptionStatusNames.Active,
  ownerUserName: '',
  ownerDisplayName: '',
  referralCode: '',
  maxBranches: '',
  maxDevicesPerBranch: '',
  maxConcurrentSessions: '',
  maxStaffUsersPerBranch: '',
  maxDevices: ''
};

const REQUIRED_FIELDS: readonly (keyof FormState)[] = [
  'organizationSlug', 'organizationName', 'branchSlug', 'branchName', 'branchCity'
];

export function NewOrganizationScreen({ client, onCreated, onCancel }: NewOrganizationScreenProps) {
  const { t } = useI18n();
  const toast = useToast();
  const [form, setForm] = useState<FormState>(defaultState);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [slugTouched, setSlugTouched] = useState(false);
  const attempt = useAttemptKey();

  // Атрибут required ловит пустое поле только при нативной отправке формы, а сервер на пустое
  // имя филиала отвечает ошибкой уже после запроса. Кнопка, погашенная заранее, честнее:
  // видно, что заполнено не всё, до того как что-то произошло.
  const canSubmit = REQUIRED_FIELDS.every(field => form[field].trim() !== '');
  // Обязательные поля — в двух верхних карточках, а кнопка — под лимитами и владельцем: пустое
  // поле от неё не видно, поэтому у кнопки сказано, что заполнить.
  const requiredBlocked = useBlockedReason(canSubmit ? null : t('platform.newOrganization.blocked.required'));

  function update(field: keyof FormState, value: string) {
    setForm(current => ({ ...current, [field]: value }));
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const request = {
        organizationSlug: form.organizationSlug.trim(),
        organizationName: form.organizationName.trim(),
        branchSlug: form.branchSlug.trim(),
        branchName: form.branchName.trim(),
        branchCity: form.branchCity.trim(),
        planCode: form.planCode,
        subscriptionStatus: form.subscriptionStatus,
        limits: buildLimits(form),
        ownerUserName: form.ownerUserName.trim() === '' ? null : form.ownerUserName.trim(),
        ownerDisplayName: form.ownerDisplayName.trim() === '' ? null : form.ownerDisplayName.trim(),
        organizationOwnerInviteLifetime: null,
        // «Приведи клуб»: пусто — клуб пришёл сам.
        referralCode: form.referralCode.trim() === '' ? null : form.referralCode.trim()
      };
      const response = await client.createOrganization(request, attempt.forSubject(request));
      attempt.settle();
      toast.success(t('platform.newOrganization.created'));
      onCreated(response);
    } catch (cause) {
      // Исход неизвестен (обрыв, 5xx): ключ остаётся, повтор не задвоит. Отказ сервера: ключ новый.
      attempt.settle(cause);
      // 409 здесь — это всегда занятый ключ, и это ровно та конкретика, которая помогает
      // исправить форму. Остальные коды не несут для пользователя ничего сверх «не вышло».
      const message = describeApiError(cause, t, { 409: 'platform.newOrganization.error.slugTaken' });
      setError(message);
      toast.error(t('platform.newOrganization.error'));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Page width="form" back={{ label: t('platform.organization.backToClubs'), onBack: onCancel }} title={t('platform.clubs.create')}>
    <form className="mgmt-form" onSubmit={handleSubmit}>
      {error !== null && (
        <Card><CardContent className="ui-field-error">{error}</CardContent></Card>
      )}

      <Card>
        <CardHeader><CardTitle>{t('platform.newOrganization.section.organization')}</CardTitle></CardHeader>
        <CardContent>
          <LabeledInput label={t('platform.newOrganization.field.orgSlug')} hint={t('platform.newOrganization.field.orgSlugHint')}
            value={form.organizationSlug} onChange={v => { setSlugTouched(true); update('organizationSlug', v); }} required />
          <LabeledInput label={t('platform.newOrganization.field.orgName')}
            value={form.organizationName} onChange={v => setForm(current => ({
              ...current,
              organizationName: v,
              organizationSlug: slugTouched ? current.organizationSlug : slugify(v)
            }))} required />
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>{t('platform.newOrganization.section.branch')}</CardTitle></CardHeader>
        <CardContent>
          <LabeledInput label={t('platform.newOrganization.field.branchSlug')} value={form.branchSlug} onChange={v => update('branchSlug', v)} required />
          <LabeledInput label={t('platform.newOrganization.field.branchName')} placeholder={t('platform.newOrganization.field.branchNamePlaceholder')}
            value={form.branchName} onChange={v => update('branchName', v)} required />
          <LabeledInput label={t('platform.newOrganization.field.branchCity')} value={form.branchCity} onChange={v => update('branchCity', v)} required />
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>{t('platform.newOrganization.section.plan')}</CardTitle></CardHeader>
        <CardContent>
          <label className="ui-field">
            <span>{t('platform.newOrganization.field.planCode')}</span>
            <Select
              value={form.planCode}
              onChange={value => update('planCode', value)}
              options={[
                { value: OrganizationPlanCodeNames.Free, label: t('platform.plan.free') },
                { value: OrganizationPlanCodeNames.PerPc, label: t('platform.plan.perPc') }
              ]}
            />
          </label>
          <label className="ui-field">
            <span>{t('platform.newOrganization.field.subscriptionStatus')}</span>
            <Select
              value={form.subscriptionStatus}
              onChange={value => update('subscriptionStatus', value)}
              options={[
                { value: SubscriptionStatusNames.Trial, label: t('platform.newOrganization.sub.trial') },
                { value: SubscriptionStatusNames.Active, label: t('platform.newOrganization.sub.active') },
                { value: SubscriptionStatusNames.PastDue, label: t('platform.newOrganization.sub.pastDue') },
                { value: SubscriptionStatusNames.Cancelled, label: t('platform.newOrganization.sub.cancelled') }
              ]}
            />
          </label>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>{t('platform.newOrganization.section.limits')}</CardTitle></CardHeader>
        <CardContent>
          <LabeledInput label={t('platform.newOrganization.field.maxDevicesTotal')} type="number" value={form.maxDevices} onChange={v => update('maxDevices', v)} />
          <LabeledInput label={t('platform.newOrganization.field.maxBranches')} type="number" value={form.maxBranches} onChange={v => update('maxBranches', v)} />
          <LabeledInput label={t('platform.newOrganization.field.maxDevices')} type="number" value={form.maxDevicesPerBranch} onChange={v => update('maxDevicesPerBranch', v)} />
          <LabeledInput label={t('platform.newOrganization.field.maxSessions')} type="number" value={form.maxConcurrentSessions} onChange={v => update('maxConcurrentSessions', v)} />
          <LabeledInput label={t('platform.newOrganization.field.maxStaff')} type="number" value={form.maxStaffUsersPerBranch} onChange={v => update('maxStaffUsersPerBranch', v)} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>{t('platform.newOrganization.section.owner')}</CardTitle></CardHeader>
        <CardContent>
          <LabeledInput label={t('platform.newOrganization.field.ownerUserName')} value={form.ownerUserName} onChange={v => update('ownerUserName', v)} />
          <LabeledInput label={t('platform.newOrganization.field.ownerDisplayName')} value={form.ownerDisplayName} onChange={v => update('ownerDisplayName', v)} />
          <LabeledInput label={t('platform.newOrganization.field.referralCode')} value={form.referralCode} onChange={v => update('referralCode', v)} />
          <p className="ui-field-hint">{t('platform.newOrganization.field.referralCodeHint')}</p>
        </CardContent>
      </Card>

      {requiredBlocked.hint}
      <div className="pc-cell-actions">
        <Button type="submit" disabled={submitting || !canSubmit} aria-describedby={requiredBlocked.describedBy}>
          {submitting ? t('platform.newOrganization.submitting') : t('platform.newOrganization.submit')}
        </Button>
        <Button type="button" variant="outline" onClick={onCancel} disabled={submitting}>
          {t('platform.newOrganization.cancel')}
        </Button>
      </div>
    </form>
    </Page>
  );
}

function LabeledInput({ label, hint, placeholder, value, onChange, type, required }: {
  label: string;
  hint?: string;
  placeholder?: string;
  value: string;
  onChange: (value: string) => void;
  type?: string;
  required?: boolean;
}) {
  return (
    <label className="ui-field">
      <span>{label}</span>
      <Input aria-label={label} type={type} placeholder={placeholder} value={value} required={required} onChange={e => onChange(e.target.value)} />
      {hint !== undefined && <span className="mgmt-drawer-hint">{hint}</span>}
    </label>
  );
}

function buildLimits(form: FormState): OrganizationLimits | null {
  const parsed: OrganizationLimits = {
    maxBranches: parseOptional(form.maxBranches),
    maxDevicesPerBranch: parseOptional(form.maxDevicesPerBranch),
    maxConcurrentSessions: parseOptional(form.maxConcurrentSessions),
    maxStaffUsersPerBranch: parseOptional(form.maxStaffUsersPerBranch),
    maxDevices: parseOptional(form.maxDevices)
  };
  if (Object.values(parsed).every(value => value === null)) {
    return null;
  }
  return parsed;
}

function parseOptional(value: string): number | null {
  if (value.trim() === '') {
    return null;
  }
  const parsed = Number.parseInt(value, 10);
  return Number.isNaN(parsed) ? null : parsed;
}
