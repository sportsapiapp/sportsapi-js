import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { SportsAPI, VERSION } from '../src/index.js';

const root = path.resolve(import.meta.dirname, '..');
const spec = JSON.parse(readFileSync(path.resolve(root, 'openapi.json'), 'utf8')) as {
  paths: Record<string, Record<string, { operationId: string }>>;
};

describe('generated surface', () => {
  it('has one method per operation in the spec (the stream tag aside)', () => {
    const client = new SportsAPI({ apiKey: 'k', fetch: () => Promise.reject(new Error('unused')) });
    const ids = Object.values(spec.paths).flatMap((p) => Object.values(p).map((o) => o.operationId));
    for (const id of ids) {
      const [tag, action] = id.split('.') as [string, string];
      if (tag === 'stream') continue;
      const ns: unknown = Reflect.get(client, tag);
      const method: unknown = typeof ns === 'object' && ns !== null ? Reflect.get(ns, action) : undefined;
      expect(typeof method, id).toBe('function');
    }
  });

  it('is not stale against openapi.json — run `pnpm generate`', () => {
    expect(() => execFileSync(process.execPath, ['scripts/generate.ts', '--check'], { cwd: root, stdio: 'pipe' })).not.toThrow();
  });

  it('keeps VERSION equal to package.json', () => {
    expect(VERSION).toBe((JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')) as { version: string }).version);
  });
});
