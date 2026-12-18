/**
 * CxAlloyFetch.gs: pulls a project's CxAlloy data into this site's API Sheet
 * (ARC-778). The same for every site.
 *
 * It is the only part of a site's script that talks to CxAlloy. It fills the
 * raw data tabs, and has the one write back to CxAlloy (asset attributes
 * edited in LaunchPad, which SiteWebApp.gs's doPost hands to it). The
 * central engine builds Output, Open Counts, LP_Data, LP_EST_Data and the
 * LP ... tabs from the raw tabs, and SiteWebApp.gs (the site's doGet and
 * doPost, with the engine reader) answers LaunchPad. Neither is here.
 *
 * Tabs written (each one is left as it was if its fetch fails):
 *   Projects, Equipment, Attributes, Checklist Templates, Checklists, Tests,
 *   Issues, People, CxAlloy Settings
 *
 * SETUP: Project Settings (gear icon) > Script properties > Add script property
 *   CXALLOY_IDENTIFIER   required  API identifier from CxAlloy
 *   CXALLOY_SECRET       required  API secret from CxAlloy
 *   CXALLOY_HOST         required  which CxAlloy: "google", "tq", or a full host
 *                                  such as "tq.cxalloy.com"
 *   CXALLOY_PROJECT_ID   required  the CxAlloy project number, e.g. 42564.
 *                                  Not known yet? Set the three above, run
 *                                  fetchCxAlloyProjects, and take the
 *                                  project_id from the Projects tab (or the
 *                                  log).
 *   AREA_SOURCE          optional  "areas_served" (default): the Equipment
 *                                  tab's space column takes the area served,
 *                                  read from AREA_SERVED_COLUMN ("Other" when
 *                                  it has none).
 *                                  "space": keep CxAlloy's own space.
 *   AREA_SERVED_COLUMN   optional  the Equipment tab column number to read the
 *                                  area served from (1 = A, 22 = V). Not set:
 *                                  the column headed "areas_served".
 *   AREA_SERVED_TEXT_BEFORE
 *                        optional  the text just before the area's name in
 *                                  that column, default "name=". The area is
 *                                  what follows it, up to the next comma (a
 *                                  closing "}" is dropped). Set it to "none"
 *                                  to take the whole cell.
 *   AREA_PREFIX          optional  text put before the area, default "Area".
 *                                  Set it to "none" for no prefix.
 *   AREA_INCLUDE_FLOOR   optional  "true" (default) puts the floor between the
 *                                  prefix and the area: "Area 1st Phase 6".
 *
 *   The result goes in the Equipment tab's space column:
 *   "<prefix> <floor> <area>", e.g. "Area 1st Phase 6".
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
 * Then, from the editor:
 *   1. fetchCxAlloyProjects: lists every project the keys can see, into the
 *      Projects tab and the log (needs no project ID; asks for permissions
 *      the first time). Put the right project_id in CXALLOY_PROJECT_ID.
 *   2. checkCxAlloySetup: checks the keys can read that project.
 *   3. fetchAndUpdateCxAlloyData: the full pull. Point the time-driven trigger
 *      at it; existing triggers on it keep working.
 *
 * If the site's old script is still in this project, delete its CxAlloy fetch
 * functions first (fetchAndUpdate..., fetchData, fetchPaginatedData,
 * fetchPaginatedPostData, sendRequest, populateSheetWithData, ifareaserved,
 * moveColumnData, combineColumnsWithPrefix, createAllSpreadsheets,
 * createSpreadsheet, getChecklistTemplateNameMap_, debugChecklistFields and the
 * CXALLOY_IDENTIFIER / CXALLOY_SECRET constants). Two functions with the
 * same name in one project means only one of them runs.
 */

// --- Entry points ------------------------------------------------------------

/** Pulls everything. Point the time-driven trigger at this. */
function fetchAndUpdateCxAlloyData() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) { console.warn('A CxAlloy fetch is already running; skipping this one.'); return; }
  try {
    const cfg = cxConfig_({ withoutProject: true });
    if (!cfg.projectId) {
      cxFetchProjects_(cfg);
      throw new Error('CXALLOY_PROJECT_ID is not set, so only the Projects tab was filled. Put the project_id from it in Script properties, then run this again.');
    }
    const matrixOn = cxApplyAssetMatrixSwitch_(cfg);
    const failed = [];
    const step = (name, fn) => {
      const t0 = Date.now();
      try { fn(); console.log(name + ': done in ' + Math.round((Date.now() - t0) / 1000) + 's'); }
      catch (err) { failed.push(name); console.error(name + ' failed; its tab was left as it was. ' + err); }
    };

    step('Projects', () => cxFetchProjects_(cfg));

    step('Equipment and Attributes', () => {
      const equipment = cxGetPaged_(cfg, '/equipment', { include: 'systems,zones,attributes,areas_served' });
      cxWriteTab_('Equipment', equipment);
      // Reads the tab it just wrote, then writes the space column: tried again as a whole (ARC-834).
      cxWithRetry_(() => cxApplyAreaColumn_(cfg), { what: "setting the Equipment space column" });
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

/**
 * Run from the editor before CXALLOY_PROJECT_ID is known: every project the
 * keys can see on CXALLOY_HOST, into the Projects tab, and one line each in
 * the log (project_id, name, number). Needs only the identifier, secret and
 * host.
 */
function fetchCxAlloyProjects() {
  const cfg = cxConfig_({ withoutProject: true });
  const projects = cxFetchProjects_(cfg);
  if (!projects.length) { console.warn('The keys work on ' + cfg.host + ' but see no projects. Is it the right CxAlloy (CXALLOY_HOST)?'); return; }
  console.log(projects.length + ' project(s) on ' + cfg.host + ' (project_id | name | number):');
  projects.forEach(p => console.log(p.project_id + ' | ' + (p.name || '') + ' | ' + (p.number || '')));
  if (!cfg.projectId) console.log('Next: put the right project_id in the CXALLOY_PROJECT_ID script property.');
  else if (!projects.some(p => String(p.project_id) === cfg.projectId)) console.warn('CXALLOY_PROJECT_ID is ' + cfg.projectId + ', which is not in this list. Check it.');
  else console.log('CXALLOY_PROJECT_ID ' + cfg.projectId + ' is "' + projects.find(p => String(p.project_id) === cfg.projectId).name + '".');
}

/** The Projects tab from GET /project (every project the keys can see). */
function cxFetchProjects_(cfg) {
  const projects = cxGet_(cfg, '/project');
  cxWriteTab_('Projects', projects);
  return projects;
}

/** Run once from the editor: checks the script properties and the API keys. */
function checkCxAlloySetup() {
  const cfg = cxConfig_({ withoutProject: true });
  if (!cfg.projectId) {
    fetchCxAlloyProjects();
    throw new Error('The keys work. CXALLOY_PROJECT_ID is not set yet: pick the project_id from the Projects tab or the log above, add it in Script properties, then run this again.');
  }
  console.log('CxAlloy host: ' + cfg.host + ', project ' + cfg.projectId);
  const projects = cxGet_(cfg, '/project');
  const mine = (projects || []).find(p => String(p.project_id) === String(cfg.projectId));
  if (!mine) throw new Error('The keys work, but project ' + cfg.projectId + ' is not one of the ' + (projects || []).length + ' projects they can see on ' + cfg.host + '. Check CXALLOY_PROJECT_ID and CXALLOY_HOST.');
  console.log('OK: the keys can read "' + mine.name + '". Area source: ' + cfg.areaSource +
    (cfg.areaSource === 'space' ? '' : ', column: ' + (cfg.areaColumn || '"areas_served"') + ', text before: "' + cfg.areaTextBefore + '"') +
    ', prefix: "' + cfg.areaPrefix + '", floor: ' + cfg.areaIncludeFloor);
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

/** opts.withoutProject: CXALLOY_PROJECT_ID may be missing (projectId is then ''). */
function cxConfig_(opts) {
  const p = PropertiesService.getScriptProperties().getProperties();
  const keys = ['CXALLOY_IDENTIFIER', 'CXALLOY_SECRET', 'CXALLOY_HOST'].concat(opts && opts.withoutProject ? [] : ['CXALLOY_PROJECT_ID']);
  const need = keys.filter(k => !String(p[k] || '').trim());
  if (need.length) throw new Error('Missing script properties: ' + need.join(', ') + '. Add them in Project Settings > Script properties.' + (need.indexOf('CXALLOY_PROJECT_ID') > -1 ? ' To find the project ID, run fetchCxAlloyProjects.' : ''));

  let host = String(p.CXALLOY_HOST).trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  if (host.indexOf('.') === -1) host = host + '.cxalloy.com'; // "google" -> google.cxalloy.com, "tq" -> tq.cxalloy.com

  const prefix = String(p.AREA_PREFIX == null ? 'Area' : p.AREA_PREFIX).trim();
  const before = String(p.AREA_SERVED_TEXT_BEFORE == null || p.AREA_SERVED_TEXT_BEFORE === '' ? 'name=' : p.AREA_SERVED_TEXT_BEFORE).trim();
  const colText = String(p.AREA_SERVED_COLUMN || '').trim();
  const col = /^\d+$/.test(colText) && Number(colText) > 0 ? Number(colText) : 0;
  if (colText && !col) console.warn('AREA_SERVED_COLUMN "' + colText + '" is not a column number; using the column headed "areas_served".');
  return {
    identifier: String(p.CXALLOY_IDENTIFIER).trim(),
    secret: String(p.CXALLOY_SECRET).trim(),
    projectId: String(p.CXALLOY_PROJECT_ID || '').trim(),
    host: host,
    base: 'https://' + host + '/api/v1',
    areaSource: String(p.AREA_SOURCE || 'areas_served').trim().toLowerCase(),
    areaColumn: col,
    areaTextBefore: before.toLowerCase() === 'none' ? '' : before,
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

// --- Writing attributes back to CxAlloy ---------------------------------------
//
// Used by SiteWebApp.gs's doPost saveAttributes (LaunchPad's Asset Attributes
// page). It is here so this file stays the only one with the CxAlloy keys.
// Returns how many attributes CxAlloy took; each step goes in debug (LaunchPad
// shows the log when a line has "ERROR" or "❌").

function cxUpdateEquipmentAttributes_(assetName, changes, debug) {
  const cfg = cxConfig_();
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  // The asset's CxAlloy equipment ID (and project) from the Equipment tab.
  let equipmentId = null, projectId = cfg.projectId;
  const eqSheet = ss.getSheetByName('Equipment');
  if (eqSheet) {
    const data = eqSheet.getDataRange().getValues();
    const h = data[0].map(x => String(x).toLowerCase().trim());
    let iName = h.indexOf('name'); if (iName === -1) iName = h.indexOf('asset');
    let iId = h.indexOf('equipment_id'); if (iId === -1) iId = h.indexOf('id');
    const iProj = h.indexOf('project_id');
    if (iName > -1 && iId > -1) {
      for (let i = 1; i < data.length; i++) {
        if (String(data[i][iName]).trim() === String(assetName).trim()) {
          equipmentId = data[i][iId];
          if (iProj > -1 && data[i][iProj]) projectId = data[i][iProj];
          break;
        }
      }
    }
  }
  if (!equipmentId) { debug.push('ERROR: Could not find CxAlloy Equipment ID for asset: ' + assetName); return 0; }
  debug.push('Found Equipment ID: ' + equipmentId + ' (Project: ' + projectId + ', ' + cfg.host + ')');

  // The asset's attributes, for their IDs.
  let eq = cxRequest_(cfg, 'get', '/equipment/' + equipmentId, { project_id: projectId, include: 'attributes' }, null);
  if (Array.isArray(eq)) eq = eq[0];
  const attrs = (eq && (eq.attributes || (eq.data && eq.data.attributes))) || [];
  if (!attrs.length) { debug.push('❌ CxAlloy returned no attributes for this asset.'); return 0; }

  const updates = [];
  (changes || []).forEach(ch => {
    const a = attrs.find(x => String(x.name).trim().toLowerCase() === String(ch.attribute).trim().toLowerCase());
    if (a) updates.push({ id: parseInt(a.id || a.equipmentattribute_id || a.attribute_id, 10), value: String(ch.newValue).trim() });
    else debug.push('ERROR: No CxAlloy attribute named "' + ch.attribute + '" on this asset.');
  });
  if (!updates.length) { debug.push('❌ Attributes could not be mapped to CxAlloy IDs.'); return 0; }

  // One request per attribute, sent together. CxAlloy checks the signature
  // against the body with its whitespace removed.
  const requests = updates.map(u => {
    const body = JSON.stringify({
      project_id: parseInt(projectId, 10),
      equipment_id: parseInt(equipmentId, 10),
      equipmentattribute_id: u.id,
      value: u.value
    });
    const ts = Math.floor(Date.now() / 1000).toString();
    return {
      url: cfg.base + '/equipmentattribute_update',
      method: 'post',
      contentType: 'application/json',
      headers: {
        'cache-control': 'no-cache',
        'cxalloy-identifier': cfg.identifier,
        'cxalloy-signature': cxHex_(Utilities.computeHmacSha256Signature(body.replace(/\s+/g, '') + ts, cfg.secret)),
        'cxalloy-timestamp': ts
      },
      payload: body,
      muteHttpExceptions: true
    };
  });
  debug.push('Firing ' + requests.length + ' requests in parallel...');
  let ok = 0;
  UrlFetchApp.fetchAll(requests).forEach((res, i) => {
    const code = res.getResponseCode();
    debug.push('Attr ID ' + updates[i].id + ' -> Response Code: ' + code);
    if (code === 200 || code === 201 || code === 204) ok++;
    else debug.push('Failed Body: ' + res.getContentText().substring(0, 150));
  });
  debug.push(ok ? '✅ Successfully updated ' + ok + ' attribute(s) in CxAlloy!' : '❌ Failed to update attributes. Check the response codes above.');
  return ok;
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
 * combineColumnsWithPrefix), on the Equipment tab as written:
 *   area  = the text after AREA_SERVED_TEXT_BEFORE in column AREA_SERVED_COLUMN,
 *           up to the next comma, or "Other" when there is none
 *   space = "<prefix> <floor> <area>"
 * With AREA_SOURCE "space", CxAlloy's own space is the area.
 */
function cxApplyAreaColumn_(cfg) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Equipment');
  if (!sheet || sheet.getLastRow() < 2) return;
  const data = sheet.getDataRange().getDisplayValues();
  const head = data[0].map(h => String(h).trim().toLowerCase());
  const spaceIdx = head.indexOf('space');
  if (spaceIdx === -1) { console.warn('Equipment tab has no "space" column; the area was not set.'); return; }
  const floorIdx = head.indexOf('floor');

  let srcIdx = spaceIdx;
  if (cfg.areaSource !== 'space') {
    srcIdx = cfg.areaColumn ? cfg.areaColumn - 1 : head.indexOf('areas_served');
    if (srcIdx < 0 || srcIdx >= head.length) {
      console.warn((cfg.areaColumn ? 'AREA_SERVED_COLUMN ' + cfg.areaColumn + ' is past the last column (' + head.length + ')' : 'Equipment tab has no "areas_served" column') + '; the area was not set.');
      return;
    }
  }

  const out = data.slice(1).map(row => {
    const area = cfg.areaSource === 'space' ? String(row[srcIdx] || '').trim() : cxAreaFromText_(row[srcIdx], cfg.areaTextBefore);
    const floor = cfg.areaIncludeFloor && floorIdx > -1 ? String(row[floorIdx] || '').trim() : '';
    return [[cfg.areaPrefix, floor, area].filter(Boolean).join(' ')];
  });
  sheet.getRange(2, spaceIdx + 1, out.length, 1).setValues(out);
}

/** The text after `before` up to the next comma, without a closing "}"; "Other" when there is none. */
function cxAreaFromText_(cell, before) {
  const text = String(cell == null ? '' : cell).trim();
  if (!text) return 'Other';
  let area = text;
  if (before) {
    const m = text.match(new RegExp(before.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(.*?)(?:,|$)'));
    if (!m) return 'Other';
    area = m[1];
  }
  return area.trim().replace(/}+$/, '').replace(/\]+$/, '').replace(/}+$/, '').trim() || 'Other';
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
  if (rows.length) cxWithRetry_(() => map.getRange(map.getLastRow() + 1, 1, rows.length, width).setValues(rows), { what: 'adding to the Checklist Type Mapping tab' });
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

// Sheet writes that time out are tried again (ARC-834). A big Sheet (SAN) is
// still busy after a large write, and the next writes time out at once; the
// engine waits these out the same way (withRetry_, ARC-717). Waits 10, 30
// then 60 seconds, never past CX_RETRY_UNTIL_MS into the run: Apps Script
// stops a run at 6 minutes.
const CX_RUN_STARTED = Date.now();
const CX_RETRY_UNTIL_MS = 5 * 60 * 1000;

/**
 * Runs a Sheet write, then flushes it. On a timeout or passing service error
 * it waits and runs it again (the writes it wraps start by clearing or
 * re-reading, so a second try starts clean); any other error is thrown at
 * once. opts: { what, waits, sleep, now, until, flush } (the last five for tests).
 */
function cxWithRetry_(fn, opts) {
  const o = Object.assign({
    waits: [10000, 30000, 60000], sleep: ms => Utilities.sleep(ms), now: () => Date.now(),
    until: CX_RUN_STARTED + CX_RETRY_UNTIL_MS, flush: () => SpreadsheetApp.flush()
  }, opts || {});
  for (let t = 1; ; t++) {
    try {
      const out = fn();
      o.flush();
      if (t > 1) console.log((o.what || 'A Sheet write') + ' worked on try ' + t + '.');
      return out;
    } catch (err) {
      const msg = String(err && err.message ? err.message : err);
      if (!/timed out|service error|try again/i.test(msg)) throw err;
      const wait = o.waits[t - 1];
      if (wait == null || o.now() + wait > o.until) {
        throw new Error((o.what ? 'While ' + o.what + ': ' : '') + msg + ' (tried ' + t + ' time' + (t === 1 ? '' : 's') + ')');
      }
      console.warn((o.what || 'A Sheet write') + ' timed out; trying again in ' + Math.round(wait / 1000) + 's.');
      o.sleep(wait);
    }
  }
}

// Columns written as plain text (ARC-833): asset names and item numbers.
// Otherwise Sheets turns a name that looks like a number into one ("1.10"
// becomes 1.1, "001" becomes 1) and it no longer matches.
const CX_TEXT_COLUMNS = ['name', 'asset_name', 'number', 'tag', 'space', 'asset name'];

/**
 * Replaces a tab with the records: one header row (every field seen in any
 * record, in first-seen order), then one row per record. Only called after
 * the fetch worked, so a failed fetch never empties a tab.
 */
function cxWriteTab_(name, records) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const list = Array.isArray(records) ? records : [];

  const headers = [];
  const seen = {};
  list.forEach(r => Object.keys(r || {}).forEach(k => { if (!seen[k]) { seen[k] = true; headers.push(k); } }));

  const cell = v => {
    if (v === null || v === undefined) return '';
    if (typeof v === 'string' && v.length > CX_CELL_MAX) return v.slice(0, CX_CELL_MAX);
    return v;
  };
  const text = headers.map(h => CX_TEXT_COLUMNS.indexOf(String(h).trim().toLowerCase()) > -1);
  const values = [headers].concat(list.map(r => headers.map((h, i) => {
    const v = cell(r[h]);
    return text[i] && v !== '' && typeof v !== 'object' ? String(v) : v;
  })));
  cxWithRetry_(() => {
    const sheet = ss.getSheetByName(name) || ss.insertSheet(name);
    sheet.clear();
    if (!list.length || !headers.length) { sheet.getRange(1, 1).setValue('No data available'); return; }
    text.forEach((t, i) => { if (t) sheet.getRange(2, i + 1, list.length, 1).setNumberFormat('@'); });
    sheet.getRange(1, 1, values.length, headers.length).setValues(values);
  }, { what: "writing the '" + name + "' tab" });
}
