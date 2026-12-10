# ArcLab redesign: The Bridge, Dashboard, Feedback, Power Flow, Settings, Trainings

Source: the "LaunchPad — ArcLab redesign" design canvas
(https://claude.ai/artifact/BBJM4MfhUEZhsarcnNEWn3), canvas version
1796083323-0d31: the Bridge, Dashboard, Feedback, PowerFlow, Settings and
Trainings artboards, plus the help panel that appears on every artboard.
The shell, Schedule, sign-in, picker, Equipment, Tamper Seals and Seal Form
stages are described in `docs/design/redesign-shell/README.md` and the PR.

## How these screens are built
Each screen is a script that draws the canvas layout from real data, plus a
CSS file scoped to the screen. They load at the end of `index.html`, after
the Schedule scripts, and hook into the shell through `updatePageBand`,
`schedBandActions` and `switchMainView`.

| Screen | Script | CSS | Data (read) |
|---|---|---|---|
| The Bridge | `bridge-ui.js` | `css/launchpad-equipment.css` | the existing `<bridge-view>` element's plan, critical path and milestones, plus each line's Result from `{prefix}BackEndData` |
| Dashboard | `dashboard-ui.js` | `css/launchpad-dashboard.css` | `launchpad_dashboard_data`, `launchpad_checklist_snapshots` |
| Feedback | `feedback-ui.js` | `css/launchpad-feedback.css` | `launchpad_feedback`, `launchpad_feedback_status`, `launchpad_feedback_votes` |
| Power Flow | `powerflow-ui.js` | `css/launchpad-equipment.css` | the existing `<powerflow-view>` element's model (import, decisions, tracker rows, LP status, seals, schedule) |
| Settings | `settings-page.js` | `css/launchpad-settings.css` | `launchpad_schedule_config.readiness_rules`, `launchpad_equipment_tracker_data.phase_rules` |
| Trainings and help | `trainings-ui.js` | `css/launchpad-trainings.css` | `launchpad_trainings` |

Where a screen needs to change data owned by another system, or uses an
older tool that still works, that tool stays reachable from the page band
("classic" mode) rather than being rebuilt: The Bridge "Planning tools",
Power Flow "Setup and match-up". (The Dashboard's "Classic dashboard" was
removed in the second review.)

## SQL to run (Supabase SQL editor, once each)
- `sync/readiness_rules.sql`: adds `readiness_rules` to
  `launchpad_schedule_config` (Schedule open item rules, Settings).
- `sync/feedback_redesign.sql`: Feedback's Cx phase, asset, impact and
  recommendation fields, plus append-only status and vote tables. Feedback
  still lists and sends without it.
- `sync/trainings.sql`: the trainings table, seeded with the Scribes from
  the old help windows. Also sets up the platform owners list and
  `lp_is_platform_owner()` the same way `sync/new_project.sql` does, so it
  doesn't depend on that script. The help panel shows the same Scribes until
  it is run.
- `sync/trainings_guides.sql`: the ARC-480 guides (built in until it is run).

## Deviations (flag to Arc Lab)

### The Bridge
- **Editing is in the new screen** (2026-12-02, replacing "Planning tools"),
  with everything the old planner could do: Edit plan (viewers can't edit);
  add, edit and delete activities; bulk add (assets × activities) and
  import pasted sheet rows; drag a bar to move it (Ctrl/Cmd-click several
  to move them together; Day 1 of a multi-day activity moves the whole
  activity); drag a bar's edges to change its length; drag its dot to
  another bar to link them; click a link, or the ✕ on a predecessor, to
  remove it; Optimize; Publish to Schedule / Discard; Timeline range and
  Critical path only in Filters; milestones add, edit and remove; the
  line's Schedule history. Saving goes through the old planner's own data
  layer, so drafts, cascading successors and publishing work as before.
  The canvas only draws Add activity; the rest follows the redesign's
  patterns (edit bar, drawer forms). The old Completion Plan report is a
  "Report" choice in Export (one section per contractor). Not carried
  over: the separate Excel export (CSV opens in Excel) and row-height
  dragging (it wasn't saved before either).
- **No BR- item numbers.** Pull plan activities have no reference numbers,
  so the asset tag is shown where the canvas shows the item number.
- **Status.** Done / In progress come from the line's Schedule Result,
  Ready / Blocked from the open item rules, Superseded when the activity was
  replaced; otherwise Planned.
- **Milestones view** needs milestones turned on for the project (Settings,
  The Bridge); otherwise it says so.

### Dashboard
- **Export is CSV or PDF.** It uses the shared export panel and its
  options follow the tab (2026-12-02): each tab picks its columns and what
  to include (Issue tracking: statuses and a creation-date range;
  Checklists: levels; Functional tests: results; Equipment: statuses;
  Overview: sections), with or without the dashboard filters.
- **"All …" record lists are tables only** (no card view), and the All
  checklists table has no checklist number (the synced rows have none).
- **No advance actions** (close issue, verify, record pass) in the record
  panel: those records live in CxAlloy.
- **Overview cards for The Bridge and Tamper Seals** show numbers once those
  screens have loaded in the session; until then they link to them.
- **Plotly is no longer loaded** on the Dashboard.

### Feedback
- **No Calendar view** (product owner, 2026-12-02): Cards and List only.
- **No "Type" field.** The canvas form has no bug/idea/question choice; new
  posts are saved as type "Other". Older posts keep their type.
- **Status** is set by the project's admins from the post's panel (the
  canvas "Mark planned" action becomes a status picker).

### Power Flow
- **Read-only screen.** Importing a drawing, the match-up rules and
  decisions stay in "Setup and match-up" (admins). The Match-up tab lists
  every tag and links to the tools; "Accept suggestion" is done there.
- **Diagram tiers** are worked out from each tag's fed-from chain, one
  column per source path. Assets with no source path get their own column.
- **"Needs a match-up decision"** counts include assets that are in the
  asset list but on no drawing.

### Settings
- **A page inside the app**, opened from the nav's Settings button, not a
  separate page with "Back to LaunchPad". Every signed-in user can open it;
  non-admins see Appearance and the open item rules read-only; phase rules
  are shown to admins only (2026-12-02).
- **Equipment phase rules are edited like the Schedule's (ARC-691, product
  owner 2026-12-10).** Settings > Equipment Status Tracker > Phase rules uses
  the Schedule's rule editor for Level 2 / 3 / 4 (same checklist types, issue
  types and status groups), with "Copy from Schedule phase rules" and a
  preview worked out on a real asset. The central engine uses them for the
  tracker's Overall Status, level by level; a level with no rules there keeps
  the project Sheet's Phase Rules tab, still shown read-only below (folded).
  The branch colour colours the status in the tracker; there is no icon
  choice there.
- **Schedule config sections live in Settings (ARC-688, product owner
  2026-12-10).** Columns, Dropdown lists, Equivalent activities, Reschedule
  triggers, Included & blackout days and Status refresh are one Settings >
  Schedule > General section (admins, ARC-690), a card each, saved together
  with "Save schedule settings".
  The Schedule's popup keeps Change column widths (dragged on the Schedule),
  the navigation menu, The Bridge features, and the old Phase rules and
  Status badges until the new rules replace them.
- **Explicit Save.** Rule edits are saved with "Save rules"; "Reset to
  example rules" became "Discard changes".
- **Extra sections in the left nav** (product owner decisions): Manage
  access and Asset attributes, Dropdown lists and Modules (open the existing
  windows), and "Module settings" for each module's own settings.
- **Rules format.** `readiness_rules` is saved as
  `{ version: 2, tree, types, status }`; projects with the older
  `{ activity: [checks] }` rules keep working and are shown as trees.

### Product owner review (2026-12-01)
- **Dark mode covers the whole screen**, not just the header and nav
  (`css/launchpad-dark.css`). This replaces the earlier header-and-nav-only
  choice.
- **Header:** larger project and CriticalArc logos, "LaunchPad" in green,
  and no project code or name beside it (the project logo names the site).
  The header is 80px tall.
- **Schedule list** runs the full width of the card; status text wraps
  inside its badge.
- **Asset panel** lists checklists by number (from the Equipment Tracker
  rows; the CxAlloy summary has no numbers).
- **Equipment Checklists tiles** show the checklist number on top and the
  status below, without brackets.

### Product owner review, second round (2026-12-01)
- **Schedule weeks are calendar weeks.** "1 week" is the current week,
  Monday to Sunday, and "3 weeks" is this week and the next two; neither
  moves with the day. "Lines this period" and the other stat cards count
  the same week and show its dates.
- **Ready by default.** A line shows Ready when no rule applies to its
  activity, or its asset isn't in the CxAlloy data. Only rules that find
  open items make a line not Ready (Schedule, Present, The Bridge).
- **Frozen bars** on every module are pinned flush to the top of the
  scrolling area with a solid background (light and dark).
- **Filters on every module.** Equipment's toolbar has a Filters button
  whose panel has a filter for each column (status, area, description,
  building phase, L2/L3/L4 overall status, issues, next activity) plus
  Incomplete only. The Bridge, Tamper Seals and Power Flow panels gain
  column filters too.
- **Gating Issues and Non-Gating Issues.** The rule editor's item list has
  "Gating Issues" and "Non-Gating Issues" in place of Issue plus a
  severity (saved the same way, so older rules still work). Equipment and
  the Dashboard count Gating and Non-Gating Issues instead of "high
  priority".
- **The Bridge** shows the Schedule / Milestones switch only when
  milestones are turned on in Settings.
- **Tamper Seals:** "Log seals" shows only for Critical Arc staff (a
  signed-in @criticalarccx.com email); "Seal tools" is gone. Admins still
  reach the seal settings from Settings. This hides the button; it is not a
  database permission.
- **Seal Form dark mode.** In LaunchPad it follows Dark mode; the public
  form follows the device setting and has a Dark mode / Light mode button.
- **Schedule Result and the stat cards agree.** Each line is counted by the
  badge its Result shows (the Status badges rules in Settings): green
  Complete, yellow In progress, red Failed, blue Partial. A Result with no
  badge counts by its Status. The cards update after every save.
- **The project picker is always the first page** after sign-in, including
  for people with no project memberships who were only in CASB's old editor
  list (they used to be taken straight into CASB; CASB is now a card).
- **The Bridge Gantt dates** are spaced to the width of the timeline: a
  label every 1, 2 or 4 weeks, or every 1–6 months on long plans, redrawn
  on resize. Milestone labels that would overlap go on separate lines, and
  one near the right edge sits left of its diamond.
- **PDF export** on Equipment, The Bridge, Tamper Seals, Power Flow and the
  Dashboard: a print view of the chosen rows and columns, saved from the
  browser's print dialog (as the Schedule's PDF). Landscape when there are
  more than six columns; the Dashboard Overview has a heading per section.
  Equipment's Export now opens the same panel.
- **Header:** "LaunchPad" is centred in the header and larger (28px); on
  phones it stays beside the logo.
- **No settings buttons inside modules.** Equipment's "System config" button
  is gone; module settings open only from the Settings page.
- **Dashboard:** no "Classic dashboard" button; Refresh data and the data
  date sit in the filter bar.

### Equipment
- **A filter for every column** (2026-12-02): Asset, Description, Location,
  Status, L2, L3, L4, Open CHK, Gating Issues, Non-Gating Issues, Next
  activity, plus Building phase. Each is a searchable list that can pick
  several values (so any set of assets or locations), with a count beside
  each value. The Area column is called Location throughout.

### Tamper Seals
- **The seal log has the existing log's columns** (2026-12-02): Asset Name,
  Location, Sub Area, Seal #, Inspection Date, Signoff, Inspection Notes,
  Status, Break Date, Responsible Party, Break Reason, following each
  project's saved column names, order and hidden columns (Seal tracker
  settings). Export uses the existing log's CSV headers and order (Area,
  Asset, Sub Area, Seal #, Inspection Date, Signoff, Inspection Notes,
  Status, Break Date, Responsible Party, Break Reason).

### Trainings and help
- **One help button.** The four hard-coded help windows (sign-in, Schedule,
  Equipment, Dashboard) are replaced by one panel driven by the trainings
  list.
- **Who can edit trainings:** LaunchPad platform owners
  (`launchpad_platform_owners`), not project admins.
- **Audiences.** "Critical Arc staff" means a signed-in
  `@criticalarccx.com` email; "Editors and admins" and "Admins only" use
  the person's role on the open project.
- **Re-ordering** is with up/down buttons (the canvas also shows a drag
  grip); each move saves new versions of the rows whose order changed.
- **Docked panel** sits over the right of the page and can be resized; the
  page underneath stays usable.

### Canvas 1796130077-6475 (2026-12-01)
Compared every artboard with the version these screens were built from.
Schedule and Equipment are unchanged.
- **The Bridge, Tamper Seals, Power Flow:** filters move into a Filters
  panel opened from the toolbar (count badge, Clear all). The Bridge's
  Schedule / Milestones switch moves into the toolbar. Tamper Seals'
  "Duplicates only" counts as a filter. Power Flow's panel holds Cx level,
  Section and "Colour by"; Match-up gets a Decision filter.
- **Export** on these screens opens a panel with a date range (All dates,
  Next 7 days, Next 3 weeks, Last 30 days, Custom), rows and columns
  (`lp-export.js`). CSV or PDF (added 2026-12-02). Power Flow has no
  dates, so no range. Tamper Seals gains an Export button (by inspection
  date).
- **Seal Form:** the "Seal Form preview" note with a QR code button is back
  above the form, and the QR code window follows the canvas (base URL, code,
  link, Download, Copy link, Close). The page band no longer has its own QR
  button.
- **Dashboard:** see the Dashboard notes above (filter bar, equal-height
  overview cards).

### Old vs new data review (2026-12-02)

A read-only comparison of the current UI and this one, run on the same production data, found these issues. All are fixed on this branch.

- **Schedule:**
  - **Problem:** Add line, Batch add and bulk move/duplicate reserved a row before saving, so they skipped the ARC-550 slot check.
  - **Fix:** they now check the slot like every other save. A bulk move keeps the original line if no line is free, and links The Bridge to the line's real slot.
- **The Bridge:**
  - **Problem:** after a tab switch, the screen kept showing the destroyed `<bridge-view>`.
  - **Fix:** it now reconnects to the new one.
  - **Problem:** the activity form had no Area field, and editing an activity replaced a hand-set area.
  - **Fix:** the Area field is back. It follows the asset until someone types an area.
  - **Problem:** a save the database refused still showed "saved".
  - **Fix:** it now shows an error, and a failed delete stops.
  - **New:** leaving The Bridge with unpublished new activities asks first.
- **Feedback:**
  - **Problem:** Edit and Archive followed the first version's sender.
  - **Fix:** they follow the current version's sender, as the database rule does.
  - **Problem:** an edit replaced a hand-written title.
  - **Fix:** an edit keeps it.
  - **Problem:** status and vote rows weren't checked against the post's project.
  - **Fix:** `sync/feedback_redesign.sql` now requires the post to be in the same project.
  - **Current UI:** editing feedback there kept none of these fields. A separate PR to `main` fixes that.
- **Equipment:**
  - **Problem:** gate and support labels weren't worked out per level. A Tag site's Tag checklists were counted as supports, and older sites' Support columns weren't read.
  - **Fix:** they are worked out per level from the checklist types, as the old tracker does ("Tag" is the gate).
  - **Counts:** Open CHK, gating and non-gating counts use the old tracker's rules:
    - "Clear" and "No CL" aren't counted;
    - issues and L4 tests use their own closed lists;
    - gating means the issue's status is in the site's Gating Issues list.
  - **Limits:** the item limits are back to the old tracker's 20 gates, 100 supports per type and 200 issues.
  - **Issue cells:** `ID (Priority - Status)` cells are read correctly.
  - **Asset status:** an asset's status comes from one mapping shared by Equipment and Dashboard. The Dashboard gains "On hold".
- **Tamper Seals:**
  - **Problem:** some statuses showed the wrong state.
  - **Fix:** states follow what each status means. "Replaced (…)" is Applied, and "Ready for Reseal" is Broken (needs re-seal).
  - **Schedule:** its seal checks use the same mapping.

#### Second round (2026-12-02)

- **Schedule:**
  - **Site Sheet status:** the Status column still shows readiness. The site Sheet's own status shows on hover, and the line drawer shows it with its link.
  - **Readiness load failures:** a failed load shows a notice with Retry, and lines keep the Sheet's status. The "Ready activities" filter no longer hides every line, a failure doesn't retry in a loop, and Schedule reloads refresh readiness.
  - **Columns:** Export, Present and the line drawer use the project's column names and leave out hidden columns. Status exports as text.
- **Dashboard:**
  - **Filters:** a tab's Status filter, and the checklist Level filter, only apply on that tab.
  - **Aging bands:** the Overview uses the same boundaries as the Issues tab.
- **Power Flow:**
  - **Open checklists:** "CHK n open" counts open checklists, not open levels.
  - **Unmatched tags:** they are their own group, "Not matched yet", instead of counting as Designed.
  - **Source filter:** it works.
- **The Bridge:**
  - **Activity panel:** shows Float and "Waiting on" (predecessors not complete yet).
  - **Bulk-add preview:** Start, Days and Notes can be edited, as in the old planner.
  - **Viewers:** a "Request edit access" button opens the old planner's request window.
  - **Not brought over:**
    - The old planner's "Manage Lists" window, with Reconcile and zone end dates. Nothing in the current UI opens it either; lists are managed through the shared dropdown options.
    - Day-detail and zoom. The Timeline range filter shows any day or period.

### Schedule status (product owner, 2026-12-03)

- **Where Status comes from:** the Status column reads the status exactly as the live version does. It's the site Sheet's status for the line's Activity and Asset (LP_Data, from the Phase Rules LP), looked up from the Sheet line by line and saved on the line. The lookup code is unchanged from the live version.
  - **Colour:** each status is coloured by the Status badge rules. A keyword right after "not" or "non-" no longer counts, so "Not Ready" isn't green.
  - **Wording:** the Sheet's wording shows exactly as in the live version, including "No Rule Matched / N/A". The only difference is the colour fix above.
  - **Resync all statuses:** admins can resync every line from the Sheet in Settings → Schedule.
- **LaunchPad's open item rules** (Settings) don't replace the Status column. They:
  - list open items in the line panel;
  - drive the "Ready activities" filter and the week "with open items" count;
  - show on hover.
- **Later:** the Schedule moves to the Sheet status synced into Supabase. PR #85 adds the sync, `sync/lp_status.sql` and the site snippet `apps-script/site/LpStatus.gs`. The reading side is already here, switched off (`SCHED_SYNCED_STATUS` in `schedule-readiness.js`). Turn it on once PR #85 is merged and the sites have the snippet.
