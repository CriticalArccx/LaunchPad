# LaunchPad

## 1. What it does and who uses it

LaunchPad is CriticalArc's commissioning project portal. Each project gets its own view of
schedule, equipment status, tamper seals, pull plans, and a commissioning dashboard, built
from that project's Google Sheet and LaunchPad's own Supabase data.

| Page | File |
|---|---|
| LaunchPad (schedule, dashboard tab, settings) | `index.html`, `dashboard.js`, `settings.js` |
| Pull Plan Scheduler (The Bridge); its Milestones view is off until enabled in Settings → The Bridge, data in `sync/milestones.sql`; Smartsheet import/export in `sync/bridge_smartsheet.sql` | `bridge.html`, `bridge-view.js`, `bridge-milestones.js`, `bridge-smartsheet.js` |
| Equipment Status Tracker | `equipment-tracker.html`, `equipment-tracker-view.js` |
| Asset Tamper Seal Log | `tamperseal.html`, `tamperseal-view.js` |
| Tamper Seal Request | `seal-form.html`, `seal-form-view.js` |
| Power Flow Diagram (tab in LaunchPad, off until enabled in Settings; data in `sync/power_flow.sql`) | `powerflow-view.js` |
| Power Flow Progression (tab in LaunchPad, off until enabled in Settings; each drawing asset through L1 to L4, ticks, N/A and the uploaded phases/hours matrix in `sync/power_flow_progress.sql`) | `pfprogress-ui.js`, `pfprogress-matrix.js`, `pfprogress-staff.js` (CxA staffing forecast and needed) |

## 2. Stack

Static HTML and JavaScript with no build step, hosted on Vercel. Data lives in Supabase
(one production project). GitHub Actions in `.github/workflows/` sync and back up data on a
schedule; their logic is in `sync/`.

Database changes are SQL files in `sync/`, run by hand in the Supabase SQL editor.
`sync/editor_policies.sql` sets who can add or change each project's editors; re-run it
after creating a new project's tables.

## 3. Data flow

Google Sheet (per project) → Apps Script → GitHub Action (`sync/sync-equipment-data.mjs`)
→ Supabase → browser. See [DASHBOARD-README.md](DASHBOARD-README.md) for the dashboard's
tables and fields.

Dropdown options (every project, one table): `launchpad_dropdown_options`, from
`sync/dropdown_options.sql`, read and written through `dropdown-options.js`. Assets come
from each Sheet's Equipment tab via Apps Script `getAssetList` and
`sync/sync-dropdown-options.mjs`, at the project's Status Refresh Schedule times. Assets
added in LaunchPad are kept alongside them. Projects move over one at a time: each keeps
its old `{prefix}dropdownoptions` table until an admin switches it in Settings → Dropdown
Management. See
[ADR 0002](docs/adr/0002-shared-dropdown-options.md).

New projects: the platform owner creates them from "+ Add new project" in the project
picker or the Switch Project menu (`project-setup.js`, `sync/new_project.sql`). The new
project's tables copy the structure of an existing project's, and chosen settings can be
copied from any project, then or later from Settings → Copy Settings. See
[ADR 0003](docs/adr/0003-create-projects-in-launchpad.md).

Deleted Schedule lines are kept: each BackEndData row has a `line_status` (`live`,
`deleted`, `moved`, `restored`), and a delete keeps the line under a new id so its row is
free again. The app only sees live lines. Schedule → Deleted lines restores one
(`schedule-deleted-lines.js`, `sync/schedule_line_status.sql`). See
[ADR 0004](docs/adr/0004-keep-deleted-schedule-lines.md).

Tamper seal requests reach the CCM in one email a day. The seal form adds a row to
`launchpad_seal_notifications` (`sync/seal_digest.sql`), and `apps-script/SealDigest.gs` in the
project's Apps Script sends the digest to the recipients and at the time set in Tamper Seal
Settings → Notifications. See [ADR 0005](docs/adr/0005-daily-ccm-seal-digest.md).

Bridge milestones (key dates such as FR1) live in `launchpad_milestones`
(`sync/milestones.sql`). The table is insert-only: an edit or removal adds a new version.
A milestone's date is picked, or based on another milestone ("4 weeks before FR1") and
follows it when it moves. The lines it needs are either everything due by its date, or
chosen areas and lines (lines stored as asset + activity), always plus their predecessors. A
chosen area also takes in lines added to it later.
Bridge works out the rest in the browser, and Done comes from each line's Schedule result.
With Milestones on, the Bridge Schedule view also draws each milestone as a row linked from
the lines it needs, and Schedule's Reschedule dialog lists milestones a move would push.
The Bridge's plan comes from Smartsheet (ARC-610). Bridge → Import takes rows pasted from
the sheet (ID, WBS Code, Activity, Asset, Notes, Predecessors, Start Date, Finish Date, Duration,
Assigned To, or any order with the header row); each activity runs from its Start Date to its
Finish Date in working days, and each activity a row becomes keeps the row's Smartsheet ID in `sheet_ref`, and the
pasted rows are recorded in sheet order in `launchpad_bridge_sheet_imports` (insert-only,
`sync/bridge_smartsheet.sql`). Export → For Smartsheet (a report in The Bridge's Export
panel, next to Pull plan and Completion plan) downloads an .xlsx to paste back into the same
sheet: Start, Finish, Duration and Predecessors for every row (a link's lag changes only by how
far The Bridge moved its two ends; unchanged values keep the sheet's text),
and Start dates only for rows without predecessors, since the sheet calculates the rest.
Smartsheet stays the source of the plan; LaunchPad never writes to it.
The History in Bridge's detail panel reads moved and removed lines through
`lp_schedule_line_history()` (`sync/line_history.sql`); until that's run it shows only the
current lines.

Schedule → Google Calendar (Sandbox/CASB pilot): `apps-script/CalendarSync.gs`, added to the
project's Apps Script, reads the Schedule from Supabase every 10 minutes and keeps a shared
calendar in step, one way. Setup steps are at the top of that file; see
[ADR 0001](docs/adr/0001-schedule-to-google-calendar.md).

## 4. Run locally

```sh
npx serve .        # or: python -m http.server 8000
```

Local runs and Vercel previews use the **production** Supabase data. Read-only testing only;
see [dashboardedit.md](dashboardedit.md).

## 5. Deploy

Merging to `main` deploys production on Vercel. Every branch gets a preview deployment.

## 6. Configuration and secrets

| Name | Where | Used by |
|---|---|---|
| Supabase URL + anon key | `index.html` (public by design) | Browser |
| `SUPABASE_SERVICE_KEY` | GitHub Actions secret | `sync/` jobs only |
| `ANTHROPIC_API_KEY` | GitHub org secret | Claude docs check on PRs |

## 7. Workflow and versioning

Work is tracked in Jira space ARC with the `launchpad` label. Branches are
`ARC-<number>-short-description`, PR titles are Conventional Commits with the key
(`feat(ARC-142): add forecast snapshot`), and PRs are squash-merged. Claude Code's
`/breakdown`, `/start`, `/ship`, and `/release` come from the arclab-workflow plugin.

| Bump | When | Example |
|---|---|---|
| Major | Breaking change to a data contract, schema, or API another product reads | 1.x to 2.0.0 |
| Minor | New feature or module | 1.3.0 to 1.4.0 |
| Patch | Bug fix, copy change, small UI fix | 1.4.0 to 1.4.1 |

release-please opens the release PR and writes `CHANGELOG.md`; the Jira version is
`launchpad-<version>`.

## 8. Feedback owner

Canny owner for LaunchPad: Quinn Harder (triages posts, creates Feature Requests by hand,
closes posts at release).

## 9. User guides

Guides are Scribes, managed on the **Trainings** page (LaunchPad platform owners only) and
stored in `launchpad_trainings` (`sync/trainings.sql`, guides loaded by
`sync/trainings_guides.sql`). Each screen's **?** help panel lists that screen's guides
for the viewer's audience; the navigation guide shows on every screen. The full list is
the Training library (help panel → Training library).

| Guide | Screen | Scribe link | Last updated version |
|---|---|---|---|
| Create your account and PIN | Sign-in | [Scribe](https://scribehow.com/shared/How_To_Register_And_Verify_Your_LaunchPad_Account__Gd_7W2vkSXaj_b9xMnbuuw) | next release (ArcLab redesign) |
| Reset a forgotten PIN | Sign-in | [Scribe](https://scribehow.com/shared/How_to_Reset_Your_LaunchPad_PIN__P0QRzUKaTh6NpiovtJub6A) | next release (ArcLab redesign) |
| Pick a project and request access | Project picker | [Scribe](https://scribehow.com/shared/Requesting_Access_To_a_new_LaunchPad_Project__mjQesHSsSQOJ1v8gtuFdlA) | next release (ArcLab redesign) |
| How to navigate LaunchPad | Every screen | [Scribe](https://scribehow.com/shared/General_LaunchPad_Navigation___og-1EuxTq-BJXm3qYIFsQ) | next release (ArcLab redesign) |
| Schedule tour: views and buttons | Schedule | [Scribe](https://scribehow.com/shared/Navigating_Launchpad_Schedule_ViewsButtons__D7BwZdnwRUGOUQpxiErMQw) | next release (ArcLab redesign) |
| Add activities to the Schedule | Schedule | [Scribe](https://scribehow.com/shared/Adding_Activities_in_LaunchPad__DZ3tQ7ohSu6D4-QXUFaD4Q) | next release (ArcLab redesign) |
| Work with Schedule items and export | Schedule | [Scribe](https://scribehow.com/shared/Navigating_Launchpad_Schedule_Export__ig0Df0IATsGKV6y2-dg9gA) | next release (ArcLab redesign) |
| Getting around the Dashboard | Dashboard | [Scribe](https://scribehow.com/shared/Navigating_LaunchPad_Dashboard__pCJc4WykRWaSBpRY_FdS4g) | next release (ArcLab redesign) |
| Work with and export the Dashboard | Dashboard | [Scribe](https://scribehow.com/shared/How_to_Export_LaunchPad_Dashboard_Information__k2odemcmTuy2hSGMj7NKQA) | next release (ArcLab redesign) |
| Getting around The Bridge | The Bridge | [Scribe](https://scribehow.com/shared/Navigating_LaunchPad_Bridge_Module__vqEyhyPFSMqooAob_my_Lw) | next release (ArcLab redesign) |
| Work with and export The Bridge | The Bridge | [Scribe](https://scribehow.com/shared/Exporting_Launchpad_Bridge_Data__tgbqX2jeQ8-vweFA5oCEIA) | next release (ArcLab redesign) |
| Getting around the Equipment Status Tracker | Equipment Tracker | [Scribe](https://scribehow.com/shared/How_to_Navigate_LaunchPad_Equipment_Status_Tracker_Module__a8W8AtKdQbebEovA65GqcQ) | next release (ArcLab redesign) |
| Filter and export the Equipment Status Tracker | Equipment Tracker | [Scribe](https://scribehow.com/shared/How_to_Generate_a_Report_for_the_LaunchPad_Equipment_Status_Tracker_Module__zrPSmtQJTYuvJNG8j7YIIg) | next release (ArcLab redesign) |
| Getting around the Tamper Seal Log | Tamper Seals | [Scribe](https://scribehow.com/shared/How_to_Navigate_LaunchPad_Tamper_Seal_Log__fZNSxORJTNqy7jBCvakb6w) | next release (ArcLab redesign) |
| Work with, approve and export the Tamper Seal Log | Tamper Seals | [Scribe](https://scribehow.com/shared/How_to_Export_LaunchPad_Tamper_Seal_Log__B6Kg_Zy2T12jdjVEvROHbw) | next release (ArcLab redesign) |
| Request approval to break a seal | Seal Form · Break Request | [Scribe](https://scribehow.com/shared/How_To_Submit_A_Seal_Break_Request___mI_1pGaQJ20Xi50-N14AA) | next release (ArcLab redesign) |
| Log a seal you have broken | Seal Form · Break Seals | [Scribe](https://scribehow.com/shared/How_To_Log_Broken_Asset_Seals__qfIhI773SMSVYkN3tVf78A) | next release (ArcLab redesign) |
| Mark work complete and ready for reseal | Seal Form · Work Completed | [Scribe](https://scribehow.com/shared/How_To_Notify_For_Asset_Resealing_In_Launchpad__1qg6X7_zRwGuKjsM4Fv1mA) | next release (ArcLab redesign) |
| Getting around Feedback | Feedback · page | [Scribe](https://scribehow.com/shared/Navigating_the_Launchpad_Feedback_Module__RfNHSUB7RwmlPNwCVzhPlg) | next release (ArcLab redesign) |
| Send feedback | Feedback · Send window | [Scribe](https://scribehow.com/shared/How_to_Submit_Feedback_for_LaunchPad__2wxi3HUJTzqw39o7ZUpNow) | next release (ArcLab redesign) |

Still to record (ARC-480): accept an invite (ARC-484), Asset Attributes (ARC-497), Navigation
Menu and project access (ARC-505), update equipment (ARC-508).
