import { useState } from 'react';
import { Select, Button } from '@afk4/ui/react';
import { useI18n } from '@afk4/i18n';
import type { PackageOptionDto, PlayerPackageDto } from './operatorApiClients';
import type { OperatorBackendContext } from './operatorTypes';
import type { PlayerClientItem } from './operatorHelpers';
import { createAuthenticatedOperatorClients, formatMinorUnits } from './operatorHelpers';
import { hasPermission, permissionNames } from './operatorPermissions';
import { retryKeys } from './unsettledKeys';
import { projectOperatorError } from './apiErrors';
import { SkeletonControl } from './LoadingSkeleton';
import { formatDuration } from '@afk4/formatting';
import { packageHoursLabel } from './players/playersModel';

type PurchasePackage = ReturnType<typeof createAuthenticatedOperatorClients>['players']['purchasePackage'];

export function PackagePurchasePanel({ backend, player, options, shiftOpen, onPurchased, purchasePackage }: {
  backend: OperatorBackendContext;
  player: PlayerClientItem & { playerAccountId: string };
  options: PackageOptionDto[];
  // null — неизвестно: запрос смены не ответил. Тогда продавать нельзя, но и говорить
  // «откройте смену» тоже нельзя — причину называет тот, кто спрашивал.
  shiftOpen: boolean | null;
  onPurchased: (result: PlayerPackageDto) => void | Promise<void>;
  purchasePackage?: PurchasePackage;
}) {
  const { t } = useI18n();
  const [selectedId, setSelectedId] = useState(options[0]?.packageDefinitionId ?? '');
  const [busy, setBusy] = useState(false);
  const [errorDetail, setErrorDetail] = useState<string | null>(null);
  const [purchasedName, setPurchasedName] = useState<string | null>(null);
  const [refreshFailure, setRefreshFailure] = useState<string | null>(null);
  const selected = options.find((option) => option.packageDefinitionId === selectedId) ?? options[0] ?? null;
  // Что именно покупают: сколько времени, в какие часы и до какого срока. Без этого ночной пакет
  // продавали, не зная часов, и объяснялись с гостем после оплаты.
  const hours = selected === null ? null : packageHoursLabel(selected);
  const terms = selected === null ? '' : [
    formatDuration((selected.includedSeconds + selected.bonusSeconds) / 60, t),
    hours === null ? null : t('op.players.packages.hours', { hours }),
    selected.expiresAfterDays > 0 ? t('op.pos.packages.validDays', { count: selected.expiresAfterDays }) : null
  ].filter(Boolean).join(' · ');
  const allowed = shiftOpen === true && player.isActive && selected !== null && hasPermission(backend.session, permissionNames.purchasePackage);

  const submit = async () => {
    if (!allowed || selected === null || busy) return;
    setBusy(true);
    setErrorDetail(null);
    setPurchasedName(null);
    setRefreshFailure(null);
    let result: PlayerPackageDto;
    try {
      const call = purchasePackage ?? createAuthenticatedOperatorClients(backend.config, backend.session).players.purchasePackage;
      // Ключ держится, пока исход неизвестен, и привязан к выбранному пакету: сменил пакет после
      // обрыва — это другая покупка, а не повтор с чужим ключом.
      const purchase = { organizationId: backend.session.organizationId, packageDefinitionId: selected.packageDefinitionId };
      result = await retryKeys.send('package-purchase', [player.playerAccountId, purchase], (idempotencyKey) =>
        call(player.playerAccountId, { ...purchase, idempotencyKey }));
    } catch (error) {
      setErrorDetail(projectOperatorError(error, t).detail);
      setBusy(false);
      return;
    }
    // Покупка прошла, деньги списаны. Всё, что дальше, — обновление экрана, и его отказ не должен
    // выглядеть отказом покупки: ключ попытки уже сброшен, и кассир, поверив красной строке,
    // купил бы пакет второй раз.
    setPurchasedName(result.name);
    try {
      await onPurchased(result);
    } catch (error) {
      setRefreshFailure(projectOperatorError(error, t).detail);
    } finally {
      setBusy(false);
    }
  };

  return <section className="pos-package-purchase">
    <strong>{t('op.pos.packages.title')}</strong>
    <Select
      aria-label={t('op.pos.packages.selectLabel')}
      value={selected?.packageDefinitionId ?? ''}
      disabled={busy || options.length === 0}
      onChange={setSelectedId}
      options={options.map((option) => ({
        value: option.packageDefinitionId,
        label: [option.name, formatMinorUnits(option.priceMinorUnits, option.currencyCode), packageHoursLabel(option)].filter(Boolean).join(' · ')
      }))}
    />
    {selected !== null && <p className="ui-field-hint">{terms}</p>}
    {shiftOpen === false && <p>{t('op.pos.packages.shiftRequired')}</p>}
    {errorDetail && <p role="alert">{errorDetail}</p>}
    {purchasedName !== null && <p role="status">{refreshFailure === null
      ? t('op.pos.packages.purchased', { name: purchasedName })
      : t('op.pos.packages.purchasedRefreshFailed', { name: purchasedName, reason: refreshFailure })}</p>}
    <Button variant="primary" disabled={!allowed || busy} onClick={() => void submit()}>{t('op.pos.packages.purchase')}</Button>
  </section>;
}

// Та же панель, пока варианты пакетов в пути: заголовок от ответа не зависит и стоит настоящим
// текстом, выбор пакета и кнопка покупки — полосами высоты контрола, в той же строке, что и
// настоящая панель (.pos-package-purchase в 11-pos.css).
export function PackagePurchaseSkeleton() {
  const { t } = useI18n();
  return (
    <section className="pos-package-purchase" data-skeleton="form" aria-hidden="true">
      <strong>{t('op.pos.packages.title')}</strong>
      <SkeletonControl width="8rem" size="sm" />
      <SkeletonControl width="6rem" />
    </section>
  );
}
