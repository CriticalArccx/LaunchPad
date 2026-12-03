/**
 * LaunchPad Schedule status (ARC-532). Add this file to each SITE's Apps
 * Script project once, then add one line at the very top of the site's
 * doGet(e):
 *
 *     var lpStatus = lpStatusServe_(e); if (lpStatus) return lpStatus;
 *
 * and redeploy the web app (Deploy > Manage deployments > Edit > New
 * version), keeping the same URL.
 *
 * It answers ?action=getLpStatus with every row of the LP_Data tab (the
 * Phase Rules LP result for each level and asset) in one call:
 *   { rows: [{ phase, asset, status, link, duration }] }
 * The LaunchPad sync job (sync/sync-equipment-data.mjs) reads it every 30
 * minutes into Supabase (launchpad_lp_status). Later, the Schedule's Status
 * column will read it from there instead of asking this Sheet line by line.
 * Power Flow reads the same action (phase, asset, status).
 *
 * Read-only. The same file for every site, with no settings: do not edit it
 * in a site; change it in the LaunchPad repo.
 */
function lpStatusServe_(e) {
  if (!e || !e.parameter || e.parameter.action !== 'getLpStatus') return null;
  var out = function (obj) { return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON); };
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('LP_Data');
  if (!sheet || sheet.getLastRow() < 2) return out({ rows: [] });
  var range = sheet.getDataRange();
  var shown = range.getDisplayValues();
  var rich = range.getRichTextValues();
  var head = shown[0].map(function (h) { return String(h).trim().toLowerCase(); });
  var iPhase = head.indexOf('phase'), iAsset = head.indexOf('asset'), iStatus = head.indexOf('status'), iDur = head.indexOf('duration');
  if (iPhase < 0 || iAsset < 0 || iStatus < 0) return out({ rows: [], error: 'LP_Data needs Phase, Asset and Status columns' });
  var rows = [];
  for (var r = 1; r < shown.length; r++) {
    var asset = String(shown[r][iAsset] || '').trim();
    if (!asset) continue;
    var link = '';
    try { var rt = rich[r][iStatus]; link = (rt && rt.getLinkUrl()) || ''; } catch (err) { link = ''; }
    var duration = iDur > -1 ? String(shown[r][iDur] || '').trim() : '';
    if (duration && duration.toLowerCase().indexOf('hour') === -1) duration += ' hours';
    rows.push({ phase: String(shown[r][iPhase] || '').trim(), asset: asset, status: String(shown[r][iStatus] || '').trim(), link: link, duration: duration });
  }
  return out({ rows: rows });
}
