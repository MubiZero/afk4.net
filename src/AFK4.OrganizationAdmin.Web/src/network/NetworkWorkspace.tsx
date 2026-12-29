import { useCallback, useState } from 'react';
import { hasUnsavedChanges } from '../unsavedChanges';
import { UnsavedChangesDialog } from '../UnsavedChangesDialog';
import { peekDestination, useDestinationIntent } from '../navigationIntent';
import type { JSX } from 'react';
import { useI18n } from '@afk4/i18n';
import { EmptyState } from '../operatorPrimitives';
import type { OperatorBackendContext } from '../operatorTypes';
import { allowedNetworkDestinations, type NetworkDestinationId } from './networkNav';
import { SectionNav } from '../management/SectionNav';
import { BranchesDestination } from './branches/BranchesDestination';
import { BillingDestination } from './billing/BillingDestination';
import { AdsDestination } from './ads/AdsDestination';
import { InstallDestination } from './install/InstallDestination';
import { UpdatesDestination } from './updates/UpdatesDestination';
import { JournalDestination } from './journal/JournalDestination';

// Каркас раздела «Сеть»: левый рейл разделов, доступных сессии (Филиалы/Подписка/Установка/
// Обновления/Журнал), + активный экран раздела справа — тот же паттерн, что ManagementWorkspace. В отличие
// от Управления здесь нет общей settings-domain загрузки на уровне хоста: каждый экран сам себе
// хозяин (наполняется в Task 5-8), поэтому lift-состояние (dirty/settingsLoadStatus) сюда не
// перенесено — эти данные никак не пересекаются между Филиалами/Подпиской/Установкой/Журналом.
export function NetworkWorkspace({ backend }: { backend: OperatorBackendContext | null }): JSX.Element {
  const { t } = useI18n();
  const session = backend?.session ?? null;
  const destinations = allowedNetworkDestinations(session);
  const [active, setActive] = useState<NetworkDestinationId | null>(() => {
    const requested = peekDestination('network');
    return destinations.find((item) => item.id === requested)?.id ?? destinations[0]?.id ?? null;
  });
  // Раздел с несохранённой правкой (окно обновлений, выбор ПК) не бросают молча.
  const [pending, setPending] = useState<NetworkDestinationId | null>(null);
  const requestSection = useCallback((target: NetworkDestinationId) => {
    if (hasUnsavedChanges()) setPending(target);
    else setActive(target);
  }, []);
  const openRequested = useCallback((destination: string) => {
    if (allowedNetworkDestinations(session).some((item) => item.id === destination)) requestSection(destination as NetworkDestinationId);
  }, [session, requestSection]);
  useDestinationIntent('network', openRequested);

  if (destinations.length === 0) {
    return (
      <main className="workspace-screen">
        <EmptyState title={t('op.network.noAccess')} next={{ kind: 'denied', hint: t('op.error.accessHint') }} />
      </main>
    );
  }

  // Сессия могла лишиться прав между рендерами — активный раздел мог перестать быть доступным.
  // Падаем на первый разрешённый вместо пустого экрана (см. тот же приём в ManagementWorkspace).
  const currentId: NetworkDestinationId = destinations.some((destination) => destination.id === active)
    ? (active as NetworkDestinationId)
    : destinations[0].id;

  function renderActive(): JSX.Element {
    switch (currentId) {
      case 'branches':
        return <BranchesDestination backend={backend} />;
      case 'billing':
        return <BillingDestination backend={backend} />;
      case 'ads':
        return <AdsDestination backend={backend} />;
      case 'install':
        return <InstallDestination backend={backend} />;
      case 'updates':
        return <UpdatesDestination backend={backend} />;
      case 'journal':
        return <JournalDestination backend={backend} />;
    }
  }

  return (
    <div className="management-layout">
      <SectionNav
        label={t('op.network.nav')}
        groups={[{ items: destinations.map((destination) => ({ id: destination.id, label: t(destination.labelKey), Icon: destination.Icon })) }]}
        current={currentId}
        onSelect={(target) => { if (target !== currentId) requestSection(target); }}
      />

      <div className="management-active-pane">
        {renderActive()}
        {pending !== null && (
          <UnsavedChangesDialog onLeave={() => { setActive(pending); setPending(null); }} onStay={() => setPending(null)} />
        )}
      </div>
    </div>
  );
}
