import dns from 'dns';
import http from 'http';
import https from 'https';
import net from 'net';

// Fetch a URL supplied by an API user without letting it reach this server's
// own network (loopback, Docker bridges, LAN, cloud metadata). The address is
// checked inside the socket's own DNS lookup, so a hostname cannot pass the
// check and then resolve to something else when the connection is made.

const blocked = new net.BlockList();
for (const [addr, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as [string, number][]) blocked.addSubnet(addr, prefix, 'ipv4');

// Only global unicast IPv6 is allowed; these are the ranges inside it that
// are reserved or that embed an IPv4 address.
const globalV6 = new net.BlockList();
globalV6.addSubnet('2000::', 3, 'ipv6');
const blockedV6 = new net.BlockList();
for (const [addr, prefix] of [
  ['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20],
] as [string, number][]) blockedV6.addSubnet(addr, prefix, 'ipv6');

export function isPublicAddress(ip: string): boolean {
  const family = net.isIP(ip);
  if (family === 4) return !blocked.check(ip, 'ipv4');
  if (family === 6) return globalV6.check(ip, 'ipv6') && !blockedV6.check(ip, 'ipv6');
  return false;
}

const guardedLookup: net.LookupFunction = (hostname, options, callback) => {
  dns.lookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err, '', 0);
    const list = addresses as dns.LookupAddress[];
    if (list.length === 0 || list.some(a => !isPublicAddress(a.address))) {
      return callback(new Error('address is not public'), '', 0);
    }
    if (options.all) (callback as (e: null, a: dns.LookupAddress[]) => void)(null, list);
    else callback(null, list[0].address, list[0].family);
  });
};

export interface PublicFetchOptions {
  maxBytes: number;
  timeoutMs?: number;
  maxRedirects?: number;
}

function requestOnce(url: URL, maxBytes: number, signal: AbortSignal): Promise<{ redirect: string } | { contentType: string; body: Buffer }> {
  return new Promise((resolve, reject) => {
    const client = url.protocol === 'https:' ? https : http;
    // agent: false → never reuse a pooled socket that skipped the lookup check.
    const req = client.get(url, { lookup: guardedLookup, agent: false, signal, headers: { Accept: 'image/*' } }, (res) => {
      const status = res.statusCode ?? 0;
      if (status >= 300 && status < 400 && res.headers.location) {
        res.destroy();
        resolve({ redirect: res.headers.location });
        return;
      }
      if (status !== 200) {
        res.destroy();
        reject(new Error(`HTTP ${status}`));
        return;
      }
      const chunks: Buffer[] = [];
      let size = 0;
      res.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > maxBytes) {
          res.destroy(new Error('response too large'));
          return;
        }
        chunks.push(chunk);
      });
      res.on('end', () => resolve({
        contentType: (res.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase(),
        body: Buffer.concat(chunks),
      }));
      res.on('error', reject);
    });
    req.on('error', reject);
  });
}

/** GET an image from the public internet. Throws on anything else. */
export async function fetchPublicImage(rawUrl: string, opts: PublicFetchOptions): Promise<{ contentType: string; body: Buffer }> {
  const signal = AbortSignal.timeout(opts.timeoutMs ?? 15_000);
  let url = new URL(rawUrl);
  for (let hop = 0; hop <= (opts.maxRedirects ?? 3); hop++) {
    if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('only http(s) is allowed');
    // Literal IPs never go through DNS lookup, so check them here.
    const host = url.hostname.replace(/^\[|\]$/g, '');
    if (net.isIP(host) && !isPublicAddress(host)) throw new Error('address is not public');
    const result = await requestOnce(url, opts.maxBytes, signal);
    if ('redirect' in result) {
      url = new URL(result.redirect, url);
      continue;
    }
    if (!result.contentType.startsWith('image/')) throw new Error('not an image');
    return result;
  }
  throw new Error('too many redirects');
}
