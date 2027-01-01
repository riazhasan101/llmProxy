import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createApp } from '../../app.js';
import { initDb } from '../../db/index.js';

const publicDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../client/public');

describe('Android app link file', () => {
  const previous = process.env.CLIENT_DIST;
  beforeAll(() => {
    process.env.ENCRYPTION_KEY = '0'.repeat(64);
    process.env.CLIENT_DIST = publicDir;
    initDb(':memory:');
  });
  afterAll(() => {
    if (previous === undefined) delete process.env.CLIENT_DIST;
    else process.env.CLIENT_DIST = previous;
  });

  it('serves /.well-known/assetlinks.json as JSON, not the app page', async () => {
    const server = createApp().listen(0);
    const { port } = server.address() as any;
    const res = await fetch(`http://127.0.0.1:${port}/.well-known/assetlinks.json`);
    server.close();
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('application/json');
    expect(await res.json()).toEqual(
      JSON.parse(fs.readFileSync(path.join(publicDir, '.well-known/assetlinks.json'), 'utf8')),
    );
  });
});
