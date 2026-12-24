import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { GUIDES, PROCEDURE_GROUPS, PROCEDURE_RULES, PROCEDURE_WARNINGS, PROCEDURE_WEEKLY_CHECK, PROCEDURES, procedureText } from '@vitalhis/shared';

/**
 * The procedures tell the admin team which button to click, so they must follow the app. When one of
 * these fails, a name changed in the app: correct the procedure (and check its steps are still right).
 */
const root = fileURLToPath(new URL('../../../', import.meta.url));
/** Text about the app rather than the app itself. */
const NOT_THE_APP = /(^|[\\/])(procedures|guides|help|[a-z-]+[.-]help)\.tsx?$/;
/** Labels the app builds: the piece of source that builds them. */
const BUILT: Record<string, string> = { 'Approve and mark': '`mark ${mark.size}`', 'Make version 2': 'Make version {', 'Mark as Holiday': 'Mark as {holidayStatus}' };
const source = ['apps/web/src', 'packages/shared/src']
  .flatMap((dir) => readdirSync(join(root, dir), { recursive: true, encoding: 'utf8' }).map((f) => join(root, dir, f)))
  .filter((f) => /\.tsx?$/.test(f) && !NOT_THE_APP.test(f))
  .map((f) => readFileSync(f, 'utf8'))
  .join('\n')
  .replaceAll('&apos;', '’')
  .replaceAll("\\'", '’');

const texts = [
  ...PROCEDURES.flatMap((p) => [p.first, ...p.branches].flatMap((s) => [...(s?.therapist ?? []), ...(s?.client ?? []), ...(s?.schedule ?? []), ...(s && 'app' in s && s.app ? [s.app] : [])])),
  ...[...PROCEDURE_RULES, ...PROCEDURE_WEEKLY_CHECK].map((r) => r.text),
  ...PROCEDURE_WARNINGS.map((w) => w.means),
];
const named = [...new Set(texts.flatMap((t) => [...t.matchAll(/\*\*(.+?)\*\*/g)].map((m) => m[1]!)))];

describe('scheduling procedures', () => {
  it('name buttons, tabs, fields and statuses as the app does', () => {
    expect(named.length).toBeGreaterThan(50);
    expect(named.filter((n) => !source.includes(BUILT[n] ?? n))).toEqual([]);
  });

  it('quote warnings as the app writes them', () => {
    expect(PROCEDURE_WARNINGS.flatMap((w) => [...w.says]).filter((s) => s.split('…').some((part) => !source.includes(part.trim())))).toEqual([]);
  });

  it('only link to procedures and guides that exist', () => {
    const ids = PROCEDURES.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    const links = [...PROCEDURES.flatMap((p) => p.branches.flatMap((b) => b.next ?? [])), ...PROCEDURE_WARNINGS.map((w) => w.go)];
    expect(links.filter((id) => !ids.includes(id))).toEqual([]);
    const guides = new Set(GUIDES.map((g) => g.id));
    expect(PROCEDURES.flatMap((p) => p.guides).filter((id) => !guides.has(id))).toEqual([]);
    expect(PROCEDURE_GROUPS.every((g) => g.procedures.length)).toBe(true);
  });

  it('gives the assistant plain text, saying where nothing changes', () => {
    const text = procedureText(PROCEDURES.find((p) => p.id === 'time-off')!);
    expect(text.answers[1]).toMatchObject({ answer: 'No', clientProfile: 'no change', schedule: 'no change' });
    expect(JSON.stringify(PROCEDURES.map(procedureText))).not.toMatch(/\*\*/);
  });
});
