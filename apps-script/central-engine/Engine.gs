/**
 * LaunchPad central engine (ARC-549, ADR 0006).
 *
 * One copy of the computations on CxAlloy data for every site. This script
 * lives in one "LaunchPad Engine" Google Sheet. It does not call CxAlloy:
 * each site's own API data Sheet keeps pulling its CxAlloy data (its own
 * fetch script and triggers stay as they are). On a timer, for each site on
 * the Sites tab, the engine reads that site's API data and settings tabs and:
 *
 *   1. Equipment Status Tracker: works out Output, Open Counts and LP_Data.
 *      LP_Data also feeds the Schedule's readiness lookups and Power Flow.
 *      LP_EST_Data (ARC-694) holds the tracker's own lines the same way: one
 *      per asset per level, from its phase rules in LaunchPad.
 *   2. Builds the data LaunchPad reads: the Equipment Tracker data and the
 *      Dashboard data, saved as JSON in the site Sheet, plus an LP Summary
 *      tab with the numbers behind the cards.
 *
 * Mode per site (Sites tab):
 *   off     skipped; the site's own script does the computations
 *   shadow  writes its results to "Engine ..." tabs and logs how they differ
 *           from the site's own results, cell by cell, on the Engine Sheet's
 *           Shadow Diff tab (ARC-679); LaunchPad still reads the site's
 *   live    writes the real result tabs; the site no longer runs
 *           generateChecklistMatrix, and serves the engine's data through
 *           SiteReader.gs
 *
 * The computations are ports of the site script (generateChecklistMatrix,
 * doGet's Equipment Tracker data and buildDashboardJson_), with the same
 * inputs and the same results. Change them here only, by PR, then paste this
 * file into the Engine Sheet's script (see README.md).
 *
 * The CxAlloy project ID and instance (google.cxalloy.com or tq.cxalloy.com)
 * on the Sites tab are only used to build CxAlloy links and to pick the
 * project for the Dashboard. No secrets and no API keys are needed.
 *
 * Status lists (ARC-632): which checklist statuses are open, complete and
 * Cx complete, which issue statuses are open or closed, and which issue
 * priorities are gating, are set in LaunchPad (Settings > Schedule > Phase
 * rules) and saved in Supabase (launchpad_equipment_tracker_config.config).
 * The engine reads them there for each site, with LaunchPad's public
 * (anon) key in the Script Properties SUPABASE_URL and SUPABASE_ANON_KEY.
 * If those aren't set, can't be read, or the site has no lists saved, the
 * site Sheet's Settings tab lists are used, as before. The Run Log's
 * "Data read" says which was used.
 *
 * Schedule phase rules (ARC-633): the rules that give each asset its status
 * for the Schedule (LP_Data) are kept in LaunchPad (Schedule config > Phase
 * rules, launchpad_schedule_config.phase_rules) and read from there the
 * same way. The site Sheet's "Phase Rules LP" tab is used only when
 * LaunchPad has none saved for the site. So a site's Sheet takes in the
 * CxAlloy API data, LaunchPad holds the settings, and the engine works out
 * the results and writes them back to the site Sheet.
 *
 * Open item rules (ARC-680): for each level (Level 2/3/4) with an activity
 * in LaunchPad's Open item rules (launchpad_schedule_config.readiness_rules),
 * LP_Data's Status comes from those rules instead, worked out as LaunchPad
 * works them out (buildReadiness_, a port of schedule-readiness.js), with
 * the checklist types (Gate / Support) and status lists from Phase rules.
 * Those are read through lp_engine_tracker_settings
 * (sync/engine_tracker_settings.sql), as the anon key can't read the tracker
 * config table. A level with no Open item rules keeps the phase rules status.
 *
 * Equipment Status Tracker phase rules (ARC-691): for each level (Level
 * 2/3/4) with rules in LaunchPad's Settings > Equipment Status Tracker >
 * Phase rules (readiness_rules.est.tree, the same kind of tree as the Open
 * item rules), the tracker's L2/L3/L4 Overall Status comes from those rules,
 * worked out the same way (buildReadiness_). A level with none keeps the
 * site Sheet's Phase Rules tab. Each branch's status badge (a design system
 * StatusBadge state, ARC-693) goes into the tracker data as
 * "L2 Overall Status_Badge".
 *
 * "IF none exist" (ARC-710): in both trees, a checklist or test condition
 * can hold when the asset has no checklists / tests of that level and type
 * at all, whatever their status (op "empty"), as LaunchPad works it out.
 *
 * Durations (ARC-658): the hours each asset type takes per phase, which go
 * on each asset's LP_Data rows, are kept in LaunchPad too (Settings >
 * Schedule > Durations, launchpad_schedule_config.durations). The site
 * Sheet's "Duration" tab is used only when LaunchPad has none saved.
 *
 * Asset Matrix optional (ARC-711): with an Asset Matrix tab that lists
 * assets, the tracker covers only those assets, with its checklist types per
 * level, as before. With none (no tab, or no assets in it), every asset on
 * the Equipment tab is covered, and each level has one Gate and
 * one Support group ("L2 Gate CL 1", "L2 Support CL 1", ...), the layout the
 * tracker shows when it is given no checklist types. A checklist's level is
 * from its type name (L2 / Level 2), else its template or name; it is Gate
 * when its type is one of LaunchPad's Gate checklist types (else has "Tag"
 * or "Gate" in it) and the level's Gate switch is on, and Support otherwise.
 * Tests are Level 4, Gate or Support by the L4 test keywords (ARC-701).
 *
 * Equivalent activities (ARC-717): a project whose Schedule activities aren't
 * named Level 2/3/4 keeps its Open item rules under its own names
 * ("Installation Verification"). For Level N the engine uses the rules'
 * activity named "Level N", else the first one listed as equivalent to
 * Level N in Settings > Schedule > Equivalent activities
 * (launchpad_equivalent_activities), as the Schedule page maps activities to
 * LP_Data's Level lines. The same for the tracker's phase rules. The
 * "Phase Rules LP" and "Phase Rules" tabs are no longer required: a level
 * with no rules anywhere gets "No Rule Matched / N/A" (LaunchPad shows
 * Ready), and the Run Log says so.
 *
 * Every asset in scope (ARC-779): the Asset Matrix's assets, or with no
 * Asset Matrix every asset on the Equipment tab, gets a tracker row and its
 * three LP_Data lines, even with nothing in CxAlloy yet.
 *
 * N/A per level (ARC-780): a level the asset has no checklists for (Level 4:
 * no tests) shows "N/A" in the tracker, LP_Data and LP_EST_Data, even when
 * the asset has issues, instead of the rules' result. The rules' result
 * still feeds the next level's "previous status" condition, so a level with
 * no checklists does not hold the next one back.
 *
 * Assets with the same name (ARC-829): each CxAlloy asset is its own row,
 * found by its equipment_id. Checklists, tests and issues are matched by
 * their asset_key (the asset's equipment_id), by name only when they have
 * none. An asset whose name another asset shares is shown as "Name (Type)",
 * or "Name (Type, equipment_id)" when the type is shared too; every other
 * asset keeps its name. The Asset Matrix lists names, so a row there
 * covers every asset with that name.
 *
 * Asset names are text (ARC-833): the Equipment, Checklists, Tests and
 * Issues tabs are read as shown, so a name that looks like a number ("1.10",
 * "001") stays as written, and an asset named "0" is not treated as blank.
 */

const ENGINE_VERSION = '3.27.0';
const SITES_TAB = 'Sites';
const RUN_LOG_TAB = 'Run Log';
// New columns are only ever added on the right, so a Sites tab made by an
// older version keeps working.
const SITES_HEADERS = ['Site key', 'Sheet ID', 'Mode', 'Notes', 'Last run', 'Last result', 'CxAlloy project ID', 'CxAlloy instance'];
// The CxAlloy instances, <name>.cxalloy.com, used for links. A site with no
// instance set uses the first one.
const CX_INSTANCES = ['google', 'tq'];
const RUN_LOG_HEADERS = ['Time', 'Site key', 'Mode', 'Engine version', 'Assets', 'Rows different from site', 'Seconds', 'Result', 'Data read'];
// Shadow Diff (ARC-679): each cell where a shadow run's results differ from
// the site's own, for review. Only ever gains rows. A run adds rows only when
// the differences changed since the site's last logged run, so the 15-minute
// timer doesn't repeat the same rows; "Run selected site now" always adds.
const SHADOW_DIFF_TAB = 'Shadow Diff';
const SHADOW_DIFF_HEADERS = ['Run time', 'Site key', 'Engine version', 'Tab', 'Row key', 'Column', 'Site value', 'Engine value'];
const SHADOW_DIFF_MAX_ROWS = 2000; // per site per run; a last row says how many more
const OUTPUT_TABS = {
  live: { matrix: 'Output', counts: 'Open Counts', lp: 'LP_Data', est: 'LP_EST_Data', summary: 'LP Summary', eqJson: 'LP Equipment Data', dashJson: 'LP Dashboard Data' },
  shadow: { matrix: 'Engine Output', counts: 'Engine Open Counts', lp: 'Engine LP_Data', est: 'Engine LP_EST_Data', summary: 'Engine LP Summary', eqJson: 'Engine LP Equipment Data', dashJson: 'Engine LP Dashboard Data' }
};
// Apps Script stops a run at 6 minutes. No new site is started after 4
// minutes; the rest carry on in the next run.
const TIME_BUDGET_MS = 4 * 60 * 1000;
// When this run started (each run loads the script afresh). Retries don't
// wait past RETRY_UNTIL_MS of it: Apps Script stops a run at 6 minutes.
const RUN_STARTED = Date.now();
const RETRY_UNTIL_MS = 5 * 60 * 1000;
const RUN_EVERY_MINUTES = 15;

// ---------------------------------------------------------------------------
// Menu and setup
// ---------------------------------------------------------------------------

function onOpen() {
  SpreadsheetApp.getUi().createMenu('LaunchPad Engine')
    .addItem('Set up tabs', 'setupEngine')
    .addSeparator()
    .addItem('Run selected site now', 'runSelectedSite')
    .addItem('Run all sites now', 'runAllSites')
    .addSeparator()
    .addItem('Turn on schedule (every ' + RUN_EVERY_MINUTES + ' min)', 'installSchedule')
    .addItem('Turn off schedule', 'removeSchedule')
    .addToUi();
}

function setupEngine() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  ensureTab_(ss, SITES_TAB, SITES_HEADERS);
  ensureTab_(ss, RUN_LOG_TAB, RUN_LOG_HEADERS);
  ensureTab_(ss, SHADOW_DIFF_TAB, SHADOW_DIFF_HEADERS).setFrozenRows(1);
  const sites = ss.getSheetByName(SITES_TAB);
  const rows = Math.max(1, sites.getMaxRows() - 1);
  sites.getRange(2, 3, rows, 1).setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(['off', 'shadow', 'live'], true).build());
  sites.getRange(2, 8, rows, 1).setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(CX_INSTANCES, true).build());
  sites.setFrozenRows(1);
  ss.getSheetByName(RUN_LOG_TAB).setFrozenRows(1);
}

// Creates the tab with its headers, or adds any missing headers on the right.
function ensureTab_(ss, name, headers) {
  let sh = ss.getSheetByName(name);
  if (!sh) sh = ss.insertSheet(name);
  const have = sh.getLastRow() === 0 ? [] : sh.getRange(1, 1, 1, Math.max(1, sh.getLastColumn())).getValues()[0];
  headers.forEach((h, i) => {
    if (!String(have[i] || '').trim()) sh.getRange(1, i + 1).setValue(h).setFontWeight('bold');
  });
  return sh;
}

function installSchedule() {
  removeSchedule();
  ScriptApp.newTrigger('runAllSites').timeBased().everyMinutes(RUN_EVERY_MINUTES).create();
}

function removeSchedule() {
  ScriptApp.getProjectTriggers()
    .filter(t => t.getHandlerFunction() === 'runAllSites')
    .forEach(t => ScriptApp.deleteTrigger(t));
}

// ---------------------------------------------------------------------------
// Running sites
// ---------------------------------------------------------------------------

function readSites_() {
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SITES_TAB);
  if (!sh) throw new Error("No '" + SITES_TAB + "' tab. Run LaunchPad Engine > Set up tabs.");
  const data = sh.getDataRange().getValues();
  const sites = [];
  for (let r = 1; r < data.length; r++) {
    const key = String(data[r][0] || '').trim();
    const sheetId = sheetIdFrom_(data[r][1]);
    const mode = String(data[r][2] || '').trim().toLowerCase();
    if (!key || !sheetId) continue;
    sites.push({
      row: r + 1, key: key, sheetId: sheetId,
      mode: (mode === 'shadow' || mode === 'live') ? mode : 'off',
      projectId: String(data[r][6] == null ? '' : data[r][6]).trim(),
      instance: cxInstance_(data[r][7]),
      instanceText: String(data[r][7] == null ? '' : data[r][7]).trim()
    });
  }
  return sites;
}

// Accepts a bare Sheet ID or a full Sheet link.
function sheetIdFrom_(v) {
  const s = String(v || '').trim();
  const m = s.match(/\/d\/([a-zA-Z0-9_-]{20,})/);
  return m ? m[1] : s;
}

function runAllSites() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return; // a run is already going
  try {
    const started = Date.now();
    const props = PropertiesService.getScriptProperties();
    const sites = readSites_().filter(s => s.mode !== 'off');
    if (!sites.length) return;
    // Start after the last site finished, so a long list is shared fairly
    // across runs when it can't all fit in one.
    const last = props.getProperty('lastSiteKey');
    let start = last ? sites.findIndex(s => s.key === last) + 1 : 0;
    if (start < 0 || start >= sites.length) start = 0;
    for (let i = 0; i < sites.length; i++) {
      if (Date.now() - started > TIME_BUDGET_MS) break;
      const site = sites[(start + i) % sites.length];
      runSite_(site);
      props.setProperty('lastSiteKey', site.key);
    }
  } finally {
    lock.releaseLock();
  }
}

function runSelectedSite() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sh = ss.getActiveSheet();
  if (sh.getName() !== SITES_TAB) {
    SpreadsheetApp.getUi().alert("Select a site's row on the '" + SITES_TAB + "' tab first.");
    return;
  }
  const row = sh.getActiveRange().getRow();
  const site = readSites_().find(s => s.row === row);
  if (!site) {
    SpreadsheetApp.getUi().alert('That row has no Site key and Sheet ID.');
    return;
  }
  if (site.mode === 'off') {
    SpreadsheetApp.getUi().alert("This site's Mode is 'off'. Set it to 'shadow' or 'live' first.");
    return;
  }
  // The same lock as the schedule (ARC-717): two runs writing one site's
  // tabs at once made Sheets time out on SAN.
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) {
    SpreadsheetApp.getUi().alert('A scheduled run is still going. Try again in a minute.');
    return;
  }
  let res;
  try {
    res = runSite_(site, { always: true });
  } finally {
    lock.releaseLock();
  }
  SpreadsheetApp.getUi().alert(site.key + ': ' + res + (site.mode === 'shadow' ? '. Differences are listed on the ' + SHADOW_DIFF_TAB + ' tab.' : ''));
}

function runSite_(site, opts) {
  const t0 = Date.now();
  let assets = '', diffs = '', readNote = '', result;
  try {
    if (!site.instance) throw new Error('Unknown CxAlloy instance "' + site.instanceText + '" on the Sites tab. Use one of: ' + CX_INSTANCES.join(', ') + '.');
    const ss = SpreadsheetApp.openById(site.sheetId);
    const tabs = OUTPUT_TABS[site.mode];

    // What the engine read from the site's API data tabs (the site's own
    // script keeps them up to date).
    const count = name => { const sh = ss.getSheetByName(name); return sh ? Math.max(0, sh.getLastRow() - 1) : 'no tab'; };
    readNote = cxHost_(site.instance) + ' project ' + (site.projectId || '(not set)') + '. ' +
      ['Equipment', 'Checklists', 'Tests', 'Issues', 'Attributes', 'Projects'].map(n => n + ' ' + count(n)).join(', ');

    // Status lists and checklist types from LaunchPad (Settings > Schedule
    // > Phase rules), else the site Sheet's Settings tab.
    const tracker = readTrackerConfig_(site.key);
    const lists = readStatusLists_(tracker);
    readNote += '. Status lists: ' + lists.note;
    // The Schedule's phase rules from LaunchPad, else the Phase Rules LP tab.
    const lpRules = readPhaseRulesLP_(site.key);
    readNote += '. Schedule phase rules: ' + lpRules.note;
    // Hours per asset type from LaunchPad, else the Duration tab.
    const durations = readDurations_(site.key);
    readNote += '. Durations: ' + durations.note;

    // The data LaunchPad reads (from the API data tabs only), built first:
    // the Open item rules are worked out on it, as LaunchPad does.
    const read = name => { const sh = ss.getSheetByName(name); return sh ? sh.getDataRange().getDisplayValues() : []; };
    const countsBefore = siteDataCounts_(ss);
    // With checklist numbers for the Open item rules' lists (ARC-681); the
    // copy LaunchPad reads leaves them out.
    const dashIds = computeDashboard_(read, site.projectId, { ids: true });
    const dash = Object.assign({}, dashIds, { checklists: dashIds.checklists.map(c => { const x = Object.assign({}, c); delete x.number; return x; }) });
    // The Schedule's status from LaunchPad's Open item rules (ARC-680), for
    // each level that has them.
    const readiness = readOpenItemRules_(site.key, tracker, dashIds);
    readNote += '. Schedule status: ' + readiness.note;
    readNote += '. Equipment Tracker status: ' + readiness.estNote;

    // 1. Equipment Status Tracker results.
    const inputs = readSiteInputs_(ss, { phaseRulesLP: lpRules.table, duration: durations.table });
    // Levels with no rules anywhere (ARC-717).
    const noRules = (tab, has, rest) => !has && rest.length ? '. No ' + tab + ' tab: ' + rest.join(', ') + ' show No Rule Matched' : '';
    readNote += noRules('Phase Rules LP', inputs.phaseRulesLP, readiness.rest) + noRules('Phase Rules', inputs.phaseRules, readiness.estRest);
    const out = computeEquipment_(Object.assign(inputs, { cxHost: cxHost_(site.instance), statusLists: lists.config, trackerCfg: tracker.why ? null : tracker.value, readiness: readiness.engine, estReadiness: readiness.est }));
    // Nothing is written from a partial read (ARC-707): STY4's first live
    // run read about half its Checklists tab while the site's fetch wrote it.
    const countsAfter = siteDataCounts_(ss);
    if (countsAfter !== countsBefore) throw new Error("The site's data tabs changed while the engine read them (its CxAlloy fetch was writing), so nothing was written; the next run tries again. Rows before: " + countsBefore + '. After: ' + countsAfter + '.');
    writeTab_(ss, tabs.matrix, out.outputData);
    writeTab_(ss, tabs.counts, out.countData);
    writeTab_(ss, tabs.lp, out.lpData);
    writeTab_(ss, tabs.est, out.estData);
    SpreadsheetApp.flush();
    assets = out.outputData.length - 1;

    // 2. The data LaunchPad reads, from what the tabs now show.
    // Output and LP_Data are read back only once they show what was just
    // written (ARC-707): every row, and the engine's statuses. LP_Data is
    // where the Schedule's statuses are read from. If either doesn't, this
    // run stops here and the last good tracker and dashboard data are kept.
    const statusCols = out.outputData[0].map((h, i) => (i === 0 || /Overall Status$/.test(String(h))) ? i : -1).filter(i => i > -1);
    const matrixRows = readBackRows_(read, tabs.matrix, out.outputData, statusCols);
    readBackRows_(read, tabs.lp, out.lpData, [0, 1, 2]);
    const eqPayload = computeEquipmentPayload_(name => name === tabs.matrix ? matrixRows : read(name), tabs.matrix, site.projectId, cxHost_(site.instance), lists.config, out.tones, readiness.levelNames);
    // The small summary first (ARC-717): a timeout on the big JSON tabs
    // left it empty.
    const summary = out.summary.slice();
    summary.splice(summary.length - 2, 0, ...dashboardSummary_(dash));
    writeTab_(ss, tabs.summary, summary);
    writeJsonTab_(ss, tabs.eqJson, eqPayload);
    writeJsonTab_(ss, tabs.dashJson, dash);

    if (site.mode === 'shadow') {
      const live = OUTPUT_TABS.live, sh = OUTPUT_TABS.shadow;
      const detail = [];
      diffs = compareTabs_(ss, live.matrix, sh.matrix, 1, detail)
        + compareTabs_(ss, live.counts, sh.counts, 1, detail)
        + compareTabs_(ss, live.lp, sh.lp, 2, detail);
      logShadowDiff_(site, detail, !!(opts && opts.always));
    }
    result = 'OK';
  } catch (err) {
    result = 'Error: ' + (err && err.message ? err.message : err);
  }
  const secs = Math.round((Date.now() - t0) / 100) / 10;
  const engine = SpreadsheetApp.getActiveSpreadsheet();
  // The log only ever gains rows.
  engine.getSheetByName(RUN_LOG_TAB).appendRow([new Date(), site.key, site.mode, ENGINE_VERSION, assets, diffs, secs, result, readNote]);
  engine.getSheetByName(SITES_TAB).getRange(site.row, 5, 1, 2).setValues([[new Date(), result + (diffs !== '' ? ' (' + diffs + ' rows differ)' : '')]]);
  return result + (diffs !== '' ? ', ' + diffs + ' rows differ from the site tabs' : '') + (readNote ? '. Read: ' + readNote : '');
}

// ---------------------------------------------------------------------------
// Status lists from LaunchPad (ARC-632). Read only: the engine never writes
// to Supabase. Returns { config, note }; config is null when the site
// Sheet's own lists should be used.
// ---------------------------------------------------------------------------
const STATUS_LIST_KEYS = ['openStatuses', 'closedStatuses', 'cxCompleteStatuses', 'issueOpenStatuses', 'issueClosedStatuses', 'gatingIssues', 'nonGatingIssues'];

// One read of one column of a site's LaunchPad settings row.
// Returns { value } or { why } (why the site Sheet's copy is used instead).
function readLaunchPadSetting_(table, column, siteKey) {
  const props = PropertiesService.getScriptProperties();
  const url = String(props.getProperty('SUPABASE_URL') || '').replace(/\/+$/, '');
  const key = props.getProperty('SUPABASE_ANON_KEY');
  if (!url || !key) return { why: 'LaunchPad not set up in Script Properties' };
  try {
    const res = UrlFetchApp.fetch(url + '/rest/v1/' + table + '?select=' + column + '&project_key=eq.' + encodeURIComponent(siteKey), {
      headers: { apikey: key, Authorization: 'Bearer ' + key, Accept: 'application/json' },
      muteHttpExceptions: true
    });
    if (res.getResponseCode() !== 200) return { why: 'LaunchPad read failed: HTTP ' + res.getResponseCode() };
    const rows = JSON.parse(res.getContentText() || '[]');
    return { value: rows && rows[0] ? rows[0][column] : null };
  } catch (err) {
    return { why: 'LaunchPad read failed: ' + (err && err.message ? err.message : err) };
  }
}

// The tracker config's status lists and checklist types. The anon key
// can't read launchpad_equipment_tracker_config itself, so they come from
// the read-only function lp_engine_tracker_settings
// (sync/engine_tracker_settings.sql, ARC-680); until that is run, the
// table is tried as before. Returns { value } or { why }.
function readTrackerConfig_(siteKey) {
  const props = PropertiesService.getScriptProperties();
  const url = String(props.getProperty('SUPABASE_URL') || '').replace(/\/+$/, '');
  const key = props.getProperty('SUPABASE_ANON_KEY');
  if (!url || !key) return { why: 'LaunchPad not set up in Script Properties' };
  try {
    const res = UrlFetchApp.fetch(url + '/rest/v1/rpc/lp_engine_tracker_settings', {
      method: 'post', contentType: 'application/json', payload: JSON.stringify({ p_project_key: siteKey }),
      headers: { apikey: key, Authorization: 'Bearer ' + key, Accept: 'application/json' },
      muteHttpExceptions: true
    });
    if (res.getResponseCode() === 200) {
      const v = JSON.parse(res.getContentText() || 'null');
      return v ? { value: v } : { why: 'none saved in LaunchPad' };
    }
  } catch (err) { /* fall through to the table */ }
  const r = readLaunchPadSetting_('launchpad_equipment_tracker_config', 'config', siteKey);
  if (r.why) return r;
  return r.value ? r : { why: 'none saved in LaunchPad, or not readable: run sync/engine_tracker_settings.sql' };
}

function readStatusLists_(tracker) {
  if (tracker.why) return { config: null, note: 'site Sheet (' + tracker.why + ')' };
  const cfg = tracker.value;
  if (!cfg || !STATUS_LIST_KEYS.some(k => Array.isArray(cfg[k]) && cfg[k].length)) return { config: null, note: 'site Sheet (none saved in LaunchPad)' };
  return { config: cfg, note: 'LaunchPad' };
}

// LaunchPad's Open item rules (ARC-680). engine is null when there are
// none for Level 2, 3 or 4, so every level keeps the Phase Rules LP status.
function readOpenItemRules_(siteKey, tracker, dash) {
  const r = readLaunchPadSetting_('launchpad_schedule_config', 'readiness_rules', siteKey);
  if (r.why) return { engine: null, est: null, rest: ['Level 2', 'Level 3', 'Level 4'], estRest: ['Level 2', 'Level 3', 'Level 4'], note: 'Phase Rules LP (' + r.why + ')', estNote: 'Phase Rules tab (' + r.why + ')' };
  // The Equipment Status Tracker's own tree (ARC-691), kept beside the
  // Schedule's in the same value.
  const estRaw = r.value && r.value.est && Array.isArray(r.value.est.tree) ? { version: 2, tree: r.value.est.tree } : null;
  // Tamper seals, only when a rule asks about them (ARC-681).
  const seals = rdRulesUseSeals_(r.value) || (estRaw && rdRulesUseSeals_(estRaw)) ? readSeals_(siteKey) : { rows: [] };
  const cfg = tracker.why ? null : tracker.value;
  // Activities listed as equivalent to each level (ARC-717).
  const eqRead = readLaunchPadSetting_('launchpad_equivalent_activities', 'activities_config', siteKey);
  const equivalents = eqRead.why ? null : eqRead.value;
  const all = ['Level 2', 'Level 3', 'Level 4'];
  const built = cfg_ => built_(buildReadiness_(cfg_, cfg, dash, seals.rows, { equivalents: equivalents }));
  function built_(rd) {
    const levels = all.filter(rd.has);
    const named = l => { const a = rd.activityFor(l); return a && rdLow(a) !== rdLow(l) ? l + ' (as ' + a + ')' : l; };
    return { rd: levels.length ? rd : null, levels: levels.map(named), rest: all.filter(l => !rd.has(l)) };
  }
  const sch = built(r.value), est = estRaw ? built(estRaw) : { rd: null, levels: [], rest: all };
  const extra = (tracker.why ? ' (checklist types and status lists: LaunchPad built-in ones, ' + tracker.why + ')' : '') + (seals.note ? ' (' + seals.note + ')' : '');
  return {
    engine: sch.rd,
    est: est.rd,
    // The levels' status names, for the tracker's headers (ARC-729).
    levelNames: equivalents && equivalents.names && typeof equivalents.names === 'object' ? equivalents.names : null,
    rest: sch.rest,
    estRest: est.rest,
    note: !sch.rd ? 'Phase Rules LP (no Open item rules for Level 2, 3 or 4 in LaunchPad, nor for their equivalent activities' + (eqRead.why ? ': ' + eqRead.why : '') + ')'
      : 'Open item rules for ' + sch.levels.join(', ') + (sch.rest.length ? '; Phase Rules LP for ' + sch.rest.join(', ') : '') + extra,
    estNote: !est.rd ? 'Phase Rules tab (no Equipment Status Tracker phase rules in LaunchPad)'
      : 'LaunchPad phase rules for ' + est.levels.join(', ') + (est.rest.length ? '; Phase Rules tab for ' + est.rest.join(', ') : '')
  };
}

// The project's tamper seals (asset_name, status, seal_number), from its
// own seal table in LaunchPad (<table_prefix>Assets). Read only.
// Returns { rows, note }.
function readSeals_(siteKey) {
  const p = readLaunchPadSetting_('launchpad_projects', 'table_prefix', siteKey);
  if (p.why) return { rows: [], note: 'tamper seals not read: ' + p.why };
  if (!p.value) return { rows: [], note: 'tamper seals not read: no LaunchPad project ' + siteKey };
  const props = PropertiesService.getScriptProperties();
  const url = String(props.getProperty('SUPABASE_URL') || '').replace(/\/+$/, '');
  const key = props.getProperty('SUPABASE_ANON_KEY');
  try {
    const res = UrlFetchApp.fetch(url + '/rest/v1/' + encodeURIComponent(p.value + 'Assets') + '?select=asset_name,status,seal_number', {
      headers: { apikey: key, Authorization: 'Bearer ' + key, Accept: 'application/json' },
      muteHttpExceptions: true
    });
    // No seal table: the project doesn't use Tamper Seals.
    if (res.getResponseCode() === 404) return { rows: [], note: 'no tamper seal table' };
    if (res.getResponseCode() !== 200) return { rows: [], note: 'tamper seals not read: HTTP ' + res.getResponseCode() };
    const rows = JSON.parse(res.getContentText() || '[]');
    return { rows: Array.isArray(rows) ? rows : [], note: (Array.isArray(rows) ? rows.length : 0) + ' tamper seals' };
  } catch (err) {
    return { rows: [], note: 'tamper seals not read: ' + (err && err.message ? err.message : err) };
  }
}

// The Schedule's phase rules as the "Phase Rules LP" tab would give them:
// [headers, ...rows], with the Active and Include columns as true/false.
// table is null when the site Sheet's tab should be used.
function readPhaseRulesLP_(siteKey) {
  const r = readLaunchPadSetting_('launchpad_schedule_config', 'phase_rules', siteKey);
  if (r.why) return { table: null, note: 'site Sheet (' + r.why + ')' };
  const t = r.value;
  if (!t || !Array.isArray(t.headers) || !t.headers.length) return { table: null, note: 'site Sheet (none saved in LaunchPad)' };
  const headers = t.headers.map(h => String(h == null ? '' : h));
  const isBool = headers.map(h => { const l = h.toLowerCase(); return l.includes('active') || l.includes('include'); });
  const rows = (Array.isArray(t.rows) ? t.rows : []).map(row => headers.map((h, i) => {
    const v = Array.isArray(row) ? row[i] : undefined;
    if (isBool[i]) return v === true || String(v).trim().toUpperCase() === 'TRUE';
    return v == null ? '' : v;
  }));
  return { table: [headers].concat(rows), note: 'LaunchPad (' + rows.filter(x => x[0] === true).length + ' active)' };
}

// A LaunchPad list as the engine uses it. Entries are { name, color } or
// plain names. A list LaunchPad left empty stays empty.
function statusListNames_(cfg, k) {
  return (Array.isArray(cfg[k]) ? cfg[k] : [])
    .map(x => String(x && typeof x === 'object' ? (x.name == null ? '' : x.name) : (x == null ? '' : x)).trim())
    .filter(n => n !== '');
}

function writeTab_(ss, name, rows, opts) {
  const o = Object.assign({ empty: 'No data found.', bold: true }, opts || {});
  let sh = ss.getSheetByName(name);
  if (!sh) sh = ss.insertSheet(name);
  const values = rows.map(r => r.map(asText_));
  withRetry_(() => {
    sh.clear();
    if (rows.length > 1) {
      sh.getRange(1, 1, rows.length, rows[0].length).setValues(values);
      if (o.bold) sh.getRange(1, 1, 1, rows[0].length).setFontWeight('bold');
    } else {
      sh.getRange('A1').setValue(o.empty);
    }
  }, { what: "writing the '" + name + "' tab" });
}

// Runs a write again when Sheets times out or has a passing service error
// (ARC-717): SAN's Sheet timed out on writes of every size, so the cause is
// the Sheet being busy, not the write. Four tries, 10, 30 then 60 seconds
// apart, never waiting past RETRY_UNTIL_MS into the run; any other error is
// thrown at once. The writes it wraps clear the tab first, so a second try
// starts clean. With opts.what, the last error says which step it was.
function withRetry_(fn, opts) {
  const o = Object.assign({
    waits: [10000, 30000, 60000], sleep: ms => Utilities.sleep(ms), now: () => Date.now(),
    until: RUN_STARTED + RETRY_UNTIL_MS, flush: () => SpreadsheetApp.flush()
  }, opts || {});
  for (let t = 1; ; t++) {
    try {
      return fn();
    } catch (err) {
      const msg = String(err && err.message ? err.message : err);
      if (!/timed out|service error|try again/i.test(msg)) throw err;
      const wait = o.waits[t - 1];
      if (wait == null || o.now() + wait > o.until) {
        throw new Error((o.what ? 'While ' + o.what + ': ' : '') + msg + ' (tried ' + t + ' time' + (t === 1 ? '' : 's') + ')');
      }
      o.sleep(wait);
      try { o.flush(); } catch (e) { /* the next try reports it */ }
    }
  }
}

// Text is written as text (ARC-717): an apostrophe in front, as when typed,
// so Sheets doesn't turn a name such as "2.20E-02" into the number 0.022 or
// "1-2" into a date. The cell shows the text without it. Formulas and
// numbers are written as they are.
function asText_(v) {
  return typeof v === 'string' && v !== '' && v.charAt(0) !== '=' ? "'" + v : v;
}

// What a cell the engine wrote shows: the label of its =HYPERLINK(...), else
// the value itself. A label may come as pieces joined with & (Sheets splits
// text over 255 characters that way).
function shownText_(v) {
  const s = String(v == null ? '' : v);
  const m = /^=HYPERLINK\(\s*"(?:[^"]|"")*"\s*,\s*((?:"(?:[^"]|"")*"\s*&?\s*)+)\)$/i.exec(s);
  if (!m) return s;
  return (m[1].match(/"(?:[^"]|"")*"/g) || []).map(p => p.slice(1, -1).replace(/""/g, '"')).join('');
}

// A tab just written, read back (ARC-707). Returns its rows once they show
// what the engine wrote: every row, and on the key columns (cols) the same
// text. Tries 3 times, 3 seconds apart, then throws, so nothing is built from
// a partial copy or from another script's copy:
//  - short: a read straight after the write once came back with a block of
//    rows missing;
//  - different: the site's own generateChecklistMatrix, still running,
//    wrote Output, Open Counts and LP_Data over the engine's.
function readBackRows_(read, name, written, cols, opts) {
  const o = Object.assign({ tries: 3, waitMs: 3000, sleep: ms => Utilities.sleep(ms), flush: () => SpreadsheetApp.flush() }, opts || {});
  const want = written.length - 1;
  let got = 0, differ = 0;
  for (let t = 1; t <= o.tries; t++) {
    if (t > 1) { o.sleep(o.waitMs); o.flush(); }
    const rows = read(name);
    got = rows.slice(1).filter(r => String(r[0] || '').trim() !== '').length;
    differ = 0;
    if (got >= want) {
      for (let r = 1; r < written.length; r++) {
        if (cols.some(c => shownText_(written[r][c]).trim() !== String((rows[r] || [])[c] == null ? '' : rows[r][c]).trim())) differ++;
      }
      if (!differ) return rows;
    }
  }
  if (got < want) throw new Error("The '" + name + "' tab read back " + got + ' of ' + want + ' rows after ' + o.tries + ' tries, so the Equipment Tracker and Dashboard data were not rebuilt (the last good copies are kept). Run the site again.');
  throw new Error("The '" + name + "' tab doesn't show what the engine wrote (" + differ + ' of ' + want + " rows differ): another script wrote it. Is the site's own generateChecklistMatrix still running (the call at the end of fetchAndUpdateCxAlloyData, or a trigger)? Remove it, then run the site again. The Equipment Tracker and Dashboard data were not rebuilt.");
}

// The site's CxAlloy data tabs, as row counts (ARC-707). Taken before and
// after the engine reads them: if they changed, the site's fetch was writing
// while the engine read, and what was read may be partial.
const SITE_DATA_TABS = ['Equipment', 'Checklists', 'Tests', 'Issues', 'Asset Matrix'];
function siteDataCounts_(ss) {
  return SITE_DATA_TABS.map(n => { const sh = ss.getSheetByName(n); return n + ' ' + (sh ? sh.getLastRow() : 'no tab'); }).join(', ');
}

// Number of rows that differ between the site's own tab and the engine's tab,
// matched on the first keyCols columns. Compares what the cells show. When
// detail is given, adds [tab, row key, column, site value, engine value] for
// each differing cell (a row only one side has is one entry).
function compareTabs_(ss, liveName, engineName, keyCols, detail) {
  const a = ss.getSheetByName(liveName), b = ss.getSheetByName(engineName);
  if (!a || !b) return 0;
  const rowsOf = sh => {
    const v = sh.getDataRange().getDisplayValues();
    const m = {};
    v.slice(1).forEach(r => { m[r.slice(0, keyCols).join(' | ')] = r; });
    return { head: v[0] || [], rows: m };
  };
  const A = rowsOf(a), B = rowsOf(b);
  const add = (key, col, x, y) => { if (detail) detail.push([liveName, key, col, x, y]); };
  if (A.head.join('\u0001') !== B.head.join('\u0001')) { // column layout differs
    add('(header row)', '', A.head.join(' | '), B.head.join(' | '));
    return Object.keys(B.rows).length || 1;
  }
  const keys = new Set(Object.keys(A.rows).concat(Object.keys(B.rows)));
  let n = 0;
  keys.forEach(k => {
    const x = A.rows[k], y = B.rows[k];
    if (x && y && x.join('\u0001') === y.join('\u0001')) return;
    n++;
    if (!x) return add(k, '(row only in the engine)', '', y.join(' | '));
    if (!y) return add(k, '(row only in the site)', x.join(' | '), '');
    A.head.forEach((h, i) => { if (x[i] !== y[i]) add(k, h, x[i], y[i]); });
  });
  return n;
}

// Adds a shadow run's differing cells to the Engine Sheet's Shadow Diff tab
// (ARC-679). Skipped when they are the same as the site's last logged run,
// unless always (a run started from the menu).
function logShadowDiff_(site, detail, always) {
  const props = PropertiesService.getScriptProperties();
  const sig = detail.length + ':' + Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, JSON.stringify(detail)));
  const prop = 'SHADOW_DIFF_SIG_' + site.key;
  if (!always && props.getProperty(prop) === sig) return;
  props.setProperty(prop, sig);
  const engine = SpreadsheetApp.getActiveSpreadsheet();
  const sh = ensureTab_(engine, SHADOW_DIFF_TAB, SHADOW_DIFF_HEADERS);
  const now = new Date();
  const head = [now, site.key, ENGINE_VERSION];
  let rows = detail.slice(0, SHADOW_DIFF_MAX_ROWS).map(d => head.concat(d));
  if (detail.length > SHADOW_DIFF_MAX_ROWS) rows.push(head.concat(['', '', '', (detail.length - SHADOW_DIFF_MAX_ROWS) + ' more differences not listed', '']));
  if (!rows.length) rows = [head.concat(['', '', '', 'No differences', ''])];
  // Cell text is written as text, so a value like "=1" or "1/2" stays as shown.
  const at = sh.getLastRow() + 1;
  sh.getRange(at, 2, rows.length, SHADOW_DIFF_HEADERS.length - 1).setNumberFormat('@');
  sh.getRange(at, 1, rows.length, SHADOW_DIFF_HEADERS.length).setValues(rows.map(r => r.map((v, i) => i === 0 ? v : String(v))));
}

// ---------------------------------------------------------------------------
// Reading a site's Sheet
// ---------------------------------------------------------------------------

// The hours per asset type as the "Duration" tab would give them:
// [headers, ...rows]. table is null when the site Sheet's tab should be used.
function readDurations_(siteKey) {
  const r = readLaunchPadSetting_('launchpad_schedule_config', 'durations', siteKey);
  if (r.why) return { table: null, note: 'site Sheet (' + r.why + ')' };
  const t = r.value;
  if (!t || !Array.isArray(t.headers) || !t.headers.length || !Array.isArray(t.rows) || !t.rows.length) return { table: null, note: 'site Sheet (none saved in LaunchPad)' };
  const headers = t.headers.map(h => String(h == null ? '' : h));
  const rows = t.rows.map(row => headers.map((h, i) => { const v = Array.isArray(row) ? row[i] : undefined; return v == null ? '' : v; }));
  return { table: [headers].concat(rows), note: 'LaunchPad (' + rows.length + ' asset types)' };
}

// opts.phaseRulesLP: the Schedule's phase rules from LaunchPad, used in
// place of the "Phase Rules LP" tab (which is then not needed).
// opts.duration: the hours per asset type from LaunchPad, used in place of
// the "Duration" tab.
function readSiteInputs_(ss, opts) {
  opts = opts || {};
  const values = name => { const sh = ss.getSheetByName(name); return sh ? sh.getDataRange().getValues() : null; };
  const display = name => { const sh = ss.getSheetByName(name); return sh ? sh.getDataRange().getDisplayValues() : null; };
  const inputs = {
    settings: values('Settings') || values('Setup Page'),
    // As shown (ARC-833), so asset names stay text.
    checklists: display('Checklists'),
    tests: display('Tests') || [],
    issues: display('Issues') || [],
    equipment: display('Equipment') || [],
    phaseRules: values('Phase Rules'),
    phaseRulesLP: opts.phaseRulesLP || values('Phase Rules LP'),
    duration: opts.duration || values('Duration') || [],
    assetMatrix: display('Asset Matrix'),
    typeMapping: display('Checklist Type Mapping')
  };
  const missing = [];
  if (!inputs.settings) missing.push("'Settings'");
  if (!inputs.checklists) missing.push("'Checklists'");
  // No Phase Rules / Phase Rules LP tab is fine (ARC-717): a level with no
  // rules in LaunchPad either gets "No Rule Matched / N/A".
  // No Asset Matrix tab is fine (ARC-711): Gate / Support by checklist type.
  if (missing.length) throw new Error('Site Sheet is missing tab(s): ' + missing.join(', '));
  return inputs;
}

// ---------------------------------------------------------------------------
// Calculations (pure: arrays in, arrays out). Port of the site script's
// readAssetMatrix_, readChecklistTypeMapping_ and generateChecklistMatrix.
// ---------------------------------------------------------------------------

// Row 1 = merged "Level 2/3/4" phase labels (first cell of each merge),
// row 2 = the type label per column. Returns [{ col, phase, label }].
function parseMatrixTypeColumns_(data) {
  if (!data || data.length < 2) return [];
  const phaseRow = data[0], typeRow = data[1];
  const colPhase = [];
  let currentPhase = '';
  for (let c = 0; c < phaseRow.length; c++) {
    const m = String(phaseRow[c] || '').trim().match(/level\s*(\d)/i);
    if (m) currentPhase = 'L' + m[1];
    colPhase.push(currentPhase);
  }
  const typeCols = [];
  for (let c = 1; c < typeRow.length; c++) {
    const label = String(typeRow[c] || '').trim();
    const phase = colPhase[c];
    if (label && phase) typeCols.push({ col: c, phase: phase, label: label });
  }
  return typeCols;
}

function readAssetMatrix_(data) {
  const empty = { assets: new Set(), requirements: {}, typesByPhase: { L2: [], L3: [], L4: [] } };
  if (!data || data.length < 3) return empty;
  const typeCols = parseMatrixTypeColumns_(data);
  const typesByPhase = { L2: [], L3: [], L4: [] };
  typeCols.forEach(tc => {
    if (!typesByPhase[tc.phase]) typesByPhase[tc.phase] = [];
    if (!typesByPhase[tc.phase].includes(tc.label)) typesByPhase[tc.phase].push(tc.label);
  });
  const assets = new Set();
  const requirements = {};
  for (let r = 2; r < data.length; r++) {
    const assetName = String(data[r][0] || '').trim();
    if (!assetName) continue;
    assets.add(assetName);
    requirements[assetName] = {};
    typeCols.forEach(tc => {
      if (String(data[r][tc.col] || '').trim().toLowerCase() === 'x') {
        if (!requirements[assetName][tc.phase]) requirements[assetName][tc.phase] = new Set();
        requirements[assetName][tc.phase].add(tc.label);
      }
    });
  }
  return { assets, requirements, typesByPhase };
}

function readChecklistTypeMapping_(data) {
  const map = {};
  if (!data) return map;
  const typeCols = parseMatrixTypeColumns_(data);
  if (!typeCols.length) return map;
  for (let r = 2; r < data.length; r++) {
    const name = String(data[r][0] || '').trim();
    if (!name) continue;
    typeCols.forEach(tc => {
      if (String(data[r][tc.col] || '').trim().toLowerCase() === 'x') {
        if (!map[name]) map[name] = [];
        map[name].push({ phase: tc.phase, label: tc.label });
      }
    });
  }
  return map;
}

// "L2"/"L3" in a template name is a Level marker; "i2"/"i3" is a different,
// non-Level marker.
function detectTemplatePhaseMarker_(name) {
  const m = name.match(/\b([il])(\d)\b/i);
  if (!m) return null;
  return (m[1].toLowerCase() === 'i' ? 'I' : 'L') + m[2];
}

// With no Asset Matrix (ARC-711): each checklist's and test's level and
// Gate / Support group, as LaunchPad's Open item rules sort them
// (buildReadiness_'s isGate and testKind). trackerCfg: the tracker config
// from LaunchPad, or null for the built-in rules. Returns
// { checklist(typeName, templateName, name), test(name) }, each giving
// { phase, label } ('Gate' or 'Support') or null when it fits no level.
const LEGACY_GROUPS = ['Gate', 'Support'];
function legacyGroups_(trackerCfg) {
  const cfg = trackerCfg || {};
  const gateOn = lv => cfg['showL' + lv + 'Gate'] !== false;
  const ctg = cfg.checklistTypeGroups;
  const gateNames = ctg && typeof ctg === 'object' ? ['l2Gate', 'l3Gate', 'l4Gate'].reduce((a, k) => a.concat(Array.isArray(ctg[k]) ? ctg[k] : []), []).map(x => rdLow(x && typeof x === 'object' ? x.name : x)).filter(Boolean) : [];
  const gateTypes = gateNames.length ? new Set(gateNames) : null;
  const tkw = cfg.testTypeKeywords;
  const tGate = rdListNames_(tkw && tkw.l4Gate).map(rdLow).filter(Boolean), tSupp = rdListNames_(tkw && tkw.l4Supp).map(rdLow).filter(Boolean);
  // A type listed under a level's Gate or Support (Phase rules > Checklist
  // types) is in that level, as buildReadiness_'s clLevel. SAN's types
  // ("Pre-Functional") name no level, so those assets got no tracker row.
  const typeLevel = new Map();
  if (ctg && typeof ctg === 'object') ['2', '3', '4'].forEach(lv => ['l' + lv + 'Gate', 'l' + lv + 'Supp'].forEach(k => rdListNames_(ctg[k]).forEach(n => { if (!typeLevel.has(rdLow(n))) typeLevel.set(rdLow(n), lv); })));
  const levelOf = (typeName, templateName, name) => {
    const listed = typeLevel.get(rdLow(typeName));
    if (listed) return listed;
    const t = String(typeName || '');
    let m = t.match(/^L(\d)/i) || t.match(/Level\s*(\d)/i);
    if (m) return m[1];
    const marker = templateName ? detectTemplatePhaseMarker_(String(templateName)) : null;
    if (marker) return marker.charAt(0) === 'L' ? marker.charAt(1) : null; // "i2" is not a Level
    return rdLevelOf({ name: name });
  };
  return {
    checklist: (typeName, templateName, name) => {
      const lv = levelOf(typeName, templateName, name);
      if (lv !== '2' && lv !== '3') return null; // Level 4 is tests
      const t = rdLow(typeName);
      const gate = gateOn(lv) && (gateTypes ? gateTypes.has(t) : /\b(tag|gate)\b/.test(t));
      return { phase: 'L' + lv, label: gate ? 'Gate' : 'Support' };
    },
    test: name => {
      const n = rdLow(name);
      if (gateOn('4') && tGate.some(x => n.indexOf(x) > -1)) return { phase: 'L4', label: 'Gate' };
      return (tSupp.length ? tSupp.some(x => n.indexOf(x) > -1) : true) ? { phase: 'L4', label: 'Support' } : null;
    }
  };
}

// One label per asset (ARC-829), in the order given: its name, or when
// another asset has the same name "Name (Type)", and "Name (Type, id)" when
// the type is shared too. assets: [{ name, type, id }].
function assetLabels_(assets) {
  const count = {}, countTyped = {};
  const typed = a => a.name + ' (' + (a.type || 'no type') + ')';
  assets.forEach(a => { count[a.name] = (count[a.name] || 0) + 1; countTyped[typed(a)] = (countTyped[typed(a)] || 0) + 1; });
  return assets.map(a => {
    if (count[a.name] < 2) return a.name;
    if (countTyped[typed(a)] < 2 || !a.id) return typed(a);
    return a.name + ' (' + (a.type || 'no type') + ', ' + a.id + ')';
  });
}

function computeEquipment_(inp) {
  const settingsData = inp.settings;
  const rawData = inp.checklists;
  const testsData = inp.tests;
  const issuesData = inp.issues;
  const equipData = inp.equipment;

  // --- Settings lists ---
  const settingsHeaders = settingsData[0] || [];
  function getSettingsList(headerName) {
    const list = [];
    let idx = settingsHeaders.indexOf(headerName);
    if (idx === -1 && headerName === 'Checklist Open Statuses') idx = settingsHeaders.indexOf('Open Statuses');
    if (idx !== -1) {
      for (let i = 1; i < settingsData.length; i++) {
        const val = settingsData[i][idx];
        if (val !== undefined && val !== '' && typeof val !== 'boolean') list.push(val.toString().trim().toLowerCase());
      }
    }
    return list;
  }
  // LaunchPad's lists when it has them (ARC-632), else the Settings tab's.
  const lp = inp.statusLists || null;
  const listOf = (lpKey, sheetList) => lp ? statusListNames_(lp, lpKey).map(n => n.toLowerCase()) : sheetList();
  const checklistOpenStatuses = listOf('openStatuses', () => getSettingsList('Checklist Open Statuses'));
  const checklistClosedStatuses = listOf('closedStatuses', () => getSettingsList('Checklist Complete Statuses').length ? getSettingsList('Checklist Complete Statuses') : getSettingsList('Checklist Closed Statuses'));
  const checklistCxCompleteStatuses = listOf('cxCompleteStatuses', () => getSettingsList('Checklist Cx Complete Statuses').length ? getSettingsList('Checklist Cx Complete Statuses') : getSettingsList('Cx Complete Status'));
  // LaunchPad's Test Open list when it has one (ARC-698), else the Settings tab's.
  const testOpenStatuses = lp && statusListNames_(lp, 'testOpenStatuses').length ? statusListNames_(lp, 'testOpenStatuses').map(n => n.toLowerCase()) : getSettingsList('Test Open Statuses');
  const issueOpenStatuses = listOf('issueOpenStatuses', () => getSettingsList('Issue Open Statuses'));
  const issueClosedStatuses = listOf('issueClosedStatuses', () => getSettingsList('Issue Closed Statuses'));
  const gatingIssueTerms = listOf('gatingIssues', () => getSettingsList('Gating Issues'));
  const nonGatingIssueTerms = listOf('nonGatingIssues', () => getSettingsList('Non-Gating Issues'));

  let areaPrefix = '';
  const areaPrefixIdx = settingsHeaders.indexOf('Area Prefix');
  if (areaPrefixIdx !== -1) {
    for (let i = 1; i < settingsData.length; i++) {
      const val = settingsData[i][areaPrefixIdx];
      if (val !== undefined && val !== '' && typeof val !== 'boolean') { areaPrefix = val.toString().toLowerCase(); break; }
    }
  }

  // With assets in the Asset Matrix, only those, with its checklist types;
  // with none, every asset, Gate / Support per level (ARC-711).
  const assetMatrix = readAssetMatrix_(inp.assetMatrix);
  const useMatrix = assetMatrix.assets.size > 0;
  const legacy = useMatrix ? null : legacyGroups_(inp.trackerCfg);
  const templateMapping = readChecklistTypeMapping_(inp.typeMapping);

  const activeCategories = [];
  ['L2', 'L3', 'L4'].forEach(phase => {
    (useMatrix ? assetMatrix.typesByPhase[phase] || [] : LEGACY_GROUPS).forEach(label => {
      activeCategories.push({ name: phase + ' ' + label, phase: phase, label: label, gate: useMatrix ? label.toLowerCase() === 'tag' : label === 'Gate', maxCols: 10, source: phase === 'L4' ? 'Tests' : 'Checklists', searchTerms: [label.toLowerCase()] });
    });
  });
  if (activeCategories.length === 0 && issuesData.length === 0) throw new Error('No checklist types in the Asset Matrix tab and no Issues data.');

  // --- Duration per asset type ---
  const durationData = inp.duration;
  const durationMap = {};
  if (durationData.length > 1) {
    const dHeaders = durationData[0].map(h => h.toString().trim().toLowerCase());
    let tIdx = dHeaders.indexOf('asset types'); if (tIdx === -1) tIdx = dHeaders.indexOf('asset type');
    let l2Idx = dHeaders.indexOf('duration l2'); if (l2Idx === -1) l2Idx = dHeaders.indexOf('l2');
    let l3Idx = dHeaders.indexOf('duration l3'); if (l3Idx === -1) l3Idx = dHeaders.indexOf('l3');
    let l4Idx = dHeaders.indexOf('duration l4'); if (l4Idx === -1) l4Idx = dHeaders.indexOf('l4');
    if (tIdx !== -1) {
      for (let i = 1; i < durationData.length; i++) {
        const t = durationData[i][tIdx] ? durationData[i][tIdx].toString().trim().toLowerCase() : '';
        if (t) durationMap[t] = { L2: l2Idx !== -1 ? durationData[i][l2Idx] : '', L3: l3Idx !== -1 ? durationData[i][l3Idx] : '', L4: l4Idx !== -1 ? durationData[i][l4Idx] : '' };
      }
    }
  }

  // --- Equipment: area, CxAlloy IDs, type ---
  const equipMap = {}, labelById = {}, labelsByName = {};
  if (equipData.length > 0) {
    const eqHeaders = equipData[0].map(h => h.toString().toLowerCase().trim());
    let nameIdx = eqHeaders.indexOf('asset'); if (nameIdx === -1) nameIdx = eqHeaders.indexOf('name');
    let areaIdx = eqHeaders.indexOf('area'); if (areaIdx === -1) areaIdx = eqHeaders.indexOf('space');
    let projIdIdx = eqHeaders.indexOf('project_id'); if (projIdIdx === -1) projIdIdx = eqHeaders.indexOf('project id');
    let equipIdIdx = eqHeaders.indexOf('equipment_id'); if (equipIdIdx === -1) equipIdIdx = eqHeaders.indexOf('equipment id'); if (equipIdIdx === -1) equipIdIdx = eqHeaders.indexOf('id');
    let typeIdx = eqHeaders.indexOf('type'); if (typeIdx === -1) typeIdx = eqHeaders.indexOf('asset type');
    if (nameIdx !== -1) {
      const rows = equipData.slice(1).filter(row => row[nameIdx] && row[nameIdx].toString().trim());
      const labels = assetLabels_(rows.map(row => ({
        name: row[nameIdx].toString().trim(),
        type: typeIdx !== -1 && row[typeIdx] ? row[typeIdx].toString().trim() : '',
        id: equipIdIdx !== -1 && row[equipIdIdx] ? row[equipIdIdx].toString().trim() : ''
      })));
      rows.forEach((row, i) => {
        const eqName = row[nameIdx].toString().trim(), label = labels[i];
        const eqId = equipIdIdx !== -1 && row[equipIdIdx] ? row[equipIdIdx].toString().trim() : '';
        if (eqId) labelById[eqId] = label;
        (labelsByName[eqName] = labelsByName[eqName] || []).push(label);
        equipMap[label] = {
          Name: eqName,
          Area: areaIdx !== -1 && row[areaIdx] ? row[areaIdx].toString().trim() : '',
          ProjectID: projIdIdx !== -1 && row[projIdIdx] ? row[projIdIdx].toString().trim() : '',
          EquipmentID: equipIdIdx !== -1 && row[equipIdIdx] ? row[equipIdIdx].toString().trim() : '',
          Type: typeIdx !== -1 && row[typeIdx] ? row[typeIdx].toString().trim() : ''
        };
      });
    }
  }
  // The row a checklist, test or issue belongs to: its asset_key (the
  // asset's equipment_id), else its asset name (ARC-829).
  function assetOf(row, iKey, iName) {
    const key = iKey !== -1 && row[iKey] != null ? row[iKey].toString().trim() : '';
    if (key && labelById[key]) return labelById[key];
    const name = iName !== -1 && row[iName] != null ? row[iName].toString().trim() : '';
    return name && labelsByName[name] ? labelsByName[name][0] : name;
  }

  // --- Phase rules ---
  function parseRulesSheet(dataArray, sheetName) {
    if (!dataArray || dataArray.length < 2) return [];
    const headers = dataArray[0].map(h => h.toString().toLowerCase().trim());
    const idx = f => headers.findIndex(f);
    const rIdxPhase = idx(h => h.includes('phase') && !h.includes('chk'));
    const rIdxPrev = idx(h => h.includes('prev'));
    const rIdxGate = idx(h => h.includes('gate cl'));
    const rIdxSupp = idx(h => h.includes('support cl'));
    const rIdxSuppPending = idx(h => h.includes('pend. cx') || h.includes('pending cx') || (h.includes('supp') && h.includes('pend')));
    const rIdxGating = idx(h => h.includes('max gating') || (h.includes('gating issue') && !h.includes('non') && !h.includes('include')));
    const rIdxNonGating = idx(h => (h.includes('non-gating') || h.includes('non gating')) && !h.includes('include')); // not 'Include Non-Gating Issues' (ARC-666)
    const rIdxIncCHKs = idx(h => h.includes('include open chk'));
    const rIdxIncIssues = idx(h => h.includes('include open gating'));
    const rIdxResult = idx(h => h.includes('result'));
    if (rIdxResult === -1) throw new Error("No 'Resulting Status' column in the '" + sheetName + "' tab.");
    const rules = [];
    for (let r = 1; r < dataArray.length; r++) {
      const row = dataArray[r];
      if (row[0] !== true) continue;
      rules.push({
        phase: rIdxPhase !== -1 ? (row[rIdxPhase] || '').toString().trim().toUpperCase() : '',
        prevCond: rIdxPrev !== -1 ? (row[rIdxPrev] || '').toString().trim() : '',
        gateCond: rIdxGate !== -1 ? row[rIdxGate] : '',
        supportCond: rIdxSupp !== -1 ? row[rIdxSupp] : '',
        supportPendingCond: rIdxSuppPending !== -1 ? row[rIdxSuppPending] : '',
        gatingIssueCond: rIdxGating !== -1 ? row[rIdxGating] : '',
        nonGatingIssueCond: rIdxNonGating !== -1 ? row[rIdxNonGating] : '',
        includeOpenCHKs: rIdxIncCHKs !== -1 ? row[rIdxIncCHKs] === true : false,
        includeOpenIssues: rIdxIncIssues !== -1 ? row[rIdxIncIssues] === true : false,
        result: (row[rIdxResult] || '').toString().trim()
      });
    }
    return rules;
  }
  const activeRules = parseRulesSheet(inp.phaseRules, 'Phase Rules');
  const activeLPRules = parseRulesSheet(inp.phaseRulesLP, 'Phase Rules LP');

  function evalCondition(val, condStr) {
    if (condStr === undefined || condStr === '') return true;
    const m = condStr.toString().trim().replace(/^'/, '').match(/^(>=|<=|>|<|=)?\s*(\d+)$/);
    if (!m) return false;
    const op = m[1] || '<=', num = parseInt(m[2], 10);
    if (op === '>') return val > num;
    if (op === '<') return val < num;
    if (op === '>=') return val >= num;
    if (op === '<=') return val <= num;
    if (op === '=') return val === num;
    return false;
  }
  function evalPrevStatus(actualStatus, condStr) {
    if (!condStr || condStr.toString().trim() === '') return true;
    const str = condStr.toString().trim();
    const lowerStr = str.toLowerCase();
    if (lowerStr === 'n/a' || lowerStr === 'none' || lowerStr === '-') return true;
    const isNot = str.startsWith('!');
    const target = isNot ? str.substring(1).trim().toLowerCase() : lowerStr;
    const actual = (actualStatus || '').toString().trim().toLowerCase();
    return isNot ? !actual.includes(target) : actual.includes(target);
  }
  function getAssetArea(assetName) {
    const eq = equipMap[assetName];
    if (!eq || !eq.Area) return 'Other';
    const rawArea = eq.Area;
    if (areaPrefix !== '') {
      const idx = rawArea.toLowerCase().indexOf(areaPrefix);
      if (idx === -1) return 'Other';
      const extracted = rawArea.substring(idx + areaPrefix.length).trim();
      return extracted !== '' ? extracted : 'Other';
    }
    return rawArea;
  }

  // --- Assets (only those listed in the Asset Matrix, when it lists any) ---
  const assetMap = {};
  function initAsset(equipment) {
    const eq = equipMap[equipment];
    const cxName = eq ? eq.Name : equipment;
    if (useMatrix && !assetMatrix.assets.has(cxName)) return false;
    if (!assetMap[equipment]) {
      assetMap[equipment] = {
        Area: getAssetArea(equipment), Type: eq ? eq.Type : '', ProjectID: eq ? eq.ProjectID : '', EquipmentID: eq ? eq.EquipmentID : '',
        Issues: [], openCounts: {}, pendingCxCounts: {}, cxCompleteCounts: {}, openChecklists: {}, openGatingIssues: [],
        issueMetrics: { gatingOpen: 0, gatingClosed: 0, nonGatingOpen: 0, nonGatingClosed: 0 }
      };
      const required = assetMatrix.requirements[cxName] || {};
      activeCategories.forEach(cat => {
        if (useMatrix && (!required[cat.phase] || !required[cat.phase].has(cat.label))) return;
        assetMap[equipment][cat.name] = [];
        assetMap[equipment].openCounts[cat.name] = 0;
        assetMap[equipment].pendingCxCounts[cat.name] = 0;
        assetMap[equipment].cxCompleteCounts[cat.name] = 0;
        assetMap[equipment].openChecklists[cat.name] = [];
      });
    }
    return true;
  }

  // --- Checklists (L2, L3) ---
  if (rawData.length) {
    const h = rawData[0];
    const iId = h.indexOf('number'), iEq = h.indexOf('asset_name'), iKey = h.indexOf('asset_key'), iName = h.indexOf('name'), iTpl = h.indexOf('template_name'), iSt = h.indexOf('status'), iType = h.indexOf('type_name');
    if (iId !== -1 && iEq !== -1 && iName !== -1) {
      for (let j = 1; j < rawData.length; j++) {
        const row = rawData[j];
        const id = row[iId];
        const equipment = assetOf(row, iKey, iEq);
        const checklistName = row[iName] ? row[iName].toString().trim().toLowerCase() : '';
        const templateName = (iTpl !== -1 && row[iTpl]) ? row[iTpl].toString().trim() : '';
        const status = iSt !== -1 && row[iSt] ? row[iSt].toString().trim().toLowerCase() : '';
        if (equipment === '') continue;
        if (!initAsset(equipment)) continue;
        const mappedEntries = templateName ? (templateMapping[templateName] || null) : null;
        const marker = templateName ? detectTemplatePhaseMarker_(templateName) : null;
        const isNonLevelTemplate = !!marker && marker.charAt(0) === 'I';
        const group = legacy ? legacy.checklist(iType !== -1 ? row[iType] : '', templateName, checklistName) : null;
        activeCategories.forEach(cat => {
          if (cat.source !== 'Checklists') return;
          if (!assetMap[equipment][cat.name]) return;
          if (isNonLevelTemplate) return;
          const matches = legacy
            ? !!group && group.phase === cat.phase && group.label === cat.label
            : mappedEntries
              ? mappedEntries.some(m => m.phase === cat.phase && m.label.toLowerCase() === cat.label.toLowerCase())
              : cat.searchTerms.some(term => checklistName.includes(term));
          if (!matches) return;
          assetMap[equipment][cat.name].push(id);
          if (checklistOpenStatuses.includes(status)) {
            assetMap[equipment].openCounts[cat.name]++;
            assetMap[equipment].openChecklists[cat.name].push(id);
          } else if (checklistClosedStatuses.includes(status) && !checklistCxCompleteStatuses.includes(status)) {
            assetMap[equipment].pendingCxCounts[cat.name]++;
          } else if (checklistCxCompleteStatuses.includes(status)) {
            assetMap[equipment].cxCompleteCounts[cat.name]++;
          }
        });
      }
    }
  }

  // --- Tests (L4) ---
  if (testsData.length > 0) {
    const h = testsData[0];
    const iId = h.indexOf('number'), iEq = h.indexOf('asset_name'), iKey = h.indexOf('asset_key'), iName = h.indexOf('name'), iSt = h.indexOf('status');
    if (iId !== -1 && iEq !== -1 && iName !== -1) {
      for (let k = 1; k < testsData.length; k++) {
        const row = testsData[k];
        const id = row[iId];
        const equipment = assetOf(row, iKey, iEq);
        const nameStr = row[iName] ? row[iName].toString().toLowerCase() : '';
        const status = iSt !== -1 && row[iSt] ? row[iSt].toString().trim().toLowerCase() : '';
        if (equipment === '') continue;
        if (!initAsset(equipment)) continue;
        const group = legacy ? legacy.test(nameStr) : null;
        activeCategories.forEach(cat => {
          if (cat.source !== 'Tests') return;
          if (!assetMap[equipment][cat.name]) return;
          if (legacy ? !group || group.label !== cat.label : !cat.searchTerms.some(term => nameStr.includes(term))) return;
          assetMap[equipment][cat.name].push(id);
          if (testOpenStatuses.includes(status)) {
            assetMap[equipment].openCounts[cat.name]++;
            assetMap[equipment].openChecklists[cat.name].push(id);
          }
        });
      }
    }
  }

  // --- Issues ---
  let maxIssues = 0;
  if (issuesData.length > 0) {
    const h = issuesData[0];
    const iId = h.indexOf('name'), iEq = h.indexOf('asset_name'), iKey = h.indexOf('asset_key'), iPri = h.indexOf('priority'), iSt = h.indexOf('status');
    if (iId !== -1 && iEq !== -1) {
      for (let x = 1; x < issuesData.length; x++) {
        const row = issuesData[x];
        const id = row[iId];
        const equipment = assetOf(row, iKey, iEq);
        const priorityStr = iPri !== -1 && row[iPri] ? row[iPri].toString().toLowerCase().trim() : '';
        const statusStr = iSt !== -1 && row[iSt] ? row[iSt].toString().toLowerCase().trim() : '';
        if (equipment === '') continue;
        if (!initAsset(equipment)) continue;
        const a = assetMap[equipment];
        a.Issues.push(id);
        const isGating = gatingIssueTerms.some(term => priorityStr.includes(term));
        const isNonGating = nonGatingIssueTerms.some(term => priorityStr.includes(term));
        const isOpen = issueOpenStatuses.includes(statusStr);
        const isClosed = issueClosedStatuses.includes(statusStr);
        if (isGating && isOpen) { a.issueMetrics.gatingOpen++; a.openGatingIssues.push(id); }
        if (isGating && isClosed) a.issueMetrics.gatingClosed++;
        if (isNonGating && isOpen) a.issueMetrics.nonGatingOpen++;
        if (isNonGating && isClosed) a.issueMetrics.nonGatingClosed++;
      }
    }
  }
  // Every asset in scope gets a row, even with no checklists, tests or issues
  // yet (ARC-779): their levels show "N/A" below.
  // A name in the Asset Matrix covers every asset with that name (ARC-829).
  (useMatrix ? [].concat(...Array.from(assetMatrix.assets).map(n => labelsByName[n] || [n])) : Object.keys(equipMap)).forEach(name => initAsset(name));
  for (const asset in assetMap) if (assetMap[asset].Issues.length > maxIssues) maxIssues = assetMap[asset].Issues.length;

  // --- Phase status from the rules. Returns { text, result } where result
  // is the rule's own Resulting Status (used for the summary counts). ---
  const NO_RULE = 'No Rule Matched / N/A';
  // A level the asset has no checklists for (Level 4: no tests) shows N/A,
  // whatever its issues or the rules say (ARC-780).
  const NO_CHK = 'N/A';
  const noChk = { text: NO_CHK, result: NO_CHK };
  const levelHasChk = (a, phase) => activeCategories.some(cat => cat.phase === phase && Array.isArray(a[cat.name]) && a[cat.name].length > 0);
  function determinePhaseStatus(phase, a, prevStatusTextOnly, ruleSet) {
    let gateCount = 0, supportCount = 0, pendingCxCount = 0;
    activeCategories.forEach(cat => {
      if (cat.phase !== phase) return;
      if (a.openCounts[cat.name] === undefined) return;
      if (cat.gate) gateCount += a.openCounts[cat.name] || 0;
      else { supportCount += a.openCounts[cat.name] || 0; pendingCxCount += a.pendingCxCounts[cat.name] || 0; }
    });
    const rules = ruleSet.filter(r => r.phase === phase);
    for (let i = 0; i < rules.length; i++) {
      const r = rules[i];
      if (evalPrevStatus(prevStatusTextOnly, r.prevCond) && evalCondition(gateCount, r.gateCond) && evalCondition(supportCount, r.supportCond) &&
          evalCondition(pendingCxCount, r.supportPendingCond) && evalCondition(a.issueMetrics.gatingOpen, r.gatingIssueCond) &&
          evalCondition(a.issueMetrics.nonGatingOpen, r.nonGatingIssueCond)) {
        const details = [];
        if (r.includeOpenCHKs) {
          let open = [];
          activeCategories.forEach(cat => {
            if (cat.phase !== phase || cat.gate) return;
            if (a.openChecklists[cat.name]) open = open.concat(a.openChecklists[cat.name]);
          });
          if (open.length > 0) details.push('Open CHK(s): ' + open.join(', '));
        }
        if (r.includeOpenIssues && a.openGatingIssues.length > 0) details.push('Open Gating Issue(s): ' + a.openGatingIssues.join(', '));
        const items = details.join(' | ');
        let text = r.result;
        if (items !== '') text = (r.result.endsWith('-') || r.result.endsWith(':')) ? r.result + ' ' + items : r.result + '' + items;
        return { text: text, result: r.result };
      }
    }
    return { text: NO_RULE, result: NO_RULE };
  }
  function link(a, statusText) {
    if (a.ProjectID && a.EquipmentID) {
      const url = 'https://' + (inp.cxHost || 'google.cxalloy.com') + '/project/' + a.ProjectID + '/equipment/' + a.EquipmentID;
      return '=HYPERLINK("' + url + '", "' + statusText.replace(/"/g, '""') + '")';
    }
    return statusText;
  }

  // --- Headers ---
  const phases = ['L2', 'L3', 'L4'];
  const outHeaders = ['Asset', 'Area'];
  const countHeaders = ['Asset', 'Area'];
  const lpDataHeaders = ['Phase', 'Asset', 'Status', 'Duration'];
  // The Equipment Status Tracker's lines (ARC-694), laid out as LP_Data's,
  // with the rules each status came from.
  const estDataHeaders = ['Phase', 'Asset', 'Status', 'Duration', 'Rules'];
  phases.forEach(phase => {
    const cats = activeCategories.filter(c => c.phase === phase);
    cats.forEach(cat => {
      for (let c = 1; c <= cat.maxCols; c++) outHeaders.push(cat.name + ' CL ' + c);
      countHeaders.push(cat.name + ' Open');
    });
    if (cats.length > 0) outHeaders.push(phase + ' Overall Status');
  });
  for (let i = 1; i <= maxIssues; i++) outHeaders.push('Issue ' + i);
  countHeaders.push('Gating Issues Open', 'Gating Issues Closed', 'Non-Gating Issues Open', 'Non-Gating Issues Closed');
  countHeaders.push('L2 Overall Status', 'L3 Overall Status', 'L4 Overall Status');

  const outputData = [outHeaders], countData = [countHeaders], lpData = [lpDataHeaders], estData = [estDataHeaders];
  const tally = { assets: 0, openChk: 0, gatingOpen: 0, nonGatingOpen: 0, L2: {}, L3: {}, L4: {} };
  // Asset -> { L2: { badge }, ... } from the tracker's LaunchPad rules.
  const tones = {};

  // --- Rows ---
  for (const asset in assetMap) {
    const a = assetMap[asset];
    let rowOut = [asset, a.Area];
    const rowCount = [asset, a.Area];
    const na = { 'Level 2': !levelHasChk(a, 'L2'), 'Level 3': !levelHasChk(a, 'L3'), 'Level 4': !levelHasChk(a, 'L4') };
    // N/A for display only: the rules' result still feeds the next level.
    const shown = (name, s) => na[name] ? noChk : s;

    // The tracker's status from LaunchPad's Equipment Status Tracker phase
    // rules (ARC-691) for each level that has them; the Phase Rules tab
    // otherwise. Either feeds the next level's "previous status" condition.
    // LaunchPad's rules find the asset by its equipment_id, so assets with
    // the same name get their own results (ARC-829).
    const rdKey = a.EquipmentID || asset;
    const estSrc = {};
    const fromEst = (name, s) => {
      if (na[name]) estSrc[name] = name === 'Level 4' ? 'No tests for this level' : 'No checklists for this level';
      const r = inp.estReadiness && inp.estReadiness.status(name, rdKey); if (!na[name]) estSrc[name] = r ? 'LaunchPad phase rules' : 'Phase Rules tab'; return r || s;
    };
    const l2r = fromEst('Level 2', determinePhaseStatus('L2', a, '', activeRules));
    const l3r = fromEst('Level 3', determinePhaseStatus('L3', a, l2r.text, activeRules));
    const l4r = fromEst('Level 4', determinePhaseStatus('L4', a, l3r.text, activeRules));
    const l2 = shown('Level 2', l2r), l3 = shown('Level 3', l3r), l4 = shown('Level 4', l4r);
    if (inp.estReadiness) {
      const t = {};
      [['L2', 'Level 2'], ['L3', 'Level 3'], ['L4', 'Level 4']].forEach(([p, n]) => { const x = inp.estReadiness.tone(n, rdKey); if (x && x.badge && !na[n]) t[p] = x; });
      if (Object.keys(t).length) tones[asset] = t;
    }
    const statusMap = { L2: link(a, l2.text), L3: link(a, l3.text), L4: link(a, l4.text) };

    const l2LP = determinePhaseStatus('L2', a, '', activeLPRules);
    const l3LP = determinePhaseStatus('L3', a, l2LP.text, activeLPRules);
    const l4LP = determinePhaseStatus('L4', a, l3LP.text, activeLPRules);
    // LP_Data's status from LaunchPad's Open item rules (ARC-680) for each
    // level that has them; the Phase Rules LP status otherwise (it still
    // feeds the next level's "previous status" condition either way).
    const fromRules = (name, s) => shown(name, (inp.readiness && inp.readiness.status(name, rdKey)) || s);
    const s2 = fromRules('Level 2', l2LP), s3 = fromRules('Level 3', l3LP), s4 = fromRules('Level 4', l4LP);

    let openChk = 0;
    phases.forEach(phase => {
      const cats = activeCategories.filter(c => c.phase === phase);
      cats.forEach(cat => {
        const list = a[cat.name];
        if (list === undefined) {
          for (let c = 1; c <= cat.maxCols; c++) rowOut.push('');
          rowCount.push('');
          return;
        }
        const slice = list.slice(0, cat.maxCols);
        while (slice.length < cat.maxCols) slice.push('');
        rowOut = rowOut.concat(slice);
        rowCount.push(a.openCounts[cat.name]);
        openChk += a.openCounts[cat.name] || 0;
      });
      if (cats.length > 0) rowOut.push(statusMap[phase]);
    });

    const issueSlice = a.Issues.slice();
    while (issueSlice.length < maxIssues) issueSlice.push('');
    rowOut = rowOut.concat(issueSlice);

    rowCount.push(a.issueMetrics.gatingOpen, a.issueMetrics.gatingClosed, a.issueMetrics.nonGatingOpen, a.issueMetrics.nonGatingClosed);
    rowCount.push(statusMap.L2, statusMap.L3, statusMap.L4);

    {
      const type = a.Type ? a.Type.toLowerCase() : '';
      const dur = p => durationMap[type] && durationMap[type][p] !== '' ? durationMap[type][p] + ' hours' : '';
      outputData.push(rowOut);
      countData.push(rowCount);
      lpData.push(['Level 2', asset, link(a, s2.text), dur('L2')]);
      lpData.push(['Level 3', asset, link(a, s3.text), dur('L3')]);
      lpData.push(['Level 4', asset, link(a, s4.text), dur('L4')]);
      estData.push(['Level 2', asset, statusMap.L2, dur('L2'), estSrc['Level 2']]);
      estData.push(['Level 3', asset, statusMap.L3, dur('L3'), estSrc['Level 3']]);
      estData.push(['Level 4', asset, statusMap.L4, dur('L4'), estSrc['Level 4']]);

      tally.assets++;
      tally.openChk += openChk;
      tally.gatingOpen += a.issueMetrics.gatingOpen;
      tally.nonGatingOpen += a.issueMetrics.nonGatingOpen;
      // LaunchPad shows Ready when no rule matches; drop a trailing "-" or ":".
      [['L2', s2], ['L3', s3], ['L4', s4]].forEach(([p, s]) => {
        const label = s.result === NO_RULE ? 'Ready' : (s.result.replace(/[\s:\-]+$/, '') || s.result);
        tally[p][label] = (tally[p][label] || 0) + 1;
      });
    }
  }

  // --- Summary: the numbers behind the Equipment cards (Phase Rules LP, or
  // the Open item rules for a level that has them) ---
  const summary = [['Module', 'Card', 'Value'],
    ['Equipment', 'Assets tracked', tally.assets],
    ['Equipment', 'Open checklists and tests', tally.openChk],
    ['Equipment', 'Open Gating Issues', tally.gatingOpen],
    ['Equipment', 'Open Non-Gating Issues', tally.nonGatingOpen]];
  phases.forEach(p => Object.keys(tally[p]).sort().forEach(res => summary.push(['Equipment', p + ' ' + res, tally[p][res]])));
  summary.push(['Engine', 'Version', ENGINE_VERSION], ['Engine', 'Built at', new Date().toISOString()]);

  return { outputData: outputData, countData: countData, lpData: lpData, estData: estData, summary: summary, tones: tones };
}

// ---------------------------------------------------------------------------
// Schedule status from LaunchPad's Open item rules (ARC-680).
//
// A port of schedule-readiness.js (schedRulesToV2 ... schedLineResult): the
// same rules, the same checklist types (Gate / Support) and status groups,
// over the same data LaunchPad reads (the Dashboard data built below by
// computeDashboard_), so the engine's status for a line follows the branch
// LaunchPad's own Open item rules follow. Change both together.
//
// rulesRaw: launchpad_schedule_config.readiness_rules.
// trackerCfg: the tracker config (status lists, checklistTypeGroups, the
//   showL2Gate ... switches), or null (LaunchPad's built-in lists, as
//   LaunchPad uses when a project has none saved).
// dash: computeDashboard_'s result (with checklist numbers, opts.ids).
// seals: the project's tamper seal rows (readSeals_), or none.
// An Open line lists what its conditions found, one bullet line per kind
// (ARC-681): checklist numbers, test and issue names, seal numbers.
// ---------------------------------------------------------------------------
const RD_GATE_TYPE = 'Gate (Tag)', RD_SUPPORT_TYPE = 'Support';
const RD_OUTS = ['ready', 'complete', 'open', 'warn', 'info', 'text'];
const RD_JOINS = { and: 'AND', xor: 'OR', or: 'AND/OR' };
// A branch's status badge (SCHED_BADGES in LaunchPad, ARC-693); a colour
// saved before (ARC-687) reads as the nearest badge.
const RD_BADGES = ['draft', 'notStarted', 'inProgress', 'partial', 'success', 'failure', 'closed', 'removed'];
const RD_COLOR_BADGE = { success: 'success', inProgress: 'inProgress', failure: 'failure', partial: 'partial', neutral: 'notStarted' };
const rdBadge_ = b => !b ? '' : RD_BADGES.indexOf(b.badge) > -1 ? b.badge : (RD_COLOR_BADGE[b.color] || '');
const RD_CL_STATE = { 'Open': 'Open', 'Not closed': 'Open', 'Ready to walk': 'Closed', 'Closed': 'Cx complete' };
const RD_FIELD_KEYS = { 'Asset type': ['type'], 'Asset phase': ['building_phase'], 'Area': ['space', 'area', 'location'] };
const RD_OLD_LEAVES = {
  chkL2: [{ item: 'checklist', ctype: 'Any type', level: 'L2', state: 'Open' }],
  chkL3: [{ item: 'checklist', ctype: 'Any type', level: 'L3', state: 'Open' }],
  chkL4: [{ item: 'test', level: 'L4', state: 'Open' }], // Level 4 is tests (ARC-698)
  tstL3: [{ item: 'test', level: 'L3', state: 'Not passed' }],
  tstL4: [{ item: 'test', level: 'L4', state: 'Not passed' }],
  tstFail: [{ item: 'test', level: 'L3', state: 'Failed' }, { item: 'test', level: 'L4', state: 'Failed' }],
  issGating: [{ item: 'issue', sev: 'Gating', state: 'Open' }],
  issNon: [{ item: 'issue', sev: 'Non-gating', state: 'Open' }],
  sealBroken: [{ item: 'seal', state: 'Broken' }],
  sealNotApplied: [{ item: 'seal', state: 'Not applied' }],
  sealReinspect: [{ item: 'seal', state: 'Re-inspection due' }]
};
const rdNorm = s => String(s == null ? '' : s).toUpperCase().replace(/[\s_\-./]+/g, '');
const rdLow = s => String(s == null ? '' : s).trim().toLowerCase();
let rdNidN = 0;
const rdNid = p => p + (++rdNidN);
const rdLevelOf = x => {
  const m = String(x.level || x.type || x.name || '').match(/(?:level|lvl|\bl)\s*-?\s*([234])/i);
  return m ? m[1] : null;
};
// A level's status name from LaunchPad (Settings > Schedule > Equivalent
// activity statuses, ARC-721), else the level itself ("L2").
function rdLevelName_(level, names) {
  const n = names && typeof names === 'object' ? String(names[String(level || '').toUpperCase()] || '').replace(/\s+/g, ' ').trim() : '';
  return n || level;
}
function rdListNames_(l) {
  const seen = new Set(), out = [];
  (Array.isArray(l) ? l : []).forEach(x => {
    const n = String(x && typeof x === 'object' ? (x.name == null ? '' : x.name) : (x == null ? '' : x)).trim();
    if (n && !seen.has(n.toLowerCase())) { seen.add(n.toLowerCase()); out.push(n); }
  });
  return out;
}
// schedGroupsFromConfig + schedGroupsOrDefault.
function rdGroups_(c) {
  const d = {
    checklist: { open: ['Not started', 'In progress', 'Returned', 'Open'], ready: ['Checklist complete', 'Finished', 'Closed'], closed: ['Verified', 'Verified - Not Included in Sampling', 'Cx complete'] },
    issueStatus: { open: ['Open', 'In progress', 'Pending review'], closed: ['Closed'] },
    issuePriority: { gating: ['High', 'Critical', 'Gating', 'Urgent'], nonGating: [] },
    testStatus: { open: ['Not Started', 'In Progress', 'Failed'], closed: ['Passed', 'Complete'] }
  };
  if (!c) return d;
  const cx = rdListNames_(c.cxCompleteStatuses), cxL = new Set(cx.map(rdLow));
  const g = {
    checklist: { open: rdListNames_(c.openStatuses), ready: rdListNames_(c.closedStatuses).filter(n => !cxL.has(rdLow(n))), closed: cx },
    issueStatus: { open: rdListNames_(c.issueOpenStatuses), closed: rdListNames_(c.issueClosedStatuses) },
    issuePriority: { gating: rdListNames_(c.gatingIssues), nonGating: rdListNames_(c.nonGatingIssues) },
    testStatus: { open: rdListNames_(c.testOpenStatuses), closed: rdListNames_(c.testClosedStatuses) }
  };
  const out = {};
  Object.keys(d).forEach(k => { out[k] = Object.values(g[k]).some(l => l && l.length) ? g[k] : d[k]; });
  return out;
}
function rdLeafStates_(lf) {
  const s = Array.isArray(lf && lf.states) && lf.states.length ? lf.states : [lf && lf.state != null ? lf.state : ''];
  return s.map(String).filter((x, i, a) => a.indexOf(x) === i);
}
// schedLeafStatesNorm: Level 4 is tests (ARC-698).
function rdLeafStatesNorm_(l) {
  const toTest = l.item === 'checklist' && String(l.level || '').toUpperCase() === 'L4';
  const item = toTest ? 'test' : l.item;
  const map = x => item === 'checklist' ? (x === 'Not closed' ? 'Open' : x)
    : item === 'test' ? (toTest ? (x === 'Ready to walk' || x === 'Closed' ? 'Complete' : 'Open') : (x === 'Not passed' ? 'Open' : x))
    : x;
  const s = rdLeafStates_(l).map(map).filter((x, i, a) => a.indexOf(x) === i);
  const keep = l.ctype === RD_GATE_TYPE || l.ctype === RD_SUPPORT_TYPE; // Gate / Support tests by keyword (ARC-701)
  return toTest ? { item: 'test', ctype: keep ? l.ctype : undefined, states: s, state: s[0] } : { states: s, state: s[0] };
}
// schedBranchesToResults.
function rdBranchesToResults_(branches) {
  const out = [], tail = [];
  branches.forEach(b => {
    if (b.out) { const x = Object.assign({}, b); delete x.leaves; (b.kind === 'if' ? out : tail).push(x); return; }
    const base = b.conds || [];
    const to = b.kind === 'if' ? out : tail;
    ['open', 'warn', 'info'].forEach(o => {
      const ls = (b.leaves || []).filter(l => l.out === o);
      if (!ls.length) return;
      const conds = [];
      ls.forEach((l, i) => {
        base.forEach((c, ci) => conds.push(Object.assign({}, c, { id: rdNid('cd'), join: ci ? c.join : (i ? 'or' : 'and'), list: false })));
        const lc = Object.assign({}, l, { id: rdNid('cd'), op: 'any', join: base.length ? 'and' : (i ? 'or' : 'and') });
        delete lc.out;
        conds.push(lc);
      });
      out.push(Object.assign({ id: rdNid('br'), kind: 'if', field: b.kind === 'if' ? b.field : '', op: b.op, value: b.kind === 'if' ? b.value : '', conds: conds, out: o }, b.text ? { text: b.text } : {}));
    });
    to.push({ id: b.id, kind: b.kind === 'if' ? 'if' : 'else', field: b.field, op: b.op, value: b.value, conds: base.map(c => Object.assign({}, c)), out: 'ready' });
  });
  return out.concat(tail.slice(0, 1).map(b => Object.assign(b, { kind: out.length ? 'else' : 'always' })));
}
// schedRulesToV2: any saved readiness_rules -> [{ name, branches }].
function rdRulesTree_(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  if (r.version === 2 && Array.isArray(r.tree)) {
    return r.tree.filter(a => a && a.name).map(a => ({
      name: String(a.name),
      branches: rdBranchesToResults_((Array.isArray(a.branches) ? a.branches : []).map(b => {
        const rawL = (Array.isArray(b.leaves) ? b.leaves : []).filter(l => l && l.item);
        const own = String(b.text != null && String(b.text).trim() ? b.text : ((rawL.find(l => l.text && String(l.text).trim()) || {}).text || ''));
        return Object.assign({
          id: b.id || rdNid('br'), kind: ['if', 'else', 'always'].includes(b.kind) ? b.kind : 'always',
          field: b.field || '', op: b.op || 'is', value: b.value == null ? '' : String(b.value),
          conds: (Array.isArray(b.conds) ? b.conds : (b.cond ? [b.cond] : [])).filter(c => c && c.item)
            .map((c, i) => { const x = Object.assign({}, c, { id: c.id || rdNid('cd') }, rdLeafStatesNorm_(c)); return Object.assign(x, { op: rdCondOp_(x), join: i && RD_JOINS[c.join] ? c.join : 'and' }); }),
          leaves: rawL.map(l => { const x = Object.assign({ id: l.id || rdNid('lf') }, l, { out: l.out === 'warn' || l.out === 'info' ? l.out : 'open' }, rdLeafStatesNorm_(l)); delete x.text; return x; })
        }, RD_OUTS.includes(b.out) && !rawL.length ? { out: b.out } : {}, own.trim() ? { text: own } : {},
          rdBadge_(b) ? { badge: rdBadge_(b) } : {});
      }))
    }));
  }
  return Object.keys(r).filter(k => Array.isArray(r[k])).map(name => {
    const leaves = [];
    r[name].forEach(c => (RD_OLD_LEAVES[c] || []).forEach(l => leaves.push(Object.assign({ id: rdNid('lf') }, l, { out: 'open' }))));
    return { name: name, branches: rdBranchesToResults_([{ id: rdNid('br'), kind: 'always', field: '', op: 'is', value: '', conds: [], leaves: leaves }]) };
  });
}
// A condition's op (schedCondOp, ARC-710). 'any' / 'none': items in its
// states, found or not. 'empty' (checklists and tests only): the asset has
// none of that level and type at all, whatever their status.
const RD_EMPTY_ITEMS = ['checklist', 'test'];
function rdCondOp_(c) {
  return c.op === 'empty' ? (RD_EMPTY_ITEMS.includes(c.item) ? 'empty' : 'none') : c.op === 'none' ? 'none' : 'any';
}
// "L2 checklists: 2 open", LaunchPad's wording (schedLeafLabel). names:
// the levels' status names (ARC-729), used in place of "L2".
function rdLeafLabel_(lf, n, names) {
  if (n === 'empty' && lf.item === 'checklist') return rdLevelName_(lf.level, names) + ' ' + (lf.ctype && lf.ctype !== 'Any type' ? lf.ctype + ' ' : '') + 'checklists: none exist';
  if (n === 'empty' && lf.item === 'test') return rdLevelName_(lf.level, names) + ' ' + (lf.ctype === RD_GATE_TYPE ? 'Gate ' : lf.ctype === RD_SUPPORT_TYPE ? 'Support ' : '') + 'tests: none exist';
  if (lf.item === 'checklist') {
    const t = lf.ctype && lf.ctype !== 'Any type' ? lf.ctype + ' ' : '';
    const w = rdLeafStates_(lf).map(s => s === 'Not Cx complete' ? 'not Cx complete' : s === 'Ready to walk' ? 'ready to walk' : s === 'Closed' ? 'closed' : 'open').join(' or ');
    return rdLevelName_(lf.level, names) + ' ' + t + 'checklists: ' + n + ' ' + w;
  }
  if (lf.item === 'test') return rdLevelName_(lf.level, names) + ' ' + (lf.ctype === RD_GATE_TYPE ? 'Gate ' : lf.ctype === RD_SUPPORT_TYPE ? 'Support ' : '') + 'tests: ' + n + ' ' + rdLeafStates_(lf).map(s => s === 'Failed' ? 'failed' : s === 'Complete' ? 'complete' : 'open').join(' or ');
  if (lf.item === 'issue') return (lf.sev === 'Gating' ? 'Gating Issues' : lf.sev === 'Non-gating' ? 'Non-Gating Issues' : 'Issues') + ': ' + n + ' ' + rdLeafStates_(lf).join(' or ').toLowerCase();
  if (lf.item === 'seal') return 'Tamper seals: ' + n + ' ' + rdLeafStates_(lf).join(' or ').toLowerCase();
  if (lf.item === 'phase') return (lf.phase || 'Phase') + ' status ' + (n === 'none' ? 'is not' : 'is') + ' ' + rdLeafStates_(lf).join(' or ');
  return lf.item + ': ' + n;
}
function rdBranchText_(b, names) {
  if (!b) return 'No branch matched this asset';
  if (b.kind === 'if') return b.conds && b.conds.length ? 'IF ' + b.conds.map((c, i) => (i ? ' ' + (RD_JOINS[c.join] || 'AND') + ' ' : '') + rdLeafLabel_(c, c.op === 'none' || c.op === 'empty' ? c.op : 'any', names)).join('') : 'IF ' + String(b.field || '').toLowerCase() + ' is ' + b.value;
  return b.kind === 'else' ? 'Otherwise' : 'Always';
}

// Does any saved rule ask about tamper seals?
function rdRulesUseSeals_(rulesRaw) {
  return rdRulesTree_(rulesRaw).some(a => a.branches.some(b => (b.conds || []).some(c => c.item === 'seal')));
}
// A seal status as the Tamper Seal log reads it (tsState in tamperseals-ui.js).
function rdSealState_(status) {
  const s = String(status || '').toLowerCase();
  if (/replaced|re-?sealed/.test(s)) return 'success';
  if (/ready for reseal|broken|non-?approved|non-?authori[sz]ed|breach/.test(s)) return 'failure';
  if (/re-?inspect/.test(s)) return 'inProgress';
  if (/removed|void|retired/.test(s)) return 'closed';
  if (/requested|pending|approved/.test(s)) return 'notStarted';
  if (/intact|applied|sealed|inspected|ok/.test(s)) return 'success';
  return 'notStarted';
}
const RD_SEAL_STATE = { 'Broken': 'failure', 'Not applied': 'notStarted', 'Re-inspection due': 'inProgress' };
// Phase status (ARC-682): another phase's result for the same asset, from
// that phase's own Open item rules (SCHED_PHASE_STATES in LaunchPad).
const RD_PHASE_STATES = { 'Ready': 'ready', 'Complete': 'complete', 'Open item': 'open', 'Warning': 'warn', 'Info': 'info', 'Text': 'text', 'No rule matched': 'none' };
// Bullet lines for an Open line, in this order.
const RD_LIST_KINDS = [['checklist', 'Checklists'], ['test', 'Tests'], ['issue', 'Issues'], ['seal', 'Tamper seals']];
const rdRef_ = (item, x) => String((item === 'checklist' ? x.number || x.name : item === 'seal' ? x.seal_number : x.name || x.number) || '').trim();

// opts.equivalents: { L2: [activity, ...], L3, L4 } from Settings > Schedule
// > Equivalent activities (ARC-717).
function buildReadiness_(rulesRaw, trackerCfg, dash, sealRows, opts) {
  const tree = rdRulesTree_(rulesRaw);
  const groups = rdGroups_(trackerCfg);
  const buckets = { 'Open': groups.checklist.open, 'Closed': groups.checklist.ready, 'Cx complete': groups.checklist.closed };

  // Index the data by asset (schedSetData).
  const byNorm = new Map(), byKey = new Map();
  (dash.equipment || []).forEach(e => {
    const rec = { eq: e, checklists: [], tests: [], issues: [] };
    byKey.set(String(e.equipment_id), rec);
    [e.name, e.equipment_id, e.tag].forEach(n => { if (n) byNorm.set(rdNorm(n), rec); });
  });
  const attach = (list, field, nameField) => (list || []).forEach(x => {
    let rec = byKey.get(String(x.asset_key));
    if (!rec && x[nameField]) rec = byNorm.get(rdNorm(x[nameField]));
    if (rec) rec[field].push(x);
  });
  attach(dash.checklists, 'checklists', 'asset_name');
  attach(dash.tests, 'tests', 'asset_name');
  attach(dash.issues, 'issues', 'asset_name');
  const seals = new Map();
  (sealRows || []).forEach(s => {
    const k = rdNorm(s.asset_name);
    if (!k) return;
    if (!seals.has(k)) seals.set(k, []);
    seals.get(k).push(s);
  });

  const fieldValue = (field, rec) => {
    const eq = (rec && rec.eq) || {};
    const k = (RD_FIELD_KEYS[field] || []).find(x => eq[x] != null && String(eq[x]).trim() !== '');
    return k ? String(eq[k]).trim() : '';
  };
  const clBucket = c => {
    if (c.is_verified === true) return 'Cx complete';
    const s = rdLow(c.status);
    for (const b of ['Cx complete', 'Closed', 'Open']) if ((buckets[b] || []).some(x => rdLow(x) === s)) return b;
    return 'Open';
  };
  // Level 4 Gate / Support tests by keywords in the title (ARC-701; schedTestKind).
  const tkw = trackerCfg && trackerCfg.testTypeKeywords;
  const tGate = rdListNames_(tkw && tkw.l4Gate).map(rdLow).filter(Boolean), tSupp = rdListNames_(tkw && tkw.l4Supp).map(rdLow).filter(Boolean);
  const testKind = t => {
    const n = rdLow(t.name);
    if (gateOn('4') && tGate.some(x => n.indexOf(x) > -1)) return 'gate';
    return (tSupp.length ? tSupp.some(x => n.indexOf(x) > -1) : true) ? 'support' : '';
  };
  const testTypeMatch = (ctype, t) => !ctype || ctype === 'Any type' ? true : ctype === RD_GATE_TYPE ? testKind(t) === 'gate' : ctype === RD_SUPPORT_TYPE ? testKind(t) === 'support' : true;
  const testBucket = t => { const s = rdLow(t.status); return groups.testStatus.closed.some(x => rdLow(x) === s) ? 'Complete' : 'Open'; };
  const issueIn = which => i => { const s = rdLow(i.status); return groups.issueStatus[which].some(x => rdLow(x) === s); };
  const gatingIssue = i => {
    const p = rdLow(i.priority);
    if (!p) return false;
    if (groups.issuePriority.nonGating.some(x => rdLow(x) === p)) return false;
    return groups.issuePriority.gating.some(x => rdLow(x) && p.includes(rdLow(x)));
  };
  // Gate types (Phase rules > Checklist types) and each level's Gate switch.
  const ctg = trackerCfg && trackerCfg.checklistTypeGroups;
  const gateNames = ctg && typeof ctg === 'object' ? ['l2Gate', 'l3Gate', 'l4Gate'].reduce((a, k) => a.concat(Array.isArray(ctg[k]) ? ctg[k] : []), []).map(rdLow).filter(Boolean) : [];
  const gateTypes = gateNames.length ? new Set(gateNames) : null;
  // A checklist's level (ARC-717): the level whose Gate or Support types
  // (Phase rules > Checklist types) list its type, else L2/L3/L4 in its
  // type or name. SAN's types ("Pre-Functional") name no level, so its
  // checklists were in no level and every checklist rule saw none.
  const typeLevel = new Map();
  if (ctg && typeof ctg === 'object') ['2', '3', '4'].forEach(lv => ['l' + lv + 'Gate', 'l' + lv + 'Supp'].forEach(k => rdListNames_(ctg[k]).forEach(n => { if (!typeLevel.has(rdLow(n))) typeLevel.set(rdLow(n), lv); })));
  const clLevel = c => typeLevel.get(rdLow(c.type_name || c.checklist_type)) || rdLevelOf(c);
  const gateOn = lv => !(trackerCfg && trackerCfg['showL' + String(lv).replace(/^L/i, '') + 'Gate'] === false);
  const isGate = c => {
    const lv = clLevel(c);
    if (lv && !gateOn(lv)) return false;
    const t = rdLow(c.type_name || c.checklist_type);
    return gateTypes ? gateTypes.has(t) : /\b(tag|gate)\b/.test(t);
  };
  const typeMatch = (ctype, c) => {
    if (!ctype || ctype === 'Any type') return true;
    if (ctype === RD_GATE_TYPE) return isGate(c);
    if (ctype === RD_SUPPORT_TYPE) return !isGate(c);
    return rdLow(c.type_name || c.checklist_type) === rdLow(ctype);
  };
  const hitsFor = (lf, state, rec, asset) => {
    const cl = (rec && rec.checklists) || [], ts = (rec && rec.tests) || [], is = (rec && rec.issues) || [];
    const lv = String(lf.level || '').replace(/\D/g, '');
    if (lf.item === 'checklist') {
      const want = RD_CL_STATE[state] || 'Open';
      return cl.filter(c => clLevel(c) === lv && typeMatch(lf.ctype, c) && (state === 'Not Cx complete' ? clBucket(c) !== 'Cx complete' : clBucket(c) === want));
    }
    if (lf.item === 'test') {
      const want = state === 'Complete' ? 'Complete' : 'Open';
      return ts.filter(t => (rdLevelOf(t) || '4') === lv && testTypeMatch(lf.ctype, t) && (state === 'Failed' ? /fail/i.test(t.status || '') : testBucket(t) === want));
    }
    if (lf.item === 'issue') {
      const inState = issueIn(state === 'Closed' ? 'closed' : 'open');
      return is.filter(i => inState(i) && (lf.sev === 'Gating' ? gatingIssue(i) : lf.sev === 'Non-gating' ? !gatingIssue(i) : true));
    }
    if (lf.item === 'seal') {
      const ss = seals.get(rdNorm(asset)) || (rec && rec.eq ? seals.get(rdNorm(rec.eq.name)) : null) || [];
      return RD_SEAL_STATE[state] ? ss.filter(s => rdSealState_(s.status) === RD_SEAL_STATE[state]) : [];
    }
    if (lf.item === 'phase') {
      const want = RD_PHASE_STATES[state];
      if (!want) return [];
      return phaseResult(lf.phase, rec, asset) === want ? [{ phase: lf.phase, result: state }] : [];
    }
    return [];
  };
  // A phase that (through others) reads itself finds "No rule matched".
  // A level with no Open item rules is "No rule matched" too: its Phase
  // Rules LP status isn't read here.
  const phaseStack = [];
  const phaseResult = (phase, rec, asset) => {
    const name = rdLow(phase);
    if (!name || phaseStack.includes(name)) return 'none';
    const act = actFor(phase);
    if (!act) return 'none';
    phaseStack.push(name);
    try {
      const r = lineResult(act, rec, asset);
      return r.branch ? r.out : 'none';
    } finally { phaseStack.pop(); }
  };
  // Every checklist / test of a check's level and type, any status (schedLeafAll).
  const allOf = (lf, rec) => {
    const lv = String(lf.level || '').replace(/\D/g, '');
    if (lf.item === 'checklist') return ((rec && rec.checklists) || []).filter(c => clLevel(c) === lv && typeMatch(lf.ctype, c));
    if (lf.item === 'test') return ((rec && rec.tests) || []).filter(t => (rdLevelOf(t) || '4') === lv && testTypeMatch(lf.ctype, t));
    return [];
  };
  const hits = (lf, rec, asset) => {
    const out = [];
    rdLeafStates_(lf).forEach(st => hitsFor(lf, st, rec, asset).forEach(x => { if (!out.includes(x)) out.push(x); }));
    return out;
  };
  const condsHold = (conds, rec, asset) => {
    const gs = [];
    conds.forEach((c, i) => { if (!i || c.join !== 'and') gs.push({ join: c.join, list: [] }); gs[gs.length - 1].list.push(c); });
    const holds = c => {
      if (c.op === 'empty') return allOf(c, rec).length === 0;
      const n = hits(c, rec, asset).length;
      return c.op === 'none' ? n === 0 : n > 0;
    };
    return gs.reduce((acc, g, i) => { const v = g.list.every(holds); return !i ? v : g.join === 'xor' ? acc !== v : acc || v; }, false);
  };
  const pickBranch = (act, rec, asset) => {
    for (const b of act.branches) {
      if (b.kind === 'always') return b;
      if (b.kind !== 'if') continue;
      const hasConds = !!(b.conds && b.conds.length);
      if (!hasConds && !b.field) continue;
      const fieldOk = !b.field || rdLow(fieldValue(b.field, rec)) === rdLow(b.value);
      if (fieldOk && (!hasConds || condsHold(b.conds, rec, asset))) return b;
    }
    return act.branches.find(b => b.kind === 'else') || null;
  };
  // schedEvalActivity + schedLineResult.
  const lineResult = (act, rec, asset) => {
    const branch = pickBranch(act, rec, asset);
    const conds = (branch && branch.conds) || [];
    const lists = conds.map(c => c.op === 'empty' ? [] : hits(c, rec, asset));
    const listed = c => c.op !== 'none' && c.op !== 'empty' && c.list !== false;
    const seen = new Set();
    const hs = !branch || branch.out === 'ready' || branch.out === 'complete' || branch.out === 'text' ? [] : conds.map((c, i) => {
      if (!listed(c)) return null;
      const list = lists[i].filter(x => !seen.has(x) && seen.add(x));
      return { item: c.item, list: list, label: rdLeafLabel_(c, list.length, eqv.names) };
    }).filter(Boolean);
    const counts = lists.map(l => l.length);
    const total = new Set([].concat(...lists.filter((l, i) => listed(conds[i])))).size;
    const out = branch ? branch.out || 'open' : 'ready';
    const t = branch ? String(branch.text || '').trim() : '';
    const text = t ? t.replace(/\{n\}/gi, String(total)).replace(/\{(\d+)\}/g, (m, k) => String(counts[+k - 1] == null ? m : counts[+k - 1])) : '';
    const labels = hs.filter(h => h.list.length).map(h => h.label);
    const shown = text ? [text] : (labels.length ? labels : (branch ? [rdBranchText_(branch, eqv.names).replace(/^IF /, '')] : []));
    // What the listed conditions found, one bullet line per kind (ARC-681):
    // "• Checklists: 8728, 8729". Items with no number are counted.
    const bullets = RD_LIST_KINDS.map(([item, name]) => {
      const xs = [].concat(...hs.filter(h => h.item === item).map(h => h.list));
      if (!xs.length) return '';
      const refs = xs.map(x => rdRef_(item, x)).filter(Boolean).filter((v, i, a) => a.indexOf(v) === i);
      const more = xs.length - xs.filter(x => rdRef_(item, x)).length;
      return '• ' + name + ': ' + refs.concat(more ? [(refs.length ? '+' : '') + more + (refs.length ? ' more' : '')] : []).join(', ');
    }).filter(Boolean);
    return { branch: branch, out: out, shown: shown, text: text, bullets: bullets };
  };

  // "Level N": the activity of that name, else the first listed as
  // equivalent to Level N (ARC-717).
  const eqv = (opts && opts.equivalents && typeof opts.equivalents === 'object') ? opts.equivalents : {};
  const actFor = phaseName => {
    const exact = tree.find(a => rdLow(a.name) === rdLow(phaseName));
    if (exact) return exact;
    const lv = /^level\s*([234])$/i.exec(String(phaseName || '').trim());
    const names = lv && Array.isArray(eqv['L' + lv[1]]) ? eqv['L' + lv[1]].map(rdLow).filter(Boolean) : [];
    return names.length ? tree.find(a => names.includes(rdLow(a.name))) || null : null;
  };
  return {
    activities: tree.map(a => a.name),
    has: phaseName => !!actFor(phaseName),
    activityFor: phaseName => { const a = actFor(phaseName); return a ? a.name : null; },
    // The followed branch's status badge ({ badge }, may be ''), or null
    // when the activity has no rules or no branch is followed.
    tone: (phaseName, asset) => {
      const act = actFor(phaseName);
      const rec = act ? byNorm.get(rdNorm(asset)) : null;
      if (!act || (!rec && !seals.has(rdNorm(asset)))) return null;
      const r = lineResult(act, rec, asset);
      return r.branch ? { badge: r.branch.badge || '' } : null;
    },
    // { text, result, out } for an LP_Data line, or null when the activity
    // has no Open item rules (the Phase Rules LP status is kept).
    // text: what the line's Status shows; result: its summary label.
    status: (phaseName, asset) => {
      const act = actFor(phaseName);
      if (!act) return null;
      const lv = rdLevelOf({ name: phaseName });
      // The level's status name from LaunchPad (ARC-721), else "L2".
      const named = lv && eqv.names && typeof eqv.names === 'object' ? String(eqv.names['L' + lv] || '').replace(/\s+/g, ' ').trim() : '';
      const p = lv ? (named || 'L' + lv) + ' ' : '';
      const rec = byNorm.get(rdNorm(asset));
      // Not in the CxAlloy data (nor in the seal log), or no branch
      // followed: nothing holds the line back, so LaunchPad shows it as Ready.
      if (!rec && !seals.has(rdNorm(asset))) return { text: 'No Rule Matched / N/A', result: 'No Rule Matched / N/A', out: 'ready' };
      const r = lineResult(act, rec, asset);
      if (!r.branch) return { text: 'No Rule Matched / N/A', result: 'No Rule Matched / N/A', out: 'ready' };
      const items = r.shown.join(' | ');
      if (r.out === 'complete') return { text: p + 'Completed', result: p + 'Completed', out: r.out };
      // Text (ARC-684): exactly the branch's text, nothing added; LaunchPad
      // shows an empty one as Ready.
      if (r.out === 'text') {
        if (!r.text) return { text: 'No Rule Matched / N/A', result: 'No Rule Matched / N/A', out: r.out };
        return { text: r.text, result: p + 'Text: ' + String(r.branch.text).trim(), out: r.out };
      }
      // Open (ARC-681): the branch's own text, if any, then a bullet line per
      // kind of item found. With nothing listed, the wording as before.
      if (r.out === 'open') {
        const head = p + 'Open' + (r.bullets.length ? ':' + (r.text ? ' ' + r.text : '') : (items ? ': ' + items : ''));
        return { text: [head].concat(r.bullets).join('\n'), result: p + 'Open', out: r.out };
      }
      if (r.out === 'warn') return { text: p + 'Ready - Warning' + (items ? ': ' + items : ''), result: p + 'Ready - Warning', out: r.out };
      if (r.out === 'info') return { text: p + 'Ready' + (items ? ': ' + items : ''), result: p + 'Ready - Info', out: r.out };
      return { text: p + 'Ready', result: p + 'Ready', out: r.out };
    }
  };
}

// ---------------------------------------------------------------------------
// CxAlloy instance (for links only)
// ---------------------------------------------------------------------------

// A site's instance name; the first instance if blank; null if it isn't one
// of CX_INSTANCES (so a typo stops the site instead of fetching from the
// wrong instance).
function cxInstance_(v) {
  const s = String(v == null ? '' : v).trim().toLowerCase().replace(/\.cxalloy\.com.*$/, '').replace(/^https?:\/\//, '');
  if (!s) return CX_INSTANCES[0];
  return CX_INSTANCES.indexOf(s) > -1 ? s : null;
}
function cxHost_(instance) {
  const inst = cxInstance_(instance);
  if (!inst) throw new Error('Unknown CxAlloy instance "' + instance + '". Use one of: ' + CX_INSTANCES.join(', ') + '.');
  return inst + '.cxalloy.com';
}

// ---------------------------------------------------------------------------
// Equipment Tracker data for LaunchPad. Port of the site script's doGet()
// default branch: the Output rows with each checklist, test and issue's
// status and CxAlloy link, plus the tracker config. read(name) returns a
// tab's displayed values ([] if the tab is missing).
// ---------------------------------------------------------------------------

// tones: computeEquipment_'s status badges from LaunchPad's tracker phase
// rules (ARC-691, ARC-693), by asset; none when it has none.
function computeEquipmentPayload_(read, matrixTab, projectID, cxHost, statusLists, tones, levelNames) {
  const host = 'https://' + (cxHost || 'google.cxalloy.com');
  const assetData = read(matrixTab);
  if (!assetData.length) return { error: "The '" + matrixTab + "' tab is missing." };
  const equipmentData = read('Equipment');
  const clData = read('Checklists');
  const issueData = read('Issues');
  const testData = read('Tests');
  const settingsData = read('Setup Page').length ? read('Setup Page') : read('Settings');
  const phaseRulesData = read('Phase Rules');

  const buildMap = (data, idColNames, statusColNames, priorityColName, linkType) => {
    const map = {};
    if (data.length <= 1) return map;
    const headers = data[0].map(h => h.toString().trim().toLowerCase());
    let idIdx = -1;
    for (const n of idColNames) { idIdx = headers.indexOf(n.toLowerCase()); if (idIdx > -1) break; }
    let statusIdx = -1;
    for (const n of statusColNames) { statusIdx = headers.indexOf(n.toLowerCase()); if (statusIdx > -1) break; }
    const priorityIdx = priorityColName ? headers.indexOf(priorityColName.toLowerCase()) : -1;
    let rowProjIdIdx = headers.indexOf('project_id');
    if (rowProjIdIdx === -1) rowProjIdIdx = headers.indexOf('project id');
    const sysNames = { checklist: ['checklist_id', 'checklist id', 'id'], test: ['test_id', 'test id', 'id'], issue: ['issue_id', 'issue id', 'id'] }[linkType] || [];
    let sysIdIdx = -1;
    for (const n of sysNames) { sysIdIdx = headers.indexOf(n); if (sysIdIdx > -1) break; }
    if (sysIdIdx === -1) sysIdIdx = idIdx;
    if (idIdx === -1) return map;
    for (let i = 1; i < data.length; i++) {
      const id = data[i][idIdx];
      if (!id) continue;
      let status = (statusIdx > -1 && data[i][statusIdx]) ? data[i][statusIdx] : 'Unknown';
      if (priorityIdx > -1 && data[i][priorityIdx]) status = data[i][priorityIdx].toString().trim() + ' - ' + status;
      let link = '';
      const sId = sysIdIdx > -1 ? data[i][sysIdIdx] : data[i][idIdx];
      const rowProjectID = (rowProjIdIdx > -1 && data[i][rowProjIdIdx]) ? data[i][rowProjIdIdx] : projectID;
      if (rowProjectID && rowProjectID !== 'ENTER_YOUR_projectID_HERE' && sId) {
        if (linkType === 'checklist') link = `${host}/project/${rowProjectID}/checklists/${sId}`;
        else if (linkType === 'test') link = `${host}/project/${rowProjectID}/test/${sId}`;
        else if (linkType === 'issue') link = `${host}/project/${rowProjectID}/constructionissue/${sId}#sort%5B%5D=identified-d`;
      }
      map[id.toString().trim()] = { status: status, link: link };
    }
    return map;
  };

  const clMap = buildMap(clData, ['Checklist ID', 'number', 'id'], ['status', 'workflow status'], null, 'checklist');
  const testMap = buildMap(testData, ['Test ID', 'Checklist ID', 'number', 'id'], ['status', 'workflow status'], null, 'test');
  const issueMap = buildMap(issueData, ['Issue ID', 'Issue Number', 'Name', 'ID'], ['status', 'workflow status', 'issue status'], 'priority', 'issue');

  const eqMap = {};
  if (equipmentData.length > 1) {
    const eqHeaders = equipmentData[0].map(h => h.toString().trim().toLowerCase());
    let nameIdx = eqHeaders.indexOf('asset'); if (nameIdx === -1) nameIdx = eqHeaders.indexOf('name'); if (nameIdx === -1) nameIdx = eqHeaders.indexOf('equipment');
    let eqSysIdx = eqHeaders.indexOf('equipment_id'); if (eqSysIdx === -1) eqSysIdx = eqHeaders.indexOf('equipment id');
    const eqTypeIdx = eqHeaders.indexOf('type') > -1 ? eqHeaders.indexOf('type') : eqHeaders.indexOf('asset type');
    if (nameIdx > -1 && eqSysIdx > -1) {
      // The Output tab's names (ARC-829): "Name (Type)" for a shared name.
      const rows = equipmentData.slice(1).filter(r => r[nameIdx] && r[nameIdx].toString().trim());
      const labels = assetLabels_(rows.map(r => ({ name: r[nameIdx].toString().trim(), type: eqTypeIdx > -1 && r[eqTypeIdx] ? r[eqTypeIdx].toString().trim() : '', id: r[eqSysIdx] ? r[eqSysIdx].toString().trim() : '' })));
      rows.forEach((r, i) => {
        const eId = r[eqSysIdx];
        if (projectID && projectID !== 'ENTER_YOUR_projectID_HERE' && eId) eqMap[labels[i]] = `${host}/project/${projectID}/equipment/${eId}`;
      });
    }
  }

  const config = {
    showL2Gate: true, showL3Gate: true, showL4Gate: true, showL2Supp: true, showL3Supp: true, showL4Supp: true,
    openStatuses: [], closedStatuses: [], cxCompleteStatuses: [], testOpenStatuses: [], testClosedStatuses: [],
    issueOpenStatuses: [], issueClosedStatuses: [], gatingIssues: [], nonGatingIssues: [],
    checklistTypesByPhase: { L2: [], L3: [], L4: [] }, phaseRules: [], fallbackColor: '#f5f5f5',
    customHeaders: {
      zoneTitle: 'Zone 1', areaPrefix: 'Area',
      l2Phase: 'L2 Verification', l2Gate: 'Gate CL', l2Status: 'Status',
      l3Phase: 'L3 Functional', l3Gate: 'Gate CL', l3Status: 'Status',
      l4Phase: 'L4 Integrated', l4Gate: 'Gate CL', l4Status: 'Status',
      issPhase: 'Asset Issues', issStatus: 'Open Issues'
    },
    maxCols: { l2: 0, l3: 0, l4: 0, iss: 0 }
  };

  const assetMatrix = readAssetMatrix_(read('Asset Matrix'));
  // No assets in the Asset Matrix (ARC-711): no checklist types, so the
  // tracker shows its Gate / Support columns; cellTypes are the columns'
  // groups either way.
  const useMatrix = assetMatrix.assets.size > 0;
  config.checklistTypesByPhase = useMatrix ? { L2: assetMatrix.typesByPhase.L2 || [], L3: assetMatrix.typesByPhase.L3 || [], L4: assetMatrix.typesByPhase.L4 || [] } : { L2: [], L3: [], L4: [] };
  const cellTypes = useMatrix ? config.checklistTypesByPhase : { L2: LEGACY_GROUPS, L3: LEGACY_GROUPS, L4: LEGACY_GROUPS };

  if (phaseRulesData.length > 1) {
    for (let i = 1; i < phaseRulesData.length; i++) {
      const row = phaseRulesData[i];
      if (String(row[1] || '').trim() === '' && String(row[8] || '').trim() === '') continue;
      config.phaseRules.push({
        active: row[0], phase: row[1], prevStatus: row[2], maxGate: row[3], maxSupport: row[4], maxSupportPendingCx: row[5],
        maxGatingIssues: row[6], maxNonGatingIssues: row[7], resultingStatus: row[8], includeOpenCHKs: row[9], includeOpenGatingIssues: row[10],
        color: row[11] || '#e0e0e0'
      });
    }
  }

  function extractStatuses(headerNames, targetArray, defaultColor) {
    for (let r = 0; r < settingsData.length; r++) {
      for (let c = 0; c < settingsData[r].length; c++) {
        if (headerNames.includes(String(settingsData[r][c]).toLowerCase().trim())) {
          for (let i = r + 1; i < settingsData.length; i++) {
            const val = String(settingsData[i][c] || '').trim();
            if (val === '') break;
            targetArray.push({ name: val, color: String(settingsData[i][c + 1] || '').trim() || defaultColor });
          }
          return;
        }
      }
    }
  }
  extractStatuses(['checklist open statuses', 'checklist open status'], config.openStatuses, '#fff9c4');
  extractStatuses(['checklist complete statuses', 'checklist closed statuses'], config.closedStatuses, '#c8e6c9');
  extractStatuses(['checklist cx complete statuses', 'cx complete status'], config.cxCompleteStatuses, '#81c784');
  extractStatuses(['test open statuses', 'test open status'], config.testOpenStatuses, '#fff9c4');
  extractStatuses(['test complete statuses', 'test closed statuses'], config.testClosedStatuses, '#c8e6c9');
  extractStatuses(['issue open statuses', 'issue open status'], config.issueOpenStatuses, '#fff9c4');
  extractStatuses(['issue complete statuses', 'issue closed statuses'], config.issueClosedStatuses, '#c8e6c9');
  extractStatuses(['gating issues', 'gating issue statuses'], config.gatingIssues, '#ffcdd2');
  extractStatuses(['non-gating issues', 'non gating issues', 'non-gating issue statuses'], config.nonGatingIssues, '#ffe0b2');

  const named = {
    'zone title': ['zoneTitle', 'Zone 1'], 'area prefix': ['areaPrefix', 'Area'],
    'l2 phase name': ['l2Phase', 'L2 Verification'], 'l2 gate name': ['l2Gate', 'Gate CL'], 'l2 status name': ['l2Status', 'Status'],
    'l3 phase name': ['l3Phase', 'L3 Functional'], 'l3 gate name': ['l3Gate', 'Gate CL'], 'l3 status name': ['l3Status', 'Status'],
    'l4 phase name': ['l4Phase', 'L4 Integrated'], 'l4 gate name': ['l4Gate', 'Gate CL'], 'l4 status name': ['l4Status', 'Status'],
    'iss phase name': ['issPhase', 'Asset Issues'], 'iss status name': ['issStatus', 'Open Issues']
  };
  const shows = { 'l2 gate': 'showL2Gate', 'l3 gate': 'showL3Gate', 'l4 gate': 'showL4Gate', 'l2 support': 'showL2Supp', 'l3 support': 'showL3Supp', 'l4 support': 'showL4Supp' };
  for (let r = 0; r < settingsData.length; r++) {
    for (let c = 0; c < settingsData[r].length; c++) {
      const cellVal = String(settingsData[r][c]).toLowerCase().trim();
      if (cellVal === 'fallback color') { const v = String(settingsData[r][c + 1] || '').trim(); if (v) config.fallbackColor = v; }
      if (named[cellVal]) config.customHeaders[named[cellVal][0]] = String(settingsData[r][c + 1] || '').trim() || named[cellVal][1];
      if (r + 1 < settingsData.length && shows[cellVal]) {
        const below = String(settingsData[r + 1][c] || '').toLowerCase().trim();
        config[shows[cellVal]] = (below !== 'false' && below !== 'no' && below !== '');
      }
    }
  }
  // A level's status name from LaunchPad heads its columns (ARC-729).
  ['2', '3', '4'].forEach(lv => { if (levelNames) { const n = rdLevelName_('L' + lv, levelNames); if (n !== 'L' + lv) config.customHeaders['l' + lv + 'Phase'] = n; } });
  // LaunchPad's lists when it has them (ARC-632), colours included.
  if (statusLists) {
    const defaults = { openStatuses: '#fff9c4', closedStatuses: '#c8e6c9', cxCompleteStatuses: '#81c784', issueOpenStatuses: '#fff9c4', issueClosedStatuses: '#c8e6c9', gatingIssues: '#ffcdd2', nonGatingIssues: '#ffe0b2' };
    STATUS_LIST_KEYS.forEach(k => {
      config[k] = (Array.isArray(statusLists[k]) ? statusLists[k] : [])
        .map(x => x && typeof x === 'object' ? { name: String(x.name == null ? '' : x.name).trim(), color: String(x.color || '').trim() || defaults[k] } : { name: String(x == null ? '' : x).trim(), color: defaults[k] })
        .filter(x => x.name !== '');
    });
    // The Gate / Support switches set in LaunchPad's Phase rules (ARC-665).
    ['showL2Gate', 'showL3Gate', 'showL4Gate', 'showL2Supp', 'showL3Supp', 'showL4Supp'].forEach(k => {
      if (typeof statusLists[k] === 'boolean') config[k] = statusLists[k];
    });
  }
  if (config.openStatuses.length === 0) config.openStatuses = [{ name: 'Open', color: '#fff9c4' }];
  if (config.closedStatuses.length === 0) config.closedStatuses = [{ name: 'Closed', color: '#c8e6c9' }];

  const assetHeaders = assetData[0].map(h => h.toString().trim());
  let assetColIdx = assetHeaders.findIndex(h => h.toLowerCase() === 'asset' || h.toLowerCase() === 'name' || h.toLowerCase() === 'equipment');
  if (assetColIdx === -1) assetColIdx = 0;
  const validRows = assetData.slice(1).filter(row => row[assetColIdx] && String(row[assetColIdx]).trim() !== '' && (!useMatrix || assetMatrix.assets.has(String(row[assetColIdx]).trim())));

  const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const maxCols = { iss: 0 };
  ['L2', 'L3', 'L4'].forEach(phase => (cellTypes[phase] || []).forEach(label => { maxCols[phase + ' ' + label] = 1; }));
  assetHeaders.forEach(h => {
    const mIss = h.match(/Issue.*?(\d+)/i); if (mIss) maxCols.iss = Math.max(maxCols.iss, parseInt(mIss[1]));
    ['L2', 'L3', 'L4'].forEach(phase => (cellTypes[phase] || []).forEach(label => {
      const key = phase + ' ' + label;
      const m = h.match(new RegExp('^' + phase + '\\s*' + esc(label) + '.*?(\\d+)$', 'i'));
      if (m) maxCols[key] = Math.max(maxCols[key] || 1, parseInt(m[1]));
    }));
  });
  const actualMaxCols = { iss: 0 };
  Object.keys(maxCols).forEach(k => { if (k !== 'iss') actualMaxCols[k] = 1; });
  const blank = id => !id || id === 'N/A' || id === 'Clear' || id === '-';

  const result = validRows.map(row => {
    const obj = {};
    assetHeaders.forEach((header, index) => { obj[header] = row[index] === '' ? '' : row[index]; });
    const assetName = obj['Asset'] ? obj['Asset'].toString().trim() : '';
    if (assetName && eqMap[assetName]) obj['Asset_Link'] = eqMap[assetName];
    else {
      const eIdx = assetHeaders.findIndex(h => h.toLowerCase() === 'equipment_id' || h.toLowerCase() === 'equipment id');
      if (projectID && projectID !== 'ENTER_YOUR_projectID_HERE' && eIdx > -1 && row[eIdx]) obj['Asset_Link'] = `${host}/project/${projectID}/equipment/${row[eIdx]}`;
    }
    ['L2', 'L3', 'L4'].forEach(level => {
      const currentMap = level === 'L4' ? testMap : clMap;
      (cellTypes[level] || []).forEach(label => {
        const catKey = level + ' ' + label;
        const maxN = maxCols[catKey] || 1;
        for (let i = 1; i <= maxN; i++) {
          const re = new RegExp('^' + level + '\\s*' + esc(label) + '.*?' + i + '$', 'i');
          const cellKey = Object.keys(obj).find(k => re.test(k)) || `${catKey} CL ${i}`;
          if (obj[cellKey]) {
            const cleanId = obj[cellKey].toString().replace(/\(.*?\)/g, '').trim();
            if (!blank(cleanId)) {
              const m = currentMap[cleanId] || { status: 'Unknown', link: '' };
              obj[cellKey] = `${cleanId} (${m.status})`;
              obj[cellKey + '_Link'] = m.link;
              actualMaxCols[catKey] = Math.max(actualMaxCols[catKey] || 1, i);
            }
          }
        }
      });
    });
    for (let i = 1; i <= maxCols.iss; i++) {
      const issueKey = `Issue ${i}`;
      if (obj[issueKey]) {
        const cleanId = obj[issueKey].toString().trim();
        const m = issueMap[cleanId] || { status: 'Unknown', link: '' };
        obj[issueKey] = `${cleanId} (${m.status})`;
        obj[issueKey + '_Link'] = m.link;
        if (!blank(cleanId)) actualMaxCols.iss = Math.max(actualMaxCols.iss, i);
      }
    }
    const tn = tones && assetName ? tones[assetName] : null;
    if (tn) Object.keys(tn).forEach(p => { if (tn[p].badge) obj[p + ' Overall Status_Badge'] = tn[p].badge; });
    Object.keys(obj).forEach(k => { if (obj[k] === '') delete obj[k]; });
    return obj;
  });
  config.maxCols = actualMaxCols;
  return { data: result, config: config, debug: ['Built by the LaunchPad engine ' + ENGINE_VERSION] };
}

// ---------------------------------------------------------------------------
// Dashboard data for LaunchPad. Port of the site script's buildDashboardJson_.
// ---------------------------------------------------------------------------

// opts.ids: also give each checklist its CxAlloy number (for the Open item
// rules' lists, ARC-681). Not in the data LaunchPad reads.
function computeDashboard_(read, projectIdParam, opts) {
  const projectId = projectIdParam ? String(projectIdParam).trim() : '';
  const readSheet = name => {
    const data = read(name);
    if (data.length < 2) return { headers: [], rows: [] };
    return { headers: data[0].map(h => String(h).trim().toLowerCase()), rows: data.slice(1) };
  };
  const col = (headers, row, ...names) => {
    for (const n of names) {
      const idx = headers.indexOf(n.toLowerCase());
      if (idx > -1) { const v = row[idx]; return (v === '' || v === undefined) ? null : v; }
    }
    return null;
  };

  let resolvedProjectId = projectId, projectName = '';
  const proj = readSheet('Projects');
  if (proj.rows.length) {
    let match = proj.rows.find(r => String(col(proj.headers, r, 'project_id')) === projectId);
    if (!match && !projectId) match = proj.rows[0];
    if (match) { resolvedProjectId = col(proj.headers, match, 'project_id') || projectId; projectName = col(proj.headers, match, 'name') || ''; }
  }

  const attr = readSheet('Attributes');
  const buildingPhaseByAsset = {};
  attr.rows.forEach(r => {
    const a = col(attr.headers, r, 'asset name'), p = col(attr.headers, r, 'building phase');
    if (a && p) buildingPhaseByAsset[String(a).trim()] = p;
  });

  const eq = readSheet('Equipment');
  const equipment = eq.rows.filter(r => col(eq.headers, r, 'equipment_id')).map(r => {
    const name = col(eq.headers, r, 'name');
    return {
      equipment_id: String(col(eq.headers, r, 'equipment_id')), name: name, type: col(eq.headers, r, 'type'),
      discipline: col(eq.headers, r, 'discipline'), status: col(eq.headers, r, 'status'), space: col(eq.headers, r, 'space'),
      building_phase: (name && buildingPhaseByAsset[String(name).trim()]) || 'Unknown', floor_parsed: col(eq.headers, r, 'floor') || 'Unknown'
    };
  });

  const aging = days => days === null ? null : days < 45 ? 'Under 45 Days' : days <= 90 ? '45-90 Days' : 'Over 90 Days';
  const daysOpen = (created, closed) => {
    if (!created) return null;
    const start = new Date(created); if (isNaN(start)) return null;
    const end = closed ? new Date(closed) : new Date(); if (isNaN(end)) return null;
    return Math.max(0, Math.round((end - start) / 86400000));
  };
  const is = readSheet('Issues');
  const issues = is.rows.filter(r => col(is.headers, r, 'issue_id')).map(r => {
    const created = col(is.headers, r, 'date_created'), closed = col(is.headers, r, 'date_closed', 'closed_date');
    const days = daysOpen(created, closed);
    const assigned = col(is.headers, r, 'assigned_name');
    return {
      name: col(is.headers, r, 'name'), description: col(is.headers, r, 'description'), status: col(is.headers, r, 'status'),
      priority: col(is.headers, r, 'priority'), discipline: col(is.headers, r, 'discipline'), assigned_company: assigned, assigned_name: assigned,
      aging_category: aging(days), days_open: days, date_created: created, in_progress_date: col(is.headers, r, 'in_progress_date'),
      date_closed: closed, asset_key: col(is.headers, r, 'asset_key')
    };
  });

  const levelFromTypeName = t => {
    if (!t) return 'L1';
    const s = String(t);
    let m = s.match(/^L(\d)/i); if (m) return 'L' + m[1];
    m = s.match(/Level\s*(\d)/i); if (m) return 'L' + m[1];
    return 'L1';
  };
  const cl = readSheet('Checklists');
  const checklists = cl.rows.filter(r => col(cl.headers, r, 'checklist_id')).map(r => {
    const t = col(cl.headers, r, 'type_name');
    return Object.assign({
      level: levelFromTypeName(t), status: col(cl.headers, r, 'status'), discipline: col(cl.headers, r, 'discipline'),
      assigned_company: col(cl.headers, r, 'assigned_name'), assigned_type: col(cl.headers, r, 'assigned_type'),
      asset_key: col(cl.headers, r, 'asset_key'), type_name: t
    }, opts && opts.ids ? { number: col(cl.headers, r, 'number') } : {});
  });

  const ts = readSheet('Tests');
  const tests = ts.rows.filter(r => col(ts.headers, r, 'test_id')).map(r => {
    const assigned = col(ts.headers, r, 'assigned_name');
    return {
      name: col(ts.headers, r, 'name'), status: col(ts.headers, r, 'status'), assigned_company: assigned, assigned_name: assigned,
      discipline: col(ts.headers, r, 'discipline'), attempt_count: col(ts.headers, r, 'attempt_count'),
      asset_name: col(ts.headers, r, 'asset_name'), asset_key: col(ts.headers, r, 'asset_key')
    };
  });

  const companySet = {};
  [cl, ts].forEach(sh => sh.rows.forEach(r => {
    const type = col(sh.headers, r, 'assigned_type'), name = col(sh.headers, r, 'assigned_name');
    if (name && String(type).toLowerCase() === 'company') companySet[String(name).trim()] = true;
  }));
  const companies = Object.keys(companySet).sort().map(name => ({ name: name }));

  return { project_id: resolvedProjectId, project_name: projectName, data_synced_at: new Date().toISOString(),
    issues: issues, checklists: checklists, tests: tests, equipment: equipment, companies: companies };
}

// The numbers behind the Dashboard cards, for the LP Summary tab.
function dashboardSummary_(d) {
  const rows = [
    ['Dashboard', 'Issues', d.issues.length],
    ['Dashboard', 'Issues open more than 90 days', d.issues.filter(i => i.aging_category === 'Over 90 Days' && !i.date_closed).length],
    ['Dashboard', 'Checklists', d.checklists.length],
    ['Dashboard', 'Tests', d.tests.length],
    ['Dashboard', 'Equipment', d.equipment.length],
    ['Dashboard', 'Trade partners', d.companies.length]
  ];
  ['L1', 'L2', 'L3', 'L4'].forEach(l => rows.push(['Dashboard', 'Checklists ' + l, d.checklists.filter(c => c.level === l).length]));
  return rows;
}

// ---------------------------------------------------------------------------
// JSON tabs: row 1 says what the tab is; the JSON follows in column A, in
// pieces under the 50,000-character cell limit. Each piece starts with "|"
// so the Sheet never reads it as a formula or a number. SiteReader.gs joins
// them back together.
// ---------------------------------------------------------------------------

const JSON_PIECE = 40000;
const JSON_ROWS_PER_WRITE = 5;

// Built in a "<name> (new)" tab, then swapped in (ARC-717). SAN's first live
// run timed out three times writing its 820,000-character Dashboard data in
// one call, and left LP Dashboard Data empty. Now the pieces go in five at a
// time (about 200,000 characters a call, each call retried), and the old tab
// is only replaced once the new one is complete. If a write still fails, the
// old tab is kept as it was and LaunchPad goes on reading it.
function writeJsonTab_(ss, name, obj) {
  const json = JSON.stringify(obj);
  const rows = [['LaunchPad engine data. Built ' + new Date().toISOString() + ' by engine ' + ENGINE_VERSION + '. Do not edit.']];
  for (let i = 0; i < json.length; i += JSON_PIECE) rows.push(['|' + json.slice(i, i + JSON_PIECE)]);
  const temp = name + ' (new)';
  const what = "writing the '" + name + "' tab";
  let sh = ss.getSheetByName(temp);
  if (sh) withRetry_(() => sh.clear(), { what: what });
  else sh = ss.insertSheet(temp);
  for (let i = 0; i < rows.length; i += JSON_ROWS_PER_WRITE) {
    const part = rows.slice(i, i + JSON_ROWS_PER_WRITE);
    withRetry_(() => sh.getRange(i + 1, 1, part.length, 1).setNumberFormat('@').setValues(part), { what: what });
  }
  SpreadsheetApp.flush();
  const old = ss.getSheetByName(name);
  if (old) ss.deleteSheet(old);
  sh.setName(name);
}

// Lets a Node test load this file (Apps Script ignores it).
if (typeof module !== 'undefined') module.exports = { assetLabels_, cxInstance_, cxHost_, computeEquipment_, readBackRows_, shownText_, readAssetMatrix_, readChecklistTypeMapping_, compareTabs_, computeEquipmentPayload_, computeDashboard_, writeJsonTab_, dashboardSummary_, buildReadiness_, withRetry_ };
