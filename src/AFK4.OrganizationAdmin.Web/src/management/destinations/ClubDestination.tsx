import { useEffect, useState } from 'react';
import { useFormErrors } from '../../useFormErrors';
import { useLoadable } from '@afk4/ui/react';
import { useAdoptLoaded } from '../../useAdoptLoaded';
import { useI18n } from '@afk4/i18n';
import { ManagementScreen, type SaveState } from '../ManagementScreen';
import { ClubProfileFields, ClubProfileSkeleton, type ClubBrandForm, type ClubProfileForm } from '../../settings/club/ClubProfileFields';
import { ClubPlayerPreview } from '../../settings/club/ClubPlayerPreview';
import { normalizeWorkingHours } from '../../settings/club/workingHours';
import { mapProfileToForm, buildUpdateBranchProfileRequest } from '../../settings/club/branchProfileRequest';
import { projectOperatorError, } from '../../apiErrors';
import {
  createAuthenticatedOperatorClients,
  emptyFeedback
} from '../../operatorHelpers';
import { useFeedbackToasts } from '../../useFeedbackToasts';
import type { BranchProfileDto } from '../../api/clients/settings';
import type { Feedback } from '../../operatorTypes';
import type { DestinationProps } from './types';

const emptyForm: ClubProfileForm = {
  name: 'AFK4', city: 'Dushanbe', description: '', address: '', phone: '', telegram: '', website: '', instagram: '',
  logoUrl: null, logoMediaId: null, coverImageUrl: null, coverMediaId: null, photos: [], latitude: '', longitude: '',
  timeZone: 'Asia/Dushanbe', locale: 'ru', workingHours: normalizeWorkingHours(null)
};

const emptyBrand: ClubBrandForm = { logoUrl: null, accentColor: null };

// Клуб: полный профиль филиала (лицо игрока + контакты + часы + настройки). Название — человекочитаемое,
// НИКОГДА не UUID. Гейт раздела — manageBranchSettings (managementNav); эндпоинт profile — то же право.
export function ClubDestination({ backend, currencyCode, onDirtyChange }: DestinationProps) {
  const { t } = useI18n();
  const [form, setForm] = useState<ClubProfileForm>(emptyForm);
  // Снимок последнего загруженного/сохранённого профиля — база для «Отменить».
  const [baseline, setBaseline] = useState<ClubProfileForm>(emptyForm);
  const [brand, setBrand] = useState<ClubBrandForm>(emptyBrand);
  const [brandBaseline, setBrandBaseline] = useState<ClubBrandForm>(emptyBrand);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>(emptyFeedback);
  // Форма показывается только над загруженным профилем. Сохранение пишет профиль целиком, и
  // форма над умолчаниями («AFK4», «Dushanbe», пустые адрес и фото) проходила проверку
  // обязательных полей: поправил телефон при сбое сети — и затёр клубу название, адрес и часы.
  useFeedbackToasts(feedback);
  const errors = useFormErrors<'name' | 'city'>();

  // Профиль филиала и оформление сети приходят разными запросами, но на экране это одна
  // страница клуба: показывать её без бренда значило бы открыть форму пустой и затереть
  // выбранное в мастере установки.
  const loaded = useLoadable(
    async (signal) => {
      const clients = createAuthenticatedOperatorClients(backend!.config, backend!.session, signal);
      const [profile, branding] = await Promise.all([
        clients.settings.getBranchProfile(backend!.branchId),
        clients.branding.getBranding()
      ]);
      return { profile, branding };
    },
    [backend?.branchId, backend?.config.platformBaseUrl, backend?.session.accessToken],
    { enabled: backend !== null, projectError: (error) => projectOperatorError(error, t) }
  );
  const load = { state: loaded.status, failure: loaded.status === 'error' ? loaded.error : undefined };
  useAdoptLoaded(loaded.status === 'ready' ? loaded.data : null, ({ profile, branding }) => {
    const mapped = mapProfileToForm(profile);
    const loadedBrand: ClubBrandForm = { logoUrl: branding.logoUrl, accentColor: branding.accentColor };
    setForm(mapped);
    setBaseline(mapped);
    setBrand(loadedBrand);
    setBrandBaseline(loadedBrand);
    setDirty(false);
  });

  useEffect(() => { onDirtyChange?.(dirty); }, [dirty, onDirtyChange]);

  const onField = <K extends keyof ClubProfileForm>(key: K, value: ClubProfileForm[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    setDirty(true);
    setSaved(false);
  };

  const onBrandField = <K extends keyof ClubBrandForm>(key: K, value: ClubBrandForm[K]) => {
    setBrand((prev) => ({ ...prev, [key]: value }));
    setDirty(true);
    setSaved(false);
  };

  const save = async () => {
    if (backend === null) return;
    if (!errors.check({
      name: !form.name.trim() && t('op.form.required'),
      city: !form.city.trim() && t('op.form.required')
    })) {
      setFeedback(emptyFeedback);
      return;
    }
    setSaving(true);
    setFeedback({ label: t('op.settings.profile.feedbackLabel'), state: 'pending' });
    try {
      const clients = createAuthenticatedOperatorClients(backend.config, backend.session);
      const request = buildUpdateBranchProfileRequest(backend.session.organizationId, form);
      const profile: BranchProfileDto = await clients.settings.updateBranchProfile(backend.branchId, request);
      // Оформление сети трогаем, только если его меняли: лишний PATCH писал бы в журнал клуба
      // событие про бренд каждый раз, когда правят телефон филиала.
      const brandChanged = brand.logoUrl !== brandBaseline.logoUrl || brand.accentColor !== brandBaseline.accentColor;
      const savedBrand = brandChanged ? await clients.branding.updateBranding(brand) : null;
      const nextBrand: ClubBrandForm = savedBrand === null
        ? brand
        : { logoUrl: savedBrand.logoUrl, accentColor: savedBrand.accentColor };
      const mapped = mapProfileToForm(profile);
      setForm(mapped);
      setBaseline(mapped);
      setBrand(nextBrand);
      setBrandBaseline(nextBrand);
      setDirty(false);
      setSaved(true);
      setFeedback({ label: t('op.settings.profile.feedbackLabel'), state: 'confirmed', result: t('op.result.saved') });
    } catch (error) {
      setFeedback({ label: t('op.settings.profile.feedbackLabel'), state: 'failed', detail: projectOperatorError(error, t).detail });
    } finally {
      setSaving(false);
    }
  };

  const discard = () => {
    setForm(baseline);
    setBrand(brandBaseline);
    setDirty(false);
    setSaved(false);
    setFeedback(emptyFeedback);
  };

  const saveState: SaveState = saving ? 'saving' : dirty ? 'dirty' : saved ? 'saved' : 'clean';

  return (
    <ManagementScreen
      title={t('op.management.dest.club')}
      contentWidth="wide"
      state={backend === null ? 'ready' : load.state}
      skeleton={<ClubProfileSkeleton />}
      failure={load.failure}
      onRetry={loaded.retry}
      save={{ state: saveState, onSave: () => void save(), onDiscard: discard, disabled: backend === null || load.state !== 'ready' }}
    >
      <div className="club-profile-layout">
        {backend !== null && (
          <ClubProfileFields
            errors={errors}
            form={form}
            brand={brand}
            currencyCode={currencyCode}
            backend={backend}
            disabled={saving}
            onField={onField}
            onBrandField={onBrandField}
            preview={<ClubPlayerPreview form={form} />}
          />
        )}
      </div>
    </ManagementScreen>
  );
}
