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
 * Every other action (readiness, attributes, people, phase rules, ...) still
 * runs the site's own code, which reads the raw tabs the engine keeps fresh.
 * If a tab is missing or empty, the site's own code answers as before. In
 * shadow mode there is no "LP Equipment Data" tab, so the first two still
 * come from the site's own code.
 *
 * This file is the same for every site and has no settings. Do not edit it
 * in a site; change it in the LaunchPad repo.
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
  var tab = action === 'getDashboardData' ? 'LP Dashboard Data' : (action === '' ? 'LP Equipment Data' : null);
  if (!tab) return null;
  var found = lpEngineTab_(ss, tab);
  return found ? json(found.text) : null;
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
