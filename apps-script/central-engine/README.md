# LaunchPad central engine (Apps Script)

One copy of the computations on CxAlloy data for every site (ARC-549, ADR 0006).
It runs in one "LaunchPad Engine" Google Sheet.

**The engine does not call CxAlloy.** Each site's API data Sheet keeps pulling
its own CxAlloy data with its own script, as it does today: equipment,
checklists, tests, issues, attributes, people and areas. The engine reads that
data and does the computations. Every 15 minutes, for each site, it:

1. **Works out the Equipment Status Tracker** into the Output, Open Counts and
   LP_Data tabs. LP_Data also feeds the Schedule's readiness lookups and Power
   Flow's level colours. The tracker's own lines go in the **LP_EST_Data** tab
   (ARC-694), laid out like LP_Data.
2. **Builds the data LaunchPad reads:**
   - the Equipment Tracker data, in the **LP Equipment Data** tab;
   - the Dashboard data, in the **LP Dashboard Data** tab;
   - the numbers behind the cards, in the **LP Summary** tab.

The results are written back into the site's own Sheet. The Schedule is not
part of this; it has its own table.

Files:

- [`Engine.gs`](Engine.gs) goes in the Engine Sheet's script.
- [`SiteReader.gs`](SiteReader.gs) goes in each site's script when that site
  goes live.
- New sites are built with two generic files (ARC-778); setup is at the top
  of each:
  - [`../CxAlloyFetch.gs`](../CxAlloyFetch.gs): the CxAlloy fetch. Keys,
    project and host (google / tq) in Script properties, area handling, and
    an Asset Matrix on/off switch (`USE_ASSET_MATRIX`). It replaces a site's
    own `fetchAndUpdate...` functions.
  - [`../SiteWebApp.gs`](../SiteWebApp.gs): the site's `doGet` and `doPost`,
    every action LaunchPad calls, with the engine reader (the same functions
    as `SiteReader.gs`) built in and called first. A site with it needs
    neither `SiteReader.gs` nor the `lpEngineServe_` line. Its keys (Vision,
    optional Supabase scan log) are Script properties too. The one write back
    to CxAlloy (asset attributes) is in `CxAlloyFetch.gs`.

  Neither computes anything the engine computes.

## What stays in each site's Sheet

| Stays in the site Sheet and script | Moves to the engine |
|---|---|
| CxAlloy fetch (`fetchAndUpdate...`, or [`CxAlloyFetch.gs`](../CxAlloyFetch.gs)) and its triggers | `generateChecklistMatrix` (Output, Open Counts, LP_Data) |
| CxAlloy API keys (Script properties with `CxAlloyFetch.gs`) | Equipment Tracker data (`doGet` with no action) |
| Area handling (`ifareaserved` and so on); areas stay as the Sheet has them | Dashboard data (`getDashboardData`) |
| Settings tabs: Settings, Asset Matrix, Checklist Type Mapping, Phase Rules, Duration | Status lists, Schedule phase rules and durations: kept in LaunchPad, read by the engine (Phase Rules LP and Duration are only fallbacks) |
| `buildChecklistTypeMapping` | |
| Other LaunchPad actions: readiness, Power Flow status, attributes, people, photos, emails | |

## Before you start

**Owner account:** use a shared company Google account, not a personal one.
The engine runs as this account and can only open Sheets it can edit. It
needs no CxAlloy keys or other secrets.

**How the pieces fit:** each site's Google Sheet only takes in the
CxAlloy API data (its own fetch script). The settings are kept in LaunchPad
(Supabase). The engine reads the settings from LaunchPad and the API data
from the site Sheet, works out the results and writes them back to the
site Sheet's result tabs. Settings read from LaunchPad so far:

| Setting | Edited in LaunchPad | Used for | Site Sheet tab used when LaunchPad has none |
|---|---|---|---|
| Status lists (ARC-632) | Settings > Schedule > Open item rules & checklist types | open / complete counts, gating issues | Settings |
| Open item rules (ARC-680) | Settings > Schedule > Phase rules | LP_Data (the Schedule's Status column), for each level (Level 2/3/4) that has rules | Schedule phase rules, below |
| Checklist types (ARC-665, ARC-680) | Settings > Schedule > Open item rules & checklist types > Checklist types | which checklists are a level's Gate (Tag) or Support in the Open item rules | LaunchPad's built-in rule ("Tag" or "Gate" in the type name) |
| Schedule phase rules (ARC-633) | Schedule config > Phase rules (no longer edited, ARC-670) | LP_Data for a level with no Open item rules | Phase Rules LP |
| Gate / Support switches (ARC-665) | Settings > Schedule > Open item rules & checklist types > Checklist types | which Gate / Support columns the Equipment Tracker shows | Settings (L2 Gate ... L4 Support) |
| Durations (ARC-658) | Settings > Schedule > Durations | LP_Data (the Duration on Schedule lines, "4 hours") | Duration |
| Equipment Status Tracker phase rules (ARC-691) | Settings > Equipment Status Tracker > Phase rules | the tracker's L2 / L3 / L4 Overall Status, for each level (Level 2/3/4) that has rules | Phase Rules |

The checklist types (Asset Matrix, when the Sheet has one: see section 2) and the other Settings tab values are
still read from the site Sheet, and so are the Equipment Tracker's own Phase
Rules for a level with no rules in LaunchPad. Durations need `sync/schedule_durations.sql` run once.

**Activities not named Level 2/3/4 (ARC-717).** A project whose Schedule
activities have their own names (for example "Installation Verification"
and "Functional Performance Test") keeps its Open item rules under those
names. For Level N the engine uses the rules' activity named "Level N",
else the first one listed as equivalent to Level N in Settings > Schedule >
Equivalent activities. The Schedule page reads LP_Data's Level lines for
those activities through the same list. The Run Log shows which was used:
"Open item rules for Level 2 (as Installation Verification), ...". The
tracker's phase rules are matched the same way.

**Schedule status from the Open item rules (ARC-680).** For each level that
has an activity in **Settings > Schedule > Phase rules** ("Level 2",
"Level 3" or "Level 4"), the engine follows the same branch LaunchPad
follows, on the same CxAlloy data (the Dashboard data it builds), and
writes LP_Data's Status from the result:

| Branch result | LP_Data Status |
|---|---|
| Open item | `L2 Open:` (+ the branch's text, if any), then one bullet line per kind of item its listed conditions found (ARC-681), for example:<br>`L2 Open:`<br>`• Checklists: 8728, 8729`<br>`• Issues: ISS-1`<br>`• Tamper seals: TS-9`<br>Checklists by CxAlloy number, tests and issues by name, seals by seal number. With nothing listed (every condition set not to list), the branch's text or the conditions' wording, as before. |
| Warning | `L2 Ready - Warning: ` + the branch's text, else what its listed conditions found (`L2 Support checklists: 3 open \| Gating Issues: 1 open`) |
| Info | `L2 Ready: ` + the same |
| Text (ARC-684) | Exactly the branch's text, nothing added (`{n}`, `{1}` ... filled in), for example `Waiting on vendor (2 items)`. Empty text: `No Rule Matched / N/A`. LaunchPad counts the line as open only when the text shows as a red Status badge |
| Ready | `L2 Ready` |
| Complete | `L2 Completed` |
| No branch holds, or the asset isn't in the CxAlloy data | `No Rule Matched / N/A` (LaunchPad shows Ready) |

A level with no activity in the Open item rules keeps the Schedule phase
rules status. The Phase Rules LP results are still worked out for every
level, because a level's "previous status" condition reads them. When a
rule has a tamper seal condition, the engine reads the project's seal log
from LaunchPad (`<table prefix>Assets`, read only) and the Run Log says how
many seals it read (ARC-681). The Run Log's **Data read** ends with "Schedule status: Open item
rules for Level 2; Phase Rules LP for Level 3, Level 4" or similar.

**Equipment Status Tracker status from LaunchPad (ARC-691).** The tracker's
phase rules can be kept in LaunchPad too: the same kind of rule tree as the
Open item rules, saved with them in `readiness_rules` (as `est.tree`, one
activity per level: "Level 2", "Level 3", "Level 4"), and edited in
**Settings > Equipment Status Tracker > Phase rules** (with a button that
copies the Schedule's Level 2/3/4 rules in). For each level that has rules
there, the engine works out the tracker's Overall Status the same way as
LP_Data's above (same wording, same CxAlloy data, checklist types and
status lists) instead of from the Phase Rules tab, and the next level's
"previous status" condition reads that result. A branch's status badge
(ARC-693: one of the design system's StatusBadge states, Draft, Not started,
In progress, Partial, Success, Failure, Closed or Removed) goes into the
tracker data as `L2 Overall Status_Badge`, and the tracker shows the status
as that badge. Rules saved with a colour (ARC-687) send the nearest badge;
engine 3.11/3.12 data with `L2 Overall Status_Color` still reads the same
way. A level with no rules
there keeps the Phase Rules tab, as before. The Run Log's **Data read**
says which was used ("Equipment Tracker status: LaunchPad phase rules for
Level 2; Phase Rules tab for Level 3, Level 4"). In shadow mode, the matrix
tab then differs from the live one for those levels, as expected.

**Equipment Status Tracker lines (ARC-694).** The engine also writes the
tracker's statuses as lines, the way LP_Data holds the Schedule's: the
**LP_EST_Data** tab, one line per asset per level, for the same assets as
LP_Data.

| Column | What it holds |
| --- | --- |
| Phase | Level 2, Level 3 or Level 4 |
| Asset | the asset |
| Status | the level's Overall Status, as in the Output tab (a link to the asset in CxAlloy) |
| Duration | the asset type's hours for the level, as in LP_Data |
| Rules | where the status came from: "LaunchPad phase rules" or "Phase Rules tab" |

A site's own script doesn't make this tab, so shadow mode writes **Engine
LP_EST_Data** and doesn't compare it. Nothing reads the tab yet: getting
it into LaunchPad (Supabase) through the sync job is still to do.

**Level 4 is tests (ARC-698).** Open item rule checks for Level 4 read the
project's CxAlloy tests (the site's Tests tab), not checklists. A test's
Open or Complete comes from the tracker config's `testOpenStatuses` and
`testClosedStatuses`, edited in **Settings > Schedule > Open item rules &
checklist types > Test statuses** (which starts from the site Sheet's Test
Open / Complete Statuses); a status in neither list counts as Open. A test
with no level in its name is a Level 4 test. Rules saved with an L4
checklist check read as an L4 test check (Open as Open, Ready to walk and
Closed as Complete). The tracker's Level 4 open counts use LaunchPad's
Test Open list when it has one, else the Settings tab's.

**L4 Gate and Support tests by keyword (ARC-701).** Tests have no checklist
type, so an L4 test check's Gate or Support comes from words in the test's
title: the tracker config's `testTypeKeywords` (`l4Gate`, `l4Supp`), edited
in **Settings > Schedule > Open item rules & checklist types > Level 4 tests:
Gate and Support**. A test is Gate when its title contains a Gate keyword and
L4 Gate is on (`showL4Gate`); Support when it contains a Support keyword, or,
with no Support keywords, when it isn't Gate. Case is ignored. An L4 Gate or
Support checklist check saved before keeps its Gate or Support as a test
check. The Checklist types card no longer has L4 columns; types saved there
are kept under Other. The tracker's own L4 gate columns still come from the
site Sheet's Asset Matrix and are unchanged.

**Phase status conditions (ARC-682).** An Open item rules condition can test
another phase's result for the same asset, for example "IF Level 2 status is
Complete" on Level 3. That phase's result comes from its own Open item rules
(Ready, Complete, Open item, Warning, Info), the same in LaunchPad and the
engine. "No rule matched" covers a phase with no Open item rules (its Phase
Rules LP status isn't read for this), an asset none of its branches match,
and phases that read each other in a loop.

The Status column's colour comes from **Status badges** (Schedule
settings): the first badge rule with a keyword in the text wins. Check the
new wording against those keywords; for example a keyword "2" matches every
"L2 ..." status, and "ready" matches "ready to walk" in an open item.

**Status lists from LaunchPad (ARC-632):** which checklist statuses are
Open / Ready to walk / Closed, which issue statuses are Open / Closed and
which issue priorities are Gating / Non-gating are set in LaunchPad
(**Settings > Schedule > Open item rules & checklist types**). The engine reads them from Supabase
for each site. In the Engine's Apps Script, open **Project Settings >
Script Properties** and add:

| Property | Value |
|---|---|
| `SUPABASE_URL` | LaunchPad's Supabase URL (`SUPABASE_URL` in `index.html`) |
| `SUPABASE_ANON_KEY` | LaunchPad's public anon key (`SUPABASE_KEY` in `index.html`) |

Use only the public anon key, never the service key. The engine only reads.
Without these properties, or if a site has no lists saved in LaunchPad, the
site Sheet's Settings tab lists are used, as before. The same applies to
the Schedule phase rules (`launchpad_schedule_config.phase_rules`, added by
`sync/schedule_phase_rules.sql`). The Run Log's **Data read** column ends
with which lists and which phase rules were used.

The anon key can't read `launchpad_equipment_tracker_config` (where the
status lists and checklist types are kept). Run
`sync/engine_tracker_settings.sql` once: it adds a read-only function,
`lp_engine_tracker_settings`, that returns only those settings for one
project. Until it is run, the Run Log says "none saved in LaunchPad, or not
readable: run sync/engine_tracker_settings.sql", the Equipment Tracker
results use the site Sheet's Settings tab lists, and the Open item rules
use LaunchPad's built-in lists and checklist types (so they can differ
from what LaunchPad shows).

## 1. Create the Engine Sheet (once)

1. Signed in as the owner account, create a Google Sheet named **LaunchPad Engine**.
2. Open **Extensions > Apps Script** and name the project **LaunchPad Engine**.
3. Replace the code in `Code.gs` with all of [`Engine.gs`](Engine.gs), then save.
4. Reload the Sheet. A **LaunchPad Engine** menu appears.
5. Click **LaunchPad Engine > Set up tabs** and approve the access Google asks for.
   This creates two tabs:
   - **Sites:** Site key, Sheet ID, Mode, Notes, Last run, Last result,
     CxAlloy project ID, CxAlloy instance.
   - **Run Log:** each run adds a row here. Never edit or delete its rows.
   - **Shadow Diff:** each cell where a shadow run differs from the site's
     own results (see section 3). Never edit or delete its rows either.

   An Engine Sheet set up before engine 3.6.0: click **Set up tabs** again
   to add the Shadow Diff tab (it is also added on the first shadow run).

## 2. Add a site (MSA3A first)

1. Open the site's API data Sheet. Click **Share** and add the owner account
   as an **Editor**.
2. On the Engine's **Sites** tab, add a row:

   | Column | What to enter |
   |---|---|
   | Site key | `MSA3A` (the same key as in LaunchPad) |
   | Sheet ID | the site Sheet's link |
   | Mode | `shadow` |
   | CxAlloy project ID | the number from the site's CxAlloy project link (`.../project/45/...` is 45) |
   | CxAlloy instance | `google` if the site's CxAlloy link starts with google.cxalloy.com, `tq` for tq.cxalloy.com; blank means `google` |

   The project ID and instance are only used to build CxAlloy links and to pick
   the right project for the Dashboard. A value that isn't `google` or `tq`
   stops the site with an error, and nothing is written.
3. Select the row and click **LaunchPad Engine > Run selected site now**.

The engine needs these tabs in the site Sheet:

- **Required:** Settings (or Setup Page) and Checklists.
- **Read when present:** Equipment, Tests, Issues, Attributes, Projects,
  Duration, Asset Matrix, Checklist Type Mapping, Phase Rules and Phase
  Rules LP. Without the Phase Rules tabs (ARC-717), a level with no rules
  gets "No Rule Matched / N/A" (LaunchPad shows Ready), and
  the Run Log's "Data read" names those levels.

**Without an Asset Matrix (ARC-711).** With an Asset Matrix that lists
assets, the tracker covers only those assets, with the matrix's checklist
types per level. With no Asset Matrix tab, or one with no assets in it,
every asset with checklists, tests or issues is covered, and each level has
one Gate and one Support group (`L2 Gate CL 1`, `L2 Support CL 1`, ...),
which the tracker shows as Gate CL and Support columns:

- A checklist's level comes from its type name (`L2 ...`, `Level 2 ...`),
  else its template (`L2` / `L3` in the name; an `i2` template is skipped),
  else its name. Only Level 2 and 3 checklists are used; Level 4 is tests.
- It is Gate when its type is one of the Gate checklist types in LaunchPad
  (Settings > Schedule > Open item rules & checklist types > Checklist
  types), or, with none set there, when its type name has "Tag" or "Gate"
  in it; and that level's Gate switch is on. Otherwise it is Support.
- Tests are Level 4, Gate or Support by the L4 test keywords (ARC-701).

## 2b. Example: STY4 (the STY4A API Database Sheet)

STY4's Sheet already has every tab the engine needs (Settings, Checklists,
Issues, Equipment, Phase Rules, Phase Rules LP, Asset Matrix, Checklist
Type Mapping). Its Tests tab is empty, which is fine.

1. **Once for all sites:** run `sync/schedule_phase_rules.sql` and
   `sync/engine_tracker_settings.sql` in Supabase, and set the Engine's two
   Script Properties (above).
2. **Status lists:** in LaunchPad, open STY4, then **Settings > Schedule >
   Phase rules**. With nothing saved yet, the lists are read from the
   Sheet's Settings tab. Check them, then **Save phase rules**:
   - STY4's Sheet has no "Checklist Cx Complete Statuses" list, so its
     complete status shows under **Ready to walk**. Move it to **Closed** if
     it means Cx complete.
   - Gating and Non-gating should hold STY4's own priority names.
3. **Schedule status:** the engine uses the **Open item rules**
   (Settings > Schedule > Phase rules) for each level that has them,
   with the checklist types from **Open item rules & checklist types > Checklist types**. Check
   the Level 2 rules there. For levels without Open item rules, the engine
   uses the Schedule phase rules saved earlier in LaunchPad, else the
   Sheet's **Phase Rules LP** tab, so check that tab too.
4. **Add STY4 to the Sites tab:** Site key `STY4` (LaunchPad's project key),
   the STY4A API Database link as Sheet ID, Mode `shadow`, and its CxAlloy
   project ID and instance. Share the Sheet with the owner account as an
   Editor.
5. **Durations (optional):** STY4's Duration tab is empty, so its
   Schedule lines get no duration today. To add some, open **Settings >
   Schedule > Durations**, enter hours per asset type and **Save
   durations**. With none saved, the engine keeps using the (empty) tab.
6. **Run selected site now.** The Run Log's **Data read** should end with
   "Status lists: LaunchPad", "Schedule phase rules: …", "Durations: …"
   (LaunchPad, or site Sheet if none saved) and "Schedule status: Open item
   rules for Level 2; Phase Rules LP for Level 3, Level 4".
7. Compare in shadow mode (next section), then go live (section 5).

## 3. Shadow mode: check before switching

In `shadow` mode the engine changes nothing that LaunchPad reads. It writes
its results to **Engine ...** tabs in the site Sheet:

- Engine Output
- Engine Open Counts
- Engine LP_Data
- Engine LP_EST_Data (not compared: the site's own script doesn't make it)
- Engine LP Equipment Data
- Engine LP Dashboard Data
- Engine LP Summary

Then it reports how many rows of Output, Open Counts and LP_Data differ from
the site's own. The Run Log's **Data read** column shows how many rows it read
from each of the site's data tabs.

**Shadow Diff tab (ARC-679).** Each difference is also listed, cell by cell,
on the Engine Sheet's **Shadow Diff** tab, for review and comparison:

| Column | What it holds |
|---|---|
| Run time, Site key, Engine version | which run |
| Tab | Output, Open Counts or LP_Data |
| Row key | the asset (Output, Open Counts) or phase and asset (LP_Data) |
| Column | the column that differs; "(row only in the site)" or "(row only in the engine)" for a missing row; "(header row)" when the columns differ |
| Site value / Engine value | what each shows |

- **Run selected site now** always adds that run's rows.
- The 15-minute timer adds rows only when the differences changed since the
  site's last logged run, so the tab doesn't fill with repeats.
- A run with no differences adds one "No differences" row.
- At most 2,000 rows per site per run; a last row says how many more there were.
- The tab only ever gains rows. To review one run, filter on Run time and Site
  key, or use **File > Download** for a copy.

What to look for:

- **Rows different from site: 0** (once LaunchPad's settings match the
  Sheet's tabs; a setting changed only in LaunchPad shows up as a difference
  until the site is live). The site's own matrix runs at the end of
  its CxAlloy fetch, so its results can be a little older than the engine's.
  If rows differ, run the site's `generateChecklistMatrix` by hand, then run
  the engine for that site again. Differences that remain mean the site's
  script has drifted from the shared code.

**Open item rules in shadow mode (ARC-680):** for a level with Open item
rules, the engine's LP_Data Status comes from those rules, while the site's
own LP_Data still comes from its Phase Rules LP tab. Those LP_Data rows
are expected to differ: the Shadow Diff tab lists them side by side
(Site value = Phase Rules LP, Engine value = Open item rules), which is the
comparison to review before going live. Output and Open Counts should
still match.

**Show the engine's tracker output in LaunchPad (ARC-692).** A project's
Equipment Status Tracker can show the engine's results while the site is
still in shadow mode (or once it is live), per project, without changing
what the site serves:

1. Run `sync/equipment_engine_data.sql` in Supabase once (all projects).
2. In the site's Apps Script, add [`SiteReader.gs`](SiteReader.gs) and the
   `lpEngineServe_` line at the top of `doGet` (a site with
   [`SiteWebApp.gs`](../SiteWebApp.gs) has both already), then redeploy the web app
   with a new version (step 5, parts 2 and 4). In shadow mode this changes
   nothing the site already serves: there is no "LP Equipment Data" tab
   yet, so the site's own code still answers. It only adds
   `?action=getEngineEquipmentData`, which serves the newer of
   **Engine LP Equipment Data** and **LP Equipment Data**.
3. In LaunchPad, **Settings > Equipment Status Tracker > Status source**:
   pick **Engine**. From the next sync (every 30 minutes), the sync job also
   reads that action for this project into `launchpad_equipment_tracker_data`
   (`engine_*` columns, beside the live data, never replacing it), and the
   tracker shows it, marked "Engine output". Until it has synced, the
   tracker shows the Sheet's own data with a note. Pick **Live** to switch
   back at any time.

The sync job's log says "engine output: synced N row(s)" for the project, or
why not (for example, the site didn't return engine data because the
`lpEngineServe_` line is missing). That doesn't fail the run. The Dashboard
and Power Flow still read the live data.

## 4. Turn on the schedule (once)

Click **LaunchPad Engine > Turn on schedule**.

- Every site in `shadow` or `live` runs every 15 minutes, so the results are
  never more than 15 minutes behind the site's latest CxAlloy fetch.
- No new site is started after 4 minutes of a run, so each run stays inside
  Apps Script's 6-minute limit. The next run carries on from the next site.

## 5. Go live for a site

Do this once a site has shown 0 differences for a few days. The site keeps
fetching CxAlloy; only its computations stop.

1. **Stop the site's own matrix.** In the site's Apps Script:
   - Delete the line `generateChecklistMatrix();` at the end of
     `fetchAndUpdateCxAlloyData()`.
   - In **Triggers** (the clock icon), delete any time-driven trigger that runs
     `generateChecklistMatrix` on its own.
   - Leave the fetch triggers alone.
2. **Add the reader.**
   1. Click **+ > Script** and name the file `SiteReader`. Skip parts 1 to 3
      if the site has [`SiteWebApp.gs`](../SiteWebApp.gs): it already
      includes the reader and calls it.
   2. Paste in [`SiteReader.gs`](SiteReader.gs).
   3. Add this line as the first line inside the site's `doGet(e)`:

      ```js
      var fromEngine = lpEngineServe_(e); if (fromEngine) return fromEngine;
      ```

   4. Save.
3. **Switch the site to live** on the Engine's Sites tab, then click
   **Run selected site now**. The engine now writes Output, Open Counts,
   LP_Data, LP_EST_Data, LP Equipment Data, LP Dashboard Data and LP Summary.
4. **Redeploy the site's web app.** Go to **Deploy > Manage deployments >
   Edit (pencil) > Version: New version > Deploy**. Keep the same deployment,
   so the URL LaunchPad uses doesn't change.
5. **Check LaunchPad.** Open the site's Equipment Tracker and Dashboard. They
   update after the next GitHub sync, within 30 minutes.

   **Run Log errors that keep the last good data (ARC-707).** These runs
   don't rebuild LP Equipment Data or LP Dashboard Data, so GitHub keeps
   importing the last good copies:
   - **"The site's data tabs changed while the engine read them"**: the
     site's CxAlloy fetch was writing at the same time. Nothing was
     written. The next run normally works; or click **Run selected site
     now** once the fetch has finished.
   - **"read back N of M rows"**: a read straight after the write came back
     short. Run the site again.
   - **"doesn't show what the engine wrote … another script wrote it"**: the
     site's own `generateChecklistMatrix` is still running and overwriting
     Output, Open Counts and LP_Data, which is where the Schedule's statuses
     come from. Remove it (part 1 above), then run the site again.
   - **"While writing the 'LP Dashboard Data' tab: Service Spreadsheets
     timed out … (tried 4 times)"** (ARC-717): the Sheet was busy four
     times in a row, 10, 30 and 60 seconds apart. Usually something else
     was writing it: the site's own CxAlloy fetch, or a second engine run.
     **Run selected site now** waits for a scheduled run to finish (it says
     so if one is going), so two engine runs no longer overlap. If it keeps
     happening, run the site between the site's fetches. LP Equipment Data and LP Dashboard Data are built in a
     tab named "<name> (new)" and only swapped in once complete, so the old
     tab is kept and LaunchPad goes on reading it. The "(new)" tab left
     behind is reused on the next run. Run the site again.
6. **Schedule status from the engine (ARC-706).** Run `sync/schedule_status_source.sql` (if not run yet) and `sync/lp_status.sql`
   in Supabase once (all projects). Then in LaunchPad, **Settings > Schedule >
   Status source**, pick **Engine**. From the next sync, the sync job reads
   the site's LP_Data through `?action=getLpStatus` (SiteReader.gs, part 2)
   into `launchpad_lp_status`. The Schedule's Status column and open/ready
   then come from those rows, with each status linked to its CxAlloy
   equipment page. Until the first sync, the Status column is blank. The
   sync job's log says "Schedule status: synced N LP_Data row(s)" for the project, or why
   not. If a sync fails or returns no rows, the last good copy is kept. Pick
   **Live** to go back to the site's own per-line lookup.
7. **Optional:** delete the leftover **Engine ...** tabs in the site Sheet.

**To switch back:**

1. Set Mode to `off`.
2. Put the `generateChecklistMatrix();` line (and any trigger) back.
3. Remove the `lpEngineServe_` line and redeploy.

## Changing anything

1. Change `Engine.gs` (or `SiteReader.gs`) in a PR and raise `ENGINE_VERSION`.
   A change to `SiteReader.gs` goes into the engine reader section at the
   bottom of [`SiteWebApp.gs`](../SiteWebApp.gs) too, in the same PR, so
   the two stay identical.
   In shadow mode, a site whose LaunchPad status lists differ from its Sheet's
   Settings tab shows rows different from the site tabs: that is expected.
2. After it merges, paste `Engine.gs` into the Engine Sheet's script. That's
   the only copy of the computations.

The Run Log records the engine version on every run. Don't change the
computations inside a site's own script any more.
