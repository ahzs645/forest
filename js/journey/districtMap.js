import { isPackageBlock, isPackageClosed } from './packages.js';

// Use the exact work records. A full planting bar isn't an inspection and
// visiting a waypoint isn't a signed package.
const ratio = (n, total) => total > 0 && Number.isFinite(n) ? Math.max(0, Math.min(1, n / total)) : 0;
const number = n => Math.round(n || 0).toLocaleString('en-CA');
export const percent = fraction => fraction >= 1 ? 100 : Math.min(99, Math.round(fraction * 100));

export function plantingFocus(j) {
  const blocks = j.program?.blocks || [];
  const waiting = blocks.find(b => b.status === 'planted');
  const block = waiting || blocks.find(b => b.status === 'planting' || b.status === 'pending');
  if (!block) return null;
  return { block, waiting: !!waiting, pct: percent(ratio(block.planted, block.trees)) };
}

export function plantingFraction(j) {
  const blocks = j.program?.blocks;
  if (blocks?.length) {
    return ratio(blocks.reduce((n, b) => n + b.planted, 0), blocks.reduce((n, b) => n + b.trees, 0));
  }
  return ratio(j.planting?.blocksPlanted, j.planting?.blocksToPlant);
}

function site(label, progress, detail, active, done = progress >= 1, style = 'trees') {
  return { label, detail, progress, active, done, style };
}

export function districtSites(j) {
  if (j.journeyType === 'silviculture' && j.program) {
    const focus = plantingFocus(j);
    const planting = j.program.blocks.map(b => {
      const checked = b.status === 'inspected';
      const stage = checked ? `Inspected · ${b.quality}% quality`
        : b.status === 'planted' ? 'Inspection due' : b.planted ? 'In progress' : 'Unplanted';
      return site(b.id, ratio(b.planted, b.trees),
        `${stage} · ${b.ha} ha\n${number(b.planted)} of ${number(b.trees)} trees planted. ${checked ? '' : b.status === 'planted' ? 'Walk the plots before moving on.' : number(b.trees - b.planted) + ' left.'}`,
        focus?.block === b, checked);
    });
    const { planting: p, brushing: b, surveys: s } = j;
    const other = [];
    if (p.fillTarget) {
      const gap = j.program.fill?.[0];
      const previous = gap?.priorQuality ? ` ${gap.id} scored ${gap.priorQuality}% last year. ${gap.done ? 'Replanted.' : number(gap.trees) + ' trees needed.'}` : '';
      other.push(site('Gaps', ratio(p.fillComplete, p.fillTarget), `${p.fillComplete || 0} of ${p.fillTarget} openings replanted.${previous}`));
    }
    if (b.hectaresTarget) {
      const queue = (j.program.brush || []).reduce((n, o) => n + Math.max(0, o.ha - o.treated), 0);
      other.push(site('Brush', ratio(b.hectaresComplete, b.hectaresTarget),
        `${number(b.hectaresComplete)} of ${b.hectaresTarget} ha released. ${number(queue)} ha still need light.`, false, !queue && b.hectaresComplete >= b.hectaresTarget));
    }
    if (s.freeGrowingTarget) other.push(site('Surveys', ratio(s.freeGrowingComplete, s.freeGrowingTarget),
      `${s.freeGrowingComplete} of ${s.freeGrowingTarget} stands declared free-growing. Only passing stands count.`));
    if (!focus && other.some(o => !o.done)) other.find(o => !o.done).active = true;
    return { title: 'Regeneration', sites: [...planting, ...other], summary: `${number(p.seedlingsPlanted)} planted · ${planting.filter(b => b.done).length}/${planting.length} inspected` };
  }
  if (['recon', 'field'].includes(j.journeyType)) {
    const here = j.currentBlockIndex || 0;
    const range = j.district?.kit?.includes('scope') ? 3 : 1;
    const sites = j.blocks.map((b, i) => {
      const closed = isPackageClosed(j, b);
      const seen = i <= here;
      const isBlock = isPackageBlock(b);
      if (!seen && !closed && i > here + range) return site('?', 0, 'Unscouted. Move closer to reveal this stop.', false, false, 'fog');
      const intel = j.reconIntel?.byBlock?.[b.id];
      const checks = [
        ['access', intel?.accessGroundTruthed],
        ['layout', intel?.layoutWalked ?? intel?.valuesSwept],
        ['values', intel?.valuesSwept],
      ];
      const completed = checks.filter(([, done]) => done).length;
      const next = checks.find(([, done]) => !done)?.[0];
      const what = closed ? 'Package signed' : isBlock
        ? `${completed}/3 checks${next ? ' · Next ' + next : ' · Awaiting sign-off'}` : 'Waypoint';
      const terrain = b.terrain || b.description || '';
      return site(String(i + 1), closed || (seen && !isBlock) ? 1 : completed / 3,
        `${b.name} · ${what}\n${i === here ? 'Here' : !seen ? 'Ahead' : 'Visited'} · ${terrain}`,
        i === here, isBlock ? closed : seen, isBlock ? 'trees' : 'camp');
    });
    return { title: 'Traverse', sites, summary: `${number(j.distanceTraveled)} km · ${j.blocksAssessed || 0}/${sites.filter((_, i) => isPackageBlock(j.blocks[i])).length} packages signed` };
  }
  if (j.plan) {
    const stages = [['Data', 'dataCompleteness', 80], ['Analysis', 'analysisQuality', 80], ['Support', 'stakeholderBuyIn', 75], ['Confidence', 'ministerialConfidence', 80]];
    const sites = stages.map(([name, key, target]) => site(name, ratio(j.plan[key], target),
      `${name} at ${number(j.plan[key])}%. Aim for ${target}% on this part of the file.`));
    sites.forEach((s, i) => { s.value = number(j.plan[stages[i][1]]) + '%'; });
    const focus = sites.find(s => !s.done);
    if (focus) focus.active = true;
    return { title: 'Planning file', sites, summary: `${sites.filter(s => s.done).length}/4 readiness targets met` };
  }
  if (j.permits) {
    const p = j.permits;
    const stages = [['Backlog', 'backlog'], ['Drafts', 'drafting'], ['Screen', 'submitted'], ['Referral', 'inReferral'], ['Review', 'inReview'], ['Rework', 'needsRevision'], ['Issued', 'approved']];
    const sites = stages.map(([name, key]) => site(name, ratio(p[key] || 0, p.target),
      `${p[key] || 0} ${p[key] === 1 ? 'file' : 'files'}. ${key === 'approved' ? 'These count toward delivery.' : 'Only issued permits count toward delivery.'}`,
      key === 'approved', key === 'approved' && p.approved >= p.target, 'camp'));
    sites.forEach((s, i) => { s.value = number(p[stages[i][1]]); });
    return { title: 'Permit queue', sites, summary: `${p.approved}/${p.target} issued · ${p.needsRevision || 0} to revise` };
  }
  const ledger = j.ledger || {};
  const volume = ledger.deliveredYtd || 0;
  const sites = [1, 2, 3, 4].map(q => site('Q' + q, ratio(j.day - 1 - (q - 1) * 3, 3),
    `Quarter ${q} · ${Math.min(3, Math.max(0, j.day - 1 - (q - 1) * 3))}/3 months closed. Check cash and cut before the board meets.`, Math.ceil(j.day / 3) === q, j.day > q * 3, 'camp'));
  return { title: 'Annual operations', sites, summary: `${number(volume)} / ${number(ledger.aac)} m³ delivered` };
}
