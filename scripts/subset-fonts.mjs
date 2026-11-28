// Optional, run once: subsets the brand-kit fonts to Latin and writes woff2 files to site/fonts.
// Needs the subset-font package (npm i subset-font in any folder), run from that folder:
//   node <repo>/scripts/subset-fonts.mjs <brand-kit-dir> <repo>/site/fonts
// Uses createRequire on the working directory so the package resolves from where you run it.
import { createRequire } from 'node:module';
import { join } from 'node:path';
const subsetFont = createRequire(join(process.cwd(), 'noop.js'))('subset-font');
import { readFileSync, writeFileSync } from 'node:fs';
const [,, kit, out] = process.argv;
let text = '';
for (let c = 0x20; c <= 0x7e; c++) text += String.fromCodePoint(c);
for (let c = 0xa0; c <= 0xff; c++) text += String.fromCodePoint(c);
text += '–—‘’“”•…←↑→↓−  ·′″●';
const jobs = [
  ['InterTight-Variable.ttf', 'InterTight-Variable.latin.woff2'],
  ['InstrumentSerif-Regular.ttf', 'InstrumentSerif-Regular.latin.woff2'],
  ['InstrumentSerif-Italic.ttf', 'InstrumentSerif-Italic.latin.woff2'],
  ['DepartureMono-Regular.otf', 'DepartureMono-Regular.latin.woff2'],
];
for (const [src, dst] of jobs) {
  const buf = await subsetFont(readFileSync(`${kit}/${src}`), text, { targetFormat: 'woff2' });
  writeFileSync(`${out}/${dst}`, buf);
  console.log(dst, buf.length);
}
