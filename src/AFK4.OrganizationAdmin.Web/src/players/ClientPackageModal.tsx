import { useI18n } from '@afk4/i18n';
import { PartialLoadFailure } from '../operatorPrimitives';
import { PackagePurchasePanel, PackagePurchaseSkeleton } from '../PackagePurchasePanel';
import { DeferredSkeleton } from '../LoadingSkeleton';
import { createAuthenticatedOperatorClients } from '../operatorHelpers';
import { projectOperatorError } from '../apiErrors';
import { side } from '../partialLoad';
import type { PackageOptionDto, PlayerPackageDto } from '../operatorApiClients';
import type { PlayerClientItem } from '../operatorHelpers';
import type { OperatorBackendContext } from '../operatorTypes';
import { Dialog, useLoadable } from '@afk4/ui/react';

/**
 * Продажа пакета прямо из карточки клиента.
 *
 * Пакеты в карточке были только для просмотра, а продавались в Кассе — где того же человека
 * приходилось искать заново. Один визит гостя превращался в два поиска одной карточки на двух
 * экранах, и на втором легко выбрать тёзку.
 */
export function ClientPackageModal({ backend, player, onClose, onPurchased }: {
  backend: OperatorBackendContext;
  player: PlayerClientItem & { playerAccountId: string };
  onClose: () => void;
  onPurchased: (result: PlayerPackageDto) => void | Promise<void>;
}) {
  const { t } = useI18n();
  // Смена нужна так же, как в Кассе: пакет — это продажа, она идёт в открытую смену. Её отказ
  // раньше молча читался как «смены нет», и при открытой смене кассир видел «откройте смену».
  // Теперь пакеты остаются, продажа ждёт, а причина называется рядом. Оба запроса побочные
  // друг другу, поэтому загрузка не падает целиком: каждый отказ едет в своих данных.
  const loaded = useLoadable(
    async () => {
      const clients = createAuthenticatedOperatorClients(backend.config, backend.session);
      const [options, shift] = await Promise.all([
        side(clients.settings.getPackageOptions(backend.branchId)),
        side(clients.shifts.getCurrentShift(backend.branchId))
      ]);
      return { options, shift };
    },
    [backend.branchId, backend.config, backend.session]
  );
  const data = loaded.status === 'ready' ? loaded.data : null;
  const options = data === null ? null : data.options.ok ? data.options.value : [];
  const error = data?.options.ok === false ? projectOperatorError(data.options.failure, t).detail : null;
  const shiftOpen = data?.shift.ok === true ? data.shift.value !== null : null;
  const shiftError = data?.shift.ok === false ? projectOperatorError(data.shift.failure, t) : null;

  const retryShift = async () => {
    if (data === null) return;
    const shift = await side(createAuthenticatedOperatorClients(backend.config, backend.session).shifts.getCurrentShift(backend.branchId));
    loaded.apply({ options: data.options, shift });
  };

  return (
    <Dialog
      title={t('op.players.packages.sellTitle')}
      subtitle={player.name}
      onClose={onClose}
    >
      {error !== null && <p role="alert">{error}</p>}
      {shiftError !== null && (
        <PartialLoadFailure text={t('op.players.packages.shiftFailed', { reason: shiftError.detail })} failure={shiftError} onRetry={retryShift} />
      )}
      {options === null ? (
        <DeferredSkeleton><PackagePurchaseSkeleton /></DeferredSkeleton>
      ) : options.length === 0 && error === null ? (
        <p>{t('op.players.packages.noOptions')}</p>
      ) : (
        <PackagePurchasePanel
          backend={backend}
          player={player}
          options={options}
          shiftOpen={shiftOpen}
          onPurchased={onPurchased}
        />
      )}
    </Dialog>
  );
}
