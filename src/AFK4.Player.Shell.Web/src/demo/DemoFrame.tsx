import { useEffect, useSyncExternalStore, type ReactNode } from 'react';
import { Select } from '@afk4/ui/react';
import { useI18n, type MessageKey } from '@afk4/i18n';
import { DEV_SCENARIOS, type DevHostControl, type DevScenario } from '../host/devHost';
import './demo.css';

// Ключи названы целиком, а не собираются из имени сценария: проверка «мёртвых» ключей каталога
// ищет их в исходниках.
const SCENARIO_LABELS: Record<DevScenario, MessageKey> = {
  idle: 'playerShell.demo.scenario.idle',
  approach: 'playerShell.demo.scenario.approach',
  session: 'common.player.sessionActive',
  ending: 'playerShell.demo.scenario.ending',
  grace: 'playerShell.demo.scenario.grace',
  paused: 'playerShell.demo.scenario.paused',
  powerPaused: 'playerShell.demo.scenario.powerPaused',
  held: 'playerShell.demo.scenario.held',
  offline: 'playerShell.demo.scenario.offline',
  maintenance: 'playerShell.demo.scenario.maintenance',
  error: 'playerShell.demo.scenario.error',
  connecting: 'playerShell.demo.scenario.connecting'
};

/**
 * Публичное демо экрана игрока: деньги и гости выдуманы, ничего не уходит в сеть. Полоса стоит над
 * экраном, а не поверх него: оболочка — киоск на весь монитор, и закрытая полосой кнопка была бы
 * потерянной кнопкой. Закрыть полосу нельзя — посетитель не должен принять пример за чужой клуб.
 */
export function DemoBand({ control, reload = () => window.location.assign(window.location.pathname) }: { control: DevHostControl; reload?: () => void }) {
  const { t } = useI18n();
  const scenario = useSyncExternalStore(control.subscribe, control.getScenario);
  const restart = () => {
    try {
      sessionStorage.clear();
      localStorage.clear();
    } catch {
      // Хранилище закрыто — достаточно перезагрузки: данные демо живут в памяти страницы.
    }
    reload();
  };

  return (
    <div className="demo-band" role="group" aria-label={t('common.demo.badge')}>
      <span className="demo-band__badge">{t('common.demo.badge')}</span>
      <span className="demo-band__text">{t('playerShell.demo.text')}</span>
      {/* Не <label>: список раскрывается внутри подписи, и клик по пункту всплыл бы к ней, а та
          нажала бы кнопку списка и открыла его снова. */}
      <div className="demo-band__scenario">
        <span id="demo-scenario-label">{t('playerShell.demo.scenarioLabel')}</span>
        <Select
          aria-labelledby="demo-scenario-label"
          value={scenario}
          onChange={(name) => control.setScenario(name as DevScenario)}
          options={DEV_SCENARIOS.map((name) => ({ value: name, label: t(SCENARIO_LABELS[name]) }))}
        />
      </div>
      <button type="button" className="demo-band__action" onClick={restart}>{t('common.demo.restart')}</button>
      <a className="demo-band__action" href="../">{t('playerShell.demo.panelLink')}</a>
    </div>
  );
}

export function DemoFrame({ control, children }: { control: DevHostControl; children: ReactNode }) {
  const { t } = useI18n();
  const scenario = useSyncExternalStore(control.subscribe, control.getScenario);
  // Клавиша — «подошли к ПК», как сообщил бы агент; кроме клавиш самой полосы (она не часть ПК) и
  // Tab: им посетитель идёт к переключателю, и окно входа не должно перехватывать фокус по дороге.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Tab' && !(event.target as Element | null)?.closest?.('.demo-band')) control.touch();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [control]);

  return (
    <div className="demo-frame">
      <DemoBand control={control} />
      <div className="demo-stage" onPointerMove={control.touch} onPointerDown={control.touch}>
        {children}
        {/* В программе обслуживание — полоса 56 px над рабочим столом (ShellWindowPolicy.BandHeight). */}
        {scenario === 'maintenance' ? <div className="demo-desktop">{t('playerShell.demo.desktop')}</div> : null}
      </div>
    </div>
  );
}
