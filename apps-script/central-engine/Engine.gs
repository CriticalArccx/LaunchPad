/**
 * LaunchPad central engine (ARC-549, ADR 0006).
 *
 * One copy of the calculations for every site. This script lives in one
 * "LaunchPad Engine" Google Sheet. On a timer it opens each site's API data
 * Sheet (listed on the Sites tab), reads the raw CxAlloy tabs and the site's
 * settings tabs, works out the Equipment Tracker results, and writes them back
 * to that site's Sheet.
 *
 * Each site has a Mode on the Sites tab:
 *   off     the engine skips the site (the site's own script does the work)
 *   shadow  the engine writes to "Engine ..." tabs and logs how they differ
 *           from the site's own tabs; LaunchPad still reads the site's tabs
 *   live    the engine writes the real tabs (Output, Open Counts, LP_Data);
 *           the site's own generateChecklistMatrix trigger must be removed
 *
 * The calculations are a port of generateChecklistMatrix() from the site
 * script, with the same inputs and the same results. Change them here only,
 * then paste this file into the Engine Sheet's script (see README.md).
 *
 * No secrets in this file. The engine needs no API keys: it only reads and
 * writes Sheets that its owner account can edit.
 */

const ENGINE_VERSION = '1.0.0';
const SITES_TAB = 'Sites';
const RUN_LOG_TAB = 'Run Log';
const SITES_HEADERS = ['Site key', 'Sheet ID', 'Mode', 'Notes', 'Last run', 'Last result'];
const RUN_LOG_HEADERS = ['Time', 'Site key', 'Mode', 'Engine version', 'Assets', 'Rows different from site', 'Seconds', 'Result'];
const OUTPUT_TABS = {
  live: { matrix: 'Output', counts: 'Open Counts', lp: 'LP_Data', summary: 'LP Summary' },
  shadow: { matrix: 'Engine Output', counts: 'Engine Open Counts', lp: 'Engine LP_Data', summary: 'Engine LP Summary' }
};
// Apps Script stops a run at 6 minutes; stop starting new sites after this,
// and carry on with the rest on the next run.
const TIME_BUDGET_MS = 4.5 * 60 * 1000;
const RUN_EVERY_MINUTES = 30;

// ---------------------------------------------------------------------------
// Menu and setup
// ---------------------------------------------------------------------------

function onOpen() {
  SpreadsheetApp.getUi().createMenu('LaunchPad Engine')
    .addItem('Set up tabs', 'setupEngine')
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
  const rule = SpreadsheetApp.newDataValidation().requireValueInList(['off', 'shadow', 'live'], true).build();
  sites.getRange(2, 3, Math.max(1, sites.getMaxRows() - 1), 1).setDataValidation(rule);
  sites.setFrozenRows(1);
  ss.getSheetByName(RUN_LOG_TAB).setFrozenRows(1);
}

function ensureTab_(ss, name, headers) {
  let sh = ss.getSheetByName(name);
  if (!sh) sh = ss.insertSheet(name);
  if (sh.getLastRow() === 0) {
    sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold');
  }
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
    sites.push({ row: r + 1, key: key, sheetId: sheetId, mode: (mode === 'shadow' || mode === 'live') ? mode : 'off' });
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
  let assets = '', diffs = '', result;
  try {
    const ss = SpreadsheetApp.openById(site.sheetId);
    const out = computeEquipment_(readSiteInputs_(ss));
    const tabs = OUTPUT_TABS[site.mode];
    writeTab_(ss, tabs.matrix, out.outputData);
    writeTab_(ss, tabs.counts, out.countData);
    writeTab_(ss, tabs.lp, out.lpData);
    writeTab_(ss, tabs.summary, out.summary);
    assets = out.outputData.length - 1;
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
  engine.getSheetByName(RUN_LOG_TAB).appendRow([new Date(), site.key, site.mode, ENGINE_VERSION, assets, diffs, secs, result]);
  engine.getSheetByName(SITES_TAB).getRange(site.row, 5, 1, 2).setValues([[new Date(), result + (diffs !== '' ? ' (' + diffs + ' rows differ)' : '')]]);
  return result + (diffs !== '' ? ', ' + diffs + ' rows differ from the site tabs' : '');
}

function writeTab_(ss, name, rows) {
  let sh = ss.getSheetByName(name);
  if (!sh) sh = ss.insertSheet(name);
  sh.clear();
  if (rows.length > 1) {
    sh.getRange(1, 1, rows.length, rows[0].length).setValues(rows);
    sh.getRange(1, 1, 1, rows[0].length).setFontWeight('bold');
  } else {
    sh.getRange('A1').setValue('No data found.');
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
      const url = 'https://google.cxalloy.com/project/' + a.ProjectID + '/equipment/' + a.EquipmentID;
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

// Lets a Node test load this file (Apps Script ignores it).
if (typeof module !== 'undefined') module.exports = { computeEquipment_, readAssetMatrix_, readChecklistTypeMapping_, compareTabs_ };
