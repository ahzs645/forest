/**
 * BC Forestry Trail - Oregon Trail Style Game
 * Main game loop and orchestration
 *
 * This is the slim orchestrator that delegates to mode-specific runners.
 */

import { startDistrictDay } from '../journey/district.js';
import { TerminalUI } from '../ui.js';
import { FORESTER_ROLES, OPERATING_AREAS } from '../data/index.js';
import { generateCrew, getCrewDisplayInfo } from '../crew.js';
import {
  createJourney,
  formatJourneyLog
} from '../journey.js';
import { checkScheduledEvents } from '../events.js';
import { ensureDaySeed } from '../events/dayRng.js';
import { FIELD_RESOURCES } from '../resources.js';

// Import mode runners
import { runReconDay } from '../modes/recon.js';
import { runSilvicultureDay } from '../modes/silviculture.js';
import { runPlanningDay } from '../modes/planning.js';
import { runPermittingDay } from '../modes/permitting.js';
import { runManagerDay } from '../modes/manager.js';
import { checkEndConditions as evaluateEndConditions } from '../modes/shared/endConditions.js';

// Import display mode manager
import { displayMode } from '../displayMode.js';
import { theme } from '../theme.js';

// Import extracted display modules
import { showJourneyIntro } from './intro.js';
import { runFinalDebrief } from './debrief.js';
import { handleEvent } from '../modes/shared/handleEvent.js';
import { holdFollowUpForDay } from '../journey/fieldMechanics.js';
import { saveActiveRun, loadActiveRun, clearActiveRun, findUnreadableSaves } from './saveLoad.js';

/**
 * Apply difficulty multipliers to journey resources
 * (exported for the campaign, which builds its own journeys per season)
 */
export function applyDifficultyMultipliers(journey, difficulty) {
  if (difficulty === 'normal') return;

  const resourceMult = difficulty === 'easy' ? 1.3 : 0.8;
  const r = journey.resources;
  const excludedKeys = new Set();

  if (journey.journeyType === 'silviculture') {
    excludedKeys.add('seedlings');
  }

  for (const key of Object.keys(r)) {
    if (!excludedKeys.has(key) && typeof r[key] === 'number') {
      const scaled = Math.round(r[key] * resourceMult);
      const fieldDefinition = ['field', 'recon'].includes(journey.journeyType)
        ? FIELD_RESOURCES[key]
        : null;
      r[key] = fieldDefinition ? Math.min(fieldDefinition.max, scaled) : scaled;
    }
  }

  if (journey.journeyType === 'planning' && Number.isFinite(journey.deadline)) {
    journey.deadline += difficulty === 'easy' ? 2 : -1;
  }
  // The permit season is sized so the calendar binds (js/modes/permitting.js
  // getPermitApprovalRate carries the rest of the difficulty).
  if (journey.journeyType === 'permitting' && Number.isFinite(journey.deadline)) {
    journey.deadline += difficulty === 'easy' ? 3 : 0;
  }
  journey.startingResources = { ...r };
}

export class ForestryTrailGame {
  constructor(ui = null) {
    displayMode.apply();
    theme.apply();

    this.ui = ui || new TerminalUI();
    this.journey = null;
    this.gameOver = false;
    this.victory = false;
    this._restartConfirmOpen = false;
    this._choosingExpedition = false;
    this._campaignActive = false;
    this._seasonalActive = false;
    this._seasonalExitFn = null;
    this._seasonalLogFn = null;

    this.ui.onRestartRequest(() => this._promptRestart());
    this.ui.onLogRequest(() => this._showLog());
    this._bindKeyboard();

    // Dev/test hook: lets automated tests inspect or fast-forward a run.
    if (typeof window !== 'undefined') {
      window.__forestGame = this;
    }
  }

  _showLog() {
    if (this._seasonalActive && this._seasonalLogFn) {
      this.ui.showLog(this._seasonalLogFn());
      return;
    }
    if (!this.journey) {
      this.ui.showLog([]);
      return;
    }
    const logEntries = formatJourneyLog(this.journey);
    this.ui.showLog(logEntries);
  }

  reportSave(saved, location) {
    if (saved) this.lastSave = location;
    this.saveFailed = !saved;
    const warning = document.getElementById('save-warning');
    if (warning) warning.hidden = saved;
  }

  get saveMessage() {
    const last = this.lastSave ? `Last save — ${this.lastSave}.` : 'No checkpoint for this run yet.';
    return this.saveFailed ? `Autosave failed. ${last} Leaving will lose unsaved progress.` : last;
  }

  get returnLabel() {
    if (this.saveFailed) return 'Leave without saving';
    return this.lastSave ? 'Save & return to district office' : 'Return to district office';
  }

  /** Persist the current decision checkpoint, including an in-progress shift. */
  checkpoint() {
    // Campaign deployments are saved by the campaign (bcft.campaign.v1);
    // writing the expedition slot here would shadow the year with a phantom
    // standalone run.
    if (this._campaignActive || !this.journey) return;
    const period = this.journey.journeyType === 'manager' ? 'month' : 'day';
    this.reportSave(saveActiveRun(this.journey), `${period} ${this.journey.day}`);
  }

  _bindKeyboard() {
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        // Already consumed (e.g. the UI just closed a modal or panel with it)
        if (event.defaultPrevented) return;
        if (this.ui.isModalOpen()) return;
        event.preventDefault();
        this._promptRestart();
      }
    });
  }

  _promptRestart() {
    if (this._restartConfirmOpen) return;
    // The setup UI owns Escape until the final difficulty prompt.
    if (this.ui._isLandingVisible?.() || this.ui._isInitOverlayVisible?.()) return;
    if (this._choosingExpedition) {
      this.ui.resolveActiveChoice({ label: 'Return to main menu', value: 'menu' });
      return;
    }
    if (this._campaignActive) {
      this._promptCampaignExit();
      return;
    }
    if (this._seasonalActive) {
      this._promptSeasonalExit();
      return;
    }
    if (!this.journey) return;
    this._restartConfirmOpen = true;

    // Keep Playing leads (and takes focus) so a stray Escape-then-Enter
    // resumes the shift instead of deleting the run; the destructive choice
    // comes last.
    this.ui.openModal({
      title: 'Leave the Expedition?',
      dismissible: true,
      onClose: () => { this._restartConfirmOpen = false; },
      buildContent: (container) => {
        const msg = document.createElement('p');
        msg.textContent = this.lastSave
          ? `${this.saveMessage} Resume from LOAD DATA. Abandoning deletes the save for good.`
          : this.saveMessage;
        msg.style.marginTop = '0';
        container.appendChild(msg);
      },
      actions: [
        {
          label: 'Keep Playing',
          primary: true,
          onSelect: () => { this.ui.closeModal(); }
        },
        {
          label: this.returnLabel,
          danger: this.saveFailed,
          onSelect: () => {
            this.ui.closeModal();
            // The latest checkpoint is already on file; just hand back the hub.
            this.journey = null;
            this.gameOver = false;
            this.victory = false;
            this.start({ offerResume: false });
          }
        },
        {
          label: 'Abandon (delete save)',
          danger: true,
          onSelect: () => {
            this.ui.closeModal();
            clearActiveRun();
            this.gameOver = false;
            this.victory = false;
            this.start();
          }
        }
      ]
    });
  }

  /**
   * Campaign quit: the year is already parked in its own save at each day
   * boundary, so leaving never deletes anything — reload back to the hub.
   * @private
   */
  _promptCampaignExit() {
    this._restartConfirmOpen = true;
    this.ui.openModal({
      title: 'Return to District Office?',
      dismissible: true,
      onClose: () => { this._restartConfirmOpen = false; },
      buildContent: (container) => {
        const msg = document.createElement('p');
        msg.textContent = `${this.saveMessage} Campaigns resume from the saved morning or briefing.`;
        msg.style.marginTop = '0';
        container.appendChild(msg);
      },
      // Keep Playing leads and takes focus, as on the expedition prompt: an
      // Escape-then-Enter never throws away the day's cards.
      actions: [
        {
          label: 'Keep Playing',
          primary: true,
          onSelect: () => { this.ui.closeModal(); }
        },
        {
          label: this.returnLabel,
          danger: this.saveFailed,
          onSelect: () => {
            this.ui.closeModal();
            window.location.reload();
          }
        }
      ]
    });
  }

  /**
   * Seasonal quit: the controller autosaves at every season boundary; the
   * adapter unwinds cleanly back to the hub with the run kept on file.
   * @private
   */
  _promptSeasonalExit() {
    this._restartConfirmOpen = true;
    this.ui.openModal({
      title: 'Return to District Office?',
      dismissible: true,
      onClose: () => { this._restartConfirmOpen = false; },
      buildContent: (container) => {
        const msg = document.createElement('p');
        msg.textContent = `${this.saveMessage} Seasonal runs resume from the start of the saved season.`;
        msg.style.marginTop = '0';
        container.appendChild(msg);
      },
      // Keep Playing first: Escape-then-Enter must not replay the season.
      actions: [
        {
          label: 'Keep Playing',
          primary: true,
          onSelect: () => { this.ui.closeModal(); }
        },
        {
          label: this.returnLabel,
          danger: this.saveFailed,
          onSelect: () => {
            this.ui.closeModal();
            if (!this._seasonalExitFn?.()) {
              window.location.reload();
            }
          }
        }
      ]
    });
  }

  /**
   * Boot (or return) to the district office hub and run whatever the player
   * picks there.
   * @param {Object} [options]
   * @param {boolean} [options.offerResume=true] - offer the saved expedition
   *   up front; off when the player has just stepped away from it
   */
  async start({ offerResume = true } = {}) {
    this.reportSave(true, null);
    this.ui.prepareForNewGame();
    this.ui.clear();
    this.gameOver = false;
    this.victory = false;

    // Deep link from the retired standalone TUI page (tui.html forwards
    // here): jump straight into the seasonal game. One-shot — the param is
    // stripped so quitting back out lands on the normal hub.
    if (typeof window !== 'undefined'
      && new URLSearchParams(window.location.search).get('mode') === 'seasonal') {
      window.history.replaceState(null, '', window.location.pathname);
      const { runSeasonalGame } = await import('./seasonalAdapter.js');
      this.ui._hideLandingScreen?.();
      await this._runSeasonal(runSeasonalGame);
      this.start();
      return;
    }

    // A save this build cannot resume (damaged, partial, or from an older
    // schema) must never reach the renderer: say so and clear the slot.
    const unreadable = findUnreadableSaves();
    if (unreadable.length) {
      await this._promptUnreadableSaves(unreadable);
    }

    // A saved run survives refreshes, tab evictions, and crashes
    let savedRun = offerResume ? loadActiveRun() : null;
    if (savedRun) {
      // Keep the dashboard behind the modal truthful instead of showing the
      // landing-page Day 1 placeholders beside a later saved checkpoint.
      // The schema check cannot foresee every field the panels read, so a
      // save that still fails to render is treated as unreadable too.
      this.journey = savedRun;
      try {
        this.ui.updateAllStatus(savedRun);
      } catch (error) {
        console.error('Saved expedition failed to render:', error);
        this.journey = null;
        savedRun = null;
        this.ui.prepareForNewGame();
        await this._promptUnreadableSaves([
          { label: 'expedition', reason: 'it no longer matches this version of the game', discard: clearActiveRun },
        ]);
      }
    }
    if (savedRun) {
      const resume = await this._promptResume(savedRun);
      if (resume === 'resume') {
        await this._resumeSavedRun(savedRun);
        return;
      }
      if (resume === 'fresh') {
        clearActiveRun();
      }
      // 'later' keeps the save on file; either way the hub owns the screen now.
      this.journey = null;
      this.ui.prepareForNewGame();
    }

    const init = await new Promise((resolve) => {
      const handleFallback = (e) => {
        window.removeEventListener('initFlowComplete', handleFallback);
        resolve(e.detail);
      };
      window.addEventListener('initFlowComplete', handleFallback);

      this.ui.runInitializationFlow({
        defaultCrewName: 'The Timber Wolves',
        roles: FORESTER_ROLES,
        areas: OPERATING_AREAS
      }).then(resolve);
    });

    // Load Data on the landing screen resumes the auto-saved run directly.
    if (init?.action === 'load' && init.journey) {
      await this._resumeSavedRun(init.journey);
      return;
    }

    // Seasonal Strategy plays in this same terminal via the adapter; when the
    // year ends (or the player quits out), fall back to the landing screen.
    if (init?.action === 'seasonal') {
      const { runSeasonalGame } = await import('./seasonalAdapter.js');
      await this._runSeasonal(runSeasonalGame);
      this.start();
      return;
    }

    // Campaign — the unified year (see docs/unified_campaign.md).
    if (init?.action === 'campaign') {
      const { runCampaign } = await import('./campaign.js');
      try {
        await runCampaign(this);
      } catch (error) {
        // Deployment days recover inside the campaign; this catches the
        // briefing, review, and year-end screens so a bad save or a bug there
        // never strands the player on a screen with no choices.
        await this._recoverFromCampaignError(error);
        return;
      }
      this.start();
      return;
    }

    const crewName = init?.crewName || 'The Timber Wolves';
    const role = init?.role || FORESTER_ROLES[0];
    const area = init?.area || OPERATING_AREAS[0];

    // Only one expedition fits on file. If a parked run is still saved (the
    // player chose "Not now" at boot), starting a new one would silently
    // overwrite it — ask first, exactly as the landing screen promises.
    this._choosingExpedition = true;
    const parkedRun = loadActiveRun();
    if (parkedRun) {
      this.ui.clear();
      this.ui.writeHeader('SAVED EXPEDITION ON FILE');
      this.ui.write(`${parkedRun.companyName || 'Your crew'} — ${parkedRun.role?.name || 'Forester'}, `
        + `${parkedRun.area?.name || 'the operating area'}, day ${parkedRun.day}.`);
      this.ui.write('Only one expedition can be on file at a time.', 'term-dim');
      this.ui.write('');
      const keep = await this.ui.promptChoice('Starting a new expedition abandons the saved one.', [
        { label: 'Resume the saved expedition', value: 'resume' },
        { label: 'Start new (abandons the save)', value: 'new' }
      ]);
      if (keep.value === 'menu') {
        this._choosingExpedition = false;
        return this.start({ offerResume: false });
      }
      if (keep.value === 'resume') {
        this._choosingExpedition = false;
        await this._resumeSavedRun(parkedRun);
        return;
      }
    }

    // Difficulty selection
    this.ui.clear();
    this.ui.writeHeader('SELECT DIFFICULTY');
    this.ui.write(`${crewName} · ${role.name}`);
    this.ui.write(`${area.name} · ${area.becCode}`, 'term-dim');
    this.ui.write('');
    const difficultyChoice = await this.ui.promptChoice('Difficulty:', [
      { label: 'Greenhorn (Easy)', description: 'More resources, fewer events. Learn the ropes.', value: 'easy' },
      { label: 'Journeyman (Normal)', description: 'Standard challenge. Balanced experience.', value: 'normal' },
      { label: 'Old Growth (Hard)', description: 'Fewer resources, more events. For veterans.', value: 'hard' }
    ]);
    this._choosingExpedition = false;
    if (difficultyChoice.value === 'menu') return this.start({ offerResume: false });
    // Leaving at the difficulty screen should still keep a parked save.
    if (parkedRun) clearActiveRun();
    const difficulty = difficultyChoice.value || 'normal';

    this.ui.clear();
    this.ui.writeHeader('BC FORESTRY TRAIL');
    this.ui.write('System online. Deployment package confirmed.');
    this.ui.write('');
    this.ui.write(`Crew: ${crewName}`);
    this.ui.write(`Role: ${role.name}`);
    this.ui.write(`Operating Area: ${area.name}`);
    this.ui.write(`BEC Zone: ${area.becZone}`);
    const diffLabel = difficulty === 'easy' ? 'Greenhorn' : difficulty === 'hard' ? 'Old Growth' : 'Journeyman';
    this.ui.write(`Difficulty: ${diffLabel}`);
    this.ui.write('');

    const legacyJourneyType = role.journeyType || 'field';
    // The GM's executive team (CFO, woodlands manager, chief forester...) is
    // built by createManagerJourney; a generic desk crew here handed the
    // woodlands portfolio to whichever analyst came first. Silviculture builds
    // its own checker, accredited surveyor, OFA 3 attendant and driver, as the
    // campaign already does; a layout crew has nobody to walk plots or sign.
    const crew = legacyJourneyType === 'manager' || role.id === 'silviculture'
      ? undefined
      : generateCrew(5, legacyJourneyType);

    this.journey = createJourney({
      crewName,
      role,
      area,
      crew
    });

    this.journey.difficulty = difficulty;
    applyDifficultyMultipliers(this.journey, difficulty);
    this.ui.updateAllStatus(this.journey);

    this.ui.write('');
    this.ui.writeHeader(`${crewName.toUpperCase() || 'YOUR CREW'} - ${role.name}`);
    if (area.dominantTrees?.length) {
      this.ui.write(`Dominant Species: ${area.dominantTrees.join(', ')}`);
    }
    this.ui.write('');

    this.ui.writeDivider('YOUR CREW');
    for (const member of this.journey.crew || []) {
      const info = getCrewDisplayInfo(member);
      this.ui.write(`${info.name} - ${info.role}`);
    }
    this.ui.write('');

    showJourneyIntro(this.ui, this.journey);

    ensureDaySeed(this.journey);
    this.checkpoint();
    await this._mainLoop();
  }

  /**
   * Run a seasonal year with the quit flow wired: while the adapter owns the
   * screen, Escape offers "Save & return to district office" and unwinds
   * through the exit hook the adapter registers here.
   * @private
   */
  async _runSeasonal(runSeasonalGame) {
    this._seasonalActive = true;
    this._seasonalExitFn = null;
    try {
      await runSeasonalGame(this.ui, {
        onSave: (ok, location) => this.reportSave(ok, location),
        onExitAvailable: (fn) => { this._seasonalExitFn = fn; },
        onLogAvailable: (fn) => { this._seasonalLogFn = fn; }
      });
    } finally {
      this._seasonalActive = false;
      this._seasonalExitFn = null;
      this._seasonalLogFn = null;
    }
  }

  /**
   * Restore a saved expedition and hand control back to the main loop.
   * @private
   */
  async _resumeSavedRun(savedRun) {
    this.journey = savedRun;
    this.reportSave(true, `${savedRun.journeyType === 'manager' ? 'month' : 'day'} ${savedRun.day}`);
    this.gameOver = false;
    this.victory = false;
    this.ui.writeHeader('EXPEDITION RESUMED');
    this.ui.write(`${savedRun.companyName || 'Your crew'} — ${savedRun.area?.name || 'the operating area'}, day ${savedRun.day}.`);
    this.ui.write(savedRun.activeReconShift
      ? 'Restored the latest decision checkpoint. The day is still yours to spend.'
      : savedRun.activeDeskDay?.day === savedRun.day
        ? 'Restored the latest decision checkpoint. The day picks up where you left it.'
        : 'Restored the latest completed-shift checkpoint. Back to work.', 'term-dim');
    this.ui.write('');
    await this._mainLoop();
  }

  /**
   * Tell the player which saves cannot be resumed and discard them, so the
   * hub (and LOAD DATA) only ever offers runs that will actually load.
   * @param {Array<{label: string, reason: string, discard: Function}>} saves
   * @private
   */
  _promptUnreadableSaves(saves) {
    return new Promise((resolve) => {
      const discardAll = () => {
        for (const save of saves) save.discard();
        resolve();
      };
      const plural = saves.length > 1;
      const names = saves.map((save) => save.label).join(' and ');
      this.ui.openModal({
        title: plural ? 'Saves Can\'t Be Read' : 'Save Can\'t Be Read',
        dismissible: true,
        onClose: discardAll,
        buildContent: (container) => {
          const msg = document.createElement('p');
          msg.textContent = `Your ${names} save${plural ? 's are' : ' is'} damaged or from an older version `
            + `of the game, so ${plural ? 'they' : 'it'} can't be resumed. Discarding clears `
            + `${plural ? 'them' : 'it'}; nothing else on file is touched.`;
          msg.style.marginTop = '0';
          container.appendChild(msg);
          for (const save of saves) {
            const detail = document.createElement('p');
            detail.className = 'term-dim';
            detail.textContent = `${save.label[0].toUpperCase()}${save.label.slice(1)}: ${save.reason}.`;
            container.appendChild(detail);
          }
        },
        actions: [
          {
            label: 'Discard and continue',
            primary: true,
            onSelect: () => { this.ui.closeModal(); }
          }
        ]
      });
    });
  }

  /**
   * A campaign screen outside the deployment loop threw. Explain, then let the
   * player retry from the saved year or clear it — never a dead screen.
   * @private
   */
  async _recoverFromCampaignError(error) {
    console.error('Campaign error:', error);
    const { clearCampaign } = await import('./campaign.js');
    this.ui.write('');
    this.ui.writeDanger(`Something broke in the district office: ${error.message}`);
    this.ui.write(this.saveMessage, 'term-dim');
    const recovery = await this.ui.promptChoice('', [
      { label: 'Reload & Resume', value: 'reload' },
      { label: 'Discard the campaign year', value: 'fresh' }
    ]);
    if (recovery.value === 'fresh') {
      clearCampaign();
    }
    window.location.reload();
  }

  /**
   * Offer to resume a saved expedition. Resolves 'resume', 'later' (keep the
   * save, go to the hub — also what Escape means here), or 'fresh' (delete).
   * @private
   */
  _promptResume(savedRun) {
    return new Promise((resolve) => {
      let settled = false;
      const settle = (value) => {
        if (settled) return;
        settled = true;
        resolve(value);
      };
      this.ui.openModal({
        title: 'Expedition in Progress',
        dismissible: true,
        onClose: () => settle('later'),
        buildContent: (container) => {
          const msg = document.createElement('p');
          const roleName = savedRun.role?.name || 'Forester';
          msg.textContent = `${savedRun.companyName || 'Your crew'} — ${roleName}, `
            + `${savedRun.area?.name || 'operating area'}, day ${savedRun.day}`
            + `${savedRun.activeReconShift ? ' — mid-shift' : savedRun.activeDeskDay?.day === savedRun.day ? ' — mid-day' : ''}.`;
          msg.style.marginTop = '0';
          container.appendChild(msg);
        },
        actions: [
          {
            label: 'Resume Expedition',
            primary: true,
            onSelect: () => { settle('resume'); this.ui.closeModal(); }
          },
          {
            label: 'Not Now (keep it saved)',
            onSelect: () => { settle('later'); this.ui.closeModal(); }
          },
          {
            label: 'Start Fresh (abandons this expedition)',
            onSelect: () => { settle('fresh'); this.ui.closeModal(); }
          }
        ]
      });
    });
  }

  async _mainLoop() {
    while (!this.gameOver && !this.victory) {
      try {
        startDistrictDay(this.journey);
        this.ui.updateAllStatus(this.journey);
        // A save from before day seeds existed gets one now; a seeded day
        // keeps its dice (js/events/dayRng.js).
        ensureDaySeed(this.journey);

        const scheduledEvent = checkScheduledEvents(this.journey);
        if (scheduledEvent) {
          await this._handleEvent(scheduledEvent);
          if (this.gameOver) break;
        }

        switch (this.journey.journeyType) {
          case 'recon':
            await runReconDay(this);
            break;
          case 'silviculture':
            await runSilvicultureDay(this);
            break;
          case 'planning':
            await runPlanningDay(this);
            break;
          case 'permitting':
            await runPermittingDay(this);
            break;
          case 'manager':
            await runManagerDay(this);
            break;
          case 'field':
            await runReconDay(this);
            break;
          case 'desk':
          default:
            await runPermittingDay(this);
            break;
        }

        this._checkEndConditions();

        // Day boundary: persist so refresh/eviction never loses the run. The
        // next day's dice are rolled first, so a reload replays that day
        // with the same draw and the same outcomes.
        if (!this.gameOver && !this.victory) {
          ensureDaySeed(this.journey);
          this.checkpoint();
        }
      } catch (error) {
        // A crash must not reach the debrief or poison the career record.
        // The last day-boundary save survives, so a reload offers Resume.
        console.error('Main loop error:', error);
        this.ui.write('');
        this.ui.writeDanger(`Something broke in the field office: ${error.message}`);

        // Debug context — enough to triage from the screen, not just the console.
        this.ui.write(`Mode: ${this.journey?.journeyType || 'unknown'} | Day: ${this.journey?.day ?? '?'}`, 'term-dim');
        const isDevBuild = typeof import.meta !== 'undefined' && import.meta.env?.DEV;
        if (isDevBuild && error.stack) {
          this.ui.write(error.stack, 'term-dim');
        }
        this.ui.write(this.saveMessage, 'term-dim');

        // Offer recovery and a clean break, so a bug on resume is not a trap.
        const recovery = await this.ui.promptChoice('', [
          { label: 'Reload & Resume', value: 'reload' },
          { label: 'Start Fresh', value: 'fresh' }
        ]);
        if (recovery.value === 'fresh') {
          clearActiveRun();
        }
        window.location.reload();
        return;
      }
    }

    try {
      await runFinalDebrief(this.ui, this.journey, this.victory);
    } catch (error) {
      // The debrief must never fail silently. A crash here used to leave the
      // player mid-sequence with no explanation and no way forward; surface
      // it explicitly (same idiom as the day-loop crash handler above) and
      // still hand back control instead of stranding the run.
      console.error('Final debrief error:', error);
      this.ui.write('');
      this.ui.writeDanger(`Something broke while closing out the expedition: ${error.message}`);
      this.ui.write(`Mode: ${this.journey?.journeyType || 'unknown'} | Victory: ${this.victory}`, 'term-dim');
      const isDevBuild = typeof import.meta !== 'undefined' && import.meta.env?.DEV;
      if (isDevBuild && error.stack) {
        this.ui.write(error.stack, 'term-dim');
      }
    }

    // Clear the autosave only once the debrief has fully played out. Clearing
    // it up front meant a page reload mid-debrief lost the finished run — no
    // resume, no service record — and looked like the game "forgot" the win.
    clearActiveRun();

    await this.ui.promptChoice('', [{ label: 'Return to District Office', value: 'restart' }]);
    this.start();
  }

  async _handleEvent(event) {
    // A field crew's follow-up is the day's own situation, dealt by the mode.
    if (holdFollowUpForDay(this.journey, event)) return;
    await handleEvent(this, event);
  }

  _checkEndConditions() {
    const result = evaluateEndConditions(this.journey);
    if (!result) {
      return;
    }

    if (result.gameOver) {
      this.gameOver = true;
      this.journey.endReason = result.reason || this.journey.gameOverReason || 'Operations halted';
      return;
    }

    if (result.victory) {
      this.victory = true;
      this.journey.endReason = result.reason || this.journey.endReason || 'Expedition completed!';
    }
  }
}
