// Schedule Export dialog and "Add line" form (ArcLab redesign, ARC-532,
// stage 6). Both open in the right-hand panel, as on the canvas.
//
// Export: CSV (downloaded) or PDF (a print view of the chosen rows and
// columns, saved from the browser's print dialog). Date range, rows
// (filtered / all / the selected line) and columns are chosen first.
//
// Add line: one line on any date, written through the same code batch add
// uses (ensureActionDayRows + commitBatchAddToDay), so slots, saving and
// history are unchanged.

const SCHED_EXPORT_COLS = [
    ['date', 'Date'], ['time', 'Time'], ['place', 'Place'], ['activity', 'Activity'], ['asset', 'Asset'],
    ['status', 'Cx Status'], ['state', 'Line status'], ['trade_partners', 'Trade partners'], ['result', 'Result'],
    ['notes', 'Notes'], ['duration', 'Duration'], ['loto', 'LOTO'], ['people', 'People']
];
// Data key -> Schedule column number, for the project's own column names
// and hidden columns (as the old export followed them).
const SCHED_EXPORT_COL_ID = { time: 1, place: 2, activity: 3, asset: 4, status: 5, trade_partners: 6, result: 7, notes: 8, duration: 9, loto: 10, people: 11 };
function schedExportCols() {
    return SCHED_EXPORT_COLS.filter(c => !(SCHED_EXPORT_COL_ID[c[0]] && schedColHidden(SCHED_EXPORT_COL_ID[c[0]])))
        .map(c => [c[0], SCHED_EXPORT_COL_ID[c[0]] ? (schedColName(SCHED_EXPORT_COL_ID[c[0]]) || c[1]) : c[1]]);
}
const schedExp = { fmt: 'csv', range: 'window', scope: 'filtered', cols: null, from: '', to: '', done: '' };
function schedExpCols() {
    if (!schedExp.cols) schedExp.cols = schedExportCols().map(c => c[0]).filter(k => k !== 'state');
    return schedExp.cols;
}

function schedExportValue(r, key) {
    if (key === 'date') return r.day_label || '';
    if (key === 'state') return SCHED_STATE_LABELS[schedStateFrom(r.result, schedLineStatus(r))];
    // Status is saved as the site Sheet's HTML (a link); export its text.
    if (key === 'status') return schedStoredStatus(schedLineStatus(r)).text;
    // People by name (ARC-695); saved as emails.
    if (key === 'people' && typeof lpPeopleText === 'function') return lpPeopleText(r.people);
    return r[key] == null ? '' : String(r[key]);
}

function schedExportRows() {
    const data = (typeof __lastScheduleData !== 'undefined' && Array.isArray(__lastScheduleData)) ? __lastScheduleData : [];
    let rows;
    if (schedExp.scope === 'selected') {
        const id = schedSelectedRowId ? schedSelectedRowId.replace('row-wrapper-', '') : null;
        rows = data.filter(r => String(r.id) === String(id));
    } else if (schedExp.scope === 'filtered') {
        rows = schedFilteredLines(false);
    } else {
        rows = data.filter(r => schedIsRealLine(r) && (!r.line_status || r.line_status === 'live'));
    }
    const today = schedDayKey(new Date());
    const add = (k, n) => { const d = new Date(k + 'T00:00:00'); d.setDate(d.getDate() + n); return schedDayKey(d); };
    let from = '', to = '';
    if (schedExp.range === 'window') { const w = schedWindow(); from = w.start ? schedDayKey(w.start) : ''; to = w.end ? schedDayKey(w.end) : ''; }
    else if (schedExp.range === 'week') { from = today; to = add(today, 6); }
    else if (schedExp.range === '3w') { from = today; to = add(today, 20); }
    else if (schedExp.range === 'past30') { from = add(today, -30); to = today; }
    else if (schedExp.range === 'custom') { from = schedExp.from; to = schedExp.to; }
    return {
        rows: rows.filter(r => (!from || r.day_label >= from) && (!to || r.day_label <= to))
            .sort((a, b) => String(a.day_label).localeCompare(String(b.day_label)) || schedTimeKey(a.time) - schedTimeKey(b.time)),
        from, to, bad: !!(from && to && from > to)
    };
}

function schedOpenExport() {
    schedExp.done = '';
    schedRenderExport();
}

function schedSeg(name, options, current) {
    return `<div class="seg" role="group" aria-label="${schedEsc(name)}">${options.map(o =>
        `<button type="button" class="seg-btn${o[0] === current ? ' on' : ''}" aria-pressed="${o[0] === current}" data-exp="${name}" data-v="${o[0]}">${schedEsc(o[1])}</button>`).join('')}</div>`;
}

function schedRenderExport() {
    const el = schedEnsureDrawer();
    schedDrawerRowId = schedSelectedRowId; // keep the selection
    const { rows, bad } = schedExportRows();
    const filteredN = schedFilteredLines(false).length;
    const allN = ((typeof __lastScheduleData !== 'undefined' && __lastScheduleData) || []).filter(r => schedIsRealLine(r) && (!r.line_status || r.line_status === 'live')).length;
    const selN = schedSelectedRowId ? 1 : 0;
    const allCols = schedExportCols();
    schedExp.cols = schedExpCols().filter(k => allCols.some(c => c[0] === k));
    const colsN = schedExp.cols.length;
    el.innerHTML = `
      <div class="al-card lp-drawer-card">
        <div class="lp-drawer-top"><h2 class="lp-form-h">Export Schedule lines</h2>
          <button type="button" class="icon-btn" aria-label="Close export" onclick="schedCloseDrawer()">${SCHED_ICON_X}</button></div>
        <div class="lp-form-f"><span class="lbl">Format</span>${schedSeg('fmt', [['csv', 'CSV'], ['pdf', 'PDF']], schedExp.fmt)}</div>
        <div class="lp-form-f"><span class="lbl">Date range</span>${schedSeg('range', [['window', 'Look-ahead'], ['week', 'Next 7 days'], ['3w', 'Next 3 weeks'], ['past30', 'Past 30 days'], ['all', 'All'], ['custom', 'Custom']], schedExp.range)}
          ${schedExp.range === 'custom' ? `<div class="lp-form-row"><label class="lp-form-l"><span>Start date</span><input class="input" type="date" data-expd="from" value="${schedEsc(schedExp.from)}"></label><label class="lp-form-l"><span>End date</span><input class="input" type="date" data-expd="to" value="${schedEsc(schedExp.to)}"></label></div>` : ''}
          ${bad ? '<span class="lp-err">The end date is before the start date.</span>' : ''}
          <span class="lp-muted">${rows.length} line${rows.length === 1 ? '' : 's'} in this range.</span></div>
        <div class="lp-form-f"><span class="lbl">Rows</span>${schedSeg('scope', [['filtered', `Filtered (${filteredN})`], ['all', `All (${allN})`], ['selected', `Selected (${selN})`]], schedExp.scope)}</div>
        <div class="lp-form-f"><div class="lp-form-colhead"><span class="lbl" style="flex-grow: 1;">Columns · ${colsN} of ${allCols.length}</span>
            <button type="button" class="btn btn-outline lp-mini" data-expall="1">All</button><button type="button" class="btn btn-outline lp-mini" data-expall="0">None</button></div>
          <div class="lp-form-cols">${allCols.map(c => `<label class="lp-chk"><input type="checkbox" data-expcol="${c[0]}"${schedExp.cols.includes(c[0]) ? ' checked' : ''}> ${schedEsc(c[1])}</label>`).join('')}</div></div>
        ${schedExp.done ? `<div class="banner" role="status"><span>${schedEsc(schedExp.done)}</span></div>` : ''}
        <div class="lp-drawer-actions">
          <button type="button" class="btn btn-primary" data-expgo="1"${bad || !colsN || !rows.length ? ' disabled' : ''}>${schedExp.fmt === 'csv' ? 'Download CSV' : 'Generate PDF'}</button>
          <button type="button" class="btn btn-outline" onclick="schedCloseDrawer()">Cancel</button>
        </div>
      </div>`;
    el.onclick = e => {
        const seg = e.target.closest('[data-exp]');
        if (seg) { schedExp[seg.dataset.exp] = seg.dataset.v; schedExp.done = ''; schedRenderExport(); return; }
        const all = e.target.closest('[data-expall]');
        if (all) { schedExp.cols = all.dataset.expall === '1' ? schedExportCols().map(c => c[0]) : []; schedRenderExport(); return; }
        if (e.target.closest('[data-expgo]')) schedDoExport();
    };
    el.onchange = e => {
        const cb = e.target.closest('[data-expcol]');
        if (cb) {
            const k = cb.dataset.expcol;
            schedExp.cols = schedExportCols().map(c => c[0]).filter(x => x === k ? cb.checked : schedExp.cols.includes(x));
            schedRenderExport();
            return;
        }
        const d = e.target.closest('[data-expd]');
        if (d) { schedExp[d.dataset.expd] = d.value; schedRenderExport(); }
    };
    el.hidden = false;
}

function schedDoExport() {
    const { rows, from, to } = schedExportRows();
    const cols = schedExportCols().filter(c => schedExpCols().includes(c[0]));
    const proj = ((window.LP_CONFIG && LP_CONFIG.projectKey) || 'launchpad').toLowerCase();
    const per = from || to ? ` for ${from || '…'} to ${to || '…'}` : '';
    if (schedExp.fmt === 'csv') {
        const esc = v => { v = String(v == null ? '' : v); return /[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
        const text = '﻿' + [cols.map(c => esc(c[1])).join(',')].concat(rows.map(r => cols.map(c => esc(schedExportValue(r, c[0]))).join(','))).join('\r\n');
        const blob = new Blob([text], { type: 'text/csv' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `launchpad-${proj}-schedule-${schedDayKey(new Date())}.csv`;
        document.body.appendChild(a);
        a.click();
        setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 0);
        schedExp.done = `Downloaded ${rows.length} row${rows.length === 1 ? '' : 's'} × ${cols.length} column${cols.length === 1 ? '' : 's'} as CSV${per}.`;
    } else {
        const w = window.open('', '_blank');
        if (!w) { schedExp.done = 'The print view was blocked. Allow pop-ups for LaunchPad and try again.'; schedRenderExport(); return; }
        const title = `Schedule · ${(window.LP_CONFIG && LP_CONFIG.projectKey) || ''}${per}`;
        w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${schedEsc(title)}</title>
          <style>body{font:12px/1.4 Roboto,Arial,sans-serif;color:#141718;margin:24px}h1{font-size:18px;margin:0 0 4px}p{color:#6a675f;margin:0 0 12px}
          table{border-collapse:collapse;width:100%}th{background:#f3f2ee;text-align:left;font-size:10px;text-transform:uppercase;letter-spacing:.04em;color:#6a675f}
          th,td{border:1px solid #d6d3cb;padding:5px 6px;vertical-align:top}@page{size:landscape;margin:12mm}</style></head><body>
          <h1>${schedEsc(title)}</h1><p>${rows.length} lines · exported ${schedEsc(new Date().toLocaleString())}</p>
          <table><thead><tr>${cols.map(c => `<th>${schedEsc(c[1])}</th>`).join('')}</tr></thead><tbody>
          ${rows.map(r => `<tr>${cols.map(c => `<td>${schedEsc(schedExportValue(r, c[0]))}</td>`).join('')}</tr>`).join('')}
          </tbody></table></body></html>`);
        w.document.close();
        w.focus();
        setTimeout(() => w.print(), 300);
        schedExp.done = `PDF prepared: ${rows.length} rows × ${cols.length} columns${per}. Save it from the print dialog.`;
    }
    schedRenderExport();
}

// ---------- Add line (one line) ----------
function schedOpenNewLineForm() {
    const el = schedEnsureDrawer();
    const dd = n => (window.dropdownData && window.dropdownData[`col${n}`]) || [];
    const sel = (name, label, opts) => `<div class="lp-form-f"><label class="lp-form-lab" for="nl-${name}">${label}</label>
        <select class="input" id="nl-${name}" name="${name}"><option value="">Select…</option>${opts.map(o => `<option value="${schedEsc(o)}">${schedEsc(o)}</option>`).join('')}</select></div>`;
    el.innerHTML = `
      <form class="al-card lp-drawer-card" id="sched-newline" novalidate>
        <div class="lp-drawer-top"><h2 class="lp-form-h">Add a schedule line</h2>
          <button type="button" class="icon-btn" aria-label="Close form" onclick="schedCloseDrawer()">${SCHED_ICON_X}</button></div>
        <div class="lp-form-f"><label class="lp-form-lab" for="nl-date">Date</label><input class="input" id="nl-date" name="date" type="date" value="${schedDayKey(new Date())}" required></div>
        ${sel('time', 'Time', dd(1))}
        ${sel('activity', 'Activity', dd(3))}
        ${sel('asset', 'Asset', dd(4))}
        ${sel('place', 'Place', dd(2))}
        ${sel('trade', 'Trade partners', dd(6))}
        ${sel('loto', 'LOTO', ['Yes', 'No'])}
        <div class="lp-form-f"><label class="lp-form-lab" for="nl-notes">Notes</label><textarea class="input" id="nl-notes" name="notes"></textarea></div>
        <span class="lp-err" id="nl-err" hidden></span>
        <div class="lp-drawer-actions">
          <button type="submit" class="btn btn-primary">Add line</button>
          <button type="button" class="btn btn-outline" onclick="schedCloseDrawer()">Cancel</button>
        </div>
      </form>`;
    const form = el.querySelector('#sched-newline');
    // Picking an Asset fills its Place, as in the list.
    form.asset.addEventListener('change', () => {
        const p = window.assetToPlaceMap && window.assetToPlaceMap[form.asset.value];
        if (p) {
            if (!Array.from(form.place.options).some(o => o.value === p)) form.place.add(new Option(p, p));
            form.place.value = p;
        }
    });
    form.addEventListener('submit', e => {
        e.preventDefault();
        const err = form.querySelector('#nl-err');
        const date = form.date.value;
        if (!date || (!form.activity.value && !form.asset.value)) {
            err.textContent = 'Pick a date and at least an Activity or an Asset.';
            err.hidden = false;
            return;
        }
        const rowsDiv = ensureActionDayRows(date);
        if (!rowsDiv) { err.textContent = 'Could not open that day. Try again.'; err.hidden = false; return; }
        try {
            commitBatchAddToDay(date, rowsDiv, [{
                time: form.time.value, place: form.place.value, activity: form.activity.value, asset: form.asset.value,
                trade: form.trade.value, notes: form.notes.value, loto: form.loto.value
            }]);
        } finally {
            releaseActionDayRows(rowsDiv);
        }
        schedCloseDrawer();
        setTimeout(autoCleanUI, 300);
    });
    el.hidden = false;
    form.date.focus();
}

// Page band: the Schedule's Export button.
function schedBandActions(viewType) {
    const box = document.getElementById('page-band-actions');
    if (!box) return;
    box.classList.add('lp-ds');
    box.innerHTML = viewType === 'schedule'
        ? `<button type="button" class="btn btn-outline" onclick="schedOpenExport()"><svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M8 2v8M4.5 6.5 8 10l3.5-3.5M3 13h10" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>Export</button>`
        : '';
}
if (typeof updatePageBand === 'function') {
    const _updatePageBand = updatePageBand;
    updatePageBand = function (viewType, navBtn) { _updatePageBand(viewType, navBtn); schedBandActions(viewType); };
}
window.addEventListener('load', () => schedBandActions(window.__currentView || 'schedule'));

// ---------- Batch add (canvas ba-modal) ----------
// The existing steps run unchanged; this keeps the step text in the header
// and the "n selected" count above each list current.
function schedBatchStepText(n) {
    const t = document.getElementById('batch-step-text');
    if (t) t.textContent = n === 2 ? 'Step 2 of 2 · check the lines' : 'Step 1 of 2 · choose activities and assets';
}
function schedBatchCounts() {
    document.querySelectorAll('#batch-add-modal [data-cnt-for]').forEach(el => {
        const n = document.querySelectorAll(`#${el.dataset.cntFor} input[type="checkbox"]:checked`).length;
        el.textContent = n ? `${n} selected` : '';
    });
}
window.addEventListener('load', () => {
    const wrap = (name, after) => {
        if (typeof window[name] !== 'function') return;
        const base = window[name];
        window[name] = function () { const r = base.apply(this, arguments); after(); return r; };
    };
    wrap('openBatchAddModal', () => { schedBatchStepText(1); setTimeout(schedBatchCounts, 0); });
    wrap('generateBatchPreview', () => { const s2 = document.getElementById('batchStep2'); schedBatchStepText(s2 && s2.style.display !== 'none' ? 2 : 1); });
    wrap('backToBatchStep1', () => schedBatchStepText(1));
    const modal = document.getElementById('batch-add-modal');
    if (modal) modal.addEventListener('change', schedBatchCounts);
});
