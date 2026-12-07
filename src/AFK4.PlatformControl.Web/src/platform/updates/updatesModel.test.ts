import { describe, expect, it } from 'bun:test';
import { channelLabelKey, componentLabelKey } from './updatesModel';

// Список в панели и список на сервере расходились молча: форма отправляет своё имя, сервер
// отвечает «Unsupported update component», и в интерфейсе это выглядит как «не сохранилось».
// Ровно так регистрация пакета была сломана целиком: форма предлагала organization_admin,
// operator_app, agent_service и player_shell — сервер не принимал ни одного из четырёх.
describe('UPDATE_COMPONENTS', () => {
  it('незнакомое имя не печатается сырым', () => {
    expect(componentLabelKey('something-new')).toBe('op.helper.update.component.fallback');
  });
});

// Карточка клиента предлагала канал «canary», которого сервер не знает: закрепить его за клубом
// было нельзя, отказ приходил каждый раз. Теперь список каналов — словарь сервера из генератора.
describe('UPDATE_CHANNELS', () => {
  it('незнакомый канал не печатается сырым', () => {
    expect(channelLabelKey('canary')).toBe('op.helper.update.channel.fallback');
  });
});
