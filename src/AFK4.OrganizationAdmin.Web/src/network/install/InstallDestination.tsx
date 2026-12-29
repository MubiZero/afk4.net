import { useMemo } from 'react';
import type { JSX } from 'react';
import { useI18n } from '@afk4/i18n';
import { useLoadable } from '@afk4/ui/react';
import { ManagementScreen } from '../../management/ManagementScreen';
import { createAuthenticatedOperatorClients } from '../../operatorHelpers';
import type { OperatorBackendContext } from '../../operatorTypes';
import { getInstallerUrl } from './installModel';
import { InstallCodesSection } from './InstallCodesSection';

const NO_BRANCHES: { branchId: string; name: string }[] = [];

// Гайд по установке нового ПК: ссылка на дистрибутив (когда задана в конфиге релиза), пошаговый
// флоу Мастера — для одного ПК, и код тихой установки — для зала, который ставят разом скриптом.
const DOWNLOAD_PAGE_URL = 'https://afk4.net/download.html';

export function InstallDestination({ backend }: { backend: OperatorBackendContext | null }): JSX.Element {
  const { t } = useI18n();
  const installerUrl = backend === null ? null : getInstallerUrl(backend.config);

  const clients = useMemo(
    () => (backend === null ? null : createAuthenticatedOperatorClients(backend.config, backend.session)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [backend?.config.platformBaseUrl, backend?.session.accessToken]
  );

  const ownBranchIds = backend?.session.branchIds ?? [];
  // Список всех филиалов сети — право владельца. Техник и управляющий выдают код своим филиалам:
  // их id — в сессии, имена — в профиле филиала (как у переключателя филиалов). Раньше отказ
  // проглатывался, и экран писал «Филиалы не найдены» тому, кому сервер выдачу кода разрешает.
  // Без списка филиалов код выдать некуда, но гайд по мастеру от этого не ломается.
  const loaded = useLoadable(
    (signal) => {
      const scoped = createAuthenticatedOperatorClients(backend!.config, backend!.session, signal);
      return scoped.orgBranches.getOwnerBranches().catch(() => Promise.all(ownBranchIds.map(async (branchId) => {
        try {
          const profile = await scoped.settings.getBranchProfile(branchId);
          return { branchId, name: typeof profile.name === 'string' && profile.name ? profile.name : branchId };
        } catch {
          return { branchId, name: branchId };
        }
      })));
    },
    [clients, ownBranchIds.join(',')],
    { enabled: clients !== null }
  );
  const branches = loaded.status === 'ready' ? loaded.data : NO_BRANCHES;

  const steps = [
    t('op.network.install.step.run'),
    t('op.network.install.step.signIn'),
    t('op.network.install.step.branch'),
    t('op.network.install.step.role'),
    t('op.network.install.step.name'),
    t('op.network.install.step.done')
  ];

  return (
    <ManagementScreen title={t('op.network.dest.install')} contentWidth="full">
      <section className="management-panel network-install-get">
        <h3>{t('op.network.install.get.title')}</h3>
        {/* Без ссылки абзац ниже говорит то же самое: два раза «скачайте» не пишем. */}
        {installerUrl !== null && <p>{t('op.network.install.get.lead')}</p>}
        {installerUrl !== null ? (
          <a className="ui-btn ui-btn--primary" href={installerUrl} download>
            {t('op.network.install.download')}
          </a>
        ) : (
          <>
            {/* Адрес пишем текстом: установщик нужен на другом ПК, а окно Панели в Windows внешние ссылки не открывает. */}
            <p className="network-install-nolink">{t('op.network.install.noUrl')}</p>
            {backend?.config.shellMode === 'web' && (
              <a className="ui-btn ui-btn--primary" href={DOWNLOAD_PAGE_URL} target="_blank" rel="noreferrer">
                {t('op.network.install.openDownloadPage')}
              </a>
            )}
          </>
        )}
      </section>

      <section className="management-panel network-install-steps">
        <h3>{t('op.network.install.steps.title')}</h3>
        <ol className="network-install-step-list">
          {steps.map((step, i) => (
            <li key={i}>{step}</li>
          ))}
        </ol>
      </section>

      {/* Установка скриптом на весь зал — работа техника. Владельцу хватает мастера выше,
          поэтому раздел свёрнут и подписан, для кого он. */}
      <details className="management-panel network-install-tech">
        <summary>{t('op.network.install.tech.summary')}</summary>
        <InstallCodesSection
          clients={clients}
          branches={branches}
          preferredBranchId={backend?.branchId ?? null}
          installerUrl={installerUrl}
        />
      </details>
    </ManagementScreen>
  );
}
