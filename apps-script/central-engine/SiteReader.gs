/**
 * LaunchPad engine reader (ARC-549). Add this file to a SITE's Apps Script
 * project when that site goes live on the central engine, or when its
 * Equipment Status Tracker is to show the engine's output (ARC-692, shadow
 * mode too), then add one line at the very top of the site's doGet(e):
 *
 *     var fromEngine = lpEngineServe_(e); if (fromEngine) return fromEngine;
 *
 * and redeploy the site's web app (Deploy > Manage deployments > Edit >
 * New version), keeping the same URL.
 *
 * The site then serves LaunchPad the data the engine built:
 *   - no action (the Equipment Tracker data)  <- tab "LP Equipment Data"
 *   - action=getDashboardData                 <- tab "LP Dashboard Data"
 *   - action=getEngineEquipmentData (ARC-692) <- the newer of "LP Equipment
 *     Data" (live mode) and "Engine LP Equipment Data" (shadow mode). The
 *     sync job reads it for projects whose tracker is set to Engine in
 *     LaunchPad. With neither tab, it answers { error }.
 *   - action=getLpStatus (ARC-706)               <- tab "LP_Data", every row in
 *     one call: { rows: [{ phase, asset, status, link, duration }] }. Live,
 *     LP_Data is the engine's; the sync job reads it into Supabase for
 *     projects whose Schedule status source is Engine, and the Schedule's
 *     Status column shows it. Power Flow reads the same action.
 * Every other action (readiness, attributes, people, phase rules, ...) still
 * runs the site's own code, which reads the raw tabs the engine keeps fresh.
 * If a tab is missing or empty, the site's own code answers as before. In
 * shadow mode there is no "LP Equipment Data" tab, so the first two still
 * come from the site's own code.
 *
 * This file is the same for every site and has no settings. Do not edit it
 * in a site; change it in the LaunchPad repo.
 *
 * A site built with apps-script/SiteWebApp.gs (ARC-778) already has these
 * functions at the bottom of that file, and its doGet already calls
 * lpEngineServe_: do not add this file too. Keep the two copies identical;
 * change both in the same PR.
 */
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
