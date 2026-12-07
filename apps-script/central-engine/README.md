# LaunchPad central engine (Apps Script)

One copy of the computations on CxAlloy data for every site (ARC-549, ADR 0006).
It runs in one "LaunchPad Engine" Google Sheet.

**The engine does not call CxAlloy.** Each site's API data Sheet keeps pulling
its own CxAlloy data with its own script, as it does today: equipment,
checklists, tests, issues, attributes, people and areas. The engine reads that
data and does the computations. Every 15 minutes, for each site, it:

1. **Works out the Equipment Status Tracker** into the Output, Open Counts and
   LP_Data tabs. LP_Data also feeds the Schedule's readiness lookups and Power
   Flow's level colours.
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

## What stays in each site's Sheet

| Stays in the site Sheet and script | Moves to the engine |
|---|---|
| CxAlloy fetch (`fetchAndUpdate...`) and its triggers | `generateChecklistMatrix` (Output, Open Counts, LP_Data) |
| CxAlloy API keys | Equipment Tracker data (`doGet` with no action) |
| Area handling (`ifareaserved` and so on); areas stay as the Sheet has them | Dashboard data (`getDashboardData`) |
| Settings tabs: Settings, Asset Matrix, Checklist Type Mapping, Phase Rules, Duration | |
| `buildChecklistTypeMapping` | |
| Other LaunchPad actions: readiness, Power Flow status, attributes, people, photos, emails | |

## Before you start

**Owner account:** use a shared company Google account, not a personal one.
The engine runs as this account and can only open Sheets it can edit. It
needs no CxAlloy keys or other secrets.

**Status lists from LaunchPad (ARC-632):** which checklist statuses are
Open / Ready to walk / Closed, which issue statuses are Open / Closed and
which issue priorities are Gating / Non-gating are set in LaunchPad
(**Settings > Schedule > Phase rules**). The engine reads them from Supabase
for each site. In the Engine's Apps Script, open **Project Settings >
Script Properties** and add:

| Property | Value |
|---|---|
| `SUPABASE_URL` | LaunchPad's Supabase URL (`SUPABASE_URL` in `index.html`) |
| `SUPABASE_ANON_KEY` | LaunchPad's public anon key (`SUPABASE_KEY` in `index.html`) |

Use only the public anon key, never the service key. The engine only reads.
Without these properties, or if a site has no lists saved in LaunchPad, the
site Sheet's Settings tab lists are used, as before. The Run Log's
**Data read** column ends with which lists were used. If it says
"LaunchPad read failed: HTTP 401" or the lists come back empty, the table's
row-level security doesn't let the anon key read it; ask an admin to add a
read policy for `launchpad_equipment_tracker_config`.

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

- **Required:** Settings (or Setup Page), Checklists, Phase Rules,
  Phase Rules LP and Asset Matrix.
- **Read when present:** Equipment, Tests, Issues, Attributes, Projects,
  Duration and Checklist Type Mapping.

## 3. Shadow mode: check before switching

In `shadow` mode the engine changes nothing that LaunchPad reads. It writes
its results to **Engine ...** tabs in the site Sheet:

- Engine Output
- Engine Open Counts
- Engine LP_Data
- Engine LP Equipment Data
- Engine LP Dashboard Data
- Engine LP Summary

Then it reports how many rows of Output, Open Counts and LP_Data differ from
the site's own. The Run Log's **Data read** column shows how many rows it read
from each of the site's data tabs.

What to look for:

- **Rows different from site: 0.** The site's own matrix runs at the end of
  its CxAlloy fetch, so its results can be a little older than the engine's.
  If rows differ, run the site's `generateChecklistMatrix` by hand, then run
  the engine for that site again. Differences that remain mean the site's
  script has drifted from the shared code.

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
   1. Click **+ > Script** and name the file `SiteReader`.
   2. Paste in [`SiteReader.gs`](SiteReader.gs).
   3. Add this line as the first line inside the site's `doGet(e)`:

      ```js
      var fromEngine = lpEngineServe_(e); if (fromEngine) return fromEngine;
      ```

   4. Save.
3. **Switch the site to live** on the Engine's Sites tab, then click
   **Run selected site now**. The engine now writes Output, Open Counts,
   LP_Data, LP Equipment Data, LP Dashboard Data and LP Summary.
4. **Redeploy the site's web app.** Go to **Deploy > Manage deployments >
   Edit (pencil) > Version: New version > Deploy**. Keep the same deployment,
   so the URL LaunchPad uses doesn't change.
5. **Check LaunchPad.** Open the site's Equipment Tracker and Dashboard. They
   update after the next GitHub sync, within 30 minutes.
6. **Optional:** delete the leftover **Engine ...** tabs in the site Sheet.

**To switch back:**

1. Set Mode to `off`.
2. Put the `generateChecklistMatrix();` line (and any trigger) back.
3. Remove the `lpEngineServe_` line and redeploy.

## Changing anything

1. Change `Engine.gs` (or `SiteReader.gs`) in a PR and raise `ENGINE_VERSION`.
   In shadow mode, a site whose LaunchPad status lists differ from its Sheet's
   Settings tab shows rows different from the site tabs: that is expected.
2. After it merges, paste `Engine.gs` into the Engine Sheet's script. That's
   the only copy of the computations.

The Run Log records the engine version on every run. Don't change the
computations inside a site's own script any more.
