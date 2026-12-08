import { useState } from 'react';
import { Card, CardContent } from '@/components/ui/card';
import { Page } from '@/components/layout/Page';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { EmptyState } from '@/components/ui/states';
import { ConfirmDialog } from '@/components/shared/ConfirmDialog';
import { describeApiError } from '@/api/describeApiError';
import { useI18n } from '@/i18n/I18nProvider';
import { formatLocalWithPrefix } from '@afk4/formatting';
import type { MessageKey } from '@afk4/i18n';
import { PlatformApiError } from '@/api/platformTransport';
import type { NetworkPeopleApi } from '@/api/platformClients/people';
import type { NetworkPerson } from '@/api/types';
import { useToast } from '@afk4/ui/react';
import { ChangePhoneDialog } from './ChangePhoneDialog';

type Client = Pick<NetworkPeopleApi, 'lookupPerson' | 'banPerson' | 'liftBan' | 'changePhone'>;

/**
 * Сетевой запрет и смена номера потерявшему SIM — решения платформы о живом игроке, а не о клубе.
 *
 * Человека здесь находят по точному номеру и никак иначе: список людей сети — ровно то, чего в
 * панели платформы быть не должно. Клубное решение остаётся клубным: клуб закрывает у себя
 * карточку, и дальше его слово не идёт.
 */
export function PeopleScreen({ client, canBan, canChangePhone }: {
  client: Client;
  canBan: boolean;
  canChangePhone: boolean;
}) {
  const { t, formatDate } = useI18n();
  const toast = useToast();
  const [phone, setPhone] = useState('');
  const [person, setPerson] = useState<NetworkPerson | null>(null);
  const [searched, setSearched] = useState(false);
  const [pending, setPending] = useState(false);
  const [banning, setBanning] = useState(false);
  const [lifting, setLifting] = useState(false);
  const [changingPhone, setChangingPhone] = useState(false);

  async function find() {
    if (pending || phone.trim().length === 0) return;
    setPending(true);
    try {
      setPerson(await client.lookupPerson(phone.trim()));
    } catch (cause) {
      setPerson(null);
      // «Не нашли» — это ответ, а не сбой: экран говорит его сам, без красного тоста.
      if (!(cause instanceof PlatformApiError) || cause.status !== 404) {
        toast.error(describeError(cause, t));
      }
    } finally {
      setSearched(true);
      setPending(false);
    }
  }

  async function run(action: () => Promise<NetworkPerson>, successKey: MessageKey) {
    if (pending) return;
    setPending(true);
    try {
      setPerson(await action());
      toast.success(t(successKey));
      setBanning(false);
      setLifting(false);
    } catch (cause) {
      toast.error(describeError(cause, t));
    } finally {
      setPending(false);
    }
  }

  /** Отказ уходит в окно смены: занятый номер и сессию за ПК поправляют там же, не закрывая его. */
  async function changePhone(phoneNumber: string, reason: string) {
    setPending(true);
    try {
      setPerson(await client.changePhone(person!.platformPersonId, phoneNumber, reason));
      toast.success(t('platform.people.phone.toast'));
      setChangingPhone(false);
    } finally {
      setPending(false);
    }
  }

  return (
    <Page title={t('nav.platform.people')} width="form">
    <Card>
      <CardContent>
        <p className="mgmt-drawer-hint">{t('platform.people.description')}</p>

        <div className="mgmt-form">
          <label>
            {t('common.phoneNumber')}
            <Input
              value={phone}
              inputMode="tel"
              placeholder={t('account.phone.placeholder')}
              onChange={event => setPhone(event.target.value)}
              onKeyDown={event => { if (event.key === 'Enter') void find(); }}
            />
          </label>
          <Button disabled={pending || phone.trim().length === 0} onClick={() => void find()}>
            {t('platform.people.find')}
          </Button>
        </div>

        {person === null
          ? (searched ? <EmptyState message={t('platform.people.notFound')} next="formAbove" /> : null)
          : (
            <div className="mgmt-form">
              <p className="ui-num">{formatLocalWithPrefix(person.phoneNumber)}</p>
              <p>{person.displayName}</p>
              <p className="mgmt-drawer-hint">
                {t('platform.people.registeredAt', { date: formatDate(person.registeredAtUtc) })}
              </p>

              {canChangePhone ? (
                <Button variant="outline" disabled={pending} onClick={() => setChangingPhone(true)}>
                  {t('platform.people.phone.change')}
                </Button>
              ) : null}

              {person.networkBanAtUtc === null ? (
                <>
                  <Badge variant="success">{t('platform.people.allowed')}</Badge>
                  {canBan ? (
                    <Button variant="destructive" disabled={pending} onClick={() => setBanning(true)}>
                      {t('platform.people.ban')}
                    </Button>
                  ) : null}
                </>
              ) : (
                <>
                  <Badge variant="destructive">
                    {t('platform.people.banned', { date: formatDate(person.networkBanAtUtc) })}
                  </Badge>
                  {person.networkBanReason === null ? null : (
                    <p>{t('common.reason')}: {person.networkBanReason}</p>
                  )}
                  {canBan ? (
                    <Button variant="outline" disabled={pending} onClick={() => setLifting(true)}>
                      {t('platform.people.lift')}
                    </Button>
                  ) : null}
                </>
              )}
            </div>
          )}

        <ConfirmDialog
          open={banning && person !== null}
          title={t('platform.people.ban.title')}
          description={t('platform.people.ban.description')}
          reasonLabel={t('platform.people.ban.reason')}
          confirmLabel={t('platform.people.ban.confirm')}
          cancelLabel={t('common.cancel')}
          destructive
          pending={pending}
          onConfirm={reason => void run(
            () => client.banPerson(person!.platformPersonId, reason), 'platform.people.banned.toast')}
          onOpenChange={open => setBanning(open)}
        />

        <ConfirmDialog
          open={lifting && person !== null}
          title={t('platform.people.lift.title')}
          description={t('platform.people.lift.description')}
          confirmLabel={t('platform.people.lift.confirm')}
          cancelLabel={t('common.cancel')}
          pending={pending}
          onConfirm={() => void run(
            () => client.liftBan(person!.platformPersonId), 'platform.people.lifted.toast')}
          onOpenChange={open => setLifting(open)}
        />

        <ChangePhoneDialog
          open={changingPhone && person !== null}
          pending={pending}
          onConfirm={change => changePhone(change.phoneNumber, change.reason)}
          onOpenChange={open => setChangingPhone(open)}
        />
      </CardContent>
    </Card>
    </Page>
  );
}

/// Неверный номер — единственная беда, которую человек за панелью исправит прямо здесь, потому
/// она и названа своими словами. Остальное разбирает общий разбор ошибок: «нет прав», «нет
/// связи» и «сервер не ответил» чинятся по-разному, а одно «не получилось, повторите» звало
/// нажимать кнопку там, где повтор заведомо бесполезен.
function describeError(cause: unknown, t: (key: MessageKey) => string): string {
  if (cause instanceof PlatformApiError && cause.status === 400) {
    return t('platform.people.error.invalid');
  }

  return describeApiError(cause, t);
}
