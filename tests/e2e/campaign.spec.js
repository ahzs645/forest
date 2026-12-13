import { test, expect } from '@playwright/test';

// Exercise every deployment and the year-end handoff. A spring-only smoke
// cannot catch a stalled planning season or a broken final debrief.
test('campaign plays all four seasons through the year-end review', async ({ page }) => {
  test.setTimeout(240000);
  const runtimeErrors = [];
  page.on('pageerror', (error) => runtimeErrors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') runtimeErrors.push(message.text());
  });

  await page.addInitScript(() => {
    let seed = 4242;
    Math.random = () => {
      seed = (1664525 * seed + 1013904223) >>> 0;
      return seed / 0x100000000;
    };
  });

  await page.goto('/');
  await page.waitForLoadState('networkidle');
  await page.click('#campaign-btn');

  // "Choose another method" backs out of a costed confirmation (the release
  // invoice); its "Back to the release options" would otherwise win on
  // /Back to/ below and loop the bot between the two prompts all spring.
  // "Waits for <crew>, on days off until day N" is an option the card shows
  // but cannot run today (it says why): a player passes it over, so the bot does.
  const skip = /Set the tempo|Glossary|Intel|Status|Help|Restart|Review the|More context|locked|NEEDS|Never mind|Program Binder|Consult|Briefing$|Camp & Support|Choose another method|Waits for|days off until/i;
  // Objective-focused priorities keep the bot from wandering: close packages,
  // travel the mainline, and always take flow-advancing prompts.
  const prefer = [
    /Work the block|Follow up missed fieldwork|Gather Data|Run Analysis/i,
    /Move out|On to |Close out the year|Begin|Continue|Confirm|Move On|Fold the map|Back to/i,
    /Journeyman/i,
    /Field Notebook|Ground-Truth|Values Sweep/i,
    /Standard Recon|Stay Mainline/i,
  ];
  const reviews = new Set();
  const mornings = new Set();
  let checkedBlock = false;
  let reachedAnalysis = false;
  let sawYearEnd = false;
  let travelDestination = null;
  const verifiedDestinations = new Set();

  for (let step = 0; step < 1600 && !sawYearEnd; step++) {
    await page.waitForTimeout(100);

    if (await page.locator('#input-wrapper').isVisible().catch(() => false)) {
      await page.locator('#text-input').fill('Smoke Crew');
      await page.click('#submit-btn');
      continue;
    }

    const body = await page.locator('body').innerText();
    for (const season of ['SPRING', 'SUMMER', 'FALL', 'WINTER']) {
      if (body.includes(`${season} REVIEW`)) reviews.add(season);
    }
    if (/YEAR IN REVIEW/.test(body)) {
      sawYearEnd = true;
      break;
    }

    // A disabled row (a crew on days off) is on the card, not a choice. Keep
    // each label's position among all the buttons: indexing the filtered
    // list into the unfiltered one clicked the disabled row above the
    // intended option, and the bot waited out the click every pass.
    const buttons = page.locator('#choices button');
    const choices = await buttons.evaluateAll((nodes) => nodes
      .map((n, at) => ({ at, live: n.offsetParent !== null && !n.disabled, label: n.innerText.replace(/\s+/g, ' ').trim() }))
      .filter((choice) => choice.live));
    const labels = choices.map((choice) => choice.label);
    if (!labels.length) continue;

    if (labels.some(label => /Move out/i.test(label))) {
      const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('bcft.campaign.v1')));
      expect(saved.activeJourney.daySeed.day).toBe(1);
      expect(saved.stanceIndex).not.toBeNull();
      mornings.add(saved.seasonIndex);
    }
    if (/BOUNDARY SHIFT|WTP, WILDLIFE & CH SWEEP/.test(body)) checkedBlock = true;
    if (labels.some(label => /Run Analysis/i.test(label))) reachedAnalysis = true;

    if (travelDestination) {
      const terminal = await page.locator('#terminal').innerText();
      if (terminal.includes('TRAVEL RESULTS')) {
        const arrivals = [...terminal.matchAll(/^Arrived at (.+)\.$/gm)].map((match) => match[1]);
        expect(arrivals.length, `travel skipped its destination ${travelDestination}`).toBeLessThanOrEqual(1);
        if (arrivals.length) {
          expect(arrivals[0]).toBe(travelDestination);
          verifiedDestinations.add(travelDestination);
        }
      }
    }

    // A playable flow also needs truthful information at the decision. The
    // manual campaign found the side panel one or more days behind during
    // radio events, even though the end-to-end smoke still passed.
    if (labels.length > 1) {
      const terminal = await page.locator('#terminal').innerText();
      const day = [...terminal.matchAll(/DAY (\d+) of (\d+) - /g)].at(-1);
      const daysLeft = await page.locator('#mission-panel .mission-fact')
        .filter({ hasText: 'Days left' }).locator('.mission-fact-value').allTextContents();
      if (day && daysLeft.length === 1) {
        expect(Number(daysLeft[0]), `stale dashboard at ${day[0]}: ${labels.join(' | ')}`)
          .toBe(Math.max(0, Number(day[2]) - Number(day[1])));
      }
      const approved = [...terminal.matchAll(/(\d+)\/(\d+) approved/g)].at(-1);
      if (approved) {
        await expect(page.locator('#mission-panel .mission-objective'))
          .toContainText(`(${approved[1]} done)`);
      }
    }
    let index = -1;
    for (const re of prefer) {
      index = labels.findIndex((label) => re.test(label) && !skip.test(label));
      if (index >= 0) break;
    }
    if (index < 0) index = labels.findIndex((label) => !skip.test(label));
    if (index < 0) index = 0;
    // Travel labels read "Move on to <stop> | Waypoint — …" or "| Next block on the file; …".
    const destination = labels[index].match(/Move on to (.+?) (?:Waypoint —|Next block on the file|Cover ground)/);
    if (destination) travelDestination = destination[1];
    await buttons.nth(choices[index].at).click({ timeout: 3000 }).catch(() => {});
  }

  expect(runtimeErrors, runtimeErrors.join('\n')).toEqual([]);
  expect([...mornings]).toEqual([0, 1, 2, 3]);
  expect(checkedBlock, 'complete a field inspection').toBe(true);
  expect(reachedAnalysis, 'clear the planning data gate').toBe(true);
  await expect(page.locator('.trail-view')).toBeHidden();
  await expect(page.locator('#terminal .term-anchor').last()).toBeInViewport();
  expect(verifiedDestinations.size, 'the campaign must exercise destination-bound travel').toBeGreaterThan(0);
  expect([...reviews], 'every deployment should reach its season review').toEqual(['SPRING', 'SUMMER', 'FALL', 'WINTER']);
  expect(sawYearEnd, 'year-end review never rendered').toBeTruthy();
  const review = await page.evaluate(() => JSON.parse(localStorage.getItem('bcft.campaign.v1')));
  expect(review.recorded).toBe(true);
  expect(review.district.earned).toBeGreaterThan(0);
  await page.locator('#choices button').filter({ hasText: 'Return to the district office' }).click();
  await expect(page.locator('#campaign-btn')).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('bcft.campaign.v1'))).toBeNull();

  // Replay the actual review checkpoint to exercise its other exit.
  await page.evaluate(r => localStorage.setItem('bcft.campaign.v1', JSON.stringify(r)), review);
  await page.reload();
  await page.click('#campaign-btn');
  const options = page.locator('#choices button');
  await options.filter({ hasText: 'Resume the year' }).click();
  await options.filter({ hasText: 'Continue to Year 2' }).click();
  await options.filter({ hasText: 'Run it careful' }).click();
  await expect(options.filter({ hasText: 'Move out' })).toBeVisible();
  const spring = await page.evaluate(() => JSON.parse(localStorage.getItem('bcft.campaign.v1')));
  expect(spring.year).toBe(2);
  expect(spring.seasonLog).toHaveLength(0);
  expect(spring.activeJourney.district.stars).toBe(review.district.stars);
  expect(spring.activeJourney.district.grove).toBe(review.district.grove);
  expect(spring.activeJourney.district.target).toBe(Math.min(4, review.grade.delivered + 1));
  await options.filter({ hasText: 'Move out' }).click();
  await page.locator('.trail-map').click();
  await expect(page.locator('#modal-title')).toContainText('Year 2');
  expect(runtimeErrors).toEqual([]);
});
