import { PhoneVerificationErrorCodeNames } from '@afk4/contracts';
import type { MessageKey } from './messages';

/**
 * Слова для отказа при сбросе пароля по SMS-коду. Одно место для Панели и мастера установки: раньше
 * у каждого был свой одинаковый switch по строкам кодов. Код и остаток попыток приложение достаёт
 * из своего транспорта (HTTP у Панели, мост хоста у мастера) и передаёт сюда.
 */
export function describePasswordResetError(code: string | null, remainingAttempts: number | null, t: (key: MessageKey) => string): string {
  switch (code) {
    case PhoneVerificationErrorCodeNames.InvalidPhone:
      return t('auth.forgot.phone.error.invalidPhone');
    case PhoneVerificationErrorCodeNames.InvalidCode:
      return remainingAttempts === null
        ? t('auth.forgot.phone.error.invalidCode')
        : `${t('auth.forgot.phone.error.invalidCode')} ${t('auth.forgot.phone.error.remaining')}: ${remainingAttempts}`;
    case PhoneVerificationErrorCodeNames.CodeExpired:
      return t('auth.forgot.phone.error.expired');
    case PhoneVerificationErrorCodeNames.TooManyAttempts:
      return t('auth.forgot.phone.error.tooMany');
    default:
      return t('auth.forgot.phone.error.generic');
  }
}
