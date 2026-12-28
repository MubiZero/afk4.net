import { formatDuration } from '@afk4/formatting';
import { activeLocaleTag } from '@afk4/i18n';
import type { MessageKey } from '@/i18n/I18nProvider';
import type { PulseAlert, PulseClub, PulseOrganization } from '@/api/types';

export type PulseView = 'now' | 'all' | 'debt';
export type PulseDensity = 'roomy' | 'dense';

const ALERT_KIND_KEY: Record<string, MessageKey> = {
  agent_silent: 'platform.clubs.alert.kind.agentSilent',
  shift_not_closed: 'platform.clubs.alert.kind.shiftNotClosed',
  payment_overdue: 'platform.clubs.alert.kind.paymentOverdue',
  rollout_failed: 'platform.clubs.alert.kind.rolloutFailed',
  club_suspended: 'platform.clubs.alert.kind.clubSuspended',
  club_leaving: 'platform.clubs.alert.kind.clubLeaving'
};

/** The translated label for an alert badge — the only alert text every screen must show;
 * never the raw backend string. Shared by the network pulse row and the organization's
 * clubs tab so both surfaces agree instead of one falling back to un-localized copy. */
export function alertLabel(alert: PulseAlert): MessageKey {
  return ALERT_KIND_KEY[alert.kind] ?? 'platform.clubs.alert.kind.other';
}

type Translate = (key: MessageKey, values?: Record<string, string | number>) => string;

/**
 * Localized, parameterized detail text for an alert's tooltip — built client-side from
 * `detailValue` and the alert kind, never from a raw backend string. `detailValue`'s unit
 * depends on the kind: elapsed minutes for `agent_silent`/`shift_not_closed`, a count of
 * devices for `rollout_failed`. `payment_overdue` and a manually-flagged `rollout_failed`
 * with no device reports yet carry no extra detail beyond their label.
 */
export function alertDetailText(alert: PulseAlert, t: Translate): string | undefined {
  if (alert.kind === 'agent_silent') {
    return alert.detailValue === null
      ? t('platform.clubs.alert.detail.agentSilentNever')
      : t('platform.clubs.alert.detail.agentSilentMinutesAgo', { duration: formatDuration(alert.detailValue, t) });
  }
  if (alert.kind === 'shift_not_closed' && alert.detailValue !== null) {
    return t('platform.clubs.alert.detail.shiftOpenHours', { duration: formatDuration(alert.detailValue, t) });
  }
  if (alert.kind === 'rollout_failed' && alert.detailValue !== null) {
    return t('platform.clubs.alert.detail.rolloutFailedDeviceCount', { count: alert.detailValue });
  }
  return undefined;
}

/** Один цвет на уровень тревоги — во всех экранах. Строка клуба красила «внимание» жёлтым, а
 * карточка филиала — серым: одна и та же тревога выглядела на соседних экранах по-разному. */
// Уровень приходит с сервера строкой: незнакомый уровень не падает, а остаётся без цвета и ранга 0.
export const ALERT_BADGE: Record<string, 'secondary' | 'warning' | 'destructive'> = {
  normal: 'secondary',
  attention: 'warning',
  critical: 'destructive'
};

const RANK: Record<string, number> = { normal: 0, attention: 1, critical: 2 };

export function alertRank(level: string): number {
  return RANK[level] ?? 0;
}

/** Сколько клубов ждут человека: у кого есть хоть одна тревога (нет связи, смена не закрыта,
 * просрочен платёж, обновление не встало). Это первая строка утра — «2 из 14 требуют внимания»,
 * — и считается она так же, как вид «Сейчас» поднимает клубы наверх. */
export function countNeedingAttention(organizations: readonly PulseOrganization[]): number {
  return organizations.filter(organization => organization.alertLevel !== 'normal').length;
}

export function resolveDensity(clientCount: number): PulseDensity {
  return clientCount > 5 ? 'dense' : 'roomy';
}

export function selectView(
  organizations: readonly PulseOrganization[],
  view: PulseView
): PulseOrganization[] {
  const byName = (left: PulseOrganization, right: PulseOrganization) =>
    left.name.localeCompare(right.name, activeLocaleTag());

  if (view === 'all') {
    return [...organizations].sort(byName);
  }

  if (view === 'debt') {
    return organizations
      .filter(item => item.outstandingMinorUnits > 0)
      .sort((left, right) => right.outstandingMinorUnits - left.outstandingMinorUnits);
  }

  return [...organizations].sort((left, right) => {
    const delta = alertRank(right.alertLevel) - alertRank(left.alertLevel);
    return delta !== 0 ? delta : byName(left, right);
  });
}

export interface ClubOccupancy {
  devicesOnline: number;
  devicesTotal: number;
  seatsOccupied: number;
  seatsTotal: number;
}

/** Sums per-club device/seat counters into one occupancy figure for the network row. */
export function aggregateOccupancy(clubs: readonly PulseClub[]): ClubOccupancy {
  return clubs.reduce<ClubOccupancy>(
    (acc, club) => ({
      devicesOnline: acc.devicesOnline + club.devicesOnline,
      devicesTotal: acc.devicesTotal + club.devicesTotal,
      seatsOccupied: acc.seatsOccupied + club.seatsOccupied,
      seatsTotal: acc.seatsTotal + club.seatsTotal
    }),
    { devicesOnline: 0, devicesTotal: 0, seatsOccupied: 0, seatsTotal: 0 }
  );
}

export type ClubAlertSummary =
  | { kind: 'silent'; affected: number; total: number }
  | { kind: 'attention'; affected: number; total: number };

/**
 * Picks the concrete story behind a network-level alert: how many of its clubs are
 * silent (no agent heartbeat) versus how many merely carry some other flagged issue.
 * `agent_silent` is called out by name because it is the dominant, most actionable
 * signal; anything else collapses into a generic "needs attention" count.
 */
export function summarizeClubAlerts(clubs: readonly PulseClub[]): ClubAlertSummary | null {
  if (clubs.length === 0) return null;
  const silent = clubs.filter(club => club.alerts.some(alert => alert.kind === 'agent_silent')).length;
  if (silent > 0) return { kind: 'silent', affected: silent, total: clubs.length };
  const flagged = clubs.filter(club => club.alerts.length > 0).length;
  if (flagged > 0) return { kind: 'attention', affected: flagged, total: clubs.length };
  return null;
}
