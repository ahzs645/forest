import { test, expect } from '@playwright/test';
import { installDeterministicSeed } from './tui-browser.helpers.js';

test.use({ isMobile: true, hasTouch: true, viewport: { width: 390, height: 710 } });

async function startSpring(page) {
  await installDeterministicSeed(page, 4242);
  await page.goto('/');
  await page.locator('#campaign-btn').tap();
  await page.locator('#choices button').first().tap();
  await page.locator('#choices button', { hasText: 'Journeyman' }).tap();
  await page.locator('#submit-btn').tap();
  await page.locator('#choices button').first().tap();
  await page.locator('#modal-actions .primary').tap();
  await page.locator('#choices button', { hasText: 'Move out' }).tap();
  await expect(page.locator('#day-summary')).toContainText('Highway Camp');
}

const journey = page => page.evaluate(() => JSON.stringify(window.__forestGame.ui._currentJourney));

test('the spring jobs, crew menu and log are safe to inspect before spending a day', async ({ page }) => {
  await startSpring(page);
  const options = page.locator('#choices button');
  const before = await journey(page);
  const jobs = ['Plant seedlings', 'Replant gaps', 'Clear brush', 'Survey young stands'];
  await expect(options).toHaveText([...jobs, 'Crew & more']);
  for (const [index, job] of jobs.entries()) {
    await options.nth(index).tap();
    await expect(page.locator('#modal-title')).toHaveText(job);
    await page.locator('.action-preview summary').tap();
    await expect(page.locator('.action-preview details p')).toBeVisible();
    await page.getByRole('button', { name: 'Back', exact: true }).tap();
  }
  await options.last().tap();
  await expect(page.locator('#choices')).toContainText('Rotate contractors');
  await page.keyboard.press('Escape');
  await expect(options.first()).toHaveText('Plant seedlings');
  await page.getByRole('button', { name: 'Game menu' }).tap();
  await page.locator('.play-menu').getByText('Field log').tap();
  await expect(page.locator('.play-log')).toContainText('CAMPAIGN');
  await page.getByText('Back to game').tap();
  expect(await journey(page)).toBe(before);
  await options.first().tap();
  await page.getByRole('button', { name: 'Start planting' }).tap();
  const result = JSON.parse(await journey(page));
  expect(result.day).toBe(JSON.parse(before).day + 1);
  expect(result.resources.budget).toBeLessThan(JSON.parse(before).resources.budget);
  await expect(page.locator('.play-report')).toContainText('trees planted');
  await expect(page.locator('#play-top')).toContainText('Day 2');
  await page.getByRole('button', { name: 'Game menu' }).tap();
  await page.locator('.play-menu').getByText('Field log').tap();
  await expect(page.locator('.play-log')).toContainText('invoice');
});

for (const mode of ['classic', 'modern']) {
  test(`${mode} keeps the summary and five jobs in view and restores the full list on resize`, async ({ page }) => {
    await page.addInitScript(mode => localStorage.setItem('bcForestry_displayMode', mode), mode);
    await startSpring(page);
    const before = await journey(page);
    for (const [width, height] of [[390, 710], [320, 568], [375, 667], [430, 932], [844, 390]]) {
      await page.setViewportSize({ width, height });
      await page.evaluate(() => document.fonts.ready);
      for (const selector of ['#day-summary', '#choices', '#play-stats']) {
        const target = page.locator(selector);
        await expect(target).toBeInViewport({ ratio: 0.99 });
        expect(await target.evaluate(e => e.scrollHeight - e.clientHeight), `${width}×${height} ${selector}`).toBeLessThanOrEqual(1);
      }
      await expect(page.locator('#choices button').last()).toBeInViewport({ ratio: 0.99 });
    }
    await page.setViewportSize({ width: 1200, height: 900 });
    await expect(page.locator('#play-top')).toBeHidden();
    await expect(page.locator('#choices')).toContainText('Contractor Rotation');
    await page.setViewportSize({ width: 390, height: 710 });
    await expect(page.locator('#choices button')).toHaveCount(5);
    expect(await journey(page)).toBe(before);
  });
}

test('brush prices are binding only when the player sends the crews', async ({ page }) => {
  await startSpring(page);
  const options = page.locator('#choices button');
  await options.filter({ hasText: 'Clear brush' }).tap();
  await page.getByRole('button', { name: 'See treatments' }).tap();
  const budget = async () => JSON.parse(await journey(page)).resources.budget;
  const initial = await budget();
  const reviewManual = async () => {
    await options.filter({ hasText: 'Manual brushing' }).tap();
    await page.locator('#modal-actions .primary').tap();
    await expect(options.first()).toContainText('Send the crews');
    await expect(options.first().locator('small')).toContainText('left after it');
    expect(await budget()).toBe(initial);
  };
  await reviewManual();
  await options.filter({ hasText: 'Choose another method' }).tap();
  await reviewManual();
  const price = (await options.first().innerText()).match(/\$([\d,]+)/)[1];
  await options.first().tap();
  await expect(page.locator('.play-report')).toContainText('ha treated');
  expect(await budget()).toBe(initial - Number(price.replaceAll(',', '')));
  expect(JSON.parse(await journey(page)).day).toBe(2);
});

test('a manager can compare annual volumes and the full cost of certification', async ({ page }) => {
  await installDeterministicSeed(page, 4242);
  await page.goto('/');
  await page.locator('#new-game-btn').tap();
  await page.locator('#intro-continue-btn').tap();
  await page.locator('.role-card', { hasText: 'General Manager' }).tap();
  await page.locator('#role-continue-btn').tap();
  await page.locator('#area-continue-btn').tap();
  const choices = page.locator('#choices button');
  await choices.filter({ hasText: 'Journeyman' }).tap();
  await expect(page.locator('#day-summary')).toContainText('Annual allowable cut');
  await choices.first().tap();
  await expect(page.locator('.action-preview')).toContainText(/Volume \d+% of plan/);
  await page.locator('#modal-actions .primary').tap();
  const before = await journey(page);
  await choices.first().tap();
  await expect(page.locator('.action-preview')).toContainText('up front');
  await expect(page.locator('.action-preview')).toContainText('audit wants');
  await page.locator('#modal-actions button').first().tap();
  expect(await journey(page)).toBe(before);
});

test('the map, a promise and a gear purchase track work across a reload', async ({ page }) => {
  await startSpring(page);
  const before = await journey(page);
  const map = page.locator('.trail-map');
  const crew = page.locator('.district-tabs button', { hasText: 'Crew' });
  const gear = page.locator('.district-tabs button', { hasText: 'Gear' });
  const close = page.locator('#modal-actions button').first();
  await map.tap();
  await expect(page.locator('.district-info')).toContainText('FS-25 · 0%');
  await page.locator('.district-map button').last().tap();
  await crew.tap();
  await gear.tap();
  await expect(page.locator('.buy').first()).toBeDisabled();
  await close.tap();
  expect(await journey(page)).toBe(before);

  await map.tap();
  await crew.tap();
  await page.locator('.promise').first().tap();
  const promised = JSON.parse(await journey(page)).district.promise;
  expect(promised.key).toBe('plant');
  await page.reload();
  await page.locator('#campaign-btn').tap();
  const choices = page.locator('#choices button');
  await choices.filter({ hasText: 'Resume the year' }).tap();
  await expect(page.locator('#day-summary')).toContainText(promised.name);
  await choices.filter({ hasText: 'Plant seedlings' }).tap();
  await page.locator('#modal-actions .primary').tap();
  await expect(page.locator('.district-reward')).toContainText('Trust 1/3');
  const after = JSON.parse(await journey(page));
  expect(after.district.stars).toBe(2);
  const block = after.program.blocks[0];
  const count = block.planted.toLocaleString('en-CA');
  await page.setViewportSize({ width: 320, height: 568 });
  await expect(page.locator('.play-report h2')).toBeInViewport({ ratio: 0.98 });
  await map.tap();
  await expect(page.locator('.district-info')).toContainText(count + ' of ');
  await gear.tap();
  await page.locator('.buy').first().tap();
  await expect(page.locator('.buy').first()).toHaveText('Equipped');
  expect(JSON.parse(await journey(page)).district.stars).toBe(1);
  await close.tap();
  await choices.filter({ hasText: 'Continue' }).first().tap();
  await expect.poll(() => page.evaluate(() =>
    JSON.parse(localStorage.getItem('bcft.campaign.v1')).activeJourney.district?.kit)).toEqual(['carts']);
});
