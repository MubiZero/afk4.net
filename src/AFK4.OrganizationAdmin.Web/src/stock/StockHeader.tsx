import { useMemo, type ReactNode } from 'react';
import { useI18n } from '@afk4/i18n';
import { SectionHeader, useLoadable } from '@afk4/ui/react';
import { createAuthenticatedOperatorClients } from '../operatorHelpers';
import { Money } from '../operatorPrimitives';
import { hasAnyPermission, permissionNames } from '../operatorPermissions';
import { mapCatalogToStock, summarize } from './stockLevels';
import type { OperatorBackendContext } from '../operatorTypes';
import type { OperatorAuthSession } from '../authClient';

// Шапка раздела «Склад»: название, стоимость склада и вкладки — на любой вкладке. Счётчики «на
// исходе» и «нет в наличии» живут в фильтрах Остатков: в шапке они повторяли те же числа второй
// раз. Стоимость перечитывается при stockNonce — раздел бампает его после
// приёмки/инвентаризации/списания.
export function StockHeader({
  backend,
  currencyCode,
  session,
  stockNonce = 0,
  tabs,
}: {
  backend: OperatorBackendContext | null;
  currencyCode: string;
  session: OperatorAuthSession | null;
  stockNonce?: number;
  tabs?: ReactNode;
}) {
  const { t } = useI18n();
  const canView = hasAnyPermission(session, [permissionNames.viewInventory, permissionNames.manageInventoryStock]);

  const clients = useMemo(
    () => (backend && canView ? createAuthenticatedOperatorClients(backend.config, backend.session) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [backend?.config, backend?.session, canView]
  );

  // Без права или без сервера сводки нет, и шапка остаётся без счётчика; отказ ей тоже не мешает.
  const loaded = useLoadable(
    async (signal) => summarize(mapCatalogToStock(await createAuthenticatedOperatorClients(backend!.config, backend!.session, signal).pos.getCatalog(backend!.branchId))),
    [clients, backend?.branchId],
    { enabled: clients !== null && backend !== null && canView, quietDeps: [stockNonce] }
  );
  const summary = loaded.status === 'ready' ? loaded.data : null;

  return (
    <SectionHeader
      title={t('op.stock.title')}
      counts={summary ? [{
        label: t('op.stock.summary.totalValue'),
        value: summary.partial ? (
          // Себестоимость известна не у всех товаров на полке — сумма настоящая, но не по всему
          // складу; «≈» и подсказка говорят об этом рядом с цифрой, а не только в тексте, который
          // легко пролистать.
          <span className="op-stock-total-partial" title={t('op.stock.summary.totalValuePartialHint')}>
            ≈ <Money minorUnits={summary.totalValueMinorUnits} currencyCode={currencyCode} />
          </span>
        ) : <Money minorUnits={summary.totalValueMinorUnits} currencyCode={currencyCode} />
      }] : []}
      tabs={tabs}
    />
  );
}
