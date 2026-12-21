// The Bridge screen (ArcLab redesign, ARC-532).
//
// Draws the canvas Bridge from the data the existing <bridge-view> element
// already loads (its pull plan items, critical path and milestones), plus
// each line's Result from the Schedule: Schedule | Milestones, stat cards,
// status bar, and Gantt (predecessor links, critical path, a picked line's
// chain), List, Cards and Calendar views. A line opens its panel with its
// open items from the readiness rules.
//
// Editing (edit mode, add/edit/delete, bulk add, import, drag, resize,
// links, optimize, publish, milestones) is in bridge-edit.js and saves
// through the element's own data layer.
//
// Status: Done / In progress / Blocked from the line's Schedule Result;
// otherwise Ready or Blocked from the readiness rules; Failed / Rescheduled
// when a Schedule reschedule replaced the activity (shown greyed, as closed
// work); else Planned. "Closed" also covers Cancelled / N/A results, so the
// totals and filters say "Rescheduled / Cancelled".

const BR_STATE_LABELS = { notStarted: 'Planned', partial: 'Ready', inProgress: 'In progress', success: 'Done', failure: 'Blocked', closed: 'Rescheduled / Cancelled' };
// One activity's status label (ARC-615: a replaced one reads Failed / Rescheduled).
function brStateLabel(x) { return x && x.rescheduled ? 'Failed / Rescheduled' : BR_STATE_LABELS[x && x.status]; }
const BR_STATE_ORDER = ['notStarted', 'partial', 'inProgress', 'success', 'failure', 'closed'];
const BR_DAY = 86400000;
// Phones open on the List; the Gantt needs a wide screen.
const brUI = { key: null, loading: false, items: [], results: {}, crit: {}, ms: null, msOn: false, msErr: '', mode: 'schedule', view: (window.matchMedia && window.matchMedia('(max-width: 768px)').matches ? 'list' : 'gantt'), q: '', status: '', sel: null, cal: null, endMs: null, wpc: 1, req: 'req', error: '', range: 'upcoming' };
const brEsc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const brFmt = ms => ms == null ? '' : schedFmtDate(new Date(ms));
const brDayStart = ms => { const d = new Date(ms); d.setHours(0, 0, 0, 0); return d.getTime(); };

function brHost() { return document.querySelector('#bridge-view-container bridge-view'); }

async function brLoad(force) {
    const key = window.LP_CONFIG && LP_CONFIG.projectKey;
    // The app destroys <bridge-view> when you leave the tab and builds a new
    // one when you come back; the new one must be loaded and hooked, even
    // for the same project.
    const host = brHost();
    const sameEl = !!(host && host === brUI._el && host.isConnected !== false);
    if (!key || brUI.loading || (brUI.key === key && sameEl && !force)) return;
    brUI.loading = true;
    brUI.key = key;
    brUI.error = '';
    brRender();
    try {
        await ensureViewMounted('bridge');
        const el = brHost();
        if (!el) throw new Error('The Bridge did not load');
        await el.whenReady();
        if (el !== brUI._el) {
            // A fresh element starts outside edit mode; match it.
            brUI._el = el;
            brUI.edit = false;
            if (brUI.multi) brUI.multi.clear();
        }
        if (typeof brHook === 'function') brHook(el);
        const raw = (el.DATA && el.DATA.items) || [];
        let cp = null;
        try { cp = el.computeCriticalPath(); } catch (e) { cp = null; }
        brUI.crit = {}; brUI.float = {};
        raw.forEach(it => { const f = cp && cp.floatById ? cp.floatById[it.id] : null; brUI.float[it.id] = f; brUI.crit[it.id] = f !== null && f !== undefined && f <= 0.01; });
        brUI.results = await brLoadResults(raw);
        if (typeof schedReadinessLoad === 'function' && !schedReady.loaded) { try { await schedReadinessLoad(); } catch (e) { /* readiness is optional */ } }
        brUI.items = raw.filter(it => it.start_ts).map(it => brItem(it, el));
        brUI.msOn = !!el._milestones;
        brUI.ms = null;
        brUI.msErr = '';
        if (el._milestones) {
            try {
                await el._milestones.load();
                brUI.ms = el._milestones;
                brUI.msErr = el._milestones.loadError || '';
            } catch (e) { brUI.msErr = 'Milestones could not be loaded.'; }
        }
    } catch (e) {
        console.warn('The Bridge could not be loaded', e);
        brUI.error = 'The pull plan could not be loaded. Check your connection and refresh.';
    } finally {
        brUI.loading = false;
        brRender();
    }
}

// Each line's Schedule Result and Status (read-only).
async function brLoadResults(items) {
    const out = {};
    if (typeof _supabase === 'undefined') return out;
    const ids = [...new Set(items.map(it => Number(it.launchpad_id)).filter(Number.isFinite))];
    for (let i = 0; i < ids.length; i += 300) {
        const { data, error } = await _supabase.from(T('BackEndData')).select('id, result, status').in('id', ids.slice(i, i + 300));
        if (error) { console.warn('Schedule results for The Bridge could not be loaded', error); break; }
        (data || []).forEach(r => { out[String(r.id)] = { result: r.result || '', status: r.status || '' }; });
    }
    return out;
}

function brItem(it, el) {
    const start = new Date(it.start_ts).getTime();
    const hours = parseFloat(it.duration_hours) || 24;
    const span = Math.max(1, Math.ceil(hours / 24));
    const end = brDayStart(start) + (span - 1) * BR_DAY;
    const area = (it.area || (el.ASSET_TO_AREA_MAP || {})[it.asset_name] || '').trim();
    const res = brUI.results[String(it.launchpad_id)] || { result: '', status: '' };
    const statusText = String(res.status || '').replace(/<[^>]*>/g, ' ');
    let status;
    let ready = null;
    if (it.superseded_by) status = 'closed';
    else {
        const st = res.result || /in progress/i.test(statusText) ? schedStateFrom(res.result, statusText) : 'notStarted';
        if (st === 'success' || st === 'inProgress') status = st;
        else if (st === 'failure') status = 'failure';
        else if (st === 'partial') status = 'inProgress';
        else if (st === 'closed') status = 'closed';
        else {
            ready = typeof schedReadinessForLine === 'function' ? schedReadinessForLine({ activity: it.activity_name, asset: it.asset_name }) : null;
            // No rule, or the asset isn't in CxAlloy: Ready (as the Schedule).
            // Marked Complete by the rules (ARC-678): Done.
            status = typeof schedLineIsReady === 'function' && schedReady.loaded ? (typeof schedLineIsComplete === 'function' && schedLineIsComplete(ready) ? 'success' : schedLineIsReady(ready) ? 'partial' : 'failure') : 'notStarted';
        }
    }
    return {
        id: String(it.id), it, launchpadId: it.launchpad_id ? String(it.launchpad_id) : null,
        asset: it.asset_name || '', title: it.activity_name || '', contractor: it.contractor_name || '', area,
        start: brDayStart(start), end, hours, preds: (it.predecessor_ids || []).map(String), notes: it.notes || '',
        critical: !!brUI.crit[it.id], status, rescheduled: !!it.superseded_by, ready, result: res.result || ''
    };
}

// Milestones each line is required for (empty until milestones load).
function brFeeds(id) {
    if (!brUI.ms || brUI.msErr) return [];
    try { return (brUI.ms.feedsOf(id) || []).map(k => k.name); } catch (e) { return []; }
}

const BR_COLS = [
    ['title', 'Activity', x => x.title], ['asset', 'Asset', x => x.asset], ['contractor', 'Contractor', x => x.contractor],
    ['area', 'Area', x => x.area], ['critical', 'Critical path', x => x.critical ? 'On the critical path' : 'Not on the critical path'],
    ['feeds', 'Required for', x => brFeeds(x.id).join(', ') || 'No milestone']
];
// Timeline range (Filters panel): the dates the Gantt shows; lines outside
// it are left out of every view. The default is this week onwards; earlier
// lines are one pick away (Whole plan or Custom).
const BR_RANGE_DEFAULT = 'upcoming';
const BR_RANGES = [['upcoming', 'From this week on'], ['all', 'Whole plan'], ['2w', 'Next 2 weeks'], ['6w', 'Next 6 weeks'], ['3m', 'Next 3 months'], ['custom', 'Custom']];
function brRange() {
    const r = brUI.range || BR_RANGE_DEFAULT;
    if (r === 'all') return null;
    const today = brDayStart(Date.now());
    if (r === 'upcoming') return { lo: brDayStart(today - ((new Date(today).getDay() + 6) % 7) * BR_DAY), hi: Infinity };
    if (r === 'custom') {
        const lo = brUI.rFrom ? new Date(brUI.rFrom + 'T00:00').getTime() : today;
        const hi = brUI.rTo ? new Date(brUI.rTo + 'T00:00').getTime() : today + 27 * BR_DAY;
        return hi >= lo ? { lo, hi } : null;
    }
    return { lo: today, hi: today + ({ '2w': 13, '6w': 41, '3m': 90 }[r]) * BR_DAY };
}
function brFiltered() {
    const q = brUI.q.trim().toLowerCase();
    brUI.cf = brUI.cf || {};
    const rg = brRange();
    return brUI.items.filter(x => (!brUI.status || x.status === brUI.status) && lpColPass(BR_COLS, brUI.cf, x) &&
        (!brUI.critOnly || x.critical) && (!rg || (x.end >= rg.lo && x.start <= rg.hi)) &&
        (!q || [x.asset, x.title, x.contractor, x.area, x.notes, brStateLabel(x)].some(v => String(v || '').toLowerCase().includes(q))))
        .sort((a, b) => a.start - b.start || a.asset.localeCompare(b.asset));
}

function brBadge(x, size) {
    const label = brStateLabel(x);
    if (!(window.ArcLab && ArcLab.createStatusBadge)) return brEsc(label);
    return ArcLab.createStatusBadge(x.status, { label, size: size || 'compact' }).outerHTML;
}

function brChip(x) {
    if (x.ready && !x.ready.noMatch && x.ready.items.length) return `<span class="br-open-chip">${x.ready.items.length} open</span>`;
    return '';
}

// The picked line's chain: everything it waits on and everything that waits on it.
function brChain(sel) {
    const byId = new Map(brUI.items.map(x => [x.id, x]));
    const keep = new Set([sel.id]);
    const up = x => x.preds.forEach(p => { if (!keep.has(p) && byId.has(p)) { keep.add(p); up(byId.get(p)); } });
    const down = id => brUI.items.forEach(x => { if (x.preds.includes(id) && !keep.has(x.id)) { keep.add(x.id); down(x.id); } });
    up(sel); down(sel.id);
    return keep;
}

// Redrawing The Bridge replaces its HTML, which used to send the page and
// the Gantt back to the top-left each time an activity was picked (ARC-616).
// Note where everything was scrolled, and what had focus, and put it back.
function brKeepScroll(box) {
    const outer = [];
    for (let e = box.parentElement; e; e = e.parentElement) if (e.scrollTop || e.scrollLeft) outer.push([e, e.scrollTop, e.scrollLeft]);
    const se = document.scrollingElement;
    if (se && !outer.some(o => o[0] === se)) outer.push([se, se.scrollTop, se.scrollLeft]);
    const SEL = '.br-view > div, .br-view .kanban';
    const inner = [...box.querySelectorAll(SEL)].map(e => [e.scrollTop, e.scrollLeft]);
    const a = document.activeElement;
    const focus = a && box.contains(a) ? (a.dataset && a.dataset.br ? `[data-br="${CSS.escape(a.dataset.br)}"]` : a.id ? '#' + CSS.escape(a.id) : null) : null;
    return () => {
        [...box.querySelectorAll(SEL)].forEach((e, i) => { if (inner[i]) { e.scrollTop = inner[i][0]; e.scrollLeft = inner[i][1]; } });
        outer.forEach(([e, t, l]) => { e.scrollTop = t; e.scrollLeft = l; });
        const f = focus && box.querySelector(focus);
        if (f && f.focus) { try { f.focus({ preventScroll: true }); } catch (err) { /* focus is a nicety */ } }
    };
}

function brRender() {
    const box = document.getElementById('br-ds');
    if (!box) return;
    const restore = brKeepScroll(box);
    try { brRenderBox(box); } finally { restore(); }
}

function brRenderBox(box) {
    if (brUI.loading && !brUI.items.length) { box.innerHTML = '<div class="lp-empty">Loading the pull plan…</div>'; return; }
    if (brUI.error) { box.innerHTML = `<div class="lp-empty">${brEsc(brUI.error)}</div>`; return; }
    const all = brUI.items;
    const by = {}; all.forEach(x => { by[x.status] = (by[x.status] || 0) + 1; });
    const n = k => by[k] || 0;
    const donePct = all.length ? Math.round(n('success') / all.length * 100) : 0;
    const modes = [['schedule', 'Schedule'], ['milestones', 'Milestones']];
    // The Schedule / Milestones switch only shows when milestones are turned
    // on for the project (Settings, The Bridge); otherwise there is nothing
    // to switch to (product owner, 2026-12-01).
    if (!brUI.msOn && brUI.mode === 'milestones') brUI.mode = 'schedule';
    const hint = brUI.mode === 'schedule' ? 'Pick a line to dim everything outside its chain of predecessors.'
        : brUI.msOn ? 'Pick an end milestone to see the lines it needs and how ready they are.'
        : '';
    const head = `
      <div class="br-modes">
        <div class="banner" role="note"><svg width="18" height="18" viewBox="0 0 16 16" fill="none" aria-hidden="true" style="flex: none; margin-top: 2px;"><circle cx="8" cy="8" r="6.5" stroke="currentColor" stroke-width="1.5"/><path d="M8 7.2v4M8 4.8v.01" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg><span>${brEsc(hint)}</span></div>
      </div>`;
    const modeSeg = !brUI.msOn ? '' : `<div class="seg" role="group" aria-label="Bridge view">${modes.map(m => `<button type="button" class="seg-btn${brUI.mode === m[0] ? ' on' : ''}" aria-pressed="${brUI.mode === m[0]}" data-brmode="${m[0]}">${m[1]}</button>`).join('')}</div>`;
    const stats = `<div class="stats-grid">${[['Activities in plan', all.length, '', ''], ['Ready to start', n('partial'), '', ''], ['Blocked', n('failure'), '', ''], ['Done', donePct, '%', 'of the pull plan']].map(s => `<div class="al-card al-stat"><div class="al-stat__label">${s[0]}</div><div class="al-stat__value">${s[1]}${s[2] ? `<span class="al-stat__unit">${s[2]}</span>` : ''}</div>${s[3] ? `<div class="al-stat__source">${s[3]}</div>` : ''}</div>`).join('')}</div>`;
    if (brUI.mode === 'milestones') {
        box.innerHTML = head + stats + `<div class="filter-dock"><div class="lp-tb-row">${modeSeg}</div></div>` + brMilestonesHtml();
        brWire(box);
        return;
    }
    const list = brFiltered();
    brUI.cf = brUI.cf || {};
    const nF = (brUI.status ? 1 : 0) + lpColCount(brUI.cf) + (brUI.critOnly ? 1 : 0) + (brUI.range && brUI.range !== BR_RANGE_DEFAULT ? 1 : 0);
    const views = [['gantt', 'Gantt', '<path d="M2 4h6M5 8h7M8 12h6" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>'], ['list', 'List', '<path d="M5 4h9M5 8h9M5 12h9M2 4h.01M2 8h.01M2 12h.01" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>'], ['card', 'Cards', '<rect x="2" y="2" width="5" height="5" rx="1" stroke="currentColor" stroke-width="1.5"/><rect x="9" y="2" width="5" height="5" rx="1" stroke="currentColor" stroke-width="1.5"/><rect x="2" y="9" width="5" height="5" rx="1" stroke="currentColor" stroke-width="1.5"/><rect x="9" y="9" width="5" height="5" rx="1" stroke="currentColor" stroke-width="1.5"/>'], ['calendar', 'Calendar', '<rect x="2" y="3" width="12" height="11" rx="1.5" stroke="currentColor" stroke-width="1.5"/><path d="M2 6.5h12M5.5 1.5v3M10.5 1.5v3" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>']];
    box.innerHTML = head + stats + `
      <div class="lp-dist">
        <div class="lp-dist-bar" role="img" aria-label="Status breakdown">${BR_STATE_ORDER.filter(k => n(k)).map(k => `<span class="tone-${k}" style="width: ${(n(k) / Math.max(1, all.length) * 100).toFixed(2)}%;" title="${BR_STATE_LABELS[k]}: ${n(k)}"></span>`).join('')}</div>
        <div class="lp-dist-legend">${BR_STATE_ORDER.map(k => `<span><span class="dot tone-${k}"></span>${BR_STATE_LABELS[k]} <strong>${n(k)}</strong></span>`).join('')}</div>
      </div>
      <div class="filter-dock">
        <div class="lp-tb-row">
          <div class="seg" role="group" aria-label="View">${views.map(v => `<button type="button" class="seg-btn${brUI.view === v[0] ? ' on' : ''}" aria-pressed="${brUI.view === v[0]}" data-brview="${v[0]}"><svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">${v[2]}</svg>${v[1]}</button>`).join('')}</div>
          <div style="flex: 1 1 220px; max-width: 360px;"><label for="br-search" class="lp-sr">Search the pull plan</label><input id="br-search" class="input" type="search" placeholder="Search" value="${brEsc(brUI.q)}"></div>
          ${lpFilterButton('br', nF, brUI.filtersOpen)}
          ${typeof brEditToggleHtml === 'function' ? brEditToggleHtml() : ''}
          ${modeSeg}
          <span class="lp-muted lp-count">${list.length} of ${all.length} activities</span>
        </div>
        ${brUI.filtersOpen ? lpFilterPanel('br', `<label class="fl"><span class="lbl">Status</span><select id="br-status" class="input" style="width: auto; min-width: 180px;"><option value="">All statuses (${all.length})</option>${BR_STATE_ORDER.filter(k => n(k)).map(k => `<option value="${k}"${brUI.status === k ? ' selected' : ''}>${BR_STATE_LABELS[k]} (${n(k)})</option>`).join('')}</select></label>` +
            `<label class="fl"><span class="lbl">Timeline</span><select id="br-range" class="input" style="width: auto; min-width: 160px;">${BR_RANGES.map(r => `<option value="${r[0]}"${(brUI.range || BR_RANGE_DEFAULT) === r[0] ? ' selected' : ''}>${r[1]}</option>`).join('')}</select></label>` +
            (brUI.range === 'custom' ? `<label class="fl"><span class="lbl">From</span><input type="date" id="br-rfrom" class="input" value="${brEsc(brUI.rFrom || '')}"></label><label class="fl"><span class="lbl">To</span><input type="date" id="br-rto" class="input" value="${brEsc(brUI.rTo || '')}"></label>` : '') +
            `<label class="lp-chk fl" style="align-self: center;"><input type="checkbox" id="br-crit"${brUI.critOnly ? ' checked' : ''}> Critical path only</label>` +
            lpColFields('br', BR_COLS, all, brUI.cf), nF, `${list.length} of ${all.length} activities`) : ''}
      </div>
      ${typeof brEditBarHtml === 'function' ? brEditBarHtml() : ''}
      <div class="br-view">${!all.length ? `<div class="lp-empty">No activities in the pull plan yet.${typeof brCanEdit === 'function' && brCanEdit() ? ' <button type="button" class="btn btn-primary" data-bre="add" style="margin-left: 8px;">Add activity</button>' : ''}</div>` : list.length ? brViewHtml(list) : '<div class="lp-empty">Nothing matches this search or filter.</div>'}</div>`;
    brWire(box);
    if (brUI.view === 'gantt') brCheckTrack();
}

function brViewHtml(list) {
    if (brUI.view === 'list') {
        return `<div class="view-box br-list"><table class="eq-table"><thead><tr><th>Asset</th><th>Activity</th><th>Contractor</th><th>Start</th><th>Finish</th><th>Status</th><th>Required for</th></tr></thead><tbody>${list.map(x => `
          <tr data-br="${brEsc(x.id)}"${brUI.sel === x.id ? ' class="sel"' : ''}><td class="br-c-asset"><span class="ref-pill">${brEsc(x.asset || '—')}</span></td><td class="br-c-title">${brEsc(x.title)}${x.critical ? ' <span class="br-crit" title="On the critical path">Critical</span>' : ''}</td><td class="br-c-who">${brEsc(x.contractor)}</td><td class="br-c-start">${brEsc(brFmt(x.start))}</td><td class="br-c-end"${brFmt(x.end) === brFmt(x.start) ? ' data-same="1"' : ''}>${brEsc(brFmt(x.end))}</td><td class="br-c-st"><span class="br-st">${brBadge(x)}${brChip(x)}</span></td><td class="br-c-feeds">${brEsc(brFeeds(x.id).join(', '))}</td></tr>`).join('')}</tbody></table></div>`;
    }
    if (brUI.view === 'card') {
        const g = {}; BR_STATE_ORDER.forEach(k => { g[k] = []; });
        list.forEach(x => g[x.status].push(x));
        return `<div style="overflow-x: auto; padding-bottom: 4px;"><div class="kanban">${BR_STATE_ORDER.map(k => `
          <section class="kcol" aria-label="${BR_STATE_LABELS[k]}"><div class="kcol-head"><span class="dot tone-${k}"></span><h3>${BR_STATE_LABELS[k]}</h3><span class="kcol-n">${g[k].length}</span></div>
            <div class="kcol-body">${g[k].length ? g[k].slice(0, 200).map(x => `
              <div class="cardwrap${brUI.sel === x.id ? ' sel' : ''}"><div class="al-card"><button type="button" class="rec" data-br="${brEsc(x.id)}">
                <span class="rec-top"><span class="ref-pill">${brEsc(x.asset || '—')}</span>${brBadge(x)}</span>
                <span class="rec-t"><span class="rec-title">${brEsc(x.title)}</span><span class="rec-sub">${brEsc(x.area)}</span></span>
                ${brChip(x)}
                <span class="rec-meta">${[['Contractor', x.contractor], ['Dates', brFmt(x.start) + (x.end !== x.start ? ' – ' + brFmt(x.end) : '')], ['Required for', brFeeds(x.id).join(', ')]].filter(m => m[1]).map(m => `<span><span>${m[0]}</span><span>${brEsc(m[1])}</span></span>`).join('')}</span>
              </button></div></div>`).join('') : '<span class="kcol-empty">Nothing here.</span>'}${g[k].length > 200 ? `<span class="kcol-empty">and ${g[k].length - 200} more · narrow the search</span>` : ''}</div>
          </section>`).join('')}</div></div>`;
    }
    if (brUI.view === 'calendar') {
        if (!brUI.cal) { const t = new Date(); brUI.cal = new Date(t.getFullYear(), t.getMonth(), 1); }
        const first = brUI.cal;
        const start = new Date(first); start.setDate(1 - first.getDay());
        const byDay = {};
        list.forEach(x => { const k = schedDayKey(new Date(x.start)); (byDay[k] = byDay[k] || []).push(x); });
        const today = schedDayKey(new Date());
        let cells = '';
        for (let i = 0; i < 42; i++) {
            const d = new Date(start); d.setDate(start.getDate() + i);
            if (i === 35 && d.getMonth() !== first.getMonth()) break;
            const k = schedDayKey(d); const ev = byDay[k] || [];
            cells += `<div class="cal-day${d.getMonth() !== first.getMonth() ? ' out' : ''}${k === today ? ' today' : ''}"><span class="cal-num">${d.getDate()}</span>
              ${ev.slice(0, 3).map(x => `<button type="button" class="cal-ev${brUI.sel === x.id ? ' sel' : ''}" data-br="${brEsc(x.id)}" title="${brEsc(`${x.asset} · ${x.title} · ${brStateLabel(x)}`)}"><span class="dot tone-${x.status}"></span><span class="t">${brEsc(x.asset)} · ${brEsc(x.title)}</span></button>`).join('')}
              ${ev.length > 3 ? `<span class="cal-more">+${ev.length - 3} more</span>` : ''}</div>`;
        }
        return `<div class="view-box lp-cal"><div class="lp-cal-head"><h2>${brEsc(first.toLocaleDateString(undefined, { month: 'long', year: 'numeric' }))}</h2>
            <button type="button" class="icon-btn" aria-label="Previous month" data-brcal="-1">‹</button><button type="button" class="icon-btn" aria-label="Next month" data-brcal="1">›</button>
            <button type="button" class="btn btn-outline" style="min-height: 36px;" data-brcal="0">Today</button><span class="lp-muted" style="margin-left: auto;">Placed by start date</span></div>
          <div class="lp-cal-dow">${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(x => `<span class="lbl">${x}</span>`).join('')}</div><div class="lp-cal-grid">${cells}</div></div>`;
    }
    return brGanttHtml(list);
}

// Date labels along the Gantt, spaced to the room the timeline has (product
// owner, 2026-12-02: weekly labels on a long plan ran into each other).
// Every 1, 2 or 4 weeks (Mondays), or for long plans every 1, 2, 3 or 6
// months (the 1st, with the year on January and on the first label).
const BR_TICK_PX = 72; // room one label needs, in pixels
// The timeline's width: measured from the drawn Gantt when there is one,
// else estimated (brRender redraws once if the estimate was well off).
function brTrackWidth() {
    const drawn = document.querySelector('#br-ds .g-ticks');
    if (drawn && drawn.clientWidth) return drawn.clientWidth;
    const box = document.getElementById('br-ds');
    return Math.max(160, (box && box.clientWidth ? box.clientWidth : 1200) - 330);
}
function brTicks(lo, hi) {
    const track = brUI._trackW = brTrackWidth();
    const fits = n => n * BR_TICK_PX <= track;
    const weeks = Math.ceil((hi - lo) / (7 * BR_DAY));
    const step = [1, 2, 4].find(w => fits(Math.ceil(weeks / w)));
    const out = [];
    if (step) {
        for (let v = lo; v < hi; v += step * 7 * BR_DAY) out.push({ v, label: brFmt(v) });
        return out;
    }
    const start = new Date(lo); start.setDate(1); start.setHours(0, 0, 0, 0);
    if (start.getTime() < lo) start.setMonth(start.getMonth() + 1);
    const months = Math.max(1, Math.ceil((hi - start.getTime()) / (30.44 * BR_DAY)));
    const mStep = [1, 2, 3, 6].find(m => fits(Math.ceil(months / m))) || 12;
    const d = new Date(start);
    if (mStep > 1) d.setMonth(Math.ceil(d.getMonth() / mStep) * mStep);
    while (d.getTime() < hi) {
        const v = d.getTime();
        out.push({ v, label: d.toLocaleDateString(undefined, (d.getMonth() === 0 || !out.length) ? { month: 'short', year: 'numeric' } : { month: 'short' }) });
        d.setMonth(d.getMonth() + mStep);
    }
    return out;
}
// Redraw the labels when the window is resized.
let _brResizeT = null;
window.addEventListener('resize', () => {
    clearTimeout(_brResizeT);
    _brResizeT = setTimeout(() => { if (window.__currentView === 'bridge' && brUI.view === 'gantt' && typeof brRender === 'function') brRender(); }, 200);
});

function brCheckTrack() {
    const drawn = document.querySelector('#br-ds .g-ticks');
    if (!drawn || !drawn.clientWidth || brUI._trackFix) return;
    if (Math.abs(drawn.clientWidth - (brUI._trackW || 0)) > drawn.clientWidth * 0.15) {
        brUI._trackFix = true;
        try { brRender(); } finally { brUI._trackFix = false; }
    }
}

// The Gantt's window.
// Days (the default): one whole month at a time, the 1st to the last day,
// every day on the axis, changed with the arrows either side of it. Opens on
// the current month; the arrows go from the plan's first month to its last
// (product owner, 2026-12-07). Weeks: today to the end of the plan (or to
// the end of the Timeline filter), labelled by week (ARC-617).
// brUI.gMonth is the month shown, counted from the current month (0).
function brGanttMonths() {
    const t = new Date();
    const cur = new Date(t.getFullYear(), t.getMonth(), 1);
    const off = ms => { const d = new Date(ms); return (d.getFullYear() - cur.getFullYear()) * 12 + d.getMonth() - cur.getMonth(); };
    const starts = brUI.items.map(x => x.start), ends = brUI.items.map(x => x.end);
    return { cur, min: Math.min(0, ...starts.map(off)), max: Math.max(0, ...ends.map(off)) };
}
function brGanttWindow(ms) {
    const today = brDayStart(Date.now());
    if ((brUI.gScale || 'day') === 'day') {
        const M = brGanttMonths();
        brUI.gMonth = Math.max(M.min, Math.min(M.max, brUI.gMonth || 0));
        const m = new Date(M.cur.getFullYear(), M.cur.getMonth() + brUI.gMonth, 1);
        return { day: true, lo: m.getTime(), hi: new Date(m.getFullYear(), m.getMonth() + 1, 1).getTime(), month: m, first: brUI.gMonth <= M.min, last: brUI.gMonth >= M.max };
    }
    const rg = brRange();
    const lo = Math.max(today, rg ? rg.lo : today);
    const later = ms.filter(m => m.t >= today);
    const fixedEnd = rg && isFinite(rg.hi);
    let hi = fixedEnd ? rg.hi + BR_DAY : Math.max(lo + 28 * BR_DAY, ...brUI.items.map(x => x.end + BR_DAY), ...later.map(m => m.t + BR_DAY));
    if (!fixedEnd && later.some(m => m.t > hi - 4 * BR_DAY)) hi += 7 * BR_DAY; // room for the last milestone's label
    return { day: false, lo, hi: Math.max(hi, lo + BR_DAY) };
}
function brGanttNavHtml(W, shown) {
    const scale = `<div class="seg" role="group" aria-label="Timeline scale">${[['day', 'Days'], ['week', 'Weeks']].map(s => `<button type="button" class="seg-btn${(W.day ? 'day' : 'week') === s[0] ? ' on' : ''}" aria-pressed="${(W.day ? 'day' : 'week') === s[0]}" data-brscale="${s[0]}">${s[1]}</button>`).join('')}</div>`;
    const md = ms => { const d = new Date(ms); return `${d.getMonth() + 1}/${d.getDate()}`; };
    const count = `<span class="lp-muted br-grange">${shown} ${shown === 1 ? 'activity' : 'activities'}</span>`;
    if (!W.day) return `<div class="br-gnav">${scale}<span class="br-gmonth-box"><span class="br-gmonth-name">${brEsc(brFmt(W.lo))} – ${brEsc(brFmt(W.hi - BR_DAY))}</span></span>${count}</div>`;
    const monthName = W.month.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
    return `<div class="br-gnav">${scale}
        <span class="br-gmonth-box" role="group" aria-label="Month">
          <button type="button" class="icon-btn" aria-label="Previous month" data-brgm="-1"${W.first ? ' disabled' : ''}>‹</button>
          <span class="br-gmonth-name" aria-live="polite"><strong>${brEsc(monthName)}</strong><span class="lp-muted">${md(W.lo)} – ${md(W.hi - BR_DAY)}</span></span>
          <button type="button" class="icon-btn" aria-label="Next month" data-brgm="1"${W.last ? ' disabled' : ''}>›</button>
        </span>${count}</div>`;
}

// A new month or scale starts at the top-left of the Gantt.
function brGanttToStart() { const g = document.querySelector('#br-ds .br-gantt'); if (g) { g.scrollTop = 0; g.scrollLeft = 0; } }

function brGanttHtml(list) {
    const allMs = brUI.ms && !brUI.msErr ? brUI.ms.milestones || [] : [];
    const W = brGanttWindow(allMs);
    const lo = W.lo, hi = W.hi;
    const ms = allMs.filter(m => m.t >= lo && m.t < hi);
    list = list.filter(x => x.end + BR_DAY > lo && x.start < hi);
    const nav = brGanttNavHtml(W, list.length);
    if (!list.length) return `<div class="view-box lp-gantt br-gantt">${nav}<div class="lp-empty">Nothing planned ${W.day ? 'in this month' : 'from today on'}${brUI.items.length ? '' : ' yet'}.</div></div>`;
    const span = Math.max(BR_DAY, hi - lo);
    brUI._g = { lo, span };
    const pctN = v => Math.max(0, Math.min(1, (v - lo) / span)) * 100;
    const pct = v => pctN(v).toFixed(2) + '%';
    const tickRoomPct = (BR_TICK_PX - 12) / Math.max(1, brUI._trackW || 1000) * 100;
    const todayMs = brDayStart(Date.now());
    // Days: every day of the window on the axis (date, and the weekday).
    const dayTicks = [];
    if (W.day) for (const d = new Date(lo); d.getTime() < hi; d.setDate(d.getDate() + 1)) {
        const v = d.getTime(), wd = d.getDay();
        dayTicks.push(`<span class="g-dtick${wd === 0 || wd === 6 ? ' we' : ''}${v === todayMs ? ' today' : ''}" style="left: ${pct(v)}; width: ${(BR_DAY / span * 100).toFixed(3)}%;" title="${brEsc(brFmt(v))}"><span class="g-dnum">${d.getDate()}</span><span class="g-dwk">${'SMTWTFS'[wd]}</span></span>`);
    }
    const ticks = W.day ? dayTicks : brTicks(lo, hi).filter(t => pctN(t.v) <= 100 - tickRoomPct).map(t => `<span class="lbl g-tick" style="left: ${pct(t.v)};">${brEsc(t.label)}</span>`);
    const showToday = todayMs >= lo && todayMs <= hi;
    const msMarks = ms.map(m => ({ name: m.name, date: brFmt(m.t), left: pct(m.t + BR_DAY / 2), at: pctN(m.t + BR_DAY / 2) }));
    // Labels that would run into each other go on separate lines.
    const trackW = Math.max(1, brUI._trackW || 1000);
    const lanes = [];
    msMarks.slice().sort((a, b) => a.at - b.at).forEach(m => {
        const w = ((String(m.name).length + String(m.date).length) * 7 + 34) / trackW * 100;
        m.flip = m.at + w > 100;
        const from = m.flip ? m.at - w : m.at, to = m.flip ? m.at : m.at + w;
        let lane = lanes.findIndex(end => end < from);
        if (lane < 0) { lane = lanes.length; lanes.push(to); } else lanes[lane] = to;
        m.lane = lane;
    });
    const msRowH = Math.max(40, lanes.length * 24 + 16);
    const sel = brUI.sel ? brUI.items.find(x => x.id === brUI.sel) : null;
    const chain = sel ? brChain(sel) : null;
    const RH = 48;
    const rows = list.map(x => { const left = pctN(Math.max(x.start, lo)); return { x, left, width: Math.max(pctN(Math.min(x.end + BR_DAY, hi)) - left, 0.8) }; });
    const idx = new Map(rows.map((r, i) => [r.x.id, i]));
    const links = []; const arrows = [];
    const f2 = v => Number(v.toFixed(2));
    rows.forEach((g, j) => g.x.preds.forEach(pid => {
        const i = idx.get(pid); if (i === undefined) return;
        const p = rows[i];
        const x1 = f2(p.left + p.width); const x2 = f2(g.left); const y1 = i * RH + 24; const y2 = j * RH + 24;
        const hot = sel && (p.x.id === sel.id || g.x.id === sel.id);
        const crit = p.x.critical && g.x.critical;
        const mid = f2(x1 + 0.6);
        const d = x2 - x1 > 1.2 ? `M ${x1} ${y1} H ${mid} V ${y2} H ${f2(x2 - 0.25)}` : `M ${x1} ${y1} H ${mid} V ${y1 + (y2 > y1 ? 20 : -20)} H ${f2(x2 - 0.6)} V ${y2} H ${f2(x2 - 0.25)}`;
        const cls = (crit ? ' crit' : '') + (hot ? ' hot' : '') + (sel && !hot ? ' faint' : '');
        links.push(`<path class="g-link${cls}" d="${d}" fill="none" vector-effect="non-scaling-stroke"></path>` +
            (brUI.edit ? `<path class="g-link-hit" data-brlink="${brEsc(g.x.id)}|${brEsc(p.x.id)}" d="${d}" fill="none" vector-effect="non-scaling-stroke"><title>${brEsc(`${p.x.asset} ${p.x.title} → ${g.x.asset} ${g.x.title}: click to remove`)}</title></path>` : ''));
        arrows.push(`<span class="g-arrow${cls}" style="left: ${x2}%; top: ${y2 - 5}px;"></span>`);
    }));
    const gH = rows.length * RH;
    const rowsHtml = rows.map(({ x, left, width }) => {
        const dates = brFmt(x.start) + (x.end !== x.start ? ' – ' + brFmt(x.end) : '');
        return `<button type="button" class="g-row${brUI.sel === x.id ? ' sel' : ''}${brUI.multi && brUI.multi.has(x.id) ? ' multi' : ''}${chain && !chain.has(x.id) ? ' dim' : ''}" data-br="${brEsc(x.id)}" aria-label="${brEsc(`${x.asset} ${x.title}, ${dates}, ${brStateLabel(x)}${x.critical ? ', critical path' : ''}`)}">
          <span class="g-lab"><span class="g-lab1"><span class="g-ref">${brEsc(x.asset)}</span><span class="g-title">${brEsc(x.title)}</span></span>
            <span class="g-lab2">${brEsc(dates)} · ${brStateLabel(x)}</span></span>
          <span class="g-track">${msMarks.map(m => `<span class="g-ms" style="left: ${m.left};"></span>`).join('')}${showToday ? `<span class="g-today" style="left: ${pct(todayMs + BR_DAY / 2)};"></span>` : ''}<span class="g-bar tone-${x.status}${x.critical ? ' crit' : ''}${brUI.edit ? ' editable' : ''}" style="left: ${left.toFixed(2)}%; width: ${width.toFixed(2)}%;">${brUI.edit ? '<span class="g-h l" data-brh="l" title="Drag to change the start"></span><span class="g-h r" data-brh="r" title="Drag to change the length"></span><span class="g-dot" data-brh="link" title="Drag to another activity to make this its predecessor"></span>' : ''}</span></span>
        </button>`;
    }).join('');
    const nDays = Math.round(span / BR_DAY);
    return `<div class="view-box lp-gantt br-gantt${W.day ? ' days' : ''}" style="--br-days: ${nDays};">${nav}<div style="min-width: ${W.day ? Math.max(860, 280 + nDays * 26) : 860}px;">
        <div class="g-head"><span class="lbl" style="padding: 8px 12px;">Activity</span><span class="g-ticks${W.day ? ' g-ticks-days' : ''}">${ticks.join('')}</span></div>
        ${msMarks.length ? `<div class="br-ms-row" style="min-height: ${msRowH}px;"><span class="br-ms-lab">Milestones</span><span class="br-ms-track">${msMarks.map(m => `<span class="br-ms${m.flip ? ' flip' : ''}" style="left: ${m.left}; top: ${9 + m.lane * 24}px;"><span class="br-ms-dia"></span><strong>${brEsc(m.name)}</strong><span class="lp-muted">${brEsc(m.date)}</span></span>`).join('')}</span></div>` : ''}
        <div style="position: relative;">
          ${links.length ? `<div class="g-links${brUI.edit ? ' editing' : ''}" style="height: ${gH}px;" aria-hidden="true"><svg width="100%" height="100%" viewBox="0 0 100 ${gH}" preserveAspectRatio="none" style="display: block; overflow: visible;">${links.join('')}</svg>${arrows.join('')}</div>` : ''}
          ${rowsHtml}
        </div>
        <div class="g-legend">${showToday ? `<span><span class="g-key-today"></span>Today, ${brEsc(brFmt(todayMs))}</span>` : ''}${msMarks.length ? '<span><span class="br-key-ms"></span>Milestone</span>' : ''}${links.length ? '<span><span class="br-key-link"></span>Predecessor link (dark = critical path)</span>' : ''}<span><span class="br-key-crit"></span>Critical path</span><span>Bar colour follows status; the status is also written under each activity.</span></div>
      </div></div>`;
}

function brMilestonesHtml() {
    if (!brUI.msOn) return '<div class="lp-empty">Milestones are off for this project. An admin can turn them on in Settings, The Bridge.</div>';
    if (brUI.msErr) return `<div class="lp-empty">${brEsc(brUI.msErr)}</div>`;
    const list = (brUI.ms && brUI.ms.milestones) || [];
    const canMs = typeof brMsCanEdit === 'function' && brMsCanEdit();
    if (!list.length) return `<div class="lp-empty">No milestones yet.${canMs ? ' <button type="button" class="btn btn-primary" data-brms="" style="margin-left: 8px;">Add milestone</button>' : ''}</div>`;
    let M;
    try { M = brUI.ms._model(); } catch (e) { return '<div class="lp-empty">Milestones could not be worked out from the plan.</div>'; }
    const byId = new Map(brUI.items.map(x => [x.id, x]));
    const reqOf = k => [...M.reqOf(k)].map(id => byId.get(id)).filter(x => x && x.status !== 'closed');
    const end = list.find(k => k.key === brUI.endMs) || list[0];
    brUI.endMs = end.key;
    const msList = list.map(k => {
        const rq = reqOf(k); const d = rq.filter(x => x.status === 'success').length; const p = rq.length ? Math.round(d / rq.length * 100) : 0;
        return `<button type="button" class="dir-item br-msi${k.key === end.key ? ' sel' : ''}" data-brend="${brEsc(k.key)}">
          <span class="br-msi-top"><span class="br-msi-name">${brEsc(k.name)}</span><span class="lp-muted">${brEsc(brFmt(k.t))}</span></span>
          <span class="br-msi-bar"><span class="tone-success" style="width: ${p}%;"></span></span>
          <span class="lp-muted">${d} of ${rq.length} lines done · ${p}%</span></button>${canMs ? `<button type="button" class="btn btn-outline lp-mini br-msi-edit" data-brms="${brEsc(k.key)}" aria-label="Edit milestone ${brEsc(k.name)}">Edit</button>` : ''}`;
    }).join('');
    const lines = (brUI.req === 'req' ? reqOf(end) : brUI.items.filter(x => x.status !== 'closed')).sort((a, b) => a.start - b.start);
    const done = lines.filter(x => x.status === 'success').length;
    const todayMs = brDayStart(Date.now());
    const days = Math.round((end.t - todayMs) / BR_DAY);
    const counts = ['success', 'inProgress', 'partial', 'notStarted', 'failure'].map(k => [k, lines.filter(x => x.status === k).length]).filter(c => c[1]);
    const earliest = Math.min(todayMs, ...lines.map(x => x.start));
    const colDays = brUI.wpc * 7;
    const colCount = Math.min(8, Math.max(2, Math.ceil((end.t - earliest) / BR_DAY / colDays) + 1));
    const cols = [];
    for (let i = colCount - 1; i >= 0; i--) {
        const hiC = end.t - i * colDays * BR_DAY; const loC = hiC - (colDays - 1) * BR_DAY;
        const items = lines.filter(x => x.start >= brDayStart(loC) && x.start <= hiC);
        cols.push(`<div class="br-tl-col"><div class="br-tl-head"><strong>${brEsc(end.name)}-${i * brUI.wpc}</strong><span class="lp-muted">${brEsc(brFmt(loC))} – ${brEsc(brFmt(hiC))}</span></div>
          ${todayMs >= brDayStart(loC) && todayMs <= hiC ? '<span class="br-tl-today">Today</span>' : ''}
          <div class="br-tl-body">${items.map(x => `<button type="button" class="cal-ev${brUI.sel === x.id ? ' sel' : ''}" data-br="${brEsc(x.id)}" title="${brEsc(`${x.asset} ${x.title} (${brStateLabel(x)})`)}"><span class="dot tone-${x.status}"></span><span class="t">${brEsc(x.asset)} · ${brEsc(x.title)}</span></button>`).join('')}</div></div>`);
    }
    const seg = (name, opts, cur, attr) => `<div class="seg" role="group" aria-label="${name}">${opts.map(o => `<button type="button" class="seg-btn${String(o[0]) === String(cur) ? ' on' : ''}" aria-pressed="${String(o[0]) === String(cur)}" ${attr}="${o[0]}">${brEsc(o[1])}</button>`).join('')}</div>`;
    return `<div class="br-msv">
      <div class="lp-tb-row">
        <label for="br-end" class="lp-sr">End milestone</label><select id="br-end" class="input" style="width: auto; min-width: 160px;">${list.map(k => `<option value="${brEsc(k.key)}"${k.key === end.key ? ' selected' : ''}>${brEsc(k.name)} · ${brEsc(brFmt(k.t))}</option>`).join('')}</select>
        <span class="lbl">Weeks per column</span>${seg('Weeks per column', [[1, '1'], [2, '2'], [3, '3'], [4, '4']], brUI.wpc, 'data-brwpc')}
        ${seg('Lines shown', [['req', 'Required for ' + end.name], ['all', 'All lines']], brUI.req, 'data-brreq')}
        <span class="lp-muted" style="margin-left: auto;">Data date ${brEsc(brFmt(todayMs))}</span>
      </div>
      <div class="br-ms-cols">
        <div class="br-ms-side"><span class="lbl">Milestones</span>${msList}${canMs ? '<button type="button" class="btn btn-secondary" style="margin-top: 4px;" data-brms="">+ Add milestone</button>' : ''}</div>
        <div class="br-ms-main">
          <div class="al-card br-ready"><div class="br-ready-n"><span class="lbl">Readiness for ${brEsc(end.name)}</span><span class="br-ready-pct">${lines.length ? Math.round(done / lines.length * 100) : 0}%</span><span class="lp-muted">${done} of ${lines.length} lines done · ${days >= 0 ? days + ' days to ' : Math.abs(days) + ' days past '}${brEsc(end.name)}</span></div>
            <div class="br-ready-counts">${counts.map(c => `<span><span class="dot tone-${c[0]}"></span>${BR_STATE_LABELS[c[0]]} <strong>${c[1]}</strong></span>`).join('')}</div></div>
          <div class="br-tl"><div class="br-tl-grid" style="grid-template-columns: repeat(${cols.length}, minmax(min(120px, 100%), 1fr));">${cols.join('')}</div></div>
          <h2 class="br-h2">${brUI.req === 'req' ? 'Required for ' + brEsc(end.name) : 'All lines'}</h2>
          <div class="view-box br-list">${lines.length ? `<table class="eq-table"><caption class="lp-sr">Lines required for the milestone</caption><thead><tr><th>Asset</th><th>Activity</th><th>Contractor</th><th>Start</th><th>Finish</th><th>Status</th></tr></thead><tbody>${lines.map(x => `<tr data-br="${brEsc(x.id)}"${brUI.sel === x.id ? ' class="sel"' : ''}><td><span class="ref-pill">${brEsc(x.asset || '—')}</span></td><td>${brEsc(x.title)}</td><td>${brEsc(x.contractor)}</td><td>${brEsc(brFmt(x.start))}</td><td>${brEsc(brFmt(x.end))}</td><td><span class="br-st">${brBadge(x)}${brChip(x)}</span></td></tr>`).join('')}</tbody></table>` : '<div class="lp-empty" style="border: 0;">No lines are required for this milestone.</div>'}</div>
        </div>
      </div></div>`;
}

function brWire(box) {
    box.onclick = e => {
        const t = e.target;
        if (!t.closest) return;
        const m = t.closest('[data-brmode]'); if (m) { brUI.mode = m.dataset.brmode; brRender(); return; }
        const v = t.closest('[data-brview]'); if (v) { brUI.view = v.dataset.brview; brRender(); return; }
        if (t.closest('[data-brfilters]')) { brUI.filtersOpen = !brUI.filtersOpen; brRender(); return; }
        if (t.closest('[data-brclear]')) { brUI.status = ''; brUI.cf = {}; brUI.critOnly = false; brUI.range = BR_RANGE_DEFAULT; brRender(); return; }
        const be = t.closest('[data-bre]'); if (be && typeof brEditAction === 'function') { brEditAction(be.dataset.bre, be.dataset); return; }
        const bl = t.closest('[data-brlink]');
        if (bl && brUI.edit && typeof brEditAction === 'function') {
            const [succ, pred] = bl.dataset.brlink.split('|');
            const a = brUI.items.find(x => x.id === pred), b = brUI.items.find(x => x.id === succ);
            if (a && b && confirm(`Remove the link ${a.asset} ${a.title} → ${b.asset} ${b.title}?`)) brEditAction('unlink', { succ, pred });
            return;
        }
        const ms = t.closest('[data-brms]'); if (ms && typeof brOpenMilestone === 'function') { brOpenMilestone(ms.dataset.brms || null); return; }
        const sel = t.closest('[data-br]');
        if (sel && brUI.edit && (e.ctrlKey || e.metaKey) && brUI.mode === 'schedule') {
            const id = sel.dataset.br;
            if (brUI.multi.has(id)) brUI.multi.delete(id); else brUI.multi.add(id);
            brRender(); return;
        }
        const sc = t.closest('[data-brscale]'); if (sc) { brUI.gScale = sc.dataset.brscale; brRender(); brGanttToStart(); return; }
        const gm = t.closest('[data-brgm]'); if (gm) { brUI.gMonth = (brUI.gMonth || 0) + Number(gm.dataset.brgm); brRender(); brGanttToStart(); return; }
        const c = t.closest('[data-brcal]'); if (c) { const k = Number(c.dataset.brcal); const d = new Date(); brUI.cal = k === 0 ? new Date(d.getFullYear(), d.getMonth(), 1) : new Date(brUI.cal.getFullYear(), brUI.cal.getMonth() + k, 1); brRender(); return; }
        const en = t.closest('[data-brend]'); if (en) { brUI.endMs = en.dataset.brend; brRender(); return; }
        const w = t.closest('[data-brwpc]'); if (w) { brUI.wpc = Number(w.dataset.brwpc) || 1; brRender(); return; }
        const r = t.closest('[data-brreq]'); if (r) { brUI.req = r.dataset.brreq; brRender(); return; }
        const s = t.closest('[data-br]'); if (s) { brUI.sel = brUI.sel === s.dataset.br && brUI.view === 'gantt' && brUI.mode === 'schedule' ? null : s.dataset.br; brRender(); if (brUI.sel) brOpenLine(brUI.sel); else schedCloseDrawer(); }
    };
    const q = box.querySelector('#br-search');
    if (q) q.oninput = () => { brUI.q = q.value; clearTimeout(brUI._t); brUI._t = setTimeout(() => { brRender(); const n = document.getElementById('br-search'); if (n) { n.focus(); n.setSelectionRange(n.value.length, n.value.length); } }, 250); };
    const st = box.querySelector('#br-status'); if (st) st.onchange = () => { brUI.status = st.value; brRender(); };
    const rg = box.querySelector('#br-range'); if (rg) rg.onchange = () => { brUI.range = rg.value; brRender(); const n = document.getElementById('br-range'); if (n) n.focus(); };
    const rf = box.querySelector('#br-rfrom'); if (rf) rf.onchange = () => { brUI.rFrom = rf.value; brRender(); };
    const rt = box.querySelector('#br-rto'); if (rt) rt.onchange = () => { brUI.rTo = rt.value; brRender(); };
    const cr = box.querySelector('#br-crit'); if (cr) cr.onchange = () => { brUI.critOnly = cr.checked; brRender(); const n = document.getElementById('br-crit'); if (n) n.focus(); };
    box.onchange = e => { const k = lpColChange('br', e, brUI.cf); if (k) { brRender(); lpColRefocus('#br-ds', 'br', k); } };
    const en = box.querySelector('#br-end'); if (en) en.onchange = () => { brUI.endMs = en.value; brRender(); };
}

function brOpenLine(id) {
    const x = brUI.items.find(i => i.id === String(id));
    if (!x) return;
    const el = schedEnsureDrawer();
    schedDrawerRowId = null;
    const byId = new Map(brUI.items.map(i => [i.id, i]));
    const predItems = x.preds.map(p => byId.get(p)).filter(Boolean);
    const feeds = brFeeds(x.id);
    const editing = !!brUI.edit;
    const fields = [['Asset', x.asset], ['Contractor', x.contractor], ['Area', x.area], ['Start', brFmt(x.start)], ['Finish', brFmt(x.end)], ['Duration', brDays(x.hours) + (brDays(x.hours) === 1 ? ' day' : ' days')], ['Float', (brUI.float && brUI.float[x.id] != null) ? (Math.round(brUI.float[x.id] / 24 * 10) / 10) + ' days' : ''], ['Critical path', x.critical ? 'Yes' : 'No'], ['Required for', feeds.join(', ')]];
    const predHtml = `<div class="lp-drawer-sec"><span class="lbl">Predecessors</span>${predItems.length ? `<div class="br-chips">${predItems.map(p => `<span class="br-chip">${brEsc(p.asset)} · ${brEsc(p.title)}${editing ? `<button type="button" aria-label="Remove predecessor ${brEsc(p.asset)} ${brEsc(p.title)}" data-bre="unlink" data-succ="${brEsc(x.id)}" data-pred="${brEsc(p.id)}">✕</button>` : ''}</span>`).join('')}</div>` : '<span class="lp-muted">None</span>'}</div>`;
    const r = x.ready && !x.ready.noMatch ? x.ready : null;
    const open = r && r.items.length ? `<div class="lp-drawer-sec"><span class="lbl">Open items</span><ul class="open-list">${r.items.map(i => `<li>${brEsc(i)}</li>`).join('')}</ul></div>`
        : r ? '<div class="lp-drawer-sec"><span class="ready-chip">Ready: no open items</span></div>' : '';
    const tagArg = brEsc(x.asset).replace(/'/g, '&#39;');
    el.innerHTML = `
      <div class="al-card lp-drawer-card">
        <div class="lp-drawer-top"><span class="lbl">Pull plan activity</span><button type="button" class="icon-btn" aria-label="Close details" onclick="brCloseLine()">${SCHED_ICON_X}</button></div>
        <div class="detail-band"><span class="lp-drawer-ref">${brEsc(x.asset || '—')}</span><h2>${brEsc(x.title || 'Activity')}</h2><div class="lp-drawer-badge">${brBadge(x, 'default')}</div></div>
        ${open}
        <dl class="lp-drawer-fields">${fields.map(([k, v]) => `<div><dt>${k}</dt><dd>${v ? brEsc(v) : '<span class="lp-muted">—</span>'}</dd></div>`).join('')}</dl>
        ${predHtml}
        ${predItems.length ? '<div class="lp-drawer-sec"><span class="lbl">Waiting on</span><p id="br-waiting" class="lp-muted">Checking…</p></div>' : ''}
        ${x.asset ? `<div class="lp-drawer-asset"><span class="lp-drawer-asset-t"><span class="lbl">Asset</span><span class="lp-drawer-asset-tag">${brEsc(x.asset)}</span></span><button type="button" class="btn btn-secondary" style="min-height: 36px;" onclick="brViewAsset('${tagArg}')">View asset</button></div>` : ''}
        ${x.notes ? `<div class="lp-drawer-sec"><span class="lbl">Notes</span><p>${brEsc(x.notes)}</p></div>` : ''}
        <div class="lp-drawer-sec"><span class="lbl">History on the Schedule</span><div id="br-hist" class="br-hist"><span class="lp-muted">Loading…</span></div></div>
        <div class="lp-drawer-actions">
          ${x.launchpadId && (typeof lpModuleOn !== 'function' || lpModuleOn('schedule')) ? `<button type="button" class="btn btn-primary" onclick="brOpenInSchedule('${brEsc(x.launchpadId)}')">Open in Schedule</button>` : ''}
          ${typeof brCanEdit === 'function' && brCanEdit() && x.status !== 'closed' ? `<button type="button" class="btn btn-secondary" data-bre="edit" data-id="${brEsc(x.id)}">Edit</button>${editing ? `<button type="button" class="btn btn-outline br-danger" data-bre="delete" data-id="${brEsc(x.id)}">Delete</button>` : ''}` : ''}
        </div>
      </div>`;
    el.dataset.brPanel = 'line';
    el.onclick = ev => { const b = ev.target.closest && ev.target.closest('[data-bre]'); if (b && typeof brEditAction === 'function') brEditAction(b.dataset.bre, b.dataset); };
    if (typeof brLoadHistory === 'function') brLoadHistory(x);
    // Predecessors not complete yet, from the old planner's own check.
    const host = brHost();
    const raw = host && host.DATA ? (host.DATA.items || []).find(i => String(i.id) === String(x.id)) : null;
    if (predItems.length && raw && typeof host.unsatisfiedPredecessorsLabel === 'function') {
        host.unsatisfiedPredecessorsLabel(raw).then(label => { const w = document.getElementById('br-waiting'); if (w) { w.textContent = label; w.classList.toggle('lp-muted', /^None/.test(label)); } })
            .catch(() => { const w = document.getElementById('br-waiting'); if (w) w.textContent = 'Could not check.'; });
    }
    el.hidden = false;
    el.scrollTop = 0;
}
function brCloseLine() { brUI.sel = null; schedCloseDrawer(); brRender(); }
function brViewAsset(tag) {
    if (typeof schedOpenAssetPanel === 'function') schedOpenAssetPanel(tag);
    else if (typeof eqOpenAsset === 'function') eqOpenAsset(tag);
}
function brOpenInSchedule(id) {
    schedCloseDrawer();
    const nav = document.querySelector('#sidebar .nav-item[onclick*="\'schedule\'"]');
    if (!nav) return;
    nav.click();
    setTimeout(() => { if (typeof schedOpenLineById === 'function') schedOpenLineById(id); }, 400);
}

// Export: the pull plan, or the completion plan (the old planner's report:
// what each contractor owes in a date range, one section per contractor).
function brExportPlanOpts() {
    const cols = [['asset', 'Asset'], ['title', 'Activity'], ['contractor', 'Contractor'], ['area', 'Area'], ['start', 'Start'], ['end', 'Finish'], ['hours', 'Duration (h)'], ['status', 'Status'], ['critical', 'Critical path'], ['feeds', 'Required for']];
    return {
        title: 'Export the pull plan', report: 'The Bridge · Pull plan', slug: 'pull-plan', dateLabel: 'Start', cols,
        filtered: () => brFiltered(), all: () => brUI.items.slice(),
        dateOf: x => schedDayKey(new Date(x.start)),
        value: (x, k) => k === 'start' || k === 'end' ? schedDayKey(new Date(x[k])) : k === 'status' ? brStateLabel(x) : k === 'critical' ? (x.critical ? 'Yes' : 'No') : k === 'feeds' ? brFeeds(x.id).join('; ') : x[k]
    };
}
function brExportCompletionOpts() {
    const per = list => list.filter(x => x.status !== 'closed').flatMap(x => {
        const who = String(x.contractor || '').split('|').map(s => s.trim()).filter(Boolean);
        return (who.length ? who : ['Unassigned']).map(c => Object.assign({}, x, { who: c }));
    }).sort((a, b) => a.who.localeCompare(b.who) || a.start - b.start);
    const all = per(brUI.items);
    const names = [...new Set(all.map(r => r.who))].sort((a, b) => a === 'Unassigned' ? 1 : b === 'Unassigned' ? -1 : a.localeCompare(b));
    return {
        title: 'Export the completion plan', report: 'The Bridge · Completion plan', slug: 'completion-plan', dateLabel: 'Start',
        defaultRange: 'custom', ranges: ['week', '3w', 'custom', 'all'],
        filtered: () => per(brFiltered()), all: () => all,
        dateOf: x => schedDayKey(new Date(x.start)),
        groups: { label: 'Contractors', list: names.map(n => [n, n]), of: r => r.who }, groupHeadings: true,
        cols: [['who', 'Contractor'], ['start', 'Date'], ['asset', 'Asset'], ['title', 'Activity'], ['area', 'Area'], ['days', 'Duration (days)'], ['status', 'Status'], ['notes', 'Notes']],
        value: (x, k) => k === 'start' ? schedDayKey(new Date(x.start)) : k === 'status' ? brStateLabel(x) : k === 'days' ? Math.round(x.hours / 24 * 100) / 100 : x[k]
    };
}
function brExport() {
    const variants = [['plan', 'Pull plan', brExportPlanOpts], ['completion', 'Completion plan', brExportCompletionOpts]];
    // For Smartsheet (ARC-610, bridge-smartsheet.js): the file to paste back
    // into the sheet The Bridge was imported from.
    if (typeof brSsExportOpts === 'function') variants.push(['smartsheet', 'For Smartsheet', brSsExportOpts]);
    lpOpenExportPanel(Object.assign(brExportPlanOpts(), { variants, variantKey: 'plan' }));
}

// Planning tools: the existing planner, shown in place of the new screen
// until you go back.
function brOpenTools(mode) {
    schedCloseDrawer();
    const host = document.getElementById('bridge-view');
    if (host) host.classList.add('br-classic');
    const el = brHost();
    if (el) {
        if (mode === 'milestones' && typeof el.setBridgeView === 'function') { try { el.setBridgeView('milestones'); } catch (e) { /* stays on Schedule */ } }
        if (typeof el.notifyVisible === 'function') el.notifyVisible();
    }
}
function brCloseTools() {
    const host = document.getElementById('bridge-view');
    if (host) host.classList.remove('br-classic');
    brLoad(true);
}
function brEnsureMount() {
    const host = document.getElementById('bridge-view');
    if (!host || document.getElementById('br-ds')) return;
    const wrap = document.createElement('div');
    wrap.id = 'br-ds-wrap';
    wrap.innerHTML = '<div class="eq-classic-bar br-classic-bar lp-ds"><span>Planning tools: drag, add, link, baseline, publish and milestones.</span><button type="button" class="btn btn-primary" onclick="brCloseTools()">Back to The Bridge</button></div><div id="br-ds" class="lp-ds eq-ds br-ds"></div>';
    host.insertBefore(wrap, host.firstChild);
}

if (typeof schedBandActions === 'function') {
    const _brBand = schedBandActions;
    schedBandActions = function (viewType) {
        _brBand(viewType);
        if (viewType !== 'bridge') return;
        const box = document.getElementById('page-band-actions');
        if (box) box.innerHTML = `<button type="button" class="btn btn-outline" onclick="brExport()"><svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M8 2v8M4.5 6.5 8 10l3.5-3.5M3 13h10" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>Export</button>${typeof brCanEdit === 'function' && brCanEdit() ? `<button type="button" class="btn btn-primary" onclick="brEditAction('add', {})"><svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M8 3v10M3 8h10" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>Add activity</button>` : ''}`;
    };
}
if (typeof updatePageBand === 'function') {
    const _brUpd = updatePageBand;
    updatePageBand = function (viewType, navBtn) {
        _brUpd(viewType, navBtn);
        if (viewType === 'bridge') { brEnsureMount(); brRender(); brLoad(); }
    };
}
