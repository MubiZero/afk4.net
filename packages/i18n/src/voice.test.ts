import { it, expect } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { messages, type Locale } from './messages';

// Enforces the copy glossary: docs/product/copy-voice-and-terminology.md

const LOCALES: Locale[] = ['ru', 'en', 'tg'];

// A Cyrillic ALL-CAPS word of 4+ letters is shouting (brand tone forbids caps).
// Short acronyms like «ПК» (2 letters) are intentionally allowed.
const SHOUT = /[А-ЯЁ]{4,}/;
// The gaming machine is «ПК», never «компьютер» (tg spells it «компютер» — same word, same ban).
const FORBIDDEN_COMPUTER = /компь?ютер/i;
// «Код доступа» is reserved: the glossary gives that meaning to the six-digit PIN, so a
// one-time invitation code must not borrow the phrase — the two are entered in different
// places and confusing them is a support call.
const FORBIDDEN_ACCESS_CODE = /код[а-я]*\s+доступа/i;

// Остальной канон из того же документа. Он был записан в документе и держался на памяти
// того, кто пишет строку: «сторно» дожило в значке истории клиента до сентября, хотя
// выписка игрока уже говорила «Отмена операции» — одно событие, два разных слова на
// соседних экранах, и человек спрашивает, одно ли это и то же.
const GLOSSARY: { name: string; forbidden: RegExp; instead: string }[] = [
  { name: 'сторно', forbidden: /сторно/i, instead: 'отмена операции' },
  // Человек за стойкой клуба — администратор (решение владельца 2026-09-23). «Оператор» жил в
  // панели и в приложении игрока одновременно с «администратором»: игрок читал «подойдите к
  // администратору» на одном экране и «позовите оператора» на соседнем.
  { name: 'оператор', forbidden: /оператор/i, instead: 'администратор' },
  { name: 'operator', forbidden: /\boperators?\b/i, instead: 'admin' },
  { name: 'тенант', forbidden: /тенант/i, instead: 'клуб' },
  { name: 'клуб-клиент', forbidden: /клуб-клиент/i, instead: 'клуб' },
  { name: 'имперсонация', forbidden: /имперсонац/i, instead: 'режим поддержки' },
  { name: 'инвайт', forbidden: /инвайт/i, instead: 'код приглашения' },
  { name: 'дашборд', forbidden: /дашборд/i, instead: 'пульс' },
  { name: 'ручная коррекция', forbidden: /ручн[а-я]*\s+коррекц/i, instead: 'поправка вручную' },
  { name: 'компьютерный клуб', forbidden: /компьютерн[а-я]*\s+клуб/i, instead: 'киберклуб' },
  // «Машина» — разговорное имя того же ПК: бронь говорила «свободных машин», а соседний экран —
  // «свободных ПК», и два слова читались как две разные вещи. «Машинный перевод» — не про ПК.
  { name: 'машина', forbidden: /машин(?!н)/i, instead: 'ПК' },
  { name: 'мошин', forbidden: /мошин(?!ӣ)/i, instead: 'ПК' },
  { name: 'computer / machine', forbidden: /\b(?:computer|machine)s?\b(?! translation)/i, instead: 'PC' },
  // Пароля в системе нет вовсе — вход везде шестизначный ПИН. Слово на экране заставляет
  // человека искать поле, которого не существует.
  { name: 'пароль', forbidden: /парол[ья]/i, instead: 'ПИН-код' },
  // Программа клуба у человека одна, и имя у неё одно — «Панель AFK4.NET», как на ярлыке
  // (решение владельца 2026-09-23). Мастер звал её четырьмя именами: «панель клуба»,
  // «приложение клуба», «панель управляющего» и просто «панель», — а по-английски ещё
  // «dashboard», «admin panel», «club app» и «Organization Admin». Человек читал «создайте зал
  // в приложении клуба» и открывал приложение игрока. «Панель клуба» тоже ушла: рядом с
  // ярлыком «Панель AFK4.NET» она читается как вторая программа.
  { name: 'панель клуба', forbidden: /панел[а-я]*\s+клуба/i, instead: 'Панель AFK4.NET' },
  { name: 'панели клуб', forbidden: /панели\s+клуб/i, instead: 'Панели AFK4.NET' },
  { name: 'club panel', forbidden: /club panel/i, instead: 'AFK4.NET Panel' },
  { name: 'Organization Admin', forbidden: /Organization Admin/, instead: 'Панель AFK4.NET' },
  { name: 'приложение клуба', forbidden: /приложени[а-я]*\s+клуба/i, instead: 'Панель AFK4.NET' },
  { name: 'панель управляющего', forbidden: /панел[а-я]*\s+управляющ/i, instead: 'Панель AFK4.NET' },
  { name: 'админка', forbidden: /админк/i, instead: 'Панель AFK4.NET' },
  { name: 'барномаи клуб', forbidden: /барномаи\s+клуб/i, instead: 'Панели AFK4.NET' },
  { name: 'панели идора', forbidden: /панели\s+идора/i, instead: 'Панели AFK4.NET' }
];

const offenders = (match: RegExp): string[] => {
  const hits: string[] = [];
  for (const loc of LOCALES) {
    for (const [key, value] of Object.entries(messages[loc])) {
      if (match.test(value)) hits.push(`${loc}:${key} = "${value}"`);
    }
  }
  return hits;
};

it('has no Cyrillic ALL-CAPS shouting in catalog values (brand tone: no caps)', () => {
  expect(offenders(SHOUT)).toEqual([]);
});

it('uses «ПК», never «компьютер» (terminology glossary)', () => {
  expect(offenders(FORBIDDEN_COMPUTER)).toEqual([]);
});

it('keeps «код доступа» for the PIN alone (terminology glossary)', () => {
  expect(offenders(FORBIDDEN_ACCESS_CODE)).toEqual([]);
});

it.each(GLOSSARY)('keeps «$name» out of the catalog (use «$instead»)', ({ forbidden }) => {
  expect(offenders(forbidden)).toEqual([]);
});

// Сумма кончается на «с.», и точка фразы сразу за ней давала «200 с..».
it('не ставит точку сразу после суммы', () => {
  const sum = /\{(amount|balance|price|cashIn|nonCashIn|difference|earnedTotal|earnedTournaments)\}\./;
  const hits = LOCALES.flatMap((loc) => Object.entries(messages[loc])
    .filter(([key, value]) => (key.startsWith('customer.') || key.startsWith('playerShell.') || key.startsWith('common.player.')
      || (key.startsWith('notify.') && !key.endsWith('.html'))) && sum.test(value))
    .map(([key, value]) => `${loc}:${key} = "${value}"`));
  expect(hits).toEqual([]);
});

// Пульт платформы говорит о клиенте платформы «клуб», а о точке — «филиал» (решение владельца
// 2026-09-29). До того на одном экране жили «организация», «клиент», «сеть» и «клуб», и «клубом»
// звали то весь бизнес, то его точку: «1 из 2 клубов молчит» в строке клуба Orion Gaming.
// Юридическая форма рекламодателя («Организация или ИП») — не клиент платформы, ей можно.
const PLATFORM_CLIENT_WORDS: Record<Locale, RegExp> = {
  ru: /организац|клиент/i,
  en: /\borgani[sz]ations?\b|\bclients?\b/i,
  tg: /ташкилот|муштар/i
};
// «Riot Client» — имя программы, не клиент платформы.
const PLATFORM_LEGAL_FORM = new Set(['platform.ads.advertiser.field.legalNameHint', 'platform.games.target.riotHint']);

it('в Пульте платформы клиент — «клуб», а не «организация» или «клиент»', () => {
  const hits: string[] = [];
  for (const loc of LOCALES) {
    for (const [key, value] of Object.entries(messages[loc])) {
      if (!key.startsWith('platform.') && !key.startsWith('nav.platform.')) continue;
      // platform.messages.* читает Панель AFK4.NET: это её полоса сообщений, а не пульт.
      if (key.startsWith('platform.messages.') || PLATFORM_LEGAL_FORM.has(key)) continue;
      if (PLATFORM_CLIENT_WORDS[loc].test(value)) hits.push(`${loc}:${key} = "${value}"`);
    }
  }
  expect(hits).toEqual([]);
});

// В мастере «панель» — всегда Панель AFK4.NET, и названа она полностью. Голое «в панели» рядом
// со строкой «в Панели AFK4.NET» читается как второе место: какой панели? В других поверхностях
// бывают «панель платформы» и «панель кассы», поэтому правило держится только за мастер.
// По-русски — «кэшбек» (решение владельца 2026-09-23). В каталоге жили четыре написания сразу:
// «кешбэк», «кэшбэк», «Кешбэк», «кэшбэка», и на соседних экранах одно слово выглядело по-разному.
// Таджикский держит своё «кэшбэк» — это его глоссарий, правило к нему не относится.
it('пишет «кэшбек» одним написанием по-русски', () => {
  const hits = Object.entries(messages.ru)
    .filter(([, value]) => /к[эе]шб[эе]к/i.test(value.replace(/кэшбек/gi, '')))
    .map(([key, value]) => `ru:${key} = "${value}"`);
  expect(hits).toEqual([]);
});

it('мастер зовёт Панель AFK4.NET одним полным именем', () => {
  const wizard = (loc: Locale) =>
    Object.entries(messages[loc]).filter(([key]) => key.startsWith('setup.wizard.'));
  const hits: string[] = [];
  const check = (loc: Locale, bad: RegExp) => {
    for (const [key, value] of wizard(loc)) if (bad.test(value)) hits.push(`${loc}:${key} = "${value}"`);
  };
  check('ru', /панел[а-я]*(?!\s+AFK4\.NET)(?![а-я])/i);
  check('tg', /панел[а-яӣӯҳқғҷ]*(?!\s+AFK4\.NET)(?![а-яӣӯҳқғҷ])/i);
  check('en', /(?<!AFK4\.NET )panel|dashboard|club app|Organization Admin/i);

  expect(hits).toEqual([]);
});

// Мастер установки назывался четырьмя именами: «мастер установки» в заголовке, «Мастер настройки»
// в Панели AFK4.NET, «приложение установки» на экране входа и голое «Setup Wizard» посреди
// русской фразы, а по-таджикски ещё «Мастер», «устоди танзим» и «барномаи насб». Администратор
// читал «подключите ПК через Мастер настройки» и не находил такой программы. Имя одно, как в
// заголовке мастера: «мастер установки», «setup wizard», «устоди насб». Русское «Мастер установки
// AFK4.NET» допустимо в кавычках и на таджикском, и на английском — так подписаны окно и ярлык в
// меню «Пуск» независимо от языка интерфейса (ярлык один на все языки, ставит его инсталлятор).
// Таджикский каталог звал одно понятие двумя-тремя словами, а местами — русским словом с
// таджикским окончанием: «Калиди организацию», «блокировка шудааст», «Аккаунти ман». Филиал был
// то «филиал», то «шӯъба», клиент — то «муштарӣ», то «мизоҷ» на соседних строках одного экрана,
// ПК — ещё «КМ» и «компютер», игрок — «бозигар» и «бозингар», тариф — «тариф» и «таъриф».
// Выбран вариант, которого в каталоге было больше; слева — чего больше нет, справа — что вместо.
const TG_ONE_WORD: { name: string; forbidden: RegExp; instead: string }[] = [
  { name: 'организация', forbidden: /организац/i, instead: 'ташкилот' },
  { name: 'созмон', forbidden: /созмон/i, instead: 'ташкилот' },
  { name: 'шӯъба', forbidden: /ш[ӯу]ъба/i, instead: 'филиал' },
  { name: 'КМ', forbidden: /(?<![а-яӣӯҳқғҷ])КМ(?![а-яӣӯҳқғҷ])/, instead: 'ПК' },
  { name: 'бозингар', forbidden: /бозингар/i, instead: 'бозигар' },
  { name: 'бошгоҳ', forbidden: /бошгоҳ/i, instead: 'клуб' },
  { name: 'мизоҷ', forbidden: /мизоҷ/i, instead: 'муштарӣ' },
  { name: 'ҷаласа', forbidden: /ҷаласа|сеанс/i, instead: 'сессия' },
  { name: 'таъриф', forbidden: /таъриф/i, instead: 'тариф' },
  { name: 'кешбэк', forbidden: /кешбэк/i, instead: 'кэшбэк' },
  { name: 'ПИН-код', forbidden: /ПИН/, instead: 'PIN' },
  { name: 'аккаунт', forbidden: /аккаунт/i, instead: 'ҳисоби корбарӣ' },
  { name: 'блокировка', forbidden: /блокировк/i, instead: 'қулф' },
  { name: 'списание', forbidden: /списани/i, instead: 'аз ҳисоб баровардан' },
  // «Сармуҳосиб» — главный бухгалтер, а рядом в том же списке ролей стоит «Муҳосиб» — бухгалтер.
  // Старший смены читался как начальник бухгалтера. Старший смены — «сардори навбат».
  { name: 'сармуҳосиб', forbidden: /сармуҳосиб/i, instead: 'сардори навбат' },
  // Пункт меню и заголовок раздела говорили разными словами: «Хазина»/«Касса», «Брониҳо»/«Бронҳо».
  { name: 'хазина', forbidden: /хазина/i, instead: 'касса' },
  { name: 'брониҳо', forbidden: /брониҳо/i, instead: 'бронҳо' }
];

it.each(TG_ONE_WORD)('таджикский: вместо $name — $instead', ({ forbidden }) => {
  const hits = Object.entries(messages.tg)
    .filter(([, value]) => forbidden.test(value))
    .map(([key, value]) => `tg:${key} = "${value}"`);
  expect(hits).toEqual([]);
});

// Имя раздела равно подписи в меню Панели.
it.each([
  ['op.shell.navGroup.cashier', 'op.cash.title'],
  ['op.shell.nav.booking', 'op.booking.title']
] as const)('меню %s и заголовок %s называются одинаково', (nav, title) => {
  for (const loc of ['ru', 'en', 'tg'] as const) expect(messages[loc][nav]).toBe(messages[loc][title]);
});

it('мастер установки зовётся одним именем во всех поверхностях', () => {
  const hits: string[] = [];
  const check = (loc: Locale, bad: RegExp) => {
    for (const [key, value] of Object.entries(messages[loc])) if (bad.test(value)) hits.push(`${loc}:${key} = "${value}"`);
  };
  const shortcut = /«Мастер установки AFK4\.NET»/g;
  const outsideShortcut = (bad: RegExp) => ({ test: (value: string) => bad.test(value.replace(shortcut, '')) }) as RegExp;
  check('ru', /мастер[а-я]*\s+настройк|приложени[а-я]*\s+установк/i);
  check('ru', outsideShortcut(/setup\s+wizard/i));
  // «Устои насб», «усторо» — опечатка, которая прожила на экране сбоя: «усто» без «д» — другое слово.
  check('tg', outsideShortcut(/(?<![а-яӣӯҳқғҷ])мастер|(?<![а-яӣӯҳқғҷ])усто(?!д)|устод[а-яӣӯ]*\s+танзим|барномаи\s+насб/i));
  check('tg', outsideShortcut(/setup\s+wizard/i));
  check('en', /setup app/i);

  expect(hits).toEqual([]);
});

// Окна мастера в C# показываются, когда веб-часть не поднялась, и каталог туда не доходит:
// строки зашиты в код. Там дольше всего и прожило «мастер настройки» — правило каталога их не видело.
it('Окна мастера в C# зовут его тем же именем, что и каталог', () => {
  const root = join(import.meta.dir, '..', '..', '..', 'src', 'AFK4.SetupWizard');
  const files = (readdirSync(root, { recursive: true }) as string[])
    .filter((file) => /\.(cs|xaml)$/.test(file) && !/(^|[\\/])(bin|obj)[\\/]/.test(file));
  const hits = files.flatMap((file) =>
    readFileSync(join(root, file), 'utf8').split('\n')
      .map((line, index) => ({ line: line.trim(), at: `${file}:${index + 1}` }))
      .filter(({ line }) => !line.startsWith('//') && /мастер[а-я]*\s+настройк/i.test(line))
      .map(({ line, at }) => `${at}: ${line}`));
  expect(files.length).toBeGreaterThan(0);
  expect(hits).toEqual([]);
});
