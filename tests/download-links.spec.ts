import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';

const { version } = JSON.parse(readFileSync('package.json', 'utf8'));

test('landing page offers Windows Setup and both Mac disk images', async ({ page }) => {
  await page.goto('/?landing=1');
  const base = `https://github.com/Arxana04/pixeltunes/releases/download/v${version}`;
  for (const file of ['PixelTunes-Setup-x64.exe', 'PixelTunes-macos-arm64.dmg', 'PixelTunes-macos-x64.dmg']) {
    await expect(page.locator(`#downloads a[href="${base}/${file}"]`)).toHaveCount(1);
  }
  await expect(page.locator('a[href$=".zip"]')).toHaveCount(0);
});
