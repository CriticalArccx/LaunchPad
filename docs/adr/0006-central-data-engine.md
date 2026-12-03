# 0006: One central data engine for every site's Sheet data

Date: 2026-12-01   Status: Proposed

## Context

Each site has a Google Sheet with its own copy of an Apps Script (about 3,000 lines).
The script:

- fetches CxAlloy data (projects, equipment, attributes, checklists, tests, issues,
  people, status settings) into raw "API data" tabs;
- works out the Equipment Tracker rows (gate and support checklists per level, overall
  L2/L3/L4 status from the Phase Rules, issues) and the Dashboard data (issues,
  checklists, tests, equipment, aging, levels);
- answers about a dozen actions the browser calls directly (readiness lookups,
  attributes and photo OCR, phase rules, power-flow status, access emails).

A GitHub Action (`sync/sync-equipment-data.mjs`, every 30 minutes) copies the results
into `launchpad_equipment_tracker_data` and `launchpad_dashboard_data`.

Every change has to be pasted into every site's script and redeployed, so the sites
drift apart: the same logic exists in several versions, a site's project ID is written
into about ten places, and one site's copy even writes to another site's table. The
calculations also depend on settings kept by hand in each Sheet (Asset Matrix,
Checklist Type Mapping, status lists, Phase Rules, Duration, area prefix), which drift
the same way. A copy of one site's script with its API credentials was found in this
public repo (ARC-548).

## Update 2026-12-02: first step is a central Apps Script

The product owner chose to start with one central Apps Script, in a "LaunchPad Engine"
Google Sheet, instead of the Node job in Actions. It computes the Equipment Tracker
results for every listed site and writes them back to each site's Sheet, with the same
`off` / `shadow` / `live` switch per site, kept on the Engine Sheet's Sites tab.

- The code lives in this repo, in `apps-script/central-engine/Engine.gs`, and is changed
  by PR. The Engine Sheet holds the only deployed copy.
- It needs no secrets.
- Sites keep their own CxAlloy fetch, their `doGet` and their settings tabs for now, so
  LaunchPad and the sync job need no change.
- The Run Log tab is append-only.

Engine 3.0 (same day) settles the split:

- **Engine computes only.** It does not call CxAlloy. Each site's API data Sheet keeps
  its own CxAlloy fetch, API keys, area handling and settings tabs.
- **What it computes.** It reads those tabs and works out:
  - the Equipment Status Tracker (Output, Open Counts, LP_Data, which also feeds
    Schedule readiness and Power Flow);
  - the Equipment Tracker data and the Dashboard data LaunchPad reads (ports of the
    site's `doGet` and `buildDashboardJson_`), as JSON tabs in the site Sheet.
- **Site switch-over.** A live site drops `generateChecklistMatrix` and adds the shared
  `SiteReader.gs` to its script, which serves those tabs from the same web app URL.
  LaunchPad and the sync job need no change.
- **CxAlloy instance.** Each site names its project and instance (google.cxalloy.com or
  tq.cxalloy.com), used only for links and the Dashboard's project.

The rest of this ADR (Supabase output table, settings in LaunchPad, CxAlloy fetch in one
place) still describes
where this is heading. Whether the engine later moves from Apps
Script to Actions is decided then. Setup steps are in `apps-script/central-engine/README.md`.

## Decision

- **One engine, in this repo.** The CxAlloy fetch and every calculation move into
  `engine/` (Node), reviewed in PRs and released with LaunchPad. It runs in GitHub
  Actions next to the existing sync jobs. Sites hold data only; their scripts stop
  doing calculations.
- **Site registry.** `launchpad_projects` gains the site's Sheet ID, CxAlloy project ID
  and `data_engine`: `legacy` (today's per-site script), `shadow` (the engine runs and
  is compared, the app still reads the legacy data) or `central` (the app reads the
  engine's data). A platform owner switches each site in Settings, one at a time, as
  with shared dropdowns (ADR 0002). Switching back to `legacy` is always possible.
- **Output in the shape of the card screens.** For each site and module (equipment,
  dashboard, tests, issues, checklists, ...) the engine produces a summary (the numbers
  on the cards) and the records behind them. It writes these:
  - back to the site's Sheet, as output tabs, for people who work in the Sheet;
  - into Supabase, in one table, `launchpad_site_data` (one current row per site and
    module, with the engine version and sync time), which replaces
    `launchpad_equipment_tracker_data` and `launchpad_dashboard_data` once every site
    is switched.
- **Settings move to LaunchPad.** The hand-kept Sheet settings move into Supabase,
  edited on the Settings page, seeded once from each site's Sheet. The Sheet stops being
  the system of record for them; CxAlloy stays the system of record for Cx work.
- **Secrets stay in GitHub Actions.** The engine reads and writes Sheets with one Google
  service account, shared as an editor on each site's Sheet, and calls CxAlloy with
  credentials held as Actions secrets. Nothing secret is written into a Sheet, a script
  or the browser. `SUPABASE_SERVICE_KEY` stays in Actions only.
- **A run log.** Every engine run adds a row to `launchpad_engine_runs` (site, module,
  row counts, differences from legacy while in shadow, errors). Rows are never changed.
  Settings shows the last runs for each site.
- **The Schedule is unchanged.** It keeps its own table, for speed.

## Alternatives rejected

- **One central Apps Script** looping over the site Sheets. One copy of the code, but it
  lives outside the repo with no review, runs in 6-minute slices, and its owner account
  needs edit access to every site.
- **An Apps Script library** referenced by each site. Each site still pins a version and
  must be redeployed for every change, so drift continues in a smaller form.
- **Keeping settings in each Sheet.** Less migration, but settings keep drifting between
  sites and LaunchPad can only show them read-only.

## Consequences

- New Actions secrets: the Google service account and the CxAlloy credentials. Each
  site's Sheet must be shared with the service account before it can go to `shadow`.
- `launchpad_site_data` is a current-state cache, like the two tables it replaces;
  history stays in the weekly checklist snapshots and the run log.
- The browser's direct calls to each site's script keep working until each is moved to
  Supabase or the engine in a later change; until then a switched site still needs its
  script deployed for those actions.
- Phases: (1) output shapes from a sample API data sheet; (2) engine for Equipment and
  Dashboard, shadow mode on the pilot site, MSA3A; (3) LaunchPad reads `launchpad_site_data`
  for central sites; (4) settings in LaunchPad; (5) CxAlloy fetch in the engine;
  (6) move the remaining browser actions and retire per-site scripts.

Jira: ARC-549
