# LaunchPad central engine (Apps Script)

One copy of the Equipment Tracker calculations for every site (ARC-549, ADR 0006).
It runs in one "LaunchPad Engine" Google Sheet. Every 30 minutes it opens each
site's API data Sheet, reads the raw CxAlloy tabs and the site's settings tabs,
works out the results, and writes them back to that site's Sheet. Sites are
switched over one at a time.

What stays the same for now:

- Each site's own script still fetches CxAlloy data into its raw tabs
  (Checklists, Tests, Issues, Equipment, ...).
- Each site's `doGet` still serves the data to LaunchPad and to the GitHub sync
  job. It reads the `Output` tab, so LaunchPad needs no change.
- The settings tabs stay in each site's Sheet: Settings, Asset Matrix,
  Checklist Type Mapping, Phase Rules, Phase Rules LP and Duration.

What moves to the engine: the `generateChecklistMatrix` calculations, which
write the Output, Open Counts and LP_Data tabs. The engine also writes a new
LP Summary tab with the numbers behind the Equipment cards.

## Before you start: the owner account

The engine runs as the Google account that owns the Engine Sheet, and it can
only open site Sheets that account can edit. Use a shared company account
(not a personal one), so the engine keeps running when people change roles.
The engine needs no CxAlloy keys or other secrets.

## 1. Create the Engine Sheet (once)

1. Signed in as the owner account, create a new Google Sheet named
   **LaunchPad Engine**.
2. Open **Extensions > Apps Script**. Name the project **LaunchPad Engine**.
3. Delete the starter code in `Code.gs` and paste in all of
   [`Engine.gs`](Engine.gs) from this folder. Save.
4. Reload the Sheet. A **LaunchPad Engine** menu appears.
5. Click **LaunchPad Engine > Set up tabs**. Google asks you to approve access:
   choose the owner account and allow it. The engine needs access to
   spreadsheets and to run on a timer.
6. Check that two tabs now exist:
   - **Sites**, with columns: Site key, Sheet ID, Mode, Notes, Last run, Last result.
   - **Run Log**, where each run adds a row. Never edit or delete its rows.

## 2. Add a site (MSA3A first)

1. Open the site's API data Sheet. Click **Share** and add the owner account
   as an **Editor**.
2. Copy the Sheet's link.
3. On the Engine's **Sites** tab, add a row:
   - **Site key**: `MSA3A`, the same key as in LaunchPad.
   - **Sheet ID**: paste the link (the engine takes the ID from it).
   - **Mode**: `shadow`.
4. Select that row, then click **LaunchPad Engine > Run selected site now**.
   It should report `OK` and how many rows differ.

The engine needs these tabs in the site Sheet:

- Required: Settings (or Setup Page), Checklists, Phase Rules, Phase Rules LP
  and Asset Matrix.
- Read when present: Tests, Issues, Equipment, Duration and
  Checklist Type Mapping.

If a required tab is missing, Last result says which one.

## 3. Shadow mode: check the results

In `shadow` mode the engine writes its own tabs in the site Sheet and leaves
the site's tabs alone:

| Site tab (LaunchPad reads it) | Engine tab (shadow) |
|---|---|
| Output | Engine Output |
| Open Counts | Engine Open Counts |
| LP_Data | Engine LP_Data |
| (new) | Engine LP Summary |

Each run compares the two sets of tabs and writes the number of rows that
differ to Last result and to the Run Log.

- **0 rows differ:** the engine matches the site script.
- **Some rows differ:** usually the site's own matrix last ran on older data.
  Run the site's `generateChecklistMatrix` by hand, then run the engine for
  that site again. If rows still differ, the site's script has drifted from
  the shared code. Compare the two tabs row by row before going live.

## 4. Turn on the schedule (once)

Click **LaunchPad Engine > Turn on schedule**. This runs every site in
`shadow` or `live` every 30 minutes.

- A run stops starting new sites after about 4.5 minutes, because Apps Script
  stops every run at 6 minutes. The next run carries on from the next site.
- **Turn off schedule** stops it.
- `off` sites are skipped.

## 5. Go live for a site

Once a site has shown 0 differences for a few days:

1. In the site Sheet, open **Extensions > Apps Script > Triggers** (the clock
   icon). Delete the time-driven trigger for `generateChecklistMatrix`.
   Otherwise two writers fight over the same tabs.
2. On the Engine's Sites tab, set the site's Mode to `live`.
3. Click **Run selected site now**. It now writes Output, Open Counts, LP_Data
   and LP Summary directly.
4. Open the site in LaunchPad and check the Equipment Tracker. It updates
   within 30 minutes, after the next GitHub sync run.
5. Optional: delete the leftover Engine Output, Engine Open Counts,
   Engine LP_Data and Engine LP Summary tabs in the site Sheet.

To switch back, set Mode to `off` and put the site's `generateChecklistMatrix`
trigger back.

## Changing the calculations

1. Change `Engine.gs` in this repo, in a PR, and raise `ENGINE_VERSION`.
2. After the PR merges, paste the new `Engine.gs` into the Engine Sheet's
   script. That is the only copy to update.

The Run Log records the engine version for every run. Do not change the
calculations inside a site's own script any more.

## Next steps (not done yet)

- Dashboard data (`getDashboardData`) is still built by each site's `doGet`.
  Move it into the engine as another output tab.
- Move the CxAlloy fetch into the engine, with one set of API keys in the
  Engine script's Script Properties, never in code. After that, the site
  scripts only serve data.
- Move the settings tabs into LaunchPad Settings (Supabase), seeded from each
  site's Sheet.
