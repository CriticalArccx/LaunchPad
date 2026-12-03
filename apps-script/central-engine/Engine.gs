/**
 * LaunchPad central engine (ARC-549, ADR 0006).
 *
 * One copy of the CxAlloy work for every site. This script lives in one
 * "LaunchPad Engine" Google Sheet. On a timer, for each site on the Sites tab:
 *
 *   1. Fetch: reads the site's CxAlloy project (projects, equipment,
 *      attributes, checklist templates, checklists, tests, issues, people and
 *      status settings) into the site Sheet's raw tabs, and adds any new
 *      checklist templates to its Checklist Type Mapping tab. Areas are not
 *      worked out by the engine: each asset keeps the area already in the
 *      site Sheet's Equipment tab.
 *   2. Equipment Tracker: works out Output, Open Counts and LP_Data.
 *   3. LaunchPad data: builds the Equipment Tracker data and the Dashboard
 *      data that LaunchPad reads, saved as JSON in the site Sheet, plus an
 *      LP Summary tab with the numbers behind the cards.
 *
 * Mode per site (Sites tab):
 *   off     skipped; the site's own script does everything
 *   shadow  fetches CxAlloy and compares it with the site's raw tabs without
 *           writing them, then computes from the site's raw tabs into
 *           "Engine ..." tabs and logs how they differ from the site's own
 *   live    writes the raw tabs and every result; the site's own fetch and
 *           matrix triggers are removed and SiteReader.gs is added to the
 *           site's script so it serves the engine's data
 *
 * Everything here is a port of the site script (the fetch functions,
 * generateChecklistMatrix, buildChecklistTypeMapping, doGet's Equipment
 * Tracker data and buildDashboardJson_), with the same inputs and results.
 * Change it here only, by PR, then paste this file into the Engine Sheet's
 * script (see README.md).
 *
 * CxAlloy has more than one instance (google.cxalloy.com, tq.cxalloy.com).
 * Each site names its instance on the Sites tab; the engine calls that
 * instance and builds every CxAlloy link with it.
 *
 * No secrets in this file. Each instance's API identifier and secret are kept
 * in the Engine script's Script Properties (LaunchPad Engine > Set CxAlloy API
 * keys), never in code or in a Sheet.
 */

const ENGINE_VERSION = '2.2.0';
const SITES_TAB = 'Sites';
const RUN_LOG_TAB = 'Run Log';
// New columns are only ever added on the right, so a Sites tab made by an
// older version keeps working.
const SITES_HEADERS = ['Site key', 'Sheet ID', 'Mode', 'Notes', 'Last run', 'Last result', 'CxAlloy project ID', 'CxAlloy instance'];
// The CxAlloy instances: <name>.cxalloy.com. A site with no instance set uses
// the first one.
const CX_INSTANCES = ['google', 'tq'];
const RUN_LOG_HEADERS = ['Time', 'Site key', 'Mode', 'Engine version', 'Assets', 'Rows different from site', 'Seconds', 'Result', 'CxAlloy fetch'];
const OUTPUT_TABS = {
  live: { matrix: 'Output', counts: 'Open Counts', lp: 'LP_Data', summary: 'LP Summary', eqJson: 'LP Equipment Data', dashJson: 'LP Dashboard Data' },
  shadow: { matrix: 'Engine Output', counts: 'Engine Open Counts', lp: 'Engine LP_Data', summary: 'Engine LP Summary', eqJson: 'Engine LP Equipment Data', dashJson: 'Engine LP Dashboard Data' }
};
// Apps Script stops a run at 6 minutes. A site with its CxAlloy fetch can take
// a couple of minutes, so no new site is started after 3 minutes; the rest
// carry on in the next run.
const TIME_BUDGET_MS = 3 * 60 * 1000;
const RUN_EVERY_MINUTES = 30;

// ---------------------------------------------------------------------------
// Menu and setup
// ---------------------------------------------------------------------------

function onOpen() {
  SpreadsheetApp.getUi().createMenu('LaunchPad Engine')
    .addItem('Set up tabs', 'setupEngine')
    .addItem('Set CxAlloy API keys', 'setCxAlloyKeys')
    .addItem('Test CxAlloy connection', 'testCxAlloy')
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

// The keys go into Script Properties, one pair per CxAlloy instance: only
// people who can edit this script can see them, and they are never written
// to a Sheet or to this file.
function setCxAlloyKeys() {
  const ui = SpreadsheetApp.getUi();
  const i = ui.prompt('CxAlloy instance', 'Which CxAlloy instance are these keys for? Type one of: ' + CX_INSTANCES.join(', ') + ' (for ' + CX_INSTANCES.map(x => x + '.cxalloy.com').join(', ') + ').', ui.ButtonSet.OK_CANCEL);
  if (i.getSelectedButton() !== ui.Button.OK) return;
  const inst = i.getResponseText().trim() ? cxInstance_(i.getResponseText()) : null;
  if (!inst) { ui.alert('Type one of: ' + CX_INSTANCES.join(', ') + '.'); return; }
  const a = ui.prompt('CxAlloy API identifier (' + inst + ')', 'Paste the API identifier for ' + inst + '.cxalloy.com.', ui.ButtonSet.OK_CANCEL);
  if (a.getSelectedButton() !== ui.Button.OK || !a.getResponseText().trim()) return;
  const b = ui.prompt('CxAlloy API secret (' + inst + ')', 'Paste the API secret for ' + inst + '.cxalloy.com.', ui.ButtonSet.OK_CANCEL);
  if (b.getSelectedButton() !== ui.Button.OK || !b.getResponseText().trim()) return;
  const k = inst.toUpperCase();
  PropertiesService.getScriptProperties().setProperties({ ['CXALLOY_IDENTIFIER_' + k]: a.getResponseText().trim(), ['CXALLOY_SECRET_' + k]: b.getResponseText().trim() });
  ui.alert('Saved for ' + inst + '.cxalloy.com. Use "Test CxAlloy connection" to check them.');
}

function testCxAlloy() {
  const ui = SpreadsheetApp.getUi();
  const lines = CX_INSTANCES.map(inst => {
    try {
      cxKeys_(inst);
    } catch (e) { return inst + '.cxalloy.com: no keys set'; }
    try {
      return inst + '.cxalloy.com: connected, ' + cxList_(cxRequest_(inst, '/project', 'get')).length + ' project(s) visible';
    } catch (err) { return inst + '.cxalloy.com: could not connect (' + (err && err.message ? err.message : err) + ')'; }
  });
  ui.alert(lines.join('\n'));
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
  const res = runSite_(site);
  SpreadsheetApp.getUi().alert(site.key + ': ' + res);
}

function runSite_(site) {
  const t0 = Date.now();
  let assets = '', diffs = '', fetchNote = '', result;
  try {
    if (!site.instance) throw new Error('Unknown CxAlloy instance "' + site.instanceText + '" on the Sites tab. Use one of: ' + CX_INSTANCES.join(', ') + '.');
    const ss = SpreadsheetApp.openById(site.sheetId);
    const tabs = OUTPUT_TABS[site.mode];

    // 1. CxAlloy fetch. Everything is fetched before anything is written, so
    //    a failed call leaves the site's tabs as they were.
    if (site.projectId) {
      const raw = fetchCxAlloy_(site.instance, site.projectId);
      const areas = keepSiteAreas_(ss, raw.Equipment);
      const grids = {};
      Object.keys(raw).forEach(n => { grids[n] = toGrid_(raw[n]); });
      if (site.mode === 'live') {
        Object.keys(grids).forEach(n => writeTab_(ss, n, grids[n], { empty: 'No data available', bold: false }));
        SpreadsheetApp.flush();
        appendTypeMapping_(ss);
        fetchNote = 'Written: ' + Object.keys(grids).map(n => n + ' ' + Math.max(0, grids[n].length - 1)).join(', ');
      } else {
        fetchNote = compareRaw_(ss, grids);
      }
      fetchNote += '. Areas: ' + areas;
    } else {
      fetchNote = 'No CxAlloy project ID; the site fetches its own data';
    }
    fetchNote = cxHost_(site.instance) + '. ' + fetchNote;

    // 2. Equipment Tracker results.
    const out = computeEquipment_(Object.assign(readSiteInputs_(ss), { cxHost: cxHost_(site.instance) }));
    writeTab_(ss, tabs.matrix, out.outputData);
    writeTab_(ss, tabs.counts, out.countData);
    writeTab_(ss, tabs.lp, out.lpData);
    SpreadsheetApp.flush();
    assets = out.outputData.length - 1;

    // 3. The data LaunchPad reads, from what the tabs now show.
    const read = name => { const sh = ss.getSheetByName(name); return sh ? sh.getDataRange().getDisplayValues() : []; };
    const eqPayload = computeEquipmentPayload_(read, tabs.matrix, site.projectId, cxHost_(site.instance));
    const dash = computeDashboard_(read, site.projectId);
    writeJsonTab_(ss, tabs.eqJson, eqPayload);
    writeJsonTab_(ss, tabs.dashJson, dash);
    const summary = out.summary.slice();
    summary.splice(summary.length - 2, 0, ...dashboardSummary_(dash));
    writeTab_(ss, tabs.summary, summary);

    if (site.mode === 'shadow') {
      const live = OUTPUT_TABS.live, sh = OUTPUT_TABS.shadow;
      diffs = compareTabs_(ss, live.matrix, sh.matrix, 1)
        + compareTabs_(ss, live.counts, sh.counts, 1)
        + compareTabs_(ss, live.lp, sh.lp, 2);
    }
    result = 'OK';
  } catch (err) {
    result = 'Error: ' + (err && err.message ? err.message : err);
  }
  const secs = Math.round((Date.now() - t0) / 100) / 10;
  const engine = SpreadsheetApp.getActiveSpreadsheet();
  // The log only ever gains rows.
  engine.getSheetByName(RUN_LOG_TAB).appendRow([new Date(), site.key, site.mode, ENGINE_VERSION, assets, diffs, secs, result, fetchNote]);
  engine.getSheetByName(SITES_TAB).getRange(site.row, 5, 1, 2).setValues([[new Date(), result + (diffs !== '' ? ' (' + diffs + ' rows differ)' : '')]]);
  return result + (diffs !== '' ? ', ' + diffs + ' rows differ from the site tabs' : '') + (fetchNote ? '. CxAlloy: ' + fetchNote : '');
}

function writeTab_(ss, name, rows, opts) {
  const o = Object.assign({ empty: 'No data found.', bold: true }, opts || {});
  let sh = ss.getSheetByName(name);
  if (!sh) sh = ss.insertSheet(name);
  sh.clear();
  if (rows.length > 1) {
    sh.getRange(1, 1, rows.length, rows[0].length).setValues(rows);
    if (o.bold) sh.getRange(1, 1, 1, rows[0].length).setFontWeight('bold');
  } else {
    sh.getRange('A1').setValue(o.empty);
  }
}

// Number of rows that differ between the site's own tab and the engine's tab,
// matched on the first keyCols columns. Compares what the cells show.
function compareTabs_(ss, liveName, engineName, keyCols) {
  const a = ss.getSheetByName(liveName), b = ss.getSheetByName(engineName);
  if (!a || !b) return 0;
  const rowsOf = sh => {
    const v = sh.getDataRange().getDisplayValues();
    const m = {};
    v.slice(1).forEach(r => { m[r.slice(0, keyCols).join('\u0001')] = r.join('\u0001'); });
    return { head: (v[0] || []).join('\u0001'), rows: m };
  };
  const A = rowsOf(a), B = rowsOf(b);
  if (A.head !== B.head) return Object.keys(B.rows).length || 1; // column layout differs
  const keys = new Set(Object.keys(A.rows).concat(Object.keys(B.rows)));
  let n = 0;
  keys.forEach(k => { if (A.rows[k] !== B.rows[k]) n++; });
  return n;
}

// Shadow mode: what the engine fetched compared with the site's raw tabs,
// without writing them. Row counts per tab and whether the columns match.
function compareRaw_(ss, grids) {
  const notes = [];
  Object.keys(grids).forEach(n => {
    const g = grids[n];
    const sh = ss.getSheetByName(n);
    const site = sh ? sh.getDataRange().getDisplayValues() : [];
    const siteRows = site.length > 1 ? site.length - 1 : 0;
    const eng = Math.max(0, g.length - 1);
    const colsSame = !site.length || !g.length || site[0].slice().sort().join('|') === g[0].map(String).slice().sort().join('|');
    notes.push(n + ' ' + eng + ' (site ' + siteRows + (colsSame ? '' : ', columns differ') + ')');
  });
  return notes.join('; ');
}

// ---------------------------------------------------------------------------
// Reading a site's Sheet
// ---------------------------------------------------------------------------

function readSiteInputs_(ss) {
  const values = name => { const sh = ss.getSheetByName(name); return sh ? sh.getDataRange().getValues() : null; };
  const display = name => { const sh = ss.getSheetByName(name); return sh ? sh.getDataRange().getDisplayValues() : null; };
  const inputs = {
    settings: values('Settings') || values('Setup Page'),
    checklists: values('Checklists'),
    tests: values('Tests') || [],
    issues: values('Issues') || [],
    equipment: values('Equipment') || [],
    phaseRules: values('Phase Rules'),
    phaseRulesLP: values('Phase Rules LP'),
    duration: values('Duration') || [],
    assetMatrix: display('Asset Matrix'),
    typeMapping: display('Checklist Type Mapping')
  };
  const missing = [];
  if (!inputs.settings) missing.push("'Settings'");
  if (!inputs.checklists) missing.push("'Checklists'");
  if (!inputs.phaseRules) missing.push("'Phase Rules'");
  if (!inputs.phaseRulesLP) missing.push("'Phase Rules LP'");
  if (!inputs.assetMatrix) missing.push("'Asset Matrix'");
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
  const checklistOpenStatuses = getSettingsList('Checklist Open Statuses');
  const checklistClosedStatuses = getSettingsList('Checklist Complete Statuses').length ? getSettingsList('Checklist Complete Statuses') : getSettingsList('Checklist Closed Statuses');
  const checklistCxCompleteStatuses = getSettingsList('Checklist Cx Complete Statuses').length ? getSettingsList('Checklist Cx Complete Statuses') : getSettingsList('Cx Complete Status');
  const testOpenStatuses = getSettingsList('Test Open Statuses');
  const issueOpenStatuses = getSettingsList('Issue Open Statuses');
  const issueClosedStatuses = getSettingsList('Issue Closed Statuses');
  const gatingIssueTerms = getSettingsList('Gating Issues');
  const nonGatingIssueTerms = getSettingsList('Non-Gating Issues');

  let areaPrefix = '';
  const areaPrefixIdx = settingsHeaders.indexOf('Area Prefix');
  if (areaPrefixIdx !== -1) {
    for (let i = 1; i < settingsData.length; i++) {
      const val = settingsData[i][areaPrefixIdx];
      if (val !== undefined && val !== '' && typeof val !== 'boolean') { areaPrefix = val.toString().toLowerCase(); break; }
    }
  }

  const assetMatrix = readAssetMatrix_(inp.assetMatrix);
  if (assetMatrix.assets.size === 0) throw new Error("The 'Asset Matrix' tab is empty, so there is nothing to build.");
  const templateMapping = readChecklistTypeMapping_(inp.typeMapping);

  const activeCategories = [];
  ['L2', 'L3', 'L4'].forEach(phase => {
    (assetMatrix.typesByPhase[phase] || []).forEach(label => {
      activeCategories.push({ name: phase + ' ' + label, phase: phase, label: label, maxCols: 10, source: phase === 'L4' ? 'Tests' : 'Checklists', searchTerms: [label.toLowerCase()] });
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
  const equipMap = {};
  if (equipData.length > 0) {
    const eqHeaders = equipData[0].map(h => h.toString().toLowerCase().trim());
    let nameIdx = eqHeaders.indexOf('asset'); if (nameIdx === -1) nameIdx = eqHeaders.indexOf('name');
    let areaIdx = eqHeaders.indexOf('area'); if (areaIdx === -1) areaIdx = eqHeaders.indexOf('space');
    let projIdIdx = eqHeaders.indexOf('project_id'); if (projIdIdx === -1) projIdIdx = eqHeaders.indexOf('project id');
    let equipIdIdx = eqHeaders.indexOf('equipment_id'); if (equipIdIdx === -1) equipIdIdx = eqHeaders.indexOf('equipment id'); if (equipIdIdx === -1) equipIdIdx = eqHeaders.indexOf('id');
    let typeIdx = eqHeaders.indexOf('type'); if (typeIdx === -1) typeIdx = eqHeaders.indexOf('asset type');
    if (nameIdx !== -1) {
      for (let i = 1; i < equipData.length; i++) {
        const row = equipData[i];
        const eqName = row[nameIdx] ? row[nameIdx].toString().trim() : '';
        if (!eqName) continue;
        equipMap[eqName] = {
          Area: areaIdx !== -1 && row[areaIdx] ? row[areaIdx].toString().trim() : '',
          ProjectID: projIdIdx !== -1 && row[projIdIdx] ? row[projIdIdx].toString().trim() : '',
          EquipmentID: equipIdIdx !== -1 && row[equipIdIdx] ? row[equipIdIdx].toString().trim() : '',
          Type: typeIdx !== -1 && row[typeIdx] ? row[typeIdx].toString().trim() : ''
        };
      }
    }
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
    const rIdxNonGating = idx(h => h.includes('non-gating') || h.includes('non gating'));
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

  // --- Assets (only those listed in the Asset Matrix) ---
  const assetMap = {};
  function initAsset(equipment) {
    if (!assetMatrix.assets.has(equipment)) return false;
    if (!assetMap[equipment]) {
      const eq = equipMap[equipment];
      assetMap[equipment] = {
        Area: getAssetArea(equipment), Type: eq ? eq.Type : '', ProjectID: eq ? eq.ProjectID : '', EquipmentID: eq ? eq.EquipmentID : '',
        Issues: [], openCounts: {}, pendingCxCounts: {}, cxCompleteCounts: {}, openChecklists: {}, openGatingIssues: [],
        issueMetrics: { gatingOpen: 0, gatingClosed: 0, nonGatingOpen: 0, nonGatingClosed: 0 }
      };
      const required = assetMatrix.requirements[equipment] || {};
      activeCategories.forEach(cat => {
        if (!required[cat.phase] || !required[cat.phase].has(cat.label)) return;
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
    const iId = h.indexOf('number'), iEq = h.indexOf('asset_name'), iName = h.indexOf('name'), iTpl = h.indexOf('template_name'), iSt = h.indexOf('status');
    if (iId !== -1 && iEq !== -1 && iName !== -1) {
      for (let j = 1; j < rawData.length; j++) {
        const row = rawData[j];
        const id = row[iId];
        const equipment = row[iEq];
        const checklistName = row[iName] ? row[iName].toString().trim().toLowerCase() : '';
        const templateName = (iTpl !== -1 && row[iTpl]) ? row[iTpl].toString().trim() : '';
        const status = iSt !== -1 && row[iSt] ? row[iSt].toString().trim().toLowerCase() : '';
        if (equipment === '') continue;
        if (!initAsset(equipment)) continue;
        const mappedEntries = templateName ? (templateMapping[templateName] || null) : null;
        const marker = templateName ? detectTemplatePhaseMarker_(templateName) : null;
        const isNonLevelTemplate = !!marker && marker.charAt(0) === 'I';
        activeCategories.forEach(cat => {
          if (cat.source !== 'Checklists') return;
          if (!assetMap[equipment][cat.name]) return;
          if (isNonLevelTemplate) return;
          const matches = mappedEntries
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
    const iId = h.indexOf('number'), iEq = h.indexOf('asset_name'), iName = h.indexOf('name'), iSt = h.indexOf('status');
    if (iId !== -1 && iEq !== -1 && iName !== -1) {
      for (let k = 1; k < testsData.length; k++) {
        const row = testsData[k];
        const id = row[iId];
        const equipment = row[iEq];
        const nameStr = row[iName] ? row[iName].toString().toLowerCase() : '';
        const status = iSt !== -1 && row[iSt] ? row[iSt].toString().trim().toLowerCase() : '';
        if (equipment === '') continue;
        if (!initAsset(equipment)) continue;
        activeCategories.forEach(cat => {
          if (cat.source !== 'Tests') return;
          if (!assetMap[equipment][cat.name]) return;
          if (!cat.searchTerms.some(term => nameStr.includes(term))) return;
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
    const iId = h.indexOf('name'), iEq = h.indexOf('asset_name'), iPri = h.indexOf('priority'), iSt = h.indexOf('status');
    if (iId !== -1 && iEq !== -1) {
      for (let x = 1; x < issuesData.length; x++) {
        const row = issuesData[x];
        const id = row[iId];
        const equipment = row[iEq];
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
  for (const asset in assetMap) if (assetMap[asset].Issues.length > maxIssues) maxIssues = assetMap[asset].Issues.length;

  // --- Phase status from the rules. Returns { text, result } where result
  // is the rule's own Resulting Status (used for the summary counts). ---
  const NO_RULE = 'No Rule Matched / N/A';
  function determinePhaseStatus(phase, a, prevStatusTextOnly, ruleSet) {
    let gateCount = 0, supportCount = 0, pendingCxCount = 0;
    activeCategories.forEach(cat => {
      if (cat.phase !== phase) return;
      if (a.openCounts[cat.name] === undefined) return;
      if (cat.label.toLowerCase() === 'tag') gateCount += a.openCounts[cat.name] || 0;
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
            if (cat.phase !== phase || cat.label.toLowerCase() === 'tag') return;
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

  const outputData = [outHeaders], countData = [countHeaders], lpData = [lpDataHeaders];
  const tally = { assets: 0, openChk: 0, gatingOpen: 0, nonGatingOpen: 0, L2: {}, L3: {}, L4: {} };

  // --- Rows ---
  for (const asset in assetMap) {
    const a = assetMap[asset];
    let rowOut = [asset, a.Area];
    const rowCount = [asset, a.Area];
    let hasData = false;

    const l2 = determinePhaseStatus('L2', a, '', activeRules);
    const l3 = determinePhaseStatus('L3', a, l2.text, activeRules);
    const l4 = determinePhaseStatus('L4', a, l3.text, activeRules);
    const statusMap = { L2: link(a, l2.text), L3: link(a, l3.text), L4: link(a, l4.text) };

    const l2LP = determinePhaseStatus('L2', a, '', activeLPRules);
    const l3LP = determinePhaseStatus('L3', a, l2LP.text, activeLPRules);
    const l4LP = determinePhaseStatus('L4', a, l3LP.text, activeLPRules);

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
        if (list.length > 0) hasData = true;
        const slice = list.slice(0, cat.maxCols);
        while (slice.length < cat.maxCols) slice.push('');
        rowOut = rowOut.concat(slice);
        rowCount.push(a.openCounts[cat.name]);
        openChk += a.openCounts[cat.name] || 0;
      });
      if (cats.length > 0) rowOut.push(statusMap[phase]);
    });

    const issueSlice = a.Issues.slice();
    if (a.Issues.length > 0) hasData = true;
    while (issueSlice.length < maxIssues) issueSlice.push('');
    rowOut = rowOut.concat(issueSlice);

    rowCount.push(a.issueMetrics.gatingOpen, a.issueMetrics.gatingClosed, a.issueMetrics.nonGatingOpen, a.issueMetrics.nonGatingClosed);
    rowCount.push(statusMap.L2, statusMap.L3, statusMap.L4);

    if (hasData) {
      const type = a.Type ? a.Type.toLowerCase() : '';
      const dur = p => durationMap[type] && durationMap[type][p] !== '' ? durationMap[type][p] + ' hours' : '';
      outputData.push(rowOut);
      countData.push(rowCount);
      lpData.push(['Level 2', asset, link(a, l2LP.text), dur('L2')]);
      lpData.push(['Level 3', asset, link(a, l3LP.text), dur('L3')]);
      lpData.push(['Level 4', asset, link(a, l4LP.text), dur('L4')]);

      tally.assets++;
      tally.openChk += openChk;
      tally.gatingOpen += a.issueMetrics.gatingOpen;
      tally.nonGatingOpen += a.issueMetrics.nonGatingOpen;
      // LaunchPad shows Ready when no rule matches; drop a trailing "-" or ":".
      [['L2', l2LP], ['L3', l3LP], ['L4', l4LP]].forEach(([p, s]) => {
        const label = s.result === NO_RULE ? 'Ready' : (s.result.replace(/[\s:\-]+$/, '') || s.result);
        tally[p][label] = (tally[p][label] || 0) + 1;
      });
    }
  }

  // --- Summary: the numbers behind the Equipment cards (LaunchPad rules) ---
  const summary = [['Module', 'Card', 'Value'],
    ['Equipment', 'Assets tracked', tally.assets],
    ['Equipment', 'Open checklists and tests', tally.openChk],
    ['Equipment', 'Open Gating Issues', tally.gatingOpen],
    ['Equipment', 'Open Non-Gating Issues', tally.nonGatingOpen]];
  phases.forEach(p => Object.keys(tally[p]).sort().forEach(res => summary.push(['Equipment', p + ' ' + res, tally[p][res]])));
  summary.push(['Engine', 'Version', ENGINE_VERSION], ['Engine', 'Built at', new Date().toISOString()]);

  return { outputData: outputData, countData: countData, lpData: lpData, summary: summary };
}


// ---------------------------------------------------------------------------
// CxAlloy fetch. Port of the site script's fetchAndUpdate* functions; the
// tabs keep the same names and the same columns. Unlike the site script, a
// failed call stops the run instead of writing an empty tab.
// ---------------------------------------------------------------------------

const CX_PAGE = 500;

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

function cxKeys_(instance) {
  const inst = cxHost_(instance).split('.')[0];
  const p = PropertiesService.getScriptProperties();
  const k = inst.toUpperCase();
  const id = p.getProperty('CXALLOY_IDENTIFIER_' + k), secret = p.getProperty('CXALLOY_SECRET_' + k);
  if (!id || !secret) throw new Error('CxAlloy API keys for ' + inst + '.cxalloy.com are not set. Use LaunchPad Engine > Set CxAlloy API keys.');
  return { id: id, secret: secret };
}

function cxSign_(str, secret) {
  return Utilities.computeHmacSha256Signature(str, secret).map(b => {
    const v = (b < 0 ? b + 256 : b).toString(16);
    return v.length === 1 ? '0' + v : v;
  }).join('');
}

function cxRequest_(instance, path, method, body) {
  const k = cxKeys_(instance);
  const ts = Math.floor(Date.now() / 1000).toString();
  const opts = {
    method: method,
    muteHttpExceptions: true,
    headers: {
      'cache-control': 'no-cache', 'content-type': 'application/json',
      'cxalloy-identifier': k.id, 'cxalloy-signature': cxSign_(body ? JSON.stringify(body) + ts : ts, k.secret), 'cxalloy-timestamp': ts
    }
  };
  if (body) opts.payload = JSON.stringify(body);
  const res = UrlFetchApp.fetch('https://' + cxHost_(instance) + '/api/v1' + path, opts);
  const code = res.getResponseCode();
  if (code !== 200) throw new Error(cxHost_(instance) + ' ' + path.split('?')[0] + ' returned HTTP ' + code);
  return JSON.parse(res.getContentText());
}

function cxList_(r) { return Array.isArray(r) ? r : ((r && (r.records || r.data)) || []); }

function cxGetAll_(instance, path) {
  let all = [];
  for (let page = 1; page <= 400; page++) {
    const list = cxList_(cxRequest_(instance, path + '&page=' + page, 'get'));
    all = all.concat(list);
    if (list.length !== CX_PAGE) return all;
  }
  throw new Error('CxAlloy ' + path.split('?')[0] + ': more than 400 pages');
}

function cxPostAll_(instance, path, projectId, include) {
  let all = [];
  for (let page = 1; page <= 400; page++) {
    const list = cxList_(cxRequest_(instance, path, 'post', { project_id: projectId, page: page, include: include }));
    all = all.concat(list);
    if (list.length !== CX_PAGE) return all;
  }
  throw new Error('CxAlloy ' + path + ': more than 400 pages');
}

// Returns { tab name: [record objects] } for every raw tab.
function fetchCxAlloy_(instance, projectId) {
  const pid = encodeURIComponent(projectId);
  const out = {};

  out['Projects'] = cxList_(cxRequest_(instance, '/project', 'get'));

  const equipment = cxGetAll_(instance, '/equipment?project_id=' + pid + '&include=systems,zones,attributes,areas_served');
  out['Equipment'] = equipment;
  out['Attributes'] = attributesFrom_(equipment);

  const templates = cxList_(cxRequest_(instance, '/checklisttemplate?project_id=' + pid, 'get'));
  out['Checklist Templates'] = templates;
  const templateName = {};
  templates.forEach(t => {
    const id = t.template_id != null ? t.template_id : (t.checklisttemplate_id != null ? t.checklisttemplate_id : t.id);
    if (id !== '' && id != null) templateName[id] = t.name;
  });

  const checklists = cxPostAll_(instance, '/checklist', projectId, ['time_to_close', 'extended_status']);
  checklists.forEach(c => {
    const es = c.extended_status || {};
    ['script_in_development_date', 'assigned_date', 'in_progress_date', 'pre_-_energization_complete_date', 'pre_-_energization_verified_date',
      'checklist_complete_date', 'verified_date', 'verified_-_not_included_in_sampling_date'].forEach(f => { c[f] = es[f]; });
    delete c.extended_status;
    const tplId = c.template_id;
    c.template_name = (tplId !== undefined && tplId !== null && templateName[tplId]) ? templateName[tplId] : '';
  });
  out['Checklists'] = checklists;

  const tests = cxPostAll_(instance, '/test', projectId, ['attempts']);
  tests.forEach(t => {
    const a = Array.isArray(t.attempts) ? t.attempts : [];
    t.status_change_date = a.length ? a[a.length - 1].status_change_date : '';
  });
  out['Tests'] = tests;

  const issues = cxPostAll_(instance, '/issue', projectId, ['comments', 'time_to_close', 'extended_status', 'collaborators']);
  issues.forEach(i => {
    const es = i.extended_status || {};
    ['open_date', 'open_person', 'in_progress_date', 'in_progress_person', 'pending_review_date', 'pending_review_person', 'closed_date', 'closed_person']
      .forEach(f => { i[f] = es[f]; });
    let comments = i.comments;
    if (!comments) { i.comments = ''; comments = [{}]; }
    const c = comments[0] || {};
    i.created_name = c.created_name;
    i.comment = c.comment;
    i.issuecomment_id = c.issuecomment_id;
    i.comment_date_created = c.date_created;
    i.fk_issue = c.fk_issue;
  });
  out['Issues'] = issues;

  out['People'] = cxGetAll_(instance, '/person?project_id=' + pid).map(p => ({ 'Name': ((p.first_name || '') + ' ' + (p.last_name || '')).trim(), 'Company': p.company || '' }));

  out['CxAlloy Settings'] = cxSettings_(instance, pid);
  return out;
}

// One row per asset: Asset Name, then every attribute name (sorted) with its
// value and unit.
function attributesFrom_(equipment) {
  const names = new Set();
  equipment.forEach(eq => (Array.isArray(eq.attributes) ? eq.attributes : []).forEach(a => { if (a.name) names.add(a.name); }));
  const headers = Array.from(names).sort();
  return equipment.map(eq => {
    const o = { 'Asset Name': eq.name || '' };
    headers.forEach(h => { o[h] = ''; });
    (Array.isArray(eq.attributes) ? eq.attributes : []).forEach(a => {
      let v = a.value || '';
      if (a.unit && v !== '') v += ' ' + a.unit;
      o[a.name] = v;
    });
    return o;
  });
}

// Status and priority lists side by side. A list that can't be read is left
// empty, as the site script did.
function cxSettings_(instance, pid) {
  const get = path => { try { return cxList_(cxRequest_(instance, path + '?project_id=' + pid, 'get')); } catch (e) { return []; } };
  const cls = get('/checkliststatus'), clt = get('/checklisttype'), iss = get('/issuestatus'), pri = get('/priority');
  const rows = [];
  for (let i = 0; i < Math.max(cls.length, clt.length, iss.length, pri.length); i++) {
    const a = cls[i] || {}, b = clt[i] || {}, c = iss[i] || {}, d = pri[i] || {};
    rows.push({
      'Checklist Status ID': a.checklistsectionstatus_id || a.id || '', 'Checklist Status Name': a.name || '', 'Checklist Status Color': a.color || '',
      'Checklist Type ID': b.checklisttype_id || b.id || '', 'Checklist Type Name': b.name || '',
      'Issue Status ID': c.issuestatus_id || c.id || '', 'Issue Status Name': c.name || '', 'Issue Status Color': c.color || '',
      'Issue Priority ID': d.issuepriority_id || d.id || '', 'Issue Priority Name': d.name || '', 'Issue Priority Color': d.color || ''
    });
  }
  return rows;
}

// Records to a grid the way the site script wrote them: headers from the
// first record, empty for anything falsy.
function toGrid_(data) {
  if (!Array.isArray(data) || !data.length) return [];
  const headers = Object.keys(data[0]);
  return [headers].concat(data.map(item => headers.map(h => item[h] || '')));
}

// Areas come from the site Sheet, not from the engine. For each area column
// in the site's current Equipment tab ("area" and/or "space"), every fetched
// asset takes the value that asset has there now, matched by equipment_id,
// or by name if the ID isn't found. An asset that isn't in the tab yet (new
// in CxAlloy) keeps what CxAlloy sends for "space" and gets "" for "area";
// the site sets its area in the Sheet. Returns a note for the Run Log.
function keepSiteAreas_(ss, equipment) {
  const sh = ss.getSheetByName('Equipment');
  const data = sh ? sh.getDataRange().getValues() : [];
  if (data.length < 2 || !(equipment || []).length) return 'no Equipment tab to keep areas from';
  const h = data[0].map(x => String(x).toLowerCase().trim());
  const idIdx = h.indexOf('equipment_id'), nameIdx = h.indexOf('name');
  const cols = ['area', 'space'].filter(c => h.indexOf(c) > -1);
  if (!cols.length) return 'the Equipment tab has no area or space column';
  const byId = {}, byName = {};
  data.slice(1).forEach(r => {
    if (idIdx > -1 && r[idIdx] !== '' && r[idIdx] != null) byId[String(r[idIdx]).trim()] = r;
    if (nameIdx > -1 && r[nameIdx]) byName[String(r[nameIdx]).trim()] = r;
  });
  let kept = 0;
  const fresh = [];
  equipment.forEach(eq => {
    const row = byId[String(eq.equipment_id == null ? '' : eq.equipment_id).trim()] || byName[String(eq.name || '').trim()];
    cols.forEach(c => { eq[c] = row ? row[h.indexOf(c)] : (c === 'space' ? (eq.space || '') : ''); });
    if (row) kept++; else fresh.push(eq.name || eq.equipment_id);
  });
  return kept + ' kept from the site Sheet' + (fresh.length ? '; ' + fresh.length + ' new asset(s) without one yet: ' + fresh.slice(0, 10).join(', ') + (fresh.length > 10 ? ', ...' : '') : '');
}

// ---------------------------------------------------------------------------
// Checklist Type Mapping: adds a row for each new checklist template, never
// touching rows already there. Port of buildChecklistTypeMapping().
// ---------------------------------------------------------------------------

function normalizeTypeToken_(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function matchTemplateTypeForPhase_(name, phaseTypeCols) {
  let working = name.replace(/^\s*[il]\d\s*-\s*/i, '');
  working = working.replace(/-\s*v?\d+(\.\d+)*\s*$/i, '').trim();
  const segNorms = working.split(/\s*-\s*/).map(s => s.trim()).filter(Boolean).map(normalizeTypeToken_).filter(Boolean);
  const labelNorms = phaseTypeCols.map(tc => ({ tc: tc, norm: normalizeTypeToken_(tc.label) }));
  const MAX_PREFIX_SLACK = 6;
  for (const segNorm of segNorms) for (const e of labelNorms) {
    if (e.norm && e.norm !== 'checklist' && segNorm === e.norm) return e.tc;
  }
  for (const segNorm of segNorms) for (const e of labelNorms) {
    const norm = e.norm;
    if (!norm || norm === 'checklist' || norm.length < 4) continue;
    if (segNorm.startsWith(norm) && segNorm.length - norm.length <= MAX_PREFIX_SLACK) return e.tc;
    if (norm.startsWith(segNorm) && segNorm.length >= 4 && norm.length - segNorm.length <= MAX_PREFIX_SLACK) return e.tc;
  }
  for (const segNorm of segNorms) for (const e of labelNorms) {
    if (e.norm === 'checklist' && segNorm === 'checklist') return e.tc;
  }
  return null;
}

function appendTypeMapping_(ss) {
  const templatesSheet = ss.getSheetByName('Checklist Templates');
  const assetMatrixSheet = ss.getSheetByName('Asset Matrix');
  if (!templatesSheet || !assetMatrixSheet) return;
  const templateData = templatesSheet.getDataRange().getValues();
  if (templateData.length < 2) return;
  const nameIdx = templateData[0].map(h => String(h).toLowerCase().trim()).indexOf('name');
  if (nameIdx === -1) return;
  const distinctNames = Array.from(new Set(templateData.slice(1).map(r => String(r[nameIdx] || '').trim()).filter(Boolean)));

  let mapSheet = ss.getSheetByName('Checklist Type Mapping');
  if (!mapSheet) mapSheet = ss.insertSheet('Checklist Type Mapping');
  if (mapSheet.getLastRow() < 2) {
    const w = assetMatrixSheet.getLastColumn();
    assetMatrixSheet.getRange(1, 1, 2, w).copyTo(mapSheet.getRange(1, 1, 2, w));
    mapSheet.getRange(1, 1).setValue('Template Name');
  }
  const typeCols = parseMatrixTypeColumns_(mapSheet.getDataRange().getDisplayValues());
  const width = mapSheet.getLastColumn();
  const existing = mapSheet.getDataRange().getValues();
  const existingNames = new Set();
  if (existing.length > 2) existing.slice(2).forEach(r => { const n = String(r[0] || '').trim(); if (n) existingNames.add(n); });
  const colsByPhase = {};
  typeCols.forEach(tc => { (colsByPhase[tc.phase] = colsByPhase[tc.phase] || []).push(tc); });
  const allPhases = Object.keys(colsByPhase);
  const newRows = [];
  distinctNames.forEach(name => {
    if (existingNames.has(name)) return;
    const forced = detectTemplatePhaseMarker_(name);
    const row = new Array(width).fill('');
    row[0] = name;
    (forced ? [forced] : allPhases).forEach(phase => {
      const m = matchTemplateTypeForPhase_(name, colsByPhase[phase] || []);
      if (m) row[m.col] = 'x';
    });
    newRows.push(row);
  });
  if (newRows.length) mapSheet.getRange(mapSheet.getLastRow() + 1, 1, newRows.length, width).setValues(newRows);
}

// ---------------------------------------------------------------------------
// Equipment Tracker data for LaunchPad. Port of the site script's doGet()
// default branch: the Output rows with each checklist, test and issue's
// status and CxAlloy link, plus the tracker config. read(name) returns a
// tab's displayed values ([] if the tab is missing).
// ---------------------------------------------------------------------------

function computeEquipmentPayload_(read, matrixTab, projectID, cxHost) {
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
    if (nameIdx > -1 && eqSysIdx > -1) {
      for (let i = 1; i < equipmentData.length; i++) {
        const name = equipmentData[i][nameIdx], eId = equipmentData[i][eqSysIdx];
        if (name && projectID && projectID !== 'ENTER_YOUR_projectID_HERE' && eId) eqMap[name.toString().trim()] = `${host}/project/${projectID}/equipment/${eId}`;
      }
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
  config.checklistTypesByPhase = { L2: assetMatrix.typesByPhase.L2 || [], L3: assetMatrix.typesByPhase.L3 || [], L4: assetMatrix.typesByPhase.L4 || [] };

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
  if (config.openStatuses.length === 0) config.openStatuses = [{ name: 'Open', color: '#fff9c4' }];
  if (config.closedStatuses.length === 0) config.closedStatuses = [{ name: 'Closed', color: '#c8e6c9' }];

  const assetHeaders = assetData[0].map(h => h.toString().trim());
  let assetColIdx = assetHeaders.findIndex(h => h.toLowerCase() === 'asset' || h.toLowerCase() === 'name' || h.toLowerCase() === 'equipment');
  if (assetColIdx === -1) assetColIdx = 0;
  const validRows = assetData.slice(1).filter(row => row[assetColIdx] && String(row[assetColIdx]).trim() !== '' && assetMatrix.assets.has(String(row[assetColIdx]).trim()));

  const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const maxCols = { iss: 0 };
  ['L2', 'L3', 'L4'].forEach(phase => (config.checklistTypesByPhase[phase] || []).forEach(label => { maxCols[phase + ' ' + label] = 1; }));
  assetHeaders.forEach(h => {
    const mIss = h.match(/Issue.*?(\d+)/i); if (mIss) maxCols.iss = Math.max(maxCols.iss, parseInt(mIss[1]));
    ['L2', 'L3', 'L4'].forEach(phase => (config.checklistTypesByPhase[phase] || []).forEach(label => {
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
      (config.checklistTypesByPhase[level] || []).forEach(label => {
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
    Object.keys(obj).forEach(k => { if (obj[k] === '') delete obj[k]; });
    return obj;
  });
  config.maxCols = actualMaxCols;
  return { data: result, config: config, debug: ['Built by the LaunchPad engine ' + ENGINE_VERSION] };
}

// ---------------------------------------------------------------------------
// Dashboard data for LaunchPad. Port of the site script's buildDashboardJson_.
// ---------------------------------------------------------------------------

function computeDashboard_(read, projectIdParam) {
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
    return {
      level: levelFromTypeName(t), status: col(cl.headers, r, 'status'), discipline: col(cl.headers, r, 'discipline'),
      assigned_company: col(cl.headers, r, 'assigned_name'), assigned_type: col(cl.headers, r, 'assigned_type'),
      asset_key: col(cl.headers, r, 'asset_key'), type_name: t
    };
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

function writeJsonTab_(ss, name, obj) {
  const json = JSON.stringify(obj);
  const rows = [['LaunchPad engine data. Built ' + new Date().toISOString() + ' by engine ' + ENGINE_VERSION + '. Do not edit.']];
  for (let i = 0; i < json.length; i += JSON_PIECE) rows.push(['|' + json.slice(i, i + JSON_PIECE)]);
  let sh = ss.getSheetByName(name);
  if (!sh) sh = ss.insertSheet(name);
  sh.clear();
  sh.getRange(1, 1, rows.length, 1).setNumberFormat('@').setValues(rows);
}

// Lets a Node test load this file (Apps Script ignores it).
if (typeof module !== 'undefined') module.exports = { cxInstance_, cxHost_, computeEquipment_, readAssetMatrix_, readChecklistTypeMapping_, compareTabs_, computeEquipmentPayload_, computeDashboard_, fetchCxAlloy_, toGrid_, keepSiteAreas_, appendTypeMapping_, writeJsonTab_, dashboardSummary_ };
