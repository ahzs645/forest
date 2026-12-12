/**
 * Journey Factory
 * Creates journey state objects for all game modes
 */

import { FIELD_DISTANCE_SCALE, ROLE_JOURNEY_TYPES } from "./constants.js";
import { generateCrew } from "../crew.js";
import { createFieldResources, createDeskResources } from "../resources.js";
import {
  getBlocksForArea,
  getRandomWeather,
} from "../data/blocks.js";
import { getPlanningCadenceDays } from "../data/planningBlocks.js";
import { createSeasonState } from "../season.js";
import { createProfessionalComplianceState } from "../engine.js";
import { ACTIONS_PER_DAY } from './dayPlan.js';
import { getPackageBlocks, isPackageBlock } from './packages.js';
import {
  buildSilvicultureProgram,
  generateSilvicultureContractors,
  getProgramFillTrees,
} from "../data/silvicultureProgram.js";
import { SILVICULTURE_CREW_ROLES, SILVICULTURE_ESSENTIAL_ROLE_IDS } from "../data/silvicultureCrewRoles.js";
import { MANAGER_EXECUTIVE_ROLES, MANAGER_ESSENTIAL_ROLE_IDS } from "../data/managerRoles.js";
import { OPERATING_AREAS } from "../data/operatingAreas.js";

// Silviculture program budgets. Contractors are paid per tree planted and per
// hectare treated at real interior rates (js/data/silvicultureProgram.js:
// ~$0.32/tree, manual brushing ~$900/ha, glyphosate ~$350/ha, accredited
// survey day rate $1,800), plus $550/day supervisor overhead. Sized with
// scripts/simulate-expeditions.mjs so an all-manual release program still
// lands on normal difficulty and glyphosate is the affordable route on hard.
const SILVICULTURE_BUDGET = 380000;
const SILVICULTURE_CAMPAIGN_BUDGET = 150000;

// The operating year a General Manager runs. Volumes are m³, money is dollars,
// prices are per m³ delivered to the mill.
const MANAGER_TREASURY = 850000;
const MANAGER_AAC = 240000;
const MANAGER_MONTHLY_OVERHEAD = 270000;

/**
 * Campaign-scale tuning (see docs/unified_campaign.md, section 3).
 * `createJourney({ ..., scale: 'campaign' })` shrinks a normal, full-length
 * journey down to a single ~8-12 in-game-day campaign season deployment.
 * These constants and applyCampaignScale() are the only place that
 * shrinkage happens - every creator below still builds its normal,
 * full-size journey first and only trims it at the very end when scale is
 * requested, so unscaled createJourney() calls are unaffected.
 */
// A campaign recon closes this many block packages. The stop list is trimmed
// to the leading run of stops that contains them, so the waypoints (staging,
// camps, bridges) between those blocks stay in as travel and supply beats.
const CAMPAIGN_RECON_PACKAGE_COUNT = 3;
const CAMPAIGN_STOCKPILE_SCALE = 0.45; // per-run field stockpiles (fuel/food/budget/...)
// Campaign deployments run about two thirds of a full-length file's days now
// that a day is one action (js/journey/dayPlan.js), so halving the desk budget
// left nothing for the extra calendar. Sized with
// scripts/simulate-expeditions.mjs.
const CAMPAIGN_BUDGET_SCALE = 0.68; // desk-role (planning/permitting) budgets
// Resources that read as a condition/percentage (0-100) rather than a
// depletable per-run stockpile - campaign scaling leaves these alone.
const CAMPAIGN_PERCENT_RESOURCE_KEYS = new Set(["equipment"]);

/**
 * Trim an area's stop list to a coherent, order-preserving leading subset
 * for a campaign-length recon/field traverse: every stop up to and including
 * the Nth cutblock (js/journey/packages.js). Keeps the first supply-bearing
 * stop if the leading subset would otherwise drop it.
 */
function selectCampaignBlocks(blocks, packageCount = CAMPAIGN_RECON_PACKAGE_COUNT) {
  if (!Array.isArray(blocks) || blocks.length === 0) {
    return [];
  }
  let seen = 0;
  let end = blocks.length;
  for (let index = 0; index < blocks.length; index += 1) {
    if (isPackageBlock(blocks[index])) {
      seen += 1;
      if (seen >= packageCount) {
        end = index + 1;
        break;
      }
    }
  }
  const subset = blocks.slice(0, end);
  if (!subset.some((block) => block.hasSupply)) {
    const firstSupplyBlock = blocks.find((block) => block.hasSupply);
    if (firstSupplyBlock) {
      subset[subset.length - 1] = firstSupplyBlock;
    }
  }
  return subset;
}

/**
 * Scale per-run stockpile resources (fuel, food, budget, firstAid, ...) down
 * for a campaign deployment, leaving percentage/condition resources (like
 * equipment 0-100) untouched.
 */
function scaleStockpileResources(resources, factor = CAMPAIGN_STOCKPILE_SCALE) {
  const scaled = { ...resources };
  for (const key of Object.keys(scaled)) {
    if (CAMPAIGN_PERCENT_RESOURCE_KEYS.has(key)) continue;
    if (typeof scaled[key] !== "number") continue;
    scaled[key] = Math.round(scaled[key] * factor);
  }
  return scaled;
}

/**
 * Shrink a fully-built journey down to a campaign-season deployment
 * (~8-12 in-game days). Applied once, after a creator has assembled its
 * normal full-length journey. See docs/unified_campaign.md section 3 for
 * the target numbers per role. Difficulty multipliers
 * (applyDifficultyMultipliers in js/game/ForestryTrailGame.js) run after
 * this, unchanged.
 */
function applyCampaignScale(journey, journeyType) {
  switch (journeyType) {
    case "field": {
      journey.blocks = selectCampaignBlocks(journey.blocks);
      journey.totalDistance = journey.blocks.reduce((sum, block) => sum + block.distance, 0);
      journey.resources = scaleStockpileResources(journey.resources);
      // Same twenty-day season the other campaign deployments run to. A
      // campaign recon lands in 13-19 shifts, so the window is real without
      // being a coin flip.
      journey.deadline = 20;
      return journey;
    }
    case "silviculture": {
      journey.deadline = 20;
      journey.planting.blocksToPlant = 3;
      journey.planting.seedlingsAllocated = 55000;
      journey.brushing.hectaresTarget = 100;
      journey.surveys.freeGrowingTarget = 2;
      journey.resources.seedlings = 55000;
      journey.resources.budget = SILVICULTURE_CAMPAIGN_BUDGET;
      journey.resources.contractorCapacity = Math.round(
        journey.resources.contractorCapacity * CAMPAIGN_STOCKPILE_SCALE,
      );
      return journey;
    }
    case "planning": {
      // A one-action day (js/journey/dayPlan.js) means the file moves one
      // track at a time, and a twelve-day window could not clear data,
      // analysis, the FOM comment period, buy-in and DM readiness before the
      // FSP expired. The event days introduced afterward pushed competent
      // files past twenty days; allow recovery inside the campaign's
      // thirty-day season.
      journey.deadline = 26;
      // The shorter deployment still pays for the same approval gates and
      // authored event costs. Fund those fixed costs as well as daily upkeep.
      journey.resources.budget = Math.round(journey.resources.budget * 0.85);
      return journey;
    }
    case "permitting": {
      // A desk day clears a batch of files (DAILY_PERMIT_THROUGHPUT), so five
      // permits fell in four days — no season in that. Twelve permits over
      // twenty days is the same shape as the full-length file, condensed.
      journey.permits.target = 12;
      // Seven files already have clocks running. Only the remainder
      // belongs in the unfiled backlog, before any fall holds.
      journey.permits.backlog = journey.permits.target - journey.permits.submitted - journey.permits.inReview;
      journey.deadline = 20;
      journey.resources.budget = Math.round(journey.resources.budget * CAMPAIGN_BUDGET_SCALE);
      return journey;
    }
    case "manager":
      // Manager is not one of the four campaign roles (recon/silviculture/
      // planning/permitting) - the campaign never deploys it, so a caller
      // asking for a campaign-scale manager journey is a bug upstream.
      throw new Error(
        'createManagerJourney: scale "campaign" is not supported - manager is not used by the campaign (see docs/unified_campaign.md, sections 2 and 3).',
      );
    default:
      return journey;
  }
}

/**
 * Factory function to create the appropriate journey type
 * Routes to specialized journey creators based on role
 * @param {Object} options - Setup options including roleId
 * @returns {Object} Journey state for the appropriate type
 */
export function createJourney(options = {}) {
  const journey = createJourneyForRole(options);
  // End-of-run scoring compares what is left against what the run started with.
  journey.startingResources = { ...(journey.resources || {}) };
  return journey;
}

function createJourneyForRole(options) {
  const roleId = options.roleId || options.role?.id;
  const journeyType = ROLE_JOURNEY_TYPES[roleId];

  switch (journeyType) {
    case "recon":
      return createReconJourney(options);
    case "silviculture":
      return createSilvicultureJourney(options);
    case "planning":
      return createPlanningJourney(options);
    case "permitting":
      return createPermittingJourney(options);
    case "manager":
      return createManagerJourney(options);
    default: {
      // Fallback to legacy field/desk based on role's journeyType property
      const legacyType = options.role?.journeyType || "field";
      if (legacyType === "desk") {
        return createDeskJourney(options);
      }
      return createFieldJourney(options);
    }
  }
}

/**
 * Create recon journey (enhanced field journey for Recon Crew Lead)
 */
export function createReconJourney(options = {}) {
  const baseJourney = createFieldJourney(options);
  const roleId = options.roleId || options.role?.id || "recce";
  // baseJourney.resources is already campaign-scaled by createFieldJourney
  // when scale is "campaign" (blocks/totalDistance too), so only the two
  // recon-only stockpiles added below need scaling to match.
  const campaignScale = options.scale === "campaign";

  return {
    ...baseJourney,
    journeyType: "recon",

    // The access season closes. Recon used to ship without a deadline at all —
    // the mission pane printed "Days left" and nothing enforced it, so no day
    // ever competed with any other day (docs/day_as_situation.md section 3).
    // Sized off scripts/simulate-expeditions.mjs. 32 was sized for a loop where
    // the day's event rode along free on top of a travel day; now the situation
    // IS the shift (docs/day_as_situation.md), so answering one costs a day and
    // a season needs room for the triage. Spelled out per scale because this
    // object spread lands *after* createFieldJourney has already campaign-scaled
    // baseJourney — a bare literal here would clobber the campaign season.
    deadline: campaignScale ? 24 : 40,

    // Season integration
    season: createSeasonState(roleId),
    scrutiny: 28,

    // Recon-specific tracking. Only cutblocks need packages; the staging
    // lots, camps and bridges on the stop list are waypoints.
    packageTarget: getPackageBlocks(baseJourney).length,
    blocksAssessed: 0,
    qualitySurveys: 0,
    verifiedBlocks: 0,
    hazardsDocumented: [],
    culturalSitesReported: [],

    // Recon resources (extend field resources)
    resources: {
      ...baseJourney.resources,
      gpsUnits: campaignScale ? Math.round(5 * CAMPAIGN_STOCKPILE_SCALE) : 5,
      // Rolls of flagging: three a boundary, with a spare box for corners.
      flaggingTape: campaignScale ? 12 : 24,
    },
    professional: createProfessionalComplianceState(
      roleId,
      baseJourney.area || baseJourney.areaId || options.area || options.areaId || null,
    ),

    discoveryTags: [],
  };
}

/**
 * Create silviculture journey (contractor management mode)
 */
export function createSilvicultureJourney(options = {}) {
  const { roleId, areaId, companyName, crewName, crew, role } = options;
  const effectiveAreaId = areaId || options.area?.id;
  const effectiveRoleId = roleId || role?.id || "silviculture";
  // The program's block records, stocking standard and per-tree price all
  // come off the area's BEC code, so resolve the area even when the caller
  // only passed an id.
  const area = options.area || OPERATING_AREAS.find((candidate) => candidate.id === effectiveAreaId) || null;

  const journey = {
    journeyType: "silviculture",

    // Area blocks give event selection terrain/feature context, opening the
    // full field event pool to silviculture runs (the program works these
    // blocks even though travel is contractor-managed).
    blocks: getBlocksForArea(effectiveAreaId),
    currentBlockIndex: 0,
    companyName: companyName || crewName || "Unnamed Crew",
    roleId: effectiveRoleId,
    areaId: effectiveAreaId,
    role,
    area,
    professional: createProfessionalComplianceState(effectiveRoleId, area || effectiveAreaId),

    // Season integration
    season: createSeasonState(effectiveRoleId),
    scrutiny: 12,
    day: 1,

    // The planting season closes too. Without this, checkSilvicultureEndConditions
    // fell back to its 120-day "outside delivery window", which a 30-37 day
    // program never reached — so the deadline was decoration here as well.
    // Resized once the day's situation became the day: answering a moderate
    // event now costs a program day that used to be free, which added six or
    // seven days to a competent run. 42 clears the new median (35) with the
    // same bite the old 36 had against the old economy.
    deadline: 42,

    // Planting Program. Each cohort runs plant -> survival -> fill, so a block
    // is roughly three one-action days (js/journey/dayPlan.js); the program is
    // sized so the whole sequence lands inside a season rather than the ~65
    // days the old fifteen-block target needed. See
    // scripts/simulate-expeditions.mjs.
    planting: {
      seedlingsAllocated: 140000,
      seedlingsPlanted: 0,
      survivalRate: 85,
      blocksToPlant: 8,
      blocksPlanted: 0,
    },

    // Brushing/Herbicide
    brushing: {
      hectaresTarget: 260,
      hectaresComplete: 0,
    },

    // Surveys
    surveys: {
      freeGrowingTarget: 3,
      freeGrowingComplete: 0,
      regenerationSurveys: 0,
    },

    // Contractors: production planters paid per tree, a brushing outfit with
    // saw crews and a PMP applicator, an accredited survey contractor.
    contractors: generateSilvicultureContractors(area?.becCode),

    // Resources
    resources: {
      budget: SILVICULTURE_BUDGET,
      seedlings: 140000,
      contractorCapacity: 320,
      equipment: 100,
      nurseryCredit: 50,
    },
    discoveryTags: [],

    // Party: the licensee's own crew - a quality checker, an accredited
    // surveyor, the OFA 3 attendant and the crummy driver. The contractors
    // are the workforce; these people check it and sign for it.
    crew: crew || generateCrew(4, "field", {
      roles: SILVICULTURE_CREW_ROLES,
      essentialIds: SILVICULTURE_ESSENTIAL_ROLE_IDS,
    }),

    // State flags
    isComplete: false,
    isGameOver: false,
    gameOverReason: null,

    // History
    log: [],
    decisions: [],
  };

  if (options.scale === "campaign") {
    applyCampaignScale(journey, "silviculture");
  }
  attachSilvicultureProgram(journey);
  return journey;
}

/**
 * Derive the per-vintage program (this year's blocks, last year's fill
 * openings, the 2–5 year old release stands, the 8–15 year old free-growing
 * candidates) from the journey's targets and area, and stock the reefer with
 * the fill trees on top of this year's allocation.
 */
export function attachSilvicultureProgram(journey) {
  journey.program = buildSilvicultureProgram(journey);
  journey.resources.seedlings = journey.planting.seedlingsAllocated + getProgramFillTrees(journey.program);
  journey.planting.fillTarget = journey.program.fill.length;
  journey.planting.fillComplete = 0;
  journey.planting.qualityAverage = null;
  return journey;
}

/**
 * Create planning journey (landscape plan development mode)
 * Protagonist-based: YOU are the Strategic Planner (no crew)
 */
export function createPlanningJourney(options = {}) {
  const { roleId, areaId, companyName, crewName, role, area } = options;
  const effectiveAreaId = areaId || area?.id;
  const effectiveRoleId = roleId || role?.id || "planner";
  const cadenceDays = getPlanningCadenceDays();

  const journey = {
    journeyType: "planning",
    companyName: companyName || crewName || "Strategic Planning Division",
    roleId: effectiveRoleId,
    areaId: effectiveAreaId,
    role,
    area,
    professional: createProfessionalComplianceState(effectiveRoleId, area || effectiveAreaId),

    // Season integration
    season: createSeasonState(effectiveRoleId),
    scrutiny: 34,
    day: 1,
    // The day the current FSP expires. Planning has many gates (data,
    // analysis, the FOM comment period, buy-in, the District Manager's
    // readiness), so the term needs room to clear them; 20 days was tight.
    // Difficulty nudges this in ForestryTrailGame. With the day's situation
    // costing a day to answer, a competent planning file runs 21-27 days
    // rather than 14-20, so the window has to hold that.
    deadline: 34,
    actionsRemaining: ACTIONS_PER_DAY,

    // Protagonist state - YOU are the planner
    protagonist: {
      energy: 100,
      stress: 0,
      reputation: 50,
      expertise: {
        analysis: 50,
        stakeholder: 50,
        technical: 50,
      },
    },

    // Plan development phases. `ministerialConfidence` is the persisted key
    // for the District Manager's readiness to decide the file.
    plan: {
      phase: "data_gathering",
      phaseDaysRemaining: 20,
      dataCompleteness: 0,
      analysisQuality: 0,
      stakeholderBuyIn: 35,
      ministerialConfidence: 20,
    },

    // Values being balanced
    values: {
      biodiversity: 50,
      timberSupply: 50,
      communityNeeds: 50,
      firstNationsValues: 50,
    },

    // Real-data lead block set for the first FOM. The cutblock priority
    // decision runs once, when the analysis opens; `cadenceDays` and
    // `nextSelectionDay` are kept for saves that predate the lead set.
    blockPlanning: {
      cadenceDays,
      nextSelectionDay: null,
      pendingSelection: false,
      leadBlocks: [],
      leadBlockIds: [],
      activeBlockId: null,
      activeBlock: null,
      activeSummary: null,
      activeEventBias: null,
      fom: {
        status: "draft",
        reviewDaysRemaining: 0,
        reviewDaysTarget: 0,
        commentLoad: 0,
        hydrologyReadiness: 100,
        roadEngineeringReadiness: 100,
        waterGate: "clear",
        waterNote: "No water gate evaluated yet.",
        hydrologyLabel: "water timing",
        roadSummary: "",
        roadNote: "No road or crossing intel is carrying forward yet.",
        roadBlocker: false
      },
      history: [],
    },

    // Cutblock queue
    cutblocks: {
      proposed: 25,
      approved: 0,
      rejected: 0,
      inReview: 0,
    },

    // Stakeholder moods: the district, the Nation, the community, the mill.
    // Events move them; the Stakeholder Session reads the room.
    stakeholders: {
      ministry: { mood: 50, meetings: 0, lastContact: 0 },
      nations: { mood: 50, meetings: 0, lastContact: 0 },
      community: { mood: 50, meetings: 0, lastContact: 0 },
      licensees: { mood: 50, meetings: 0, lastContact: 0 },
    },

    // Resources (no crew-related)
    resources: {
      // Deployments now run a season of one-action days rather than a fortnight
      // of packed ones (js/journey/dayPlan.js), so the same $750-a-day overhead
      // is charged over roughly twice the calendar. Sized with
      // scripts/simulate-expeditions.mjs.
      // Raised again with the event rate: a file now meets roughly a third
      // more situations and every one it answers or declines draws on this
      // same pool. Losses moved off the FSP clock and onto money.
      budget: 82000,
      // District goodwill (persisted as politicalCapital). It moves only on
      // district-facing actions and events — a stakeholder session, a
      // pre-submission meeting, a complaint — never as a daily drain.
      politicalCapital: 74,
      // Inventory budget: ten LiDAR/VRI pulls.
      dataCredits: 100,
      consultantDays: 30,
    },
    discoveryTags: [],
    roadAssets: {
      byBlock: {},
      observations: []
    },

    // NO crew for protagonist mode
    crew: [],

    // State flags
    isComplete: false,
    isGameOver: false,
    gameOverReason: null,

    // History
    log: [],
    decisions: [],
  };

  return options.scale === "campaign" ? applyCampaignScale(journey, "planning") : journey;
}

/**
 * Create permitting journey (enhanced desk journey for Permitting Specialist)
 * Protagonist-based: YOU are the Permitting Specialist (no crew)
 */
export function createPermittingJourney(options = {}) {
  const { roleId, areaId, companyName, crewName, role, area } = options;
  const effectiveAreaId = areaId || area?.id;
  const effectiveRoleId = roleId || role?.id || "permitter";

  const journey = {
    journeyType: "permitting",
    companyName: companyName || crewName || "Permitting Office",
    roleId: effectiveRoleId,
    areaId: effectiveAreaId,
    role,
    area,
    professional: createProfessionalComplianceState(effectiveRoleId, area || effectiveAreaId),

    // Season integration
    season: createSeasonState(effectiveRoleId),
    scrutiny: 38,
    day: 1,
    // Fraser Plateau's longer files left even clean desks one decision
    // short. Allow two extra review days there in standalone expeditions.
    deadline: effectiveAreaId === 'fraser-plateau' ? 19 : 17,
    actionsRemaining: ACTIONS_PER_DAY,
    currentPhase: "planning",

    // Protagonist state - YOU are the permitter
    protagonist: {
      energy: 100,
      stress: 0,
      reputation: 50,
      expertise: {
        regulatory: 50,
        stakeholder: 50,
        technical: 50,
      },
    },

    // The permit queue. Counters are the persisted summary; the named files
    // behind them (types, lanes, referral clocks) are seeded on the first
    // desk day by js/journey/permitPipeline.js.
    permits: {
      target: 15,
      backlog: 8,
      drafting: 0,
      submitted: 5,
      inReferral: 0,
      inReview: 2,
      needsRevision: 0,
      approved: 0,
      rejected: 0,
      files: [],
    },

    // Referral tracking
    referrals: {
      pendingNation: [],
      pendingAgency: [],
      completed: [],
    },

    // Working relationships: the district office (persisted as `ministry`),
    // the Nation's referral coordinator, and the agencies (DFO / ENV).
    relationships: {
      ministry: 50,
      nations: 50,
      agencies: 50,
    },

    // Regulatory tracking
    regulations: {
      recentChanges: [],
      complianceScore: 80,
    },

    // Resources (no crew-related). Energy is the protagonist's own meter
    // (protagonist.energy above), as on the planning file: a second copy here
    // was scaled by difficulty and showed 80 beside the real 100.
    resources: {
      // Same reasoning as the planning file: a longer calendar at the same
      // daily overhead. See scripts/simulate-expeditions.mjs.
      budget: 58000,
      // Same reasoning as the planning file: a longer calendar at the same
      // daily drain. See scripts/simulate-expeditions.mjs.
      politicalCapital: 66,
    },

    discoveryTags: [],
    roadAssets: {
      byBlock: {},
      observations: []
    },

    // NO crew for protagonist mode
    crew: [],

    // State flags
    isComplete: false,
    isGameOver: false,
    gameOverReason: null,

    // History
    log: [],
    decisions: [],
  };

  return options.scale === "campaign" ? applyCampaignScale(journey, "permitting") : journey;
}

/**
 * Create initial field journey state
 */
export function createFieldJourney(options = {}) {
  const { roleId, areaId, companyName, crewName, crew, role, area } = options;
  const effectiveAreaId = areaId || area?.id;
  const blocks = scaleBlocksForShifts(getBlocksForArea(effectiveAreaId));
  const totalDistance = blocks.reduce((sum, block) => sum + block.distance, 0);

  const journey = {
    journeyType: "field",
    companyName: companyName || crewName || "Unnamed Crew",
    roleId: roleId || role?.id,
    areaId: effectiveAreaId,
    role,
    area,

    // Progress
    scrutiny: 22,
    day: 1,
    currentBlockIndex: 0,
    distanceTraveled: 0,
    totalDistance,
    blocks,

    // Current conditions
    pace: "normal",
    // The role arrives as an id from the campaign and the sims, and as an
    // object from the new-game screen; without it day 1 rolled spring skies.
    weather: getRandomWeather(blocks[0], 1, createSeasonState(roleId || role?.id)?.currentSeason),
    temperature: "cool",
    travelSetback: 0,
    pendingTravelSetback: 0,
    routeConstraints: [],
    routePlan: null,
    rationPlan: {
      mode: "normal",
      shortRationStreak: 0,
      lastDecisionDay: 0,
    },
    resourcePressure: {
      fuel: 0,
      food: 0,
      equipment: 0,
    },

    // Party
    crew: crew || generateCrew(5, "field"),
    resources: createFieldResources(),
    professional: createProfessionalComplianceState(roleId || role?.id, area || effectiveAreaId),

    discoveryTags: [],
    roadAssets: {
      byBlock: {},
      observations: []
    },

    // State flags
    isComplete: false,
    isGameOver: false,
    gameOverReason: null,

    // History
    log: [],
    decisions: [],
  };

  return options.scale === "campaign" ? applyCampaignScale(journey, "field") : journey;
}

function scaleBlocksForShifts(blocks = []) {
  return blocks.map((block, index) => {
    const scaled = Math.round(block.distance * FIELD_DISTANCE_SCALE * 10) / 10;
    return {
      ...block,
      // The crew starts at the first camp; there is no inbound leg to travel.
      distance: index === 0 ? 0 : Math.max(0.5, scaled),
    };
  });
}

/**
 * Create initial desk journey state
 */
export function createDeskJourney(options = {}) {
  const { roleId, areaId, companyName, crewName, crew, role, area } = options;
  const effectiveAreaId = areaId || area?.id;
  const targetPermits = 10;
  const submittedPermits = 8;
  const backlogPermits = Math.max(0, targetPermits - submittedPermits);

  return {
    journeyType: "desk",
    companyName: companyName || crewName || "Unnamed Team",
    roleId: roleId || role?.id,
    areaId: effectiveAreaId,
    role,
    area,
    professional: createProfessionalComplianceState(roleId || role?.id, area || effectiveAreaId),

    // Progress
    scrutiny: 32,
    day: 1,
    deadline: 30,
    currentPhase: "planning",

    // Permit pipeline
    permits: {
      target: targetPermits,
      submitted: submittedPermits,
      backlog: backlogPermits,
      inReview: 0,
      needsRevision: 0,
      approved: 0,
      rejected: 0,
    },

    // Stakeholders
    stakeholders: {
      ministry: { mood: 50, meetings: 0 },
      nations: { mood: 50, meetings: 0 },
      community: { mood: 50, meetings: 0 },
    },

    // Party
    crew: crew || generateCrew(5, "desk"),
    resources: createDeskResources(),
    discoveryTags: [],

    // Daily time tracking
    actionsRemaining: ACTIONS_PER_DAY,

    // State flags
    isComplete: false,
    isGameOver: false,
    gameOverReason: null,

    // History
    log: [],
    decisions: [],
  };
}

/**
 * Creates a manager mode journey
 * @param {Object} options - Setup options
 * @returns {Object} Manager journey state
 */
export function createManagerJourney(options = {}) {
  const baseDesk = createDeskResources(options.difficulty);
  const baseField = createFieldResources(options.difficulty);
  const effectiveRoleId = options.roleId || options.role?.id || "manager";

  const journey = {
    ...options,
    journeyType: "manager",
    companyName: options.companyName || options.crewName || "Corporate Operations",
    roleId: effectiveRoleId,
    areaId: options.areaId || options.area?.id,
    scrutiny: 36,
    day: 1,
    metrics: {
      progress: 50,
      forestHealth: 50,
      relationships: 50,
      compliance: 50,
      budget: 50,
      reputation: 50,
    },
    resources: {
      ...baseDesk,
      ...baseField,
      // Opening treasury. The year is run on a monthly ledger (js/modes/manager.js):
      // delivered m³ × (log price − stumpage − logging/haul) less head-office
      // overhead and certification costs. The cushion covers spring breakup,
      // when deliveries fall to a third of plan and the overhead does not.
      budget: MANAGER_TREASURY,
      // Below the 100-point ceiling so the meter can actually move both ways;
      // starting pinned at max made it read as dead UI for a whole term.
      politicalCapital: 65,
    },
    professional: createProfessionalComplianceState(
      effectiveRoleId,
      options.area || options.areaId || null,
    ),
    discoveryTags: [],
    flags: {},
    certifications: [],
    // The operating posture the woodlands team runs the year on. Kept under
    // the legacy `ceo` key because the debrief and reaction decks read the
    // name and decision_making_style off it.
    ceo: null,
    // The operating year's ledger. AAC and cut control are annual; the plan
    // spreads it across twelve months with a seasonal delivery curve.
    ledger: {
      aac: MANAGER_AAC,
      monthlyPlan: Math.round(MANAGER_AAC / 12),
      deliveredYtd: 0,
      logPrice: 105,
      stumpage: 27,
      loggingHaul: 62,
      overhead: MANAGER_MONTHLY_OVERHEAD,
      startTreasury: MANAGER_TREASURY,
      curtailmentFactor: 1,
      bonusVolume: 0,
      costShiftPerM3: 0,
      months: [],
      cutControl: null,
    },
    // The term runs as 12 monthly board periods rather than 100 daily turns:
    // each period is one strategic decision plus its fallout, with quarterly
    // board reviews. ~16 meaningful decisions instead of a 100-turn grind.
    deadline: 12,
    history: [],

    // The GM's executive team: CFO, Woodlands Manager, Chief Forester (RPF),
    // Indigenous Relations Lead, HSE Manager. They act as reporters for the
    // operational escalations that reach the GM's desk.
    crew: options.crew || generateCrew(5, "field", {
      roles: MANAGER_EXECUTIVE_ROLES,
      essentialIds: MANAGER_ESSENTIAL_ROLE_IDS,
    }),

    // State flags
    isComplete: false,
    isGameOver: false,
    gameOverReason: null,

    // History
    log: [],
    decisions: [],
  };

  return options.scale === "campaign" ? applyCampaignScale(journey, "manager") : journey;
}
