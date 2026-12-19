#!/usr/bin/env node
// Builds the published index.html from the private plaintext source.
//
//   Input : private/source.html   (plaintext document, never committed - see .gitignore)
//   Output: index.html            (lock screen + AES-256-GCM encrypted document)
//
// Usage:  node tools/build.mjs            (asks for the 6-digit PIN)
//         KRIZA_PIN=xxxxxx node tools/build.mjs
//
// Requires Node.js 18+ and no packages.

import { readFile, writeFile } from 'node:fs/promises';
import { webcrypto as crypto } from 'node:crypto';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE = path.join(ROOT, 'private', 'source.html');
const OUTPUT = path.join(ROOT, 'index.html');
const LOADER = path.join(ROOT, 'tools', 'loader.js');
const LOGO = path.join(ROOT, 'assets', 'idss-logo.png');   // official school logo - the only logo used

const ITERATIONS = 1_000_000;           // PBKDF2-SHA-256 work factor per PIN guess
const AAD = 'idss-doc-v1';
const PUBLIC_TITLE = 'IDSS – Zaštićeni dokument';

function fail(msg) { console.error(`GREŠKA: ${msg}`); process.exit(1); }

function between(src, start, end, label) {
  const a = src.indexOf(start);
  if (a < 0) fail(`U izvoru nije pronađen početak: ${label}`);
  const b = src.indexOf(end, a + start.length);
  if (b < 0) fail(`U izvoru nije pronađen kraj: ${label}`);
  return src.slice(a + start.length, b);
}

function askPin() {
  if (process.env.KRIZA_PIN) return Promise.resolve(process.env.KRIZA_PIN.trim());
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  return new Promise(res => rl.question('PIN (6 cifara): ', a => { rl.close(); res(a.trim()); }));
}

const b64 = bytes => Buffer.from(bytes).toString('base64');
const jsonForScript = v => JSON.stringify(v).replace(/</g, '\\u003c');

// ── 1. Read and split the plaintext source ──
const src = await readFile(SOURCE, 'utf8').catch(() => fail(`Nema izvora: ${SOURCE}`));

const title = between(src, '<title>', '</title>', 'title').trim();
const style = between(src, '<style>', '</style>', 'style');
const lockHtml = '<div id="lockScreen">' +
  between(src, '<div id="lockScreen">', '<!-- PROTECTED APPLICATION -->', 'lockScreen').trimEnd();

let appHtml = between(src, '<div id="protectedApp">', '<script>', 'protectedApp').trimEnd();
if (!appHtml.endsWith('</div>')) fail('protectedApp ne završava sa </div>');
appHtml = appHtml.slice(0, -'</div>'.length).trim();
const opens = (appHtml.match(/<div\b/g) || []).length;
const closes = (appHtml.match(/<\/div>/g) || []).length;
if (opens !== closes) fail(`protectedApp nije balansiran (<div> ${opens} / </div> ${closes})`);

const script = between(src, '<script>', '</script>', 'script');
const pinStart = script.indexOf('// ── 1.');
const pinEnd = script.indexOf('// ── 2.');
if (pinStart < 0 || pinEnd < 0) fail('Sekcije „// ── 1.“ i „// ── 2.“ nisu pronađene u skripti');
const appScript = script.slice(0, pinStart) + script.slice(pinEnd);

// The official logo replaces whatever logo the source defines (LOGO_SVG)
const logoRe = /const LOGO_SVG = `[\s\S]*?`;/;
if (!logoRe.test(appScript)) fail('LOGO_SVG nije pronađen');
const logoB64 = (await readFile(LOGO).catch(() => fail(`Nema logotipa: ${LOGO}`))).toString('base64');
const LOGO_HTML = `<img class="idss-logo" src="data:image/png;base64,${logoB64}" alt="Internationale Deutsche Schule Sarajevo" />`;
const appScriptFinal = appScript.replace(logoRe, () => 'const LOGO_SVG = window.IDSS_LOGO_HTML;');

// Functions called from onclick="" attributes must stay reachable after wrapping
const exported = [...new Set([...appHtml.matchAll(/on\w+="\s*([A-Za-z_$][\w$]*)\s*\(/g)].map(m => m[1]))]
  .filter(n => n !== 'lockDocument');
const wrappedJs = `(function(){'use strict';\n${appScriptFinal}\n${exported
  .map(n => `if (typeof ${n} === 'function') window.${n} = ${n};`).join('\n')}\n})();`;

// Only the official logo may appear anywhere in the document
if (/<circle\b|idss-wordmark"/.test(appHtml + appScriptFinal)) fail('Pronađen nezvanični logo (SVG) u dokumentu.');

// ── 2. Encrypt ──
const pin = await askPin();
if (!/^\d{6}$/.test(pin)) fail('PIN mora imati tačno 6 cifara.');

const enc = new TextEncoder();
const salt = crypto.getRandomValues(new Uint8Array(16));
const iv = crypto.getRandomValues(new Uint8Array(12));
const baseKey = await crypto.subtle.importKey('raw', enc.encode(pin), 'PBKDF2', false, ['deriveKey']);
const key = await crypto.subtle.deriveKey(
  { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ITERATIONS },
  baseKey, { name: 'AES-GCM', length: 256 }, false, ['encrypt']
);
const plain = enc.encode(JSON.stringify({ title, html: appHtml, js: wrappedJs }));
const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(AAD) }, key, plain));
const payload = { v: 1, kdf: 'PBKDF2-SHA-256', it: ITERATIONS, aad: AAD, salt: b64(salt), iv: b64(iv), ct: b64(ct) };

// ── 3. Assemble index.html ──
const loader = (await readFile(LOADER, 'utf8')).replace('__LOGO_HTML__', () => jsonForScript(LOGO_HTML));
const csp = [
  "default-src 'none'", "script-src 'unsafe-inline'", "style-src 'unsafe-inline'",
  'img-src data:', "font-src 'none'", "connect-src 'none'", "object-src 'none'",
  "base-uri 'none'", "form-action 'none'",
].join('; ');

const out = `<!DOCTYPE html>
<html lang="bs">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
<meta http-equiv="Content-Security-Policy" content="${csp}" />
<meta name="robots" content="noindex, nofollow, noarchive, nosnippet, noimageindex" />
<meta name="referrer" content="no-referrer" />
<link rel="icon" href="data:," />
<title>${PUBLIC_TITLE}</title>
<style>${style}</style>
<style>
  .idss-logo { display: block; height: 46px; width: auto; max-width: 100%; }
  #lockScreen .idss-logo { height: 58px; margin: 0 auto; }
  @media print { .idss-logo { height: 40px; } }
</style>
</head>
<body class="locked">

  ${lockHtml}

  <div id="protectedApp"></div>

<script id="payload" type="application/json">${jsonForScript(payload)}</script>
<script>
${loader}</script>
</body>
</html>
`;

// ── 4. Leak check: no word from the protected part may appear in the public file ──
const publicPart = (style + lockHtml + loader + PUBLIC_TITLE).toLowerCase();
const words = new Set(
  (appHtml + appScript).replace(/<[^>]*>/g, ' ').match(/[\p{L}\d][\p{L}\d.,-]{7,}/gu) || []
);
const leaks = [...words].filter(w => !publicPart.includes(w.toLowerCase()) && out.includes(w));
if (out.includes(pin)) leaks.push('<PIN>');
if (leaks.length) fail(`Zaštićeni sadržaj je vidljiv u index.html: ${leaks.slice(0, 10).join(', ')}`);

await writeFile(OUTPUT, out);
console.log(`OK: index.html (${(out.length / 1024).toFixed(0)} KB) · ${words.size} riječi provjereno, curenja nema · PBKDF2 ${ITERATIONS.toLocaleString('de-DE')} iteracija`);
