/**
 * CxAlloyFetch.gs: the CxAlloy side of a site's Apps Script (ARC-778).
 *
 * Two parts, one file, the same for every site:
 *   1. The CxAlloy fetch: pulls the project's CxAlloy data into this Sheet's
 *      raw data tabs. It is the only part of a site's script that talks to
 *      CxAlloy.
 *   2. The engine reader (SiteReader, at the bottom): serves LaunchPad what
 *      the central engine builds in this Sheet (Equipment Tracker data,
 *      Dashboard data, LP_Data statuses). The engine itself builds Output,
 *      Open Counts, LP_Data, LP_EST_Data and the LP ... tabs, so none of that
 *      is here.
 *
 * The reader needs one line as the very first line of the site's doGet(e),
 * then a redeploy (Deploy > Manage deployments > Edit > New version):
 *
 *     var fromEngine = lpEngineServe_(e); if (fromEngine) return fromEngine;
 *
 * Until the engine has written this Sheet's LP ... tabs, that line changes
 * nothing: the site's own doGet answers as before. Do not also add
 * SiteReader.gs as its own file; this file already has it.
 *
 * Tabs written (each one is left as it was if its fetch fails):
 *   Projects, Equipment, Attributes, Checklist Templates, Checklists, Tests,
 *   Issues, People, CxAlloy Settings
 *
 * SETUP: Project Settings (gear icon) > Script properties > Add script property
 *   CXALLOY_IDENTIFIER   required  API identifier from CxAlloy
 *   CXALLOY_SECRET       required  API secret from CxAlloy
 *   CXALLOY_PROJECT_ID   required  the CxAlloy project number, e.g. 42564
 *   CXALLOY_HOST         required  which CxAlloy: "google", "tq", or a full host
 *                                  such as "tq.cxalloy.com"
 *   AREA_SOURCE          optional  "areas_served" (default): the Equipment
 *                                  tab's space column takes the asset's first
 *                                  Area Served ("Other" when it has none).
 *                                  "space": keep CxAlloy's own space.
 *   AREA_PREFIX          optional  text put before the area, default "Area".
 *                                  Set it to "none" for no prefix.
 *   AREA_INCLUDE_FLOOR   optional  "true" (default) puts the floor between the
 *                                  prefix and the area: "Area 1st Phase 6".
 *   USE_ASSET_MATRIX     optional  "true": the engine works from the Asset
 *                                  Matrix tab (only the assets it lists, its
 *                                  checklist types per level), and new
 *                                  checklist templates get a row in the
 *                                  Checklist Type Mapping tab.
 *                                  "false": the Asset Matrix tab is renamed
 *                                  "Asset Matrix (off)" (nothing in it is
 *                                  cleared), so the engine covers every asset,
 *                                  Gate / Support by checklist type.
 *                                  Not set: the tabs are left as they are.
 *                                  The switch happens at the start of the next
 *                                  fetch, or at once with turnAssetMatrixOn /
 *                                  turnAssetMatrixOff from the editor.
 *
 * Then run checkCxAlloySetup once from the editor (it asks for permissions and
 * logs what it found), then fetchAndUpdateCxAlloyData. Existing time-driven
 * triggers on fetchAndUpdateCxAlloyData keep working.
 *
 * If the site's old script is still in this project, delete its CxAlloy fetch
 * functions first (fetchAndUpdate..., fetchData, fetchPaginatedData,
 * fetchPaginatedPostData, sendRequest, populateSheetWithData, ifareaserved,
 * moveColumnData, combineColumnsWithPrefix, createAllSpreadsheets,
 * createSpreadsheet, getChecklistTemplateNameMap_, debugChecklistFields and the
 * CXALLOY_IDENTIFIER / CXALLOY_SECRET constants), and any copy of the engine
 * reader (a SiteReader file, or lpEngineServe_, lpStatusRows_ and
 * lpEngineTab_ pasted into another file). Two functions with the same name in
 * one project means only one of them runs.
 */

// --- Entry points ------------------------------------------------------------

/** Pulls everything. Point the time-driven trigger at this. */
function fetchAndUpdateCxAlloyData() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) { console.warn('A CxAlloy fetch is already running; skipping this one.'); return; }
  try {
    const cfg = cxConfig_();
    const matrixOn = cxApplyAssetMatrixSwitch_(cfg);
    const failed = [];
    const step = (name, fn) => {
      const t0 = Date.now();
      try { fn(); console.log(name + ': done in ' + Math.round((Date.now() - t0) / 1000) + 's'); }
      catch (err) { failed.push(name); console.error(name + ' failed; its tab was left as it was. ' + err); }
    };

    step('Projects', () => cxWriteTab_('Projects', cxGet_(cfg, '/project')));

    step('Equipment and Attributes', () => {
      const equipment = cxGetPaged_(cfg, '/equipment', { include: 'systems,zones,attributes,areas_served' });
      cxWriteTab_('Equipment', equipment.map(eq => cxApplyArea_(cfg, eq)));
      cxWriteTab_('Attributes', cxAttributeRows_(equipment));
    });

    let templates = null;
    step('Checklist Templates', () => {
      templates = cxGet_(cfg, '/checklisttemplate', { project_id: cfg.projectId });
      cxWriteTab_('Checklist Templates', templates);
    });

    step('Checklists', () => {
      const rows = cxPostPaged_(cfg, '/checklist', ['time_to_close', 'extended_status']);
      const tplName = cxTemplateNames_(templates);
      rows.forEach(r => {
        cxFlatten_(r, r.extended_status);
        delete r.extended_status;
        r.template_name = tplName[r.template_id] || '';
      });
      cxWriteTab_('Checklists', rows);
    });

    step('Tests', () => {
      const rows = cxPostPaged_(cfg, '/test', ['attempts']);
      rows.forEach(r => {
        const a = Array.isArray(r.attempts) ? r.attempts : [];
        r.status_change_date = a.length ? (a[a.length - 1].status_change_date || '') : '';
      });
      cxWriteTab_('Tests', rows);
    });

    step('Issues', () => {
      const rows = cxPostPaged_(cfg, '/issue', ['comments', 'time_to_close', 'extended_status', 'collaborators']);
      rows.forEach(r => {
        cxFlatten_(r, r.extended_status);
        const c = (Array.isArray(r.comments) && r.comments[0]) || {};
        if (!r.comments) r.comments = '';
        r.created_name = c.created_name || '';
        r.comment = c.comment || '';
        r.issuecomment_id = c.issuecomment_id || '';
        r.comment_date_created = c.date_created || '';
        r.fk_issue = c.fk_issue || '';
      });
      cxWriteTab_('Issues', rows);
    });

    step('People', () => {
      const people = cxGetPaged_(cfg, '/person', {});
      cxWriteTab_('People', people.map(p => ({
        Name: ((p.first_name || '') + ' ' + (p.last_name || '')).trim(),
        Company: p.company || ''
      })));
    });

    step('CxAlloy Settings', () => cxWriteTab_('CxAlloy Settings', cxSettingsRows_(cfg)));

    // With the Asset Matrix on, new checklist templates get a row in the
    // Checklist Type Mapping tab (the site's job, not the engine's).
    if (matrixOn) {
      step('Checklist Type Mapping', () => cxBuildChecklistTypeMapping_(templates));
    }

    if (failed.length) throw new Error('CxAlloy fetch finished with failures: ' + failed.join(', ') + '. See the log.');
  } finally {
    lock.releaseLock();
  }
}

/** Run once from the editor: checks the script properties and the API keys. */
function checkCxAlloySetup() {
  const cfg = cxConfig_();
  console.log('CxAlloy host: ' + cfg.host + ', project ' + cfg.projectId);
  const projects = cxGet_(cfg, '/project');
  const mine = (projects || []).find(p => String(p.project_id) === String(cfg.projectId));
  if (!mine) throw new Error('The keys work, but project ' + cfg.projectId + ' is not one of the ' + (projects || []).length + ' projects they can see on ' + cfg.host + '. Check CXALLOY_PROJECT_ID and CXALLOY_HOST.');
  console.log('OK: the keys can read "' + mine.name + '". Area source: ' + cfg.areaSource + ', prefix: "' + cfg.areaPrefix + '", floor: ' + cfg.areaIncludeFloor);
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const assets = cxMatrixAssetCount_(ss.getSheetByName(CX_MATRIX_ON));
  console.log('Asset Matrix: USE_ASSET_MATRIX is ' + cfg.assetMatrix + '. ' +
    (ss.getSheetByName(CX_MATRIX_ON) ? 'The Asset Matrix tab lists ' + assets + ' asset(s), so the engine ' + (assets ? 'uses it.' : 'works without it (it lists none).')
      : 'There is no Asset Matrix tab' + (ss.getSheetByName(CX_MATRIX_OFF) ? " (it is turned off as '" + CX_MATRIX_OFF + "')" : '') + ', so the engine works without one.') +
    ' Changes to USE_ASSET_MATRIX take effect on the next fetchAndUpdateCxAlloyData run.');
}

/** Turns the Asset Matrix on from the editor (same as USE_ASSET_MATRIX = true, then a switch now). */
function turnAssetMatrixOn() { cxSetMatrixProperty_('true'); }

/** Turns the Asset Matrix off from the editor. Its tab is renamed, not cleared. */
function turnAssetMatrixOff() { cxSetMatrixProperty_('false'); }

function cxSetMatrixProperty_(value) {
  PropertiesService.getScriptProperties().setProperty('USE_ASSET_MATRIX', value);
  const on = cxApplyAssetMatrixSwitch_(cxConfig_());
  console.log('Asset Matrix is now ' + (on ? 'in use' : 'not in use') + '. The engine follows on its next run for this site.');
}

// --- Settings ----------------------------------------------------------------

function cxConfig_() {
  const p = PropertiesService.getScriptProperties().getProperties();
  const need = ['CXALLOY_IDENTIFIER', 'CXALLOY_SECRET', 'CXALLOY_PROJECT_ID', 'CXALLOY_HOST'].filter(k => !String(p[k] || '').trim());
  if (need.length) throw new Error('Missing script properties: ' + need.join(', ') + '. Add them in Project Settings > Script properties.');

  let host = String(p.CXALLOY_HOST).trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  if (host.indexOf('.') === -1) host = host + '.cxalloy.com'; // "google" -> google.cxalloy.com, "tq" -> tq.cxalloy.com

  const prefix = String(p.AREA_PREFIX == null ? 'Area' : p.AREA_PREFIX).trim();
  return {
    identifier: String(p.CXALLOY_IDENTIFIER).trim(),
    secret: String(p.CXALLOY_SECRET).trim(),
    projectId: String(p.CXALLOY_PROJECT_ID).trim(),
    host: host,
    base: 'https://' + host + '/api/v1',
    areaSource: String(p.AREA_SOURCE || 'areas_served').trim().toLowerCase(),
    areaPrefix: prefix.toLowerCase() === 'none' ? '' : prefix,
    areaIncludeFloor: String(p.AREA_INCLUDE_FLOOR || 'true').trim().toLowerCase() !== 'false',
    assetMatrix: cxOnOff_(p.USE_ASSET_MATRIX)
  };
}

function cxOnOff_(v) {
  const s = String(v == null ? '' : v).trim().toLowerCase();
  if (['true', 'on', 'yes', '1'].indexOf(s) > -1) return 'on';
  if (['false', 'off', 'no', '0'].indexOf(s) > -1) return 'off';
  return 'auto';
}

// --- Asset Matrix on / off ---------------------------------------------------
//
// The engine decides for itself (ARC-711): an "Asset Matrix" tab that lists
// assets means the tracker covers only those assets, with the matrix's
// checklist types per level; no tab (or no assets in it) means every asset,
// with Gate / Support per level from each checklist's type_name. So the
// switch is the tab's name: off renames it to "Asset Matrix (off)", on
// renames it back. Nothing in it is cleared, so turning it back on restores
// it exactly.

const CX_MATRIX_ON = 'Asset Matrix';
const CX_MATRIX_OFF = 'Asset Matrix (off)';

/** Applies USE_ASSET_MATRIX to the tab names. Returns true when the engine will use the matrix. */
function cxApplyAssetMatrixSwitch_(cfg) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let on = ss.getSheetByName(CX_MATRIX_ON);
  const off = ss.getSheetByName(CX_MATRIX_OFF);

  if (cfg.assetMatrix === 'off' && on) {
    // An older turned-off copy is kept under a dated name, so "Asset Matrix
    // (off)" is always the one just turned off (the one "on" brings back).
    if (off) {
      const old = CX_MATRIX_OFF.replace(')', ' before ' + Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd HHmm') + ')');
      off.setName(old);
      console.log("An older '" + CX_MATRIX_OFF + "' tab is kept as '" + old + "'.");
    }
    on.setName(CX_MATRIX_OFF);
    console.log("Asset Matrix turned off: its tab is now '" + CX_MATRIX_OFF + "'. The engine covers every asset, Gate / Support by checklist type.");
    on = null;
  } else if (cfg.assetMatrix === 'on' && !on) {
    if (off) {
      off.setName(CX_MATRIX_ON);
      on = off;
      console.log("Asset Matrix turned on: '" + CX_MATRIX_OFF + "' is the Asset Matrix tab again.");
    } else {
      console.warn('USE_ASSET_MATRIX is true but this Sheet has no Asset Matrix tab. The engine works without one until the tab is added.');
    }
  }

  const assets = cxMatrixAssetCount_(on);
  if (on && !assets) console.warn('The Asset Matrix tab lists no assets (they start on row 3), so the engine works without it.');
  return assets > 0;
}

/** Assets listed in an Asset Matrix tab: column A from row 3 down (rows 1 and 2 are the headers). */
function cxMatrixAssetCount_(sheet) {
  if (!sheet || sheet.getLastRow() < 3) return 0;
  return sheet.getRange(3, 1, sheet.getLastRow() - 2, 1).getDisplayValues().filter(r => String(r[0]).trim()).length;
}

// --- CxAlloy API -------------------------------------------------------------

const CX_PAGE_SIZE = 500;
const CX_MAX_PAGES = 400; // 200,000 records; a guard against a page loop

function cxHex_(bytes) {
  return bytes.map(b => ('0' + ((b < 0 ? b + 256 : b).toString(16))).slice(-2)).join('');
}

/** One signed request. Retries rate limits and server errors; throws on anything else. */
function cxRequest_(cfg, method, path, query, body) {
  const qs = Object.keys(query || {}).map(k => encodeURIComponent(k) + '=' + encodeURIComponent(query[k])).join('&');
  const url = cfg.base + path + (qs ? '?' + qs : '');
  const payload = body ? JSON.stringify(body) : '';

  for (let attempt = 1; ; attempt++) {
    const ts = Math.floor(Date.now() / 1000).toString();
    const sig = cxHex_(Utilities.computeHmacSha256Signature(payload + ts, cfg.secret));
    const opts = {
      method: method,
      muteHttpExceptions: true,
      headers: {
        'cache-control': 'no-cache',
        'content-type': 'application/json',
        'cxalloy-identifier': cfg.identifier,
        'cxalloy-signature': sig,
        'cxalloy-timestamp': ts
      }
    };
    if (body) opts.payload = payload;

    const res = UrlFetchApp.fetch(url, opts);
    const code = res.getResponseCode();
    if (code === 200) return JSON.parse(res.getContentText());
    if ((code === 429 || code >= 500) && attempt < 4) { Utilities.sleep(2000 * attempt); continue; }
    throw new Error(method.toUpperCase() + ' ' + path + ': HTTP ' + code + ' ' + res.getContentText().slice(0, 200));
  }
}

function cxList_(r) {
  if (Array.isArray(r)) return r;
  return (r && (r.records || r.data)) || [];
}

function cxGet_(cfg, path, query) {
  return cxList_(cxRequest_(cfg, 'get', path, query, null));
}

/** GET endpoints that page with &page= (equipment, person). */
function cxGetPaged_(cfg, path, query) {
  const all = [];
  let firstOfLast = null;
  for (let page = 1; page <= CX_MAX_PAGES; page++) {
    const q = Object.assign({ project_id: cfg.projectId }, query, { page: page });
    const rows = cxGet_(cfg, path, q);
    const first = rows.length ? JSON.stringify(rows[0]) : null;
    if (first !== null && first === firstOfLast) break; // the endpoint ignored page and sent the same rows again
    firstOfLast = first;
    rows.forEach(r => all.push(r));
    if (rows.length < CX_PAGE_SIZE) return all;
  }
  return all;
}

/** POST endpoints that page in the body (checklist, test, issue). */
function cxPostPaged_(cfg, path, include) {
  const all = [];
  for (let page = 1; page <= CX_MAX_PAGES; page++) {
    const rows = cxList_(cxRequest_(cfg, 'post', path, null, { project_id: Number(cfg.projectId), page: page, include: include }));
    rows.forEach(r => all.push(r));
    if (rows.length < CX_PAGE_SIZE) break;
  }
  console.log(path + ': ' + all.length + ' records');
  return all;
}

// --- Shaping the data --------------------------------------------------------

/** Copies each plain value of obj onto row, without overwriting a field row already has. */
function cxFlatten_(row, obj) {
  if (!obj || typeof obj !== 'object') return;
  Object.keys(obj).forEach(k => {
    const v = obj[k];
    if (k in row) return;
    if (Array.isArray(v)) {
      if (v.some(x => x !== null && typeof x === 'object')) return;
      row[k] = v.join('\n'); // several dates for one status
    } else if (v === null || typeof v !== 'object') {
      row[k] = v;
    }
  });
}

function cxTemplateNames_(templates) {
  const map = {};
  (templates || []).forEach(t => {
    const id = t.template_id != null ? t.template_id : (t.checklisttemplate_id != null ? t.checklisttemplate_id : t.id);
    if (id != null && id !== '') map[id] = t.name || '';
  });
  return map;
}

/**
 * The area handling the site sheets used (ifareaserved, moveColumnData and
 * combineColumnsWithPrefix), done by column name instead of column number:
 *   space = the first Area Served's name, or "Other" when there is none
 *   space = "<prefix> <floor> <space>"
 */
function cxApplyArea_(cfg, eq) {
  let area = eq.space || '';
  if (cfg.areaSource === 'areas_served') {
    const served = Array.isArray(eq.areas_served) ? eq.areas_served[0] : eq.areas_served;
    area = String((served && (served.area_served_name || served.name)) || '').replace(/}+$/, '').trim() || 'Other';
  }
  const parts = [cfg.areaPrefix, cfg.areaIncludeFloor ? String(eq.floor || '').trim() : '', area].filter(Boolean);
  eq.space = parts.join(' ');
  return eq;
}

/** One row per asset: "Asset Name" and one column per attribute name (value plus unit). */
function cxAttributeRows_(equipment) {
  const names = {};
  equipment.forEach(eq => (eq.attributes || []).forEach(a => { if (a && a.name) names[a.name] = true; }));
  const cols = Object.keys(names).sort();
  return equipment.map(eq => {
    const row = { 'Asset Name': eq.name || '' };
    cols.forEach(c => { row[c] = ''; });
    (eq.attributes || []).forEach(a => {
      if (!a || !a.name) return;
      let v = a.value == null ? '' : String(a.value);
      if (a.unit && v !== '') v += ' ' + a.unit;
      row[a.name] = v;
    });
    return row;
  });
}

/** The CxAlloy Settings tab: four lists side by side (LaunchPad reads these column names). */
function cxSettingsRows_(cfg) {
  const q = { project_id: cfg.projectId };
  const cls = cxGet_(cfg, '/checkliststatus', q);
  const clt = cxGet_(cfg, '/checklisttype', q);
  const iss = cxGet_(cfg, '/issuestatus', q);
  const pri = cxGet_(cfg, '/priority', q);
  const n = Math.max(cls.length, clt.length, iss.length, pri.length);
  const rows = [];
  for (let i = 0; i < n; i++) {
    const a = cls[i] || {}, b = clt[i] || {}, c = iss[i] || {}, d = pri[i] || {};
    rows.push({
      'Checklist Status ID': a.checklistsectionstatus_id || a.id || '',
      'Checklist Status Name': a.name || '',
      'Checklist Status Color': a.color || '',
      'Checklist Type ID': b.checklisttype_id || b.id || '',
      'Checklist Type Name': b.name || '',
      'Issue Status ID': c.issuestatus_id || c.id || '',
      'Issue Status Name': c.name || '',
      'Issue Status Color': c.color || '',
      'Issue Priority ID': d.issuepriority_id || d.id || '',
      'Issue Priority Name': d.name || '',
      'Issue Priority Color': d.color || ''
    });
  }
  return rows;
}

// --- Checklist Type Mapping (only with the Asset Matrix on) ------------------
//
// Same as the site sheets' buildChecklistTypeMapping: the tab is laid out like
// the Asset Matrix (its two header rows copied once), column A is a template
// name, and an 'x' marks the (level, type) column it counts toward. Rows
// already there are never changed, so hand corrections stay; only templates
// not yet listed are added, with a best guess.

function cxBuildChecklistTypeMapping_(templates) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const matrix = ss.getSheetByName(CX_MATRIX_ON);
  if (!matrix || matrix.getLastColumn() < 2) { console.warn('No Asset Matrix tab to copy the column layout from; Checklist Type Mapping skipped.'); return; }

  let list = templates;
  if (!list) { // the template fetch failed this run: use the tab from the last good run
    const t = ss.getSheetByName('Checklist Templates');
    const v = t ? t.getDataRange().getValues() : [];
    const h = (v[0] || []).map(x => String(x).toLowerCase().trim());
    const iName = h.indexOf('name');
    list = iName < 0 ? [] : v.slice(1).map(r => ({ name: r[iName] }));
  }
  const names = Array.from(new Set((list || []).map(t => String(t.name || '').trim()).filter(Boolean)));
  if (!names.length) return;

  let map = ss.getSheetByName('Checklist Type Mapping');
  if (!map) map = ss.insertSheet('Checklist Type Mapping');
  if (map.getLastRow() < 2) {
    const w = matrix.getLastColumn();
    matrix.getRange(1, 1, 2, w).copyTo(map.getRange(1, 1, 2, w));
    map.getRange(1, 1).setValue('Template Name');
  }

  const shown = map.getDataRange().getDisplayValues();
  const typeCols = cxMatrixTypeColumns_(shown);
  const width = map.getLastColumn();
  const have = new Set(shown.slice(2).map(r => String(r[0] || '').trim()).filter(Boolean));

  const byPhase = {};
  typeCols.forEach(tc => { (byPhase[tc.phase] = byPhase[tc.phase] || []).push(tc); });
  const allPhases = Object.keys(byPhase);

  const rows = [];
  names.forEach(name => {
    if (have.has(name)) return;
    const marker = cxPhaseMarker_(name);
    const row = new Array(width).fill('');
    row[0] = name;
    (marker ? [marker] : allPhases).forEach(phase => { // "i2" / "i3" match no Level column, so they stay blank
      const hit = cxMatchTemplateType_(name, byPhase[phase] || []);
      if (hit) row[hit.col] = 'x';
    });
    rows.push(row);
  });
  if (rows.length) map.getRange(map.getLastRow() + 1, 1, rows.length, width).setValues(rows);
  console.log('Checklist Type Mapping: ' + rows.length + ' new template(s) added.');
}

/** Row 1: merged "Level 2/3/4" labels; row 2: type labels. Returns [{ col, phase, label }]. */
function cxMatrixTypeColumns_(data) {
  if (!data || data.length < 2) return [];
  const cols = [];
  let phase = '';
  for (let c = 0; c < data[0].length; c++) {
    const m = String(data[0][c] || '').trim().match(/level\s*(\d)/i);
    if (m) phase = 'L' + m[1];
    const label = String(data[1][c] || '').trim();
    if (c > 0 && label && phase) cols.push({ col: c, phase: phase, label: label });
  }
  return cols;
}

/** "L2" in a template name is Level 2; "i2" is a different, non-Level marker. */
function cxPhaseMarker_(name) {
  const m = String(name).match(/\b([il])(\d)\b/i);
  return m ? (m[1].toLowerCase() === 'i' ? 'I' : 'L') + m[2] : null;
}

function cxNorm_(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9]/g, ''); }

/** Best type column for a template name within one level, by whole dash-separated segments. */
function cxMatchTemplateType_(name, cols) {
  const work = String(name).replace(/^\s*[il]\d\s*-\s*/i, '').replace(/-\s*v?\d+(\.\d+)*\s*$/i, '').trim();
  const segs = work.split(/\s*-\s*/).map(cxNorm_).filter(Boolean);
  const labels = cols.map(tc => ({ tc: tc, norm: cxNorm_(tc.label) }));
  const SLACK = 6; // "Mechanical" vs "Mech", not "Fire Suppression Wet Zone" vs "Fire"
  for (const s of segs) for (const l of labels) if (l.norm && l.norm !== 'checklist' && s === l.norm) return l.tc;
  for (const s of segs) for (const l of labels) {
    if (!l.norm || l.norm === 'checklist' || l.norm.length < 4) continue;
    if (s.startsWith(l.norm) && s.length - l.norm.length <= SLACK) return l.tc;
    if (l.norm.startsWith(s) && s.length >= 4 && l.norm.length - s.length <= SLACK) return l.tc;
  }
  for (const s of segs) for (const l of labels) if (l.norm === 'checklist' && s === 'checklist') return l.tc;
  return null;
}

// --- Writing tabs ------------------------------------------------------------

const CX_CELL_MAX = 49000; // Sheets refuses a cell over 50,000 characters

/**
 * Replaces a tab with the records: one header row (every field seen in any
 * record, in first-seen order), then one row per record. Only called after
 * the fetch worked, so a failed fetch never empties a tab.
 */
function cxWriteTab_(name, records) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(name) || ss.insertSheet(name);
  const list = Array.isArray(records) ? records : [];

  const headers = [];
  const seen = {};
  list.forEach(r => Object.keys(r || {}).forEach(k => { if (!seen[k]) { seen[k] = true; headers.push(k); } }));

  sheet.clear();
  if (!list.length || !headers.length) { sheet.getRange(1, 1).setValue('No data available'); return; }

  const cell = v => {
    if (v === null || v === undefined) return '';
    if (typeof v === 'string' && v.length > CX_CELL_MAX) return v.slice(0, CX_CELL_MAX);
    return v;
  };
  const values = [headers].concat(list.map(r => headers.map(h => cell(r[h]))));
  sheet.getRange(1, 1, values.length, headers.length).setValues(values);
}

// === Engine reader (SiteReader) =============================================
// The same functions as apps-script/central-engine/SiteReader.gs, which older
// sites add as its own file. Keep the two identical: change both in the same
// PR (see the engine README, "Changing anything").
//
// What it serves, once doGet starts with the lpEngineServe_ line:
//   - no action (Equipment Tracker data)     <- tab "LP Equipment Data"
//   - action=getDashboardData                <- tab "LP Dashboard Data"
//   - action=getEngineEquipmentData (ARC-692) <- the newer of "LP Equipment
//     Data" (live) and "Engine LP Equipment Data" (shadow); { error } with
//     neither
//   - action=getLpStatus (ARC-706)           <- every LP_Data row:
//     { rows: [{ phase, asset, status, link, duration }] }
// Any other action, or a missing or empty tab, falls through to the site's
// own doGet code.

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
