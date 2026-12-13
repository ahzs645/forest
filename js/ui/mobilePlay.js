import { plantingFocus } from '../journey/districtMap.js';
import { displayMode } from '../displayMode.js';
import { getActiveCrewCount, getAverageMorale } from '../crew.js';

// Icon names follow the tile order in tools.png.
const tiles = ['sprout', 'trees', 'brush', 'board', 'crew', 'heart', 'coins', 'scope',
  'bag', 'peak', 'energy', 'compass'];
const tasks = {
  plant: ['Plant seedlings', 'sprout'],
  inspect: ['Inspect new planting', 'board'],
  fill: ['Replant gaps', 'trees'],
  brush: ['Clear brush', 'brush'],
  survey: ['Survey young stands', 'scope'],
  rotation: ['Rotate contractors', 'crew'],
  team_briefing: ['Brief the crew', 'crew'],
  meeting: ['Meet a contractor', 'board'],
  resupply: ['Pick up supplies', 'bag'],
  camp_menu: ['Camp & crew', 'bag'],
  set_tempo: ['Set the tempo', 'compass'],
  process_permits: ['Process permits', 'board'],
  professional_admin: ['Check compliance', 'board'],
  gather_data: ['Gather data', 'scope'],
  timber: ['Analyse timber supply', 'trees'],
  values: ['Values workshop', 'crew'],
  support_menu: ['Office & support', 'bag'],
  desk_menu: ['Desk & self', 'bag'],
};
const capitalise = text => text.charAt(0).toUpperCase() + text.slice(1);

export function part(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  if (text) node.textContent = text;
  return node;
}

export function tile(name) {
  const icon = part('span', 'tool-icon');
  icon.style.backgroundPositionX = `${100 * tiles.indexOf(name) / (tiles.length - 1)}%`;
  icon.setAttribute('aria-hidden', 'true');
  return icon;
}

export function symbol(name) {
  const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  icon.setAttribute('class', 'icon');
  icon.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS(icon.namespaceURI, 'use');
  use.setAttribute('href', '#i-' + name);
  icon.append(use);
  return icon;
}

function headline(journey, mission, options) {
  if (journey.district?.promise) return journey.district.promise.name + ' · ' + journey.district.promise.goal;
  const ready = value => options.some(option => option.value === value && !option.disabled);
  if (journey.journeyType === 'manager') {
    return 'Choose a plan. The board checks cash and timber volume every quarter.';
  }
  if (journey.journeyType === 'silviculture') {
    const focus = plantingFocus(journey);
    if (ready('inspect')) return `${focus?.block.id || 'The block'} is planted. Check the seedlings before the crew moves on.`;
    if (ready('plant') && focus?.block.planted) {
      return `${(focus.block.trees - focus.block.planted).toLocaleString('en-CA')} seedlings left on ${focus.block.id}. Finish the block to unlock inspection.`;
    }
    if (ready('plant')) {
      return journey.day === 1
        ? 'Your crew is ready to plant. Pick the first job of the season.'
        : 'The planters are ready for another day on the block.';
    }
    if (ready('fill')) return 'Last year’s seedlings left gaps. The crew can fill them today.';
    if (ready('brush')) return 'Young trees need light. Clear the brush around them.';
    if (ready('survey')) return 'Check whether the young trees can grow without more help.';
  }
  if (journey.journeyType === 'recon' || journey.journeyType === 'field') {
    const next = journey.blocks?.[(journey.currentBlockIndex || 0) + 1];
    if (ready('travel') && next) return `${journey.weather?.name || 'On the trail'}. The next stop is ${next.name}.`;
  }
  return mission?.guidance || mission?.objective || 'Choose the next task for your crew.';
}

function goalLine(journey, mission) {
  if (journey.journeyType === 'manager' && journey.ledger?.aac) {
    return `Annual allowable cut · ${journey.ledger.aac.toLocaleString()} m³`;
  }
  const days = mission?.facts?.find(f => f.label === 'Days left')?.value;
  const meter = mission?.meter;
  let task = meter ? `${meter.label} ${meter.text || Math.round(meter.value) + '%'}` : '';
  if (journey.journeyType === 'silviculture' && journey.planting) {
    const { blocksPlanted, blocksToPlant } = journey.planting;
    const focus = plantingFocus(journey);
    if (focus?.waiting) task = `${blocksPlanted}/${blocksToPlant} planted · Inspect`;
    else if (focus?.block.planted) task = `${focus.block.id} · ${focus.pct}% planted`;
    else if (blocksPlanted < blocksToPlant) task = `${blocksPlanted}/${blocksToPlant} blocks planted`;
    else if (mission?.checklist?.some(row => !row.done)) {
      task = `${mission.checklist.filter(row => row.done).length}/${mission.checklist.length} goals met`;
    }
  }
  return [task, days === '0' ? 'Final day' : days && `${days} day${days === '1' ? '' : 's'} left`].filter(Boolean).join(' · ');
}

function mobileTask(option, label = option.label) {
  if (option.value === 'travel') return [option.label.replace(/^Move on to /, 'Travel to '), 'compass'];
  if (option.more) return [option.label, 'crew'];
  if (option.returnToWork) return ['Back to work', 'compass'];
  const planIcon = { steady: 'board', relationship: 'crew', growth: 'trees', lean: 'coins' };
  return tasks[option.value] || [label, planIcon[option.value] || 'board'];
}

const money = new Intl.NumberFormat('en-CA', {
  style: 'currency', currency: 'CAD', notation: 'compact', maximumFractionDigits: 1,
});

// Presentation only. A preview has no reference to the simulation's action
// handler until the player explicitly confirms the original choice.
export class MobilePlay {
  constructor(ui) {
    this.ui = ui;
    this.wrapper = ui.terminal.closest('.game-wrapper');
    this.phone = matchMedia('(max-width: 700px), (max-height: 500px)');
    this.header = document.getElementById('play-top');
    this.summary = document.getElementById('day-summary');
    this.stats = document.getElementById('play-stats');
    this.header.querySelector('button').addEventListener('click', () => this.menu());
    this.stats.addEventListener('click', () => ui.togglePanel());
    this.phone.addEventListener('change', () => {
      if (ui._currentOptions && ui._choiceHandler) {
        ui._showChoices(ui._currentOptions);
        ui._scrollToBottom();
      }
    });
  }

  get active() {
    return !!this.wrapper.dataset.mobile;
  }

  get groupOpen() {
    return this.active && this.more && this.work;
  }

  reset() {
    this.showLayout(null);
    this.work = false;
    this.more = false;
  }

  showLayout(layout) {
    this.header.hidden = this.stats.hidden = !layout;
    this.summary.hidden = layout !== 'work';
    if (layout) this.wrapper.dataset.mobile = layout;
    else delete this.wrapper.dataset.mobile;
  }

  // Keep the original option array for resize, layout switches and saves.
  prepare(options) {
    const ui = this.ui;
    const journey = ui.trailView?.state && ui._currentJourney;
    const season = journey?.season?.currentSeason || ui.terminal.parentElement.dataset.season;
    if (!this.phone.matches || displayMode.isGrid() || (!journey && (!season || this.work))) {
      this.showLayout(null);
      return options;
    }

    this.showLayout(this.work ? 'work' : journey ? 'decision' : 'strategy');
    const period = ({ manager: 'Month', recon: 'Shift', field: 'Shift' })[journey?.journeyType] || 'Day';
    this.header.querySelector('.play-day').textContent = journey ? `${period} ${journey.day}`
      : 'Season plan';
    const label = this.header.querySelector('.play-season');
    label.hidden = !season;
    if (season) {
      label.dataset.season = season;
      label.lastElementChild.textContent = capitalise(season);
    }
    this.stats.replaceChildren();
    if (journey) {
      const player = !journey.crew?.length && journey.protagonist;
      if (player) {
        this.stat('Energy', Math.round(player.energy) + '%', 'energy');
        this.stat('Stress', Math.round(player.stress) + '%', 'heart');
      } else {
        const crew = journey.crew || [];
        this.stat('Crew', `${getActiveCrewCount(crew)}/${crew.length}`, 'crew');
        this.stat('Morale', Math.round(getAverageMorale(crew)) + '%', 'heart');
      }
      this.stat('Budget', money.format(journey.resources?.budget || 0), 'coins');
    } else {
      for (const fact of ui._missionStatus?.facts || []) {
        if (!['Role', 'Season'].includes(fact.label)) this.stat(fact.label, fact.value);
      }
    }
    const stats = Array.from(this.stats.children, stat =>
      Array.from(stat.children, node => node.textContent).filter(Boolean).join(' '));
    this.stats.setAttribute('aria-label', ['View status', ...stats].join(', '));
    if (!this.work) return options;
    const mission = ui._missionStatus;
    const alert = mission?.alerts?.find(a => a.level === 'danger')
      || mission?.alerts?.find(a => a.level === 'warn');
    const warning = alert?.text?.startsWith('Road check: not recorded yet.')
      ? 'Check the road on arrival. Access is still unconfirmed.'
      : alert?.text;
    this.summary.scrollTop = 0;
    this.summary.replaceChildren(
      part('h2', '', ui.trailView.state.place),
      part('p', alert ? 'day-alert' : '', warning || headline(journey, mission, options)),
      part('div', 'day-goal', goalLine(journey, mission))
    );
    if (options.length <= 5) return options;
    if (this.more) return [{ label: 'Back to work', returnToWork: true }, ...options.slice(4)];
    const labelText = journey.journeyType === 'silviculture' ? 'Crew & more' : 'More actions';
    return [...options.slice(0, 4), { label: labelText, more: true }];
  }

  stat(label, value, icon) {
    const stat = part('span', 'play-stat');
    if (icon) stat.append(tile(icon));
    stat.append(part('span', '', label), part('strong', '', String(value)));
    this.stats.append(stat);
  }

  renderChoice(btn, option, label, tag) {
    const [title, icon] = this.work ? mobileTask(option, label) : [option.shortLabel || label];
    btn.classList.add('play-choice');
    if (icon) btn.append(tile(icon));
    const text = part('span', 'play-choice-text', title);
    if ((option.disabled || option.presentation === 'confirm') && option.description) {
      text.append(part('small', '', option.disabledHint || option.description));
    }
    btn.append(text);
    if (tag) btn.append(part('span', 'choice-tag tag-' + tag.toLowerCase(), tag));
    if (!option.disabled) btn.append(symbol('arrow'));
  }

  showGroup(more) {
    this.more = more;
    this.ui._showChoices(this.ui._currentOptions);
    this.ui.choices.scrollTop = 0;
  }

  choose(option, commit) {
    if (option.more || option.returnToWork) return this.showGroup(!!option.more);
    const detail = option.hint || option.description;
    const menu = ['camp_menu', 'set_tempo', 'desk_menu', 'support_menu', 'briefing', 'rotation', 'back', 'cancel'].includes(option.value);
    // Native confirmation screens already show the final price and impact.
    if (!detail || menu || option.presentation === 'confirm' || typeof option.value === 'symbol'
      || option.value === 'detail' || option.label === 'Back') {
      return commit();
    }

    const title = this.work ? mobileTask(option)[0] : option.shortLabel || option.label;
    const content = part('div', 'action-preview');
    if (option.preview) {
      const { summary, facts } = option.preview;
      content.append(part('p', '', summary));
      const list = part('dl', '');
      for (const [name, value] of facts) list.append(part('dt', '', name), part('dd', '', value));
      const notes = part('details', '');
      notes.append(part('summary', '', 'Full details'), part('p', '', detail));
      content.append(list, notes);
    } else {
      if (option.shortLabel) content.append(part('strong', '', option.label));
      content.append(part('p', '', detail));
    }
    const handler = this.ui._choiceHandler;
    this.ui.showModal({
      title,
      content,
      actions: [
        { label: 'Back' },
        { label: option.preview?.confirm || 'Confirm', primary: true, onClick: () => {
          if (handler === this.ui._choiceHandler) commit();
        } }
      ]
    });
  }

  menu() {
    const ui = this.ui;
    const list = part('div', 'play-menu');
    function entry(label, icon, run) {
      const btn = part('button', '');
      btn.type = 'button';
      btn.append(symbol(icon), label);
      btn.addEventListener('click', () => {
        ui.closeModal();
        run();
      });
      list.append(btn);
    }
    if (ui._currentJourney?.district && ui.trailView.state) entry(ui.trailView.state.desk ? 'District work' : 'District map', 'map', () => ui.districtView.open());
    entry('Status', 'stats', () => ui.togglePanel());
    entry('Field log', 'book', () => {
      const log = part('div', 'play-log');
      for (const line of ui.terminal.querySelectorAll('.term-line, .term-box')) {
        if (line.textContent.trim()) log.append(part('p', line.className, line.textContent));
      }
      ui.showModal({ title: 'Field log', content: log, actions: [{ label: 'Back to game' }] });
    });
    for (const [label, icon, trigger] of [
      ['Journey log', 'log', ui.logBtn], ['Glossary', 'book', ui.glossaryBtn],
      ['Compliance intel', 'shield', ui.intelBtn], ['Help', 'help', ui.helpBtn],
      ['Settings', 'gear', ui.gameSettingsBtn],
    ]) entry(label, icon, () => trigger.click());
    const trail = ui.trailView;
    if (trail.state) {
      entry(trail.illustrated ? 'Use ASCII scenery' : 'Use pixel art', 'terminal', () => trail.styleButton.click());
      entry(trail.collapsed ? 'Show scenery' : 'Hide scenery', 'map', () => trail.toggle.click());
    }
    entry('Leave game', 'restart', () => ui.restartBtn.click());
    ui.showModal({ title: 'Game menu', content: list, actions: [{ label: 'Back to game' }] });
  }
}
