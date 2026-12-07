// Export panel shared by Equipment, The Bridge, Tamper Seals, Power Flow and
// the Dashboard (ArcLab redesign, ARC-532; canvas 1796130077-6475 adds the
// date range).
//
// lpOpenExportPanel({ title, slug, dateLabel?, filtered(), all(),
//   dateOf?(row) -> 'YYYY-MM-DD' | '', cols: [[key, label]], value(row, key),
//   groups?: { label, list: [[key, label]], of(row) -> key },
//   scopeLabels?: [filteredLabel, allLabel], ranges?: ['all', 'past7', ...] })
// ranges picks which date ranges to offer (default: All dates, Next 7 days,
// Next 3 weeks, Last 30 days, Custom); past-dated data can offer Last 7 /
// 30 / 90 days instead.
// groups adds an "Include" list (sections, statuses, levels...) whose
// unticked entries are left out of the file.
// Date range: All dates, Next 7 days, Next 3 weeks, Last 30 days, Custom.
// CSV (downloaded) or PDF (a print view of the chosen rows and columns,
// saved from the browser's print dialog, as the Schedule's export does).
// groupHeadings: true puts a heading above each Include group in the PDF.
// variants: [[key, label, () => opts]] adds a "Report" choice at the top
// (e.g. The Bridge's pull plan or completion plan); defaultRange picks the
// date range a report opens with.

const LP_EXP_RANGES = { all: 'All dates', week: 'Next 7 days', '3w': 'Next 3 weeks', past7: 'Last 7 days', past30: 'Last 30 days', past90: 'Last 90 days', custom: 'Custom' };
const lpExp = { opts: null, fmt: 'csv', range: 'all', from: '', to: '', scope: 'filtered', cols: [], groups: [], done: '' };

function lpOpenExportPanel(opts) {
    if (!lpExp.opts || lpExp.opts.slug !== opts.slug) Object.assign(lpExp, { range: opts.defaultRange || 'all', from: '', to: '', scope: 'filtered', cols: (opts.cols || []).map(c => c[0]), groups: opts.groups ? opts.groups.list.map(g => g[0]) : [], busy: false });
    lpExp.opts = opts;
    lpExp.done = '';
    lpRenderExportPanel();
}

function lpExportRange() {
    const today = schedDayKey(new Date());
    const add = n => { const d = new Date(today + 'T00:00:00'); d.setDate(d.getDate() + n); return schedDayKey(d); };
    const r = lpExp.range;
    const past = { past7: -7, past30: -30, past90: -90 }[r];
    const from = r === 'custom' ? (lpExp.from || today) : (r === 'week' || r === '3w') ? today : past ? add(past) : '';
    const to = r === 'custom' ? (lpExp.to || add(14)) : r === 'week' ? add(6) : r === '3w' ? add(20) : past ? today : '';
    return { from, to, bad: r === 'custom' && !!from && !!to && from > to };
}

function lpExportRows() {
    const o = lpExp.opts;
    const { from, to, bad } = lpExportRange();
    let base = lpExp.scope === 'all' ? o.all() : o.filtered();
    if (o.groups) base = base.filter(r => lpExp.groups.includes(o.groups.of(r)));
    const rows = lpExp.range === 'all' || !o.dateOf ? base
        : base.filter(r => { const v = o.dateOf(r); return v && (!from || v >= from) && (!to || v <= to); });
    return { rows, from, to, bad };
}

const lpExpDay = iso => iso ? schedFmtDate(new Date(iso + 'T00:00:00')) : '';

// A report with its own file (custom: { about, label, run() -> message }):
// only the Report choice, a note and one button. The Bridge's "For
// Smartsheet" report uses it (ARC-610).
function lpRenderCustomExport(o, el) {
    const seg = list => '<div class="seg" role="group" aria-label="variant" style="flex-wrap: wrap;">' +
        list.map(x => '<button type="button" class="seg-btn' + (x[0] === o.variantKey ? ' on' : '') + '" aria-pressed="' + (x[0] === o.variantKey) + '" data-lpexp="variant" data-v="' + x[0] + '">' + schedEsc(x[1]) + '</button>').join('') + '</div>';
    el.innerHTML = '<div class="al-card lp-drawer-card">' +
        '<div class="lp-drawer-top"><h2 class="lp-form-h">' + schedEsc(o.title) + '</h2><button type="button" class="icon-btn" aria-label="Close export" onclick="schedCloseDrawer()">' + SCHED_ICON_X + '</button></div>' +
        (o.variants ? '<div class="lp-form-f"><span class="lbl">Report</span>' + seg(o.variants.map(v => [v[0], v[1]])) + '</div>' : '') +
        '<div class="lp-form-f"><span class="lbl">Format</span><span class="lp-muted">' + schedEsc(o.custom.format || 'Excel (.xlsx)') + '</span></div>' +
        '<div class="lp-form-f"><span class="lp-muted">' + schedEsc(o.custom.about) + '</span></div>' +
        (lpExp.done ? '<div class="banner" role="status"><span>' + schedEsc(lpExp.done) + '</span></div>' : '') +
        '<div class="lp-drawer-actions"><button type="button" class="btn btn-primary" data-lpexpgo="1"' + (lpExp.busy ? ' disabled' : '') + '>' + schedEsc(lpExp.busy ? 'Preparing…' : o.custom.label) + '</button>' +
            '<button type="button" class="btn btn-outline" onclick="schedCloseDrawer()">Cancel</button></div>' +
        '</div>';
    el.onclick = async e => {
        const s = e.target.closest('[data-lpexp="variant"]');
        if (s) {
            const v = (o.variants || []).find(x => x[0] === s.dataset.v);
            if (v) lpOpenExportPanel(Object.assign(v[2](), { variants: o.variants, variantKey: v[0] }));
            return;
        }
        if (!e.target.closest('[data-lpexpgo]') || lpExp.busy) return;
        lpExp.busy = true; lpExp.done = ''; lpRenderExportPanel();
        try { lpExp.done = (await o.custom.run()) || ''; }
        catch (err) { console.error('Export failed', err); lpExp.done = 'The export failed. Check your connection and try again.'; }
        lpExp.busy = false;
        if (lpExp.opts === o) lpRenderExportPanel();
    };
    el.onchange = null;
    el.hidden = false;
}

function lpRenderExportPanel() {
    const o = lpExp.opts;
    const el = schedEnsureDrawer();
    schedDrawerRowId = null;
    if (o.custom) { lpRenderCustomExport(o, el); return; }
    const { rows, from, to, bad } = lpExportRows();
    const seg = (name, list, cur) => '<div class="seg" role="group" aria-label="' + schedEsc(name) + '" style="flex-wrap: wrap;">' +
        list.map(x => '<button type="button" class="seg-btn' + (x[0] === cur ? ' on' : '') + '" aria-pressed="' + (x[0] === cur) + '" data-lpexp="' + name + '" data-v="' + x[0] + '">' + schedEsc(x[1]) + '</button>').join('') + '</div>';
    const fN = o.filtered().length, aN = o.all().length;
    const rangeNote = lpExp.range === 'all' ? 'No date limit.'
        : lpExpDay(from) + ' to ' + lpExpDay(to) + ' · ' + rows.length + ' row' + (rows.length === 1 ? '' : 's') + ' in range, by ' + (o.dateLabel || 'date').toLowerCase();
    el.innerHTML = '<div class="al-card lp-drawer-card">' +
        '<div class="lp-drawer-top"><h2 class="lp-form-h">' + schedEsc(o.title) + '</h2><button type="button" class="icon-btn" aria-label="Close export" onclick="schedCloseDrawer()">' + SCHED_ICON_X + '</button></div>' +
        (o.variants ? '<div class="lp-form-f"><span class="lbl">Report</span>' + seg('variant', o.variants.map(v => [v[0], v[1]]), o.variantKey || o.variants[0][0]) + '</div>' : '') +
        '<div class="lp-form-f"><span class="lbl">Format</span>' + seg('fmt', [['csv', 'CSV'], ['pdf', 'PDF']], lpExp.fmt) + '</div>' +
        (o.dateOf ? '<div class="lp-form-f"><span class="lbl">Date range</span>' + seg('range', (o.ranges || ['all', 'week', '3w', 'past30', 'custom']).map(k => [k, LP_EXP_RANGES[k]]), lpExp.range) +
            (lpExp.range === 'custom' ? '<div class="lp-form-row"><label class="lp-form-l"><span>Start date</span><input class="input" type="date" data-lpexpd="from" value="' + schedEsc(from) + '"></label><label class="lp-form-l"><span>End date</span><input class="input" type="date" data-lpexpd="to" value="' + schedEsc(to) + '"></label></div>' : '') +
            (bad ? '<span class="lp-err">The end date is before the start date.</span>' : '') +
            '<span class="lp-muted">' + schedEsc(rangeNote) + '</span></div>' : '') +
        '<div class="lp-form-f"><span class="lbl">Rows</span>' + seg('scope', [['filtered', ((o.scopeLabels || [])[0] || 'Filtered') + ' (' + fN + ')'], ['all', ((o.scopeLabels || [])[1] || 'All') + ' (' + aN + ')']], lpExp.scope) + '</div>' +
        (o.groups ? (() => {
            const src = lpExp.scope === 'all' ? o.all() : o.filtered();
            const cnt = {}; src.forEach(r => { const k = o.groups.of(r); cnt[k] = (cnt[k] || 0) + 1; });
            return '<div class="lp-form-f"><div class="lp-form-colhead"><span class="lbl" style="flex-grow: 1;">' + schedEsc(o.groups.label) + ' · ' + lpExp.groups.length + ' of ' + o.groups.list.length + '</span>' +
                '<button type="button" class="btn btn-outline lp-mini" data-lpexpgall="1">All</button><button type="button" class="btn btn-outline lp-mini" data-lpexpgall="0">None</button></div>' +
                '<div class="lp-form-cols">' + o.groups.list.map(g => '<label class="lp-chk"><input type="checkbox" data-lpexpgrp="' + schedEsc(g[0]) + '"' + (lpExp.groups.includes(g[0]) ? ' checked' : '') + '> ' + schedEsc(g[1]) + ' <span class="lp-muted">(' + (cnt[g[0]] || 0) + ')</span></label>').join('') + '</div></div>';
        })() : '') +
        '<div class="lp-form-f"><div class="lp-form-colhead"><span class="lbl" style="flex-grow: 1;">Columns · ' + lpExp.cols.length + ' of ' + o.cols.length + '</span>' +
            '<button type="button" class="btn btn-outline lp-mini" data-lpexpall="1">All</button><button type="button" class="btn btn-outline lp-mini" data-lpexpall="0">None</button></div>' +
            '<div class="lp-form-cols">' + o.cols.map(c => '<label class="lp-chk"><input type="checkbox" data-lpexpcol="' + c[0] + '"' + (lpExp.cols.includes(c[0]) ? ' checked' : '') + '> ' + schedEsc(c[1]) + '</label>').join('') + '</div></div>' +
        (lpExp.done ? '<div class="banner" role="status"><span>' + schedEsc(lpExp.done) + '</span></div>' : '') +
        '<div class="lp-drawer-actions"><button type="button" class="btn btn-primary" data-lpexpgo="1"' + (bad || !lpExp.cols.length || !rows.length ? ' disabled' : '') + '>' + (lpExp.fmt === 'pdf' ? 'Generate PDF' : 'Download CSV') + '</button>' +
            '<button type="button" class="btn btn-outline" onclick="schedCloseDrawer()">Cancel</button></div>' +
        '</div>';
    el.onclick = e => {
        const s = e.target.closest('[data-lpexp]');
        if (s && s.dataset.lpexp === 'variant') {
            const v = (o.variants || []).find(x => x[0] === s.dataset.v);
            if (v) { const fmt = lpExp.fmt; lpOpenExportPanel(Object.assign(v[2](), { variants: o.variants, variantKey: v[0] })); lpExp.fmt = fmt; lpRenderExportPanel(); }
            return;
        }
        if (s) { lpExp[s.dataset.lpexp] = s.dataset.v; lpExp.done = ''; lpRenderExportPanel(); return; }
        const a = e.target.closest('[data-lpexpall]');
        if (a) { lpExp.cols = a.dataset.lpexpall === '1' ? o.cols.map(c => c[0]) : []; lpRenderExportPanel(); return; }
        const ga = e.target.closest('[data-lpexpgall]');
        if (ga && o.groups) { lpExp.groups = ga.dataset.lpexpgall === '1' ? o.groups.list.map(g => g[0]) : []; lpRenderExportPanel(); return; }
        if (e.target.closest('[data-lpexpgo]')) lpDoExport();
    };
    el.onchange = e => {
        const gb = e.target.closest('[data-lpexpgrp]');
        if (gb && o.groups) { const k = gb.dataset.lpexpgrp; lpExp.groups = o.groups.list.map(g => g[0]).filter(x => x === k ? gb.checked : lpExp.groups.includes(x)); lpRenderExportPanel(); return; }
        const cb = e.target.closest('[data-lpexpcol]');
        if (cb) { const k = cb.dataset.lpexpcol; lpExp.cols = o.cols.map(c => c[0]).filter(x => x === k ? cb.checked : lpExp.cols.includes(x)); lpRenderExportPanel(); return; }
        const d = e.target.closest('[data-lpexpd]');
        if (d) { const r = lpExportRange(); lpExp.from = r.from; lpExp.to = r.to; lpExp[d.dataset.lpexpd] = d.value; lpRenderExportPanel(); }
    };
    el.hidden = false;
}

function lpDoExport() {
    const o = lpExp.opts;
    const { rows, from, to } = lpExportRows();
    const cols = o.cols.filter(c => lpExp.cols.includes(c[0]));
    if (lpExp.fmt === 'pdf') { lpExportPdf(rows, cols, from, to); lpRenderExportPanel(); return; }
    const esc = v => { v = String(v == null ? '' : v); return /[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    const text = '﻿' + [cols.map(c => esc(c[1])).join(',')].concat(rows.map(r => cols.map(c => esc(o.value(r, c[0]))).join(','))).join('\r\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv' }));
    const proj = String((window.LP_CONFIG && LP_CONFIG.projectKey) || 'launchpad').toLowerCase();
    a.download = 'launchpad-' + proj + '-' + o.slug + (lpExp.range === 'all' ? '' : '-' + from + '-to-' + to) + '-' + schedDayKey(new Date()) + '.csv';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    const per = lpExp.range === 'all' ? '' : ' for ' + lpExpDay(from) + ' to ' + lpExpDay(to);
    lpExp.done = 'Downloaded ' + rows.length + ' row' + (rows.length === 1 ? '' : 's') + ' × ' + cols.length + ' column' + (cols.length === 1 ? '' : 's') + ' as CSV' + per + '.';
    lpRenderExportPanel();
}

// The Filters button and panel the canvas puts in each screen's toolbar.
// count: filters on; open: panel open. Returns [buttonHtml, clearHtml].
function lpFilterButton(prefix, count, open) {
    return '<button type="button" class="btn btn-outline fbtn' + (count ? ' on' : '') + '" aria-expanded="' + !!open + '" aria-controls="' + prefix + '-filter-panel" data-' + prefix + 'filters="1">' +
        '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M2.5 3.5h11l-4.2 5v4l-2.6 1.2V8.5l-4.2-5Z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>Filters' +
        (count ? '<span class="fbadge">' + count + '</span>' : '') + '</button>' +
        (count ? '<button type="button" class="fclear" data-' + prefix + 'clear="1">Clear all</button>' : '');
}
function lpFilterPanel(prefix, fieldsHtml, count, countText) {
    return '<div id="' + prefix + '-filter-panel" class="fpanel" role="group" aria-label="All filters"><div class="fpanel-row">' + fieldsHtml + '</div>' +
        '<div class="fpanel-foot"><span class="cap-s">' + (count ? count + (count === 1 ? ' filter on' : ' filters on') + ' · ' + schedEsc(countText) : 'No filters on') + '</span>' +
        '<button type="button" class="btn btn-primary" style="min-height: 34px;" data-' + prefix + 'filters="1">Done</button></div></div>';
}

// A filter per column for the Filters panel (product owner, 2026-12-01).
// defs: [[key, label, row -> value]]; state: { key: chosen value }.
// The select for each column lists the values in rows, with counts, and
// is left out when a column has only one value. Change events carry
// data-<prefix>col="<key>"; lpColChange() applies them.
function lpColFields(prefix, defs, rows, state) {
    return defs.map(([k, label, get]) => {
        const cnt = {};
        rows.forEach(r => { const v = String(get(r) == null ? '' : get(r)).trim(); if (v) cnt[v] = (cnt[v] || 0) + 1; });
        const vals = Object.keys(cnt).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
        if (state[k] && !vals.includes(state[k])) vals.unshift(state[k]);
        if (vals.length < 2 && !state[k]) return '';
        return '<label class="fl"><span class="lbl">' + schedEsc(label) + '</span><select class="input" style="width: auto; min-width: 160px; max-width: 260px;" data-' + prefix + 'col="' + k + '"><option value="">All</option>' +
            vals.map(v => '<option value="' + schedEsc(v) + '"' + (state[k] === v ? ' selected' : '') + '>' + schedEsc(v) + ' (' + (cnt[v] || 0) + ')</option>').join('') + '</select></label>';
    }).join('');
}
function lpColPass(defs, state, row) {
    return defs.every(([k, , get]) => !state[k] || String(get(row) == null ? '' : get(row)).trim() === state[k]);
}
function lpColCount(state) { return Object.keys(state).filter(k => state[k]).length; }
// Returns true when the event was a column filter change (state updated).
function lpColChange(prefix, e, state) {
    const s = e.target.closest && e.target.closest('[data-' + prefix + 'col]');
    if (!s) return false;
    const k = s.getAttribute('data-' + prefix + 'col');
    if (s.value) state[k] = s.value; else delete state[k];
    return k;
}
function lpColRefocus(boxSel, prefix, k) {
    const n = document.querySelector(boxSel + ' [data-' + prefix + 'col="' + k + '"]');
    if (n) n.focus();
}

// PDF: a print view in a new tab; the person saves it from the print dialog.
function lpExportPdf(rows, cols, from, to) {
    const o = lpExp.opts;
    const w = window.open('', '_blank');
    if (!w) { lpExp.done = 'The print view was blocked. Allow pop-ups for LaunchPad and try again.'; return; }
    const e = schedEsc;
    const proj = (window.LP_CONFIG && (LP_CONFIG.projectKey || '')) || '';
    // report: the PDF's heading, e.g. "Dashboard · Issue tracking".
    const title = o.report || String(o.title || 'Export').replace(/^Export\s*·\s*/, '');
    const facts = [proj, lpExp.scope === 'all' ? ((o.scopeLabels || [])[1] || 'All rows') : ((o.scopeLabels || [])[0] || 'Filtered rows')];
    if (lpExp.range !== 'all' && o.dateOf) facts.push((o.dateLabel || 'Date') + ' ' + lpExpDay(from) + ' to ' + lpExpDay(to));
    if (o.groups && lpExp.groups.length < o.groups.list.length) facts.push(o.groups.label + ': ' + o.groups.list.filter(g => lpExp.groups.includes(g[0])).map(g => g[1]).join(', '));
    const head = '<tr>' + cols.map(c => '<th>' + e(c[1]) + '</th>').join('') + '</tr>';
    const body = r => '<tr>' + cols.map(c => '<td>' + e(o.value(r, c[0])) + '</td>').join('') + '</tr>';
    let tables;
    if (o.groups && o.groupHeadings) {
        tables = o.groups.list.filter(g => lpExp.groups.includes(g[0])).map(g => {
            const rs = rows.filter(r => o.groups.of(r) === g[0]);
            return rs.length ? '<h2>' + e(g[1]) + '</h2><table><thead>' + head + '</thead><tbody>' + rs.map(body).join('') + '</tbody></table>' : '';
        }).join('');
    } else tables = '<table><thead>' + head + '</thead><tbody>' + rows.map(body).join('') + '</tbody></table>';
    const landscape = cols.length > 6;
    w.document.write('<!doctype html><html><head><meta charset="utf-8"><title>' + e(title + (proj ? ' · ' + proj : '')) + '</title>' +
        '<style>body{font:11.5px/1.4 Roboto,Arial,sans-serif;color:#141718;margin:24px}' +
        '.top{display:flex;justify-content:space-between;align-items:flex-end;gap:16px;border-bottom:3px solid #4ebd4f;padding-bottom:8px;margin-bottom:12px}' +
        'h1{font-size:18px;margin:0}.brand{color:#358537;font-weight:700;font-size:13px}p{color:#6a675f;margin:0 0 12px}' +
        'h2{font-size:13px;margin:16px 0 6px;color:#358537;break-after:avoid}' +
        'table{border-collapse:collapse;width:100%;margin-bottom:8px}thead{display:table-header-group}tr{break-inside:avoid}' +
        'th{background:#f3f2ee;text-align:left;font-size:9.5px;text-transform:uppercase;letter-spacing:.04em;color:#6a675f}' +
        'th,td{border:1px solid #d6d3cb;padding:4px 6px;vertical-align:top}' +
        '@page{size:' + (landscape ? 'landscape' : 'portrait') + ';margin:12mm}</style></head><body>' +
        '<div class="top"><h1>' + e(title) + '</h1><span class="brand">LaunchPad</span></div>' +
        '<p>' + e(facts.filter(Boolean).join(' · ')) + '<br>' + rows.length + ' row' + (rows.length === 1 ? '' : 's') + ' · exported ' + e(new Date().toLocaleString()) + '</p>' +
        tables + '</body></html>');
    w.document.close();
    w.focus();
    setTimeout(() => w.print(), 300);
    const per = lpExp.range === 'all' || !o.dateOf ? '' : ' for ' + lpExpDay(from) + ' to ' + lpExpDay(to);
    lpExp.done = 'PDF prepared: ' + rows.length + ' row' + (rows.length === 1 ? '' : 's') + ' × ' + cols.length + ' column' + (cols.length === 1 ? '' : 's') + per + '. Save it from the print dialog.';
}
