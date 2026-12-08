/** Generate `src/messages.ts` from the catalog source of truth `locales/*.json`.
 * Run with `bun run gen` from this package (or `bun packages/i18n/scripts/generate-messages.ts`).
 * The JSON files are authoritative; messages.ts is a committed generated mirror.
 *
 * Заодно генерирует ARB для Flutter-приложений (см. ARB_TARGETS ниже): Dart не читает наш JSON,
 * а держать второй каталог строк — верный способ развести переводы. Источник остаётся один. */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PANEL_FOREIGN_PREFIXES, PANEL_KEPT_PREFIXES, isPanelKey } from '../src/catalogs/organizationAdminScope';

const LOCALES = ['ru', 'en', 'tg'] as const;

const scriptDir = dirname(fileURLToPath(import.meta.url));
const localesDir = join(scriptDir, '..', '..', '..', 'locales');
const sourceDir = join(scriptDir, '..', 'src');
const outFile = join(sourceDir, 'messages.ts');
const repoRoot = join(scriptDir, '..', '..', '..');

/** Flutter-приложение получает свою часть каталога по префиксам ключей. `a11y.` — общие
 *  подписи для экранных читалок, они нужны каждому приложению. По мере переезда остальных
 *  приложений сюда добавляются свои префиксы — например `op.` для админского. */
const ARB_TARGETS = [
  // `booking.` и `ledger.` — общие с операторской частью названия: причину отказа и типы
  // движений по кошельку читают и стойка, и игрок, и двух копий одного текста быть не должно.
  // `common.` — фразы, общие у приложения с Панелью, экраном ПК и мастером (длительность, «Отмена»,
  // дни недели, ПИН-код): одна строка на всех. Рекламные категории `common.ads.` игроку не нужны.
  // `state.retry` — «Повторить» из общего набора состояний экрана.
  {
    prefixes: ['customer.', 'a11y.', 'booking.', 'ledger.', 'common.', 'state.retry'],
    exclude: ['common.ads.'],
    dir: join(repoRoot, 'src', 'afk4_customer_app', 'lib', 'l10n')
  }
] as const;

/**
 * `customer.common.back` → `customerCommonBack`, `ledger.type.top_up` → `ledgerTypeTopUp`.
 *
 * Режется и по точкам, и по подчёркиваниям: в идентификатор Dart не годится ни то, ни другое.
 * Подчёркивания приходят из ключей, повторяющих коды сервера (`top_up`, `no_seats`) — эта связь
 * ценна сама по себе, поэтому переучиваем преобразование, а не переименовываем каталог.
 */
function toArbName(key: string): string {
  return key
    .split(/[._]/)
    .filter((part) => part.length > 0)
    .map((part, index) => (index === 0 ? part : part[0].toUpperCase() + part.slice(1)))
    .join('');
}

/** Имена подстановок в ICU-сообщении: `{amount}`, `{days, plural, …}`, `{kind, select, …}`.
 *
 *  За именем обязана идти закрывающая скобка или запятая — иначе подстановкой считается первое
 *  слово ветки плюрала: в `other {valid for {count} days}` фигурная скобка открывает не аргумент,
 *  а текст, и «valid» уезжало в ARB отдельной подстановкой. `gen-l10n` собирал метод с лишним
 *  аргументом, то есть строка ломалась молча. Кириллицу шаблон не ловил, поэтому промах жил
 *  ровно до первой английской ветки, начинающейся со слова. */
const PLACEHOLDER = /\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*(?=[,}])(?:,\s*(plural|selectordinal|select|number|date|time)\b)?/g;

/** Flutter требует объявить подстановки в `@ключе` — без этого `gen-l10n` не соберёт метод
 *  с аргументами. Тип выводится из самой формы ICU: у плюрала это число, у остального строка.
 *  Возвращает `undefined`, когда подстановок нет: лишние `@ключи` только раздувают ARB.
 *
 *  Числовой тип не понижается повторной встречей того же имени: в `{count, plural, one {{count}
 *  час} …}` аргумент упомянут дважды — в шапке плюрала и внутри ветки, — и вторая встреча выглядит
 *  как обычная строковая подстановка. Раньше она затирала `num`, и `gen-l10n` падал с
 *  «Placeholders used in plurals must be of type 'num' or 'int'». Ветку с самим числом писать
 *  приходится: `#` генератор Flutter не понимает и оставляет решёткой прямо в интерфейсе. */
function describePlaceholders(message: string): Record<string, { type: string }> | undefined {
  const placeholders: Record<string, { type: string }> = {};
  for (const [, name, kind] of message.matchAll(PLACEHOLDER)) {
    const numeric = kind === 'plural' || kind === 'selectordinal' || kind === 'number';
    if (!numeric && placeholders[name]?.type === 'num') continue;
    placeholders[name] = { type: numeric ? 'num' : 'String' };
  }
  return Object.keys(placeholders).length > 0 ? placeholders : undefined;
}

for (const loc of LOCALES) {
  const obj = JSON.parse(readFileSync(join(localesDir, `${loc}.json`), 'utf8')) as Record<string, string>;
  writeFileSync(
    join(sourceDir, `messages.${loc}.ts`),
    `// AUTO-GENERATED from locales/${loc}.json. Do not edit by hand.\nexport const ${loc} = ${JSON.stringify(obj, null, 2)} as const;\n`
  );
}

const out = `// AUTO-GENERATED from locales/*.json by packages/i18n/scripts/generate-messages.ts.
// Do not edit by hand — edit locales/{ru,en,tg}.json then run \`bun run gen\` in packages/i18n.
${LOCALES.map((loc) => `import { ${loc} } from './messages.${loc}';`).join('\n')}

export type Locale = ${LOCALES.map((l) => `'${l}'`).join(' | ')};

export const messages = {
${LOCALES.map((loc) => `  ${loc},`).join('\n')}
} as const;

export type MessageKey = keyof (typeof messages)['ru'];
`;

writeFileSync(outFile, out);
console.log(`generated ${outFile} from ${LOCALES.length} locales`);

/**
 * Части каталога для поверхностей, которым весь каталог не нужен. Экран ПК читает только
 * `playerShell.*` — около 4% ключей; весь каталог стоил ему больше мегабайта JS на холодном старте.
 *
 * Панель берёт всё, кроме чужих разделов: приложения игрока, экрана ПК, Platform Control и мастера
 * установки (оставлены лишь их кусочки, которые Панель показывает сама). Это почти половина каталога
 * в каждом из трёх языков. Тест Панели запрещает ей упоминать исключённые разделы в обход `keep`.
 */
type CatalogSubset = {
  name: string;
  description: string;
  include: (key: string) => boolean;
  /** Каждый язык в своём файле (`<name>.<loc>.ts`), чтобы приложение грузило только нужный. */
  perLocale?: boolean;
};

const CATALOG_SUBSETS: CatalogSubset[] = [
  {
    name: 'playerShell',
    description: 'keys playerShell., common.',
    // `common.` — фразы, общие с Панелью и Platform Control (длительность, юридические строки рекламы):
    // одна строка в каталоге вместо копии на каждое приложение.
    include: (key) => key.startsWith('playerShell.') || key.startsWith('common.')
  },
  {
    name: 'organizationAdmin',
    description: `all keys except ${PANEL_FOREIGN_PREFIXES.join(', ')} (keeping ${PANEL_KEPT_PREFIXES.join(', ')})`,
    include: isPanelKey,
    perLocale: true
  }
];

mkdirSync(join(sourceDir, 'catalogs'), { recursive: true });
for (const subset of CATALOG_SUBSETS) {
  const picked = Object.fromEntries(
    LOCALES.map((loc) => {
      const catalog = JSON.parse(readFileSync(join(localesDir, `${loc}.json`), 'utf8')) as Record<string, string>;
      const part = Object.fromEntries(
        Object.keys(catalog)
          .filter(subset.include)
          .sort()
          .map((key) => [key, catalog[key]])
      );
      return [loc, JSON.stringify(part, null, 2)];
    })
  ) as Record<(typeof LOCALES)[number], string>;
  if (subset.perLocale) {
    // Панель подгружает активный язык динамическим импортом (PanelI18nProvider), поэтому языки в разных
    // файлах. Общий `<name>.ts` собирает все три для тестов и скриптов: в код Панели он не попадает.
    const header = `// AUTO-GENERATED from locales/*.json (${subset.description}). Do not edit by hand.\n`;
    const names = LOCALES.map((loc) => `${subset.name}${loc[0].toUpperCase()}${loc.slice(1)}`);
    LOCALES.forEach((loc, index) => {
      writeFileSync(
        join(sourceDir, 'catalogs', `${subset.name}.${loc}.ts`),
        `${header}\nexport const ${names[index]}: Readonly<Record<string, string>> = ${picked[loc]};\n`
      );
    });
    writeFileSync(
      join(sourceDir, 'catalogs', `${subset.name}.ts`),
      `${header}import type { Catalog } from '../core';\n` +
        LOCALES.map((loc, index) => `import { ${names[index]} } from './${subset.name}.${loc}';\n`).join('') +
        `\nexport const ${subset.name}Catalog: Catalog = { ${LOCALES.map((loc, index) => `${loc}: ${names[index]}`).join(', ')} };\n`
    );
  } else {
    writeFileSync(
      join(sourceDir, 'catalogs', `${subset.name}.ts`),
      `// AUTO-GENERATED from locales/*.json (${subset.description}). Do not edit by hand.\n` +
        `import type { Catalog } from '../core';\n\n` +
        `export const ${subset.name}Catalog: Catalog = {\n${LOCALES.map((loc) => `  ${loc}: ${picked[loc].replace(/\n/g, '\n  ')}`).join(',\n')}\n};\n`
    );
  }
  console.log(`generated catalog subset ${subset.name}`);
}

for (const target of ARB_TARGETS) {
  mkdirSync(target.dir, { recursive: true });
  for (const loc of LOCALES) {
    const catalog = JSON.parse(readFileSync(join(localesDir, `${loc}.json`), 'utf8')) as Record<string, string>;
    const arb: Record<string, unknown> = { '@@locale': loc };
    const keys = Object.keys(catalog).filter(
      (k) => target.prefixes.some((p) => k.startsWith(p)) && !target.exclude.some((p) => k.startsWith(p))
    );
    for (const key of keys.sort()) {
      const name = toArbName(key);
      arb[name] = catalog[key];
      const placeholders = describePlaceholders(catalog[key]);
      if (placeholders) arb[`@${name}`] = { placeholders };
    }
    writeFileSync(join(target.dir, `app_${loc}.arb`), `${JSON.stringify(arb, null, 2)}\n`);
  }
  console.log(`generated ARB for ${target.prefixes.join(', ')} in ${target.dir}`);
}
