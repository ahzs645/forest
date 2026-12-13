import { FORESTER_ROLES, OPERATING_AREAS, getRoleAreaBriefing } from "../js/data/index.js";
import {
  adaptIllegalActTemptation,
  buildSeasonContext,
  createInitialState,
  applyOptionOutcome,
  applyRoundConsequences,
  drawSeasonalAssignment,
  drawSeasonalEvent,
  drawSeasonalTemptation,
  drawIssue,
  buildSummary,
  formatMetricDelta,
  recordAssignmentSelection,
  buildSeasonHeadline,
  buildObjectiveStrip,
  computeManagementStyle,
  describeConsequences,
  describeCardCause,
  ensureProfessionalComplianceState,
  getRoleObjective,
  makeRng,
  isForkableRng,
  SEASONS,
} from "../js/engine.js";
import { formatMetricName } from "../js/engine/shared.js";
import { applyEffects } from "../js/engine/effects.js";
import { describeSeasonalShortcutWatch, drawCalendarReminder } from "../js/engine/content.js";
import { riskBandOdds, riskBandPercents } from "../js/risk.js";
import { ILLEGAL_ACTS } from "../js/data/illegalActs.js";
import { SEASONAL_SAVE_KEY, validateSeasonalSave, writeCheckpoint } from "../js/game/saveLoad.js";
import { detectArt } from "./art.js";
import {
  getRoleDisplayName,
  getSeasonalPlayableRoles,
} from "../js/engine/seasonalContract.js";
import {
  CRISIS_COMMAND_LABEL,
  applyCrisisOption,
  buildCrisisCard,
  buildCrisisOutcomeNotice,
  buildCrisisSummary,
  createCrisisCommandState,
  getNextCrisisScenario,
} from "./crisisMode.js";

const INITIAL_CONTENT = {
  type: "setup",
  heading: "Welcome to BC Forestry Trail",
};

// Autosave: a seasonal run is short, but it can still be interrupted (a closed
// tab, a phone call mid-commute). We snapshot at every season boundary so the
// player can pick the year back up from the start of the current season.
const SAVE_VERSION = 1;
const DEFAULT_SAVE_KEY = SEASONAL_SAVE_KEY;

// Resolve a Web Storage target without assuming the browser exists (sims and
// node tests run with no localStorage), mirroring the existing js/game pattern.
function resolveStorage(storage) {
  if (storage === null) return null;
  if (storage) return storage;
  try {
    return typeof globalThis !== "undefined" && globalThis.localStorage ? globalThis.localStorage : null;
  } catch {
    // Some embeddings throw on localStorage access (privacy mode, sandboxed
    // iframes); treat that as "no persistence" rather than crashing the game.
    return null;
  }
}

// Short "what am I signing up for" lines shown under each setup choice so the
// role and area pick feels strategic instead of cosmetic.
const ROLE_PREVIEWS = {
  planner: "Landscape trade-offs & long-range plans · watch public review and hydrology.",
  permitter: "Permit pipeline: draft → referral → approval · watch deficiencies and referrals.",
  recce: "Field access, layout, and crew calls · watch terrain, water, and morale.",
  silviculture: "Planting, brushing, and free-growing · watch stock quality and survival.",
};

function buildRolePreview(role) {
  const base = ROLE_PREVIEWS[role?.id] || role?.description || "";
  // Surface the role's win condition at setup so the first pick is about a
  // mandate, not just flavor.
  const objective = getRoleObjective(role?.id);
  return objective?.signatureWin ? `${base}\nWin: ${objective.signatureWin}.` : base;
}

function buildAreaPreview(area) {
  const topics = Array.isArray(area?.focusTopics) ? area.focusTopics.slice(0, 3) : [];
  if (topics.length) return topics.join(" · ");
  return area?.description || "";
}

// Normalize the controller's RNG option: pass through an existing rng function,
// seed a fresh one from a number, or fall back to live Math.random.
function createSessionRng(rngOrSeed) {
  if (typeof rngOrSeed === "function") return rngOrSeed;
  // Default: look Math.random up *per call* so test/e2e harnesses that override
  // the global still take effect (capturing the reference would freeze it).
  // NOTE: a Math.random run has no serializable rng state, so season-boundary
  // autosave is disabled — real entry points must pass a numeric seed
  // (see tui/useGameFlow.ts).
  if (rngOrSeed === undefined || rngOrSeed === null) return () => Math.random();
  return makeRng(rngOrSeed);
}

// Read the parked seasonal autosave without a controller (the landing
// screen's LOAD DATA listing). Same validation as loadSeasonalSave below.
export function peekSeasonalSave(storage, saveKey = DEFAULT_SAVE_KEY) {
  const store = resolveStorage(storage);
  if (!store) return null;
  let raw;
  try {
    raw = store.getItem(saveKey);
  } catch {
    return null;
  }
  if (!raw) return null;
  let save;
  try {
    save = JSON.parse(raw);
  } catch {
    return null;
  }
  // A partial or older save (no area, no history, a role id where the role
  // object belongs) used to reach resumeSavedRun and throw on the first card.
  // Boot names the problem and offers to discard it (findUnreadableSaves).
  if (validateSeasonalSave(save)) {
    return null;
  }
  // A finished (or over-run) save has nothing left to resume.
  const total = Number(save.state.totalRounds || SEASONS.length);
  if (Number(save.round) >= total) return null;
  return save;
}

function createViewState() {
  return {
    mode: "setup-name",
    inputText: "",
    contentData: INITIAL_CONTENT,
    options: [],
    selected: 0,
    art: null,
    animFrame: null,
    gameState: null,
  };
}

// "Decision Logged" rubber-stamped every result identically. Acknowledge in the
// register of the call that was made instead: planned work reads as the season
// taking shape, operational surprises as things handled, contested calls as
// judgment, a refused shortcut as something now on the record.
const ASSIGNMENT_ACK_BY_ROUND = {
  1: "Season plan set",
  2: "Mid-season call",
  3: "Locked in for fall",
  4: "Closed out",
};

function outcomeAcknowledgement(cardType, round) {
  if (cardType === "assignment" || cardType === "task") {
    return ASSIGNMENT_ACK_BY_ROUND[round] || "Season plan set";
  }
  if (cardType === "event") return "Handled";
  if (cardType === "issue") return "Call made";
  if (cardType === "temptation") return "On the record";
  return "Decision logged";
}

// A teaser names fallout for a later season. In the last season there is no
// later season, so a "likely fallout" guess could never land; it is only
// shown when the engine commits to the card (a teaser naming the `issueId`
// it will deliver, or carrying `lands: true`).
export function landingTeaser(teaser, gs) {
  if (!teaser?.text) return null;
  if (teaser.lands === false || teaser.willLand === false) return null;
  const finalSeason = gs && Number(gs.round || 0) >= Number(gs.totalRounds || SEASONS.length);
  const committed = teaser.lands === true || teaser.willLand === true || Boolean(teaser.issueId);
  if (finalSeason && !committed) return null;
  // "…Ministry Data Audit. schedule strain made…": sentence-case the joins.
  return { ...teaser, text: teaser.text.replace(/([.!?]\s+)([a-z])/g, (_, stop, letter) => stop + letter.toUpperCase()) };
}

function buildOutcomeNotice(option, outcomeResult, cardType = null, round = null, gs = null) {
  const riskResult = outcomeResult?.riskResult ?? null;
  const outcomeText = outcomeResult?.outcome ?? option?.outcome ?? "";
  const deltaText = formatMetricDelta(outcomeResult?.effects || {});
  const scheduledIssuePreview = landingTeaser(outcomeResult?.scheduledIssueTeaser, gs);
  const scheduledIssueText = scheduledIssuePreview?.text ?? "";
  const body = [outcomeText, deltaText ? `Effects: ${deltaText}` : "", scheduledIssueText]
    .filter(Boolean)
    .join("\n\n");

  if (riskResult) {
    // Three bands: clean lands, noticed lands with somebody watching, caught.
    const band = riskResult.band || (riskResult.success ? "clean" : "caught");
    const tone = band === "clean" ? "positive" : band === "noticed" ? "warning" : scheduledIssuePreview?.severity || "danger";
    const word = band === "clean" ? "Success" : band === "noticed" ? "Noticed" : "Caught";
    return {
      heading: `${word}: ${option.label}`,
      body,
      tone,
    };
  }

  return {
    heading: `${outcomeAcknowledgement(cardType, round)}: ${option.label}`,
    body,
    tone: "info",
  };
}

// Structured record of the player's most recent choice, surfaced as a persistent
// "Last Decision" panel so the result of a call stays visible into the next card
// instead of scrolling away with the transient outcome notice.
function buildLastDecision(option, outcomeResult) {
  if (!option) return null;
  const riskResult = outcomeResult?.riskResult ?? null;
  const effects = outcomeResult?.effects || {};
  return {
    label: option.label,
    outcome: outcomeResult?.outcome ?? option.outcome ?? "",
    effects: { ...effects },
    effectText: formatMetricDelta(effects),
    // null for a plain decision; true/false for a gamble that resolved.
    success: riskResult ? Boolean(riskResult.success) : null,
    // clean | noticed | caught for a gamble; null otherwise.
    band: riskResult ? riskResult.band || (riskResult.success ? "clean" : "caught") : null,
  };
}

// One-screen onboarding shown the very first time the player opens a season, so
// they know what they're steering before the first decision lands. Pulled from
// the role objective system so the "win" line matches the dashboard mandate.
function buildMissionBriefing(gs) {
  const objective = gs?.role?.id ? getRoleObjective(gs.role.id) : null;
  return {
    goal: "Finish the year with strong Progress, Forest Health, Relationships, Compliance, and Budget.",
    steps: [
      "Each card, pick one response. Some calls help now but cost you later.",
      "Read the five meters and the SAFE / TRADEOFF / RISKY tag on every option.",
      "Choices echo: delayed fallout returns later under “Why This Happened.”",
    ],
    mandate: objective?.mandate || null,
    win: objective?.signatureWin || null,
  };
}

// Banners that name a kind of card rather than a subject. A season may carry
// several of these; a specific banner ("Compliance flag") twice reads as the
// game repeating itself, and the type shuffle below cannot fix three of them.
const GENERIC_CARD_LABELS = new Set([
  "Operational update",
  "Operational issue",
  "Operational constraint",
  "Seasonal task",
  "Shortcut offer",
]);

/** Ids of the cards of one type (issue, event) already answered this year. */
export function collectDealtIds(gs, type) {
  const ids = new Set();
  for (const entry of gs?.history || []) {
    if (entry?.type === type && entry.id) ids.add(entry.id);
  }
  return [...ids];
}

/**
 * Draw a card whose specific banner is not already on this season's queue.
 * Re-draws (without ticking the pending-event clocks again) a few times, and
 * settles for the last draw when nothing distinct is left in the pool. Cards
 * scheduled by an earlier choice (`scheduled`) are always kept.
 */
export function drawDistinctLabel(draw, queue, start, excludeIds = []) {
  const taken = new Set(
    queue.slice(start)
      .map((entry) => entry?.data?.cardLabel)
      .filter((label) => label && !GENERIC_CARD_LABELS.has(label)),
  );
  let card = draw(excludeIds, true);
  const skipped = [...excludeIds];
  // A scheduled follow-up (a caught shortcut's fallout, a chain payoff) has
  // already left the pending list once drawn: it is never redrawn away.
  for (let attempt = 0; attempt < 4 && card && !card.scheduled && !card.causedBy && taken.has(card.cardLabel); attempt += 1) {
    skipped.push(card.id);
    const next = draw(skipped, false);
    if (!next) break;
    card = next;
  }
  return card;
}

/**
 * Keep two cards of the same kind from landing back to back.
 *
 * A season draws a second event or a second contested call, and when the
 * shortcut offer that would have sat between them does not draw, the pair ends
 * up adjacent — two cards under the same "OPERATIONAL ISSUE" label in a row,
 * which reads as the game repeating itself rather than the season developing.
 * Walks the season's slice of the queue and swaps a duplicate forward to the
 * next card of a different kind; leaves the order alone when no swap helps
 * (a season of nothing but issues has no better arrangement).
 *
 * @param {Array} queue - the controller queue
 * @param {number} start - index where this season's cards begin
 */
function separateAdjacentCardTypes(queue, start, previousType = null) {
  const cards = queue.slice(start);
  if (!cards.length) return previousType;
  if (cards.length < 2) return cards[cards.length - 1].type;

  // Greedy interleave: always emit the earliest remaining card whose kind
  // differs from the one just emitted, falling back to the earliest remaining
  // card when every candidate matches. Reordering rather than swapping matters
  // because the duplicate is usually last in the season, with nothing after it
  // to trade places with.
  const remaining = cards.slice();
  const ordered = [];

  // The season's planned work opens it — that is the arc, not an accident of
  // ordering — so the assignment stays pinned in front.
  if (remaining[0]?.type === "assignment" || remaining[0]?.type === "task") {
    ordered.push(remaining.shift());
  }

  while (remaining.length) {
    // Seeded with the previous season's closing card, so the guard holds
    // across the season boundary too — a fall that ends on a contested call
    // and a winter that opens on one still read as two of the same thing.
    const priorCard = ordered.length ? ordered[ordered.length - 1] : null;
    const priorType = priorCard ? priorCard.type : previousType;
    // Two different cards under the same banner ("Compliance flag") back to
    // back read as a repeat, so the same label counts as a match too.
    const priorLabel = priorCard?.data?.cardLabel || null;

    // Spend the most-repeated kind first. Taking merely the earliest
    // non-matching card is short-sighted: with one event and two contested
    // calls it emits event, call, call and strands the duplicate at the end,
    // where there is nothing left to separate it from.
    const counts = new Map();
    for (const entry of remaining) counts.set(entry.type, (counts.get(entry.type) || 0) + 1);

    let index = -1;
    let bestCount = -1;
    for (let i = 0; i < remaining.length; i += 1) {
      if (remaining[i].type === priorType) continue;
      if (priorLabel && remaining[i].data?.cardLabel === priorLabel) continue;
      const count = counts.get(remaining[i].type);
      if (count > bestCount) {
        bestCount = count;
        index = i;
      }
    }
    if (index === -1) index = 0;
    ordered.push(remaining.splice(index, 1)[0]);
  }

  for (let i = 0; i < ordered.length; i += 1) {
    queue[start + i] = ordered[i];
  }

  return ordered[ordered.length - 1].type;
}

// Clip overlong copy at a word boundary — a mid-word cut ("budget flexibility,
// an…") reads as a rendering bug, not a summary.
function clipAtWordBoundary(text, limit) {
  if (text.length <= limit) return text;
  const cut = text.slice(0, limit - 1);
  const lastSpace = cut.lastIndexOf(" ");
  // Only backtrack when a space is reasonably close; a single unbroken token
  // (a URL, say) still gets a hard cut rather than an empty headline.
  const clipped = lastSpace > limit * 0.6 ? cut.slice(0, lastSpace) : cut;
  return `${clipped.replace(/[\s,;:—-]+$/, "")}…`;
}

// One scannable line the player reads before the four-question body: the season
// plus what's actually at stake right now. Keeps the first read fast even when
// the card's full context runs long.
function buildCardHeadline(gs, item) {
  const season = SEASONS[(gs?.round || 1) - 1] || "";
  const seasonShort = season ? String(season).split(" ")[0] : "";
  const why = item?.context?.stakes || item?.whyNow || item?.surfaceReason || "";
  const trimmed = why ? String(why).replace(/\s+/g, " ").trim() : "";
  const tail = trimmed
    ? clipAtWordBoundary(trimmed, 120)
    : (item?.title || "A call needs making");
  return seasonShort ? `${seasonShort}: ${tail}` : tail;
}

// The generic headline reads the card's metric swing across all three
// options, so on an offer it called the report option's compliance gain "the
// upside". An offer is framed by what it is and who checks.
function buildShortcutFraming(gs, item, shortcut) {
  const season = SEASONS[(gs?.round || 1) - 1] || "";
  const seasonShort = season ? `${String(season).split(" ")[0]}: ` : "";
  const stakes = `This breaks the rules, and ${shortcut.catcher || "somebody"} is who checks.`;
  const decisionPrompt = "Turn it down, take it, or put it on the record?";
  return {
    headline: `${seasonShort}${stakes}`,
    decisionPrompt,
    context: {
      ...(item?.context || {}),
      stakes,
      objective: decisionPrompt,
    },
  };
}

// Running cause/effect feed for the dashboard: the last few choices *and* the
// fallout they triggered, newest first, so the world visibly responds to the
// player instead of feeling random. Built from the engine's decision history,
// which already stamps each entry with its applied metric effects.
function buildDecisionTrail(gs, limit = 5) {
  const history = Array.isArray(gs?.history) ? gs.history : [];
  const entries = history
    .filter((entry) => entry && (entry.option || entry.title))
    .map((entry) => ({
      round: typeof entry.round === "number" ? entry.round : null,
      kind: entry.type === "consequence" ? "fallout" : "choice",
      title: entry.title || "",
      option: entry.option || "",
      effectText: formatMetricDelta(entry.effects || {}),
    }));
  return entries.slice(-limit).reverse();
}

// Turn a raw effects delta into a concrete tradeoff hint shown *before* the
// player commits. Exact magnitudes and time costs keep two "safe" options from
// looking accidentally dominated when their real strengths differ.
export function summarizeEffects(effects, option = null, tapers = null) {
  if (!effects || typeof effects !== "object") return null;

  const changes = [];
  for (const [key, value] of Object.entries(effects)) {
    const numeric = Number(value);
    if (!Number.isFinite(numeric) || numeric === 0 || key === "timeUsed") continue;
    const taper = tapers?.[key] ? ` (tapered: ${tapers[key]})` : "";
    changes.push(`${formatMetricName(key)} ${numeric > 0 ? "+" : ""}${numeric}${taper}`);
  }

  const timeUsed = Number.isFinite(Number(option?.timeUsed))
    ? Number(option.timeUsed)
    : Number(effects.timeUsed);
  if (Number.isFinite(timeUsed) && timeUsed > 0) {
    changes.push(`Time ${timeUsed}h`);
  }

  return changes.length ? changes.join(" · ") : null;
}

/**
 * What an effects delta will actually move on the meters as they stand.
 * applyEffects tapers gains on a meter at 75+ (and trims relationship gains
 * under a trust deficit, budget gains under a loan), so previewing the
 * authored number promised "+4" and delivered "+2". Runs applyEffects itself
 * against a scratch copy, so the preview cannot drift from the engine.
 * @returns {{ effects: Object, tapers: Object }} applied deltas in authored
 *   order (timeUsed kept), and a reason per metric whose gain was cut
 */
export function projectAppliedEffects(gs, effects) {
  if (!effects || typeof effects !== "object") return { effects: {}, tapers: {} };
  if (!gs?.metrics) return { effects: { ...effects }, tapers: {} };
  const scratch = { metrics: { ...gs.metrics }, flags: { ...(gs.flags || {}) }, history: [] };
  const applied = applyEffects(scratch, effects);
  const projected = {};
  const tapers = {};
  for (const [key, value] of Object.entries(effects)) {
    if (!(key in applied)) {
      projected[key] = value;
      continue;
    }
    projected[key] = applied[key];
    if (Number(value) > applied[key]) {
      tapers[key] = Number(gs.metrics[key]) >= 75
        ? "meter high"
        : key === "relationships" && gs.flags?.trustDeficitActive
          ? "trust deficit"
          : key === "budget" && gs.flags?.budgetLoanActive ? "loan repayments" : "reduced";
    }
  }
  return { effects: projected, tapers };
}

function summarizeProjectedEffects(gs, effects, option = null) {
  const { effects: projected, tapers } = projectAppliedEffects(gs, effects);
  return summarizeEffects(projected, option, tapers);
}

// ── Shortcut offers ─────────────────────────────────────────────────────────
// A shortcut is a legal and ethical call, not another operational card, so it
// is presented on its own terms: who checks, the odds it holds this season,
// what it pays, what a catch costs, and that saying no is free. The engine
// carries the odds, payoff, catcher and band effects on the card
// (js/engine/content.js adaptIllegalActTemptation); a card without them is
// priced from js/risk.js and the act itself.

const SHORTCUT_CATCHERS = {
  "C&E": "Compliance and Enforcement (C&E)",
  FPB: "the Forest Practices Board",
  FPBC: "Forest Professionals BC",
  WorkSafeBC: "WorkSafeBC",
  BCWS: "BC Wildfire Service",
  COS: "the Conservation Officer Service",
  ENV: "the Ministry of Environment",
  DFO: "Fisheries and Oceans Canada",
  "Archaeology Branch": "the Archaeology Branch",
  "Timber Pricing": "Timber Pricing Branch",
  "Revenue Branch": "the Revenue Branch",
  "the Nation": "the Nation",
  RCMP: "the RCMP",
  CVSE: "Commercial Vehicle Safety and Enforcement",
  "Transport Canada": "Transport Canada",
  "internal audit": "your company's internal audit",
  "the contractor": "the contractor",
};

const ILLEGAL_ACTS_BY_ID = new Map(ILLEGAL_ACTS.map((act) => [act.id, act]));

function findShortcutAct(item) {
  const id = item?.shortcut?.actId || item?.actId || String(item?.id || "").replace(/^temptation:/, "");
  return ILLEGAL_ACTS_BY_ID.get(id) || null;
}

// The offer is drawn when the season opens, but the season's earlier cards
// move the meters its odds, catch cost and fallout are read from. Rebuilt from
// the act on the file as it stands, what the card prints is what the roll
// applies.
function repriceShortcutOffer(gs, item, queue = []) {
  const act = item?.shortcut ? findShortcutAct(item) : null;
  return act ? adaptIllegalActTemptation(act, gs, { avoidIssueIds: queuedIssueIds(queue) }) : item;
}

/** Ids of the ordinary issue cards still waiting in this season's queue. */
function queuedIssueIds(queue) {
  return (queue || [])
    .filter((entry) => entry?.type === "issue" && entry.data?.id && !entry.data.causedBy && !entry.data.scheduled)
    .map((entry) => entry.data.id);
}

/**
 * A caught shortcut promises its determination for next season. When the
 * same card is already queued later in this season as an ordinary issue, it
 * was dealt twice: now, unlinked, and again next season as the fallout. The
 * unlinked copy gives way to a fresh card, so the determination is dealt
 * once, with its "Because you took" line.
 * @param {Array} queue - the controller queue (the season's remaining cards)
 * @param {Object} gs
 * @param {Function} redraw - (excludeIds) => a replacement issue or null
 */
export function dropQueuedFalloutDuplicates(queue, gs, redraw) {
  const promised = new Set((Array.isArray(gs?.pendingIssues) ? gs.pendingIssues : [])
    .filter((pending) => pending?.causedBy?.kind === "shortcut" && pending.id)
    .map((pending) => pending.id));
  if (!promised.size) return 0;
  let dropped = 0;
  for (let index = 0; index < queue.length; index += 1) {
    const entry = queue[index];
    if (entry?.type !== "issue" || entry.data?.causedBy || entry.data?.scheduled || !promised.has(entry.data?.id)) continue;
    const exclude = [...collectDealtIds(gs, "issue"), ...promised, ...queuedIssueIds(queue)];
    const replacement = redraw(exclude);
    if (replacement) queue[index] = { ...entry, data: replacement };
    else queue.splice(index--, 1);
    dropped += 1;
  }
  return dropped;
}

// The bands as whole percentages. The engine puts the odds it will roll on
// the offer (fractions, from js/risk.js riskBandOdds); a card without them is
// priced by that same function, never by a local restatement of the modifiers.
// `noticed` is 0 on a two-band roll.
function readShortcutOdds(gs, item, option) {
  const carried = option?.odds || item?.odds;
  if (carried && Number.isFinite(Number(carried.clean))) return riskBandPercents(carried);
  if (!option?.risk || !Number.isFinite(Number(option.risk.baseSuccess)) || !gs?.metrics) return null;
  return riskBandPercents(riskBandOdds(gs, option.risk));
}

export function formatShortcutOdds(odds) {
  if (!odds) return "";
  return odds.noticed
    ? `clean ${odds.clean}% · noticed ${odds.noticed}% · caught ${odds.caught}%`
    : `holds ${odds.clean}% · caught ${odds.caught}%`;
}

function isFreeRefusal(option) {
  if (!option || option.risk) return false;
  return !Object.entries(option.effects || {})
    .some(([key, value]) => key !== "timeUsed" && Number(value) !== 0);
}

/**
 * Everything the offer card shows beyond its title and pitch. Null when the
 * card carries no shortcut roll (nothing to price).
 */
export function buildShortcutBrief(gs, item) {
  const options = Array.isArray(item?.options) ? item.options : [];
  const takeIndex = options.findIndex((option) => option?.risk);
  if (takeIndex < 0) return null;
  const take = options[takeIndex];
  const act = findShortcutAct(item);
  const odds = readShortcutOdds(gs, item, take);
  const catcherKey = take.institution || take.risk?.institution || item?.institution || act?.catch?.by || null;
  const catcher = catcherKey ? SHORTCUT_CATCHERS[catcherKey] || catcherKey : null;
  const payoffLine = take.payoffLine || take.payoff?.line || item?.payoffLine || act?.payoff?.line || "";
  // The chip states the payoff as it will land: a gain on a meter already at
  // 75+ tapers, so "Progress +7" can arrive as +4.
  const payoffEffects = take.payoffEffects || item?.payoffEffects;
  const payoffChip = (payoffEffects && summarizeProjectedEffects(gs, payoffEffects))
    || take.payoffChip || item?.payoffChip || "";
  const finalSeason = Number(gs?.round || 0) >= Number(gs?.totalRounds || SEASONS.length);
  // Fallout scheduled in the last season has no season left to land in,
  // unless the engine promises where it lands (next year's file).
  const promised = take.bands?.caught?.fallout || item?.promisedFallout;
  const followUp = !take.risk?.failScheduleIssues
    ? ""
    : !finalSeason ? "follow-up review" : promised ? "follow-up on next year's file" : "";
  // Each band's effects: the engine's own band map when the card has one,
  // else the risk's branches.
  const bandEffects = (band, fallback) => take.bands?.[band]?.effects || fallback || {};
  const describe = (effects) => summarizeProjectedEffects(gs, effects) || "no meter change";
  const cleanText = describe(bandEffects("clean", take.risk?.successEffects));
  const caughtText = [summarizeProjectedEffects(gs, bandEffects("caught", take.risk?.failEffects)), followUp]
    .filter(Boolean).join(" · ") || "no meter change";
  const bands = [];
  if (odds?.noticed) {
    bands.push({ tone: "positive", text: `Clean ${odds.clean}%: ${cleanText}` });
    bands.push({ tone: "warning", text: `Noticed ${odds.noticed}%: ${describe(bandEffects("noticed", take.risk?.partialEffects || take.risk?.successEffects))}` });
    bands.push({ tone: "danger", text: `Caught ${odds.caught}%: ${caughtText}` });
  } else if (odds) {
    bands.push({ tone: "positive", text: `Holds ${odds.clean}%: ${cleanText}` });
    bands.push({ tone: "danger", text: `Caught ${odds.caught}%: ${caughtText}` });
  } else {
    bands.push({ tone: "positive", text: `If it holds: ${cleanText}` });
    bands.push({ tone: "danger", text: `If caught: ${caughtText}` });
  }
  const declineIndex = options.findIndex((option, index) => index !== takeIndex && /^(decline|say no)\b/i.test(option?.label || ""));
  // The reason ends its own sentence; the views close the line (and add
  // "Saying no costs nothing."), which printed "strong.. Saying no".
  const oddsReason = String(take.oddsReason || item?.oddsReason || "").replace(/\.\s*$/, "");
  const oddsLine = odds ? `Odds this season: ${formatShortcutOdds(odds)}` : "";

  return {
    takeIndex,
    banner: "Shortcut offer · off the books",
    odds,
    // Why the odds moved from the tier's usual line (js/engine/content.js
    // describeIllegalActOddsShifts), so a 32% clean never goes unexplained.
    oddsText: oddsLine && oddsReason ? `${oddsLine} — ${oddsReason}` : oddsLine,
    // The same, in two parts, for a view that sets the reason on its own
    // line (the classic card, where a wrapped reason pushed the odds out of
    // the panel at 1280x720).
    oddsLine,
    oddsReason: odds ? oddsReason : "",
    catcher,
    catcherText: catcher ? `Who checks: ${catcher}` : "",
    payoffLine,
    payoffChip,
    // "On offer: $8,000 out of the planters' cheques (Budget +6)".
    offerText: payoffLine
      ? `On offer: ${payoffLine}${payoffChip ? ` (${payoffChip})` : ""}`
      : payoffChip ? `On offer: ${payoffChip}` : "",
    declineText: declineIndex >= 0 && isFreeRefusal(options[declineIndex]) ? "Saying no costs nothing." : "",
    bands,
    preview: bands.map((band) => band.text).join(" | "),
  };
}

// The act description ends with a "Pressure points:" line built from the
// act's raw tags (other roles' ids, "Illegal", "Fsp"), which read as framing
// the card does not mean. The brief's odds, catcher and offer lines replace it.
function stripShortcutTagLine(description) {
  return String(description || "")
    .split(/\n{2,}/)
    .filter((paragraph) => !/^Pressure points:/i.test(paragraph.trim()))
    .join("\n\n");
}

// "Adapted desk event • Weather" is an internal provenance tag, not copy.
function playerFacingFlavor(flavor) {
  return /^Adapted\b/i.test(String(flavor || "").trim()) ? "" : flavor;
}

// Classify an option's downside into one readable risk band — SAFE / TRADEOFF /
// RISKY — so the player can size up a choice before committing. We grade on the
// *shape* of the downside (how deep the worst hit is, whether compliance takes a
// dive, whether the option is an explicit gamble), never on the magnitude of the
// upside, so the tag hints at exposure without spoiling the outcome.
const RISK_LEVELS = ["low", "medium", "high"];

function hasDeferredFallout(option) {
  if (!option || typeof option !== "object") return false;
  if (option.scheduleIssues || option.scheduleEvents || option.schedulesEvent) return true;
  if (option.setFlags && Object.keys(option.setFlags).length) return true;
  return false;
}

export function deriveRiskLevel(option, { danger = false } = {}) {
  // An explicit gamble (success/failure roll) or a danger-issue response is
  // always the high band — its downside is by definition uncertain or severe.
  if (option?.risk || danger) return "high";

  // An authored band wins: the writer knows "harvest the old-growth grove"
  // is not SAFE just because nothing on the card goes negative today.
  const authored = String(option?.riskLevel || "").toLowerCase();
  if (RISK_LEVELS.includes(authored)) return authored;

  // Options that plant a delayed consequence (a scheduled issue, an
  // investigation flag) carry an exposure the immediate effects don't show.
  const deferredFloor = hasDeferredFallout(option) ? "medium" : "low";

  const effects = option?.effects;
  if (!effects || typeof effects !== "object") return deferredFloor;

  const negatives = Object.entries(effects)
    .map(([key, value]) => [key, Number(value)])
    .filter(([, value]) => Number.isFinite(value) && value < 0);

  if (!negatives.length) return deferredFloor;

  const worst = Math.min(...negatives.map(([, value]) => value));
  const totalDown = negatives.reduce((sum, [, value]) => sum + value, 0);
  const complianceDrop = Number(effects.compliance) < 0 ? Number(effects.compliance) : 0;

  // A steep single hit, a compliance dive, or broad across-the-board costs read
  // as RISKY; a contained, single-meter cost reads as a TRADEOFF.
  if (worst <= -6 || complianceDrop <= -4 || totalDown <= -8) return "high";
  return "medium";
}

function presentOption(option, gs = null) {
  return {
    label: option.label,
    // Authored hint wins; otherwise derive a neutral tradeoff from the
    // effects as they will actually apply to these meters.
    preview: option.preview ?? summarizeProjectedEffects(gs, option.effects, option),
    // Kept for the post-choice result notice and danger-issue copy tests.
    outcome: option.outcome,
    // Surfaced for headless strategy policies (sims/tests). The browser UI
    // ignores these; only the preview/label are rendered.
    stance: option.stance,
    effects: option.effects,
    risk: option.risk ? true : undefined,
    // Pre-commitment risk band rendered as a SAFE/TRADEOFF/RISKY tag.
    riskLevel: deriveRiskLevel(option),
  };
}

function buildPresentedOptions(item, phaseType, gs = null, shortcut = null) {
  const options = Array.isArray(item?.options) ? item.options : [];
  if (phaseType === "issue" && item?.surfaceSeverity === "danger") {
    return options.map((option, index) => presentDangerIssueOption(item, option, index, gs));
  }
  return options.map((option, index) => {
    const presented = presentOption(option, gs);
    // The take option prices each band with the same odds the card shows.
    if (shortcut && index === shortcut.takeIndex) {
      return { ...presented, preview: shortcut.preview, bands: shortcut.bands, shortcut: true };
    }
    return presented;
  });
}

function presentDangerIssueOption(item, option, index, gs = null) {
  if (item?.id === "formal-investigation") {
    const crisisCopy = [
      {
        label: "Open the file now",
        outcome: "You hand over the record immediately and absorb the hit now to keep the case from turning into charges.",
      },
      {
        label: "Lawyer up and freeze comms",
        outcome: "Counsel slows the investigators, but the meter runs hard and the file stays fully live.",
      },
      {
        label: "Burn a subcontractor",
        outcome: "You try to redirect the blast radius, but the story frays fast and the investigation widens.",
      },
    ][index];

    if (crisisCopy) {
      return {
        ...crisisCopy,
        preview: summarizeProjectedEffects(gs, option?.effects, option),
        riskLevel: deriveRiskLevel(option, { danger: true }),
      };
    }
  }

  return {
    label: option?.label || `Option ${index + 1}`,
    preview: option?.preview ?? summarizeProjectedEffects(gs, option?.effects, option),
    outcome: option?.outcome,
    riskLevel: deriveRiskLevel(option, { danger: true }),
  };
}

function snapshotGameState(gs) {
  if (!gs) return null;

  return {
    ...gs,
    metrics: gs.metrics ? { ...gs.metrics } : gs.metrics,
    role: gs.role ? { ...gs.role } : gs.role,
    area: gs.area ? { ...gs.area } : gs.area,
    flags: gs.flags ? { ...gs.flags } : gs.flags,
    history: Array.isArray(gs.history) ? [...gs.history] : gs.history,
    pendingIssues: Array.isArray(gs.pendingIssues) ? [...gs.pendingIssues] : gs.pendingIssues,
    pendingEvents: Array.isArray(gs.pendingEvents) ? [...gs.pendingEvents] : gs.pendingEvents,
    issueHistory: Array.isArray(gs.issueHistory) ? [...gs.issueHistory] : gs.issueHistory,
    assignmentHistory: Array.isArray(gs.assignmentHistory) ? [...gs.assignmentHistory] : gs.assignmentHistory,
    assignmentSourceUsage: gs.assignmentSourceUsage ? { ...gs.assignmentSourceUsage } : gs.assignmentSourceUsage,
    currentSeasonContext: gs.currentSeasonContext ? { ...gs.currentSeasonContext } : gs.currentSeasonContext,
    seasonContexts: Array.isArray(gs.seasonContexts) ? [...gs.seasonContexts] : gs.seasonContexts,
    discoveryTags: Array.isArray(gs.discoveryTags) ? [...gs.discoveryTags] : gs.discoveryTags,
    timeline: Array.isArray(gs.timeline) ? [...gs.timeline] : gs.timeline,
    gameMode: gs.gameMode,
    modeLabel: gs.modeLabel,
    crisis: gs.crisis
      ? {
          ...gs.crisis,
          commandLog: Array.isArray(gs.crisis.commandLog) ? [...gs.crisis.commandLog] : gs.crisis.commandLog,
        }
      : null,
    roleDisplayName: gs.roleDisplayName || getRoleDisplayName(gs.role),
    // Metric swing from the most recent logged decision/consequence, so the
    // dashboard can show "↓ -4 last choice" arrows next to each meter.
    lastChoiceEffects: Array.isArray(gs.history) && gs.history.length
      ? { ...(gs.history[gs.history.length - 1].effects || {}) }
      : {},
    // Emerging strategy identity, read from the stances the player has chosen.
    managementStyle: computeManagementStyle(gs),
    // Completed-season strip: baseline entry is dropped, headline pulled from
    // that season's most impactful decision.
    seasonTimeline: Array.isArray(gs.timeline)
      ? gs.timeline
          .filter((entry) => entry && entry.round > 0)
          .map((entry) => ({ ...entry, metrics: { ...(entry.metrics || {}) } }))
      : [],
    // Standing role-area context for the Dashboard "Area" tab. It's a pure
    // function of role + area, so recompute it from the snapshot rather than
    // threading it through every season's state.
    areaBriefing: gs.role?.id && gs.area
      ? getRoleAreaBriefing(gs.role.id, gs.area, { maxFinds: 6 })
      : null,
    // Standing role mandate + signature win, shown on the dashboard so the
    // player always knows what they're judged on.
    roleObjective: gs.role?.id ? getRoleObjective(gs.role.id) : null,
    // Override mandate/win for crisis command so the dashboard matches the
    // incident-command scenario instead of the underlying planner role.
    crisisObjective:
      gs.gameMode === "crisis-command"
        ? {
            mandate: "Coordinate containment, access, permits, and relationships without sacrificing legal or habitat outcomes.",
            signatureWin: "Containment holds and the response stays defensible",
          }
        : null,
    // Live "what am I trying to do right now" strip: mandate + at-risk meters +
    // the single most pressing pressure, recomputed from current metrics.
    objectiveStrip: gs.role?.id ? withShortcutWatch(buildObjectiveStrip(gs), gs) : null,
    // The player's most recent choice + its effects, for the Last Decision panel.
    lastDecision: gs.lastDecision ?? null,
    // Persistent choice → fallout feed for the dashboard, so consequences stay
    // visible across cards instead of scrolling away with the outcome notice.
    decisionTrail: buildDecisionTrail(gs),
  };
}

// A noticed take leaves the institution watching the file for the rest of
// the year; the strip says so on every card, as the Expedition panel does.
function withShortcutWatch(strip, gs) {
  const watch = describeSeasonalShortcutWatch(gs);
  return strip && watch ? { ...strip, watch } : strip;
}

function cloneStateForPreview(gs) {
  if (typeof globalThis.structuredClone === "function") {
    return globalThis.structuredClone(gs);
  }
  return JSON.parse(JSON.stringify(gs));
}

export class TuiGameController {
  constructor(options = {}) {
    this.listeners = new Set();
    this.state = createViewState();
    this.gs = null;
    this.queue = [];
    this.selectCb = null;
    this.onExit = options.onExit ?? (() => {});
    this.ambientArt = Boolean(options.ambientArt);
    // Optional seeded RNG. When omitted we keep the browser's live-random
    // behavior; when provided (sims, deterministic tests) the whole seasonal
    // year becomes reproducible. createSessionRng accepts an rng, a numeric
    // seed, or nothing.
    this.rng = createSessionRng(options.rng ?? options.seed);
    this.onSave = options.onSave;
    this.storage = resolveStorage(options.storage);
    this.saveKey = options.saveKey ?? DEFAULT_SAVE_KEY;
    // If a previous seasonal run is parked in storage, open on a resume prompt
    // instead of the welcome screen.
    this.maybeOfferResume();
  }

  getState() {
    return this.state;
  }

  subscribe(listener) {
    this.listeners.add(listener);
    listener(this.state);
    return () => this.listeners.delete(listener);
  }

  setOnExit(onExit) {
    this.onExit = onExit ?? (() => {});
  }

  exitGame() {
    this.requestExit();
  }

  // Quitting mid-run is one keystroke away in a keyboard-driven UI, so guard it
  // with a confirm overlay. Setup screens and the finished-year summary have
  // nothing live to lose, so they exit immediately.
  requestExit() {
    if (this.state.mode === "confirm-exit") return;
    const hasLiveRun = this.gs && this.state.mode === "playing";
    if (!hasLiveRun) {
      this.onExit();
      return;
    }

    this.savedView = {
      mode: this.state.mode,
      contentData: this.state.contentData,
      options: this.state.options,
      selected: this.state.selected,
      art: this.state.art,
      selectCb: this.selectCb,
    };

    this.present(
      {
        type: "confirm",
        heading: "Return to the main menu?",
        // Crisis Command never writes the seasonal autosave (see
        // persistSeasonalSave), so it must not promise one.
        body: this.gs.gameMode === "crisis-command"
          ? "Crisis Command isn't saved — returning to the main menu ends this incident."
          : this.saveFailed ? "Autosave failed. Leaving will lose unsaved progress."
          : "Your seasonal run is autosaved — you can resume it later from the menu.",
      },
      ["Continue run", "Main menu"],
      (idx) => {
        if (idx === 0) {
          this.resumeFromExit();
        } else {
          this.onExit();
        }
      },
    );
    this.setState({ mode: "confirm-exit" });
  }

  resumeFromExit() {
    const saved = this.savedView;
    this.savedView = null;
    if (!saved) {
      this.onExit();
      return;
    }
    this.selectCb = saved.selectCb;
    this.setState({
      mode: saved.mode,
      contentData: saved.contentData,
      options: saved.options,
      selected: saved.selected,
      art: saved.art,
    });
  }

  restart() {
    // An incident never owns a seasonal save, including on Play Again.
    const wasCrisis = this.gs?.gameMode === "crisis-command";
    if (!wasCrisis) this.clearSeasonalSave();
    this.gs = null;
    this.queue = [];
    this.selectCb = null;
    this.state = createViewState();
    if (wasCrisis) this.maybeOfferResume();
    this.emit();
  }

  // ── Autosave / resume ──────────────────────────────────────────────────────
  // Snapshot the run at a season boundary. We capture the RNG state alongside
  // the game state so the resumed season redraws exactly the cards the original
  // run would have, keeping seeded play and bug reports reproducible.
  persistSeasonalSave() {
    if (!this.gs) return;
    if (this.gs.gameMode === "crisis-command") return;
    const gs = this.gs;
    const rngState = typeof this.rng?.state === "function" ? this.rng.state() : null;
    if (rngState === null) return; // a live Math.random run can't be replayed.
    const payload = {
      version: SAVE_VERSION,
      savedAt: Date.now(),
      gameMode: gs.gameMode || "seasonal",
      companyName: gs.companyName,
      roleId: gs.role?.id || null,
      areaId: gs.area?.id || null,
      roleName: getRoleDisplayName(gs.role),
      areaName: gs.area?.name || null,
      // gs.round is the count of completed seasons at the snapshot point.
      round: Number(gs.round || 0),
      rngState,
      state: gs,
    };
    this.saveFailed = !writeCheckpoint(this.storage, this.saveKey, payload);
    this.onSave?.(!this.saveFailed, `start of season ${payload.round + 1}`);
  }

  loadSeasonalSave() {
    if (!this.storage) return null;
    return peekSeasonalSave(this.storage, this.saveKey);
  }

  clearSeasonalSave() {
    this.saveFailed = false;
    this.onSave?.(true, null);
    if (!this.storage) return;
    try {
      this.storage.removeItem(this.saveKey);
    } catch {
      // ignore
    }
  }

  hasSavedRun() {
    return Boolean(this.loadSeasonalSave());
  }

  maybeOfferResume() {
    const save = this.loadSeasonalSave();
    if (!save) return;
    const nextSeason = SEASONS[Number(save.round)] || `Season ${Number(save.round) + 1}`;
    const where = [save.roleName, save.areaName].filter(Boolean).join(" · ");
    this.present(
      {
        type: "resume",
        heading: "Resume your seasonal run?",
        body: `A saved run is waiting${where ? ` (${where})` : ""}, paused before ${nextSeason}.`,
      },
      ["Resume seasonal run", "Start a new run"],
      (idx) => {
        if (idx === 0) {
          this.resumeSavedRun();
        } else {
          this.clearSeasonalSave();
          this.restart();
        }
      },
    );
    this.setState({ mode: "resume" });
  }

  resumeSavedRun() {
    const save = this.loadSeasonalSave();
    if (!save) {
      this.restart();
      return;
    }
    this.gs = save.state;
    // Rehydrate derived professional-compliance shape (chains, clamps) that the
    // engine expects but that JSON round-tripping can leave thin.
    ensureProfessionalComplianceState(this.gs);
    this.rng = makeRng(save.rngState);
    this.queue = [];
    this.selectCb = null;
    this.setState({ mode: "playing" });
    // startRound() re-increments and redraws the parked season from the restored
    // RNG state, so the player lands exactly where they left off.
    this.startRound();
  }

  setInputText(value) {
    if (this.state.mode !== "setup-name") return;
    this.setState({ inputText: value });
  }

  submitCurrent() {
    if (this.state.animFrame !== null) return;

    if (this.state.mode === "setup-name") {
      this.handleSetupNameKey({ name: "return" });
      return;
    }

    const cb = this.selectCb;
    if (!cb) return;
    this.selectCb = null;
    cb(this.state.selected);
  }

  selectOption(index) {
    if (index < 0 || index >= this.state.options.length) return;
    const cb = this.selectCb;
    if (!cb) return;
    this.selectCb = null;
    cb(index);
  }

  handleKey(key) {
    if (key.ctrl && key.name === "c") {
      this.onExit();
      return;
    }

    // While the confirm overlay is up, Escape cancels (keep playing); the rest
    // of the keys drive its two options like any other card.
    if (this.state.mode === "confirm-exit") {
      if (key.name === "escape") {
        this.resumeFromExit();
        return;
      }
      this.handleOptionKey(key);
      return;
    }

    if (this.state.mode !== "setup-name" && key.name === "q") {
      this.requestExit();
      return;
    }

    if (key.name === "escape") {
      this.requestExit();
      return;
    }

    if (this.state.animFrame !== null) return;

    if (this.state.mode === "setup-name") {
      this.handleSetupNameKey(key);
      return;
    }

    this.handleOptionKey(key);
  }

  emit() {
    this.state = { ...this.state, gameState: snapshotGameState(this.gs) };
    for (const listener of this.listeners) {
      listener(this.state);
    }
  }

  setState(next) {
    // emit() refreshes the gameState snapshot — don't compute it twice per update.
    this.state = { ...this.state, ...next };
    this.emit();
  }

  present(data, opts, cb, artSeq = null) {
    this.selectCb = cb;
    this.setState({
      contentData: data,
      options: opts,
      selected: 0,
      art: artSeq,
      animFrame: null,
    });
  }

  startRound(notice = null) {
    const gs = this.gs;
    // Autosave at the season boundary, before any of this season's cards are
    // drawn, capturing the RNG state so a resume redraws this exact season.
    this.persistSeasonalSave();
    gs.round += 1;
    const season = SEASONS[gs.round - 1];
    const context = buildSeasonContext(gs);
    gs.currentSeasonContext = context;
    if (!Array.isArray(gs.seasonContexts)) {
      gs.seasonContexts = [];
    }
    gs.seasonContexts.push(context);

    // Peek at the upcoming issue on a forked RNG so crisis detection doesn't
    // consume from the main stream (and so the real draw reproduces the peek on
    // a crisis round).
    const previewRng = isForkableRng(this.rng) ? this.rng.fork() : this.rng;
    // Issues and events already dealt this year stay out of the draw: a card
    // answered in spring does not come back in winter. Follow-ups an earlier
    // choice scheduled resolve from the pending lists before the pool is
    // read, so they are never held back by this.
    const dealtIssues = collectDealtIds(gs, "issue");
    const dealtEvents = collectDealtIds(gs, "event");
    const issuePreview = drawIssue(cloneStateForPreview(gs), previewRng, { excludeIds: dealtIssues });
    const isCrisisRound = issuePreview?.surfaceSeverity === "danger";

    this.queue.push({
      type: "message",
      text: season,
      body: isCrisisRound
        ? "A critical matter overrides routine work. The season pivots into immediate response."
        : "A new season begins. Prepare your crew.",
      // First non-crisis season doubles as onboarding: ride along with the
      // existing opening card (no extra step) so the player gets a one-screen
      // briefing before the year's first real decision.
      mission: !isCrisisRound && gs.round === 1 ? buildMissionBriefing(gs) : undefined,
    });

    if (isCrisisRound) {
      const issue = drawIssue(gs, this.rng, { excludeIds: dealtIssues });
      if (issue) {
        this.queue.push({ type: "issue", data: issue });
        gs.lastSeasonCardType = "issue";
      }
    } else {
      // Season arc: planned work, an operational surprise, a contested call,
      // (sometimes) a shortcut offer, then one more beat — a second surprise
      // while the field season is open (rounds 1–2), a second contested call
      // once the year's earlier choices start coming due (rounds 3–4). At
      // three cards a season was over before its situation could develop, and
      // the temptation deck almost never surfaced inside a 12-card year. Two
      // extra cards per season was tried and rejected: the stacked time and
      // dollar costs ground careful play's progress to the floor and the
      // ending tiers stopped discriminating.
      const seasonCardStart = this.queue.length;

      const assignment = drawSeasonalAssignment(gs, context);
      if (assignment) {
        recordAssignmentSelection(gs, assignment);
        this.queue.push({ type: "assignment", data: assignment });
      }

      // A year short of fresh cards falls back to the whole pool rather
      // than leave the slot empty.
      const event = drawSeasonalEvent(gs, this.rng, { excludeIds: dealtEvents })
        || drawSeasonalEvent(gs, this.rng, { advancePending: false });
      if (event) {
        this.queue.push({ type: "event", data: event });
      }

      const issue = drawDistinctLabel(
        (exclude, advancePending) => drawIssue(gs, this.rng, { advancePending, excludeIds: exclude }),
        this.queue,
        seasonCardStart,
        dealtIssues,
      ) || drawIssue(gs, this.rng, { advancePending: false });
      if (issue) {
        this.queue.push({ type: "issue", data: issue });
      }

      const temptation = drawSeasonalTemptation(gs, this.rng);
      if (temptation) {
        this.queue.push({ type: "temptation", data: temptation });
      }

      if (gs.round <= 2) {
        const secondEvent = drawDistinctLabel(
          (exclude) => drawSeasonalEvent(gs, this.rng, { advancePending: false, excludeIds: exclude }),
          this.queue,
          seasonCardStart,
          [...dealtEvents, ...(event ? [event.id] : [])],
        );
        if (secondEvent) {
          this.queue.push({ type: "event", data: secondEvent });
        }
      } else {
        const secondIssue = drawDistinctLabel(
          (exclude) => drawIssue(gs, this.rng, { advancePending: false, excludeIds: exclude }),
          this.queue,
          seasonCardStart,
          [...dealtIssues, ...(issue ? [issue.id] : [])],
        );
        if (secondIssue) {
          this.queue.push({ type: "issue", data: secondIssue });
        }
      }

      gs.lastSeasonCardType = separateAdjacentCardTypes(
        this.queue,
        seasonCardStart,
        gs.lastSeasonCardType ?? null,
      );
    }

    // A calendar reminder (the CPD log) comes after the season's own cards,
    // as an extra card: it never takes one of their slots.
    const reminder = drawCalendarReminder(gs);
    if (reminder) {
      this.queue.push({ type: "issue", data: reminder });
      gs.lastSeasonCardType = "issue";
    }

    this.queue.push({
      type: "consequences",
      execute: (queuedNotice) => {
        const cons = applyRoundConsequences(gs);
        if (cons?.length) {
          const explained = describeConsequences(gs, cons);
          const body = explained
            .map((entry) => {
              const lines = [`• ${entry.title}`];
              if (entry.cause) lines.push(`  Why: ${entry.cause}`);
              if (entry.effectText) lines.push(`  This season: ${entry.effectText}`);
              return lines.join("\n");
            })
            .join("\n\n");
          this.queue.unshift({
            type: "message",
            text: "Why This Happened",
            body,
          });
        }
        this.recordSeasonTimeline();
        this.emit();
        this.processNext(queuedNotice);
      },
    });

    this.processNext(notice);
  }

  // Snapshot the season's closing metrics so the year-end review and the
  // persistent mini-timeline have a real per-season record. Without this the
  // engine's timeline never grew past its baseline entry in seasonal play.
  recordSeasonTimeline() {
    const gs = this.gs;
    if (!gs) return;
    if (!Array.isArray(gs.timeline)) gs.timeline = [];
    const season = SEASONS[gs.round - 1] || `Season ${gs.round}`;
    gs.timeline.push({
      round: gs.round,
      season,
      metrics: { ...gs.metrics },
      headline: buildSeasonHeadline(gs, gs.round),
    });
  }

  processNext(notice = null) {
    const gs = this.gs;

    if (gs?.gameMode === "crisis-command") {
      this.processCrisisNext(notice);
      return;
    }

    if (this.queue.length === 0) {
      if (gs && gs.round < gs.totalRounds) {
        this.startRound(notice);
      } else {
        // Year complete: the parked save is now stale, so clear it.
        this.clearSeasonalSave();
        const summary = buildSummary(gs);
        this.setState({ mode: "end" });
        this.present(
          {
            type: "summary",
            heading: "Year End Review",
            body: summary.overall,
            tier: summary.tier,
            score: summary.score,
            scoreReasons: summary.scoreDetail?.reasons,
            roleLens: summary.roleLens,
            style: summary.style,
            bullets: summary.messages,
            highlights: summary.highlights,
            seasonSummaries: summary.legacy?.seasonSummaries,
            trendLines: summary.legacy?.trendLines,
            projection: summary.projection,
            achievements: summary.achievements,
            restartIndex: 0,
            notice,
          },
          ["Play Again", "Quit"],
          (idx) => {
            if (idx === 0) {
              this.restart();
            } else {
              this.onExit();
            }
          },
        );
      }
      return;
    }

    const phase = this.queue.shift();
    const phaseText =
      phase.text ??
      (phase.data ? `${phase.data.title} ${phase.data.description ?? phase.data.prompt ?? ""}` : "");
    const artText = this.ambientArt ? detectArt(phaseText, gs) : null;

    if (phase.type === "message") {
      this.present(
        {
          type: "message",
          heading: phase.text,
          body: phase.body ?? "",
          mission: phase.mission,
          notice,
        },
        ["Continue"],
        () => this.processNext(),
        artText,
      );
      return;
    }

    if (
      phase.type === "assignment"
      || phase.type === "task"
      || phase.type === "issue"
      || phase.type === "event"
      || phase.type === "temptation"
    ) {
      const item = phase.type === "temptation" ? repriceShortcutOffer(gs, phase.data, this.queue) : phase.data;
      const isCrisisIssue = phase.type === "issue" && item.surfaceSeverity === "danger";
      const shortcut = phase.type === "temptation" ? buildShortcutBrief(gs, item) : null;
      const presentedOptions = buildPresentedOptions(item, phase.type, gs, shortcut);
      const framing = shortcut ? buildShortcutFraming(gs, item, shortcut) : null;
      this.present(
        {
          type: phase.type,
          title: item.title,
          headline: framing?.headline ?? buildCardHeadline(gs, item),
          description: shortcut
            ? stripShortcutTagLine(item.description ?? item.prompt)
            : item.description ?? item.prompt ?? "",
          cardLabel: item.cardLabel,
          context: framing?.context ?? item.context,
          decisionPrompt: framing?.decisionPrompt ?? item.decisionPrompt,
          flavor: playerFacingFlavor(item.flavor),
          shortcut: shortcut || undefined,
          sourceLabel: item.sourceLabel,
          whyNow: item.whyNow,
          surfaceReason: item.surfaceReason,
          surfaceSeverity: item.surfaceSeverity,
          provenance: describeCardCause(item),
          optionHeading: isCrisisIssue ? "Choose your response" : "Choose your response",
          optionTone: isCrisisIssue ? "danger" : undefined,
          notice,
          optionDetails: presentedOptions,
        },
        presentedOptions.map((option) => option.label),
        (idx) => {
          const option = item.options[idx];
          const outcomeResult = applyOptionOutcome(gs, option, {
            type: phase.type,
            id: item.id,
            title: item.title,
            option: option.label,
            round: gs.round,
            stance: option.stance,
            // A follow-up an earlier choice put on the calendar.
            ...(item.scheduled ? { scheduled: true } : {}),
          }, this.rng);

          if (phase.type === "temptation") {
            dropQueuedFalloutDuplicates(this.queue, gs, (exclude) => drawIssue(gs, this.rng, {
              advancePending: false,
              drainPending: false,
              excludeIds: exclude,
            }));
          }

          gs.lastDecision = buildLastDecision(option, outcomeResult);
          this.emit();

          this.processNext(buildOutcomeNotice(option, outcomeResult, phase.type, gs.round, gs));
        },
        artText,
      );
      return;
    }

    if (phase.type === "consequences") {
      phase.execute(notice);
    }
  }

  startCrisis(company = "Forest Co-op") {
    this.gs = createCrisisCommandState(company);
    this.queue = [];
    this.setState({ mode: "playing" });
    this.processCrisisNext({
      heading: "Incident Command Online",
      body: "BC Forestry Simulator mode loaded. The Williams Lake pine beetle scenario is live.",
      tone: "warning",
    });
  }

  processCrisisNext(notice = null) {
    const gs = this.gs;

    if (!gs) return;

    if (this.queue.length === 0) {
      if (gs.round < gs.totalRounds) {
        gs.round += 1;
        this.queue.push({
          type: "crisis-scenario",
          data: getNextCrisisScenario(gs),
        });
      } else {
        this.setState({ mode: "end" });
        this.present(
          buildCrisisSummary(gs),
          ["Play Again", "Quit"],
          (idx) => {
            if (idx === 0) {
              this.restart();
            } else {
              this.onExit();
            }
          },
        );
        return;
      }
    }

    const phase = this.queue.shift();
    if (phase.type !== "crisis-scenario" || !phase.data) {
      this.processCrisisNext(notice);
      return;
    }

    const scenario = phase.data;
    if (gs.crisis) {
      gs.crisis.currentPhase = scenario.phase;
    }
    const artText = this.ambientArt ? detectArt(`${scenario.title} ${scenario.description}`, gs) : null;
    const card = buildCrisisCard(gs, scenario, notice);

    this.present(
      card,
      scenario.options.map((option) => option.label),
      (idx) => {
        const option = scenario.options[idx];
        const outcomeResult = applyCrisisOption(gs, scenario, option);
        this.emit();
        this.processCrisisNext(buildCrisisOutcomeNotice(option, outcomeResult));
      },
      artText,
    );
  }

  handleSetupNameKey(key) {
    if (key.name === "return") {
      const company = this.state.inputText.trim() || "Forest Co-op";
      this.setState({ mode: "setup-role" });
      const playableRoles = getSeasonalPlayableRoles(FORESTER_ROLES);
      this.present(
        {
          type: "setup",
          heading: "Select your Specialization",
          subtitle: "Choose the work stream you will be judged on this year.",
          note: FORESTER_ROLES
            .filter((role) => role.seasonalEnabled === false && role.seasonalDisabledNote)
            .map((role) => role.seasonalDisabledNote)
            .join(" ") || undefined,
          optionDetails: [
            ...playableRoles.map((role) => ({
              label: getRoleDisplayName(role),
              preview: buildRolePreview(role),
              portrait: role.id,
            })),
            { label: CRISIS_COMMAND_LABEL, preview: "Incident command mode · live pine-beetle scenario." },
          ],
        },
        [
          ...playableRoles.map((role) => getRoleDisplayName(role)),
          CRISIS_COMMAND_LABEL,
        ],
        (idx) => {
          const seasonalRoles = getSeasonalPlayableRoles(FORESTER_ROLES);
          if (idx >= seasonalRoles.length) {
            this.startCrisis(company);
            return;
          }
          const roleId = seasonalRoles[idx].id;
          this.setState({ mode: "setup-area" });
          this.present(
            {
              type: "setup",
              heading: "Select your Operating Area",
              subtitle: "Choose the BC region where this year's file and field work will unfold.",
              optionDetails: OPERATING_AREAS.map((area) => ({
                label: area.name,
                preview: buildAreaPreview(area),
                districtId: area.id,
              })),
            },
            OPERATING_AREAS.map((area) => area.name),
            (areaIdx) => {
              const areaId = OPERATING_AREAS[areaIdx].id;
              this.gs = createInitialState({
                companyName: company,
                roleId,
                areaId,
              });
              this.queue = [];
              this.setState({ mode: "playing" });
              this.startRound();
            },
          );
        },
      );
      return;
    }

    if (key.name === "backspace") {
      this.setState({ inputText: this.state.inputText.slice(0, -1) });
      return;
    }

    if (key.sequence?.length === 1 && !key.ctrl && !key.meta) {
      this.setState({ inputText: this.state.inputText + key.sequence });
    }
  }

  handleOptionKey(key) {
    if (key.name === "up" || key.name === "k") {
      this.setState({ selected: Math.max(0, this.state.selected - 1) });
      return;
    }

    if (key.name === "down" || key.name === "j") {
      this.setState({
        selected: Math.min(this.state.options.length - 1, this.state.selected + 1),
      });
      return;
    }

    if (key.name === "return") {
      this.submitCurrent();
      return;
    }

    if (key.sequence && /^[1-9]$/.test(key.sequence)) {
      const num = parseInt(key.sequence, 10) - 1;
      this.selectOption(num);
    }
  }
}
