#!/usr/bin/env node
// Rewrites the relative og:url, og:image and twitter:image in site/index.html to absolute URLs,
// because link-preview crawlers need absolute image URLs. Run in CI with the Pages base URL:
//   node scripts/stamp-url.mjs https://<owner>.github.io/<repo>
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const base = (process.argv[2] || '').replace(/\/+$/, '');
if (!/^https:\/\/[^\s"'<>]+$/.test(base)) { console.error('usage: node scripts/stamp-url.mjs https://owner.github.io/repo'); process.exit(1); }
const file = join(dirname(fileURLToPath(import.meta.url)), '..', 'site', 'index.html');
let html = await readFile(file, 'utf8');
html = html
  .replace('<meta property="og:url" content="./">', `<meta property="og:url" content="${base}/">`)
  .replace('<meta property="og:image" content="./og.png">', `<meta property="og:image" content="${base}/og.png">`)
  .replace('<meta name="twitter:image" content="./og.png">', `<meta name="twitter:image" content="${base}/og.png">`);
if (!html.includes(`${base}/og.png`)) { console.error('stamp-url: meta tags not found'); process.exit(1); }
await writeFile(file, html);
console.log('Stamped', base);
