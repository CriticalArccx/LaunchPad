// The Bridge: editing in the new screen (ArcLab redesign, ARC-532).
//
// Everything the old planner (<bridge-view>, "Planning tools") could change,
// done from the new screen (product owner, 2026-12-02):
//   Edit mode (viewers can't edit); add, edit and delete activities; bulk
//   add (assets × activities) and import pasted sheet rows; drag a bar to
//   move it (Ctrl/Cmd-click several to move them together; dragging Day 1 of
//   a multi-day activity moves the whole activity); drag a bar's edge to
//   change its duration; drag from a bar's link dot to another bar to make
//   it a predecessor; click a link (or the ✕ on a predecessor) to remove it;
//   Optimize; Publish to Schedule / Discard; milestones add, edit, remove;
//   the line's Schedule history.
//
// Saving goes through the old element's own data layer (ItemsDB, pending
// changes, enforceDependencies, splitItemIntoDays, acceptPendingChanges,
// milestones' insert-only versions), so every rule stays the same: changes
// stay pending in The Bridge until "Publish to Schedule".

Object.assign(brUI, { edit: false, multi: new Set(), range: BR_RANGE_DEFAULT, rFrom: '', rTo: '', critOnly: false });

const brEl = () => brHost();
function brCanEdit() { const el = brEl(); return !!(el && el._supabase && !el.isViewerRole); }
function brPendingCount() { const el = brEl(); return el && el.pendingSyncIds ? el.pendingSyncIds.size + (el.pendingDeleteLaunchPadIds ? el.pendingDeleteLaunchPadIds.size : 0) : 0; }
const brIso = ms => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const brDays = h => Math.round((Number(h) || 0) / 24 * 100) / 100;

// ItemsDB.update returns null (and remove returns false) when the database
// refuses the change, without throwing; these turn that into an error so
// the screen never says "saved" for something that wasn't.
async function brDbUpdate(el, id, patch) {
    const r = await el.ItemsDB.update(id, patch);
    if (r == null) throw new Error('The change was not saved.');
    return r;
}
// New activities stay only in this browser until "Publish to Schedule"
// (ItemsDB.insert is local); they are lost if The Bridge is closed.
function brLocalOnlyCount() { const el = brEl(); return el && el.DATA ? (el.DATA.items || []).filter(i => i._localOnly).length : 0; }

// Leaving The Bridge (another module, or closing the page) drops activities
// added since the last publish; ask first.
if (typeof switchMainView === 'function') {
    const _brLeave = switchMainView;
    switchMainView = function (viewType, btn) {
        const n = window.__currentView === 'bridge' && viewType !== 'bridge' ? brLocalOnlyCount() : 0;
        if (n && !confirm(`You added ${n} activit${n === 1 ? 'y' : 'ies'} in The Bridge that ${n === 1 ? "isn't" : "aren't"} published yet. Leaving The Bridge will lose ${n === 1 ? 'it' : 'them'}.

Leave anyway? Choose Cancel to stay and publish to the Schedule first.`)) return;
        return _brLeave(viewType, btn);
    };
}
window.addEventListener('beforeunload', e => {
    if (window.__currentView === 'bridge' && brLocalOnlyCount()) { e.preventDefault(); e.returnValue = ''; }
});

// ---------- Messages ----------
function brToast(msg, ms) {
    let t = document.getElementById('br-toast');
    if (!t) { t = document.createElement('div'); t.id = 'br-toast'; t.className = 'br-toast'; t.setAttribute('role', 'status'); t.setAttribute('aria-live', 'polite'); document.body.appendChild(t); }
    t.textContent = String(msg || '').replace(/[🔒🔓⚡]/gu, '').trim();
    t.hidden = false;
    clearTimeout(brToast._t);
    brToast._t = setTimeout(() => { t.hidden = true; }, ms || 3200);
}
const brVisible = () => window.__currentView === 'bridge' && !(document.getElementById('bridge-view') || { classList: { contains: () => false } }).classList.contains('br-classic');

// ---------- Keep the new screen in step with the element ----------
// The element redraws its own (hidden) Gantt after every change, reload and
// realtime update; the new screen follows it.
function brHook(el) {
    if (!el || el.__brHooked) return;
    el.__brHooked = true;
    const render = el.renderGantt.bind(el);
    el.renderGantt = function () { render(); brSyncSoon(); };
    const toast = el.toast.bind(el);
    el.toast = function (msg, ms) { toast(msg, ms); if (brVisible()) brToast(msg, ms); };
}
function brSyncSoon() { clearTimeout(brSyncSoon._t); brSyncSoon._t = setTimeout(brSync, 60); }
function brSync() {
    const el = brEl();
    if (!el || !el.DATA || brUI.loading) return;
    let cp = null;
    try { cp = el.computeCriticalPath(); } catch (e) { cp = null; }
    brUI.crit = {}; brUI.float = {};
    (el.DATA.items || []).forEach(it => { const f = cp && cp.floatById ? cp.floatById[it.id] : null; brUI.float[it.id] = f; brUI.crit[it.id] = f !== null && f !== undefined && f <= 0.01; });
    brUI.items = (el.DATA.items || []).filter(it => it.start_ts).map(it => brItem(it, el));
    if (brUI.sel && !brUI.items.some(x => x.id === brUI.sel)) brUI.sel = null;
    brUI.multi.forEach(id => { if (!brUI.items.some(x => x.id === id)) brUI.multi.delete(id); });
    if (brVisible()) {
        brRender();
        const d = document.getElementById('sched-drawer');
        if (brUI.sel && d && !d.hidden && d.dataset.brPanel === 'line') brOpenLine(brUI.sel);
    }
}

// ---------- Edit bar ----------
function brSetEdit(on) {
    const el = brEl();
    if (on && !brCanEdit()) return;
    brUI.edit = !!on;
    if (el) { el.editModeActive = brUI.edit; try { el.updateEditModeUI(); } catch (e) { /* its own toolbar is hidden */ } }
    if (!brUI.edit) brUI.multi.clear();
    brRender();
    if (brUI.sel) brOpenLine(brUI.sel);
}
// The Edit plan button sits in the toolbar next to Filters (product owner,
// 2026-12-02); the editing tools show in the bar below it while editing.
// One of the old planner's own windows, shown over the new screen: its
// container is shown (invisible, no height) and only that window is drawn,
// fixed to the screen, until it closes.
function brShowOldWindow(id, open) {
    const el = brEl();
    const wrap = document.getElementById('bridge-view');
    if (!el || !wrap || !el.shadowRoot) return;
    wrap.classList.add('br-old-window');
    open(el);
    const w = el.shadowRoot.getElementById(id);
    if (!w) { wrap.classList.remove('br-old-window'); return; }
    Object.assign(w.style, { position: 'fixed', inset: '0', zIndex: '10050', visibility: 'visible' });
    const done = () => {
        if (w.isConnected && (w.classList.contains('open') || w.id === 'bridge-viewer-upsell')) return false;
        wrap.classList.remove('br-old-window');
        w.style.position = w.style.inset = w.style.zIndex = w.style.visibility = '';
        obs.disconnect();
        return true;
    };
    const obs = new MutationObserver(done);
    obs.observe(el.shadowRoot, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
}
function brRequestAccess() { brShowOldWindow('bridge-viewer-upsell', el => el.showBridgeViewerUpsell()); }

function brEditToggleHtml() {
    const host = brEl();
    if (!brCanEdit()) return host && host.isViewerRole && typeof host.showBridgeViewerUpsell === 'function'
        ? '<button type="button" class="btn btn-outline" onclick="brRequestAccess()" title="You can view this plan. Ask the project admin for edit access.">Request edit access</button>' : '';
    return `<button type="button" class="btn ${brUI.edit ? 'btn-primary' : 'btn-outline'} br-edit-toggle" aria-pressed="${brUI.edit}" data-bre="toggle">
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">${brUI.edit ? '<rect x="3" y="7" width="10" height="7" rx="1.5" stroke="currentColor" stroke-width="1.5"/><path d="M5.5 7V5a2.5 2.5 0 0 1 4.8-1" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>' : '<rect x="3" y="7" width="10" height="7" rx="1.5" stroke="currentColor" stroke-width="1.5"/><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" stroke="currentColor" stroke-width="1.5"/>'}</svg>${brUI.edit ? 'Editing' : 'Edit plan'}</button>`;
}
function brEditBarHtml() {
    if (!brCanEdit()) return '';
    const n = brPendingCount();
    const pending = n ? `<div class="br-pending" role="status"><span><strong>${n} change${n === 1 ? '' : 's'}</strong> not on the Schedule yet.</span>
        <button type="button" class="btn btn-primary" data-bre="publish">Publish to Schedule</button><button type="button" class="btn btn-outline" data-bre="discard">Discard</button></div>` : '';
    const tools = brUI.edit ? `<button type="button" class="btn btn-outline" data-bre="add">Add activity</button>
        <button type="button" class="btn btn-outline" data-bre="bulk">Bulk add</button>
        <button type="button" class="btn btn-outline" data-bre="import">Import</button>
        <button type="button" class="btn btn-outline" data-bre="optimize" title="Move every activity to the earliest date its predecessors allow">Optimize</button>
        ${brUI.multi.size ? `<span class="br-multi">${brUI.multi.size} selected <button type="button" class="fclear" data-bre="clearsel">Clear</button></span>` : ''}
        <span class="lp-muted br-edit-hint">Drag a bar to move it, its edges to change its length, its dot to another bar to link them. Ctrl/Cmd-click to select several.</span>` : '';
    return (tools ? `<div class="br-editbar">${tools}</div>` : '') + pending;
}

async function brEditAction(a, d) {
    const el = brEl();
    if (!el) return;
    switch (a) {
        case 'toggle': brSetEdit(!brUI.edit); break;
        case 'add': brSetEdit(true); brOpenForm(null); break;
        case 'edit': brSetEdit(true); brOpenForm(d.id); break;
        case 'delete': if (brUI.edit) { await el.deleteItemById(d.id); brSync(); if (!brUI.items.some(x => x.id === d.id)) schedCloseDrawer(); } break;
        case 'unlink': if (brUI.edit) { await el.removePredecessorLink(d.succ, d.pred); brToast('Link removed.'); brSync(); } break;
        case 'bulk': brOpenBulk('combo'); break;
        case 'import': brOpenBulk('sheet'); break;
        case 'optimize': await brOptimize(); break;
        case 'clearsel': brUI.multi.clear(); brRender(); break;
        case 'publish': {
            const n = brPendingCount();
            if (!n || !confirm(`Publish ${n} change${n === 1 ? '' : 's'} to the Schedule?`)) return;
            await el.acceptPendingChanges();
            await brLoad(true);
            break;
        }
        case 'discard': await el.discardPendingChanges(); await brLoad(true); break;
    }
}

// ---------- Add / edit an activity ----------
const brForm = { id: null, preds: [], contractors: [], q: '' };
function brListNames(k) { const el = brEl(); return ((el && el.DATA && el.DATA[k]) || []).map(x => x.name).filter(Boolean).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })); }
function brOpenForm(id) {
    const el = brEl();
    if (!el || !brUI.edit) return;
    const it = id ? el.DATA.items.find(i => String(i.id) === String(id)) : null;
    brForm.id = it ? it.id : null;
    brForm.preds = it ? (it.predecessor_ids || []).map(String) : [];
    brForm.contractors = it ? String(it.contractor_name || '').split('|').map(s => s.trim()).filter(Boolean) : [];
    brForm.q = '';
    brRenderForm(it);
}
function brRenderForm(it) {
    const el = brEl();
    const d = schedEnsureDrawer();
    schedDrawerRowId = null;
    d.dataset.brPanel = 'form';
    const v = it || {};
    const start = v.start_ts ? brIso(new Date(v.start_ts).getTime()) : brIso(Date.now());
    const cons = [...new Set(brListNames('contractors').concat(brForm.contractors))];
    d.innerHTML = `<form class="al-card lp-drawer-card" id="br-form" novalidate>
        <div class="lp-drawer-top"><h2 class="lp-form-h">${it ? 'Edit activity' : 'Add activity'}</h2><button type="button" class="icon-btn" aria-label="Close" onclick="schedCloseDrawer()">${SCHED_ICON_X}</button></div>
        <div class="lp-form-f"><label class="lp-form-lab" for="brf-activity">Activity</label><input class="input" id="brf-activity" list="brf-acts" value="${brEsc(v.activity_name || '')}" placeholder="e.g. Level 3 start-up" required><datalist id="brf-acts">${brListNames('activities').map(n => `<option value="${brEsc(n)}">`).join('')}</datalist></div>
        <div class="lp-form-f"><label class="lp-form-lab" for="brf-asset">Asset</label><input class="input" id="brf-asset" list="brf-assets" value="${brEsc(v.asset_name || '')}" placeholder="e.g. UPS-B2" required><datalist id="brf-assets">${brListNames('assets').map(n => `<option value="${brEsc(n)}">`).join('')}</datalist>
</div>
        <div class="lp-form-f"><label class="lp-form-lab" for="brf-areain">Area</label><input class="input" id="brf-areain" list="brf-areas" value="${brEsc(v.area != null && v.area !== '' ? v.area : ((el.ASSET_TO_AREA_MAP || {})[v.asset_name] || ''))}" placeholder="Filled in from the asset"${v.area ? ' data-touched="1"' : ''}><datalist id="brf-areas">${((el.DATA && el.DATA.areas) || []).map(a => `<option value="${brEsc(a.name)}">`).join('')}</datalist>
          <span class="lp-muted">Filled in from the asset; you can change it.</span></div>
        <div class="lp-form-row">
          <div class="lp-form-f"><label class="lp-form-lab" for="brf-start">Start</label><input class="input" id="brf-start" type="date" value="${start}" required></div>
          <div class="lp-form-f"><label class="lp-form-lab" for="brf-dur">Duration (days)</label><input class="input" id="brf-dur" type="number" min="0.25" step="0.25" value="${v.duration_hours ? brDays(v.duration_hours) : 1}" required></div>
        </div>
        <fieldset class="lp-form-f br-checks"><legend class="lp-form-lab">Contractors</legend>
          <div class="br-checklist">${cons.length ? cons.map(c => `<label class="lp-chk"><input type="checkbox" data-brfcon value="${brEsc(c)}"${brForm.contractors.includes(c) ? ' checked' : ''}> ${brEsc(c)}</label>`).join('') : '<span class="lp-muted">No contractors in the list yet.</span>'}</div>
          <input class="input" id="brf-newcon" placeholder="Add another contractor (optional)"></fieldset>
        <div class="lp-form-f"><span class="lp-form-lab" id="brf-preds-l">Predecessors</span>
          <div class="br-chips" aria-labelledby="brf-preds-l">${brForm.preds.map(p => { const x = el.DATA.items.find(i => String(i.id) === p); return x ? `<span class="br-chip">${brEsc(x.asset_name)} · ${brEsc(x.activity_name)}<button type="button" aria-label="Remove predecessor ${brEsc(x.asset_name)} ${brEsc(x.activity_name)}" data-brfrm="${brEsc(p)}">✕</button></span>` : ''; }).join('') || '<span class="lp-muted">None</span>'}</div>
          <input class="input" id="brf-predq" type="search" placeholder="Search activities to add as a predecessor" value="${brEsc(brForm.q)}" autocomplete="off">
          <div class="br-predlist" id="brf-predlist">${brPredOptions()}</div></div>
        <div class="lp-form-f"><label class="lp-form-lab" for="brf-notes">Notes</label><textarea class="input" id="brf-notes">${brEsc(v.notes || '')}</textarea></div>
        <span class="lp-err" id="brf-err" hidden></span>
        <div class="lp-drawer-actions"><button type="submit" class="btn btn-primary">${it ? 'Save' : 'Add activity'}</button><button type="button" class="btn btn-outline" onclick="schedCloseDrawer()">Cancel</button>
          ${it ? `<button type="button" class="btn btn-outline br-danger" data-bre="delete" data-id="${brEsc(it.id)}">Delete</button>` : ''}</div>
        <p class="lp-muted" style="margin: 0;">Changes stay in The Bridge until you publish them to the Schedule.</p>
      </form>`;
    d.hidden = false;
    const f = d.querySelector('#br-form');
    f.addEventListener('submit', e => { e.preventDefault(); brSaveForm(); });
    const areaIn = f.querySelector('#brf-areain');
    areaIn.addEventListener('input', () => { areaIn.dataset.touched = '1'; });
    f.querySelector('#brf-asset').addEventListener('input', e => {
        // Follow the asset's area until someone types their own.
        const a = (el.ASSET_TO_AREA_MAP || {})[e.target.value.trim()];
        if (!areaIn.dataset.touched) areaIn.value = a || '';
    });
    f.querySelector('#brf-predq').addEventListener('input', e => { brForm.q = e.target.value; f.querySelector('#brf-predlist').innerHTML = brPredOptions(); });
    f.addEventListener('change', e => {
        const c = e.target.closest('[data-brfcon]');
        if (c) brForm.contractors = [...f.querySelectorAll('[data-brfcon]:checked')].map(x => x.value);
    });
    f.addEventListener('click', e => {
        const add = e.target.closest('[data-brfadd]');
        if (add) { brKeepForm(f); brForm.preds.push(add.dataset.brfadd); brForm.q = ''; brRenderForm(brFormDraft(f, it)); return; }
        const rm = e.target.closest('[data-brfrm]');
        if (rm) { brKeepForm(f); brForm.preds = brForm.preds.filter(p => p !== rm.dataset.brfrm); brRenderForm(brFormDraft(f, it)); return; }
        const del = e.target.closest('[data-bre="delete"]');
        if (del) brEditAction('delete', { id: del.dataset.id });
    });
}
// Keep what was typed when the form redraws (adding/removing a predecessor).
function brKeepForm(f) { brForm.contractors = [...f.querySelectorAll('[data-brfcon]:checked')].map(x => x.value); }
function brFormDraft(f, it) {
    const g = s => f.querySelector(s).value;
    return Object.assign({}, it || {}, { id: it ? it.id : undefined, activity_name: g('#brf-activity'), asset_name: g('#brf-asset'), start_ts: g('#brf-start') ? new Date(g('#brf-start') + 'T07:00').toISOString() : undefined, duration_hours: (parseFloat(g('#brf-dur')) || 1) * 24, notes: g('#brf-notes'), area: g('#brf-areain') });
}
function brPredOptions() {
    const el = brEl();
    const q = brForm.q.trim().toLowerCase();
    if (!q) return '';
    const self = brForm.id;
    const list = el.DATA.items.filter(i => String(i.id) !== String(self) && !brForm.preds.includes(String(i.id)) && !i.superseded_by &&
        // A predecessor can't be something that already waits on this activity.
        !(self && el.isAncestor(String(self), String(i.id))) &&
        `${i.asset_name} ${i.activity_name} ${i.area || ''}`.toLowerCase().includes(q))
        .sort((a, b) => new Date(a.start_ts) - new Date(b.start_ts)).slice(0, 12);
    return list.length ? list.map(i => `<button type="button" class="br-predopt" data-brfadd="${brEsc(i.id)}">${brEsc(i.asset_name)} · ${brEsc(i.activity_name)} <span class="lp-muted">${brEsc(brFmt(new Date(i.start_ts).getTime()))}</span></button>`).join('') : '<span class="lp-muted">No matching activities.</span>';
}
async function brSaveForm() {
    const el = brEl();
    const f = document.getElementById('br-form');
    if (!el || !f || !brUI.edit) return;
    const err = f.querySelector('#brf-err');
    const fail = m => { err.textContent = m; err.hidden = false; };
    const asset = f.querySelector('#brf-asset').value.trim();
    const activity = f.querySelector('#brf-activity').value.trim();
    const days = parseFloat(f.querySelector('#brf-dur').value);
    const startDay = f.querySelector('#brf-start').value;
    if (!activity || !asset || !(days > 0) || !startDay) return fail('Fill in Activity, Asset, Start and Duration.');
    const extra = f.querySelector('#brf-newcon').value.trim();
    const contractors = [...f.querySelectorAll('[data-brfcon]:checked')].map(x => x.value).concat(extra ? [extra] : []);
    const btn = f.querySelector('[type="submit"]'); btn.disabled = true; btn.textContent = 'Saving…';
    try {
        await el.ensureListValue('assets', asset);
        await el.ensureListValue('activities', activity);
        for (const c of contractors) await el.ensureListValue('contractors', c);
        let startTs = new Date(startDay + 'T07:00').toISOString();
        const predItems = brForm.preds.map(p => el.DATA.items.find(i => String(i.id) === p)).filter(Boolean);
        const min = predItems.length ? el.minAllowedStartMs(predItems) : null;
        if (min !== null && new Date(startTs).getTime() < min) { startTs = new Date(min).toISOString(); brToast("Start moved to the day after its predecessor; it can't begin earlier."); }
        const payload = {
            asset_name: asset, activity_name: activity, duration_hours: Math.round(days * 24 * 100) / 100, start_ts: startTs,
            area: f.querySelector('#brf-areain').value.trim(),
            contractor_name: contractors.join(' | '), notes: f.querySelector('#brf-notes').value, predecessor_ids: brForm.preds.slice(),
            type: '', zone: '', asset_type: '' // see the old planner's saveItemModal(): schedule_items.type is NOT NULL
        };
        let savedId = brForm.id;
        if (savedId) {
            await brDbUpdate(el, savedId, payload);
            const k = el.DATA.items.findIndex(i => i.id === savedId);
            if (k > -1) el.DATA.items[k] = Object.assign({}, el.DATA.items[k], payload);
        } else {
            const saved = await el.ItemsDB.insert(payload);
            savedId = saved ? saved.id : 'id-' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
            el.DATA.items.push(saved ? Object.assign({}, saved, { duration_hours: payload.duration_hours }) : Object.assign({ id: savedId }, payload));
        }
        const item = el.DATA.items.find(i => i.id === savedId);
        const parts = item && item.duration_hours > 24 ? await el.splitItemIntoDays(item) : [item].filter(Boolean);
        for (const p of parts) { await el.enforceDependencies(p.id); el.markPendingSync(p); }
        brToast(brForm.id ? 'Activity saved.' : 'Activity added.');
        brUI.sel = String(parts[0] ? parts[0].id : savedId);
        el.renderGantt();
        brSync();
        brOpenLine(brUI.sel);
    } catch (e) {
        console.error('Saving the activity failed', e);
        btn.disabled = false; btn.textContent = brForm.id ? 'Save' : 'Add activity';
        fail('Saving failed. Check your connection and try again.');
    }
}

// ---------- Bulk add and import ----------
const brBulk = { mode: 'combo', rows: [], create: {} };
function brOpenBulk(mode) {
    if (!brUI.edit) brSetEdit(true);
    if (!brUI.edit) return;
    brBulk.mode = mode; brBulk.rows = []; brBulk.create = {}; brBulk.sheet = null; brBulk.first = '';
    brRenderBulk();
}
function brRenderBulk() {
    const el = brEl();
    const d = schedEnsureDrawer();
    schedDrawerRowId = null;
    d.dataset.brPanel = 'bulk';
    // Centred and wide, so the preview table fits (product owner, 2026-12-07).
    d.classList.add('lp-drawer-center');
    const pick = (name, list) => `<div class="br-checklist br-tall">${list.map(n => `<label class="lp-chk"><input type="checkbox" data-brbl="${name}" value="${brEsc(n)}"> ${brEsc(n)}</label>`).join('') || '<span class="lp-muted">None in the list yet.</span>'}</div>`;
    const step1 = brBulk.mode === 'combo' ? `
        <p class="lp-muted" style="margin: 0;">One activity for every asset × activity you tick.</p>
        <fieldset class="lp-form-f"><legend class="lp-form-lab">Assets</legend>${pick('asset', brListNames('assets'))}</fieldset>
        <fieldset class="lp-form-f"><legend class="lp-form-lab">Activities (in order)</legend>${pick('activity', brListNames('activities'))}</fieldset>
        <fieldset class="lp-form-f"><legend class="lp-form-lab">Contractors</legend>${pick('contractor', brListNames('contractors'))}</fieldset>
        <div class="lp-form-row"><div class="lp-form-f"><label class="lp-form-lab" for="brb-start">Start</label><input class="input" id="brb-start" type="date" value="${brIso(Date.now())}"></div>
          <div class="lp-form-f"><label class="lp-form-lab" for="brb-dur">Duration (days)</label><input class="input" id="brb-dur" type="number" min="0.25" step="0.25" value="1"></div></div>
        <label class="lp-chk"><input type="checkbox" id="brb-link" checked> Link each asset's activities in order (each starts after the one before)</label>
        <div class="lp-form-f"><label class="lp-form-lab" for="brb-notes">Notes</label><input class="input" id="brb-notes"></div>`
        : `<p class="lp-muted" style="margin: 0;">Paste rows from the schedule sheet, with or without its header row. Without a header, columns in this order: ID, WBS Code, Activity, Asset, Notes, Predecessors, Start Date, Finish Date, Duration, Assigned To. With the header, columns are found by name and can be in any order. Copy one continuous block with filters cleared and every row expanded. Each activity's length runs from its Start Date to its Finish Date in working days (a one-day row keeps a Duration under a day, such as 0.5d). An Asset cell can list several assets (comma or |); each becomes its own activity, and all keep the row's ID for the export back.</p>
        <div class="lp-form-row"><div class="lp-form-f"><label class="lp-form-lab" for="brb-first">Row number of the first pasted row</label><input class="input" id="brb-first" type="number" min="1" step="1" placeholder="1" value="${brEsc(brBulk.first || '')}"><span class="lp-muted" style="font-size: 12px;">Only needed when IDs aren't plain numbers: Smartsheet's row number on the left, which Predecessors then refer to. With number IDs, Predecessors refer to the IDs.</span></div></div>
        <div class="lp-form-f"><label class="lp-form-lab" for="brb-paste">Rows</label><textarea class="input" id="brb-paste" rows="8" placeholder="4&#9;Z1.EYD.FBAT.2&#9;Delivery&#9;SSS-1A&#9;SSS-A Delivery&#9;&#9;11/04/26&#9;11/04/26&#9;0&#9;&#10;6&#9;Z1.EYD.FBAT.3&#9;Other&#9;SSS-1A&#9;LOTO in place&#9;4&#9;12/04/26&#9;12/04/26&#9;1d&#9;"></textarea></div>`;
    const known = (k, v) => brListNames(k === 'asset' ? 'assets' : 'activities').some(n => n.toLowerCase() === String(v).toLowerCase());
    const unknown = [...new Set(brBulk.rows.flatMap(r => [['asset', r.asset], ['activity', r.activity]].filter(([k, v]) => !known(k, v)).map(([k, v]) => k + ':' + v)))];
    const preview = brBulk.rows.length ? `
        <h3 class="lp-form-lab" style="margin: 8px 0 0;">Preview · ${brBulk.rows.length} activit${brBulk.rows.length === 1 ? 'y' : 'ies'}</h3>
        ${unknown.length ? `<div class="banner" role="note" style="background: #fdf1dc; color: #6b4a07;"><span>Not in the project's lists yet. Tick to add them, or those rows are skipped:</span></div><div class="br-checklist">${unknown.map(u => { const [k, v] = [u.slice(0, u.indexOf(':')), u.slice(u.indexOf(':') + 1)]; return `<label class="lp-chk"><input type="checkbox" data-brbnew="${brEsc(u)}"${brBulk.create[u] ? ' checked' : ''}> Add ${k} “${brEsc(v)}”</label>`; }).join('')}</div>` : ''}
        ${brBulk.mode === 'sheet' && brEl() && brEl().SHEET_REF_OK === false ? '<div class="banner" role="note" style="background: #fdf1dc; color: #6b4a07;"><span>This project can\'t keep Smartsheet IDs yet (run sync/bridge_smartsheet.sql), so these activities won\'t be matched on the export back to Smartsheet.</span></div>' : ''}
        <div class="view-box br-bulk-preview"><table class="eq-table">${brBulkTable(known)}</table></div>` : '';
    d.innerHTML = `<div class="al-card lp-drawer-card" id="br-bulk">
        <div class="lp-drawer-top"><h2 class="lp-form-h">${brBulk.mode === 'combo' ? 'Bulk add activities' : 'Import activities'}</h2><button type="button" class="icon-btn" aria-label="Close" onclick="schedCloseDrawer()">${SCHED_ICON_X}</button></div>
        ${brBulk.rows.length ? '' : step1}
        ${preview}
        <span class="lp-err" id="brb-err" hidden></span>
        <div class="lp-drawer-actions">${brBulk.rows.length ? `<button type="button" class="btn btn-primary" data-brb="commit">Add ${brBulk.rows.length} to the plan</button><button type="button" class="btn btn-outline" data-brb="back">Back</button>` : '<button type="button" class="btn btn-primary" data-brb="preview">Preview</button>'}<button type="button" class="btn btn-outline" onclick="schedCloseDrawer()">Cancel</button></div>
      </div>`;
    d.hidden = false;
    d.querySelector('#br-bulk').onclick = e => {
        const b = e.target.closest('[data-brb]');
        if (b) { const a = b.dataset.brb; if (a === 'preview') brBulkPreview(); else if (a === 'back') { brBulk.rows = []; brRenderBulk(); } else if (a === 'commit') brBulkCommit(); return; }
        const rm = e.target.closest('[data-brbrm]');
        if (rm) { brBulkRemove(Number(rm.dataset.brbrm)); return; }
    };
    d.querySelector('#br-bulk').onchange = e => {
        const n = e.target.closest('[data-brbnew]'); if (n) { brBulk.create[n.dataset.brbnew] = n.checked; return; }
        // A preview row's Start (keeps its time of day), Days or Notes, as the old planner's preview allowed.
        const f = e.target.closest('[data-brbf]'); if (!f) return;
        const r = brBulk.rows[Number(f.dataset.i)]; if (!r) return;
        if (f.dataset.brbf === 'start' && f.value) { const t = new Date(r.start); const [y, m, dd] = f.value.split('-').map(Number); t.setFullYear(y, m - 1, dd); r.start = t.toISOString(); if (r.finish) brBulkSetFinish(r, Number(f.dataset.i)); }
        else if (f.dataset.brbf === 'duration') { r.duration = Math.max(0.25, parseFloat(f.value) || 1); f.value = r.duration; if (r.finish) brBulkSetFinish(r, Number(f.dataset.i)); }
        else if (f.dataset.brbf === 'finish' && f.value) {
            // Days follow the new Finish, in working days; a one-day
            // activity keeps a part day (0.5).
            const fin = new Date(f.value + 'T07:00');
            const start = new Date(r.start);
            if (fin < new Date(start.getFullYear(), start.getMonth(), start.getDate())) { f.value = brIso(new Date(r.finish).getTime()); return; }
            const days = brSsWorkingDays(start, fin);
            r.duration = days === 1 && r.duration < 1 ? r.duration : days;
            r.finish = fin.toISOString();
            const dd = d.querySelector(`[data-brbf="duration"][data-i="${f.dataset.i}"]`); if (dd) dd.value = r.duration;
        }
        else if (f.dataset.brbf === 'contractor') r.contractor = f.value.trim();
        else if (f.dataset.brbf === 'notes') r.notes = f.value;
    };
}
// The preview table. Import: the schedule sheet's own columns, in its
// order (ID, WBS Code, Activity, Asset, Notes, Predecessors, Start Date,
// Finish Date, Days, Assigned To). Bulk add: its shorter set.
function brBulkTable(known) {
    const sheet = brBulk.mode === 'sheet';
    const cls = (k, v) => known(k, v) ? '' : ' class="br-unknown"';
    const dateIn = (k, i, iso, label) => `<input class="input br-bf" type="date" aria-label="${label} for row ${i + 1}" data-brbf="${k}" data-i="${i}" value="${brEsc(iso ? brIso(new Date(iso).getTime()) : '')}">`;
    const after = (r) => { const pl = r.predLinkIndices !== undefined ? r.predLinkIndices : (r.predLinkIndex !== undefined && r.predLinkIndex !== null ? [r.predLinkIndex] : []); return pl.map(j => brBulk.rows[j] ? brEsc(brBulk.rows[j].asset + ' · ' + brBulk.rows[j].activity) : '').filter(Boolean); };
    const daysIn = (r, i) => `<input class="input br-bf" type="number" min="0.25" step="0.25" aria-label="Days for row ${i + 1}" data-brbf="duration" data-i="${i}" value="${brEsc(r.duration)}">`;
    const notesIn = (r, i) => `<input class="input br-bf" aria-label="Notes for row ${i + 1}" data-brbf="notes" data-i="${i}" value="${brEsc(r.notes || '')}" placeholder="Notes">`;
    const rm = i => `<td><button type="button" class="icon-btn" aria-label="Remove row ${i + 1}" data-brbrm="${i}">✕</button></td>`;
    if (!sheet) {
        return `<thead><tr><th>Asset</th><th>Activity</th><th>Start</th><th>Days</th><th>Notes</th><th>After</th><th></th></tr></thead><tbody>${brBulk.rows.map((r, i) =>
            `<tr><td${cls('asset', r.asset)}>${brEsc(r.asset)}</td><td${cls('activity', r.activity)}>${brEsc(r.activity)}</td><td>${dateIn('start', i, r.start, 'Start')}</td><td>${daysIn(r, i)}</td><td>${notesIn(r, i)}</td><td>${after(r).join('<br>') || '—'}</td>${rm(i)}</tr>`).join('')}</tbody>`;
    }
    return `<thead><tr><th>ID</th><th>WBS Code</th><th>Activity</th><th>Asset</th><th>Notes</th><th>Predecessors</th><th>Start Date</th><th>Finish Date</th><th>Days</th><th>Assigned To</th><th></th></tr></thead><tbody>${brBulk.rows.map((r, i) => {
        const links = after(r);
        const preds = r.predsRaw ? `${brEsc(r.predsRaw)}${links.length ? `<div class="lp-muted br-bp-sub">after ${links.join(', ')}</div>` : ''}${(r.predMissing || []).length ? `<div class="br-bp-warn">Not in this paste: ${brEsc(r.predMissing.join(', '))}</div>` : ''}` : '—';
        const dur = r.durationRaw && brSsDuration(r.durationRaw) !== Number(r.duration) ? `<div class="lp-muted br-bp-sub">sheet: ${brEsc(r.durationRaw)}</div>` : '';
        return `<tr><td>${brEsc(r.sheetRef || '')}${r.srcIndex && String(r.srcIndex) !== String(r.sheetRef) ? ` <span class="lp-muted">(row ${brEsc(r.srcIndex)})</span>` : ''}</td>` +
            `<td>${brEsc(r.wbs || '') || '—'}</td><td${cls('activity', r.activity)}>${brEsc(r.activity)}</td><td${cls('asset', r.asset)}>${brEsc(r.asset)}</td>` +
            `<td>${notesIn(r, i)}</td><td class="br-bp-preds">${preds}</td>` +
            `<td>${dateIn('start', i, r.start, 'Start date')}</td><td>${dateIn('finish', i, r.finish, 'Finish date')}</td>` +
            `<td>${daysIn(r, i)}${dur}</td>` +
            `<td><input class="input br-bf" aria-label="Assigned to for row ${i + 1}" data-brbf="contractor" data-i="${i}" value="${brEsc(r.contractor || '')}" placeholder="—"></td>${rm(i)}</tr>`;
    }).join('')}</tbody>`;
}
// After a Start or Days change: the Finish that follows, shown in the row.
function brBulkSetFinish(r, i) {
    r.finish = brSsFinishFrom(new Date(r.start), r.duration).toISOString();
    const f = document.querySelector(`#br-bulk [data-brbf="finish"][data-i="${i}"]`);
    if (f) f.value = brIso(new Date(r.finish).getTime());
}
function brBulkPreview() {
    const el = brEl();
    const d = document.getElementById('br-bulk');
    const err = d.querySelector('#brb-err');
    const fail = m => { err.textContent = m; err.hidden = false; };
    const rows = [];
    const areaOf = a => (el.ASSET_TO_AREA_MAP || {})[a] || '';
    if (brBulk.mode === 'combo') {
        const got = k => [...d.querySelectorAll(`[data-brbl="${k}"]:checked`)].map(x => x.value);
        const assets = got('asset'), acts = got('activity'), contractor = got('contractor').join(' | ');
        const startDay = d.querySelector('#brb-start').value, dur = parseFloat(d.querySelector('#brb-dur').value) || 1;
        const link = d.querySelector('#brb-link').checked, notes = d.querySelector('#brb-notes').value.trim();
        if (!assets.length || !acts.length || !startDay) return fail('Tick at least one asset and one activity, and pick a start date.');
        const start = new Date(startDay + 'T07:00');
        assets.forEach(asset => {
            let prev = null; let cursor = new Date(start);
            acts.forEach(activity => {
                const row = { asset, activity, duration: dur, area: areaOf(asset), contractor, notes, start: (link ? new Date(cursor) : new Date(start)).toISOString() };
                if (link && prev !== null) row.predLinkIndex = prev;
                rows.push(row); prev = rows.length - 1;
                if (link) cursor = new Date(cursor.getTime() + dur * 24 * 3600000);
            });
        });
    } else {
        // Smartsheet paste (ARC-610). Every pasted line is a sheet row, blank
        // ones included, so row numbers line up with Smartsheet's: its
        // Predecessors column refers to row numbers, not to the ID column.
        // The ID (usually an auto-number such as MSA-0101) is kept on each
        // activity the row becomes, for the export back to Smartsheet.
        const parsed = brSsParsePaste(d.querySelector('#brb-paste').value, d.querySelector('#brb-first').value);
        if (parsed.error) return fail(parsed.error);
        brBulk.first = parsed.first;
        brBulk.sheet = parsed;
        const pos = {};
        parsed.rows.filter(s => s.assets.length && s.task && s.row !== null).forEach(s => {
            pos[s.row] = [];
            s.assets.forEach(asset => {
                const finish = s.finishOk && s.finishDate >= s.startDate ? s.finishDate : brSsFinishFrom(s.startDate, s.days);
                rows.push({ srcIndex: s.row, sheetRef: s.id, wbs: s.wbs, asset, activity: s.task, duration: s.days, durationRaw: s.durationRaw, area: areaOf(asset), contractor: s.assigned, notes: s.notes, start: s.startDate.toISOString(), finish: finish.toISOString(), predsRaw: s.predsRaw, predSrcIndices: s.predRows });
                pos[s.row].push(rows.length - 1);
            });
        });
        if (!rows.length) return fail('No rows could be read. Each row needs at least an ID, an Activity and an Asset.');
        const noFinish = parsed.rows.filter(s => s.assets.length && s.task && !s.finishOk).length;
        if (noFinish) brToast(`${noFinish} row${noFinish === 1 ? ' has' : 's have'} no Finish Date that could be read; ${noFinish === 1 ? 'its' : 'their'} Duration was used instead.`, 6000);
        rows.forEach(r => {
            r.predLinkIndices = [...new Set(r.predSrcIndices.flatMap(si => pos[si] || []))];
            // Predecessors outside this paste (or rows without an asset) can't be linked.
            r.predMissing = r.predSrcIndices.filter(si => !pos[si]);
        });
    }
    brBulk.rows = rows;
    brRenderBulk();
}
function brBulkRemove(i) {
    brBulk.rows.splice(i, 1);
    // Re-point the links of the rows after the removed one.
    const fix = j => j === i ? null : j > i ? j - 1 : j;
    brBulk.rows.forEach(r => {
        if (r.predLinkIndices) r.predLinkIndices = r.predLinkIndices.map(fix).filter(j => j !== null);
        if (r.predLinkIndex !== undefined && r.predLinkIndex !== null) r.predLinkIndex = fix(r.predLinkIndex);
    });
    brRenderBulk();
}
async function brBulkCommit() {
    const el = brEl();
    if (!el || !brBulk.rows.length) return;
    const btn = document.querySelector('#br-bulk [data-brb="commit"]');
    if (btn) { btn.disabled = true; btn.textContent = 'Adding…'; }
    el.bulkPreviewMode = brBulk.mode;
    el.bulkPreviewRows = brBulk.rows.map(r => Object.assign({}, r, { forceCreateAsset: !!brBulk.create['asset:' + r.asset], forceCreateActivity: !!brBulk.create['activity:' + r.activity] }));
    try {
        await el.commitBulkAdd();
        // The sheet's rows, in order, for the export back to Smartsheet.
        if (brBulk.mode === 'sheet' && brBulk.sheet && !brBulk.sheet.saved && typeof brSsSaveImport === 'function') {
            brBulk.sheet.saved = await brSsSaveImport(el, brBulk.sheet);
        }
    } catch (e) {
        console.error('Bulk add failed', e);
        brToast('Adding failed. Check your connection and try again.', 5000);
    }
    const left = el.bulkPreviewRows || [];
    brSync();
    if (left.length) { brBulk.rows = left.map(r => Object.assign({}, r)); brRenderBulk(); }
    else schedCloseDrawer();
}

// ---------- Optimize ----------
async function brOptimize() {
    const el = brEl();
    if (!el || !brUI.edit) return;
    const before = new Map(el.DATA.items.map(i => [i.id, i.start_ts]));
    const report = el.renderOptimizeReport; el.renderOptimizeReport = () => {}; // its own report window is hidden here
    try { await el.optimizeSchedule(); } finally { el.renderOptimizeReport = report; }
    const moved = el.DATA.items.filter(i => before.has(i.id) && before.get(i.id) !== i.start_ts)
        .map(i => ({ i, from: new Date(before.get(i.id)).getTime(), to: new Date(i.start_ts).getTime() })).sort((a, b) => a.to - b.to);
    brSync();
    if (!moved.length) return;
    const d = schedEnsureDrawer();
    schedDrawerRowId = null;
    d.dataset.brPanel = 'report';
    d.innerHTML = `<div class="al-card lp-drawer-card"><div class="lp-drawer-top"><h2 class="lp-form-h">Optimized</h2><button type="button" class="icon-btn" aria-label="Close" onclick="schedCloseDrawer()">${SCHED_ICON_X}</button></div>
      <p style="margin: 0;">${moved.length} activit${moved.length === 1 ? 'y' : 'ies'} moved to the earliest date their predecessors allow. Nothing is on the Schedule until you publish.</p>
      <div class="view-box" style="max-height: 420px;"><table class="eq-table"><thead><tr><th>Asset</th><th>Activity</th><th>Was</th><th>Now</th><th>Change</th></tr></thead><tbody>
      ${moved.map(m => { const dd = Math.round((m.from - m.to) / BR_DAY); return `<tr><td>${brEsc(m.i.asset_name)}</td><td>${brEsc(m.i.activity_name)}</td><td>${brEsc(brFmt(m.from))}</td><td>${brEsc(brFmt(m.to))}</td><td>${dd > 0 ? dd + ' days earlier' : Math.abs(dd) + ' days later'}</td></tr>`; }).join('')}
      </tbody></table></div><div class="lp-drawer-actions"><button type="button" class="btn btn-primary" onclick="schedCloseDrawer()">Done</button></div></div>`;
    d.hidden = false;
}

// ---------- Drag: move, resize, link ----------
let brDrag = null;
function brSnapStart(ms) {
    const el = brEl();
    const idx = Math.floor(el.dayIndexForDate(new Date(ms)));
    return el.dayIndexToMs(el.nextIncludedDayIndex(idx));
}
document.addEventListener('pointerdown', e => {
    if (!brUI.edit || e.button !== 0) return;
    const bar = e.target.closest && e.target.closest('#br-ds .g-bar');
    if (!bar) return;
    const row = bar.closest('[data-br]');
    const el = brEl();
    if (!row || !el) return;
    const id = row.dataset.br;
    const item = el.DATA.items.find(i => String(i.id) === id);
    if (!item) return;
    const h = e.target.closest('[data-brh]');
    const mode = h ? h.dataset.brh : 'move';
    const track = bar.closest('.g-track').getBoundingClientRect();
    e.preventDefault();
    let group = null;
    if (mode === 'move') {
        if (brUI.multi.has(id) && brUI.multi.size > 1) group = [...brUI.multi];
        else { const chain = el.getDayChainFromDay1(item); if (chain) group = chain.map(c => String(c.id)); }
    }
    brDrag = { id, mode, bar, x0: e.clientX, msPerPx: (brUI._g ? brUI._g.span : BR_DAY) / Math.max(1, track.width), moved: false, group,
        bars: group ? group.map(g => document.querySelector(`#br-ds [data-br="${CSS.escape(g)}"] .g-bar`)).filter(Boolean) : [bar],
        left0: bar.offsetLeft, width0: bar.offsetWidth, line: null };
    bar.setPointerCapture && bar.setPointerCapture(e.pointerId);
    document.body.classList.add('br-dragging');
});
document.addEventListener('pointermove', e => {
    if (!brDrag) return;
    const dx = e.clientX - brDrag.x0;
    if (Math.abs(dx) > 3) brDrag.moved = true;
    if (!brDrag.moved && brDrag.mode !== 'link') return;
    if (brDrag.mode === 'move') brDrag.bars.forEach(b => { b.style.transform = `translateX(${dx}px)`; });
    else if (brDrag.mode === 'r') brDrag.bar.style.width = Math.max(8, brDrag.width0 + dx) + 'px';
    else if (brDrag.mode === 'l') { brDrag.bar.style.transform = `translateX(${dx}px)`; brDrag.bar.style.width = Math.max(8, brDrag.width0 - dx) + 'px'; }
    else if (brDrag.mode === 'link') {
        const r = brDrag.bar.getBoundingClientRect();
        if (!brDrag.line) { brDrag.line = document.createElement('div'); brDrag.line.className = 'br-linkline'; document.body.appendChild(brDrag.line); }
        const x1 = r.right, y1 = r.top + r.height / 2, x2 = e.clientX, y2 = e.clientY;
        const len = Math.hypot(x2 - x1, y2 - y1), ang = Math.atan2(y2 - y1, x2 - x1) * 180 / Math.PI;
        Object.assign(brDrag.line.style, { left: x1 + 'px', top: y1 + 'px', width: len + 'px', transform: `rotate(${ang}deg)` });
        document.querySelectorAll('#br-ds .g-row.br-target').forEach(x => x.classList.remove('br-target'));
        const over = document.elementFromPoint(x2, y2);
        const tr = over && over.closest('#br-ds [data-br]');
        if (tr && tr.dataset.br !== brDrag.id) tr.classList.add('br-target');
    }
});
document.addEventListener('pointerup', async e => {
    if (!brDrag) return;
    const d = brDrag; brDrag = null;
    document.body.classList.remove('br-dragging');
    if (d.line) d.line.remove();
    document.querySelectorAll('#br-ds .g-row.br-target').forEach(x => x.classList.remove('br-target'));
    const el = brEl();
    if (!el) return;
    if (d.mode === 'link') {
        const over = document.elementFromPoint(e.clientX, e.clientY);
        const tr = over && over.closest('#br-ds [data-br]');
        if (tr && tr.dataset.br !== d.id) { brUI._noClick = true; await el.addPredecessorLink(tr.dataset.br, d.id); brSync(); }
        return;
    }
    if (!d.moved) return; // a plain click opens the line
    brUI._noClick = true;
    const dx = e.clientX - d.x0;
    const deltaMs = dx * d.msPerPx;
    const item = el.DATA.items.find(i => String(i.id) === d.id);
    if (!item) return;
    const clampToPreds = it => {
        const preds = (it.predecessor_ids || []).map(p => el.DATA.items.find(i => i.id === p)).filter(Boolean);
        const min = preds.length ? el.minAllowedStartMs(preds) : null;
        if (min !== null && new Date(it.start_ts).getTime() < min) { it.start_ts = new Date(min).toISOString(); return true; }
        return false;
    };
    try {
        if (d.mode === 'move' && d.group) {
            const days = Math.round(deltaMs / BR_DAY);
            let shift = days * BR_DAY;
            const anchor = new Date(item.start_ts).getTime();
            const snapped = brSnapStart(anchor + shift);
            shift += Math.max(0, Math.round((snapped - (anchor + shift)) / BR_DAY)) * BR_DAY;
            const snaps = d.group.map(g => el.DATA.items.find(i => String(i.id) === g)).filter(Boolean).map(i => ({ i, s: new Date(i.start_ts).getTime() }));
            for (const s of snaps) { s.i.start_ts = new Date(s.s + shift).toISOString(); clampToPreds(s.i); await brDbUpdate(el, s.i.id, { start_ts: s.i.start_ts }); }
            for (const s of snaps) await el.enforceDependencies(s.i.id);
            for (const s of snaps) el.markPendingSync(s.i);
        } else {
            const start = new Date(item.start_ts).getTime();
            if (d.mode === 'move') item.start_ts = new Date(brSnapStart(start + Math.round(deltaMs / BR_DAY) * BR_DAY)).toISOString();
            else if (d.mode === 'r') item.duration_hours = Math.max(0.25, el.snapHours(Math.max(1, (Number(item.duration_hours) || 24) + deltaMs / 3600000)));
            else if (d.mode === 'l') {
                const days = Math.round(deltaMs / BR_DAY);
                item.start_ts = new Date(brSnapStart(start + days * BR_DAY)).toISOString();
                item.duration_hours = Math.max(0.25, el.snapHours((Number(item.duration_hours) || 24) - days * 24));
            }
            if (clampToPreds(item)) brToast("Moved to the day after its predecessor; it can't start earlier.");
            await brDbUpdate(el, item.id, { start_ts: item.start_ts, duration_hours: item.duration_hours });
            const parts = item.duration_hours > 24 ? await el.splitItemIntoDays(item) : [item];
            for (const p of parts) { await el.enforceDependencies(p.id); el.markPendingSync(p); }
        }
        el.renderGantt();
        brSync();
    } catch (err) {
        console.error('Moving the activity failed', err);
        brToast('The change could not be saved. Check your connection and try again.', 5000);
        // The bar was already moved on screen; show what's really stored.
        try { await el.reloadAllData(); el.renderGantt(); } catch (e2) { /* keep the screen as is */ }
        brSync();
    }
});
// A drag ends with a click on the row; don't treat it as picking the line.
document.addEventListener('click', e => {
    if (brUI._noClick && e.target.closest && e.target.closest('#br-ds')) { e.stopPropagation(); e.preventDefault(); }
    brUI._noClick = false;
}, true);

// ---------- Milestones: add, edit, remove ----------
const brMf = { key: null, areas: new Set(), lines: new Set(), zones: [], q: '' };
function brMsCanEdit() { const ms = brUI.ms; return !!(ms && ms.canEdit); }
function brOpenMilestone(key) {
    const ms = brUI.ms;
    if (!ms || !brMsCanEdit()) return;
    const m = key ? ms.milestones.find(x => x.key === key) : null;
    brMf.key = m ? m.key : null;
    const sc = (m && m.scope) || null;
    brMf.areas = new Set(sc && sc.areas ? sc.areas : []);
    brMf.lines = new Set(sc && sc.lines ? sc.lines : []);
    brMf.zones = sc && sc.zones ? sc.zones : [];
    brMf.q = '';
    const d = schedEnsureDrawer();
    schedDrawerRowId = null;
    d.dataset.brPanel = 'milestone';
    const others = ms.milestones.filter(x => !m || x.key !== m.key);
    const based = !!(m && m.basedOn);
    const weeks = m && m.offsetDays ? Math.abs(Math.round(m.offsetDays / 7)) : 0;
    const areas = [...new Set(brUI.items.map(x => x.area).filter(Boolean))].sort();
    d.innerHTML = `<form class="al-card lp-drawer-card" id="br-msf" novalidate>
      <div class="lp-drawer-top"><h2 class="lp-form-h">${m ? 'Edit milestone' : 'Add milestone'}</h2><button type="button" class="icon-btn" aria-label="Close" onclick="schedCloseDrawer()">${SCHED_ICON_X}</button></div>
      <div class="lp-form-f"><label class="lp-form-lab" for="brm-name">Name</label><input class="input" id="brm-name" maxlength="60" value="${brEsc(m ? m.name : '')}" placeholder="e.g. FR1" required></div>
      <fieldset class="lp-form-f"><legend class="lp-form-lab">Date</legend>
        <label class="lp-chk"><input type="radio" name="brm-dm" value="date"${based ? '' : ' checked'}> A fixed date</label>
        <input class="input" id="brm-date" type="date" value="${m ? brIso(m.t) : brIso(Date.now() + 14 * BR_DAY)}">
        <label class="lp-chk"><input type="radio" name="brm-dm" value="based"${based ? ' checked' : ''}${others.length ? '' : ' disabled'}> Based on another milestone</label>
        <div class="lp-form-row"><input class="input" id="brm-weeks" type="number" min="0" max="260" step="1" value="${weeks}" aria-label="Weeks" style="max-width: 90px;"><span class="lp-muted" style="align-self: center;">weeks</span>
          <select class="input" id="brm-dir" aria-label="Before or after"><option value="-1"${m && m.offsetDays < 0 ? ' selected' : ''}>before</option><option value="1"${m && m.offsetDays > 0 ? ' selected' : ''}>after</option></select>
          <select class="input" id="brm-base" aria-label="Milestone it is based on">${others.map(o => `<option value="${brEsc(o.key)}"${m && m.basedOn === o.key ? ' selected' : ''}>${brEsc(o.name)}</option>`).join('')}</select></div></fieldset>
      <fieldset class="lp-form-f"><legend class="lp-form-lab">Lines it needs</legend>
        <label class="lp-chk"><input type="radio" name="brm-sm" value="due"${sc ? '' : ' checked'}> Everything due on or before its date</label>
        <label class="lp-chk"><input type="radio" name="brm-sm" value="pick"${sc ? ' checked' : ''}> Chosen areas and lines (always with their predecessors)</label>
        <div id="brm-pick"${sc ? '' : ' hidden'}>
          <span class="lp-form-lab">Areas</span><div class="br-checklist">${areas.map(a => `<label class="lp-chk"><input type="checkbox" data-brmarea value="${brEsc(a)}"${brMf.areas.has(a) ? ' checked' : ''}> ${brEsc(a)}</label>`).join('') || '<span class="lp-muted">No areas.</span>'}</div>
          <span class="lp-form-lab">Lines</span><input class="input" id="brm-q" type="search" placeholder="Search lines"><div class="br-checklist br-tall" id="brm-lines">${brMsLines()}</div>
        </div></fieldset>
      <span class="lp-err" id="brm-err" hidden></span>
      <div class="lp-drawer-actions"><button type="submit" class="btn btn-primary">${m ? 'Save' : 'Add milestone'}</button><button type="button" class="btn btn-outline" onclick="schedCloseDrawer()">Cancel</button>
        ${m ? `<button type="button" class="btn btn-outline br-danger" data-brmrm="${brEsc(m.key)}">Remove</button>` : ''}</div>
      <p class="lp-muted" style="margin: 0;">Every change is kept as a new version; removing a milestone keeps its history.</p>
    </form>`;
    d.hidden = false;
    const f = d.querySelector('#br-msf');
    f.addEventListener('submit', e => { e.preventDefault(); brSaveMilestone(); });
    f.addEventListener('change', e => {
        if (e.target.name === 'brm-sm') f.querySelector('#brm-pick').hidden = e.target.value !== 'pick';
        const a = e.target.closest('[data-brmarea]'); if (a) { if (a.checked) brMf.areas.add(a.value); else brMf.areas.delete(a.value); }
        const l = e.target.closest('[data-brmline]'); if (l) { if (l.checked) brMf.lines.add(l.value); else brMf.lines.delete(l.value); }
    });
    f.querySelector('#brm-q').addEventListener('input', e => { brMf.q = e.target.value; f.querySelector('#brm-lines').innerHTML = brMsLines(); });
    f.addEventListener('click', async e => { const r = e.target.closest('[data-brmrm]'); if (r) { await ms._remove(r.dataset.brmrm); brAfterMilestone(); } });
}
function brMsLines() {
    const q = brMf.q.trim().toLowerCase();
    const seen = new Set();
    return brUI.items.filter(x => x.status !== 'closed').map(x => ({ k: `${x.asset}|||${x.title}`, label: `${x.asset} · ${x.title}`, area: x.area }))
        .filter(o => { if (seen.has(o.k)) return false; seen.add(o.k); return !q || o.label.toLowerCase().includes(q) || brMf.lines.has(o.k); })
        .slice(0, 200).map(o => `<label class="lp-chk"><input type="checkbox" data-brmline value="${brEsc(o.k)}"${brMf.lines.has(o.k) ? ' checked' : ''}> ${brEsc(o.label)}${o.area ? ` <span class="lp-muted">${brEsc(o.area)}</span>` : ''}</label>`).join('') || '<span class="lp-muted">No lines match.</span>';
}
async function brSaveMilestone() {
    const ms = brUI.ms;
    const f = document.getElementById('br-msf');
    if (!ms || !f) return;
    const err = f.querySelector('#brm-err');
    const fail = m => { err.textContent = m; err.hidden = false; };
    const name = f.querySelector('#brm-name').value.trim();
    if (!name) return fail('Give the milestone a name, like FR1.');
    if (ms.milestones.some(x => x.key !== brMf.key && x.name.toLowerCase() === name.toLowerCase())) return fail(`${name} already exists.`);
    const dm = f.querySelector('[name="brm-dm"]:checked').value;
    let due = null, basedOn = null, offset = 0;
    if (dm === 'date') {
        const v = f.querySelector('#brm-date').value;
        if (!v) return fail('Pick a date.');
        due = v;
    } else {
        const base = ms.milestones.find(x => x.key === f.querySelector('#brm-base').value);
        const w = Number(f.querySelector('#brm-weeks').value);
        if (!base) return fail('Pick the milestone it is based on.');
        if (!Number.isInteger(w) || w < 0 || w > 260) return fail('Weeks must be a whole number from 0 to 260.');
        basedOn = base.key; offset = Number(f.querySelector('#brm-dir').value) * w * 7;
        due = brIso(base.t + offset * BR_DAY);
    }
    let scope = null;
    if (f.querySelector('[name="brm-sm"]:checked').value === 'pick') {
        if (!brMf.areas.size && !brMf.lines.size && !brMf.zones.length) return fail('Choose at least one area or line, or use "Everything due on or before its date".');
        scope = { areas: [...brMf.areas].sort(), zones: brMf.zones.slice().sort(), lines: [...brMf.lines].sort() };
    }
    const key = brMf.key || (window.crypto && crypto.randomUUID ? crypto.randomUUID() : 'ms-' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36));
    const btn = f.querySelector('[type="submit"]'); btn.disabled = true; btn.textContent = 'Saving…';
    try {
        await ms._insert({ milestone_key: key, name, due_date: due, based_on: basedOn, offset_days: offset, scope, archived: false });
        brToast(`Milestone ${name} saved.`);
        brUI.endMs = key;
        await brAfterMilestone();
    } catch (e) {
        btn.disabled = false; btn.textContent = brMf.key ? 'Save' : 'Add milestone';
        fail(e.message || 'Saving failed.');
    }
}
async function brAfterMilestone() {
    const ms = brUI.ms;
    try { await ms._loadMilestones(); } catch (e) { /* shown by the list */ }
    schedCloseDrawer();
    brRender();
}

// ---------- The line's Schedule history (as the old planner's panel) ----------
async function brLoadHistory(x) {
    const el = brEl();
    const box = document.getElementById('br-hist');
    if (!el || !box || !el._supabase || !el.LAUNCHPAD_TABLE) { if (box) box.textContent = 'No history available.'; return; }
    const forId = brUI._histFor = x.id;
    let rows, partial = false;
    try {
        const { data, error } = await el._supabase.rpc('lp_schedule_line_history', { p_table: el.LAUNCHPAD_TABLE, p_asset: x.asset || '', p_activity: x.title || '' });
        if (error) throw error;
        rows = data || [];
    } catch (e) {
        partial = true;
        const { data, error } = await el._supabase.from(el.LAUNCHPAD_TABLE).select('*').eq('asset', x.asset || '').eq('activity', x.title || '');
        if (error) { const b = document.getElementById('br-hist'); if (b && brUI._histFor === forId) b.textContent = 'History could not be loaded.'; return; }
        rows = data || [];
    }
    const b = document.getElementById('br-hist');
    if (b && brUI._histFor === forId) b.innerHTML = el.lineHistoryHtml(rows, x.it, partial);
}
