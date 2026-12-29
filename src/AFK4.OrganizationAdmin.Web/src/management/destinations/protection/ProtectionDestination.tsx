import { ProtectionProfileLimits } from '@afk4/contracts';
import { useEffect, useState } from 'react';
import { useAdoptLoaded } from '../../../useAdoptLoaded';
import { Select, Alert, Button, useLoadable } from '@afk4/ui/react';
import { AppWindow, DoorOpen, Eraser, Globe, HardDrive, Power } from 'lucide-react';
import { formatDuration } from '@afk4/formatting';
import { useI18n, type MessageKey } from '@afk4/i18n';
import { ManagementScreen, type SaveState } from '../../ManagementScreen';
import { SetupFieldsSkeleton, SetupRuleSkeleton, SetupSection, SetupSectionSkeleton } from '../../kit/SetupSection';
import { RuleSwitch } from '../../kit/RuleSwitch';
import { SkeletonLine } from '../../../LoadingSkeleton';
import { projectOperatorError, } from '../../../apiErrors';
import { PlatformApiError } from '../../../platformApi';
import { createAuthenticatedOperatorClients, emptyFeedback } from '../../../operatorHelpers';
import { useFeedbackToasts } from '../../../useFeedbackToasts';
import type { Feedback, LoadStatus } from '../../../operatorTypes';
import type { BranchProtectionProfileDto } from '../../../api/clients/settings';
import {
  afterSessionActions,
  buildProtectionRequest,
  hideableDrives,
  idleShutdownOptions,
  launcherSignIns,
  playerSettingGroups,
  protectionDefaults,
  protectionToForm,
  sessionTraces,
  toggleDrive,
  toggleIn,
  toggleTrace,
  type ProtectionForm
} from './protectionModel';
import { managementScreenState } from '../types';
import type { DestinationProps } from '../types';

/**
 * «Защита ПК» (спека оболочки, §6.3): что агент запрещает на всех игровых ПК филиала. Каждое
 * правило подписано тем, что оно делает на самом деле: «скрыть диск» прячет его в Проводнике, но
 * не запрещает, и клуб должен это знать, а не узнать от гостя.
 */
export function ProtectionDestination({ backend, onDirtyChange }: DestinationProps) {
  const { t, formatDate } = useI18n();
  const [form, setForm] = useState<ProtectionForm>(protectionDefaults);
  const [baseline, setBaseline] = useState<ProtectionForm>(protectionDefaults);
  const [updatedAtUtc, setUpdatedAtUtc] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>(emptyFeedback);
  // Профиль успели сохранить с другого устройства (409 по версии): «Отменить» вернёт ту же старую
  // версию, и следующее сохранение снова упрётся в конфликт. Нужен выход — перечитать.
  const [conflict, setConflict] = useState(false);
  useFeedbackToasts(feedback);

  const apply = (profile: BranchProtectionProfileDto) => {
    const mapped = protectionToForm(profile);
    setForm(mapped);
    setBaseline(mapped);
    setUpdatedAtUtc(profile.updatedAtUtc);
    setDirty(false);
  };

  const loaded = useLoadable(
    (signal) => createAuthenticatedOperatorClients(backend!.config, backend!.session, signal).settings.getProtectionProfile(backend!.branchId),
    [backend?.branchId, backend?.config.platformBaseUrl, backend?.session.accessToken],
    { enabled: backend !== null, projectError: (error) => projectOperatorError(error, t) }
  );
  useAdoptLoaded(loaded.status === 'ready' ? loaded.data : null, apply);
  const loadStatus: LoadStatus = backend === null ? 'fixture'
    : loaded.status === 'ready' ? 'backend'
    : loaded.status === 'error' ? 'failed'
    : 'loading';
  const loadFailure = loaded.status === 'error' ? loaded.error : undefined;

  useEffect(() => { onDirtyChange?.(dirty); }, [dirty, onDirtyChange]);

  const onField = <K extends keyof ProtectionForm>(key: K, value: ProtectionForm[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    setDirty(true);
    setSaved(false);
  };

  const save = async () => {
    if (backend === null) return;
    const label = t('op.management.dest.protection');
    setSaving(true);
    setFeedback({ label, state: 'pending' });
    try {
      const clients = createAuthenticatedOperatorClients(backend.config, backend.session);
      apply(await clients.settings.updateProtectionProfile(backend.branchId, buildProtectionRequest(backend.session.organizationId, form)));
      setSaved(true);
      setConflict(false);
      setFeedback({ label, state: 'confirmed', result: t('op.result.saved') });
    } catch (error) {
      setConflict(error instanceof PlatformApiError && error.status === 409);
      setFeedback({ label, state: 'failed', detail: projectOperatorError(error, t).detail });
    } finally {
      setSaving(false);
    }
  };

  const reloadAfterConflict = () => {
    setConflict(false);
    setDirty(false);
    setSaved(false);
    setFeedback(emptyFeedback);
    loaded.retry();
  };

  const discard = () => {
    setForm(baseline);
    setDirty(false);
    setSaved(false);
    setFeedback(emptyFeedback);
  };

  const disabled = backend === null || saving;
  const saveState: SaveState = saving ? 'saving' : dirty ? 'dirty' : saved ? 'saved' : 'clean';

  return (
    <ManagementScreen
      title={t('op.management.dest.protection')}
      contentWidth="wide"
      state={managementScreenState(loadStatus)}
      skeleton={
        <>
          <p className="payset-origin-note"><SkeletonLine width="22em" /></p>
          <div className="payset-columns">
            <SetupSectionSkeleton lead={t('op.protection.zone.drives.lead')}>
              <SetupRuleSkeleton hint={t('op.protection.usb.hint')} />
              <div className="payset-divider" />
              <SetupFieldsSkeleton hints={[t('op.protection.hiddenDrives.hint')]} single />
            </SetupSectionSkeleton>
            <SetupSectionSkeleton lead={t('op.protection.zone.browsers.lead')}>
              <SetupRuleSkeleton hint={t('op.protection.downloads.hint')} />
              <SetupRuleSkeleton hint={t('op.protection.incognito.hint')} />
              <div className="payset-divider" />
              <SetupFieldsSkeleton hints={[t('op.protection.urls.hint')]} single />
            </SetupSectionSkeleton>
            <SetupSectionSkeleton lead={t('op.protection.zone.windows.lead')}>
              <SetupRuleSkeleton hint={t('op.protection.run.hint')} />
              <div className="payset-divider" />
              <SetupFieldsSkeleton hints={[t('op.protection.windowTitles.hint'), t('op.protection.windowClasses.hint')]} />
            </SetupSectionSkeleton>
            <SetupSectionSkeleton lead={t('op.protection.zone.afterSession.lead')}>
              {sessionTraces.map((item) => <SetupRuleSkeleton key={item} hint={t(traceLabels[item].hint)} />)}
            </SetupSectionSkeleton>
            <SetupSectionSkeleton lead={t('op.protection.zone.leave.lead')}>
              {afterSessionActions.map((action) => <SetupRuleSkeleton key={action} hint={t(afterActionLabels[action].hint)} />)}
              <div className="payset-divider" />
              {launcherSignIns.map((launcher) => <SetupRuleSkeleton key={launcher} hint={t(signInLabels[launcher].hint)} />)}
              <div className="payset-divider" />
              {playerSettingGroups.map((group) => <SetupRuleSkeleton key={group} hint={t(playerSettingLabels[group].hint)} />)}
            </SetupSectionSkeleton>
            <SetupSectionSkeleton lead={t('op.protection.zone.screen.lead')}>
              <SetupFieldsSkeleton hints={[t('op.protection.idle.hint'), t('op.protection.rules.hint')]} />
            </SetupSectionSkeleton>
          </div>
        </>
      }
      failure={loadFailure}
      onRetry={loaded.retry}
      save={{ state: saveState, onSave: () => void save(), onDiscard: discard, disabled }}
    >
      <p className="payset-origin-note">
        {updatedAtUtc === null
          ? t('op.protection.defaultsNote')
          : t('op.protection.updatedAt', { date: formatDate(updatedAtUtc) })}
        {' '}
        {t('op.protection.appliesNote')}
      </p>

      {conflict ? (
        <Alert spaced>
          <span>{t('op.protection.conflict')}</span>
          <Button size="sm" onClick={reloadAfterConflict}>{t('op.protection.conflict.reload')}</Button>
        </Alert>
      ) : null}

      <div className="payset-columns">
        <SetupSection Icon={HardDrive} title={t('op.protection.zone.drives')} lead={t('op.protection.zone.drives.lead')}>
          <RuleSwitch
            checked={form.blockRemovableStorage}
            disabled={disabled}
            name={t('op.protection.usb')}
            hint={t('op.protection.usb.hint')}
            onChange={(value) => onField('blockRemovableStorage', value)}
          />

          <div className="payset-divider" />

          <fieldset className="protect-drives">
            <legend>{t('op.protection.hiddenDrives')}</legend>
            <div className="protect-drive-grid">
              {hideableDrives.map((drive) => (
                <button
                  key={drive}
                  type="button"
                  className="protect-drive"
                  aria-pressed={form.hiddenDrives.includes(drive)}
                  aria-label={t('op.protection.hiddenDrives.drive', { drive })}
                  disabled={disabled}
                  onClick={() => onField('hiddenDrives', toggleDrive(form.hiddenDrives, drive))}
                >
                  {drive}:
                </button>
              ))}
            </div>
            <p className="payset-field-hint">{t('op.protection.hiddenDrives.hint')}</p>
          </fieldset>
        </SetupSection>

        <SetupSection Icon={Globe} title={t('op.protection.zone.browsers')} lead={t('op.protection.zone.browsers.lead')}>
          <div className="payset-rules">
            <RuleSwitch
              checked={form.blockBrowserDownloads}
              disabled={disabled}
              name={t('op.protection.downloads')}
              hint={t('op.protection.downloads.hint')}
              onChange={(value) => onField('blockBrowserDownloads', value)}
            />
            <RuleSwitch
              checked={form.blockBrowserIncognito}
              disabled={disabled}
              name={t('op.protection.incognito')}
              hint={t('op.protection.incognito.hint')}
              onChange={(value) => onField('blockBrowserIncognito', value)}
            />
          </div>

          <div className="payset-divider" />

          <ListField
            id="protection-urls"
            label={t('op.protection.urls')}
            hint={t('op.protection.urls.hint')}
            placeholder={'casino.example\n*.betting.example'}
            value={form.urlBlocklist}
            disabled={disabled}
            onChange={(value) => onField('urlBlocklist', value)}
          />
        </SetupSection>

        <SetupSection Icon={AppWindow} title={t('op.protection.zone.windows')} lead={t('op.protection.zone.windows.lead')}>
          <RuleSwitch
            checked={form.disableRunDialog}
            disabled={disabled}
            name={t('op.protection.run')}
            hint={t('op.protection.run.hint')}
            onChange={(value) => onField('disableRunDialog', value)}
          />

          <div className="payset-divider" />

          <ListField
            id="protection-window-titles"
            label={t('op.protection.windowTitles')}
            hint={t('op.protection.windowTitles.hint')}
            placeholder={t('op.protection.windowTitles.placeholder')}
            value={form.blockedTitles}
            disabled={disabled}
            onChange={(value) => onField('blockedTitles', value)}
          />
          <ListField
            id="protection-window-classes"
            label={t('op.protection.windowClasses')}
            hint={t('op.protection.windowClasses.hint')}
            placeholder="ConsoleWindowClass"
            value={form.blockedClasses}
            disabled={disabled}
            onChange={(value) => onField('blockedClasses', value)}
          />
          {form.compoundWindows.length > 0 ? (
            <p className="payset-field-hint">{t('op.protection.windowCompound', { count: form.compoundWindows.length })}</p>
          ) : null}

          <p className="protect-base-note">{t('op.protection.baseNote')}</p>
        </SetupSection>

        <SetupSection Icon={Eraser} title={t('op.protection.zone.afterSession')} lead={t('op.protection.zone.afterSession.lead')}>
          <div className="payset-rules">
            {sessionTraces.map((item) => (
              <RuleSwitch
                key={item}
                checked={form.clearAfterSession.includes(item)}
                disabled={disabled}
                name={t(traceLabels[item].name)}
                hint={t(traceLabels[item].hint)}
                onChange={(value) => onField('clearAfterSession', toggleTrace(form.clearAfterSession, item, value))}
              />
            ))}
          </div>
        </SetupSection>

        {/* §4 и §6 дизайна пути игрока: что ПК делает после уборки и что игрок забирает с собой. */}
        <SetupSection Icon={DoorOpen} title={t('op.protection.zone.leave')} lead={t('op.protection.zone.leave.lead')}>
          <div className="payset-subhead" id="protection-after-action">{t('op.protection.afterAction')}</div>
          <div className="payset-rules" role="radiogroup" aria-labelledby="protection-after-action">
            {afterSessionActions.map((action) => (
              <label key={action} className={`payset-rule payset-mode${form.afterSessionAction === action ? ' is-on' : ''}`}>
                <div className="payset-rule-top">
                  <input
                    type="radio"
                    name="protection-after-action"
                    className="payset-mode-radio"
                    value={action}
                    checked={form.afterSessionAction === action}
                    disabled={disabled}
                    onChange={() => onField('afterSessionAction', action)}
                  />
                  <div className="payset-rule-text">
                    <div className="payset-rule-name">{t(afterActionLabels[action].name)}</div>
                    <div className="payset-rule-hint">{t(afterActionLabels[action].hint)}</div>
                  </div>
                </div>
              </label>
            ))}
          </div>

          <div className="payset-divider" />

          <div className="payset-subhead">{t('op.protection.keepSignIns')}</div>
          <div className="payset-rules">
            {launcherSignIns.map((launcher) => (
              <RuleSwitch
                key={launcher}
                checked={form.keepLauncherSignIns.includes(launcher)}
                disabled={disabled}
                name={t(signInLabels[launcher].name)}
                hint={t(signInLabels[launcher].hint)}
                onChange={(value) => onField('keepLauncherSignIns', toggleIn(launcherSignIns, form.keepLauncherSignIns, launcher, value))}
              />
            ))}
          </div>
          <p className="payset-field-hint">{t('op.protection.keepSignIns.note')}</p>

          <div className="payset-divider" />

          <div className="payset-subhead">{t('op.protection.playerSettings')}</div>
          <div className="payset-rules">
            {playerSettingGroups.map((group) => (
              <RuleSwitch
                key={group}
                checked={form.playerSettings.includes(group)}
                disabled={disabled}
                name={t(playerSettingLabels[group].name)}
                hint={t(playerSettingLabels[group].hint)}
                onChange={(value) => onField('playerSettings', toggleIn(playerSettingGroups, form.playerSettings, group, value))}
              />
            ))}
          </div>
          <p className="payset-field-hint">{t('op.protection.playerSettings.note')}</p>
        </SetupSection>

        <SetupSection Icon={Power} title={t('op.protection.zone.screen')} lead={t('op.protection.zone.screen.lead')}>
          <div className="payset-field">
            <label htmlFor="protection-idle">{t('op.protection.idle')}</label>
            <Select
              id="protection-idle"
              value={form.idleShutdownMinutes}
              disabled={disabled}
              onChange={(minutes) => onField('idleShutdownMinutes', minutes)}
              options={[
                { value: '', label: t('op.protection.idle.off') },
                // Сервер принимает любое значение из своего окна; выставленное через API вне списка
                // показываем как есть, а не пустым выбором, который при сохранении его бы стёр.
                ...[...new Set([...idleShutdownOptions, ...(form.idleShutdownMinutes ? [Number(form.idleShutdownMinutes)] : [])])]
                  .sort((a, b) => a - b)
                  .map((minutes) => ({ value: String(minutes), label: t('op.protection.idle.after', { duration: formatDuration(minutes, t) }) }))
              ]}
            />
            <p className="payset-field-hint">{t('op.protection.idle.hint')}</p>
          </div>

          <div className="payset-divider" />

          {/* Расписание: к открытию ПК стоят включёнными, к ночи свободные гаснут. Пусто — не трогать. */}
          <div className="payset-field">
            <label htmlFor="protection-wake-at">{t('op.protection.wakeAt')}</label>
            <input
              id="protection-wake-at"
              type="time"
              value={form.wakeAt}
              disabled={disabled}
              onChange={(event) => onField('wakeAt', event.currentTarget.value)}
            />
            <p className="payset-field-hint">{t('op.protection.wakeAt.hint')}</p>
          </div>
          <div className="payset-field">
            <label htmlFor="protection-shutdown-at">{t('op.protection.shutdownAt')}</label>
            <input
              id="protection-shutdown-at"
              type="time"
              value={form.shutdownAt}
              disabled={disabled}
              onChange={(event) => onField('shutdownAt', event.currentTarget.value)}
            />
            <p className="payset-field-hint">{t('op.protection.shutdownAt.hint')}</p>
          </div>

          <div className="payset-divider" />

          <div className="payset-field protect-list">
            <label htmlFor="protection-rules">{t('op.protection.rules')}</label>
            <textarea
              id="protection-rules"
              rows={5}
              maxLength={ProtectionProfileLimits.MaxClubRulesLength}
              placeholder={t('op.protection.rules.placeholder')}
              value={form.clubRules}
              disabled={disabled}
              onChange={(event) => onField('clubRules', event.currentTarget.value)}
            />
            <p className="payset-field-hint">{t('op.protection.rules.hint')}</p>
          </div>
        </SetupSection>
      </div>
    </ManagementScreen>
  );
}

const traceLabels = {
  steam: { name: 'op.protection.clear.steam', hint: 'op.protection.clear.steam.hint' },
  browsers: { name: 'op.protection.clear.browsers', hint: 'op.protection.clear.browsers.hint' },
  launchers: { name: 'op.protection.clear.launchers', hint: 'op.protection.clear.launchers.hint' },
  messengers: { name: 'op.protection.clear.messengers', hint: 'op.protection.clear.messengers.hint' }
} as const satisfies Record<(typeof sessionTraces)[number], { name: MessageKey; hint: MessageKey }>;

const afterActionLabels = {
  none: { name: 'op.protection.afterAction.none', hint: 'op.protection.afterAction.none.hint' },
  restart: { name: 'op.protection.afterAction.restart', hint: 'op.protection.afterAction.restart.hint' }
} as const satisfies Record<(typeof afterSessionActions)[number], { name: MessageKey; hint: MessageKey }>;

const signInLabels = {
  steam: { name: 'op.protection.keepSignIns.steam', hint: 'op.protection.keepSignIns.steam.hint' }
} as const satisfies Record<(typeof launcherSignIns)[number], { name: MessageKey; hint: MessageKey }>;

const playerSettingLabels = {
  mouse: { name: 'op.protection.playerSettings.mouse', hint: 'op.protection.playerSettings.mouse.hint' },
  sound: { name: 'op.protection.playerSettings.sound', hint: 'op.protection.playerSettings.sound.hint' },
  keyboard: { name: 'op.protection.playerSettings.keyboard', hint: 'op.protection.playerSettings.keyboard.hint' }
} as const satisfies Record<(typeof playerSettingGroups)[number], { name: MessageKey; hint: MessageKey }>;

function ListField({ id, label, hint, placeholder, value, disabled, onChange }: {
  id: string;
  label: string;
  hint: string;
  placeholder: string;
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <div className="payset-field protect-list">
      <label htmlFor={id}>{label}</label>
      <textarea
        id={id}
        rows={4}
        spellCheck={false}
        placeholder={placeholder}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.currentTarget.value)}
      />
      <p className="payset-field-hint">{hint}</p>
    </div>
  );
}
