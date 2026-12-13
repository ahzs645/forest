import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createSilvicultureJourney, createReconJourney, createPlanningJourney,
  createPermittingJourney, createManagerJourney,
} from '../js/journey/factory.js';
import {
  startDistrictDay, finishDistrictDay, districtKit, buyUpgrade, districtOffers,
  makePromise, reliefStatus, requestRelief, archiveDistrict, deployDistrict,
} from '../js/journey/district.js';
import { districtSites, plantingFraction, plantingFocus, percent } from '../js/journey/districtMap.js';
import { nextCampaignYear } from '../js/game/campaign.js';
import { processAction } from '../js/modes/planning.js';
import { validateCampaignSave } from '../js/game/saveLoad.js';
import { trailState } from '../js/scene/trailView.js';

const areaId = 'fort-st-john-plateau';
const spring = () => createSilvicultureJourney({ areaId, scale: 'campaign' });
const ui = { write() {}, writePositive() {}, writeWarning() {} };
const reload = j => JSON.parse(JSON.stringify(j));

test('every role has a read-only overview, a real task and its own kit', () => {
  for (const factory of [spring, createPlanningJourney, createPermittingJourney, createReconJourney, createManagerJourney]) {
    const j = factory({ areaId });
    startDistrictDay(j);
    const before = JSON.stringify(j);
    assert.ok(districtSites(j).sites.length);
    assert.ok(districtKit(j).length >= 2);
    assert.ok(districtOffers(j).length, j.journeyType);
    assert.equal(JSON.stringify(j), before);
    assert.equal(buyUpgrade(j, districtKit(j)[0].id), false);
    finishDistrictDay(j, ui);
    assert.equal(j.district.stars, 0);
  }
});

test('a planting short of the last tree cannot announce inspection or completion', () => {
  const j = spring();
  const block = j.program.blocks[0];
  block.status = 'planting';
  block.planted = block.trees - 1;
  assert.equal(plantingFocus(j).pct, 99);
  assert.ok(plantingFraction(j) > 0 && plantingFraction(j) < 1);
  assert.equal(trailState(j).planted, plantingFraction(j));
  block.planted++;
  block.status = 'planted';
  assert.equal(plantingFocus(j).waiting, true);
  assert.equal(percent(districtSites(j).sites[0].progress), 100);
  assert.equal(districtSites(j).sites[0].done, false);
  block.status = 'inspected';
  block.quality = 95;
  assert.equal(districtSites(j).sites[0].done, true);
  assert.equal(plantingFocus(j).block.id, j.program.blocks[1].id);
});

test('promises survive reload, resolve once and offer a choice between equipment and relief', () => {
  let j = spring();
  for (let i = 0; i < 2; ++i) {
    startDistrictDay(j);
    assert.equal(makePromise(j, 'plant'), true);
    assert.equal(makePromise(j, 'brush'), false);
    j = reload(j);
    startDistrictDay(j);
    j.planting.seedlingsPlanted += 500;
    j.day++;
    finishDistrictDay(j, ui);
    finishDistrictDay(j, ui);
    assert.equal(j.district.stars, (i + 1) * 2);
    assert.equal(requestRelief(j), false);
  }
  startDistrictDay(j);
  assert.equal(reliefStatus(j).available, true);
  const cart = reload(j);
  assert.equal(buyUpgrade(cart, 'scope'), false);
  assert.equal(buyUpgrade(cart, 'carts'), true);
  assert.equal(buyUpgrade(cart, 'carts'), false);
  assert.equal(requestRelief(cart), false);
  assert.equal(cart.district.stars, 3);
  j.crew[0].morale = 66;
  assert.equal(makePromise(j, 'plant'), true);
  assert.equal(requestRelief(j), true);
  assert.equal(requestRelief(j), false);
  j = reload(j);
  finishDistrictDay(j, ui);
  assert.equal(j.crew[0].morale, 70);
  assert.equal(j.district.stars, 0);
  assert.equal(j.district.last.kept, false);
  assert.equal(Object.values(j.district.people)[0].trust, 1);
});

test('recon scouting changes visibility and fuel use without signing a package', () => {
  const j = createReconJourney({ areaId });
  startDistrictDay(j);
  const fuel = j.resources.fuel;
  assert.equal(districtSites(j).sites[3].style, 'fog');
  j.district.stars = 3;
  assert.ok(buyUpgrade(j, 'scope') && buyUpgrade(j, 'filters'));
  assert.notEqual(districtSites(j).sites[3].style, 'fog');
  assert.equal(districtSites(j).sites[4].style, 'fog');
  j.resources.fuel -= 16;
  j.distanceTraveled += 10;
  finishDistrictDay(j, ui);
  assert.equal(j.resources.fuel, fuel - 12);
  assert.equal(j.blocksAssessed, 0);
  const i = j.blocks.findIndex(b => b.kind === 'block');
  j.currentBlockIndex = i;
  j.reconIntel = { byBlock: { [j.blocks[i].id]: { accessGroundTruthed: true, layoutWalked: true } } };
  const here = districtSites(j).sites[i];
  assert.equal(here.progress, 2 / 3);
  assert.equal(here.done, false);
  assert.match(here.detail, /Next values/);
});

test('a tablet changes the actual data pull, and a failed promise stresses the desk', async () => {
  const j = createPlanningJourney({ areaId });
  startDistrictDay(j);
  assert.deepEqual(districtOffers(j).map(o => o.key), ['data']);
  assert.deepEqual(districtOffers(j, [{ value: 'gather_data', disabled: true }]), []);
  const ordinary = reload(j);
  j.district.stars = 1;
  assert.ok(buyUpgrade(j, 'tablet'));
  for (const journey of [ordinary, j]) await processAction({ ui, journey }, 'gather_data');
  assert.equal(j.plan.dataCompleteness - ordinary.plan.dataCompleteness, 5);
  assert.equal(makePromise(j, 'data'), false);
  finishDistrictDay(j, ui);
  j.day++;
  j.actionsRemaining = 1;
  startDistrictDay(j);
  assert.ok(makePromise(j, 'data'));
  const stress = j.protagonist.stress;
  finishDistrictDay(j, ui);
  assert.equal(j.protagonist.stress, stress + 2);
});

test('spring quality returns on the same block next year without leaking a daily checkpoint', () => {
  const j = spring();
  startDistrictDay(j);
  const block = j.program.blocks[0];
  Object.assign(block, { status: 'inspected', planted: block.trees, quality: 84 });
  j.district.stars = 2;
  buyUpgrade(j, 'carts');
  const summer = createReconJourney({ areaId });
  deployDistrict(summer, reload(archiveDistrict(j)));
  startDistrictDay(summer);
  const next = nextCampaignYear({
    areaId, crewName: 'Test crew', seed: 123, yearMetrics: { budget: 75 },
    grade: { delivered: 2, tier: 'mixed' }, district: archiveDistrict(summer),
  });
  assert.equal(validateCampaignSave(reload(next)), null);
  assert.equal(next.yearMetrics.budget, 55);
  assert.equal(next.district.target, 3);
  assert.equal(next.district.start, undefined);
  const nextSpring = spring();
  deployDistrict(nextSpring, reload(next.district));
  assert.equal(nextSpring.district.grove, 1);
  assert.equal(nextSpring.district.stars, 1);
  assert.deepEqual(nextSpring.district.kit, ['carts']);
  assert.equal(nextSpring.crew[0].name, j.crew[0].name);
  assert.equal(nextSpring.program.year, j.program.year + 1);
  assert.equal(nextSpring.program.fill[0].id, block.id);
  assert.equal(nextSpring.program.fill[0].priorQuality, 84);
  assert.notEqual(nextSpring.program.blocks[0].id, block.id);
});

test('a full reserve restores habitat and grants the spring bonus only once', () => {
  const j = spring();
  startDistrictDay(j);
  j.district.stars = 7;
  for (let i = 0; i < 6; ++i) {
    startDistrictDay(j);
    j.planting.seedlingsPlanted += 100;
    finishDistrictDay(j, ui);
    j.day++;
  }
  assert.equal(j.district.stars, 8);
  assert.equal(trailState(j).habitat, 5);
  const year = { areaId, crewName: 'Pine', seed: 1, yearMetrics: { forestHealth: 50 },
    grade: { delivered: 2 }, district: archiveDistrict(j) };
  const next = nextCampaignYear(year);
  assert.equal(next.yearMetrics.forestHealth, 51);
  assert.equal(next.district.stars, 8);
  const later = nextCampaignYear(next);
  assert.equal(later.yearMetrics.forestHealth, 50);
  assert.equal(later.district.restored, 5);
});
