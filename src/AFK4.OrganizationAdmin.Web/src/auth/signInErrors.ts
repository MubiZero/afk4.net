import { PhoneVerificationErrorCodeNames, StaffAuthErrorCodeNames, StaffSignInStepNames, type StaffSignInStepName } from '@afk4/contracts';
import { ApiError, isOutcomeUnknown } from '@afk4/http';
import type { TFunc } from '../operatorHelpers';

/**
 * Сервер не ответил или сломался: ПИН-код тут ни при чём, и клетки не должны краснеть. 429 — это
 * ответ, а не обрыв, у него свои слова.
 */
export function isSignInUnreachable(cause: unknown): boolean {
  return isOutcomeUnknown(cause) && !(cause instanceof ApiError && cause.status === 429);
}

/**
 * Слова для отказов входа. Каждый отказ назван тем, что человеку делать дальше: «ПИН-код не тот» —
 * набрать заново, «заперто» — подождать, «номер не заведён» — идти к руководителю. Общее «не
 * удалось войти» остаётся только для сбоя, о котором сказать больше нечего.
 */
export function projectPinSignInError(cause: unknown, via: 'phone' | 'login', t: TFunc): string {
  if (isSignInUnreachable(cause)) {
    return t('op.auth.error.offline');
  }
  if (!(cause instanceof ApiError)) {
    return t('auth.error.generic');
  }

  if (cause.status === 401) {
    // По номеру сервер уже сказал, что номер заведён, — не так может быть только ПИН-код.
    return via === 'phone' ? t('op.auth.error.wrongPin') : t('auth.error.invalid');
  }
  if (cause.status === 429 && cause.code === StaffAuthErrorCodeNames.TooManyPasswordAttempts) {
    return t('auth.error.lockedOut');
  }
  if (cause.status === 429) {
    return t('op.auth.error.tooFast');
  }
  if (cause.status === 403) {
    return t('op.auth.error.otherClub');
  }
  return t('auth.error.generic');
}

/** Второй шаг по номеру не ПИН-код и не код первого входа — объяснить, почему. */
export function projectNextStepError(step: StaffSignInStepName, t: TFunc): string {
  return step === StaffSignInStepNames.InviteExpired ? t('op.auth.firstSignIn.expired') : t('op.auth.phone.unknown');
}

/** Отказы кода первого входа и приёма приглашения. */
export function projectFirstSignInError(cause: unknown, t: TFunc): string {
  if (isSignInUnreachable(cause)) {
    return t('op.auth.error.offline');
  }
  if (!(cause instanceof ApiError)) {
    return t('op.auth.firstSignIn.generic');
  }

  const code = cause.code;
  if (code === PhoneVerificationErrorCodeNames.InvalidCode) {
    const remaining = cause.remainingAttempts;
    // Последняя попытка сгорела — код мёртв, и «осталось 0» ничего не подсказывает.
    return remaining === 0
      ? t('op.auth.firstSignIn.expired')
      : remaining === null
        ? t('op.auth.firstSignIn.wrongCodeNoCount')
        : t('op.auth.firstSignIn.wrongCode', { count: remaining });
  }
  if (code === PhoneVerificationErrorCodeNames.CodeExpired || code === PhoneVerificationErrorCodeNames.TooManyAttempts) {
    return t('op.auth.firstSignIn.expired');
  }
  if (cause.status === 409) {
    return t('op.auth.firstSignIn.planLimit');
  }
  if (cause.status === 429) {
    return t('op.auth.error.tooFast');
  }
  return t('op.auth.firstSignIn.generic');
}

