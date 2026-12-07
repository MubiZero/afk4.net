/**
 * Разбор `src/AFK4.Shared.Contracts` — единственного источника правды о том, что ходит по сети.
 *
 * Читается исходник, а не сборка: рефлексия по dll потребовала бы собранного проекта на каждой
 * машине и в каждой дорожке CI, а разбору текста не нужно ничего. Форма записей здесь регулярна:
 * 445 записей, ни одного наследования, один generic.
 *
 * Правило одно: неизвестное — отказ, а не `any`. Молчаливый `any` в сгенерированном типе хуже
 * отсутствия генератора: он выглядит как проверка и ничего не проверяет.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, sep } from 'node:path';

export interface ContractField {
  /** Имя в том виде, в каком его отдаёт сериализатор: с маленькой буквы. */
  name: string;
  /** Тип как он записан в C#, без `?` и без пространства имён. */
  type: string;
  nullable: boolean;
  /** Есть значение по умолчанию — значит поле можно не присылать. */
  optional: boolean;
  doc: string[];
}

export interface ContractRecord {
  name: string;
  namespace: string;
  /** Путь файла относительно корня контрактов — ссылка для человека. */
  file: string;
  typeParameters: string[];
  doc: string[];
  fields: ContractField[];
}

/** Словарь строковых кодов: `public static class SeatStateNames { public const string Free = "Free"; }`. */
export interface ContractNames {
  name: string;
  file: string;
  doc: string[];
  values: { name: string; value: string; doc: string[] }[];
}

/**
 * Числовые правила: `public static class ReviewLimits { public const int ReplyMax = 1000; }`. Экраны
 * проверяют то же самое до отправки, поэтому число должно приезжать отсюда, а не жить копией.
 */
export interface ContractConstants {
  name: string;
  file: string;
  doc: string[];
  values: { name: string; type: 'int' | 'long'; value: number | number[]; doc: string[] }[];
}

function sourceFiles(dir: string, found: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (entry === 'bin' || entry === 'obj') continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      sourceFiles(full, found);
      continue;
    }
    if (entry.endsWith('.cs')) found.push(full);
  }
  return found.sort();
}

/** Индекс парной скобки. Считает вложенность, а не ищет первую закрывающую. */
function matching(source: string, open: number, opener: string, closer: string): number {
  let depth = 0;
  for (let index = open; index < source.length; index += 1) {
    if (source[index] === opener) depth += 1;
    else if (source[index] === closer) {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  throw new Error('Не найдена закрывающая скобка.');
}

/** Снимает разметку XML-дока: в TypeScript и Dart она не значит ничего, а человек читает текст. */
function cleanDoc(line: string): string {
  return line
    .replace(/^\/\/\/?/, '')
    .replace(/<\/?(summary|remarks|para)>/g, '')
    .replace(/<(?:paramref|see|typeparamref)\s+(?:name|cref)="([^"]*)"\s*\/?>/g, '$1')
    .replace(/<\/?c>/g, '`')
    .trim();
}

/** Начало строчного комментария, не считая того, что стоит внутри строкового литерала. */
function lineCommentAt(line: string): number {
  const index = line.indexOf('//');
  if (index < 0) return -1;
  const quotes = (line.slice(0, index).match(/"/g) ?? []).length;
  return quotes % 2 === 1 ? -1 : index;
}

/** Комментарий, стоящий над объявлением в файле: и `///`, и `//`. */
function docAbove(source: string, index: number): string[] {
  const lines = source.slice(0, index).split('\n');
  const collected: string[] = [];
  for (let cursor = lines.length - 2; cursor >= 0; cursor -= 1) {
    const line = lines[cursor].trim();
    if (line.length === 0 && collected.length === 0) continue;
    if (line.startsWith('//')) {
      collected.unshift(cleanDoc(line));
      continue;
    }
    // Атрибут над объявлением комментарий не разрывает.
    if (line.startsWith('[') && line.endsWith(']')) continue;
    break;
  }
  return collected.filter((line) => line.length > 0);
}

interface RawParameter {
  text: string;
  doc: string[];
}

/**
 * Список параметров записи → параметры вместе с их комментариями.
 *
 * Резать сразу по запятым нельзя: комментарий над параметром сам полон запятых, и список
 * разлетается на осколки фраз. Поэтому читается построчно — комментарий снимается со строки
 * до подсчёта скобок, а запятые считаются только в коде.
 */
function parseParameters(parameters: string): RawParameter[] {
  const found: RawParameter[] = [];
  let pendingDoc: string[] = [];
  let buffer = '';
  let depth = 0;

  for (const rawLine of parameters.split('\n')) {
    const trimmed = rawLine.trim();
    if (trimmed.startsWith('//')) {
      pendingDoc.push(cleanDoc(trimmed));
      continue;
    }

    const commentAt = lineCommentAt(rawLine);
    const code = commentAt < 0 ? rawLine : rawLine.slice(0, commentAt);
    const trailing = commentAt < 0 ? '' : cleanDoc(rawLine.slice(commentAt));
    let closedHere = false;

    for (const character of code) {
      if (character === '<' || character === '(' || character === '[') depth += 1;
      if (character === '>' || character === ')' || character === ']') depth -= 1;
      if (character === ',' && depth === 0) {
        if (buffer.trim().length > 0) found.push({ text: buffer.trim(), doc: pendingDoc });
        buffer = '';
        pendingDoc = [];
        closedHere = true;
        continue;
      }
      buffer += character;
    }

    // Хвостовой комментарий поясняет параметр, закончившийся на этой же строке.
    if (trailing.length > 0) {
      if (closedHere && found.length > 0) found[found.length - 1].doc.push(trailing);
      else pendingDoc.push(trailing);
    }
  }

  if (buffer.trim().length > 0) found.push({ text: buffer.trim(), doc: pendingDoc });
  return found;
}

function field(declaration: string, doc: string[]): ContractField {
  const [left, ...rest] = declaration.split('=');
  const optional = rest.length > 0;
  const words = left.trim().split(/\s+/);
  const rawName = words.pop()!;
  const qualified = words.join(' ').replace(/^(?:params|in|out|ref)\s+/, '');
  const nullable = qualified.endsWith('?');
  const bare = nullable ? qualified.slice(0, -1) : qualified;
  // `AFK4.Shared.Contracts.Billing.MoneyDto` и `MoneyDto` — одно имя.
  const type = bare.includes('<') ? bare : bare.split('.').pop()!;
  return {
    name: rawName.charAt(0).toLowerCase() + rawName.slice(1),
    type,
    nullable,
    optional,
    doc: doc.filter((line) => line.length > 0)
  };
}

/** Автосвойства из тела записи: поле можно объявить не параметром, и сериализуется оно наравне. */
function bodyFields(body: string): ContractField[] {
  const fields: ContractField[] = [];
  const property = /public\s+((?:[A-Za-z0-9_.]+(?:<[^>]*>)?\??)(?:\[\])?)\s+([A-Z][A-Za-z0-9_]*)\s*\{\s*get\s*;/g;
  for (const match of body.matchAll(property)) {
    fields.push(field(`${match[1]} ${match[2]}`, docAbove(body, match.index!)));
  }
  return fields;
}

export function parseContracts(contractsRoot: string): ContractRecord[] {
  const records: ContractRecord[] = [];
  for (const file of sourceFiles(contractsRoot)) {
    const source = readFileSync(file, 'utf8');
    const namespace = /namespace\s+([A-Za-z0-9_.]+)\s*;/.exec(source)?.[1] ?? '';
    // Слэш всегда прямой: под Windows path.join даёт обратный, и перегенерация переписывала бы
    // комментарий в каждом типе — ворота «перегенерация ничего не меняет» падали бы от того, на
    // какой машине её запустили.
    const relative = file.slice(contractsRoot.length + 1).split(sep).join('/');

    for (const match of source.matchAll(/\brecord\s+([A-Za-z0-9_]+)\s*(<[^>]*>)?\s*([({])/g)) {
      const name = match[1];
      const typeParameters = match[2] ? match[2].slice(1, -1).split(',').map((part) => part.trim()) : [];
      const doc = docAbove(source, match.index!);
      const fields: ContractField[] = [];

      let afterHeader = match.index! + match[0].length - 1;
      if (source[afterHeader] === '(') {
        const close = matching(source, afterHeader, '(', ')');
        for (const parameter of parseParameters(source.slice(afterHeader + 1, close))) {
          fields.push(field(parameter.text, parameter.doc));
        }
        afterHeader = close + 1;
      }

      const rest = source.slice(afterHeader);
      const brace = rest.indexOf('{');
      const semicolon = rest.indexOf(';');
      if (brace >= 0 && (semicolon < 0 || brace < semicolon)) {
        const body = rest.slice(brace + 1, matching(rest, brace, '{', '}'));
        for (const extra of bodyFields(body)) {
          // Свойство может повторять параметр — так нормализуют значение по умолчанию.
          if (!fields.some((existing) => existing.name === extra.name)) fields.push(extra);
        }
      }

      if (fields.length === 0) continue;
      records.push({ name, namespace, file: relative, typeParameters, doc, fields });
    }
  }
  records.sort((left, right) => left.name.localeCompare(right.name));
  return records;
}

/**
 * Верхний уровень тела класса: всё, что внутри вложенных фигурных скобок (тела методов,
 * инициализаторы), вырезано. Иначе константа из соседнего метода сошла бы за член класса.
 * Скобки внутри строк и комментариев не считаются: маршрут `"/api/{id}"` — значение, а не блок.
 */
function topLevel(body: string): string {
  let depth = 0;
  let result = '';
  let index = 0;
  while (index < body.length) {
    let end = index + 1;
    if (body.startsWith('//', index)) {
      end = body.indexOf('\n', index);
      if (end < 0) end = body.length;
    } else if (body[index] === '"' || body.startsWith('@"', index) || body.startsWith('$"', index)) {
      const verbatim = body[index] === '@';
      end = body.indexOf('"', index) + 1;
      while (end < body.length) {
        if (!verbatim && body[end] === '\\') end += 2;
        else if (body[end] === '"' && verbatim && body[end + 1] === '"') end += 2;
        else if (body[end] === '"') { end += 1; break; }
        else end += 1;
      }
    } else if (body[index] === '{') {
      depth += 1;
    } else if (body[index] === '}') {
      depth -= 1;
      index = end;
      continue;
    }
    if (depth === 0) result += body.slice(index, end);
    index = end;
  }
  return result;
}

/** Классы с особым разбором: числа (`*Limits`, `*Format`) и шаблоны (`*Patterns`). */
const NOT_A_DICTIONARY = /(?:Limits|Format|Patterns)$/;

/**
 * Словари кодов, которые ходят по сети строками: состояния, типы, причины, коды отказов, маршруты.
 *
 * Класс `*Names` — словарь по имени: из него берутся `public const string`, а остальное (список
 * «все», проверка) — производное от значений, а не значение с провода. Любой другой статический
 * класс тоже словарь, если все его константы — строки: `SupportedLocales`, `AdRoutes`,
 * `PlayerShellWarningKinds`. Раньше генератор брал только `*Names`, и клиенты держали копии
 * остальных классов руками. Класс, где строка соседствует с числом (`ShellPipeProtocol`), —
 * не словарь, а описание протокола: он остаётся серверным.
 */
export function parseNames(contractsRoot: string): ContractNames[] {
  const found: ContractNames[] = [];
  for (const file of sourceFiles(contractsRoot)) {
    const source = readFileSync(file, 'utf8');
    const relative = file.slice(contractsRoot.length + 1).split(sep).join('/');
    for (const match of source.matchAll(/public\s+static\s+class\s+([A-Za-z0-9_]+)\s*\{/g)) {
      const name = match[1];
      if (NOT_A_DICTIONARY.test(name)) continue;
      const open = match.index! + match[0].length - 1;
      const body = topLevel(source.slice(open + 1, matching(source, open, '{', '}')));
      const constants = [...body.matchAll(/public\s+const\s+([A-Za-z0-9_.]+)\s+([A-Za-z0-9_]+)\s*=\s*([^;]+);/g)];
      const byName = name.endsWith('Names');
      if (!byName && (constants.length === 0 || constants.some((constant) => constant[1] !== 'string'))) continue;
      const values: ContractNames['values'] = [];
      for (const constant of constants) {
        if (constant[1] !== 'string') continue;
        const expression = constant[3].trim();
        // `nameof(RegisterDeviceAsync)` — это и есть строка «RegisterDeviceAsync».
        const literal = /^"([^"\\]*)"$/.exec(expression) ?? /^nameof\(([A-Za-z0-9_]+)\)$/.exec(expression);
        if (literal === null) {
          // Строка из выражения (`= Other.Code`, `$"..."`) в словаре по имени молча пропускалась
          // всегда; в новом словаре это отказ: клиент получил бы класс без половины значений.
          if (byName) continue;
          throw new Error(`${name} (${relative}): константа ${constant[2]} — не строковый литерал, генератор её не перенесёт.`);
        }
        values.push({ name: constant[2], value: literal[1], doc: docAbove(body, constant.index!) });
      }
      if (values.length === 0) continue;
      found.push({ name, file: relative, doc: docAbove(source, match.index!), values });
    }
  }
  const byName = new Map<string, string>();
  for (const names of found) {
    const other = byName.get(names.name);
    if (other !== undefined) throw new Error(`Словарь ${names.name} объявлен дважды: ${other} и ${names.file}.`);
    byName.set(names.name, names.file);
  }
  return found.sort((left, right) => left.name.localeCompare(right.name));
}

/**
 * Шаблоны проверки: `public static class GameLibraryPatterns { public const string SteamAppId = @"^[0-9]+$"; }`.
 * Сервер строит из той же строки `[GeneratedRegex]`, экраны — `RegExp`, и правило ввода живёт в
 * одном месте. Флаг пишется соседней константой `XOptions` типа `RegexOptions` — её же получает
 * атрибут на сервере. Понятен только `IgnoreCase`: остальные флаги в JS и Dart означают другое или
 * не существуют, и молча их потерять хуже, чем отказаться.
 */
export interface ContractPatterns {
  name: string;
  file: string;
  doc: string[];
  values: { name: string; source: string; ignoreCase: boolean; doc: string[] }[];
}

/** Тело строкового литерала C#: дословного (`@"..."`, кавычка удвоена) или обычного (escape как в JSON). */
function stringLiteral(expression: string, where: string): string {
  const text = expression.trim();
  const verbatim = /^@"((?:[^"]|"")*)"$/.exec(text);
  if (verbatim !== null) return verbatim[1].replace(/""/g, '"');
  if (/^"(?:[^"\\]|\\.)*"$/.test(text)) return JSON.parse(text) as string;
  throw new Error(`${where}: «${expression}» — не строковый литерал.`);
}

export function parsePatterns(contractsRoot: string): ContractPatterns[] {
  const found: ContractPatterns[] = [];
  for (const file of sourceFiles(contractsRoot)) {
    const source = readFileSync(file, 'utf8');
    const relative = file.slice(contractsRoot.length + 1).split(sep).join('/');
    for (const match of source.matchAll(/public\s+static\s+class\s+([A-Za-z0-9_]+Patterns)\s*\{/g)) {
      const open = match.index! + match[0].length - 1;
      const body = topLevel(source.slice(open + 1, matching(source, open, '{', '}')));
      const where = `${match[1]} (${relative})`;
      const constants = [...body.matchAll(/public\s+const\s+([A-Za-z0-9_.]+)\s+([A-Za-z0-9_]+)\s*=\s*([^;]+);/g)];
      const options = new Map<string, string>();
      const values: ContractPatterns['values'] = [];
      for (const constant of constants) {
        if (constant[1] === 'RegexOptions') {
          options.set(constant[2], constant[3].trim());
          continue;
        }
        if (constant[1] !== 'string') throw new Error(`${where}: константа ${constant[2]} типа ${constant[1]} — в классе шаблонов только строки и RegexOptions.`);
        values.push({ name: constant[2], source: stringLiteral(constant[3], where), ignoreCase: false, doc: docAbove(body, constant.index!) });
      }
      for (const [optionName, expression] of options) {
        const pattern = values.find((value) => `${value.name}Options` === optionName);
        if (pattern === undefined) throw new Error(`${where}: ${optionName} не называет шаблон — ждётся имя шаблона и Options.`);
        if (expression !== 'RegexOptions.IgnoreCase') throw new Error(`${where}: ${optionName} = ${expression}; генератор переносит только RegexOptions.IgnoreCase.`);
        pattern.ignoreCase = true;
      }
      if (values.length === 0) continue;
      found.push({ name: match[1], file: relative, doc: docAbove(source, match.index!), values });
    }
  }
  return found.sort((left, right) => left.name.localeCompare(right.name));
}

/** `24 * 60`, `100_000_000`, `2 * 1024 * 1024`: только числа, `_`, `+`, `*` и скобки. */
function numericExpression(expression: string, where: string): number {
  const text = expression.replace(/_/g, '').trim();
  if (!/^[\d\s+*()]+$/.test(text)) throw new Error(`${where}: константа «${expression}» не число и не произведение чисел.`);
  const value = Function(`"use strict"; return (${text});`)() as number;
  if (!Number.isSafeInteger(value)) throw new Error(`${where}: «${expression}» выходит за точные целые JavaScript.`);
  return value;
}

/**
 * Классы `*Limits` и `*Format`: целые константы и списки целых (`IReadOnlyList<long> X = [1, 2]`).
 * Остальное в таком классе (TimeSpan, проверки) — производное или серверное, на провод не идёт.
 */
export function parseConstants(contractsRoot: string): ContractConstants[] {
  const found: ContractConstants[] = [];
  for (const file of sourceFiles(contractsRoot)) {
    const source = readFileSync(file, 'utf8');
    const relative = file.slice(contractsRoot.length + 1).split(sep).join('/');
    for (const match of source.matchAll(/public\s+static\s+class\s+([A-Za-z0-9_]+(?:Limits|Format))\s*\{/g)) {
      const open = match.index! + match[0].length - 1;
      const body = source.slice(open + 1, matching(source, open, '{', '}'));
      const where = `${match[1]} (${relative})`;
      const values: ContractConstants['values'] = [];
      for (const constant of body.matchAll(/public\s+const\s+(int|long)\s+([A-Za-z0-9_]+)\s*=\s*([^;]+);/g)) {
        values.push({ name: constant[2], type: constant[1] as 'int' | 'long', value: numericExpression(constant[3], where), doc: docAbove(body, constant.index!) });
      }
      for (const list of body.matchAll(/public\s+static\s+readonly\s+IReadOnlyList<(int|long)>\s+([A-Za-z0-9_]+)\s*=\s*\[([^\]]*)\]\s*;/g)) {
        const items = list[3].split(',').map((item) => item.trim()).filter((item) => item.length > 0).map((item) => numericExpression(item, where));
        values.push({ name: list[2], type: list[1] as 'int' | 'long', value: items, doc: docAbove(body, list.index!) });
      }
      if (values.length === 0) continue;
      found.push({ name: match[1], file: relative, doc: docAbove(source, match.index!), values });
    }
  }
  const byName = new Map<string, string>();
  for (const constants of found) {
    const other = byName.get(constants.name);
    if (other !== undefined) throw new Error(`Класс ${constants.name} объявлен дважды: ${other} и ${constants.file}.`);
    byName.set(constants.name, constants.file);
  }
  return found.sort((left, right) => left.name.localeCompare(right.name));
}
