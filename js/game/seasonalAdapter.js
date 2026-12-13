/**
 * Seasonal Adapter
 * Renders a seasonal-engine run through the expedition site's TerminalUI, so
 * the strategy game plays inside the main terminal instead of a separate
 * React app. TuiGameController stays the single source of truth (it also
 * drives the classic tui.html view, the balance sims, and the CLI) — this is
 * just its fourth renderer.
 *
 * Cards are rendered decision-first: title, one situation paragraph, choices.
 * The rest of what a card carries (context, flavor, why-now, provenance) sits
 * behind a free [More context] choice that never advances the controller.
 */

import { TuiGameController } from '../../tui/controller.js';
import { makeRng } from '../engine/rng.js';
import { formatMetricName } from '../engine/shared.js';
import { recordTieredRun } from '../career.js';
import { formatMetricDelta } from '../engine/effects.js';

const METRIC_ORDER = ['progress', 'forestHealth', 'relationships', 'compliance', 'budget'];
const METRIC_SHORT = {
  progress: 'Progress',
  forestHealth: 'Forest',
  relationships: 'Relations',
  compliance: 'Compliance',
  budget: 'Budget',
};

/**
 * The seasonal dashboard. On a UI with a mission pane (the browser terminal)
 * the five meters, season, role, and mandate render there; otherwise it
 * falls back to the one-line text strip (capture UIs, sims).
 */
export function renderMetricStrip(ui, gameState = {}) {
  const metrics = gameState.metrics || {};
  const keys = METRIC_ORDER.filter((key) => metrics[key] !== undefined);
  if (!keys.length) return;

  const season = gameState.currentSeasonContext?.label
    || (gameState.round ? `Season ${gameState.round}/${gameState.totalRounds || 4}` : '');
  const scenery = gameState.currentSeasonContext?.season?.toLowerCase()
    || ['spring', 'summer', 'fall', 'winter'][gameState.round - 1];
  ui.showAssignment?.(gameState.area?.id, gameState.role?.id, scenery);
  const role = gameState.roleDisplayName || gameState.role?.name || '';
  const strip = gameState.objectiveStrip;
  const objective = typeof strip === 'string' ? strip : strip?.line;

  if (typeof ui.setMissionStatus === 'function') {
    const facts = keys.map((key) => {
      const value = Math.round(metrics[key]);
      return {
        label: METRIC_SHORT[key] || formatMetricName(key),
        value: `${value}`,
        tone: value <= 25 ? 'danger' : value <= 40 ? 'warn' : undefined
      };
    });
    if (season) facts.unshift({ label: 'Season', value: season });
    if (role) facts.push({ label: 'Role', value: role });

    // The worst risk already reads as the guidance line; listing it again as
    // an alert chip showed every warning twice.
    const guidance = strip?.pressure || null;
    const alerts = (strip?.risks || [])
      .map((risk) => risk.label || `${formatMetricName(risk.metric)} at risk`)
      .filter((text) => text !== guidance)
      .map((text) => ({ level: 'warn', text }));
    // A noticed shortcut's watch stands for the rest of the year.
    if (strip?.watch) alerts.push({ level: 'warn', text: strip.watch });

    const goal = strip?.goal
      ? (strip.winCondition ? `${strip.goal} Win: ${strip.winCondition}.` : strip.goal)
      : (objective || null);
    ui.setMissionStatus({
      objective: goal,
      meter: metrics.progress !== undefined
        ? { label: 'Progress', value: Math.round(metrics.progress), text: `${Math.round(metrics.progress)}%` }
        : null,
      facts,
      guidance,
      alerts
    });
    return;
  }

  const parts = keys.map((key) => `${METRIC_SHORT[key] || formatMetricName(key)} ${Math.round(metrics[key])}`);
  const context = [season, role].filter(Boolean).join(' · ');
  if (context) ui.write(context, 'term-dim');
  ui.write(parts.join(' | '));
  if (typeof objective === 'string' && objective) ui.write(objective, 'term-dim');
}

function riskTag(detail) {
  if (!detail) return '';
  if (detail.riskLevel === 'high') return ' [RISKY]';
  if (detail.riskLevel === 'medium') return ' [TRADEOFF]';
  if (detail.riskLevel === 'low' || detail.riskLevel === 'safe') return ' [SAFE]';
  return '';
}

/**
 * The offer's terms, in reading order, for a shortcut card: what it pays, the
 * odds it holds this season, and that refusing is free. Empty for any other
 * card.
 */
export function collectShortcutLines(contentData = {}) {
  const shortcut = contentData.shortcut;
  if (!shortcut) return [];
  const odds = [shortcut.oddsText, shortcut.declineText].filter(Boolean).join('. ');
  return [
    shortcut.offerText ? { text: shortcut.offerText, className: 'term-shortcut-offer' } : null,
    odds ? { text: odds.endsWith('.') ? odds : `${odds}.`, className: 'term-shortcut-odds' } : null,
  ].filter(Boolean);
}

// The terminal re-anchors to its bottom after every write, so on a short
// screen a long offer scrolled its own banner and title out of view. Pin the
// first of `selectors` that still leaves `endSelector` on screen (the banner,
// else the title) to the top, when the card would not otherwise fit.
function anchorCardTop(ui, selectors, endSelector) {
  const terminal = ui?.terminal;
  if (!terminal || typeof terminal.querySelector !== 'function') return;
  const offset = (el) => el.getBoundingClientRect().top - terminal.getBoundingClientRect().top + terminal.scrollTop;
  const end = endSelector ? terminal.querySelector(endSelector) : null;
  const endBottom = end ? offset(end) + end.getBoundingClientRect().height : terminal.scrollHeight;
  const anchors = selectors.map((selector) => terminal.querySelector(selector)).filter(Boolean);
  if (!anchors.length) return;
  const anchor = anchors.find((el) => endBottom - offset(el) <= terminal.clientHeight) || anchors[anchors.length - 1];
  const top = offset(anchor);
  if (top < terminal.scrollTop || endBottom > terminal.scrollTop + terminal.clientHeight) {
    terminal.scrollTop = Math.max(0, top - 4);
  }
}

export function collectDetailLines(contentData = {}) {
  const lines = [];
  const context = contentData.context;
  if (typeof context === 'string') {
    lines.push(context);
  } else if (context && typeof context === 'object') {
    if (context.operation) lines.push(`Operation: ${context.operation}`);
    if (context.objective) lines.push(`Objective: ${context.objective}`);
    if (context.stakes) lines.push(`Stakes: ${context.stakes}`);
  }
  if (contentData.whyNow) lines.push(`Why now: ${contentData.whyNow}`);
  if (contentData.flavor) lines.push(contentData.flavor);
  if (contentData.surfaceReason) lines.push(contentData.surfaceReason);
  if (contentData.sourceLabel) lines.push(`Source: ${contentData.sourceLabel}`);
  return lines.filter((line, i, all) => line && all.indexOf(line) === i);
}

// The controller builds multi-line bodies (the "Why This Happened" bullets
// with their Why: / This season: sub-lines); one ui.write per line keeps them
// from running together into a single paragraph.
function writeLines(ui, text, className) {
  for (const line of String(text).split('\n')) {
    if (line.trim()) ui.write(line, className);
  }
}

// The first card's onboarding brief: the same goal / how to play / role /
// win the classic view shows in its "Your mission" panel.
function writeMission(ui, mission) {
  if (Array.isArray(mission)) {
    for (const line of mission) ui.write(line, 'term-dim');
    return;
  }
  if (typeof mission === 'string') {
    if (mission) ui.write(mission, 'term-dim');
    return;
  }
  if (!mission || typeof mission !== 'object') return;
  ui.write('');
  ui.writeDivider('YOUR MISSION');
  if (mission.goal) ui.write(`Goal: ${mission.goal}`);
  for (const step of mission.steps || []) ui.write(`• ${step}`, 'term-dim');
  if (mission.mandate) ui.write(`Your role: ${mission.mandate}`);
  if (mission.win) ui.write(`Win: ${mission.win}`);
}

/**
 * The seasonal year as Journey Log rows, for the hub's [L] Log. The log the
 * modal normally reads belongs to the expedition journey, which a seasonal
 * run does not have.
 */
const LOG_ICONS = {
  assignment: '●',
  event: '!',
  issue: '!',
  temptation: '$',
  consequence: '×',
  recovery: '+',
};

export function buildSeasonalLogEntries(gameState) {
  return (gameState?.history || [])
    .filter((entry) => entry?.title)
    .map((entry) => {
      const delta = formatMetricDelta(entry.effects || {});
      return {
        day: entry.round ?? '',
        dayLabel: 'Season',
        icon: LOG_ICONS[entry.type] || '·',
        type: entry.type === 'consequence' ? 'event' : 'action',
        summary: entry.title,
        detail: [entry.option, delta].filter(Boolean).join(' — '),
      };
    });
}

function writeNotice(ui, notice) {
  if (!notice?.body && !notice?.heading) return;
  const style = notice.tone === 'danger'
    ? 'writeDanger'
    : notice.tone === 'warning' ? 'writeWarning' : 'write';
  if (notice.heading) ui.writeDivider(notice.heading);
  if (notice.body) {
    for (const line of String(notice.body).split('\n')) {
      if (!line.trim()) continue;
      (ui[style] || ui.write).call(ui, line);
    }
  }
  ui.write('');
}

/**
 * Render one seasonal card and resolve the player's real choice index.
 * Handles the free [More context] loop internally.
 * @returns {Promise<number>} index into `options`
 */
export async function promptSeasonalCard(ui, contentData = {}, options = [], gameState = null) {
  const details = contentData.optionDetails || [];
  const shortcut = contentData.shortcut || null;
  // An offer prints its whole brief up front; its context block only
  // restated the role's standing objective, so it gets no More context.
  const detailLines = shortcut ? [] : collectDetailLines(contentData);
  let showDetail = false;

  for (;;) {
    ui.clear();
    if (gameState?.metrics) {
      renderMetricStrip(ui, gameState);
      ui.write('');
    } else if (gameState === null) {
      // Setup and resume cards (the controller's null snapshot) have no run
      // yet: never leave the last year's meters standing beside them.
      ui.clearMissionStatus?.();
    }

    writeNotice(ui, contentData.notice);

    const title = contentData.title || contentData.heading || contentData.text || '';
    if (shortcut) {
      ui.write(shortcut.banner, 'term-shortcut-banner');
    } else if (contentData.cardLabel) {
      ui.write(contentData.cardLabel, 'term-dim');
    }
    if (title && contentData.mission && !showDetail && !shortcut && !contentData.notice) {
      ui.write(title, 'term-header term-anchor');
    } else if (title) {
      ui.writeHeader(title);
    }
    // A card scheduled by an earlier choice says which one, right under its
    // title rather than behind More context.
    if (contentData.provenance) ui.write(contentData.provenance, 'term-provenance');
    if (contentData.headline && contentData.headline !== title) {
      ui.write(contentData.headline, shortcut ? 'term-shortcut-headline' : '');
    }
    if (contentData.subtitle) ui.write(contentData.subtitle, 'term-dim');
    if (contentData.note) ui.write(contentData.note, 'term-dim');
    const body = contentData.description || contentData.body || '';
    if (body) writeLines(ui, body);
    for (const line of collectShortcutLines(contentData)) ui.write(line.text, line.className);
    writeMission(ui, contentData.mission);

    if (showDetail && detailLines.length) {
      ui.writeDivider('CONTEXT');
      for (const line of detailLines) ui.write(line, 'term-dim');
    }
    ui.write('');

    const choices = options.map((option, index) => {
      const label = typeof option === 'string' ? option : option?.label || String(option);
      const detail = details[index];
      return {
        label: `${label}${riskTag(detail)}`,
        ...(detail?.portrait && { portrait: detail.portrait }),
        ...(detail?.districtId && { districtId: detail.districtId }),
        description: detail?.preview || detail?.description || '',
        value: index,
      };
    });
    if (detailLines.length && !showDetail) {
      choices.push({ label: 'More context', description: 'Background on this card (free)', value: 'detail' });
    }

    const pending = ui.promptChoice(contentData.decisionPrompt || '', choices);
    if (shortcut) anchorCardTop(ui, ['.term-shortcut-banner', '.term-shortcut-banner + .term-header'], '.term-shortcut-odds');
    else if (contentData.provenance) anchorCardTop(ui, ['.term-header', '.term-provenance'], '.term-provenance');
    const picked = await pending;
    if (picked.value === 'detail') {
      showDetail = true;
      continue;
    }
    return picked.value;
  }
}

/** Year-end summary, decision-first with the full review behind a free action. */
export async function promptSummaryCard(ui, contentData = {}, options = [], gameState = null) {
  let showFull = false;
  for (;;) {
    ui.clear();
    if (gameState) {
      renderMetricStrip(ui, gameState);
      ui.write('');
    }
    ui.write(contentData.heading || 'Year End Review', 'term-header term-anchor');
    if (contentData.tier) {
      ui.write(`ENDING: ${String(contentData.tier).toUpperCase()}${contentData.score != null ? ` · SCORE ${contentData.score}/100` : ''}`);
    }
    if (contentData.body) writeLines(ui, contentData.body);
    for (const reason of contentData.scoreReasons || []) ui.write(`• ${reason}`);
    if (contentData.style?.label) {
      ui.write(`Style: ${contentData.style.label} — ${contentData.style.tendency || ''}`, 'term-dim');
    }
    // The role lens is the one line that says what the year meant for this
    // hat, so it reads before the achievements and notices, not after them.
    if (contentData.roleLens) ui.write(contentData.roleLens, 'term-dim');
    for (const bullet of contentData.bullets || []) ui.write(bullet);
    for (const medal of contentData.achievements || []) ui.write(medal, 'term-dim');

    if (showFull) {
      const sections = [
        ['KEY DECISIONS', contentData.highlights],
        ['SEASON REVIEW', contentData.seasonSummaries],
        ['TRENDLINES', contentData.trendLines],
      ];
      for (const [label, lines] of sections) {
        if (!Array.isArray(lines) || !lines.length) continue;
        ui.writeDivider(label);
        for (const line of lines) ui.write(line, 'term-dim');
      }
    }
    ui.write('');

    const choices = options.map((option, index) => ({
      label: typeof option === 'string' ? option : option?.label || String(option),
      value: index,
    }));
    if (!showFull) {
      choices.push({ label: 'Review the full year', description: 'Decisions, seasons, trendlines (free)', value: 'detail' });
    }

    const picked = await ui.promptChoice('', choices);
    if (picked.value === 'detail') {
      showFull = true;
      continue;
    }
    return picked.value;
  }
}

/**
 * Play a full seasonal run inside the terminal.
 * @param {Object} ui - TerminalUI
 * @param {Object} [options]
 * @param {number} [options.seed] - seeded rng (defaults to a random seed so
 *   the controller's season-boundary autosave stays functional)
 * @param {{companyName: string, roleIndex: number, areaIndex: number}} [options.preset]
 *   - skip the controller's setup cards (used by the campaign)
 * @param {string} [options.saveKey] - override the controller autosave slot
 * @param {Function} [options.onLogAvailable] - receives a function that returns
 *   the year so far as Journey Log rows (the hub's [L] Log).
 * @param {Function} [options.onExitAvailable] - receives an exit function the
 *   host can call (the Escape modal's "Save & return"); it unblocks the
 *   pending card and unwinds the run, leaving the boundary autosave on file.
 *   Returns false when the run cannot unwind cleanly (no card pending).
 * @returns {Promise<{state: Object, summary: Object, quit: boolean}>}
 */
// The expedition status bar and stat cards show journey data the seasonal
// game doesn't have; hide them while the adapter owns the screen.
// (Exported for the campaign, which alternates between strategy cards and
// live deployments.)
export function setExpeditionChromeHidden(hidden) {
  if (typeof document === 'undefined') return;
  for (const id of ['status-bar', 'stat-cards', 'modern-stats-row', 'metrics-sidebar']) {
    const el = document.getElementById(id);
    if (el) el.style.display = hidden ? 'none' : '';
  }

  // Seasonal Strategy owns the mission dashboard, but it has no expedition
  // crew, supply stockpile, or current field location. Hide those sections
  // instead of leaving expedition placeholders in an otherwise valid mode.
  for (const panelId of ['radio-panel', 'crew-panel', 'resources-panel', 'location-panel']) {
    const section = document.getElementById(panelId)?.closest('.panel-section');
    if (section) section.style.display = hidden ? 'none' : '';
  }

  const panelTitle = document.querySelector('.panel-title');
  if (panelTitle) panelTitle.textContent = hidden ? 'STRATEGY DASHBOARD' : 'STATUS REPORT';
}

export async function runSeasonalGame(ui, options = {}) {
  setExpeditionChromeHidden(true);
  try {
    return await runSeasonalGameInner(ui, options);
  } finally {
    setExpeditionChromeHidden(false);
  }
}

async function runSeasonalGameInner(ui, options = {}) {
  const seed = options.seed ?? Math.floor(Math.random() * 0x100000000);
  let exitRequested = false;
  const controller = new TuiGameController({
    onSave: options.onSave,
    rng: makeRng(seed),
    ...(options.saveKey ? { saveKey: options.saveKey } : {}),
    onExit: () => { exitRequested = true; },
  });

  if (typeof options.onLogAvailable === 'function') {
    options.onLogAvailable(() => buildSeasonalLogEntries(controller.gs));
  }

  if (typeof options.onExitAvailable === 'function') {
    options.onExitAvailable(() => {
      // The season-boundary autosave is already parked; unblocking the
      // pending card lets the loop below notice and hand the hub back.
      const unblocked = ui.resolveActiveChoice?.({
        label: 'Return to district office',
        value: 'seasonal-exit',
      });
      if (unblocked) exitRequested = true;
      return Boolean(unblocked);
    });
  }

  if (options.preset) {
    controller.setInputText(options.preset.companyName || 'The Timber Wolves');
    controller.submitCurrent();
    controller.selectOption(options.preset.roleIndex ?? 0);
    controller.selectOption(options.preset.areaIndex ?? 0);
  }

  let guard = 0;
  while (guard++ < 2000) {
    if (exitRequested) {
      return { state: controller.gs, summary: null, quit: true };
    }
    const view = controller.getState();
    const { mode, contentData } = view;

    if (mode === 'setup-name') {
      // Play Again lands here with last year's meters still in the pane.
      ui.clearMissionStatus?.();
      ui.clear();
      ui.writeHeader('SEASONAL STRATEGY');
      ui.write('Four seasons, five meters, one operating area. Decisions echo.');
      ui.write('');
      const name = await ui.promptText('Crew handle:', 'The Timber Wolves');
      controller.setInputText(name || 'The Timber Wolves');
      controller.submitCurrent();
      continue;
    }

    if (mode === 'end') {
      const summary = contentData;
      // A finished year (or crisis debrief) plants its tree in the career
      // forest. Filed on arrival at the summary: the controller has already
      // cleared its autosave, so a reload here cannot replay and refile it.
      if (summary?.tier) {
        recordTieredRun(controller.gs?.gameMode === 'crisis-command' ? 'crisis-command' : 'seasonal', summary);
      }
      const optionLabels = view.options || [];
      if (optionLabels.length) {
        const index = await promptSummaryCard(ui, contentData, optionLabels, view.gameState);
        if (index === contentData.restartIndex) {
          controller.selectOption(index);
          continue;
        }
      }
      return { state: controller.gs, summary, quit: false };
    }

    const optionLabels = view.options || [];
    if (!optionLabels.length) {
      // Non-interactive beat (shouldn't happen in seasonal flow) — nudge past.
      controller.submitCurrent();
      continue;
    }

    const index = await promptSeasonalCard(ui, contentData, optionLabels, view.gameState);
    if (exitRequested) {
      return { state: controller.gs, summary: null, quit: true };
    }
    controller.selectOption(index);
  }

  return { state: controller.gs, summary: null, quit: true };
}
