import { describe, expect, it } from 'bun:test';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { AUDIT_ACTION_CODES, AUDIT_SOURCE_APPS, AUDIT_TARGET_TYPES } from './auditActionLabels';

const repoRoot = join(import.meta.dir, '..', '..', '..');
const api = join(repoRoot, 'src', 'AFK4.Platform.Api');
const read = (path: string) => readFileSync(path, 'utf8');
const locales = ['ru', 'en', 'tg'].map((loc) => ({
  loc, strings: JSON.parse(read(join(repoRoot, 'locales', `${loc}.json`))) as Record<string, string>
}));
const constants = (path: string) => [...read(path).matchAll(/const string \w+\s*=\s*"([^"]+)"/g)].map((match) => match[1]);
const missing = (keys: readonly string[]) =>
  locales.flatMap(({ loc, strings }) => keys.filter((key) => !strings[key]?.trim()).map((key) => `${loc}: ${key}`));

function serverSources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (['bin', 'obj', 'Migrations'].includes(name)) return [];
    if (statSync(path).isDirectory()) return serverSources(path);
    return name.endsWith('.cs') ? [path] : [];
  });
}

describe('словарь журнала действий', () => {
  const actions = constants(join(api, 'Audit', 'AuditActionNames.cs'));

  it('знает каждый код действия сервера и ни одного лишнего', () => {
    expect(actions.length).toBeGreaterThan(200);
    expect([...AUDIT_ACTION_CODES].sort()).toEqual([...actions].sort());
  });

  it('называет каждое действие, объект и источник на трёх языках', () => {
    expect(missing([
      ...actions.map((code) => `audit.action.${code}`),
      ...AUDIT_TARGET_TYPES.map((type) => `audit.target.${type}`),
      ...AUDIT_SOURCE_APPS.map((app) => `audit.source.${app}`)
    ])).toEqual([]);
  });

  it('разные действия названы по-разному, иначе их не различить в фильтре и отчёте', () => {
    for (const { strings } of locales) {
      const labels = actions.map((code) => strings[`audit.action.${code}`]);
      expect(labels.filter((label, index) => labels.indexOf(label) !== index)).toEqual([]);
    }
  });

  it('знает каждый тип объекта и источник, которые пишет сервер', () => {
    const source = serverSources(api).map(read).join('\n');
    const targets = [
      ...source.matchAll(/AuditActionNames\.\w+,\s*(?:targetType:\s*)?"([A-Z]\w+)"/g),
      ...source.matchAll(/(?:TargetType:|targetType:)\s*"(\w+)"/g),
      ...source.matchAll(/const string \w*Target\w* = "(\w+)"/g)
    ].map((match) => match[1]);
    const apps = [...source.matchAll(/(?:SourceApp:\s*|"Succeeded",\s*)"(\w+)"/g)].map((match) => match[1]);
    expect(targets.length).toBeGreaterThan(100);
    expect([...new Set(targets)].filter((type) => !AUDIT_TARGET_TYPES.includes(type))).toEqual([]);
    expect([...new Set(apps)].filter((app) => !AUDIT_SOURCE_APPS.includes(app))).toEqual([]);
  });

  it('называет каждое фоновое задание сервера на трёх языках', () => {
    const jobs = constants(join(api, 'Platform', 'Health', 'PlatformJobNames.cs'));
    expect(jobs.length).toBeGreaterThan(15);
    expect(missing(jobs.map((job) => `platform.health.job.${job}`))).toEqual([]);
  });
});
