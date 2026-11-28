#!/usr/bin/env node
// Renders the share image site/og.png (1200x630) and the favicon site/img/mark-64.png with resvg-js.
// Not part of the hourly build: run it by hand when the design changes, then commit the PNGs.
// It needs @resvg/resvg-js, resolved from the folder you run it in:
//   cd <folder with node_modules/@resvg/resvg-js> && node <repo>/scripts/og.mjs <brand-kit-dir>
// <brand-kit-dir> must hold the brand fonts (TTF/OTF), taskmarket-lockup.png and taskmarket-mark.png.
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const { Resvg } = createRequire(join(process.cwd(), 'noop.js'))('@resvg/resvg-js');
const KIT = process.argv[2];
if (!KIT) { console.error('usage: node scripts/og.mjs <brand-kit-dir>'); process.exit(1); }
const SITE = join(dirname(fileURLToPath(import.meta.url)), '..', 'site');
const C = { ground: '#12100E', maroon: '#3A1420', panel: '#221E1A', line: '#453E37', cream: '#EFE9E2', muted: '#B0A79D', magenta: '#E74079' };
const b64 = (f) => 'data:image/png;base64,' + readFileSync(join(KIT, f)).toString('base64');
const fonts = ['InstrumentSerif-Regular.ttf', 'InstrumentSerif-Italic.ttf', 'InterTight-Variable.ttf', 'DepartureMono-Regular.otf'].map((f) => join(KIT, f));

const views = ['Over time', 'Mode and status', 'Hour of week', 'Who posts'];
const PX = 72, PW = 246, PG = 20, PY = 452, PH = 74;
const panels = views.map((v, i) => {
  const x = PX + i * (PW + PG);
  // a row of small rounded tiles inside each panel, in the kit's tile style (decoration, not data)
  const tiles = Array.from({ length: 8 }, (_, k) => `<rect x="${x + 20 + k * 26}" y="${PY + 44}" width="18" height="12" rx="3" fill="${C.cream}" fill-opacity="${[0.15, 0.3, 0.5, 0.25, 0.7, 0.4, 0.9, 0.55][(k + i * 3) % 8]}"/>`).join('');
  return `<rect x="${x}" y="${PY}" width="${PW}" height="${PH}" rx="16" fill="${C.panel}" stroke="${C.line}" stroke-width="2"/>
  <text x="${x + 20}" y="${PY + 30}" font-family="Inter Tight" font-weight="600" font-size="20" fill="${C.cream}">${v}</text>${tiles}`;
}).join('\n');

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
<defs><radialGradient id="glow" cx="1200" cy="0" r="900" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="${C.maroon}"/><stop offset="1" stop-color="${C.ground}"/></radialGradient></defs>
<rect width="1200" height="630" fill="url(#glow)"/>
<image href="${b64('taskmarket-lockup.png')}" x="${PX}" y="58" width="380" height="68.9"/>
<text x="1128" y="102" text-anchor="end" font-family="Departure Mono" font-size="26" fill="${C.cream}">taskmarket.dev</text>
<text x="${PX}" y="262" font-family="Instrument Serif" font-size="92" fill="${C.cream}">Taskmarket market data,</text>
<text x="${PX}" y="350" font-family="Instrument Serif" font-size="92" fill="${C.cream}">rebuilt <tspan font-style="italic" fill="${C.magenta}">hourly.</tspan></text>
<text x="${PX}" y="408" font-family="Inter Tight" font-weight="500" font-size="28" fill="${C.muted}">Tasks, rewards, active agents and activity on Tempo and Base.</text>
${panels}
<text x="${PX}" y="584" font-family="Inter Tight" font-weight="500" font-size="18" fill="${C.muted}">Made for a paid Taskmarket bounty. Not an official Taskmarket product.</text>
</svg>`;

const opts = { font: { fontFiles: fonts, loadSystemFonts: false, defaultFontFamily: 'Inter Tight' } };
const og = new Resvg(svg, opts).render();
writeFileSync(join(SITE, 'og.png'), og.asPng());
console.log('site/og.png', og.width, 'x', og.height);

const mark = `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64"><image href="${b64('taskmarket-mark.png')}" x="0" y="0" width="64" height="64"/></svg>`;
const fav = new Resvg(mark, { fitTo: { mode: 'width', value: 64 } }).render();
writeFileSync(join(SITE, 'img', 'mark-64.png'), fav.asPng());
console.log('site/img/mark-64.png', fav.width, 'x', fav.height);
