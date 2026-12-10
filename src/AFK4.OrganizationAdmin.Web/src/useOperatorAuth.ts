import { useEffect, useState } from 'react';
import { useI18n } from '@afk4/i18n';
import {
  acceptStaffInvite,
  loadOperatorSession,
  refreshOperatorSession,
  signInByLoginOperator,
  signInByPhoneOperator,
  signInToClubOperator,
  signOutOperator,
  ChooseClubError,
  isUnauthorizedStaffAuthError,
  OPERATOR_SESSION_ENDED_EVENT,
  type OperatorAuthSession,
  type ClubChoice
} from './authClient';
import { isAccessTokenExpired } from './auth/staffSessionStore';
import type { AuthStatus, OperatorConfig } from './operatorTypes';
import { projectAuthSignInError, clearStoredOperatorSession } from './operatorHelpers';

export interface ChooseClubState {
  clubs: ClubChoice[];
  login: string;
  password: string;
}

// Бутстрап и жизненный цикл сессии оператора: при монтировании пробуем восстановить сохранённую
// сессию из sessionStorage (с тихим refresh, только если access-токен истёк), плюс вход/выход.
// Аутентификация идёт напрямую по HTTP (StaffAuthApi) — нативный мост тут больше не участвует.
// Сеттеры отдаём наружу — их разделяет useFloorMap (сбрасывает сессию при 401). Очистку
// навигационного feedback не знаем — её вешает вызывающий через onSignedIn/onSignedOut, чтобы
// хук не зависел от состояния навигации.
export function useOperatorAuth(
  config: OperatorConfig,
  options: { onSignedIn?: () => void; onSignedOut?: () => void } = {}
) {
  const { t } = useI18n();
  const [authStatus, setAuthStatus] = useState<AuthStatus>('checking');
  const [authSession, setAuthSession] = useState<OperatorAuthSession | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authView, setAuthView] = useState<'signIn' | 'forgot'>('signIn');
  // Клуб подключённой панели; в браузере его нет, и сервер находит клуб по номеру или логину.
  const connectedOrganizationId = config.organizationId?.trim() || null;
  const [chooseClub, setChooseClub] = useState<ChooseClubState | null>(null);

  useEffect(() => {
    let disposed = false;

    loadOperatorSession()
      .then(async (session) => {
        if (session === null) {
          return null;
        }

        if (!isAccessTokenExpired(session, Date.now())) {
          return session;
        }

        try {
          return await refreshOperatorSession();
        } catch (error) {
          if (!isUnauthorizedStaffAuthError(error)) {
            // Сервер не ответил (сеть/5xx): вход не отозван, а просто не продлён. Остаёмся внутри:
            // без связи карта откроется снимком и стойка будет работать, а продление пройдёт само,
            // когда связь вернётся. Раньше это был экран входа — и стойка без интернета вставала.
            return session;
          }

          // Refresh-токен реально отозван/просрочен (401) — сохранённая сессия больше не
          // годится, тихо возвращаемся к экрану входа без тревожного алерта поверх формы.
          await clearStoredOperatorSession();
          return null;
        }
      })
      .then((session) => {
        if (disposed) {
          return;
        }

        setAuthSession(session);
        setAuthStatus(session ? 'signed-in' : 'signed-out');
        setAuthError(null);
      })
      .catch((error) => {
        if (disposed) {
          return;
        }

        setAuthSession(null);
        setAuthStatus('signed-out');
        setAuthError(projectAuthSignInError(error, t));
      });

    return () => {
      disposed = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Продление отказано где угодно в Панели — сессия кончилась. Одно событие вместо того, чтобы
  // каждый экран по очереди показывал «нет прав» под уже мёртвым входом.
  useEffect(() => {
    const onEnded = () => {
      setAuthSession(null);
      setAuthStatus('signed-out');
      setAuthError(t('op.auth.sessionEnded'));
      options.onSignedOut?.();
    };
    window.addEventListener(OPERATOR_SESSION_ENDED_EVENT, onEnded);
    return () => window.removeEventListener(OPERATOR_SESSION_ENDED_EVENT, onEnded);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const signedIn = (session: OperatorAuthSession) => {
    setChooseClub(null);
    setAuthSession(session);
    setAuthStatus('signed-in');
    setAuthError(null);
    options.onSignedIn?.();
  };

  const handleSignInByPhone = async (phoneNumber: string, password: string) => {
    signedIn(await signInByPhoneOperator(connectedOrganizationId, phoneNumber, password));
  };

  const handleAcceptInvite = async (phoneNumber: string, code: string, password: string) => {
    signedIn(await acceptStaffInvite(phoneNumber, code, password));
  };

  const handleSignInByLogin = async (login: string, password: string) => {
    try {
      signedIn(await signInByLoginOperator(connectedOrganizationId, login, password));
    } catch (error) {
      if (error instanceof ChooseClubError) {
        // Логин совпал в нескольких клубах — просим выбрать; логин/пароль держим в памяти
        // хука ровно до выбора клуба, дальше не нужны.
        setChooseClub({ clubs: error.clubs, login, password });
        return;
      }

      throw error;
    }
  };

  const handleChooseClub = async (organizationId: string) => {
    if (chooseClub === null) {
      return;
    }

    signedIn(await signInToClubOperator(organizationId, chooseClub.login, chooseClub.password));
  };

  const cancelChooseClub = () => {
    setChooseClub(null);
  };

  const handleSignOut = async () => {
    try {
      await signOutOperator();
      setAuthError(null);
      options.onSignedOut?.();
    } catch (error) {
      setAuthError(projectAuthSignInError(error, t));
    } finally {
      setAuthSession(null);
      setAuthStatus('signed-out');
      setChooseClub(null);
    }
  };

  return {
    authStatus,
    authSession,
    authError,
    authView,
    setAuthView,
    setAuthSession,
    setAuthStatus,
    setAuthError,
    chooseClub,
    handleSignInByPhone,
    handleSignInByLogin,
    handleAcceptInvite,
    handleChooseClub,
    cancelChooseClub,
    handleSignOut
  };
}
