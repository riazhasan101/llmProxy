import crypto from 'crypto';
import fs from 'fs';

/** CSP hashes for the inline scripts of the built index.html (theme bootstrap). */
export function inlineScriptHashes(indexHtmlPath: string): string[] {
  let html: string;
  try {
    html = fs.readFileSync(indexHtmlPath, 'utf8');
  } catch {
    return []; // API-only run without a built dashboard
  }
  return [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)]
    // Browsers normalize CRLF before hashing.
    .map(m => `'sha256-${crypto.createHash('sha256').update(m[1].replace(/\r\n?/g, '\n')).digest('base64')}'`);
}
