import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp, ensureWritableDataDir } from '../src/app.js';
import { loadConfig } from '../src/config.js';

const tmp: string[] = [];
const mkTmp = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'quire-start-'));
  tmp.push(d);
  return d;
};
afterEach(() => {
  for (const d of tmp.splice(0)) {
    fs.chmodSync(d, 0o700);
    fs.rmSync(d, { recursive: true, force: true });
  }
});

describe('startup on a fresh data directory', () => {
  it('creates the directory and database and runs migrations', async () => {
    const dataDir = path.join(mkTmp(), 'not', 'there', 'yet');
    const { app } = await buildApp({ config: loadConfig({}, { dataDir, offline: true, webDist: null }) });
    try {
      expect(fs.existsSync(path.join(dataDir, 'quire.db'))).toBe(true);
      const res = await app.inject({ method: 'GET', url: '/api/info' });
      expect(res.json()).toMatchObject({ needsSetup: true });
    } finally {
      await app.close();
    }
  });

  it.skipIf(process.getuid?.() === 0)('explains an unwritable data directory', () => {
    const parent = mkTmp();
    fs.chmodSync(parent, 0o500);
    expect(() => ensureWritableDataDir(path.join(parent, 'data'))).toThrow(/can't write to its data directory/);
  });
});
