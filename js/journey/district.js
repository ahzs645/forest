import { isPackageBlock, isPackageClosed } from './packages.js';
import { dayIsSpent } from './dayPlan.js';

// The district is part of a save. Opening a view never spends a turn or
// draws from the day RNG. Only the shift boundary settles work and promises.
const equipment = {
  silviculture: [
    ['carts', 'Seedling carts', 'Plant up to 12% more trees per planting day.', 1, 'sprout'],
    ['gauges', 'Spacing gauges', 'Add 3 points to inspections, up to 99%.', 3, 'board'],
  ],
  recon: [
    ['scope', 'Field glasses', 'See three stops ahead on the map instead of one.', 1, 'scope'],
    ['filters', 'Fuel filters', 'Save up to 4 L on each travel shift.', 2, 'bag'],
  ],
  planning: [
    ['tablet', 'Survey tablet', 'Add 5 more points each time you gather data.', 1, 'scope'],
    ['archive', 'Digital archive', 'Save $100 on daily operating costs.', 3, 'board'],
  ],
  permitting: [
    ['forms', 'File templates', 'Spend 3 less energy per desk task.', 1, 'board'],
    ['headset', 'Quiet headset', 'Take 2 less stress per desk task.', 2, 'heart'],
  ],
  manager: [
    ['routing', 'Dispatch software', 'Save $1 per cubic metre on haulage.', 1, 'compass'],
    ['depot', 'Shared depot', 'Reduce monthly overhead by $10,000.', 3, 'coins'],
  ],
};

const role = j => ({ field: 'recon', desk: 'permitting' })[j.journeyType] || j.journeyType;
export const equipped = (j, id) => j.district?.kit?.includes(id) || false;
export function districtKit(j) {
  return (equipment[role(j)] || []).map(([id, name, effect, price, icon]) =>
    ({ id, name, effect, price, icon, owned: equipped(j, id) }));
}

export function buyUpgrade(j, id) {
  const item = districtKit(j).find(k => k.id === id);
  if (!item || item.owned || !(j.district?.stars >= item.price)) return false;
  j.district.stars -= item.price;
  j.district.kit.push(id);
  return true;
}

function work(j) {
  if (j.planting) return {
    plant: j.planting.seedlingsPlanted,
    inspect: j.program?.blocks?.filter(b => b.status === 'inspected').length,
    fill: j.planting.fillComplete,
    brush: j.brushing?.hectaresComplete,
    survey: j.surveys?.regenerationSurveys,
    stands: j.surveys?.freeGrowingComplete,
  };
  if (j.plan) return {
    data: j.plan.dataCompleteness, analysis: j.plan.analysisQuality,
    support: j.plan.stakeholderBuyIn, confidence: j.plan.ministerialConfidence,
  };
  if (j.permits) {
    const p = j.permits;
    return { drafted: -p.backlog, submitted: p.submitted, referred: p.inReferral,
      reviewed: p.inReview, approved: p.approved, revised: -p.needsRevision };
  }
  if (j.ledger) return { ship: j.ledger.deliveredYtd, cash: j.resources.budget, relations: j.metrics?.relationships };
  const records = Object.values(j.reconIntel?.byBlock || {});
  return { travel: j.distanceTraveled, arrive: j.currentBlockIndex, sign: j.blocksAssessed,
    layout: records.filter(r => r.layoutWalked || r.valuesSwept).length,
    sweep: records.filter(r => r.valuesSwept).length,
  };
}

export function startDistrictDay(j) {
  j.district ??= { year: 1, stars: 0, earned: 0, grove: 0, kit: [], people: {} };
  const d = j.district;
  if (d.start?.day === j.day) return;
  d.start = { day: j.day, work: work(j), fuel: j.resources?.fuel };
}

// Each colleague has a recurring area of interest. Only offer work that
// could still advance. The desk roles have colleagues instead of a field crew.
function requests(j) {
  if (j.planting) {
    const waiting = j.program?.blocks.some(b => b.status === 'planted');
    return [
      waiting ? ['inspect', 'Walk those plots before we move on.']
        : j.planting.blocksPlanted < j.planting.blocksToPlant && ['plant', 'Get seedlings into the ground today.'],
      j.surveys.freeGrowingComplete < j.surveys.freeGrowingTarget && ['survey', 'Survey a young stand. I want to see what survived.'],
      j.brushing.hectaresComplete < j.brushing.hectaresTarget && ['brush', 'Give those saplings some light. Clear brush today.'],
      j.planting.fillComplete < j.planting.fillTarget && ['fill', 'Go back for the gaps we left last year.'],
    ];
  }
  if (j.plan) {
    const phase = j.plan.phase;
    const approval = phase === 'ministerial_approval';
    return [
      (approval || phase === 'data_gathering') && j.plan.dataCompleteness < 80 && ['data', 'Get fresh data before we make the call.'],
      (approval || phase === 'analysis') && j.plan.analysisQuality < 80 && ['analysis', 'Improve the timber analysis today.'],
      (approval || phase === 'stakeholder_review') && j.plan.stakeholderBuyIn < 75 && ['support', 'Win more support for the plan.'],
    ];
  }
  if (j.permits) return [
    j.permits.backlog > 0 && ['drafted', 'Start a file from the backlog.'],
    j.permits.inReview > 0 && ['approved', 'Get a permit over the line.'],
    j.permits.needsRevision > 0 && ['revised', 'Clear some of the rework first.'],
  ];
  if (j.ledger) return [
    ['cash', 'Close the month with more cash than we started with.'],
    ['ship', 'Keep the mill fed. Make a delivery this month.'],
    ['relations', 'Build stronger relationships this month.'],
  ];
  const block = j.blocks[j.currentBlockIndex];
  const intel = j.reconIntel?.byBlock?.[block?.id];
  const open = isPackageBlock(block) && !isPackageClosed(j, block);
  return [
    j.currentBlockIndex < j.blocks.length - 1 && ['travel', 'Put some kilometres behind us today.'],
    open && !intel?.layoutWalked && !intel?.valuesSwept && ['layout', 'Walk and mark the boundary today.'],
    open && intel?.layoutWalked && !intel?.valuesSwept && ['sweep', 'Check wildlife and cultural features today.'],
  ];
}

// A relationship unlocks a repeatable way to spend surplus stars.
// Settle it with the shift so a saved order cannot pay out twice.
export function reliefStatus(j) {
  const d = j.district;
  const unlocked = Object.values(d.people).some(p => p.trust >= 2);
  const available = unlocked && d.start && d.closed !== d.start.day && !d.relief && d.stars >= 4;
  const effect = j.protagonist && !j.crew?.length ? 'Reduce stress by up to 10' : 'Restore up to 6 morale to each active teammate';
  return { available, unlocked, effect };
}

export function requestRelief(j) {
  if (!reliefStatus(j).available) return false;
  j.district.stars -= 4;
  j.district.relief = true;
  return true;
}

const deskTeam = [{ name: 'Jo', roleName: 'Analyst' }, { name: 'Sam', roleName: 'Reviewer' }, { name: 'Lee', roleName: 'Liaison' }];
const gained = (start, now, key) => (now[key] || 0) > (start.work[key] || 0);
const taskValues = {
  data: ['gather_data'], analysis: ['analyze'], support: ['stakeholder'],
  layout: ['ground_truth'], sweep: ['values_sweep'], travel: ['travel', 'detour_route_constraint'],
  plant: ['plant'], inspect: ['inspect'], fill: ['fill'], survey: ['survey'], brush: ['brush'],
};
export function districtOffers(j, options) {
  const d = j.district;
  if (!d?.start || d.closed === d.start.day || d.promise || (!j.ledger && dayIsSpent(j))) return [];
  const members = j.protagonist && !j.crew?.length ? deskTeam : (j.crew || []).filter(m => m.isActive);
  const now = work(j);
  return requests(j).flatMap((request, index) => {
    if (!request || !members.length || gained(d.start, now, request[0])) return [];
    const [key, goal] = request;
    const tasks = taskValues[key];
    if (tasks && options && !options.some(o => !o.disabled && tasks.includes(o.value))) return [];
    const member = members[index % members.length];
    const { name, roleName } = member;
    const id = [role(j), member.role || roleName, name].join('/');
    return [{ key, goal, id, name, roleName, trust: d.people[id]?.trust || 0 }];
  });
}

export function makePromise(j, key) {
  const offer = districtOffers(j).find(o => o.key === key);
  if (!offer) return false;
  j.district.promise = offer;
  return true;
}

function shiftSpirits(j, amount) {
  if (j.protagonist && !j.crew?.length) {
    j.protagonist.stress = Math.max(0, Math.min(100, j.protagonist.stress - amount));
  } else {
    for (const m of j.crew || []) {
      if (m.isActive) m.morale = Math.max(0, Math.min(100, m.morale + amount));
    }
  }
}

// A full kit should not turn the rest of a career into an ever-growing
// counter. Keep two relief shifts in reserve, then restore habitat.
export const STAR_RESERVE = 8;
export function awardDistrictStars(d, amount) {
  const banked = Math.min(amount, Math.max(0, STAR_RESERVE - d.stars));
  const restored = amount - banked;
  d.stars += banked;
  d.earned += amount;
  d.restored = (d.restored || 0) + restored;
  return { banked, restored };
}

export function restorationBonus(d) {
  const newLand = (d?.restored || 0) - (d?.openingHabitat || 0);
  return Math.min(5, Math.floor(Math.max(0, newLand) / 5));
}

export function finishDistrictDay(j, ui) {
  const d = j.district;
  if (!d?.start || d.closed === d.start.day) return;
  d.closed = d.start.day;
  const now = work(j);
  const advanced = key => gained(d.start, now, key);
  if (equipped(j, 'filters') && advanced('travel') && j.resources.fuel < d.start.fuel) {
    j.resources.fuel = Math.min(d.start.fuel, j.resources.fuel + 4);
  }
  let reward = Object.keys(now).some(advanced) ? 1 : 0;
  const messages = [];
  if (d.relief) {
    const office = j.protagonist && !j.crew?.length;
    shiftSpirits(j, office ? 10 : 6);
    messages.push(office ? 'Relief · Stress eased' : 'Relief · Crew rested');
    delete d.relief;
  }
  const promise = d.promise;
  if (promise) {
    const { id, name, goal, key, trust } = promise;
    const kept = advanced(key);
    const level = kept ? Math.min(3, trust + 1) : Math.max(0, trust - 1);
    const unlocked = kept && trust === 1 && !reliefStatus(j).unlocked;
    if (kept) reward++;
    shiftSpirits(j, kept ? 2 : -2);
    const thanks = {
      plant: 'Good ground for it.', inspect: 'Every plot counts.', brush: 'Look at that light.',
      survey: 'Now we know what survived.', fill: 'No gaps left behind.', travel: 'Good miles today.',
      layout: 'Clean ribbon line.', sweep: 'Good eye out there.', data: 'Solid numbers.', analysis: 'The forecast makes sense now.',
      support: 'They heard us.', cash: 'The books look better.', ship: 'The mill is running.',
      relations: 'We earned some goodwill.', approved: 'Signed and filed.', revised: 'Back on track.',
      drafted: 'One less on the pile.',
    };
    const reaction = kept ? (unlocked ? 'I can cover a shift.' : thanks[key]) : 'You gave me your word.';
    messages.push(`${name} · “${reaction}” Trust ${level}/3`);
    if (unlocked) messages.push('Relief unlocked in Gear');
    if (!kept) messages.push(j.protagonist && !j.crew?.length ? 'Stress +2' : 'Morale −2');
    d.people[id] = { name, trust: level, goal, kept };
    d.last = { name, kept, goal };
    delete d.promise;
  }
  if (!reward && !messages.length) return;
  const first = d.earned === 0;
  const { banked, restored } = awardDistrictStars(d, reward);
  if (restored) messages.unshift(`Reserve full · ${restored} ha restored`);
  if (banked) messages.unshift(`+${banked} ★`);
  if (first && reward) messages.push(j.plan || j.permits || j.ledger ? 'Work → Gear' : 'Map → Gear');
  const receipt = messages.join(' · ');
  j.log?.push({ day: d.closed, type: 'district', summary: receipt });
  ui.write(receipt, promise && !d.last.kept ? 'district-reward term-warning' : 'district-reward term-positive');
}

// Ship only durable progress across seats. No open promises or daily
// snapshots should be settled by the next deployment.
export function archiveDistrict(j) {
  const { stars, earned, kit, people, grove, year, roster = {}, target, restored, openingHabitat } = j.district;
  const checked = j.program?.blocks?.filter(b => b.status === 'inspected') || [];
  const weakest = checked.slice().sort((a, b) => a.quality - b.quality)[0];
  const followUp = j.program
    ? weakest && { id: weakest.id, ha: weakest.ha, quality: weakest.quality }
    : j.district.followUp;
  const team = (j.crew || []).map(m => m.isActive
    ? { name: m.name, role: m.role, roleName: m.roleName, traits: m.traits } : null);
  return { stars, earned, kit, people, year, grove: grove + checked.length, target, followUp, restored, openingHabitat,
    roster: { ...roster, [role(j)]: team } };
}

export function deployDistrict(j, district) {
  if (!district) return;
  j.district = structuredClone(district);
  if (j.season) j.season.year = district.year;
  if (j.program && district.year > 1) {
    const program = j.program;
    const elapsed = district.year - 1;
    program.year += elapsed;
    for (const row of [...program.fill, ...program.brush, ...program.freeGrowing]) row.year += elapsed;
    // Different openings each spring. A marginal inspection follows the
    // crew back as next year's first fill site, within the normal quota.
    for (const block of program.blocks) block.id += '-' + district.year;
    const prior = district.followUp;
    const gap = program.fill[0];
    if (gap && prior?.quality < 90) {
      gap.id = prior.id;
      gap.ha = prior.ha;
      gap.stockedSph = Math.round(gap.mss * (prior.quality / 100));
      gap.trees = Math.round(gap.ha * (gap.mss - gap.stockedSph) * 1.35);
      gap.priorQuality = prior.quality;
    }
  }
  const team = district.roster?.[role(j)] || [];
  // Returning colleagues keep their names, qualifications and traits.
  for (const [i, member] of (j.crew || []).entries()) {
    if (team[i]?.role === member.role) Object.assign(member, team[i]);
  }
}
