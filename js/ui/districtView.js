import { STAR_RESERVE, buyUpgrade, districtKit, districtOffers, makePromise, reliefStatus, requestRelief } from '../journey/district.js';
import { districtSites, percent } from '../journey/districtMap.js';
import { paintDistrict } from '../scene/districtMap.js';
import { saveDistrictChoices } from '../game/saveLoad.js';
import { part, tile, symbol } from './mobilePlay.js';

function button(text, action, css = '') {
  const b = part('button', css, text);
  b.type = 'button';
  b.addEventListener('click', action);
  return b;
}

function showMap(panel, j) {
  const { sites, summary, title } = districtSites(j);
  let selected = Math.max(0, sites.findIndex(s => s.active));
  const desk = !!(j.plan || j.permits || j.ledger);
  const board = part('div', desk ? 'district-list' : 'district-map');
  const detail = part('div', 'district-info');
  detail.setAttribute('aria-live', 'polite');
  const pages = part('div', 'district-pages');
  panel.append(part('p', 'district-caption', summary), board, pages, detail);
  board.setAttribute('aria-label', title);
  function select(i) {
    selected = i;
    const site = sites[i];
    const heading = site.style === 'fog' ? 'Unscouted'
      : j.permits || j.journeyType === 'recon' || j.journeyType === 'field' ? site.label
        : `${site.label} · ${percent(site.progress)}%`;
    detail.replaceChildren(part('strong', '', heading), part('p', '', site.detail));
    for (const b of board.querySelectorAll('button')) {
      b.setAttribute('aria-pressed', String(Number(b.dataset.index) === i));
    }
  }
  function render() {
    const offset = desk ? 0 : Math.floor(selected / 6) * 6;
    const group = desk ? sites : sites.slice(offset, offset + 6);
    board.replaceChildren();
    let coords;
    if (!desk) {
      const canvas = part('canvas', '');
      canvas.setAttribute('aria-hidden', 'true');
      board.append(canvas);
      coords = paintDistrict(canvas, group, offset);
    }
    group.forEach((site, k) => {
      const index = offset + k;
      const name = site.label + (site.done ? ' ✓' : '');
      const b = button('', () => select(index));
      b.dataset.index = index;
      b.setAttribute('aria-label', name + ' · ' + site.detail);
      b.append(part('span', '', name));
      if (desk) {
        b.append(part('span', '', site.value ?? (percent(site.progress) + '%')));
      } else Object.assign(b.style, coords[k]);
      board.append(b);
    });
    if (!desk && sites.length > 6) {
      const back = button('← Prev', () => { selected = offset - 6; render(); });
      const next = button('Next →', () => { selected = offset + 6; render(); });
      back.disabled = offset === 0;
      next.disabled = offset + 6 >= sites.length;
      pages.replaceChildren(back, part('span', '', `Sheet ${1 + offset / 6}/${Math.ceil(sites.length / 6)}`), next);
    }
    select(selected);
  }
  if (sites.length) render();
  const d = j.district;
  if (d?.grove || d?.target || d?.restored) {
    panel.append(part('p', 'district-caption', [d.grove && `${d.grove} earlier blocks growing`, d.restored && `${d.restored} ha restored`, d.target && `Deliver ${d.target}/4 seasons for 3 ★`].filter(Boolean).join(' · ')));
  }
}

function showCrew(panel, j, commit, options) {
  const d = j.district;
  const offers = districtOffers(j, options);
  if (d.promise) {
    panel.append(part('strong', '', 'Promised to ' + d.promise.name), part('p', '', d.promise.goal));
  } else if (offers.length) {
    const cost = j.protagonist && !j.crew?.length ? '+2 stress' : '−2 morale';
    panel.append(part('p', '', `Keep a promise for +1 trust and +1 ★. Break it for −1 trust and ${cost}.`));
    for (const offer of offers) {
      const row = part('div', 'district-row');
      const copy = part('div', '');
      copy.append(part('strong', '', offer.name + ' · ' + (offer.roleName || 'Crew')),
        part('p', '', '“' + offer.goal + '”'), part('small', '', `Trust ${offer.trust}/3`));
      const accept = button('Promise', () => commit(current => makePromise(current, offer.key)), 'promise');
      accept.setAttribute('aria-label', `Promise ${offer.name} · ${offer.goal}`);
      row.append(copy, accept);
      panel.append(row);
    }
  } else panel.append(part('p', '', 'No open requests. Check in again at the start of a shift.'));
  panel.append(part('p', 'district-caption', 'Reach trust 2 with a teammate to unlock relief in Gear.'));
  if (d.last) panel.append(part('p', 'district-memory', `${d.last.name} remembers your ${d.last.kept ? 'kept' : 'broken'} promise. “${d.last.goal}”`));
}

function showGear(panel, j, commit) {
  panel.append(part('p', '', `Earn ★ for progress. Keep up to ${STAR_RESERVE} ★ for gear. Each extra star restores 1 ha.`));
  for (const item of districtKit(j)) {
    const row = part('div', 'district-row');
    const copy = part('div', '');
    copy.append(part('strong', '', item.name), part('p', '', item.effect));
    const buy = button(item.owned ? 'Equipped' : `${item.price} ★`, () => commit(current => buyUpgrade(current, item.id)), 'buy');
    buy.disabled = item.owned || j.district.stars < item.price;
    buy.setAttribute('aria-label', (item.owned ? 'Equipped ' : 'Buy ') + item.name + ' · ' + item.price + ' stars');
    row.append(tile(item.icon), copy, buy);
    panel.append(row);
  }
  const relief = reliefStatus(j);
  const row = part('div', 'district-row');
  const copy = part('div', '');
  copy.append(part('strong', '', 'Relief shift'), part('p', '', `${relief.effect} at shift end.`));
  if (!relief.unlocked) copy.append(part('small', '', 'Needs trust 2'));
  else if (j.district.closed === j.district.start?.day) copy.append(part('small', '', 'Available next shift'));
  const call = button(j.district.relief ? 'Booked' : '4 ★', () => commit(requestRelief), 'relief');
  call.disabled = !relief.available;
  call.setAttribute('aria-label', 'Book relief · 4 stars');
  row.append(tile('crew'), copy, call);
  panel.append(row);
  if (j.campaignStartMetrics) {
    panel.append(part('p', 'district-caption', 'Every 5 ha restored this year adds 1 forest health next spring, up to 5.'));
  }
}

export class DistrictView {
  constructor(ui) {
    this.ui = ui;
    this.trigger = button('', () => this.open(), 'trail-map');
    this.label = part('span', '');
    this.trigger.append(symbol('map'), this.label);
    this.trigger.hidden = true;
    ui.trailView.styleButton.before(this.trigger);
  }

  sync(j) {
    this.trigger.hidden = !j.district;
    if (!j.district) return;
    const label = this.ui.trailView.state?.desk ? 'Work' : 'Map';
    this.label.textContent = label + (j.district.stars ? ` · ${j.district.stars} ★` : '');
  }

  open() {
    const ui = this.ui;
    const j = ui._currentJourney;
    const d = j?.district;
    if (!d || !ui.trailView.state) return;
    const view = part('div', 'district-view');
    const tabs = part('div', 'district-tabs');
    const panel = part('div', 'district-panel');
    const feedback = part('div', 'district-feedback');
    feedback.setAttribute('role', 'status');
    const items = [[ui.trailView.state.desk ? 'Work' : 'Map', showMap], ['Crew', showCrew], ['Gear', showGear]];
    const update = () => {
      this.sync(j);
      ui.modalTitle.textContent = `District · Year ${d.year} · ${d.stars} ★`;
    };
    const display = index => {
      panel.replaceChildren();
      ui.modalBody.scrollTop = 0;
      feedback.textContent = '';
      Array.from(tabs.children).forEach((b, i) => b.setAttribute('aria-pressed', String(i === index)));
      items[index][1](panel, j, action => {
        if (ui._currentJourney !== j || !action(j)) return;
        update();
        display(index);
        const saved = saveDistrictChoices(j);
        feedback.textContent = (index === 1 ? `Promised to ${d.promise.name}.` : action === requestRelief ? 'Relief booked.' : 'Gear equipped.')
          + (saved ? '' : ' Saves at the next checkpoint.');
        if (ui.mobile.active && ui.mobile.work) ui.mobile.prepare(ui._currentOptions);
        tabs.children[index].focus({ preventScroll: true });
      }, ui.mobile.work ? ui._currentOptions : []);
    };
    items.forEach(([label], i) => tabs.append(button(label, () => display(i))));
    view.append(tabs, feedback, panel);
    display(0);
    ui.showModal({ title: 'District', content: view, actions: [{ label: 'Back to game' }] });
    update();
  }
}
