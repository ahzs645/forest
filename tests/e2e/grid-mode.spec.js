import { test, expect } from '@playwright/test';

test.describe('touch grid choices', () => {
  test.use({ viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true });

  test('last campaign area is reachable through touch pages with usable targets', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('bcForestry_displayMode', 'grid'));
    await page.goto('/');
    await page.locator('#campaign-btn').tap();
    await expect(page.locator('#grid-canvas')).toBeVisible();
    const target = await page.locator('#choices .choice-label').last().innerText();
    let chosen = false;
    for (let turn = 0; turn < 12 && !chosen; turn++) {
      await expect.poll(() => page.evaluate(() => window.__forestGame.ui.gridView._regions.filter((region) => region.type === 'option').length)).toBeGreaterThan(0);
      const next = await page.evaluate((label) => {
        const grid = window.__forestGame.ui.gridView;
        const region = grid._regions.find((entry) => entry.type === 'option' && entry.label === label)
          || grid._regions.find((entry) => entry.type === 'option-page' && entry.label === '[Next]');
        if (!region) return null;
        const firstOption = grid._regions.find((entry) => entry.type === 'option');
        return { label: region.label, height: region.h * grid.renderer.cellH,
          x: (region.x + region.w / 2) * grid.renderer.cellW,
          y: (region.y + region.h / 2) * grid.renderer.cellH,
          start: grid._optionStart,
          pageLabel: firstOption?.label || null };
      }, target);
      expect(next, 'the last area or a next page must be tappable').not.toBeNull();
      expect(next.height).toBeGreaterThanOrEqual(44);
      await page.touchscreen.tap(next.x, next.y);
      chosen = next.label === target;
      // A page tap moves _optionStart synchronously but the option regions are
      // rebuilt on the next animation frame, so wait for the new page to be
      // drawn before reading the regions again.
      if (!chosen) {
        await page.waitForFunction(({ start, prevLabel }) => {
          const grid = window.__forestGame.ui.gridView;
          return grid._optionStart > start
            && grid._regions.some((region) => region.type === 'option' && region.label !== prevLabel);
        }, { start: next.start, prevLabel: next.pageLabel });
      }
    }
    expect(chosen).toBe(true);
    await expect(page.locator('#choices')).toContainText('Journeyman');
  });
});

// The ASCII grid renderer projects the DOM game screen onto a canvas; the
// hidden DOM keeps receiving input. This smoke run plays the campaign a few
// steps with keyboard only and confirms the projection stays alive and the
// game state advances underneath.
test('ASCII grid mode boots and plays a campaign start with the keyboard', async ({ page }) => {
  const runtimeErrors = [];
  page.on('pageerror', (error) => runtimeErrors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') runtimeErrors.push(message.text());
  });
  await page.addInitScript(() => localStorage.setItem('bcForestry_displayMode', 'grid'));

  await page.goto('/');
  await page.locator('#campaign-btn').click();

  const canvas = page.locator('#grid-canvas');
  await expect(canvas).toBeVisible();

  // area → difficulty via number keys against the hidden DOM
  await page.waitForSelector('#choices button');
  await page.keyboard.press('1');
  await page.waitForSelector('#choices button');
  await page.keyboard.press('1');

  // crew handle input (focused hidden input still types)
  await page.waitForSelector('#text-input:not([hidden])', { state: 'attached' });
  await page.locator('#text-input').fill('Grid Smoke Crew');
  await page.locator('#text-input').press('Enter');

  // strategy choice appears — the run is live
  await page.waitForSelector('#choices button');
  await page.keyboard.press('1');
  await page.waitForSelector('#choices button');

  // the projection is still up and the DOM advanced into the season
  await expect(canvas).toBeVisible();
  await expect(page.locator('#terminal')).toContainText(/SHIFT|DEPLOYMENT|Move out|briefing/i);

  // arrow selection moves focus among the hidden buttons
  await page.keyboard.press('ArrowDown');
  const focusedIsChoice = await page.evaluate(
    () => document.activeElement?.classList.contains('choice-btn') ?? false
  );
  expect(focusedIsChoice).toBe(true);

  expect(runtimeErrors, runtimeErrors.join('\n')).toEqual([]);
});

test.describe('touch crew naming', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  for (const name of ['', 'Alder']) {
    test(`grid Enter accepts the ${name ? 'typed' : 'default'} name by tap`, async ({ page }) => {
      await page.addInitScript(() => localStorage.setItem('bcForestry_displayMode', 'grid'));
      await page.goto('/');
      await page.locator('#campaign-btn').tap();
      async function tapRegion(type, label = '') {
        const handle = await page.waitForFunction(({ type, label }) => {
          const grid = window.__forestGame.ui.gridView;
          const r = grid._regions.find(entry => entry.type === type && (!label || entry.label.includes(label)));
          if (!r) return null;
          const { cellW, cellH } = grid.renderer;
          return {
            x: (type === 'submit' ? r.x + r.w - 5.5 : r.x + r.w / 2) * cellW,
            y: (r.y + Math.floor(r.h / 2) + 0.5) * cellH,
            width: r.w * cellW, height: r.h * cellH
          };
        }, { type, label });
        const target = await handle.jsonValue();
        expect(target.width).toBeGreaterThanOrEqual(44);
        expect(target.height).toBeGreaterThanOrEqual(44);
        await page.touchscreen.tap(target.x, target.y);
      }
      await tapRegion('option');
      await tapRegion('option', 'Greenhorn');
      await tapRegion('text-input');
      await expect(page.locator('#text-input')).toBeFocused();
      if (name) {
        await page.locator('#text-input').fill(name);
        await page.setViewportSize({ width: 844, height: 390 });
        await page.waitForFunction(() => {
          const grid = window.__forestGame.ui.gridView;
          const submit = grid._regions.find(r => r.type === 'submit');
          return grid.renderer.rows * grid.renderer.cellH <= 390
            && submit && submit.x + submit.w === grid.renderer.cols;
        });
      }
      await tapRegion('submit');
      await expect(page.locator('#choices')).toContainText('Run it careful');
      expect(await page.evaluate(() => JSON.parse(localStorage.getItem('bcft.campaign.v1')).crewName))
        .toBe(name || 'The Timber Wolves');
    });
  }
});

test.describe('narrow touch grid tools', () => {
  test.use({ viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true });

  test('settings and restart remain reachable in the overflow menu', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('bcForestry_displayMode', 'grid'));
    await page.goto('/');
    await page.locator('#campaign-btn').tap();
    await page.waitForFunction(() => window.__forestGame.ui.gridView._regions.some((entry) => entry.label === 'More'));
    const point = await page.evaluate(() => {
      const grid = window.__forestGame.ui.gridView;
      const more = grid._regions.find((entry) => entry.type === 'tool' && entry.label === 'More');
      return { x: (more.x + more.w / 2) * grid.renderer.cellW, y: (more.y + 1) * grid.renderer.cellH };
    });
    await page.touchscreen.tap(point.x, point.y);
    await expect(page.locator('#modal-title')).toHaveText('Game menu');
    await expect(page.locator('#modal-actions')).toContainText('Restart');
    await page.locator('#modal-actions button').filter({ hasText: 'Settings' }).tap();
    await expect(page.locator('#modal-title')).toContainText(/Settings/i);
  });
});
