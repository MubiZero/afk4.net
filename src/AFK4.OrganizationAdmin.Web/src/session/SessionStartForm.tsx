import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Button, Select, useBlockedReason } from '@afk4/ui/react';
import { canNavigate, requestNavigation, type NavigationIntent } from '../navigationIntent';

const TARIFFS: NavigationIntent = { workspace: 'management', destination: 'tariffs' };
import { formatDuration } from '@afk4/formatting';
import { useI18n } from '@afk4/i18n';
import type { PlayerPackageDto, TariffOptionDto } from '../operatorApiClients';
import type { SessionBillingModeId } from '../operatorTypes';
import {
  billingModeOptions,
  defaultTariffRuleVersionId,
  formatMinorUnits,
  tariffOptionLabel,
  tariffPriceForMinutes,
  type PlayerClientItem
} from '../operatorHelpers';
import { formatDurationCompact } from '../floorMapState';
import { ClientPicker } from '../booking/ClientPicker';
import { packageHoursLabel } from '../players/playersModel';
import { projectOperatorError } from '../apiErrors';
import { PlatformApiError } from '../platformApi';
import { SkeletonLine } from '../LoadingSkeleton';
import { preferredDeskTariff, rememberDeskTariff } from './deskTariff';

const START_DURATIONS = [30, 60, 120, 180] as const;

export type SessionStartSelection = {
  tariffRuleVersionId: string;
  durationMode: string;
  durationMinutes: number | null;
  billingMode: string;
  tariffVersionId: string | null;
  playerPackageId: string | null;
  isComp: boolean;
  compReason: string | null;
};

export type SessionStartClient = Pick<PlayerClientItem, 'name' | 'phoneNumber' | 'debtMinorUnits'> & {
  playerAccountId: string;
  balanceMinorUnits: number | null;
};

// Гость платит наличными у стойки (решение владельца 30.09.2026): по умолчанию час вперёд — сумма
// видна сразу, и нельзя посадить гостя, не назвав ему цены. Открытый счёт — осознанный выбор.
export function createSessionStartSelection(mode: SessionBillingModeId = 'guest'): SessionStartSelection {
  return {
    tariffRuleVersionId: defaultTariffRuleVersionId,
    durationMode: mode === 'postpaid_debt' ? 'open' : 'fixed',
    durationMinutes: mode === 'postpaid_debt' ? null : 60,
    billingMode: mode,
    tariffVersionId: null,
    playerPackageId: null,
    isComp: false,
    compReason: null
  };
}

export interface SessionStartFormProps {
  seatName: string;
  /** Зал места: стойка помнит тариф, выбранный в нём в прошлый раз. */
  zoneId?: string | null;
  currencyCode: string;
  disabled: boolean;
  value: SessionStartSelection;
  onChange: (value: SessionStartSelection) => void;
  /** undefined = Map may choose a client; null = reservation guest; object = fixed reservation client. */
  fixedClient?: SessionStartClient | null;
  selectedClient?: SessionStartClient | null;
  onSelectedClientChange?: (client: SessionStartClient | null) => void;
  searchClients?: (query: string) => Promise<PlayerClientItem[]>;
  loadTariffs: () => Promise<TariffOptionDto[]>;
  loadPackages: (playerAccountId: string) => Promise<PlayerPackageDto[]>;
  onValidityChange?: (valid: boolean, reason: string | null) => void;
  /**
   * Сколько гость отдаст наличными за выбранное время (по правилам тарифа), либо null, если денег
   * у стойки не берут: открытый счёт, клиент клуба, бесплатная сессия. Родитель шлёт это число с
   * запросом старта — сменился тариф, и сервер откажет, а не возьмёт другую сумму.
   */
  onChargeChange?: (chargeMinorUnits: number | null) => void;
  /** Кнопки окна: встают под итогом и вместе с ним закреплены внизу, чтобы их было видно всегда. */
  actions?: ReactNode;
}

export function SessionStartForm({
  seatName,
  zoneId,
  currencyCode,
  disabled,
  value,
  onChange,
  fixedClient,
  selectedClient: controlledClient,
  onSelectedClientChange,
  searchClients,
  loadTariffs,
  loadPackages,
  onValidityChange,
  onChargeChange,
  actions
}: SessionStartFormProps) {
  const { t } = useI18n();
  const [localClient, setLocalClient] = useState<SessionStartClient | null>(null);
  const [query, setQuery] = useState('');
  const [tariffs, setTariffs] = useState<TariffOptionDto[]>([]);
  const [packages, setPackages] = useState<PlayerPackageDto[]>([]);
  // «Нет тарифов» и «нет пакетов» говорим только по ответу сервера: без связи список пуст потому,
  // что не загрузился, и подсказка «заведите тарифы» была бы враньём.
  const [tariffsLoaded, setTariffsLoaded] = useState(false);
  const [packagesLoaded, setPackagesLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const client = fixedClient === undefined ? (controlledClient ?? localClient) : fixedClient;
  const clientId = client?.playerAccountId ?? '';
  const requestRef = useRef(0);
  const valueRef = useRef(value);
  valueRef.current = value;
  const zoneRef = useRef(zoneId);
  zoneRef.current = zoneId;
  // Тариф, выбранный в этом окне руками, смена места в окне уже не перетирает.
  const tariffPickedRef = useRef(false);

  const publishClient = (next: SessionStartClient | null) => {
    setLocalClient(next);
    onSelectedClientChange?.(next);
    if (valueRef.current.playerPackageId !== null) {
      onChange({ ...valueRef.current, playerPackageId: null });
    }
  };

  useEffect(() => {
    let disposed = false;
    setLoadError(null);
    void loadTariffs().then((items) => {
      if (disposed) return;
      // Сессия стартует сейчас: тариф, который в этот час не действует (утренний вечером, ночной
      // днём), сервер всё равно отклонит. Не предлагаем его вовсе, как и экран гостя. Если не
      // подходит ни один, оставляем весь список: отказ сервера назовёт часы тарифа.
      const usable = items.filter((item) => item.appliesNow !== false);
      const offered = usable.length > 0 ? usable : items;
      setTariffs(offered);
      setTariffsLoaded(true);
      const latest = valueRef.current;
      const current = offered.find((item) => item.tariffVersionId === latest.tariffVersionId)
        ?? preferredDeskTariff(zoneRef.current, offered);
      if (current && (latest.isComp || latest.billingMode !== 'package')) {
        onChange({
          ...latest,
          tariffVersionId: current.tariffVersionId || null,
          tariffRuleVersionId: current.tariffRuleVersionId || defaultTariffRuleVersionId
        });
      }
    }).catch((error) => { if (!disposed) setLoadError(safeReferenceLoadError(error, t)); });
    return () => { disposed = true; };
    // Loaders identify the authenticated branch; parents memoize them.
  }, [loadTariffs]);

  // В окне из карточки клиента место выбирают уже после загрузки тарифов: другой зал — его тариф.
  useEffect(() => {
    const latest = valueRef.current;
    if (tariffPickedRef.current || (latest.billingMode === 'package' && !latest.isComp)) return;
    const preferred = preferredDeskTariff(zoneId, tariffs);
    if (preferred && preferred.tariffVersionId !== latest.tariffVersionId) {
      onChange({
        ...latest,
        tariffVersionId: preferred.tariffVersionId || null,
        tariffRuleVersionId: preferred.tariffRuleVersionId || defaultTariffRuleVersionId
      });
    }
  }, [zoneId]);

  useEffect(() => {
    const request = ++requestRef.current;
    setPackages([]);
    setPackagesLoaded(false);
    if (!clientId) return;
    void loadPackages(clientId).then((items) => {
      if (request !== requestRef.current) return;
      setPackages(items);
      setPackagesLoaded(true);
      const latest = valueRef.current;
      if (latest.billingMode === 'package') {
        // Сначала тот, что действует сейчас: пакет вне своих часов сервер всё равно отклонит.
        const current = items.find((item) => item.playerPackageId === latest.playerPackageId)
          ?? items.find((item) => item.appliesNow !== false) ?? items[0];
        onChange({ ...latest, playerPackageId: current ? current.playerPackageId || null : null });
      }
    }).catch((error) => { if (request === requestRef.current) setLoadError(safeReferenceLoadError(error, t)); });
  }, [clientId, loadPackages, value.billingMode]);

  const mode = value.billingMode as SessionBillingModeId;
  const isGuest = mode === 'guest';
  const openAllowed = mode === 'guest' || mode === 'postpaid_debt';
  // Почему «Без конца» недоступно. Раньше причина жила во всплывающей подсказке, а на неактивной
  // кнопке браузер её не показывает.
  const openBlocked = useBlockedReason(
    value.isComp ? t('op.map.panel.openTabBlockedComp') : !openAllowed ? t('op.map.panel.openTabBlockedPrepaid') : null
  );
  // Бронь без аккаунта клиента (fixedClient === null) запускается только гостем: кошелька и пакетов
  // у неё нет. Серая вкладка «Клиент клуба» об этом молчала.
  const memberBlocked = useBlockedReason(fixedClient === null ? t('op.map.panel.startMemberBlockedNoAccount') : null);
  const selectedTariff = tariffs.find((item) => item.tariffVersionId === value.tariffVersionId)
    ?? preferredDeskTariff(zoneId, tariffs) ?? null;
  const pricePerHour = selectedTariff ? selectedTariff.pricePerHourMinorUnits : 0;
  const durationMinutes = value.durationMode === 'open' ? null : (value.durationMinutes ?? 60);
  const chosenPackage = mode === 'package' ? packages.find((item) => item.playerPackageId === value.playerPackageId) ?? null : null;
  const outsideHours = chosenPackage?.appliesNow === false ? packageHoursLabel(chosenPackage) : null;
  const missing = value.isComp && (value.compReason?.trim().length ?? 0) < 8
    ? t('op.map.panel.compReasonRequired')
    : value.isComp && !value.tariffVersionId
      ? t('op.map.panel.billingMissingTariff')
    : !isGuest && !clientId
      ? t('op.map.panel.billingMissingPlayer')
      : mode !== 'package' && !value.tariffVersionId
        ? t('op.map.panel.billingMissingTariff')
        : mode === 'package' && !value.playerPackageId
          ? t('op.map.panel.billingMissingPackage')
          : outsideHours !== null
            ? t('op.map.panel.packageOutsideNow', { hours: outsideHours })
            : null;
  const valid = missing === null;
  // Цена по правилам тарифа — с минимумом и округлением, как её посчитает сервер.
  const estimate = durationMinutes != null && !value.isComp && mode !== 'package' && selectedTariff !== null && pricePerHour > 0
    ? tariffPriceForMinutes({
      pricePerHourMinorUnits: pricePerHour,
      minimumBillableMinutes: selectedTariff.minimumBillableMinutes,
      roundingIncrementMinutes: selectedTariff.roundingIncrementMinutes
    }, durationMinutes)
    : null;
  // Деньги у стойки: гость на фиксированное время платит вперёд. Открытый счёт — при расчёте.
  const cashDue = isGuest && !value.isComp && value.durationMode === 'fixed' ? estimate : null;
  const coverage = mode === 'prepaid_wallet' && client?.balanceMinorUnits != null && pricePerHour > 0
    ? Math.floor(client.balanceMinorUnits * 60 / pricePerHour)
    : null;

  // Сообщаем родителю, когда меняется смысл — годна ли форма и чего не хватает, — а не когда
  // меняется сам колбэк. Все родители передают его новой стрелкой на каждой отрисовке; с колбэком
  // в зависимостях эффект звал его после каждой отрисовки родителя, и родитель на каждую свою
  // отрисовку получал лишнее обновление состояния.
  const onValidityChangeRef = useRef(onValidityChange);
  onValidityChangeRef.current = onValidityChange;
  useEffect(() => { onValidityChangeRef.current?.(valid, missing); }, [valid, missing]);
  const onChargeChangeRef = useRef(onChargeChange);
  onChargeChangeRef.current = onChargeChange;
  useEffect(() => { onChargeChangeRef.current?.(cashDue); }, [cashDue]);

  const chooseMode = (nextMode: SessionBillingModeId) => {
    // Смена «кто платит» не меняет тариф: выбранный остаётся.
    const nextTariff = selectedTariff;
    const open = nextMode === 'guest' || nextMode === 'postpaid_debt';
    onChange({
      ...value,
      billingMode: nextMode,
      durationMode: open ? value.durationMode : 'fixed',
      durationMinutes: open && value.durationMode === 'open' ? null : (value.durationMinutes ?? 60),
      tariffVersionId: nextMode === 'package' ? null : (nextTariff ? nextTariff.tariffVersionId || null : null),
      tariffRuleVersionId: nextTariff ? (nextTariff.tariffRuleVersionId || defaultTariffRuleVersionId) : defaultTariffRuleVersionId,
      playerPackageId: nextMode === 'package'
        ? ((packages.find((item) => item.appliesNow !== false) ?? packages[0])?.playerPackageId || null)
        : null
    });
  };

  const searchForPicker = useCallback(async (searchQuery: string) => {
    try {
      const result = await (searchClients ?? (async () => []))(searchQuery);
      setLoadError(null);
      return result;
    } catch (error) {
      setLoadError(projectOperatorError(error, t).detail);
      throw error;
    }
  }, [searchClients, t]);

  const plan = useMemo(() => {
    const who = isGuest ? t('op.helper.billing.guest') : (client?.name ?? '');
    const rate = mode === 'package'
      ? (packages.find((item) => item.playerPackageId === value.playerPackageId) ?? packages[0])?.name ?? ''
      : selectedTariff ? selectedTariff.name : '';
    const duration = value.durationMode === 'open'
      ? t('op.map.panel.openTab')
      : formatDurationCompact((durationMinutes ?? 60) * 60, t);
    const price = estimate == null ? '' : formatMinorUnits(estimate, currencyCode);
    return [who, rate, duration, price].filter(Boolean).join(' · ');
  }, [client, currencyCode, durationMinutes, estimate, isGuest, mode, packages, selectedTariff, t, value.durationMode, value.playerPackageId]);

  return <div className="billing-selection-panel start-dialog-body" data-seat={seatName}>
    <div className="start-section-head">{t('op.map.panel.startWhoHead')}</div>
    <div className="start-segment" role="tablist" aria-label={t('op.map.panel.startWhoHead')}>
      <button type="button" role="tab" aria-selected={isGuest} className={isGuest ? 'active' : undefined}
        disabled={disabled || fixedClient !== undefined && fixedClient !== null}
        onClick={() => { chooseMode('guest'); if (fixedClient === undefined) { setQuery(''); publishClient(null); } }}>{t('op.helper.billing.guest')}</button>
      <button type="button" role="tab" aria-selected={!isGuest} className={!isGuest ? 'active' : undefined}
        disabled={disabled || fixedClient === null} aria-describedby={memberBlocked.describedBy}
        onClick={() => { if (isGuest) chooseMode('prepaid_wallet'); }}>{t('op.map.panel.startMember')}</button>
    </div>
    {memberBlocked.hint}

    {!isGuest && <>
      <div className="start-section-head">{t('op.map.panel.startPlayerHead')}</div>
      {fixedClient === undefined ? <ClientPicker
        value={query || client?.name || ''} linked={Boolean(clientId)} disabled={disabled}
        ariaLabel={t('op.map.panel.playerInput')} search={searchForPicker}
        onQueryChange={(next) => { setQuery(next); publishClient(null); }}
        onPick={(next) => { setQuery(next.name); publishClient(next); }}
        onClear={() => { setQuery(''); publishClient(null); }}
      /> : <div className="start-fixed-client"><strong>{client?.name}</strong><span>{t('op.booking.client.linked')}</span></div>}
      <div className="start-section-head">{t('op.map.panel.startChargeHead')}</div>
      <div className="start-segment three" role="tablist" aria-label={t('op.map.panel.startChargeHead')}>
        {billingModeOptions(t).filter((item) => item.id !== 'guest').map((item) => <button
          key={item.id} type="button" role="tab" aria-selected={mode === item.id}
          className={mode === item.id ? 'active' : undefined} disabled={disabled || value.isComp}
          onClick={() => chooseMode(item.id)}>{item.label}</button>)}
      </div>
      {coverage != null && client?.balanceMinorUnits != null && <p className="start-coverage">{t('op.map.panel.startBalanceCoverage', {
        balance: formatMinorUnits(client.balanceMinorUnits, currencyCode), duration: formatDurationCompact(coverage * 60, t)
      })}</p>}
    </>}

    {(value.isComp || mode !== 'package') && <>
      <div className="start-section-head">{t('op.map.panel.tariffLabel')}</div>
      <Select className="start-select" aria-label={t('op.map.panel.tariffSession')}
        value={value.tariffVersionId ?? ''} disabled={disabled || tariffs.length === 0}
        placeholder={t('op.map.panel.noTariffs')}
        options={tariffs.map((item) => ({ value: item.tariffVersionId, label: tariffOptionLabel(item, currencyCode, t) }))}
        onChange={(tariffVersionId) => {
          const item = tariffs.find((candidate) => candidate.tariffVersionId === tariffVersionId);
          tariffPickedRef.current = true;
          if (item) rememberDeskTariff(zoneId, item.tariffId);
          onChange({ ...value, tariffVersionId, tariffRuleVersionId: item ? (item.tariffRuleVersionId || defaultTariffRuleVersionId) : defaultTariffRuleVersionId });
        }} />
      {tariffsLoaded && tariffs.length === 0 && <p className="ui-blocked-reason" role="status">
        {t('op.map.panel.noTariffsHint')}
        {canNavigate(TARIFFS) && <>{' '}<Button variant="ghost" size="sm" onClick={() => requestNavigation(TARIFFS)}>{t('op.nav.goto.tariffs')}</Button></>}
      </p>}
    </>}
    {mode === 'package' && <>
      <div className="start-section-head">{t('op.map.panel.packageLabel')}</div>
      <Select className="start-select" aria-label={t('op.map.panel.packageSession')}
        value={value.playerPackageId ?? ''} disabled={disabled || packages.length === 0}
        placeholder={t('op.map.panel.noPackages')}
        options={packages.map((item) => {
          const hours = packageHoursLabel(item);
          const label = [t('op.helper.player.packageLabel', {
            name: item.name || t('op.helper.player.packageFallback'),
            duration: formatDuration((item.remainingIncludedSeconds + item.remainingBonusSeconds) / 60, t)
          }), hours].filter(Boolean).join(' · ');
          return {
            value: item.playerPackageId,
            label: item.appliesNow === false ? t('op.helper.player.packageOutsideNow', { label }) : label
          };
        })}
        onChange={(playerPackageId) => onChange({ ...value, playerPackageId })} />
      {packagesLoaded && packages.length === 0 && <p className="ui-blocked-reason" role="status">{t('op.map.panel.noPackagesHint')}</p>}
    </>}

    {/* Время выбирают и на пакете: у края его часов помогает только «меньше времени». */}
    <>
      <div className="start-section-head">{t('common.time')}</div>
      <div className="start-duration-chips" role="group" aria-label={t('op.map.panel.sessionDuration')}>
        {START_DURATIONS.map((minutes) => <button key={minutes} type="button"
          className={value.durationMode === 'fixed' && value.durationMinutes === minutes ? 'active' : undefined}
          disabled={disabled} onClick={() => onChange({ ...value, durationMode: 'fixed', durationMinutes: minutes })}>
          {formatDurationCompact(minutes * 60, t)}
        </button>)}
        {mode !== 'package' && <button type="button" className={value.durationMode === 'open' ? 'active' : undefined}
          disabled={disabled || value.isComp || !openAllowed} title={openAllowed && !value.isComp ? t('op.map.panel.openTabAllowedTitle') : undefined}
          aria-describedby={openBlocked.describedBy}
          onClick={() => onChange({ ...value, durationMode: 'open', durationMinutes: null })}>{t('op.map.panel.openTab')}</button>}
      </div>
      {mode !== 'package' && openBlocked.hint}
      {estimate != null && !isGuest && <p className="start-price">{t('op.map.panel.startPriceEstimate', {
        duration: formatDurationCompact((durationMinutes ?? 60) * 60, t), amount: formatMinorUnits(estimate, currencyCode)
      })}</p>}
      {/* Гость платит здесь и сейчас: сумма названа жирной строкой, чтобы кассир не начал сессию, не взяв денег. */}
      {cashDue != null && <p className="start-price start-cash" role="status">{t('op.map.panel.guestCashDue', {
        amount: formatMinorUnits(cashDue, currencyCode)
      })}</p>}
      {isGuest && !value.isComp && value.durationMode === 'open' && <p className="start-price" role="status">{t('op.map.panel.guestOpenTabNote')}</p>}
    </>

    <label className="start-comp-toggle"><input type="checkbox" disabled={disabled} checked={value.isComp}
      onChange={(event) => {
        if (!event.currentTarget.checked) {
          onChange({ ...value, isComp: false, compReason: null });
          return;
        }
        const tariff = selectedTariff;
        onChange({
          ...value,
          isComp: true,
          billingMode: 'guest',
          durationMode: 'fixed',
          durationMinutes: value.durationMinutes ?? 60,
          tariffVersionId: tariff ? tariff.tariffVersionId || null : null,
          tariffRuleVersionId: tariff ? (tariff.tariffRuleVersionId || defaultTariffRuleVersionId) : defaultTariffRuleVersionId,
          playerPackageId: null
        });
      }} />
      <span>{t('op.map.panel.compSession')}</span></label>
    {value.isComp && <label className="booking-field"><span>{t('op.map.panel.compReason')}</span><input
      aria-label={t('op.map.panel.compReason')} required minLength={8} disabled={disabled} value={value.compReason ?? ''}
      onChange={(event) => onChange({ ...value, compReason: event.currentTarget.value })} /></label>}
    {loadError && <p className="checkout-error" role="alert">{loadError}</p>}
    <div className={actions === undefined ? undefined : 'start-foot'}>
      <div className={`start-plan${missing ? ' is-missing' : ''}`}><span>{missing ? t('op.map.panel.startNeed') : t('op.map.panel.startPlanLabel')}</span><strong>{missing ?? plan}</strong></div>
      {actions}
    </div>
  </div>;
}

function safeReferenceLoadError(error: unknown, t: Parameters<typeof projectOperatorError>[1]): string {
  const projected = projectOperatorError(error, t);
  return error instanceof PlatformApiError && projected.detail !== error.message
    ? projected.detail
    : t('op.error.actionFailed.noDetail');
}

// Форма запуска, пока ей не во что встать (места ещё в пути): те же группы для клиента клуба —
// кто играет, как платит, тариф, время, «за счёт клуба» и итог. Заголовки групп от ответа не
// зависят и стоят настоящим текстом; кнопки выбора — полосами в своих рамках. Строки, которые
// появляются по данным (покрытие баланса, цена, почему закрыт открытый счёт), не угадываются.
export function SessionStartSkeleton() {
  const { t } = useI18n();
  const choice = (count: number) => Array.from({ length: count }, (_, index) => (
    <button key={index} type="button" tabIndex={-1}><SkeletonLine width="5em" /></button>
  ));
  return (
    <div className="billing-selection-panel start-dialog-body" data-skeleton="form" aria-hidden="true">
      <div className="start-section-head">{t('op.map.panel.startWhoHead')}</div>
      <div className="start-segment">{choice(2)}</div>
      <div className="start-section-head">{t('op.map.panel.startPlayerHead')}</div>
      <div className="start-fixed-client"><strong><SkeletonLine width="9em" /></strong><span><SkeletonLine width="6em" /></span></div>
      <div className="start-section-head">{t('op.map.panel.startChargeHead')}</div>
      <div className="start-segment three">{choice(3)}</div>
      <div className="start-section-head">{t('op.map.panel.tariffLabel')}</div>
      <div className="ui-dropdown start-select"><button type="button" className="ui-select ui-dropdown-trigger" tabIndex={-1}><SkeletonLine width="12em" /></button></div>
      <div className="start-section-head">{t('common.time')}</div>
      <div className="start-duration-chips">{choice(START_DURATIONS.length + 1)}</div>
      <div className="start-comp-toggle"><SkeletonLine width="12em" /></div>
      <div className="start-plan"><span>{t('op.map.panel.startPlanLabel')}</span><strong><SkeletonLine width="16em" /></strong></div>
    </div>
  );
}
