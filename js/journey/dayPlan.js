/**
 * One action a day.
 *
 * Deployments used to run an hour budget: a shift opened with 8-10 hours and
 * the player spent it two and three hours at a time, three or four actions
 * deep, before the calendar rolled over. Against a season that reads wrong.
 * A season is not a stack of micromanaged shifts — it is a run of days where
 * you get one good swing at the work and then live with the weather, the
 * radio call, and whatever the day brings.
 *
 * So a day is one substantive action plus whatever finds you. Reference
 * lookups — the area map, the briefing, the file you already wrote — stay
 * free, because reading your own notes is not how a day gets spent.
 *
 * Modes drive this through three calls: `startDay` when the day opens,
 * `spendDay` when a substantive action resolves, and `dayIsSpent` to close
 * the loop. Free lookups simply never call `spendDay`.
 */

/** Substantive actions available per day. */
export const ACTIONS_PER_DAY = 1;

// Ask before ending an idle shift. Noninteractive simulations still need a finite loop.
export const FREE_LOOKUPS_PER_DAY = 12;

/**
 * Open a fresh day's action budget. Idempotent for a day already in progress
 * so a restored checkpoint does not hand back an action the player has spent.
 * @param {Object} journey
 * @param {Object} [options]
 * @param {boolean} [options.resuming] - restoring a checkpoint mid-day
 */
export function startDay(journey, { resuming = false } = {}) {
  if (!journey) return;
  if (resuming && Number.isFinite(journey.actionsRemaining)) return;
  journey.actionsRemaining = ACTIONS_PER_DAY;
}

/**
 * Spend the day on the action just taken.
 * @param {Object} journey
 */
export function spendDay(journey) {
  if (!journey) return;
  const remaining = Number.isFinite(journey.actionsRemaining)
    ? journey.actionsRemaining
    : ACTIONS_PER_DAY;
  journey.actionsRemaining = Math.max(0, remaining - 1);
}

/**
 * Whether the day's action has been used. Days that a forced beat consumed
 * (a storm, a crisis, an exhaustion day) call `spendDay` too, so this is the
 * single question every mode's day loop asks.
 * @param {Object} journey
 * @returns {boolean}
 */
export function dayIsSpent(journey) {
  if (!journey) return true;
  const remaining = Number.isFinite(journey.actionsRemaining)
    ? journey.actionsRemaining
    : ACTIONS_PER_DAY;
  return remaining <= 0;
}

/** Return true when work or an explicit decision has closed the day. */
export async function settleDayPass(journey, tally, ui = null) {
  if (dayIsSpent(journey)) return true;
  tally.count = (tally.count || 0) + 1;
  if (tally.count < FREE_LOOKUPS_PER_DAY) return false;
  if (ui?.confirmEndDay && !await ui.confirmEndDay()) {
    tally.count = 0;
    return false;
  }
  spendDay(journey);
  ui?.write?.('The light goes before the work does. Whatever was left is tomorrow\'s.', 'term-dim');
  return true;
}

/**
 * The prompt above a day's menu. Every mode asks the same question now, so
 * they ask it in the same words. The day and the deadline are already on the
 * mode's own header and in the status strip, so the prompt does not repeat
 * them — it just names the decision.
 * @returns {string}
 */
export function dayPrompt() {
  return 'What gets the day?';
}
