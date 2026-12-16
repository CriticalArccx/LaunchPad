/**
 * SiteWebApp.gs: what a site's Apps Script web app answers LaunchPad (ARC-778).
 *
 * Every GET action LaunchPad and its sync jobs call on a site, in one file
 * that is the same for every site, with the engine reader (SiteReader)
 * included. It goes in the site's Apps Script project next to CxAlloyFetch.gs,
 * which fills the raw CxAlloy tabs these actions read. Nothing here talks to
 * CxAlloy, and nothing here computes what the central engine computes.
 *
 * Actions (?action=...):
 *   Served from what the engine built (the engine reader, below):
 *     (none)                  Equipment Status Tracker data  <- "LP Equipment Data"
 *     getDashboardData        Dashboard data                 <- "LP Dashboard Data"
 *     getEngineEquipmentData  newer of "LP Equipment Data" and "Engine LP Equipment Data"
 *     getLpStatus             every LP_Data row (Schedule status, Power Flow)
 *   Read from this Sheet's tabs:
 *     lookup&col3=<phase>&col4=<asset>  one LP_Data line: status, link, duration
 *     getReady                LP_Data lines whose status says "ready"
 *     getPhaseRules           the "Phase Rules LP" tab
 *     getEqActivities         Level 2/3/4 Status Names from the Settings tab
 *     getEquipmentAttributes  the Attributes tab
 *     getAssetList            the Equipment tab, for LaunchPad's asset dropdowns
 *     getCxAlloySettings      the CxAlloy Settings tab
 *     getPeople, getChecklists, getIssues
 *                             those tabs; any other parameter named after a
 *                             column filters on it (?action=getIssues&status=Open)
 *     getAppConfig, getScheduleConfig
 *                             the JSON in A1 of "App Config" / "Schedule Config"
 *     getExternalDashboardData  row counts from another Sheet (script property
 *                             EXTERNAL_DASHBOARD_SHEET_ID)
 *   Emails (sent as the account the web app runs as):
 *     requestAccess&email=&admin=  tells the project admin someone asked for access
 *     notifyAdmit&email=           tells the person they were let in
 *     notifyDecline&email=         tells the person they were not
 *
 * Until the engine has written this Sheet's LP tabs, the tracker and dashboard
 * actions answer { error } saying so: put the site in shadow or live mode on
 * the Engine Sheet.
 *
 * SETUP
 *   1. In the site's Apps Script: + > Script, name it SiteWebApp, paste this in.
 *      Delete any other doGet in the project, and any copy of the engine reader
 *      (a SiteReader file, or lpEngineServe_, lpStatusRows_ and lpEngineTab_
 *      pasted elsewhere): two functions with one name means only one runs.
 *      Keep the site's doPost (LaunchPad's saves) if it has one.
 *   2. Optional script properties (Project Settings > Script properties):
 *        LAUNCHPAD_URL                the link in the access emails
 *                                     (default www.launchpad.criticalarccx.com)
 *        EXTERNAL_DASHBOARD_SHEET_ID  only for getExternalDashboardData
 *   3. Deploy > New deployment > Web app: Execute as Me, access Anyone. Put the
 *      /exec URL in the project's google_script_url in LaunchPad. Later
 *      changes: Deploy > Manage deployments > Edit > New version (same URL).
 */

function doGet(e) {
  var fromEngine = lpEngineServe_(e); if (fromEngine) return fromEngine;
  var p = (e && e.parameter) || {};
  var action = p.action || '';
  var handler = SITE_GET_ACTIONS_[action];
  if (!handler) {
    if (action === '' || action === 'getDashboardData') {
      return siteJson_({ error: 'The engine has not built this data in this Sheet yet. Put the site in shadow or live mode on the Engine Sheet and run it.' });
    }
    return siteJson_({ status: 'error', error: 'Unknown action: ' + action });
  }
  try {
    return siteJson_(handler(p));
  } catch (err) {
    return siteJson_({ status: 'error', success: false, error: String(err) });
  }
}

var SITE_GET_ACTIONS_ = {
  lookup: siteLookup_,
  getReady: siteReady_,
  getPhaseRules: function () {
    var sh = siteSheet_('Phase Rules LP');
    return { status: 'success', data: sh ? sh.getDataRange().getValues() : [] };
  },
  getEqActivities: siteEqActivities_,
  getEquipmentAttributes: siteEquipmentAttributes_,
  getAssetList: siteAssetList_,
  getCxAlloySettings: function () { return siteReadTab_('CxAlloy Settings', {}); },
  getPeople: function (p) { return siteReadTab_('People', p); },
  getChecklists: function (p) { return siteReadTab_('Checklists', p); },
  getIssues: function (p) { return siteReadTab_('Issues', p); },
  getAppConfig: function () { return siteA1Json_('App Config'); },
  getScheduleConfig: function () { return siteA1Json_('Schedule Config'); },
  getExternalDashboardData: siteExternalCounts_,
  requestAccess: siteRequestAccess_,
  notifyAdmit: function (p) {
    MailApp.sendEmail(p.email, '✅ Access Granted: QCx LaunchPad',
      'Great news!\n\nYour request for access to the QCx LaunchPad has been approved. ' +
      'You can now sign in using your PIN.\n\n' +
      'Access the LaunchPad here: ' + siteLaunchPadUrl_());
    return { success: true };
  },
  notifyDecline: function (p) {
    MailApp.sendEmail(p.email, 'Update regarding your QCx LaunchPad request',
      'Hello,\n\nAt this time, your request for access to the QCx LaunchPad has been declined. ' +
      'If you believe this is an error, please contact the administrator directly.');
    return { success: true };
  }
};

// --- Actions -----------------------------------------------------------------

/** One LP_Data line, matched on Phase (col3) and Asset (col4): its status, CxAlloy link and duration. */
function siteLookup_(p) {
  var sh = siteSheet_('LP_Data');
  if (!sh || sh.getLastRow() < 2) return { result: 'No Rule Matched / N/A' };
  var range = sh.getDataRange();
  var values = range.getValues();
  for (var i = 1; i < values.length; i++) {
    if (String(values[i][0]) == String(p.col3) && String(values[i][1]) == String(p.col4)) {
      var cell = sh.getRange(i + 1, 3);
      // The engine writes the status as =HYPERLINK("<link>", "<status>"); older
      // sheets put a link on the text instead.
      var m = /^=HYPERLINK\(\s*"([^"]+)"/i.exec(String(cell.getFormula() || ''));
      var url = m ? m[1] : null;
      if (!url) { try { var rich = cell.getRichTextValue(); url = rich ? rich.getLinkUrl() : null; } catch (err) { url = null; } }
      var duration = sh.getRange(i + 1, 4).getDisplayValue();
      if (duration && String(duration).toLowerCase().indexOf('hour') === -1) duration = String(duration).trim() + ' hours';
      return { result: cell.getDisplayValue(), url: url, duration: duration };
    }
  }
  return { result: 'No Rule Matched / N/A' };
}

/** LP_Data lines whose status has "ready" in it. */
function siteReady_() {
  var sh = siteSheet_('LP_Data');
  if (!sh || sh.getLastRow() < 2) return { readyItems: [] };
  var data = sh.getDataRange().getDisplayValues();
  var head = data[0].map(function (h) { return String(h).trim().toLowerCase(); });
  var iPhase = head.indexOf('phase'), iAsset = head.indexOf('asset'), iStatus = head.indexOf('status');
  if (iPhase < 0) iPhase = 0;
  if (iAsset < 0) iAsset = 1;
  if (iStatus < 0) iStatus = 2;
  var items = [];
  for (var i = 1; i < data.length; i++) {
    if (String(data[i][iStatus] || '').toLowerCase().indexOf('ready') !== -1) {
      items.push({ activity: String(data[i][iPhase] || ''), asset: String(data[i][iAsset] || '') });
    }
  }
  return { readyItems: items };
}

/** The Level 2/3/4 Status Names columns of the Settings tab. */
function siteEqActivities_() {
  var sh = siteSheet_('Settings');
  if (!sh) return { status: 'error', error: 'No Settings tab' };
  var data = sh.getDataRange().getValues();
  var head = data[0] || [];
  var out = { L2: [], L3: [], L4: [] };
  [['L2', 'Level 2 Status Names'], ['L3', 'Level 3 Status Names'], ['L4', 'Level 4 Status Names']].forEach(function (pair) {
    var idx = head.indexOf(pair[1]);
    if (idx === -1) return;
    for (var i = 1; i < data.length; i++) if (data[i][idx]) out[pair[0]].push(String(data[i][idx]));
  });
  return { status: 'success', data: out };
}

/** The Attributes tab, one object per asset, blank attributes left out. */
function siteEquipmentAttributes_() {
  var sh = siteSheet_('Attributes');
  if (!sh) return { error: 'Equipment sheet not found' };
  var data = sh.getDataRange().getDisplayValues();
  if (data.length < 2) return { data: [] };
  var head = data[0];
  var out = [];
  for (var i = 1; i < data.length; i++) {
    var obj = {};
    for (var j = 0; j < head.length; j++) {
      var v = String(data[i][j]).trim();
      if (v !== '') obj[head[j]] = v;
    }
    if (obj['Asset Name'] || obj['Asset']) out.push(obj);
  }
  return { data: out };
}

/**
 * The Equipment tab for LaunchPad's asset dropdowns (ARC-238,
 * sync/sync-dropdown-options.mjs): { rows: [{ asset, place, zone,
 * equipment_id, type }], has_place }. Place is the asset's area (the space
 * column, as CxAlloyFetch.gs sets it).
 */
function siteAssetList_() {
  var sh = siteSheet_('Equipment');
  if (!sh) return { rows: [], error: 'No Equipment tab' };
  var data = sh.getDataRange().getDisplayValues();
  if (data.length < 2) return { rows: [], has_place: false };
  var head = data[0].map(function (h) { return String(h).trim().toLowerCase(); });
  var col = function () { for (var k = 0; k < arguments.length; k++) { var i = head.indexOf(arguments[k]); if (i > -1) return i; } return -1; };
  var iName = col('asset', 'name', 'equipment'), iPlace = col('area', 'space'), iZone = col('zone', 'zones');
  var iId = col('equipment_id', 'equipment id', 'id'), iType = col('type', 'asset type');
  if (iName < 0) return { rows: [], error: 'The Equipment tab has no Asset or Name column' };
  var get = function (r, i) { return i > -1 ? String(r[i] || '').trim() : ''; };
  var rows = [];
  for (var r = 1; r < data.length; r++) {
    var asset = get(data[r], iName);
    if (!asset) continue;
    rows.push({ asset: asset, place: get(data[r], iPlace), zone: get(data[r], iZone), equipment_id: get(data[r], iId), type: get(data[r], iType) });
  }
  return { rows: rows, has_place: iPlace > -1 };
}

/** Row counts (and B1) of a few tabs in another Sheet. */
function siteExternalCounts_() {
  var id = PropertiesService.getScriptProperties().getProperty('EXTERNAL_DASHBOARD_SHEET_ID');
  if (!id) return { error: 'Set the EXTERNAL_DASHBOARD_SHEET_ID script property to use this action.' };
  var ss = SpreadsheetApp.openById(id);
  var out = {};
  ['Equipment', 'Checklists', 'Tests', 'Issues'].forEach(function (name) {
    var sh = ss.getSheetByName(name);
    if (!sh) return;
    out[name] = { count: Math.max(0, sh.getLastRow() - 1), summary: sh.getRange('B1').getValue() };
  });
  return out;
}

/** Emails the project admin that someone asked for access. LaunchPad waits for { success: true }. */
function siteRequestAccess_(p) {
  var url = siteLaunchPadUrl_();
  try {
    MailApp.sendEmail(p.admin, '🚀 New Access Request: LaunchPad',
      'A user is requesting access to the QCx LaunchPad.\n\n' +
      'User Email: ' + p.email + '\n\n' +
      'To grant access, click the link below and log in as Admin:\n' +
      url + '?grant=' + encodeURIComponent(p.email));
    return { success: true };
  } catch (err) {
    return { success: false, error: String(err) };
  }
}

// --- Helpers -----------------------------------------------------------------

function siteJson_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function siteSheet_(name) {
  return SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
}

function siteLaunchPadUrl_() {
  return PropertiesService.getScriptProperties().getProperty('LAUNCHPAD_URL') || 'www.launchpad.criticalarccx.com';
}

/** The JSON stored in A1 of a tab, as { status, data } (data null when there is none). */
function siteA1Json_(name) {
  var sh = siteSheet_(name);
  var data = null;
  if (sh) { try { var s = sh.getRange('A1').getValue(); if (s) data = JSON.parse(s); } catch (err) { data = null; } }
  return { status: 'success', data: data };
}

/** A tab as [{ header: value }], filtered by any parameter named after a column (comma-separated values). */
function siteReadTab_(name, params) {
  var sh = siteSheet_(name);
  if (!sh) return { status: 'error', error: 'Sheet "' + name + '" not found' };
  var data = sh.getDataRange().getDisplayValues();
  if (data.length < 2) return { status: 'success', data: [] };
  var head = data[0].map(function (h) { return String(h).trim(); });
  var idx = {};
  head.forEach(function (h, i) { if (h) idx[h.toLowerCase()] = i; });
  var filters = {};
  Object.keys(params || {}).forEach(function (k) {
    if (k === 'action') return;
    var i = idx[k.toLowerCase()];
    if (i === undefined) return;
    var vals = String(params[k]).split(',').map(function (v) { return v.trim().toLowerCase(); }).filter(Boolean);
    if (vals.length) filters[i] = vals;
  });
  var rows = [];
  for (var r = 1; r < data.length; r++) {
    var row = data[r];
    if (row.every(function (v) { return v === ''; })) continue;
    var ok = true;
    for (var f in filters) { if (filters[f].indexOf(String(row[f] || '').trim().toLowerCase()) === -1) { ok = false; break; } }
    if (!ok) continue;
    var obj = {};
    head.forEach(function (h, i) { if (h) obj[h] = row[i]; });
    rows.push(obj);
  }
  return { status: 'success', data: rows };
}

// === Engine reader (SiteReader) =============================================
// The same functions as apps-script/central-engine/SiteReader.gs, which older
// sites add as its own file. Keep the two identical: change both in the same
// PR (see the engine README, "Changing anything"). doGet above already calls
// lpEngineServe_ first, so a site with this file needs no extra line.

function lpEngineServe_(e) {
  var action = (e && e.parameter && e.parameter.action) || '';
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var json = function (text) { return ContentService.createTextOutput(text).setMimeType(ContentService.MimeType.JSON); };
  if (action === 'getEngineEquipmentData') {
    var best = null;
    ['LP Equipment Data', 'Engine LP Equipment Data'].forEach(function (name) {
      var t = lpEngineTab_(ss, name);
      if (t && (!best || t.built > best.built)) best = t;
    });
    return json(best ? best.text : JSON.stringify({ error: 'No engine Equipment Tracker data in this Sheet yet. Is the site in shadow or live mode on the Engine Sheet?' }));
  }
  if (action === 'getLpStatus') return json(JSON.stringify(lpStatusRows_(ss)));
  var tab = action === 'getDashboardData' ? 'LP Dashboard Data' : (action === '' ? 'LP Equipment Data' : null);
  if (!tab) return null;
  var found = lpEngineTab_(ss, tab);
  return found ? json(found.text) : null;
}

// Every LP_Data row (ARC-706): what the site's own ?action=lookup reads, one
// line at a time. The engine writes each Status as =HYPERLINK("<CxAlloy
// asset link>", "<status>"): the link comes from that formula, else from a
// link on the cell's text. Duration as the Schedule shows it ("4 hours").
function lpStatusRows_(ss) {
  var sh = ss.getSheetByName('LP_Data');
  if (!sh || sh.getLastRow() < 2) return { rows: [] };
  var range = sh.getDataRange();
  var shown = range.getDisplayValues();
  var formulas = range.getFormulas();
  var rich = null;
  try { rich = range.getRichTextValues(); } catch (err) { rich = null; }
  var head = shown[0].map(function (h) { return String(h).trim().toLowerCase(); });
  var iPhase = head.indexOf('phase'), iAsset = head.indexOf('asset'), iStatus = head.indexOf('status'), iDur = head.indexOf('duration');
  if (iPhase < 0 || iAsset < 0 || iStatus < 0) return { rows: [], error: 'LP_Data needs Phase, Asset and Status columns' };
  var rows = [];
  for (var r = 1; r < shown.length; r++) {
    var asset = String(shown[r][iAsset] || '').trim();
    if (!asset) continue;
    var m = /^=HYPERLINK\(\s*"([^"]+)"/i.exec(String(formulas[r][iStatus] || ''));
    var link = m ? m[1] : '';
    if (!link && rich) { try { link = (rich[r][iStatus] && rich[r][iStatus].getLinkUrl()) || ''; } catch (err) { link = ''; } }
    var duration = iDur > -1 ? String(shown[r][iDur] || '').trim() : '';
    if (duration && duration.toLowerCase().indexOf('hour') === -1) duration += ' hours';
    rows.push({ phase: String(shown[r][iPhase] || '').trim(), asset: asset, status: String(shown[r][iStatus] || '').trim(), link: link, duration: duration });
  }
  return { rows: rows };
}

// A tab the engine wrote (writeJsonTab_ in Engine.gs): the JSON, and when it
// was built (from the first row, "... Built <ISO time> by engine ..."), or
// null when the tab is missing or empty.
function lpEngineTab_(ss, name) {
  var sh = ss.getSheetByName(name);
  if (!sh || sh.getLastRow() < 2) return null;
  var head = String(sh.getRange(1, 1).getValue());
  var m = head.match(/Built (\S+) by engine/);
  var parts = sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues().map(function (r) { return String(r[0]).replace(/^\|/, ''); });
  return { text: parts.join(''), built: m ? m[1] : '' };
}
// === End of engine reader ====================================================
