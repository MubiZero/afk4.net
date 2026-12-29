import { formatMoneyInput, parseMoneyInput } from '@afk4/money';
import { useCallback, useEffect, useState } from 'react';
import { useI18n } from '@afk4/i18n';
import { useLoadable } from '@afk4/ui/react';
import type { SaveState } from '../../ManagementScreen';
import { projectOperatorError, type OperatorErrorProjection } from '../../../apiErrors';
import {
  createAuthenticatedOperatorClients,
  emptyFeedback,
} from '../../../operatorHelpers';
import { useFeedbackToasts } from '../../../useFeedbackToasts';
import type { Feedback, OperatorBackendContext } from '../../../operatorTypes';
import type { ReferralSettingsDto } from '../../../api/clients/referralSettings';

// Целое неотрицательное число из поля; null — введено не то, сохранять нельзя. Пустое поле — тоже
// null: Number('') — это 0, а 0 здесь значит «без ограничения», и стёртое поле тихо снимало предел.
function toWholeCount(value: string): number | null {
  if (value.trim() === '') return null;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0 || !Number.isInteger(parsed)) return null;
  return parsed;
}

export interface ReferralSettingsController {
  enabled: boolean; setEnabled: (value: boolean) => void;
  referrerBonus: string; setReferrerBonus: (value: string) => void;
  inviteeBonus: string; setInviteeBonus: (value: string) => void;
  minimumTopUp: string; setMinimumTopUp: (value: string) => void;
  claimWindowDays: string; setClaimWindowDays: (value: string) => void;
  maxRewardedPerReferrer: string; setMaxRewardedPerReferrer: (value: string) => void;
  saveState: SaveState;
  dirty: boolean;
  ready: boolean;
  loadError: OperatorErrorProjection | null;
  disabled: boolean;
  save: () => Promise<void>;
  retry: () => void;
}

// Настройки «приведи друга». Живут рядом с кэшбэком и по тем же правилам: платит клуб, суммы
// назначает он же; сохраняет общая плашка экрана.
export function useReferralSettings(
  backend: OperatorBackendContext | null,
  enabled = true
): ReferralSettingsController {
  const { t } = useI18n();
  const [on, setOn] = useState(false);
  const [referrerBonus, setReferrerBonus] = useState('0');
  const [inviteeBonus, setInviteeBonus] = useState('0');
  const [minimumTopUp, setMinimumTopUp] = useState('0');
  const [claimWindowDays, setClaimWindowDays] = useState('30');
  const [maxRewardedPerReferrer, setMaxRewardedPerReferrer] = useState('0');
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>(emptyFeedback);
  useFeedbackToasts(feedback);

  const applySettings = useCallback((settings: ReferralSettingsDto) => {
    setOn(settings.enabled);
    setReferrerBonus(formatMoneyInput(settings.referrerBonusMinorUnits));
    setInviteeBonus(formatMoneyInput(settings.inviteeBonusMinorUnits));
    setMinimumTopUp(formatMoneyInput(settings.minimumTopUpMinorUnits));
    setClaimWindowDays(String(settings.claimWindowDays));
    setMaxRewardedPerReferrer(String(settings.maxRewardedPerReferrer));
  }, []);

  const loaded = useLoadable(
    (signal) => createAuthenticatedOperatorClients(backend!.config, backend!.session, signal).referralSettings.get(),
    [backend?.config, backend?.session],
    { enabled: backend !== null && enabled, projectError: (error) => projectOperatorError(error, t) }
  );
  const loadedSettings = loaded.status === 'ready' ? loaded.data : null;
  useEffect(() => {
    if (loadedSettings === null) return;
    applySettings(loadedSettings);
    setDirty(false);
  }, [loadedSettings, applySettings]);

  const markDirty = () => { setDirty(true); setSaved(false); };
  const withDirty = <T,>(setter: (value: T) => void) => (value: T) => { setter(value); markDirty(); };

  const save = async () => {
    if (backend === null) return;
    const referrerMinor = parseMoneyInput(referrerBonus);
    const inviteeMinor = parseMoneyInput(inviteeBonus);
    const minimumMinor = parseMoneyInput(minimumTopUp);
    if (referrerMinor === null || inviteeMinor === null || minimumMinor === null) {
      setFeedback({ label: t('op.referral.feedbackLabel'), state: 'failed', detail: t('op.referral.amountError') });
      return;
    }

    const windowDays = toWholeCount(claimWindowDays);
    const cap = toWholeCount(maxRewardedPerReferrer);
    if (windowDays === null || cap === null) {
      setFeedback({ label: t('op.referral.feedbackLabel'), state: 'failed', detail: t('op.referral.countError') });
      return;
    }

    // Включённая программа, которая никому не платит, — кнопка, которая ничего не делает:
    // игрок увидит экран приглашения и не получит ни дирама. Сервер это тоже отклонит, но
    // сказать об этом до отправки честнее.
    if (on && referrerMinor === 0 && inviteeMinor === 0) {
      setFeedback({ label: t('op.referral.feedbackLabel'), state: 'failed', detail: t('op.referral.nothingPaidError') });
      return;
    }

    setSaving(true);
    setFeedback({ label: t('op.referral.feedbackLabel'), state: 'pending' });
    try {
      const clients = createAuthenticatedOperatorClients(backend.config, backend.session);
      const settings = await clients.referralSettings.update({
        enabled: on,
        referrerBonusMinorUnits: referrerMinor,
        inviteeBonusMinorUnits: inviteeMinor,
        minimumTopUpMinorUnits: minimumMinor,
        claimWindowDays: windowDays,
        maxRewardedPerReferrer: cap
      });
      applySettings(settings);
      setDirty(false);
      setSaved(true);
      setFeedback({ label: t('op.referral.feedbackLabel'), state: 'confirmed', result: t('op.result.saved') });
    } catch (error) {
      setFeedback({ label: t('op.referral.feedbackLabel'), state: 'failed', detail: projectOperatorError(error, t).detail });
    } finally {
      setSaving(false);
    }
  };

  const saveState: SaveState = saving ? 'saving' : dirty ? 'dirty' : saved ? 'saved' : 'clean';

  return {
    enabled: on, setEnabled: withDirty(setOn),
    referrerBonus, setReferrerBonus: withDirty(setReferrerBonus),
    inviteeBonus, setInviteeBonus: withDirty(setInviteeBonus),
    minimumTopUp, setMinimumTopUp: withDirty(setMinimumTopUp),
    claimWindowDays, setClaimWindowDays: withDirty(setClaimWindowDays),
    maxRewardedPerReferrer, setMaxRewardedPerReferrer: withDirty(setMaxRewardedPerReferrer),
    saveState,
    dirty,
    ready: loaded.status === 'ready',
    loadError: loaded.status === 'error' ? loaded.error : null,
    disabled: backend === null || saving,
    save,
    retry: loaded.retry
  };
}
