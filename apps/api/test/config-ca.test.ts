import { readFileSync } from 'node:fs';
import { X509Certificate } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { readCa } from '../src/config.ts';

// A certificate pasted into a hosting panel arrives quoted, escaped or folded onto one line.
describe('DATABASE_SSL_CA', () => {
  const pem = readFileSync(new URL('../supabase-ca.crt', import.meta.url), 'utf8').trim();
  const cases = {
    plain: pem,
    quoted: `"${pem}"`,
    escaped: pem.replace(/\n/g, '\\n'),
    oneLine: pem.replace(/\n/g, ' '),
    noBreaks: pem.replace(/\n/g, ''),
  };
  for (const [name, value] of Object.entries(cases)) {
    it(`reads a ${name} certificate`, () => {
      expect(new X509Certificate(readCa(value)).subject).toBe(new X509Certificate(pem).subject);
    });
  }
});
