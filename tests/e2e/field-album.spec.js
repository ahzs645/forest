import { test, expect } from '@playwright/test';
import { installDeterministicSeed } from './tui-browser.helpers.js';

test('previewing the lookout cycles four scenes independently of a seasonal game', async ({ page }) => {
  await installDeterministicSeed(page, 6101);
  await page.goto('/');
  const scene = page.locator('#scenery');
  const backgrounds = new Set();
  for (const season of ['Autumn', 'Winter', 'Spring', 'Summer']) {
    await expect(scene).toHaveText(season);
    backgrounds.add(await page.locator('.vista').evaluate(el => getComputedStyle(el).backgroundImage));
    await scene.click();
  }
  expect(backgrounds.size).toBe(4);
  await expect(scene).toHaveText('Autumn');
  await page.click('#tui-mode-btn');
  await page.click('#submit-btn');
  await expect(page.locator('#choices .portrait')).toHaveCount(4);
  await page.locator('#choices button').first().click();
  await expect(page.locator('#field-album')).toContainText('0/9');
  await page.locator('#choices button').first().click();
  await expect(page.locator('#terminal-window')).toHaveAttribute('data-season', 'spring');
  await expect(page.locator('#field-album')).toContainText('1/9');
});

test('only working in a district earns its postcard and the album survives reload', async ({ page }) => {
  await installDeterministicSeed(page, 6101);
  await page.setViewportSize({ width: 375, height: 667 });
  await page.goto('/');
  const album = page.locator('#field-album');
  await album.click();
  const cards = page.locator('.album-card');
  await expect(cards).toHaveCount(9);
  expect(await cards.evaluateAll(els => new Set(els.map(el => el.firstElementChild.style.backgroundPositionY)).size)).toBe(9);
  await cards.last().click();
  await expect(page.locator('#modal-title')).toHaveText('Okanagan/Shuswap Drybelt');
  await page.getByText('Back to album').click();
  await expect(cards.last()).toBeFocused();
  await cards.nth(2).click();
  await page.getByText('Start expedition here').click();
  await page.click('#intro-continue-btn');
  await expect(page.locator('#role-grid .portrait')).toHaveCount(5);
  await page.locator('.role-card').filter({ hasText: 'Recon Crew Lead' }).click();
  await page.click('#role-continue-btn');
  await expect(page.locator('#area-detail .postcard')).toHaveCSS('background-position-y', '25%');
  await page.click('#area-continue-btn');
  await expect(album).toContainText('0/9');
  await page.locator('#choices button').first().click();
  await expect(album).toContainText('1/9');
  await expect(page.locator('#mission-section .portrait')).toHaveAttribute('data-role', 'recce');
  await page.reload();
  await page.getByRole('button', { name: /Not Now/ }).click();
  await album.click();
  await expect(page.locator('[data-collected=true]')).toHaveCount(1);
  await expect(cards.nth(2)).toHaveAttribute('aria-label', 'Bulkley Valley Escarpment, collected');
  await expect(page.locator('.album-card .wildlife-stamp')).toHaveCount(1);
  await cards.nth(2).click();
  await expect(page.locator('.field-note')).toContainText('Red fox');
  await page.keyboard.press('Escape');
  await expect(album).toBeFocused();
});

test('invalid and duplicate district IDs do not inflate the collection', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('bcft.album.v1', JSON.stringify([
    'muskwa-foothills', 'muskwa-foothills', 'unknown', null
  ])));
  await page.goto('/');
  await expect(page.locator('#field-album')).toContainText('1/9');
  await page.click('#field-album');
  await expect(page.locator('[data-collected=true]')).toHaveText('Muskwa Foothills');
});

test('a campaign shows scenery on the area choices and earns the selected stamp', async ({ page }) => {
  await installDeterministicSeed(page, 6101);
  await page.goto('/');
  await page.click('#campaign-btn');
  await expect(page.locator('#choices .postcard')).toHaveCount(9);
  await page.locator('#choices button').nth(6).click();
  await page.locator('#choices button').first().click();
  await page.click('#submit-btn');
  await expect(page.locator('#terminal-window')).toHaveAttribute('data-season', 'spring');
  await expect(page.locator('#mission-section .portrait')).toHaveAttribute('data-role', 'silviculture');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('bcft.album.v1')))).toEqual(['vancouver-island-coast']);
});
