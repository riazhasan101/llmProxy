import { describe, it, expect, afterEach, vi } from 'vitest';
import dns from 'dns';
import http from 'http';
import { fetchPublicImage, isPublicAddress } from '../../lib/safe-fetch.js';

describe('fetchPublicImage', () => {
  afterEach(() => vi.restoreAllMocks());

  it('classifies internal and public addresses', () => {
    for (const ip of ['127.0.0.1', '10.0.0.5', '172.19.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0',
      '::1', '::', 'fe80::1', 'fd00::1', '::ffff:127.0.0.1', '64:ff9b::7f00:1', '2002:7f00:1::', 'not-an-ip']) {
      expect(isPublicAddress(ip), ip).toBe(false);
    }
    for (const ip of ['1.1.1.1', '8.8.8.8', '2606:4700:4700::1111', '2001:4860:4860::8888']) {
      expect(isPublicAddress(ip), ip).toBe(true);
    }
  });

  it('never connects to an internal address, however it is written', async () => {
    let hits = 0;
    const server = http.createServer((_req, res) => { hits++; res.setHeader('Content-Type', 'image/png'); res.end('secret'); });
    await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
    const { port } = server.address() as { port: number };
    vi.spyOn(dns, 'lookup').mockImplementation(((_h: string, _o: unknown, cb: any) => cb(null, [{ address: '127.0.0.1', family: 4 }])) as any);
    for (const host of ['127.0.0.1', '2130706433', '0x7f000001', '127.1', '[::ffff:127.0.0.1]', 'localhost', 'rebind.example.com']) {
      await expect(fetchPublicImage(`http://${host}:${port}/x`, { maxBytes: 100 }), host).rejects.toThrow('address is not public');
    }
    await expect(fetchPublicImage('file:///etc/passwd', { maxBytes: 100 })).rejects.toThrow('only http(s)');
    expect(hits).toBe(0);
    server.close();
  });
});
