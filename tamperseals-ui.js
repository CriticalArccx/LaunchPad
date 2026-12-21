// Tamper Seals screen (ArcLab redesign, ARC-532).
//
// Reads the project's seal log (the {prefix}Assets table) read-only and draws
// the canvas screen: stat cards, status bar, toolbar, List (grouped by area,
// then asset), Cards by status, and a month Calendar by inspection date. A
// seal opens its panel. Badges keep each project's own status words; the
// colour comes from the canvas state the word maps to.
//
// Writing seals (log seals, edit mode, re-inspection, settings) stays in the
// existing tracker, opened from the page band ("Log seals", Critical Arc staff only).

const TS_STATE_LABELS = { notStarted: 'Requested', success: 'Applied', inProgress: 'Re-inspection due', failure: 'Broken', closed: 'Removed' };
const TS_STATE_ORDER = ['success', 'notStarted', 'inProgress', 'failure', 'closed'];
const tsUI = { key: null, loading: false, rows: [], view: 'list', q: '', status: '', dupOnly: false, open: {}, sel: null, cal: null, error: '' };
// The seal log's columns, as the existing log has them (tamperseal-view.js
// defaultColumnConfig), so data reads and exports the same way (product
// owner, 2026-12-02). Each project's saved names, order and hidden columns
// (launchpad_tamperseal_config.config.columnConfig) are followed.
const TS_LOG_COLS = [
    { id: 'assetName', name: 'Asset Name', field: 'asset_name' },
    { id: 'location', name: 'Location', field: 'location' },
    { id: 'subArea', name: 'Sub Area', field: 'sub_area' },
    { id: 'sealNumber', name: 'Seal #', field: 'seal_number' },
    { id: 'inspectionDate', name: 'Inspection Date', field: 'inspection_date' },
    { id: 'signoff', name: 'Signoff', field: 'signoff' },
    { id: 'inspectionNotes', name: 'Inspection Notes', field: 'inspection_notes' },
    { id: 'status', name: 'Status', field: 'status' },
    { id: 'breakDate', name: 'Break Date', field: 'break_date' },
    { id: 'responsibleParty', name: 'Responsible Party', field: 'responsible_party' },
    { id: 'breakReason', name: 'Break Reason', field: 'break_reason' }
];
// The existing log's CSV export: these headers, in this order.
const TS_EXPORT_COLS = [['location', 'Area'], ['asset_name', 'Asset'], ['sub_area', 'Sub Area'], ['seal_number', 'Seal #'], ['inspection_date', 'Inspection Date'], ['signoff', 'Signoff'], ['inspection_notes', 'Inspection Notes'], ['status', 'Status'], ['break_date', 'Break Date'], ['responsible_party', 'Responsible Party'], ['break_reason', 'Break Reason']];
function tsColumns() {
    const saved = Array.isArray(tsUI.colCfg) ? tsUI.colCfg : [];
    const byId = new Map(TS_LOG_COLS.map(c => [c.id, c]));
    const out = [];
    saved.forEach(s => { const d = byId.get(s.id); if (d) { out.push(Object.assign({}, d, { name: s.name || d.name, visible: s.visible !== false })); byId.delete(s.id); } });
    byId.forEach(d => out.push(Object.assign({ visible: true }, d)));
    return out.filter(c => c.visible);
}
const tsEsc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// A seal status as one of the log's states, by what the status means. The
// order matters: "Replaced (Non-Approved)" is a new seal (Applied), not a
// break; "Ready for Reseal" is still broken until the new seal goes on.
// Default SOP workflow (tamperseal-view.js makeDefaultWorkflow):
//   Intact, Replaced (Approved), Replaced (Non-Approved)      -> Applied
//   Break Requested (Pending Approval), Break Approved by CCM -> Requested
//   Broken - CCM Approved, Non-Approved Break, Ready for Reseal -> Broken
// The Schedule's open item rules use this too (schedule-readiness.js).
function tsState(status) {
    const s = String(status || '').toLowerCase();
    if (/replaced|re-?sealed/.test(s)) return 'success';
    if (/ready for reseal|broken|non-?approved|non-?authori[sz]ed|breach/.test(s)) return 'failure';
    if (/re-?inspect/.test(s)) return 'inProgress';
    if (/removed|void|retired/.test(s)) return 'closed';
    if (/requested|pending|approved/.test(s)) return 'notStarted';
    if (/intact|applied|sealed|inspected|ok/.test(s)) return 'success';
    return 'notStarted';
}

async function tsLoad(force) {
    const key = window.LP_CONFIG && LP_CONFIG.projectKey;
    if (!key || typeof _supabase === 'undefined' || tsUI.loading || (tsUI.key === key && !force)) return;
    tsUI.loading = true;
    tsUI.key = key;
    tsUI.error = '';
    try {
        const all = [];
        for (let from = 0; from < 20000; from += 1000) {
            const { data, error } = await _supabase.from(T('Assets')).select('*').range(from, from + 999);
            if (error) throw error;
            all.push(...(data || []));
            if (!data || data.length < 1000) break;
        }
        tsUI.rows = all.map(r => Object.assign({}, r, { location: r.location || r.Location || '' }));
        try {
            const { data: cfg } = await _supabase.from('launchpad_tamperseal_config').select('config').eq('project_key', key).maybeSingle();
            tsUI.colCfg = cfg && cfg.config && Array.isArray(cfg.config.columnConfig) ? cfg.config.columnConfig : null;
        } catch (e) { tsUI.colCfg = null; /* default columns */ }
    } catch (e) {
        console.warn('Seal log could not be loaded', e);
        tsUI.error = 'The seal log could not be loaded. Check your connection and refresh.';
    } finally {
        tsUI.loading = false;
        tsRender();
    }
}

function tsDupSet() {
    const c = {};
    tsUI.rows.forEach(r => { const k = String(r.seal_number || '').trim(); if (k) c[k] = (c[k] || 0) + 1; });
    return new Set(Object.keys(c).filter(k => c[k] > 1));
}

const TS_COLS = [
    ['asset', 'Asset', r => r.asset_name], ['loc', 'Location', r => r.location], ['sub', 'Sub area', r => r.sub_area],
    ['signoff', 'Signoff', r => r.signoff], ['party', 'Responsible Party', r => r.responsible_party], ['reason', 'Break Reason', r => r.break_reason],
    ['month', 'Inspection month', r => r.inspection_date ? new Date(String(r.inspection_date).slice(0, 10) + 'T00:00:00').toLocaleDateString(undefined, { month: 'long', year: 'numeric' }) : 'No inspection date'],
    ['notes', 'Notes', r => String(r.inspection_notes || '').trim() ? 'Has notes' : 'No notes']
];
function tsFiltered() {
    const q = tsUI.q.trim().toLowerCase();
    const dups = tsUI.dupOnly ? tsDupSet() : null;
    tsUI.cf = tsUI.cf || {};
    return tsUI.rows.filter(r =>
        (!tsUI.status || String(r.status || '') === tsUI.status) && lpColPass(TS_COLS, tsUI.cf, r) &&
        (!dups || dups.has(String(r.seal_number || '').trim())) &&
        (!q || [r.seal_number, r.asset_name, r.location, r.sub_area, r.inspection_notes, r.signoff, r.status].some(v => String(v || '').toLowerCase().includes(q))));
}

function tsBadge(r, size) {
    const st = tsState(r.status);
    const label = r.status || TS_STATE_LABELS[st];
    if (!(window.ArcLab && ArcLab.createStatusBadge)) return tsEsc(label);
    return ArcLab.createStatusBadge(st, { label, size: size || 'compact' }).outerHTML;
}
const tsDate = d => d ? schedFmtDate(new Date(String(d).slice(0, 10) + 'T00:00:00')) : '';

function tsRender() {
    const box = document.getElementById('ts-ds');
    if (!box) return;
    if (tsUI.loading && !tsUI.rows.length) { box.innerHTML = '<div class="lp-empty">Loading the seal log…</div>'; return; }
    if (tsUI.error) { box.innerHTML = `<div class="lp-empty">${tsEsc(tsUI.error)}</div>`; return; }
    const all = tsUI.rows;
    const list = tsFiltered();
    const by = {}; all.forEach(r => { const s = tsState(r.status); by[s] = (by[s] || 0) + 1; });
    const n = k => by[k] || 0;
    const statuses = [...new Set(all.map(r => String(r.status || '')).filter(Boolean))].sort();
    const dupCount = tsDupSet().size;
    tsUI.cf = tsUI.cf || {};
    const nF = (tsUI.status ? 1 : 0) + (tsUI.dupOnly ? 1 : 0) + lpColCount(tsUI.cf);
    const views = [['list', 'List'], ['card', 'Cards'], ['calendar', 'Calendar']];
    box.innerHTML = `
      <div class="stats-grid">${[['Seals on record', all.length, ''], ['Applied', n('success'), ''], ['Broken', n('failure'), 'Need re-seal'], ['Re-inspection due', n('inProgress'), '']].map(s => `<div class="al-card al-stat"><div class="al-stat__label">${s[0]}</div><div class="al-stat__value">${s[1]}</div>${s[2] ? `<div class="al-stat__source">${s[2]}</div>` : ''}</div>`).join('')}</div>
      <div class="lp-dist">
        <div class="lp-dist-bar" role="img" aria-label="Status breakdown">${TS_STATE_ORDER.filter(k => n(k)).map(k => `<span class="tone-${k}" style="width: ${(n(k) / Math.max(1, all.length) * 100).toFixed(2)}%;" title="${TS_STATE_LABELS[k]}: ${n(k)}"></span>`).join('')}</div>
        <div class="lp-dist-legend">${TS_STATE_ORDER.map(k => `<span><span class="dot tone-${k}"></span>${TS_STATE_LABELS[k]} <strong>${n(k)}</strong></span>`).join('')}</div>
      </div>
      <div class="filter-dock">
        <div class="lp-tb-row">
          <div class="seg" role="group" aria-label="View">${views.map(v => `<button type="button" class="seg-btn${tsUI.view === v[0] ? ' on' : ''}" aria-pressed="${tsUI.view === v[0]}" data-tsview="${v[0]}">${v[1]}</button>`).join('')}</div>
          <div style="flex: 1 1 220px; max-width: 360px;"><label for="ts-search" class="lp-sr">Search seals</label><input id="ts-search" class="input" type="search" placeholder="Search" value="${tsEsc(tsUI.q)}"></div>
          ${lpFilterButton('ts', nF, tsUI.filtersOpen)}
          <span class="lp-muted lp-count">${list.length} of ${all.length} seals</span>
        </div>
        ${tsUI.filtersOpen ? lpFilterPanel('ts', `<label class="fl"><span class="lbl">Status</span><select id="ts-status" class="input" style="width: auto; min-width: 200px;"><option value="">All statuses (${all.length})</option>${statuses.map(s => `<option${tsUI.status === s ? ' selected' : ''}>${tsEsc(s)}</option>`).join('')}</select></label>
          <button type="button" class="btn btn-outline toggle${tsUI.dupOnly ? ' on' : ''}" aria-pressed="${tsUI.dupOnly}" data-tsdup="1">Duplicates only (${dupCount})</button>` + lpColFields('ts', TS_COLS, all, tsUI.cf), nF, `${list.length} of ${all.length} seals`) : ''}
      </div>
      <div class="ts-view">${list.length ? tsViewHtml(list) : '<div class="lp-empty">Nothing matches this search or filter.</div>'}</div>`;
    tsWire(box);
}

function tsViewHtml(list) {
    if (tsUI.view === 'card') {
        const g = {}; TS_STATE_ORDER.forEach(k => { g[k] = []; });
        list.forEach(r => g[tsState(r.status)].push(r));
        return `<div style="overflow-x: auto; padding-bottom: 4px;"><div class="kanban">${TS_STATE_ORDER.map(k => `
          <section class="kcol" aria-label="${TS_STATE_LABELS[k]}"><div class="kcol-head"><span class="dot tone-${k}"></span><h3>${TS_STATE_LABELS[k]}</h3><span class="kcol-n">${g[k].length}</span></div>
            <div class="kcol-body">${g[k].length ? g[k].slice(0, 200).map(r => `
              <div class="cardwrap${tsUI.sel === String(r.id) ? ' sel' : ''}"><div class="al-card"><button type="button" class="rec" data-seal="${tsEsc(r.id)}">
                <span class="rec-top"><span class="ref-pill">#${tsEsc(r.seal_number)}</span>${tsBadge(r)}</span>
                <span class="rec-t"><span class="rec-title">${tsEsc(r.asset_name)}</span><span class="rec-sub">${tsEsc(tsDate(r.inspection_date))}</span></span>
                <span class="rec-meta">${[['Area', r.location], ['Sub area', r.sub_area], ['Sign-off', r.signoff]].filter(m => m[1]).map(m => `<span><span>${m[0]}</span><span>${tsEsc(m[1])}</span></span>`).join('')}</span>
              </button></div></div>`).join('') : '<span class="kcol-empty">Nothing here.</span>'}${g[k].length > 200 ? `<span class="kcol-empty">and ${g[k].length - 200} more · narrow the search</span>` : ''}</div>
          </section>`).join('')}</div></div>`;
    }
    if (tsUI.view === 'calendar') {
        if (!tsUI.cal) { const t = new Date(); tsUI.cal = new Date(t.getFullYear(), t.getMonth(), 1); }
        const first = tsUI.cal;
        const start = new Date(first); start.setDate(1 - first.getDay());
        const byDay = {};
        list.forEach(r => { const k = String(r.inspection_date || '').slice(0, 10); if (k) (byDay[k] = byDay[k] || []).push(r); });
        const today = schedDayKey(new Date());
        let cells = '';
        for (let i = 0; i < 42; i++) {
            const d = new Date(start); d.setDate(start.getDate() + i);
            if (i === 35 && d.getMonth() !== first.getMonth()) break;
            const k = schedDayKey(d); const ev = byDay[k] || [];
            cells += `<div class="cal-day${d.getMonth() !== first.getMonth() ? ' out' : ''}${k === today ? ' today' : ''}"><span class="cal-num">${d.getDate()}</span>
              ${ev.slice(0, 3).map(r => `<button type="button" class="cal-ev" data-seal="${tsEsc(r.id)}" title="${tsEsc(`#${r.seal_number} · ${r.asset_name} · ${r.status}`)}"><span class="dot tone-${tsState(r.status)}"></span><span class="t">#${tsEsc(r.seal_number)} · ${tsEsc(r.asset_name)}</span></button>`).join('')}
              ${ev.length > 3 ? `<span class="cal-more">+${ev.length - 3} more</span>` : ''}</div>`;
        }
        return `<div class="view-box lp-cal"><div class="lp-cal-head"><h2>${tsEsc(first.toLocaleDateString(undefined, { month: 'long', year: 'numeric' }))}</h2>
            <button type="button" class="icon-btn" aria-label="Previous month" data-tscal="-1">‹</button><button type="button" class="icon-btn" aria-label="Next month" data-tscal="1">›</button>
            <button type="button" class="btn btn-outline" style="min-height: 36px;" data-tscal="0">Today</button><span class="lp-muted" style="margin-left: auto;">Placed by inspection date</span></div>
          <div class="lp-cal-dow">${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(x => `<span class="lbl">${x}</span>`).join('')}</div><div class="lp-cal-grid">${cells}</div></div>`;
    }
    // List: grouped by area, then asset; groups start closed.
    const areas = {};
    list.forEach(r => { const a = r.location || 'No area'; const s = r.asset_name || 'No asset'; ((areas[a] = areas[a] || {})[s] = areas[a][s] || []).push(r); });
    const q = !!tsUI.q.trim() || !!tsUI.status || tsUI.dupOnly;
    const cols = tsColumns();
    return `<div class="view-box ts-list">${Object.keys(areas).sort().map(a => {
        const assets = areas[a]; const count = Object.values(assets).reduce((x, y) => x + y.length, 0);
        const aOpen = q || tsUI.open['a:' + a];
        return `<div class="wk-group"><button type="button" class="grp-head boxed wk-head" aria-expanded="${!!aOpen}" data-tsopen="a:${tsEsc(a)}"><span class="caret${aOpen ? ' open' : ''}">›</span><span>${tsEsc(a)}</span><span class="lp-wk-count">${count} seal${count === 1 ? '' : 's'}</span></button>
          ${aOpen ? Object.keys(assets).sort().map(s => {
            const sOpen = q || tsUI.open['s:' + a + '|' + s];
            return `<div><button type="button" class="grp-head ts-sub" aria-expanded="${!!sOpen}" data-tsopen="s:${tsEsc(a + '|' + s)}"><span class="caret${sOpen ? ' open' : ''}">›</span><span>${tsEsc(s)}</span><span class="lp-wk-count">${assets[s].length}</span></button>
              ${sOpen ? `<div class="ts-table-wrap"><table class="eq-table ts-table"><thead><tr>${cols.map(c => `<th>${tsEsc(c.name)}</th>`).join('')}</tr></thead><tbody>${assets[s].map(r => `<tr data-seal="${tsEsc(r.id)}"${tsUI.sel === String(r.id) ? ' class="sel"' : ''}>${cols.map(c => `<td data-c="${c.id}"${c.id === 'inspectionNotes' || c.id === 'breakReason' ? ' class="ts-notes"' : ''}>${tsCell(r, c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>` : ''}</div>`;
        }).join('') : ''}</div>`;
    }).join('')}</div>`;
}

function tsCell(r, c) {
    const v = r[c.field];
    if (c.id === 'sealNumber') return `<span class="ref-pill">#${tsEsc(v)}</span>`;
    if (c.id === 'status') return tsBadge(r);
    if (c.id === 'inspectionDate' || c.id === 'breakDate') return tsEsc(tsDate(v));
    return tsEsc(v);
}

function tsWire(box) {
    box.onclick = e => {
        const t = e.target;
        const v = t.closest('[data-tsview]'); if (v) { tsUI.view = v.dataset.tsview; tsRender(); return; }
        if (t.closest('[data-tsdup]')) { tsUI.dupOnly = !tsUI.dupOnly; tsRender(); return; }
        if (t.closest('[data-tsfilters]')) { tsUI.filtersOpen = !tsUI.filtersOpen; tsRender(); return; }
        if (t.closest('[data-tsclear]')) { tsUI.status = ''; tsUI.dupOnly = false; tsUI.cf = {}; tsRender(); return; }
        const o = t.closest('[data-tsopen]'); if (o) { tsUI.open[o.dataset.tsopen] = !tsUI.open[o.dataset.tsopen]; tsRender(); return; }
        const c = t.closest('[data-tscal]'); if (c) { const n = Number(c.dataset.tscal); const d = new Date(); tsUI.cal = n === 0 ? new Date(d.getFullYear(), d.getMonth(), 1) : new Date(tsUI.cal.getFullYear(), tsUI.cal.getMonth() + n, 1); tsRender(); return; }
        const s = t.closest('[data-seal]'); if (s) { tsUI.sel = s.dataset.seal; tsRender(); tsOpenSeal(s.dataset.seal); }
    };
    const q = box.querySelector('#ts-search');
    if (q) q.oninput = () => { tsUI.q = q.value; clearTimeout(tsUI._t); tsUI._t = setTimeout(() => { tsRender(); const n = document.getElementById('ts-search'); if (n) { n.focus(); n.setSelectionRange(n.value.length, n.value.length); } }, 250); };
    const st = box.querySelector('#ts-status'); if (st) st.onchange = () => { tsUI.status = st.value; tsRender(); };
    box.onchange = e => { const k = lpColChange('ts', e, tsUI.cf); if (k) { tsRender(); lpColRefocus('#ts-ds', 'ts', k); } };
}

function tsOpenSeal(id) {
    const r = tsUI.rows.find(x => String(x.id) === String(id));
    if (!r) return;
    const el = schedEnsureDrawer();
    schedDrawerRowId = null;
    const fields = tsColumns().filter(c => !['sealNumber', 'status', 'inspectionNotes'].includes(c.id)).map(c => [tsEsc(c.name), /date$/i.test(c.field) ? tsDate(r[c.field]) : r[c.field]]);
    const broken = tsState(r.status) === 'failure';
    el.innerHTML = `
      <div class="al-card lp-drawer-card">
        <div class="lp-drawer-top"><span class="lbl">Tamper seal</span><button type="button" class="icon-btn" aria-label="Close details" onclick="schedCloseDrawer()">${SCHED_ICON_X}</button></div>
        <div class="detail-band"><span class="lp-drawer-ref">#${tsEsc(r.seal_number)}</span><h2>${tsEsc(r.asset_name || 'Seal')}</h2><div class="lp-drawer-badge">${tsBadge(r, 'default')}</div></div>
        <dl class="lp-drawer-fields">${fields.map(([k, v]) => `<div><dt>${k}</dt><dd>${v ? tsEsc(v) : '<span class="lp-muted">—</span>'}</dd></div>`).join('')}</dl>
        ${r.asset_name ? `<div class="lp-drawer-asset"><span class="lp-drawer-asset-t"><span class="lbl">Asset</span><span class="lp-drawer-asset-tag">${tsEsc(r.asset_name)}</span></span><button type="button" class="btn btn-secondary" style="min-height: 36px;" onclick="tsViewAsset('${tsEsc(r.asset_name).replace(/'/g, '&#39;')}')">View asset</button></div>` : ''}
        ${r.inspection_notes ? `<div class="lp-drawer-sec"><span class="lbl">Notes</span><p>${tsEsc(r.inspection_notes)}</p></div>` : ''}
        <div class="lp-drawer-actions">
          ${broken ? '' : `<button type="button" class="btn btn-primary" onclick="tsGoSealForm()">Record break</button>`}
          <button type="button" class="btn btn-secondary" onclick="tsGoSealForm()">Request a new seal</button>
        </div>
      </div>`;
    el.hidden = false;
    el.scrollTop = 0;
}
// Export with the date range (by inspection date).
function tsExport() {
    lpOpenExportPanel({
        title: 'Export the seal log', report: 'Tamper Seals · Seal log', slug: 'tamper-seals', dateLabel: 'Inspection date',
        cols: TS_EXPORT_COLS,
        filtered: () => tsFiltered(), all: () => tsUI.rows.slice(),
        dateOf: r => String(r.inspection_date || '').slice(0, 10),
        value: (r, k) => /date$/.test(k) ? String(r[k] || '').slice(0, 10) : r[k]
    });
}
function tsViewAsset(tag) { if (typeof eqOpenAsset === 'function') eqOpenAsset(tag); }
function tsGoSealForm() {
    schedCloseDrawer();
    const nav = document.getElementById('nav-sealform');
    if (nav && nav.style.display !== 'none') nav.click();
    else alert('The Seal Form is turned off for this project. An admin can turn it on in Settings > Navigation Menu.');
}

// Log seals: the existing tracker (log seals, edit mode, re-inspection,
// settings), shown in place of the new screen until you go back. Only for
// Critical Arc staff (a signed-in @criticalarccx.com email; product owner,
// 2026-12-01). This hides the button; it is not a database permission.
function tsIsStaff() { return /@criticalarccx\.com$/.test(String(window.__currentUserEmail || '').toLowerCase()); }
function tsOpenTools(forSettings) {
    if (!tsIsStaff() && !forSettings) return; // admins still reach the settings
    const host = document.getElementById('tamperseals-view');
    if (host) host.classList.add('ts-classic');
}
function tsCloseTools() {
    const host = document.getElementById('tamperseals-view');
    if (host) host.classList.remove('ts-classic');
    tsLoad(true);
}
function tsEnsureMount() {
    const host = document.getElementById('tamperseals-view');
    if (!host || document.getElementById('ts-ds')) return;
    const wrap = document.createElement('div');
    wrap.id = 'ts-ds-wrap';
    wrap.innerHTML = '<div class="eq-classic-bar ts-classic-bar lp-ds"><span>Log seals: logging, edit mode, re-inspection and settings.</span><button type="button" class="btn btn-primary" onclick="tsCloseTools()">Back to Tamper Seals</button></div><div id="ts-ds" class="lp-ds eq-ds ts-ds"></div>';
    host.insertBefore(wrap, host.firstChild);
}

if (typeof schedBandActions === 'function') {
    const _tsBand = schedBandActions;
    schedBandActions = function (viewType) {
        _tsBand(viewType);
        if (viewType !== 'tamperseals') return;
        const box = document.getElementById('page-band-actions');
        if (box) box.innerHTML = `<button type="button" class="btn btn-outline" onclick="tsExport()"><svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M8 2v8M4.5 6.5 8 10l3.5-3.5M3 13h10" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>Export</button>${tsIsStaff() ? '<button type="button" class="btn btn-primary" onclick="tsOpenTools()">Log seals</button>' : ''}`;
    };
}
if (typeof updatePageBand === 'function') {
    const _tsUpd = updatePageBand;
    updatePageBand = function (viewType, navBtn) {
        _tsUpd(viewType, navBtn);
        if (viewType === 'tamperseals') { tsEnsureMount(); tsRender(); tsLoad(); }
    };
}

// Seal Form: the QR code button sits in the preview note above the form (canvas 1796130077-6475).
