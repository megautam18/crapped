/**
 * Captures the README screenshots from a production preview, using the built-in demo chat
 * (src/ui/demo.ts, made-up names only).
 *
 *   npm run build && npm run preview          # terminal 1 (serves the production headers)
 *   node scripts/screenshots/capture.mjs [outDir]
 *
 * Needs Playwright (`npm i -g playwright`, or set PLAYWRIGHT to its index.mjs) and Chrome
 * (CHROME_PATH, default /usr/bin/google-chrome). Writes raw PNGs per card plus a summary of console
 * errors; pick the shots for docs/screenshots/ by hand. Fails if the page logs a CSP violation.
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

const [outDir = 'screenshots-raw'] = process.argv.slice(2);
const { chromium } = await import(process.env.PLAYWRIGHT ?? 'playwright');
const URL = process.env.PREVIEW_URL ?? 'http://localhost:4173/';
mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  args: ['--autoplay-policy=no-user-gesture-required', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, acceptDownloads: true });
const page = await context.newPage();
const problems = [];
page.on('console', (m) => {
  if (m.type() === 'error' || /Content Security Policy|Refused to/.test(m.text())) problems.push(m.text());
});
page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
const shot = (name) => page.screenshot({ path: join(outDir, `${name}.png`) });

await page.goto(URL);
await page.waitForTimeout(1200);
await shot('landing');
await page.getByRole('button', { name: /^group$/i }).click();
await page.getByRole('button', { name: 'Make the Wrapped' }).waitFor();
await page.getByRole('button', { name: /^mild$/i }).click().catch(() => {});
await page.waitForTimeout(600);
await shot('setup');
await page.getByRole('button', { name: 'Make the Wrapped' }).click();
await page.waitForTimeout(4000);
await shot('picker');

/** Plays a story card by card; returns how many cards it had. */
async function story(prefix, max = 20) {
  await page.waitForTimeout(2600);
  let n = 0;
  for (let i = 0; i < max; i++) {
    await shot(`${prefix}-${String(i + 1).padStart(2, '0')}`);
    n = i + 1;
    const before = await page.evaluate(() => document.body.innerText.slice(0, 400));
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(2600);
    const after = await page.evaluate(() => document.body.innerText.slice(0, 400));
    if (after === before) break;
  }
  return n;
}

await page.getByRole('button', { name: /^The group Wrapped:/ }).click();
const groupCards = await story('group');
// export the current (last) card as an image
const dl = page.waitForEvent('download', { timeout: 20000 }).catch(() => null);
await page.getByRole('button', { name: /Download this card|Share this card/ }).first().click().catch(() => {});
const download = await dl;
if (download) await download.saveAs(join(outDir, 'export-group-last.png'));
await page.keyboard.press('Escape');
await page.waitForTimeout(1500);
// second story in another skin: pick who you are, then play your own Wrapped
await page.getByRole('button', { name: /orbit/i }).first().click().catch(() => {});
await page.getByRole('button', { name: /^Jake Miller$/ }).first().click();
await page.waitForTimeout(800);
await shot('picker-me');
await page.getByRole('button', { name: /^Your Wrapped:/ }).click();
const memberCards = await story('member');
await browser.close();

console.log(JSON.stringify({ groupCards, memberCards, exported: Boolean(download), problems }, null, 2));
if (problems.some((p) => /Content Security Policy|Refused to/.test(p))) process.exit(1);
