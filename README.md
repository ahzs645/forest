# BC Forestry Trail

One terminal-styled forestry game set across British Columbia — from the
northern Interior to the coast and southern wetbelt — with one content library
(`js/data/`), one TUI-style screen composition (a mission dashboard pane plus
a narrative content pane and option menus), and one entry point
(`index.html`). Three renderers, switchable in Settings: **Classic** (DOM
terminal with character-drawn pane frames), **ASCII Grid** (`js/gridview/` —
the whole screen painted as a character cell buffer on canvas, ascii-anim
style, with the DOM running invisibly as the source of truth), and
**Modern** (card layout). Themes: TUI-dark (default), green phosphor, amber
CRT, and ice, plus a scanline toggle. See
[`docs/unified_campaign.md`](docs/unified_campaign.md) for how the frontends
were unified.

## The modes (all on the landing hub)

### Campaign — "A Year in the District" (the flagship)

One year, one operating area, four seasons, four hats. Each season opens with
a strategy briefing, plays a condensed Oregon Trail-style deployment — spring
silviculture program, summer recon traverse, fall planning file, winter
permitting push — then closes with a season review where the year's five
meters (progress, forest health, relationships, compliance, budget) absorb
what the deployment actually did, consequences and ecology drift included.
At the year-end review, return to the district office or continue into another
spring. Inspected blocks, gear, trust and a share of last year's results carry
forward. If the weakest inspected block scored below 90%, it comes back for
gap planting next spring. The campaign autosaves at day and season boundaries.

**The district in Campaign and Expedition.** Open **Map** in the field or
**Work** at a desk. Check a site, then pick one optional promise under
**Crew**. Progress earns a star. Keeping a promise also earns a star and
trust. A missed promise costs trust and lowers morale or adds stress. At
trust 2 you can book a relief shift in **Gear**. You can keep up to eight
stars for upgrades and relief. Each extra star restores one hectare of
habitat. In Campaign, every five hectares restored this year add one point
to next spring's forest health, up to five points.

### Expedition (single deployment)

The classic full-length run of any one journey. Pick a forester role, an
operating area, and a difficulty, then shepherd a season-long expedition:
travel, supplies, crew health and morale, field/desk events with
consequences, milestones, and an interactive final debrief with persistent
career records (saved in your browser).

**One action a day.** A day is a single substantive decision — travel a leg,
ground-truth a block, run a stakeholder session, answer the reviewer — plus
whatever the day sends your way. Reference look-ups (the area map, the
briefing, the file you already wrote) are free and leave the day unspent. The
contract lives in [`js/journey/dayPlan.js`](js/journey/dayPlan.js); the
deployments are sized against it with `npm run sim:expeditions`.

**Five roles, five distinct journeys:**

- **Strategic Planner** — phase-gated FSP and Forest Operations Map planning against the District Manager's decision deadline.
- **Permitting Specialist** — a permit pipeline sim: drafting → submission → referral clock → district decision → issued.
- **Recon Crew Lead** — block-to-block layout and recon traverse with pace, rations, camps, and crew welfare.
- **Silviculture Supervisor** — contractor management across planting, brushing, and surveys.
- **General Manager** — woodlands mode: hire a woods manager, chase SFI/FSC certification, hold cut control and the books.

### Seasonal Strategy (quick-play)

The four-season strategy game (seasonal metrics engine, `js/engine/` +
`tui/controller.js`) rendered in the same terminal via
`js/game/seasonalAdapter.js`. Each season you complete role duties and react
to contextual issues; five shared metrics track the year.

Fully tap-playable on mobile. Everything is buttons; keyboard shortcuts
([C]ampaign, [S]tatus, [G]lossary, [P] Intel, number keys for choices) are
accelerators, not requirements. Fully client-side, hosted on GitHub Pages
without a backend.

## Frontend status matrix

| Entry point | Tech | Status |
|---|---|---|
| `index.html` (campaign + expedition + seasonal) | Vanilla JS + DOM terminal | **Primary — the one site** |
| `tui.html` | Redirects to `/?mode=seasonal`; `?classic=1` loads the old React view, `?mode=crisis-command` the crisis deep-link | Transitional |
| `cli-game.tsx` (`npm run play`) | @opentui/react + Bun, seasonal only | Experimental (frozen) |
| `scripts/run-seasonal-sims.mjs` (`npm run sim:seasonal`) | Headless seasonal balance harness driving the real `TuiGameController` | **Primary tooling** |
| `scripts/simulate-expeditions.mjs` (`npm run sim:expeditions`) | Headless expedition balance harness | **Primary tooling** |
| ~~`cli-game.js` (blessed)~~ | — | Removed |

## Local development

```bash
npm install
npm run dev            # then open / for expedition mode, /tui.html for the seasonal TUI
npm test               # unit tests (node --test)
npm run test:e2e       # Playwright end-to-end suite
npm run lint:seasonal  # structural lint of seasonal content (also gated in npm test)
```

## Balance simulation

The seasonal game can be run headlessly across many seeds, roles, areas, and
strategies. The harness drives the same `TuiGameController` the browser uses
(via `js/engine/simulate.js`) with a seeded RNG, so every run is reproducible.

```bash
npm run sim:seasonal -- --runs 100 --strategy balanced
npm run sim:seasonal -- --role planner --area fraser-plateau --runs 500
npm run sim:seasonal -- --json > /tmp/runs.json   # full matrix as JSON
```

Strategies: `cautious`, `balanced`, `aggressive`, `random`, `greedy`,
`weakest-metric`, `role-optimal`. Without `--json`, a markdown + JSON balance
report is written to `reports/balance/` (mean ending tier per strategy, role ×
area difficulty, consequence firing rates, most frequent issues).

The expedition modes have their own harness. It drives the real day-runners
(`js/modes/*.js`) with a competent-player policy per role and reports how long
a deployment takes and how often it lands — this is what sized the
deployments for one-action days.

```bash
npm run sim:expeditions                      # all roles, full length
npm run sim:expeditions -- --scale campaign  # campaign-season deployments
npm run sim:expeditions -- --role recon --runs 12 --verbose
```

Production builds use the `/forest/` base path for GitHub Pages
(`VITE_BASE_PATH=/ npm run build` for a root-path build). Every push to `main`
deploys via `.github/workflows/pages.yml`, which gates on the unit test suite.

## Content layout

Game content lives under `js/data/` (roles, operating areas, events, issues,
glossary) with JSON payloads in `js/data/json/`. The nine BC operating areas — six
across the northern Interior plus Vancouver Island Coast, the Kootenay Wetbelt, and
the Okanagan/Shuswap Drybelt — carry real BEC zones, dominant species, and landscape
tags that drive event selection.

To refresh the real-data planning block snapshot from BC OpenMaps:

```bash
node scripts/generate-planning-block-options.mjs
```

## Roadmap

See [`docs/future_state_roadmap.md`](docs/future_state_roadmap.md) for the sequenced
plan toward the full Oregon Trail-style experience (animated travel, illustrated event
vignettes, Braille area maps), and [`docs/future_directions.md`](docs/future_directions.md)
for the broader idea backlog.
