/**
 * Modern UI Module
 * Handles modern mode UI updates (stats row, metrics sidebar, stat cards)
 */

import { displayMode } from '../displayMode.js';
import { getActiveCrewCount, getAverageMorale } from '../crew.js';
import { getOperationalProgress } from '../journey.js';
import { formatDollars } from '../resources.js';

/**
 * The sidebar's budget gauge: what is left against what this run started
 * with. Every role's purse is a different size (a recce wallet of $3,200, a
 * GM's $850,000), so a fixed divisor read 8500% for a GM on day one. The
 * number can pass 100% when a run earns money; the bar stops at full.
 * @param {Object} journey
 * @returns {{percent: number, fill: number}|null} null when there is no budget
 */
export function describeBudgetGauge(journey) {
  const budget = Number(journey?.resources?.budget);
  if (journey?.resources?.budget === undefined || !Number.isFinite(budget)) return null;
  const start = [
    journey.startingResources?.budget,
    journey.budgetStart,
    journey.program?.budgetStart,
    journey.resources.maxBudget,
  ].map(Number).find((value) => Number.isFinite(value) && value > 0);
  if (!start) return null;
  const percent = Math.round((budget / start) * 100);
  return { percent, fill: Math.max(0, Math.min(100, percent)) };
}

/**
 * Modern UI mixin
 */
export const ModernUIMixin = {
  /**
   * Update modern mode UI elements (stats row, metrics sidebar, stat cards)
   * @param {Object} journey - Journey state
   * @param {boolean} isProtagonistMode - Whether in protagonist mode
   */
  _updateModernUI(journey, isProtagonistMode) {
    const progress = this._calculateProgress(journey);
    const isFieldType = journey.journeyType === 'field' || journey.journeyType === 'recon';

    const period = isFieldType ? 'SHIFT' : journey.journeyType === 'manager' ? 'MONTH' : 'DAY';
    if (this.modernTimeLabel) this.modernTimeLabel.textContent = period;
    if (this.modernYearValue) {
      this.modernYearValue.textContent = Number.isFinite(journey.deadline)
        ? `${Math.min(journey.day, journey.deadline)} / ${journey.deadline}`
        : String(journey.day);
    }
    if (this.modernFundsValue) {
      this.modernFundsValue.textContent = formatDollars(journey.resources?.budget ?? 0);
    }
    if (this.modernZoneValue) {
      // becZone reads "SBSmc2 – Sub-Boreal Spruce moist cold"; the card is a
      // one-line slot, so it gets the subzone code and leaves the prose out.
      const becZone = journey.area?.becZone?.split('–')[0].trim();
      this.modernZoneValue.textContent = becZone || journey.area?.name || journey.zone || '—';
    }
    // Not all jobs track forest health. On a crew assignment display the
    // team available for work, and on a solo assignment show personal energy.
    const health = journey.metrics?.forestHealth ?? journey.values?.biodiversity;
    const team = journey.crew || [];
    const showCrew = !Number.isFinite(health) && team.length > 0;
    const active = showCrew ? getActiveCrewCount(team) : 0;
    const gauge = showCrew ? active * 100 / team.length
      : Number.isFinite(health) ? health : journey.protagonist?.energy;
    if (this.modernEcoLabel) {
      this.modernEcoLabel.textContent = showCrew ? 'ACTIVE CREW' : Number.isFinite(health) ? 'ECO-HEALTH' : 'ENERGY';
    }
    if (this.modernEcoValue) {
      this.modernEcoValue.textContent = showCrew ? `${active} / ${team.length}`
        : Number.isFinite(gauge) ? `${Math.round(gauge)}%` : '—';
    }
    if (this.modernEcoFill) {
      this.modernEcoFill.style.width = `${Number.isFinite(gauge) ? Math.round(gauge) : 0}%`;
    }

    // Metrics sidebar
    if (this.metricProgressValue) {
      this.metricProgressValue.textContent = `${progress}%`;
    }
    if (this.metricProgressFill) {
      this.metricProgressFill.style.width = `${progress}%`;
    }

    if (this.metricEnergyLabel) this.metricEnergyLabel.textContent = isProtagonistMode ? 'ENERGY' : 'MORALE';
    if (isProtagonistMode && journey.protagonist) {
      const energy = journey.protagonist.energy ?? 100;
      const stress = journey.protagonist.stress || 0;

      if (this.metricEnergyValue) this.metricEnergyValue.textContent = `${energy}%`;
      if (this.metricEnergyFill) {
        this.metricEnergyFill.style.width = `${energy}%`;
        this.metricEnergyFill.classList.toggle('low', energy < 50);
        this.metricEnergyFill.classList.toggle('critical', energy < 25);
      }

      if (this.metricStressLabel) this.metricStressLabel.textContent = 'STRESS';
      if (this.metricStressValue) this.metricStressValue.textContent = `${stress}%`;
      if (this.metricStressFill) this.metricStressFill.style.width = `${stress}%`;
    } else if (journey.crew) {
      const morale = Math.round(getAverageMorale(journey.crew));
      if (this.metricEnergyValue) this.metricEnergyValue.textContent = `${morale}%`;
      if (this.metricEnergyFill) {
        this.metricEnergyFill.style.width = `${morale}%`;
        this.metricEnergyFill.classList.toggle('low', morale < 50);
        this.metricEnergyFill.classList.toggle('critical', morale < 25);
      }

      // A crew has no stress meter; the same slot reports how much of it is
      // laid up instead.
      const injuredCount = journey.crew.filter(c => c.status === 'injured').length;
      const injuredPercent = journey.crew.length > 0 ? Math.round((injuredCount / journey.crew.length) * 100) : 0;
      if (this.metricStressLabel) this.metricStressLabel.textContent = 'INJURED';
      if (this.metricStressValue) this.metricStressValue.textContent = `${injuredPercent}%`;
      if (this.metricStressFill) this.metricStressFill.style.width = `${injuredPercent}%`;
    }

    // Budget: what is left of what the run started with
    const budgetGauge = describeBudgetGauge(journey);
    if (budgetGauge) {
      if (this.metricBudgetValue) this.metricBudgetValue.textContent = `${budgetGauge.percent}%`;
      if (this.metricBudgetFill) {
        this.metricBudgetFill.style.width = `${budgetGauge.fill}%`;
        this.metricBudgetFill.classList.toggle('low', budgetGauge.percent < 30);
        this.metricBudgetFill.classList.toggle('critical', budgetGauge.percent < 15);
      }
    }

    // Directive text
    if (this.directiveText) {
      const directives = {
        recon: 'Complete reconnaissance of all blocks while managing crew fatigue.',
        field: 'Complete field operations while maintaining safety standards.',
        silviculture: 'Meet planting and survey targets within budget constraints.',
        planning: "Get the FSP and first FOM through the District Manager's decision.",
        permitting: 'Get the season\'s permits issued by the district before the deadline.',
        manager: 'Lead the company through the full term with the books and the board onside.',
        desk: 'Complete administrative tasks efficiently.'
      };
      this.directiveText.textContent = directives[journey.journeyType] || directives.desk;
    }

    // Stat cards (duplicate of status bar for modern layout)
    if (this.statDayLabel) {
      this.statDayLabel.textContent = period;
    }
    if (this.statDayValue) {
      this.statDayValue.textContent = Number.isFinite(journey.deadline)
        ? Math.min(journey.day, journey.deadline)
        : journey.day;
    }
    if (this.statProgressValue) {
      this.statProgressValue.textContent = `${progress}%`;
    }
    if (this.statProgressFill) {
      this.statProgressFill.style.width = `${progress}%`;
    }

    if (isProtagonistMode && journey.protagonist) {
      // Desk roles have no crew; these cards show the protagonist's own
      // energy and stress, so label them that way.
      if (this.statCrewLabel) this.statCrewLabel.textContent = 'ENERGY';
      if (this.statCrewValue) this.statCrewValue.textContent = `${journey.protagonist.energy ?? 100}%`;
      if (this.statMoraleLabel) this.statMoraleLabel.textContent = 'STRESS';
      if (this.statMoraleValue) this.statMoraleValue.textContent = `${journey.protagonist.stress || 0}%`;
    } else if (journey.crew) {
      const active = getActiveCrewCount(journey.crew);
      const total = journey.crew.length;
      const morale = Math.round(getAverageMorale(journey.crew));
      if (this.statCrewLabel) this.statCrewLabel.textContent = 'CREW';
      if (this.statCrewValue) this.statCrewValue.textContent = `${active}/${total}`;
      if (this.statMoraleLabel) this.statMoraleLabel.textContent = 'MORALE';
      if (this.statMoraleValue) this.statMoraleValue.textContent = `${morale}%`;
    }
  },

  /**
   * Calculate progress based on journey type
   * @param {Object} journey - Journey state
   * @returns {number} Progress percentage
   */
  _calculateProgress(journey) {
    return getOperationalProgress(journey);
  },

  /**
   * Handle display mode changes
   * @param {string} mode - 'classic' or 'modern'
   */
  _onDisplayModeChange(mode) {
    // The grid renderer projects the DOM, so it toggles on top of classic
    if (mode === 'grid') this.gridView?.enable();
    else this.gridView?.disable();

    // The status pass skips the modern chrome while it is hidden, so fill it
    // in on the way back rather than showing last-mode numbers until the
    // next turn.
    if (mode === 'modern' && this._currentJourney) {
      const journey = this._currentJourney;
      this._updateModernUI(journey, Boolean(journey.protagonist) && !journey.crew?.length);
    }

    // Re-render current choices if any are displayed
    if (this._currentOptions && this._choiceHandler) {
      this._showChoices(this._currentOptions);
    }
  },

  /**
   * Set layout class based on journey type (for modern mode)
   * @param {string} journeyType - Journey type
   */
  setJourneyLayout(journeyType) {
    if (!displayMode.isModern()) return;

    const wrapper = document.querySelector('.game-wrapper');
    if (!wrapper) return;

    // Remove existing layout classes
    wrapper.classList.remove('layout--field', 'layout--desk');

    // Apply appropriate layout based on journey type
    const isFieldType = ['recon', 'silviculture', 'field'].includes(journeyType);
    wrapper.classList.add(isFieldType ? 'layout--field' : 'layout--desk');
  }
};
