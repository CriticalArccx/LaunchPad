# What a new project (site) needs

Everything a LaunchPad project needs to work end to end, in the order it is set up.
**Add new project** (project-setup.js, ARC-728) asks these questions and keeps the
checklist with the project (`launchpad_projects.setup_checklist`). The platform owner
can reopen it from **Switch project > Setup checklist**.

Each item has an id, which is the key the checklist uses. **Required** items stop a
module from working when they are missing. **Optional** items are needed only for the
feature named.

## 1. Project (asked in step 1, saved in `launchpad_projects`)

| Id | Item | Required | Notes |
|---|---|---|---|
| — | Project name | Yes | |
| — | Client | Yes | Also the Equipment Tracker's site name. |
| — | Project key | Yes | 2–16 letters or digits. Also the start of the project's table names and the engine's Site key. It can't be changed later. |
| — | Start date, duration (weeks) | Yes | The Schedule's date range. |
| — | Theme colour, logo URL | No | |
| — | Dashboard title | No | Set later in Dashboard Settings (`dashboard_display_name`). |
| — | Access code, Seal Form link | Made automatically | |

## 2. Google Sheet (asked in step 2)

The site's Google Sheet holds the CxAlloy data. The site's own Apps Script writes it, and
the central engine reads it. The Sheet ID is saved as `launchpad_projects.sheet_id`.

| Id | Item | Required | Notes |
|---|---|---|---|
| `sheet.checklists` | **Checklists** tab with `checklist_id`, `number`, `name`, `asset_name`, `type_name`, `template_name`, `status`, `asset_key`, `discipline`, `assigned_name`, `assigned_type`, `project_id` | Yes | The engine stops without it. Headers are lowercase, as the CxAlloy fetch writes them. |
| `sheet.settings` | **Settings** (or **Setup Page**) tab | Yes | The engine stops without it. It holds the status lists the engine falls back to: `Checklist Open Statuses`, `Checklist Complete Statuses`, `Checklist Cx Complete Statuses`, `Test Open Statuses`, `Test Complete Statuses`, `Issue Open Statuses`, `Issue Closed Statuses`, `Gating Issues`, `Non-Gating Issues`, `Area Prefix`. LaunchPad's own settings (section 6) take over once they are saved. |
| `sheet.equipment` | **Equipment** tab with `name`, `area`, `equipment_id`, `type`, `discipline`, `status`, `floor`, `project_id` | Yes | The asset dropdown sync fails with no assets, and the Dashboard and Equipment Tracker show none. |
| `sheet.tests` | **Tests** tab with `test_id`, `number`, `name`, `asset_name`, `status`, `assigned_name`, `discipline`, `attempt_count` | For Level 4 | Level 4 is tests. Can be empty. |
| `sheet.issues` | **Issues** tab with `issue_id`, `name`, `asset_name`, `priority`, `status`, `description`, `date_created`, `date_closed`, `in_progress_date` | Yes | Issue counts and gating issues. |
| `sheet.projects` | **Projects** and **Attributes** tabs | For the Dashboard title and Asset Attributes | `Projects`: `project_id`, `name`. `Attributes`: `asset name`, `building phase`. |
| `sheet.matrix` | **Asset Matrix** tab | Optional | Only if the Equipment Tracker should cover just the listed assets, with its own checklist type columns. Without it, every asset is covered, grouped Gate / Support. |
| `sheet.shared` | Sheet shared as **Editor** with the engine's owner account | Yes, for the engine | The engine can't open the Sheet otherwise. |

The engine writes these tabs itself; don't make them by hand: `Output`, `Open Counts`,
`LP_Data`, `LP_EST_Data`, `LP Summary`, `LP Equipment Data`, `LP Dashboard Data`.
Hand-kept fallbacks (`Phase Rules`, `Phase Rules LP`, `Duration`, `Checklist Type Mapping`)
are only needed until the same settings are saved in LaunchPad.

## 3. CxAlloy (asked in step 2)

| Id | Item | Required | Notes |
|---|---|---|---|
| — | CxAlloy project ID | Yes | Saved as `launchpad_projects.cxalloy_project_id`. Also goes on the Engine Sheet's Sites row and in the site Apps Script. |
| — | CxAlloy instance: `google` (google.cxalloy.com) or `tq` (tq.cxalloy.com) | Yes | Saved as `cxalloy_instance`. Links point at the wrong site if it's wrong. |

## 4. Site Apps Script (asked in step 3)

The site's script is copied from another site; it is not in this repo, because it holds
the CxAlloy API keys.

| Id | Item | Required | Notes |
|---|---|---|---|
| `script.copied` | Script copied from another site, with this site's CxAlloy project ID and API keys | Yes | No data at all without it. |
| `script.triggers` | CxAlloy fetch trigger turned on | Yes | Otherwise the data goes stale. |
| `script.deployed` | Deployed as a web app: **Execute as: Me**, **Who has access: Anyone**. The `/exec` URL is entered in LaunchPad (`google_script_url`). | Yes | The sync jobs and the browser call it without signing in. With no URL there is no Equipment Tracker, Dashboard, asset list, live Schedule status or access-request emails. **If it doesn't answer, the 30-minute Equipment Tracker sync fails for every project**, so check it (step 3 has a Check button). |
| `script.sitereader` | `SiteReader.gs` added, `var fromEngine = lpEngineServe_(e); if (fromEngine) return fromEngine;` as the first line of `doGet`, then redeployed as a new version of the same deployment | For the engine | apps-script/central-engine/README.md. |
| `script.digest` | `SealDigest.gs` with its Script Properties, then `setupSealDigest()` | Optional | Daily CCM seal email (ADR 0005). Recipients are set in Tamper Seal Settings. |
| `script.calendar` | `CalendarSync.gs` with its Script Properties, then `setupScheduleCalendar()`, and the calendar shared with the team | Optional | Schedule in Google Calendar (ADR 0001). |

The script answers these calls: no action (tracker data), `getDashboardData`,
`getAssetList`, `lookup`, `getReady`, `getEquipmentAttributes`, `saveAttributes`,
`saveImageOnly`, `ocrImage`, `getPhaseRules`, `setPhaseRules`, the tracker settings POST,
`requestAccess`, `notifyAdmit` and `notifyDecline`. With SiteReader it also answers
`getLpStatus` and `getEngineEquipmentData`.

## 5. Central engine (shown after the project is created)

| Id | Item | Required | Notes |
|---|---|---|---|
| `engine.row` | Row added to the Engine Sheet's **Sites** tab: `Site key` (the project key), `Sheet ID`, `Mode` = `shadow`, `CxAlloy project ID`, `CxAlloy instance` | Yes, for the engine | The finished screen gives the row to paste. |
| `engine.compare` | A shadow run's Compare result checked | Yes, before live | |
| `engine.live` | `Mode` = `live`. `generateChecklistMatrix()` removed from the site's fetch and any trigger that runs it. Redeployed. | To go live | |
| `engine.sources` | Settings > Schedule > Status source and Settings > Equipment Status Tracker > Status source set to **Engine** | After live | Both start as Live (the site script). |

## 6. LaunchPad settings (asked in steps 4–5, or set after)

| Id | Item | Required | Notes |
|---|---|---|---|
| — | Tables shaped like an up-to-date project | Yes | Asked in step 4. The new tables are only as complete as that project's. |
| — | Settings copied from a project | No | Asked in step 4: schedule, navigation, equivalent activities, tamper seals, equipment tracker, dropdown lists. |
| — | Modules shown | Yes | Asked in step 5. By default Schedule, Equipment Tracker, Asset Attributes, Dashboard, The Bridge and Tamper Seals are on; Seal Form, Feedback and Power Flow are off. |
| — | Dropdown table: shared (recommended) or the project's own | Yes | Asked in step 5. |
| `lp.policies` | `sync/editor_policies.sql` run again in Supabase | Yes | README: rebuilds the access policies on every project's editors table. |
| `lp.dropdowns` | Dropdown lists filled: **Times, Activities, Results, Trade Partners** (Places and Zones if used) | Yes | The Schedule needs them; Trade Partners is used by access requests and the Seal Form. Assets arrive by themselves from the Sheet once the asset sync runs. |
| `lp.equiv` | Equivalent activity statuses: which Activities are Level 2, 3 and 4 (and their status names) | Yes, unless Activities are literally "Level 2/3/4" | Otherwise the Schedule's status lookup shows NA. |
| `lp.types` | Phase rules > Checklist types and status lists | Yes | Which checklist types are each level's Gate and Support, and which statuses are open, complete and gating. |
| `lp.rules` | Open item rules (Schedule) and phase rules (Equipment Tracker) | Yes | Without rules a level shows "No Rule Matched / N/A". |
| `lp.refresh` | Status refresh times and time zone | No | Without times the asset dropdown sync runs once a day at 06:00 New York time. |
| `lp.firstsync` | First sync seen: Equipment Tracker and Dashboard show data | Yes | The sync runs every 30 minutes once the Apps Script URL is set. The Dashboard's Path to Completion needs two Fridays of snapshots. |
| `lp.access` | Team told the access code; admins added | Yes | |

## 7. Nothing to do

- **GitHub Actions**: every sync job reads `launchpad_projects`, so a new project is
  picked up once its Apps Script URL is set. No secrets or project lists to change.
- **Vercel, Canny, Trainings**: shared by all projects.
- **Smartsheet** (The Bridge): paste import and .xlsx export only, nothing per project.
- **Power Flow**: an admin imports the drawing in the module once it is turned on.
