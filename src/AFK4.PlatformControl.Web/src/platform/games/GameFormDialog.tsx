import { useRef, useState } from 'react';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Field, Select, Alert, Dialog } from '@afk4/ui/react';
import { Switch } from '@afk4/ui/react';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/i18n/I18nProvider';
import { useFieldErrors } from '../useFieldErrors';
import {
  LAUNCH_KINDS,
  ageOptions,
  describeInGameAccess,
  describeLaunchKind,
  formatAgeMark,
  inGameAccessOptions,
  inGameAccessWarningKey,
  isHttpsUrl,
  launchTargetHintKey,
  launchTargetLabelKey,
  validateGameForm,
  type GameForm,
  type GameFormField
} from './gamesModel';
import type { ImageResult } from '../mediaErrors';

interface Props {
  mode: 'create' | 'edit';
  form: GameForm;
  pending: boolean;
  /** Отказ сервера, уже переведённый в человеческую фразу. */
  error: string | null;
  onChange: (form: GameForm) => void;
  onSubmit: () => void;
  onClose: () => void;
  /** Картинка магазина Steam по номеру приложения. */
  onSteamCover: (steamAppId: string) => Promise<ImageResult>;
  /** Своя картинка в хранилище платформы. */
  onUploadCover: (file: File) => Promise<ImageResult>;
}

// Порядок полей в форме — он же порядок, в котором фокус уходит к первой ошибке.
const FIELD_IDS: Record<GameFormField, string> = {
  name: 'game-name',
  description: 'game-description',
  genre: 'game-genre',
  launchTarget: 'game-launch-target',
  coverUrl: 'game-cover'
};

export function GameFormDialog({ mode, form, pending, error, onChange, onSubmit, onClose, onSteamCover, onUploadCover }: Props) {
  const { t } = useI18n();
  const [brokenCover, setBrokenCover] = useState<string | null>(null);
  const [coverBusy, setCoverBusy] = useState(false);
  const [coverError, setCoverError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const { errorOf, controlProps, readyToSubmit } = useFieldErrors(validateGameForm(form), FIELD_IDS);

  function submit() {
    if (pending) return;
    if (!readyToSubmit()) return;
    onSubmit();
  }

  const coverUrl = form.coverUrl.trim();
  const accessWarning = inGameAccessWarningKey(form);
  const showCover = isHttpsUrl(coverUrl);
  const steamAppId = form.launchKind === 'steam' && /^\d{1,10}$/.test(form.launchTarget.trim()) ? form.launchTarget.trim() : null;

  // Картинку ставим в поле только после ответа сервера: адрес — уже в нашем хранилище.
  async function fetchCover(load: () => Promise<ImageResult>) {
    setCoverBusy(true);
    setCoverError(null);
    const result = await load();
    setCoverBusy(false);
    if (result.url !== undefined) onChange({ ...form, coverUrl: result.url });
    else setCoverError(result.error);
  }

  return (
    <Dialog
      open
      title={mode === 'create' ? t('platform.games.form.createTitle') : t('platform.games.form.editTitle')}
      onClose={onClose}
      footer={
        <>
          <Button variant="outline" disabled={pending} onClick={onClose}>{t('common.cancel')}</Button>
          <Button disabled={pending} onClick={submit}>{t('common.save')}</Button>
        </>
      }
    >
      <div className="mgmt-form">
        {error ? <Alert spaced icon>{error}</Alert> : null}

        <Field label={t('common.title')} htmlFor={FIELD_IDS.name} error={errorOf('name')}>
          <Input {...controlProps('name')} value={form.name} onChange={event => onChange({ ...form, name: event.target.value })} />
        </Field>

        <Field label={t('common.description')} htmlFor={FIELD_IDS.description} error={errorOf('description')}>
          <Textarea
            {...controlProps('description')}
            rows={3}
            value={form.description}
            onChange={event => onChange({ ...form, description: event.target.value })}
          />
        </Field>

        <div className="mgmt-form-grid">
          <Field label={t('common.genre')} htmlFor={FIELD_IDS.genre} error={errorOf('genre')}>
            <Input {...controlProps('genre')} value={form.genre} onChange={event => onChange({ ...form, genre: event.target.value })} />
          </Field>
          <Field label={t('platform.games.field.age')} htmlFor="game-age">
            <Select
              id="game-age"
              value={form.minAge}
              onChange={minAge => onChange({ ...form, minAge })}
              options={[
                { value: '', label: t('platform.games.field.ageNone') },
                ...ageOptions(form.minAge).map(age => ({ value: String(age), label: formatAgeMark(age) ?? String(age) }))
              ]}
            />
          </Field>
        </div>
        <p className="mgmt-drawer-hint">{t('platform.games.field.ageHint')}</p>

        <Field label={t('platform.games.field.launchKind')} htmlFor="game-launch-kind" hint={t('platform.games.field.launchKindHint')}>
          <Select
            id="game-launch-kind"
            value={form.launchKind}
            onChange={launchKind => onChange({ ...form, launchKind: launchKind as GameForm['launchKind'] })}
            options={LAUNCH_KINDS.map(kind => ({ value: kind, label: describeLaunchKind(kind, t) }))}
          />
        </Field>

        <Field
          label={t(launchTargetLabelKey(form.launchKind))}
          htmlFor={FIELD_IDS.launchTarget}
          hint={t(launchTargetHintKey(form.launchKind))}
          error={errorOf('launchTarget')}
        >
          <Input
            {...controlProps('launchTarget')}
            className="pc-mono"
            spellCheck={false}
            autoComplete="off"
            value={form.launchTarget}
            onChange={event => onChange({ ...form, launchTarget: event.target.value })}
          />
        </Field>

        <Field label={t('platform.games.field.cover')} htmlFor={FIELD_IDS.coverUrl} hint={t('platform.games.field.coverHint')} error={errorOf('coverUrl')}>
          <Input
            {...controlProps('coverUrl')}
            type="url"
            inputMode="url"
            placeholder="https://"
            spellCheck={false}
            value={form.coverUrl}
            onChange={event => onChange({ ...form, coverUrl: event.target.value })}
          />
        </Field>
        <div className="pc-cover-actions">
          {steamAppId !== null ? (
            <Button variant="outline" size="sm" disabled={pending || coverBusy} onClick={() => void fetchCover(() => onSteamCover(steamAppId))}>
              {t('platform.games.cover.fromSteam')}
            </Button>
          ) : null}
          <Button variant="outline" size="sm" disabled={pending || coverBusy} onClick={() => fileInput.current?.click()}>
            {t('platform.media.upload')}
          </Button>
          <input
            ref={fileInput}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            hidden
            aria-label={t('platform.media.upload')}
            onChange={event => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = '';
              if (file) void fetchCover(() => onUploadCover(file));
            }}
          />
          {coverBusy ? <span className="mgmt-drawer-hint">{t('platform.media.loading')}</span> : null}
        </div>
        {coverError !== null ? <p className="ui-field-error" role="alert">{coverError}</p> : null}
        {showCover && brokenCover !== coverUrl ? (
          <img
            className="pc-game-cover-preview"
            src={coverUrl}
            alt={t('platform.games.field.coverPreview')}
            onError={() => setBrokenCover(coverUrl)}
          />
        ) : null}
        {showCover && brokenCover === coverUrl ? <p className="ui-field-error">{t('platform.games.field.coverBroken')}</p> : null}

        {/* §5 дизайна пути игрока: клубы берут оба поля у игры каталога и могут переопределить у себя. */}
        <label className="pc-check-row">
          <Switch checked={form.hasAntiCheat} onCheckedChange={checked => onChange({ ...form, hasAntiCheat: checked })} />
          {t('platform.games.field.antiCheat')}
        </label>
        <p className="mgmt-drawer-hint">{t('platform.games.field.antiCheatHint')}</p>

        <Field label={t('platform.games.field.inGameAccess')} htmlFor="game-in-game-access" hint={t('platform.games.field.inGameAccessHint')}>
          <Select
            id="game-in-game-access"
            value={form.inGameAccess}
            onChange={inGameAccess => onChange({ ...form, inGameAccess })}
            options={inGameAccessOptions(form.inGameAccess).map(mode => ({ value: mode, label: describeInGameAccess(mode, t) }))}
          />
        </Field>
        {accessWarning !== null ? <p className="mgmt-drawer-hint">{t(accessWarning)}</p> : null}

        <label className="pc-check-row">
          <Switch checked={form.isPublished} onCheckedChange={checked => onChange({ ...form, isPublished: checked })} />
          {t('common.publish')}
        </label>
        <p className="mgmt-drawer-hint">{t('platform.games.field.publishHint')}</p>
      </div>
    </Dialog>
  );
}
