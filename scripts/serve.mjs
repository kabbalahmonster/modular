#!/usr/bin/env node
/* Tiny static server for testing the built bundle:  npm run build && npm run serve
 * It binds to every interface by default so phones on the same LAN can open it.
 * Override with HOST=127.0.0.1 and/or PORT=9000 when a local-only/custom server is
 * preferable. Plain LAN HTTP is not a browser "secure context"; see README/NATIVE. */
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { networkInterfaces } from 'node:os';
import { dirname, extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'www');
const port = +process.env.PORT || 8080;
const host = process.env.HOST || '0.0.0.0';
const isPrivateV4 = address => {
  const [a, b] = address.split('.').map(Number);
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254);
};
const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };

const server = createServer(async (req, res) => {
  try {
    let p = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^(\.\.[/\\])+/, '');
    let f = join(root, p);
    if ((await stat(f).catch(() => null))?.isDirectory()) f = join(f, 'index.html');
    const body = await readFile(f);
    res.writeHead(200, { 'Content-Type': types[extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(body);
  } catch { res.writeHead(404); res.end('not found'); }
});

server.on('error', err => {
  console.error(`could not serve www/ on ${host}:${port}: ${err.message}`);
  process.exitCode = 1;
});

server.listen(port, host, () => {
  console.log(`serving www/ on ${host}:${port}`);
  console.log(`  local:   http://localhost:${port}`);
  if (host === '0.0.0.0' || host === '::') {
    const addresses = Object.values(networkInterfaces()).flat().filter(a => a && a.family === 'IPv4' && !a.internal);
    const unique = [...new Set(addresses.map(a => a.address))];
    const lan = unique.filter(isPrivateV4);
    lan.forEach(address => console.log(`  mobile:  http://${address}:${port}`));
    if (!lan.length) {
      console.log('  mobile:  no private LAN address detected');
      unique.forEach(address => console.log(`  network: http://${address}:${port} (non-private address)`));
      if (unique.length) console.log('  warning: binding to all interfaces may expose this dev server outside your LAN');
    }
  }
});
