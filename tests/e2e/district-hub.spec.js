import { test, expect } from '@playwright/test';
import { installDeterministicSeed, attachRuntimeErrorCollector } from './tui-browser.helpers.js';

async function chooseRole(page) {
  await page.click('#intro-continue-btn');
  await page.locator('.role-card').filter({ hasText: 'Recon Crew Lead' }).click();
  await page.click('#role-continue-btn');
}

test('keyboard navigation skips hidden modes and returns to the hub without starting a run', async ({ page }) => {
  await page.goto('/');
  await page.keyboard.press('ArrowUp');
  await expect(page.locator('#load-game-btn')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('#campaign-btn')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await page.fill('#crew-name-input', 'Hemlock');
  await chooseRole(page);
  await page.locator('.area-item').nth(2).click();
  await page.click('#setup-back');
  await expect(page.locator('.role-card.selected')).toContainText('Recon Crew Lead');
  await page.click('#role-continue-btn');
  await expect(page.locator('.area-item.selected')).toContainText('Bulkley Valley');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(page.locator('#crew-name-input')).toHaveValue('Hemlock');
  await page.keyboard.press('Escape');
  await expect(page.locator('#landing-screen')).toBeVisible();
  await page.keyboard.press('c');
  await expect(page.locator('#choices')).toContainText('Fort St. John');
});

test('the atlas wraps through all areas and launches the chosen district on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await installDeterministicSeed(page, 6101);
  await page.goto('/');
  const names = new Set();
  for (let i = 0; i < 9; ++i) {
    names.add(await page.locator('#area-preview strong').innerText());
    await page.click('.atlas .next');
  }
  expect(names.size).toBe(9);
  await expect(page.locator('#atlas-count')).toHaveText('01 / 09');
  await page.click('.atlas .prev');
  await page.click('#atlas-map');
  await expect(page.locator('#modal-title')).toHaveText('Okanagan/Shuswap Drybelt');
  await page.getByRole('button', { name: 'Start expedition here' }).click();
  await chooseRole(page);
  await expect(page.locator('.area-item.selected')).toBeInViewport();
  await expect(page.locator('#area-detail h3')).toHaveText('Okanagan/Shuswap Drybelt');
  await page.click('#area-continue-btn');
  await page.locator('#choices button').first().click();
  await expect.poll(() => page.evaluate(() => window.__forestGame.journey?.area?.id)).toBe('okanagan-shuswap-drybelt');
});

test('the fieldbook persists and switching the live trail leaves the journey untouched', async ({ page }) => {
  const errors = attachRuntimeErrorCollector(page);
  await installDeterministicSeed(page, 6101);
  await page.goto('/');
  await page.click('[data-layout=modern]');
  await page.reload();
  await expect(page.locator('[data-layout=modern]')).toHaveAttribute('aria-pressed', 'true');
  await page.click('#new-game-btn');
  await chooseRole(page);
  await page.click('#area-continue-btn');
  await page.locator('#choices button').first().click();
  await expect(page.locator('#modern-time-label')).toHaveText('SHIFT');
  await expect(page.locator('#modern-eco-label')).toHaveText('ACTIVE CREW');
  await expect(page.locator('#modern-eco-value')).toHaveText(/\d+ \/ \d+/);
  const canvas = page.locator('.trail-picture canvas');
  await expect(canvas).toHaveAttribute('height', '96');
  const state = () => page.evaluate(() => JSON.stringify(window.__forestGame.journey));
  const initial = await state();
  await page.getByRole('button', { name: 'Show ASCII scene' }).click();
  await expect(canvas).toHaveCSS('image-rendering', 'auto');
  await page.getByRole('button', { name: 'Show pixel art scene' }).click();
  await expect(canvas).toHaveAttribute('height', '96');
  await page.click('#modern-settings-btn');
  await page.click('[data-mode=classic]');
  await page.keyboard.press('Escape');
  await expect(page.locator('.choices--classic')).toBeVisible();
  await expect(canvas).toHaveCSS('image-rendering', 'auto');
  expect(await state()).toEqual(initial);
  expect(errors).toEqual([]);
});

test('leaving the difficulty prompt keeps a parked save intact', async ({ page }) => {
  await installDeterministicSeed(page, 6101);
  await page.goto('/');
  await page.click('#new-game-btn');
  await chooseRole(page);
  await page.click('#area-continue-btn');
  await page.locator('#choices button').first().click();
  await expect(page.locator('.trail-view')).toBeVisible();
  await page.keyboard.press('r');
  await page.getByRole('button', { name: 'Save & return to district office' }).click();
  const saved = () => page.evaluate(() => localStorage.getItem('bcft.activeRun.v1'));
  const parked = await saved();
  expect(parked).toBeTruthy();
  await page.click('#new-game-btn');
  await chooseRole(page);
  await page.click('#area-continue-btn');
  await page.locator('#choices button').filter({ hasText: 'Start new' }).click();
  await expect(page.locator('#choices')).toContainText('Greenhorn');
  await page.keyboard.press('Escape');
  await expect(page.locator('#landing-screen')).toBeVisible();
  expect(await saved()).toEqual(parked);
});
