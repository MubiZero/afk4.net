import { request as sendRequest } from '@afk4/http';
import type { AccountActivationRequest, FetchLike } from '../api/types';

export interface AccountActivationApiOptions {
  baseUrl: string;
  fetchImpl?: FetchLike;
}

/**
 * Кого активируем. Два приглашения ведут в разные приложения и в разные таблицы на сервере, и
 * угадать это по самому коду нельзя — коды намеренно неразличимы, иначе их можно было бы
 * перебирать. Параметр обязателен без значения по умолчанию: ровно потому, что путь администратора
 * платформы уже один раз потерялся — сервер его принимал, а позвать было неоткуда.
 */
export type AccountActivationKind = 'organization-owner' | 'platform-admin';

/** Public onboarding client. A successful response may contain staff tokens,
 * but browser Platform Control deliberately does not persist or expose them. */
export class AccountActivationApi {
  private readonly baseUrl: string;
  private readonly fetchImpl: FetchLike | undefined;

  public constructor(options: AccountActivationApiOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/u, '');
    this.fetchImpl = options.fetchImpl;
  }

  public async accept(request: AccountActivationRequest, kind: AccountActivationKind): Promise<void> {
    // Код отказа нужен отдельно от текста: обе неудачи активации администратора платформы приходят
    // как 400, и различить «код не подошёл» и «пароль слишком короткий» можно только по нему.
    await sendRequest({
      url: `${this.baseUrl}/api/account-activation/${kind}`,
      method: 'POST',
      body: request,
      fetchImpl: this.fetchImpl,
      fallbackMessage: 'Setup code acceptance failed.',
      read: async () => null
    });
  }
}
