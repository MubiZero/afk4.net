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

// Проценты кэшбэка хранятся на сервере в basis points (1% = 100 bp), в UI — целые проценты.
// null = поле вне диапазона 0..100 → не сохраняем.
function toBasisPoints(percent: string): number | null {
  const value = Number(percent);
  if (!Number.isFinite(value) || value < 0 || value > 100) return null;
  return Math.round(value * 100);
}

export interface LoyaltySettingsController {
  topUpEnabled: boolean; setTopUpEnabled: (value: boolean) => void;
  topUpPercent: string; setTopUpPercent: (value: string) => void;
  shopEnabled: boolean; setShopEnabled: (value: boolean) => void;
  shopPercent: string; setShopPercent: (value: string) => void;
  sessionEnabled: boolean; setSessionEnabled: (value: boolean) => void;
  sessionPercent: string; setSessionPercent: (value: string) => void;
  cashbackCap: string; setCashbackCap: (value: string) => void;
  minimumSource: string; setMinimumSource: (value: string) => void;
  saveState: SaveState;
  dirty: boolean;
  ready: boolean;
  loadError: OperatorErrorProjection | null;
  disabled: boolean;
  save: () => Promise<void>;
  retry: () => void;
}

// Загрузка/сохранение настроек лояльности для зоны «Как вы возвращаете». Контроллер отдаёт
// save/state/dirty общей плашке сохранения экрана (PaymentsLoyaltyDestination).
// Money-контракт loyaltySettings не трогаем.
export function useLoyaltySettings(backend: OperatorBackendContext | null, enabled = true): LoyaltySettingsController {
  const { t } = useI18n();
  const [topUpEnabled, setTopUpEnabled] = useState(false);
  const [topUpPercent, setTopUpPercent] = useState('0');
  const [shopEnabled, setShopEnabled] = useState(false);
  const [shopPercent, setShopPercent] = useState('0');
  const [sessionEnabled, setSessionEnabled] = useState(false);
  const [sessionPercent, setSessionPercent] = useState('0');
  const [cashbackCap, setCashbackCap] = useState('0');
  const [minimumSource, setMinimumSource] = useState('0');
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>(emptyFeedback);
  useFeedbackToasts(feedback);

  const applySettings = useCallback((settings: {
    topUpEnabled: boolean; topUpPercentBasisPoints: number;
    shopEnabled: boolean; shopPercentBasisPoints: number;
    sessionEnabled: boolean; sessionPercentBasisPoints: number;
    cashbackCapMinorUnits: number; minimumSourceMinorUnits: number;
  }) => {
    setTopUpEnabled(settings.topUpEnabled);
    setTopUpPercent(String(settings.topUpPercentBasisPoints / 100));
    setShopEnabled(settings.shopEnabled);
    setShopPercent(String(settings.shopPercentBasisPoints / 100));
    setSessionEnabled(settings.sessionEnabled);
    setSessionPercent(String(settings.sessionPercentBasisPoints / 100));
    setCashbackCap(formatMoneyInput(settings.cashbackCapMinorUnits));
    setMinimumSource(formatMoneyInput(settings.minimumSourceMinorUnits));
  }, []);

  const loaded = useLoadable(
    (signal) => createAuthenticatedOperatorClients(backend!.config, backend!.session, signal).loyaltySettings.get(),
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
    const topUpBps = toBasisPoints(topUpPercent);
    const shopBps = toBasisPoints(shopPercent);
    const sessionBps = toBasisPoints(sessionPercent);
    if (topUpBps === null || shopBps === null || sessionBps === null) {
      setFeedback({ label: t('op.loyalty.feedbackLabel'), state: 'failed', detail: t('op.loyalty.percentError') });
      return;
    }
    const capMinor = parseMoneyInput(cashbackCap);
    const minimumMinor = parseMoneyInput(minimumSource);
    if (capMinor === null || minimumMinor === null) {
      setFeedback({ label: t('op.loyalty.feedbackLabel'), state: 'failed', detail: t('op.loyalty.limitError') });
      return;
    }

    setSaving(true);
    setFeedback({ label: t('op.loyalty.feedbackLabel'), state: 'pending' });
    try {
      const clients = createAuthenticatedOperatorClients(backend.config, backend.session);
      const settings = await clients.loyaltySettings.update({
        topUpEnabled,
        topUpPercentBasisPoints: topUpBps,
        shopEnabled,
        shopPercentBasisPoints: shopBps,
        sessionEnabled,
        sessionPercentBasisPoints: sessionBps,
        cashbackCapMinorUnits: capMinor,
        minimumSourceMinorUnits: minimumMinor
      });
      applySettings(settings);
      setDirty(false);
      setSaved(true);
      setFeedback({ label: t('op.loyalty.feedbackLabel'), state: 'confirmed', result: t('op.result.saved') });
    } catch (error) {
      setFeedback({ label: t('op.loyalty.feedbackLabel'), state: 'failed', detail: projectOperatorError(error, t).detail });
    } finally {
      setSaving(false);
    }
  };

  const saveState: SaveState = saving ? 'saving' : dirty ? 'dirty' : saved ? 'saved' : 'clean';

  return {
    topUpEnabled, setTopUpEnabled: withDirty(setTopUpEnabled),
    topUpPercent, setTopUpPercent: withDirty(setTopUpPercent),
    shopEnabled, setShopEnabled: withDirty(setShopEnabled),
    shopPercent, setShopPercent: withDirty(setShopPercent),
    sessionEnabled, setSessionEnabled: withDirty(setSessionEnabled),
    sessionPercent, setSessionPercent: withDirty(setSessionPercent),
    cashbackCap, setCashbackCap: withDirty(setCashbackCap),
    minimumSource, setMinimumSource: withDirty(setMinimumSource),
    saveState,
    dirty,
    ready: loaded.status === 'ready',
    loadError: loaded.status === 'error' ? loaded.error : null,
    disabled: backend === null || saving,
    save,
    retry: loaded.retry
  };
}
