# LaunchPad central engine (Apps Script)

One copy of all the CxAlloy work for every site (ARC-549, ADR 0006). It runs in
one "LaunchPad Engine" Google Sheet. Every 30 minutes, for each site, it:

1. **Fetches CxAlloy:** the site's projects, equipment, attributes, checklist
   templates, checklists, tests, issues, people and status settings. These go
   into the site Sheet's raw tabs, with the same tab names and columns as
   today. New checklist templates are added to Checklist Type Mapping.
   **Areas are not worked out by the engine.** Each asset keeps the area it
   already has in the site Sheet's Equipment tab (see "Areas" below).
2. **Works out the Equipment Tracker:** the Output, Open Counts and LP_Data tabs.
3. **Builds the data LaunchPad reads:**
   - the Equipment Tracker data, in the **LP Equipment Data** tab;
   - the Dashboard data, in the **LP Dashboard Data** tab;
   - the numbers behind the cards, in the **LP Summary** tab.

The Schedule is not part of this; it has its own table.

Files:

- [`Engine.gs`](Engine.gs) goes in the Engine Sheet's script.
- [`SiteReader.gs`](SiteReader.gs) goes in each site's script when that site
  goes live.

Each site's script keeps answering LaunchPad's other requests, such as
readiness, attributes, photos, people and phase rules. Those read the raw
tabs, which the engine keeps fresh.

## Before you start

- **Owner account:** use a shared company Google account, not a personal one.
  The engine runs as this account and can only open Sheets it can edit.
- **CxAlloy API keys:** CxAlloy has two separate instances,
  **google.cxalloy.com** and **tq.cxalloy.com**. You need an API identifier and
  secret for each instance that any site uses. The engine keeps them in Script
  Properties, never in code or in a Sheet. Use new keys: the old ones were
  exposed (ARC-548) and must be rotated anyway.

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
6. Click **LaunchPad Engine > Set CxAlloy API keys**.
   1. Type `google`.
   2. Paste that instance's identifier, then its secret.
   3. Do it again with `tq` and the tq keys.
7. Click **LaunchPad Engine > Test CxAlloy connection**. It lists each
   instance and how many projects its keys can see.

If you set the Engine Sheet up with version 1, paste in the new `Engine.gs`
and click **Set up tabs** again. It adds the new columns and keeps your rows.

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
   | CxAlloy instance | `google` if the site's CxAlloy link starts with google.cxalloy.com, `tq` if it starts with tq.cxalloy.com. Blank means `google`. |

   Project IDs are only unique within one instance, so make sure the
   instance is right. A value that isn't `google` or `tq` stops the site with
   an error, and nothing is written.

   If you leave **CxAlloy project ID** blank, the engine skips the fetch and
   only does the calculations from the site's own raw tabs.
3. Select the row and click **LaunchPad Engine > Run selected site now**.

## 3. Shadow mode: check before switching

In `shadow` mode the engine changes nothing that LaunchPad reads. The Run
Log's **CxAlloy fetch** column starts with the instance it called
(google.cxalloy.com or tq.cxalloy.com). Every CxAlloy link the engine builds
uses that instance.

- It fetches CxAlloy but **does not write** the raw tabs. The Run Log's
  **CxAlloy fetch** column compares what it fetched with the site's tabs:
  row counts and whether the columns match. It also says how many assets kept
  their area from the site Sheet.
- It writes its results to **Engine ...** tabs: Engine Output, Engine Open
  Counts, Engine LP_Data, Engine LP Equipment Data, Engine LP Dashboard Data
  and Engine LP Summary.
- It reports how many rows of Output, Open Counts and LP_Data differ from the
  site's own.

What to look for:

- **Rows differ: 0.** If not, run the site's own matrix
  (`generateChecklistMatrix`), then run the engine for that site again.
  Differences that remain mean the site's script has drifted from the shared
  code.
- **Row counts close to the site's.** They can be a little different, because
  the site last fetched up to 30 minutes earlier.
- **No "columns differ".**

## Areas

The engine never works out an asset's area. Each fetch reads the area
columns (`area` and/or `space`) from the site Sheet's current Equipment tab
and gives every asset the value it already has there. It matches assets by
`equipment_id`, or by name if the ID isn't found. So areas stay exactly as
the site Sheet has them.

- **New assets:** an asset that's new in CxAlloy keeps CxAlloy's `space` value
  until someone sets its area in the site Sheet. The Run Log lists these
  assets ("new asset(s) without one yet").
- **Changing an area:** edit it in the site Sheet's Equipment tab. The next run
  keeps the edit.
- **The site's own area scripts:** `ifareaserved`, `moveColumnData` and
  `combineColumnsWithPrefix` are not part of the engine. Stop their triggers
  with the others when the site goes live; the areas they already wrote stay.

## 4. Turn on the schedule (once)

Click **LaunchPad Engine > Turn on schedule**.

- Every site in `shadow` or `live` runs every 30 minutes.
- No new site is started after 3 minutes of a run, so each run stays inside
  Apps Script's 6-minute limit. The next run carries on from the next site.
- If one CxAlloy request fails, that site's tabs are left as they were and the
  Run Log shows the error.

## 5. Go live for a site

Do this once a site has shown 0 differences and matching counts for a few days.

1. **Stop the site's own jobs.** In the site Sheet, open **Extensions > Apps
   Script > Triggers** (the clock icon). Delete every time-driven trigger that
   runs a fetch (`fetchAndUpdate...`) or `generateChecklistMatrix`.
2. **Add the reader.**
   1. In the site's Apps Script, click **+ > Script** and name the file
      `SiteReader`.
   2. Paste in [`SiteReader.gs`](SiteReader.gs).
   3. Add this line as the first line inside the site's `doGet(e)`:

      ```js
      var fromEngine = lpEngineServe_(e); if (fromEngine) return fromEngine;
      ```

   4. Save.
3. **Switch the site to live** on the Engine's Sites tab, then click
   **Run selected site now**. The engine now writes the raw tabs, Output,
   Open Counts, LP_Data, LP Equipment Data, LP Dashboard Data and LP Summary.
4. **Redeploy the site's web app.** Go to **Deploy > Manage deployments >
   Edit (pencil) > Version: New version > Deploy**. Keep the same deployment,
   so the URL LaunchPad uses doesn't change.
5. **Check LaunchPad.** Open the site's Equipment Tracker and Dashboard. They
   update after the next GitHub sync, within 30 minutes.
6. **Optional:** delete the leftover **Engine ...** tabs in the site Sheet.

**To switch back:**

1. Set Mode to `off`.
2. Put the site's triggers back.
3. Remove the `lpEngineServe_` line and redeploy.

## Changing anything

1. Change `Engine.gs` (or `SiteReader.gs`) in a PR and raise `ENGINE_VERSION`.
2. After it merges, paste `Engine.gs` into the Engine Sheet's script. That's the
   only copy. `SiteReader.gs` is the same at every site and rarely changes.

The Run Log records the engine version on every run. Don't change the
calculations or the fetch inside a site's own script any more.

## Not in the engine yet

- **Settings tabs:** Settings, Asset Matrix, Checklist Type Mapping,
  Phase Rules and Duration stay in each site Sheet for now. Moving them into
  LaunchPad Settings is a later step (ADR 0006).
- **Other site actions:** photo OCR (which still has its own Vision key in each
  site's script), attribute saving, access emails and the other browser
  actions still run in each site's script.
