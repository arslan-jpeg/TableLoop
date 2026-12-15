// Draws the PNG icons that phones need from public/icon.svg. Run it again only when the logo changes: npx tsx scripts/icons.ts
import fs from 'node:fs';
import { chromium } from '@playwright/test';

const svg = fs.readFileSync('public/icon.svg', 'utf8'), square = svg.replace(' rx="14"', '');
const browser = await chromium.launch({ channel: 'msedge' });
// "maskable" icons are cut to a circle by some phones, so the drawing is smaller and the colour reaches the edge.
for (const [file, size, art, scale] of [['icon-192.png', 192, svg, 1], ['icon-512.png', 512, svg, 1], ['icon-maskable-512.png', 512, square, 0.8], ['apple-icon.png', 180, square, 1]] as const) {
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  await page.setContent(`<body style="margin:0;background:${art === square ? '#39431f' : 'transparent'};display:grid;place-items:center;height:100vh"><div style="width:${size * scale}px;height:${size * scale}px">${art}</div></body>`);
  await page.screenshot({ path: file === 'apple-icon.png' ? `src/app/${file}` : `public/${file}`, omitBackground: true });
  await page.close();
}
await browser.close();
console.log('Icons written.');
