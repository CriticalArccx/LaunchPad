/**
 * LaunchPad engine reader (ARC-549). Add this file to a SITE's Apps Script
 * project when that site goes live on the central engine, then add one line
 * at the very top of the site's doGet(e):
 *
 *     var fromEngine = lpEngineServe_(e); if (fromEngine) return fromEngine;
 *
 * and redeploy the site's web app (Deploy > Manage deployments > Edit >
 * New version), keeping the same URL.
 *
 * The site then serves LaunchPad the data the engine built:
 *   - no action (the Equipment Tracker data)  <- tab "LP Equipment Data"
 *   - action=getDashboardData                 <- tab "LP Dashboard Data"
 * Every other action (readiness, attributes, people, phase rules, ...) still
 * runs the site's own code, which reads the raw tabs the engine keeps fresh.
 * If a tab is missing or empty, the site's own code answers as before.
 *
 * This file is the same for every site and has no settings. Do not edit it
 * in a site; change it in the LaunchPad repo.
 */
function lpEngineServe_(e) {
  var action = (e && e.parameter && e.parameter.action) || '';
  var tab = action === 'getDashboardData' ? 'LP Dashboard Data' : (action === '' ? 'LP Equipment Data' : null);
  if (!tab) return null;
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(tab);
  if (!sh || sh.getLastRow() < 2) return null;
  var parts = sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues().map(function (r) { return String(r[0]).replace(/^\|/, ''); });
  return ContentService.createTextOutput(parts.join('')).setMimeType(ContentService.MimeType.JSON);
}
