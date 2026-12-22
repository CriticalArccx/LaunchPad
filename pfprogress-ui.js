// Power Flow Progression (ARC-840).
//
// Every drawing asset in Power Flow moves through the same steps:
//   L1  L1 checklists
//   L2  Delivered · Set in place · L2 checklists
//   L3  Feeding device energized · Unit energized · L3 checklists
//   L4  L4 testing, then Complete
// Checklist and test steps are live from CxAlloy (launchpad_dashboard_data,
// read through schedule-readiness.js). "Feeding device energized" follows the
// drawing: it is done when the asset it is fed from (fed_from_tag) has its
// own "Unit energized" done or N/A. A feeder that isn't on the drawing, and a
// source with no feeder, are ticked by hand. Delivered, Set in place and Unit
// energized are ticked by hand. A whole phase or one step can be marked N/A
// for a unit, or for every asset of its type at once.
//
// Where the data comes from (nothing is copied or owned here)
//   Drawing assets, fed-from   the <powerflow-view> element's model
//   Checklists, tests          schedReady (launchpad_dashboard_data)
//   Required steps, hours      launchpad_powerflow_matrix, insert-only: the
//                              matrix an admin uploads from the template
//                              (pfprogress-matrix.js); newest upload wins
//   Ticks and N/A              launchpad_powerflow_progress, insert-only
//                              (sync/power_flow_progress.sql); the newest
//                              row per asset and step wins, undo is a new row
// Two ways to work out the steps, chosen by each user (remembered per
// project in this browser):
//   CxAlloy  checklist and test steps are live from CxAlloy, as above.
//   Generic  a baseline for before CxAlloy is populated: every step,
//            checklists and testing included, is ticked by hand. Ticks made
//            here stay; in CxAlloy mode they count only where CxAlloy has
//            nothing for that step.
// Until a user picks, it is CxAlloy when any drawing asset has checklists
// or tests there, else Generic.
// Off on every project until an admin turns it on in Settings > Modules.

const PP_PHASES = [
    { k: 'L1', label: 'Level 1', steps: [{ k: 'l1_chk', label: 'L1 checklists', short: 'CHK', src: 'chk', lv: '1' }] },
    { k: 'L2', label: 'Level 2', steps: [
        { k: 'l2_delivery', label: 'Delivered', short: 'Deliv.', src: 'tick' },
        { k: 'l2_set', label: 'Set in place', short: 'Set', src: 'tick' },
        { k: 'l2_chk', label: 'L2 checklists', short: 'CHK', src: 'chk', lv: '2' }] },
    { k: 'L3', label: 'Level 3', steps: [
        { k: 'l3_feed', label: 'Feeding device energized', short: 'Feeder', src: 'feed' },
        { k: 'l3_energize', label: 'Unit energized', short: 'Unit', src: 'tick' },
        { k: 'l3_chk', label: 'L3 checklists', short: 'CHK', src: 'chk', lv: '3' }] },
    { k: 'L4', label: 'Level 4', steps: [{ k: 'l4_test', label: 'L4 testing', short: 'Test', src: 'test' }] }
];
const PP_STEPS = PP_PHASES.flatMap(p => p.steps.map(s => Object.assign({ phase: p.k }, s)));
// Badge tone for the phase an asset is in (the Power Flow level colours).
const PP_NOW = {
    L1: ['notStarted', 'In L1'], L2: ['partial', 'In L2'], L3: ['inProgress', 'In L3'], L4: ['success', 'In L4'], done: ['closed', 'Complete']
};
const PP_NOW_ORDER = ['L1', 'L2', 'L3', 'L4', 'done'];

const ppUI = { key: null, loading: false, error: '', needsSql: false, nodes: [], rows: [], q: '', now: '', section: '', type: '', filtersOpen: false, sel: null, note: '', byType: false, busy: false };
const ppEsc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ppKey = v => String(v == null ? '' : v).trim().toUpperCase();
const PP_SRC = { cx: 'CxAlloy', generic: 'Generic' };
const ppSrcKey = () => 'lp_pp_src_' + (ppUI.key || '');
function ppSrcDefault() {
    return ppUI.nodes.some(n => ['1', '2', '3', '4', 'tests'].some(k => n.cx[k].length)) ? 'cx' : 'generic';
}
function ppSetSrc(v) {
    ppUI.src = PP_SRC[v] ? v : 'cx';
    try { localStorage.setItem(ppSrcKey(), ppUI.src); } catch (e) { /* private mode: this visit only */ }
    ppUI.memo = new Map();
}
const ppCanEdit = () => window.userRole === 'admin' || window.userRole === 'editor';

function ppPfHost() { return document.querySelector('#powerflow-view-container powerflow-view'); }

async function ppLoad(force) {
    const key = window.LP_CONFIG && LP_CONFIG.projectKey;
    if (!key || ppUI.loading || (ppUI.key === key && !force)) return;
    ppUI.loading = true;
    ppUI.key = key;
    ppUI.error = '';
    ppUI.needsSql = false;
    ppRender();
    try {
        await ensureViewMounted('powerflow');
        const el = ppPfHost();
        if (!el) throw new Error('Power Flow did not load');
        if (force && el.loaded && typeof el.load === 'function') { el.loaded = false; el.load(); }
        const [, , prog, mx] = await Promise.all([
            new Promise((resolve, reject) => {
                const t0 = Date.now();
                const tick = setInterval(() => {
                    if (el.loaded || el.err || el.needsSql) { clearInterval(tick); resolve(); }
                    else if (Date.now() - t0 > 60000) { clearInterval(tick); reject(new Error('timed out')); }
                }, 200);
            }),
            typeof schedReadinessLoad === 'function' ? schedReadinessLoad() : null,
            _supabase.from('launchpad_powerflow_progress').select('id, subject, step, state, note, created_by, created_at')
                .eq('project_key', key).order('created_at', { ascending: false }).order('id', { ascending: false }).limit(20000),
            Promise.resolve(_supabase.from('launchpad_powerflow_matrix').select('id, file_name, row_count, rows, imported_by, created_at')
                .eq('project_key', key).order('created_at', { ascending: false }).limit(1)).catch(e => ({ error: e }))
        ]);
        // The matrix is optional: a failed or missing read leaves every step
        // required with no hours, and only the upload says why.
        ppUI.matrixMissing = !!(mx && mx.error);
        if (typeof ppMatrixSet === 'function') ppMatrixSet(mx && !mx.error && mx.data ? mx.data[0] || null : null);
        if (prog.error) {
            if (prog.error.code === 'PGRST205' || prog.error.code === '42P01' || /could not find the table|does not exist/i.test(prog.error.message || '')) ppUI.needsSql = true;
            else throw prog.error;
        }
        ppUI.rows = (prog && prog.data) || [];
        if (el.needsSql) ppUI.needsSql = true;
        if (el.err) ppUI.error = el.err;
        ppUI.imp = el.imp || null;
        ppBuild(el);
    } catch (e) {
        console.warn('Power Flow Progression could not be loaded', e);
        ppUI.error = 'Power Flow Progression could not be loaded. Check your connection and refresh.';
    } finally {
        ppUI.loading = false;
        ppRender();
    }
}

// The drawing assets, feeders first (by source path, then steps from it).
function ppBuild(el) {
    const nodes = (el.nodes || []).filter(n => n.kind !== 'attached' && n.kind !== 'ignored' && n.kind !== 'offpath');
    const byKey = new Map(nodes.map(n => [n.k, n]));
    const depthOf = (n, seen) => {
        const up = n.fed ? byKey.get(ppKey(n.fed)) : null;
        if (!up || seen.has(up.k)) return 0;
        seen.add(up.k);
        return 1 + depthOf(up, seen);
    };
    ppUI.nodes = nodes.map(n => ({
        id: n.k, tag: n.tag, title: n.description || '', type: n.type || '', section: n.section || '', fed: n.fed || '', fedKey: ppKey(n.fed),
        source: String((n.t && n.t.row && n.t.row.source) || '').trim().toUpperCase(), assetName: n.assetName || '', kind: n.kind,
        depth: depthOf(n, new Set([n.k])), cx: ppCx(n)
    })).sort((a, b) => (a.source || '~').localeCompare(b.source || '~') || a.depth - b.depth || a.tag.localeCompare(b.tag));
    ppUI.byId = new Map(ppUI.nodes.map(n => [n.id, n]));
    let saved = null;
    try { saved = localStorage.getItem(ppSrcKey()); } catch (e) { /* none */ }
    ppUI.src = PP_SRC[saved] ? saved : ppSrcDefault();
    ppIndex();
}

// CxAlloy checklists by level, and L4 tests, for one asset.
function ppClLevel(c) {
    const lv = typeof schedClLevel === 'function' ? schedClLevel(c) : null;
    if (lv) return lv;
    return /(?:level|lvl|\bl)\s*-?\s*1\b/i.test(String(c.type_name || c.checklist_type || c.name || '')) ? '1' : null;
}
function ppCx(n) {
    const out = { '1': [], '2': [], '3': [], '4': [], tests: [], found: false };
    if (typeof schedReady === 'undefined' || !schedReady.byNorm) return out;
    const rec = [n.assetName, n.tag].map(x => x && schedReady.byNorm.get(schedNorm(x))).find(Boolean);
    if (!rec) return out;
    out.found = true;
    (rec.checklists || []).forEach(c => {
        const lv = ppClLevel(c);
        if (out[lv]) out[lv].push(schedClBucket(c) !== 'Open');
    });
    (rec.tests || []).forEach(t => { if ((schedLevelOf(t) || '4') === '4') out.tests.push(schedTestBucket(t) === 'Complete'); });
    return out;
}

// Newest tick (done/open) and newest N/A (na/applies) per asset and step.
function ppIndex() {
    ppUI.tick = new Map();
    ppUI.na = new Map();
    ppUI.hist = new Map();
    ppUI.rows.forEach(r => {
        const m = (r.state === 'done' || r.state === 'open') ? ppUI.tick : ppUI.na;
        const k = r.subject + '|' + r.step;
        if (!m.has(k)) m.set(k, r);
        if (!ppUI.hist.has(r.subject)) ppUI.hist.set(r.subject, []);
        ppUI.hist.get(r.subject).push(r);
    });
    ppUI.memo = new Map();
}

// Is the step N/A for this asset? The newer of its own N/A row and its
// phase's N/A row decides.
function ppIsNa(id, step) {
    const own = ppUI.na.get(id + '|' + step.k);
    const ph = ppUI.na.get(id + '|phase_' + step.phase);
    // The matrix counts as a row made when it was uploaded, so a tick or
    // N/A made after the upload wins, and a newer upload wins over both.
    const n = ppUI.byId && ppUI.byId.get(id);
    const mx = n && typeof ppMatrixNa === 'function' ? ppMatrixNa(n, step) : null;
    const newest = [own, ph, mx].filter(Boolean).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)) || (b.id || 0) - (a.id || 0))[0];
    if (!newest || newest.state !== 'na') return false;
    return newest === mx ? 'matrix' : 'manual';
}
function ppTicked(id, step) { const r = ppUI.tick.get(id + '|' + step.k); return !!(r && r.state === 'done'); }

// One step's state: { st: done|active|todo|na, text, tickable, live, hint }.
function ppStep(n, step, seen) {
    const mk = n.id + '|' + step.k;
    if (ppUI.memo.has(mk)) return ppUI.memo.get(mk);
    let out;
    const na = ppIsNa(n.id, step);
    if (na) out = { st: 'na', text: 'N/A', tickable: false, hint: na === 'matrix' ? 'Not required in the matrix' : '' };
    else if ((step.src === 'chk' || step.src === 'test') && ppUI.src === 'generic') {
        const t = ppTicked(n.id, step);
        out = { st: t ? 'done' : 'todo', text: t ? 'Done' : '—', tickable: true, hint: 'Generic baseline: ticked by hand' };
    } else if (step.src === 'chk' || step.src === 'test') {
        const items = step.src === 'chk' ? n.cx[step.lv] : n.cx['4'].concat(n.cx.tests);
        if (items.length) {
            const d = items.filter(Boolean).length;
            out = { st: d === items.length ? 'done' : (d ? 'active' : 'todo'), text: `${d}/${items.length}`, live: true, tickable: false,
                hint: `${d} of ${items.length} ${step.src === 'chk' ? 'checklists' : 'checklists and tests'} closed in CxAlloy` };
        } else {
            const t = ppTicked(n.id, step);
            out = { st: t ? 'done' : 'todo', text: t ? 'Ticked' : 'None', tickable: true, hint: `No ${step.src === 'chk' ? 'L' + step.lv + ' checklists' : 'L4 checklists or tests'} in CxAlloy for this asset, so it is ticked by hand` };
        }
    } else if (step.src === 'feed') {
        const up = n.fedKey ? ppUI.byId.get(n.fedKey) : null;
        if (up && !(seen && seen.has(up.id))) {
            const s = new Set(seen || []); s.add(n.id);
            const e = ppStep(up, PP_STEPS.find(x => x.k === 'l3_energize'), s);
            const ok = e.st === 'done' || e.st === 'na';
            out = { st: ok ? 'done' : 'todo', text: ok ? 'Energized' : 'Waiting', tickable: false, linked: up.id, hint: ok ? `${up.tag} is energized` : `Waiting on ${up.tag} to be energized` };
        } else {
            const t = ppTicked(n.id, step);
            out = { st: t ? 'done' : 'todo', text: t ? 'Ticked' : '—', tickable: true, hint: n.fed ? `${n.fed} isn't on the drawing, so this is ticked by hand` : 'No feeder on the drawing, so this is ticked by hand' };
        }
    } else {
        const t = ppTicked(n.id, step);
        out = { st: t ? 'done' : 'todo', text: t ? 'Done' : '—', tickable: true };
        if (step.k === 'l3_energize' && !t) {
            const f = ppStep(n, PP_STEPS.find(x => x.k === 'l3_feed'), seen);
            if (f.st === 'todo' && f.linked) out.hint = f.hint;
        }
    }
    ppUI.memo.set(mk, out);
    return out;
}
const ppOk = s => s.st === 'done' || s.st === 'na';

// The phase the asset is in (the first with a step not done or N/A) and
// that next step.
function ppNow(n) {
    for (const p of PP_PHASES) {
        const s = p.steps.find(x => !ppOk(ppStep(n, Object.assign({ phase: p.k }, x))));
        if (s) return { k: p.k, next: s.label };
    }
    return { k: 'done', next: '' };
}

function ppBadge(state, label) {
    if (!(window.ArcLab && ArcLab.createStatusBadge)) return ppEsc(label);
    return ArcLab.createStatusBadge(state, { label, size: 'compact' }).outerHTML;
}
const PP_ICON = {
    done: '<svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M3 8.5 6.5 12 13 4.5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    link: '<svg width="12" height="12" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M11 2 4 11h5l-1 7 7-9h-5l1-7Z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>'
};
function ppChip(n, step) {
    const s = ppStep(n, step);
    const icon = s.st === 'done' && !s.live ? (s.linked ? PP_ICON.link : PP_ICON.done) : '';
    const label = `${step.label}: ${s.text}${s.hint ? ' · ' + s.hint : ''}`;
    return `<span class="pp-s pp-${s.st}" title="${ppEsc(label)}" aria-label="${ppEsc(label)}">${icon}<span>${ppEsc(s.st === 'done' && !s.live ? (s.linked ? 'On' : 'Done') : s.text)}</span></span>`;
}

const PP_COLS = [['section', 'Section', n => n.section], ['type', 'Type', n => n.type]];
function ppFiltered() {
    const q = ppUI.q.trim().toLowerCase();
    return ppUI.nodes.filter(n => (!ppUI.now || ppNow(n).k === ppUI.now) && (!ppUI.section || n.section === ppUI.section) && (!ppUI.type || n.type === ppUI.type) &&
        (!q || [n.tag, n.title, n.type, n.section, n.fed, n.assetName].some(v => String(v || '').toLowerCase().includes(q))));
}

function ppRender() {
    const box = document.getElementById('pp-ds');
    if (!box) return;
    if (ppUI.loading && !ppUI.nodes.length) { box.innerHTML = '<div class="lp-empty">Loading the progression…</div>'; return; }
    if (ppUI.error) { box.innerHTML = `<div class="lp-empty">${ppEsc(ppUI.error)}</div>`; return; }
    if (ppUI.needsSql) { box.innerHTML = '<div class="lp-empty">Power Flow Progression needs a one-time database setup: an admin runs sync/power_flow.sql, then sync/power_flow_progress.sql, in Supabase.</div>'; return; }
    if (!ppUI.imp || !ppUI.nodes.length) { box.innerHTML = '<div class="lp-empty">No power flow drawing has been imported for this project yet. The progression is built from the Power Flow module\'s drawing: an admin imports it in Power Flow &gt; Setup and match-up.</div>'; return; }
    const all = ppUI.nodes;
    const list = ppFiltered();
    const by = {}; all.forEach(n => { const k = ppNow(n).k; by[k] = (by[k] || 0) + 1; });
    const naSteps = all.reduce((s, n) => s + PP_STEPS.filter(st => ppStep(n, st).st === 'na').length, 0);
    const sections = [...new Set(all.map(n => n.section).filter(Boolean))].sort();
    const types = [...new Set(all.map(n => n.type).filter(Boolean))].sort();
    const nF = (ppUI.now ? 1 : 0) + (ppUI.section ? 1 : 0) + (ppUI.type ? 1 : 0);
    const feed = PP_STEPS.find(x => x.k === 'l3_feed');
    const waiting = all.filter(n => { const f = ppStep(n, feed); return f.linked && f.st === 'todo'; }).length;
    const left = typeof ppHoursLeft === 'function' ? ppHoursLeft(all) : 0;
    const stats = [['Drawing assets', all.length], ['Waiting on a feeder', waiting], ['Complete', by.done || 0], left ? ['Hours left (matrix)', Math.round(left * 10) / 10] : ['Steps marked N/A', naSteps]];
    const dist = `<div class="lp-dist"><div class="lp-dist-bar" role="img" aria-label="Assets by phase">${PP_NOW_ORDER.filter(k => by[k]).map(k => `<span class="tone-${PP_NOW[k][0]}" style="width: ${(by[k] / all.length * 100).toFixed(2)}%;" title="${PP_NOW[k][1]}: ${by[k]}"></span>`).join('')}</div>
      <div class="lp-dist-legend">${PP_NOW_ORDER.map(k => `<span><span class="dot tone-${PP_NOW[k][0]}"></span>${PP_NOW[k][1]} <strong>${by[k] || 0}</strong></span>`).join('')}</div></div>`;
    const head1 = PP_PHASES.map(p => `<th colspan="${p.steps.length}" class="pp-ph">${p.label}</th>`).join('');
    const head2 = PP_STEPS.map(s => `<th class="pp-sh" title="${ppEsc(s.label)}">${ppEsc(s.label)}</th>`).join('');
    const body = !list.length ? '<div class="lp-empty">Nothing matches this search or filter.</div>' : `<div class="view-box pp-box"><table class="eq-table pp-table">
      <thead><tr><th rowspan="2">Asset</th><th rowspan="2">Fed from</th><th rowspan="2">Now</th>${head1}</tr><tr>${head2}</tr></thead>
      <tbody>${list.map(n => {
        const now = ppNow(n);
        return `<tr data-pp="${ppEsc(n.id)}"${ppUI.sel === n.id ? ' class="sel"' : ''}>
          <td class="pp-c-asset"><span class="ref-pill">${ppEsc(n.tag)}</span><span class="pp-sub">${ppEsc(n.type)}</span></td>
          <td class="pp-c-fed"${n.fed ? '' : ' data-src="1"'}>${n.fed ? `<span class="pf-mono">${ppEsc(n.fed)}</span>` : '<span class="lp-muted">Source, no feeder</span>'}</td>
          <td class="pp-c-now">${ppBadge(PP_NOW[now.k][0], PP_NOW[now.k][1])}${now.next ? `<span class="pp-sub">Next: ${ppEsc(now.next)}</span>` : ''}</td>
          ${PP_STEPS.map((s, i) => `<td class="pp-c-step${i && PP_STEPS[i - 1].phase !== s.phase ? ' pp-c-first' : ''}" data-ph="${s.phase}">${ppChip(n, s)}</td>`).join('')}
        </tr>`;
      }).join('')}</tbody></table></div>`;
    box.innerHTML = `<div class="stats-grid">${stats.map(s => `<div class="al-card al-stat"><div class="al-stat__label">${s[0]}</div><div class="al-stat__value">${s[1]}</div></div>`).join('')}</div>${dist}${typeof ppStaffHtml === 'function' ? ppStaffHtml() : ''}
      ${ppUI.src === 'generic' ? '<div class="banner" role="note"><span><strong>Generic baseline.</strong> Every step, checklists and testing included, is ticked by hand, for before CxAlloy is populated. Switch to CxAlloy when its checklists are in: ticks made here still count where CxAlloy has nothing for a step.</span></div>' : ''}
      <div class="filter-dock"><div class="lp-tb-row">
        <div class="seg" role="group" aria-label="Steps from">${Object.keys(PP_SRC).map(k => `<button type="button" class="seg-btn${ppUI.src === k ? ' on' : ''}" aria-pressed="${ppUI.src === k}" data-ppsrc="${k}" title="${k === 'cx' ? 'Checklist and test steps live from CxAlloy' : 'Every step ticked by hand: a baseline before CxAlloy is populated'}">${PP_SRC[k]}</button>`).join('')}</div>
        <div style="flex: 1 1 220px; max-width: 360px;"><label for="pp-search" class="lp-sr">Search assets</label><input id="pp-search" class="input" type="search" placeholder="Search" value="${ppEsc(ppUI.q)}"></div>
        ${lpFilterButton('pp', nF, ppUI.filtersOpen)}
        <span class="lp-muted lp-count">${list.length} of ${all.length} assets</span>
      </div>
      ${ppUI.filtersOpen ? lpFilterPanel('pp', `<label class="fl"><span class="lbl">Phase now</span><select id="pp-now" class="input" style="width: auto; min-width: 160px;"><option value="">All phases</option>${PP_NOW_ORDER.map(k => `<option value="${k}"${ppUI.now === k ? ' selected' : ''}>${PP_NOW[k][1]}</option>`).join('')}</select></label>
        <label class="fl"><span class="lbl">Section</span><select id="pp-section" class="input" style="width: auto; min-width: 160px;"><option value="">All sections</option>${sections.map(s => `<option${ppUI.section === s ? ' selected' : ''}>${ppEsc(s)}</option>`).join('')}</select></label>
        <label class="fl"><span class="lbl">Type</span><select id="pp-type" class="input" style="width: auto; min-width: 160px;"><option value="">All types</option>${types.map(s => `<option${ppUI.type === s ? ' selected' : ''}>${ppEsc(s)}</option>`).join('')}</select></label>`, nF, `${list.length} of ${all.length} assets`) : ''}
      </div>
      ${body}
      <div class="pp-legend"><span class="pp-s pp-done">${PP_ICON.done}<span>Done</span></span>Ticked <span class="pp-s pp-active"><span>2/5</span></span>Live from CxAlloy <span class="pp-s pp-todo"><span>—</span></span>Not done <span class="pp-s pp-todo"><span>None</span></span>Nothing in CxAlloy, tick by hand or N/A <span class="pp-s pp-na"><span>N/A</span></span>Not applicable <span class="pp-s pp-done">${PP_ICON.link}<span>On</span></span>Feeder energized (from the drawing)</div>`;
    ppWire(box);
}

function ppWire(box) {
    box.onclick = e => {
        const t = e.target;
        const sm = t.closest('[data-ppstaffmode]'); if (sm) { ppStaffUI.mode = sm.dataset.ppstaffmode; ppRender(); return; }
        if (t.closest('[data-ppstaffedit]')) { ppOpenStaffing(); return; }
        const sb = t.closest('[data-ppsrc]'); if (sb) { ppSetSrc(sb.dataset.ppsrc); ppRender(); const d = document.getElementById('sched-drawer'); if (ppUI.sel && d && !d.hidden) ppOpen(ppUI.sel); return; }
        if (t.closest('[data-ppfilters]')) { ppUI.filtersOpen = !ppUI.filtersOpen; ppRender(); return; }
        if (t.closest('[data-ppclear]')) { ppUI.now = ''; ppUI.section = ''; ppUI.type = ''; ppRender(); return; }
        const r = t.closest('[data-pp]'); if (r) { ppUI.sel = r.dataset.pp; ppRender(); ppOpen(ppUI.sel); }
    };
    const q = box.querySelector('#pp-search');
    if (q) q.oninput = () => { ppUI.q = q.value; clearTimeout(ppUI._t); ppUI._t = setTimeout(() => { ppRender(); const n = document.getElementById('pp-search'); if (n) { n.focus(); n.setSelectionRange(n.value.length, n.value.length); } }, 250); };
    [['#pp-now', 'now'], ['#pp-section', 'section'], ['#pp-type', 'type']].forEach(([sel, k]) => { const s = box.querySelector(sel); if (s) s.onchange = () => { ppUI[k] = s.value; ppRender(); }; });
}

// ---------- One asset's panel: every step, with tick and N/A ----------

function ppOpen(id) {
    const n = ppUI.byId && ppUI.byId.get(id);
    if (!n) return;
    const el = schedEnsureDrawer();
    if (typeof schedDrawerRowId !== 'undefined') schedDrawerRowId = null;
    const edit = ppCanEdit() && !ppUI.busy;
    const now = ppNow(n);
    const sameType = n.type ? ppUI.nodes.filter(x => x.type === n.type).length : 1;
    const btn = (act, step, label, cls) => `<button type="button" class="btn ${cls || 'btn-outline'} pp-act" data-ppact="${act}" data-ppstep="${step}"${edit ? '' : ' disabled'}>${label}</button>`;
    const phaseNa = p => ppUI.na.get(n.id + '|phase_' + p.k);
    const phases = PP_PHASES.map(p => {
        const pna = phaseNa(p) && phaseNa(p).state === 'na';
        return `<div class="lp-drawer-sec pp-dsec"><div class="pp-dhead"><span class="lbl">${p.label}${typeof ppPhaseHours === 'function' && ppPhaseHours(n, p.k) ? ' · ' + ppPhaseHours(n, p.k) + ' h' : ''}</span>
            ${btn(pna ? 'phase_applies' : 'phase_na', p.k, pna ? 'Phase applies' : 'Phase N/A', 'btn-ghost')}</div>
          <ul class="pp-dsteps">${p.steps.map(s0 => {
            const s = Object.assign({ phase: p.k }, s0);
            const st = ppStep(n, s);
            const own = ppUI.na.get(n.id + '|' + s.k);
            const acts = [];
            if (st.st !== 'na' && st.tickable) acts.push(ppTicked(n.id, s) ? btn('open', s.k, 'Undo') : btn('done', s.k, 'Mark done', 'btn-primary'));
            if (st.st === 'na') { if (!pna || (own && own.state === 'na')) acts.push(btn('applies', s.k, 'Applies')); }
            else acts.push(btn('na', s.k, 'N/A', 'btn-ghost'));
            return `<li class="pp-dstep"><span class="pp-dl">${ppChip(n, s)}<span><span class="pp-dt">${ppEsc(s.label)}${typeof ppHours === 'function' && ppHours(n, s.k) != null ? ` <span class="lp-muted">· ${ppHours(n, s.k)} h${ppCxa(n, s.k) ? ` · ${ppCxa(n, s.k)} CxA` : ''}</span>` : ''}</span>${st.hint ? `<span class="pp-sub">${ppEsc(st.hint)}</span>` : ''}${st.linked && st.st !== 'done' ? `<button type="button" class="pp-link" data-ppgo="${ppEsc(st.linked)}">Open ${ppEsc((ppUI.byId.get(st.linked) || {}).tag)}</button>` : ''}</span></span><span class="pp-dacts">${acts.join('')}</span></li>`;
          }).join('')}</ul></div>`;
    }).join('');
    const hist = (ppUI.hist.get(n.id) || []).slice(0, 12);
    const stepName = k => k.startsWith('phase_') ? (PP_PHASES.find(p => 'phase_' + p.k === k) || {}).label || k : (PP_STEPS.find(s => s.k === k) || {}).label || k;
    const stateName = { done: 'Marked done', open: 'Undone', na: 'Marked N/A', applies: 'Applies again' };
    el.innerHTML = `
      <div class="al-card lp-drawer-card pp-drawer">
        <div class="lp-drawer-top"><span class="lbl">Progression</span><button type="button" class="icon-btn" aria-label="Close details" data-ppclose="1">${SCHED_ICON_X}</button></div>
        <div class="detail-band"><span class="lp-drawer-ref">${ppEsc(n.tag)}</span><h2>${ppEsc(n.title || n.type || n.tag)}</h2><div class="lp-drawer-badge">${ppBadge(PP_NOW[now.k][0], PP_NOW[now.k][1])}${now.next ? ` <span class="lp-muted">Next: ${ppEsc(now.next)}</span>` : ''}</div></div>
        <dl class="lp-drawer-fields">${[['Type', n.type], ['Section', n.section], ['Fed from', n.fed || 'Source (no feeder)'], ['LaunchPad asset', n.assetName || 'Not matched'], ['Steps from', ppUI.src === 'generic' ? 'Generic baseline (all ticked by hand)' : 'CxAlloy'], ['CxAlloy', n.cx.found ? 'Checklists and tests found' : 'No CxAlloy asset found']].map(([k, v]) => `<div><dt>${k}</dt><dd>${v ? ppEsc(v) : '<span class="lp-muted">—</span>'}</dd></div>`).join('')}</dl>
        ${ppCanEdit() ? `<div class="lp-drawer-sec pp-opts">
            <label class="lp-form-lab" for="pp-note">Note for the log (optional)</label><input id="pp-note" class="input" type="text" maxlength="300" placeholder="Why, e.g. delivered pre-assembled" value="${ppEsc(ppUI.note)}">
            ${n.type && sameType > 1 ? `<label class="pp-check"><input type="checkbox" id="pp-bytype"${ppUI.byType ? ' checked' : ''}> Apply N/A changes to all ${sameType} ${ppEsc(n.type)} assets</label>` : ''}
          </div>` : '<div class="lp-drawer-sec"><span class="lp-muted">Viewers can see the progression. Editors and admins tick steps.</span></div>'}
        ${phases}
        <div class="lp-drawer-sec"><span class="lbl">History</span>${hist.length ? `<ul class="pp-hist">${hist.map(r => `<li><strong>${ppEsc(stepName(r.step))}</strong> · ${ppEsc(stateName[r.state] || r.state)} · ${ppEsc(r.created_by)} · ${ppEsc(new Date(r.created_at).toLocaleString())}${r.note ? `<br><span class="lp-muted">${ppEsc(r.note)}</span>` : ''}</li>`).join('')}</ul>` : '<p class="lp-muted" style="margin: 0;">Nothing ticked yet.</p>'}</div>
      </div>`;
    el.hidden = false;
    el.onclick = e => {
        const t = e.target;
        if (t.closest('[data-ppclose]')) { ppUI.sel = null; schedCloseDrawer(); ppRender(); return; }
        const go = t.closest('[data-ppgo]'); if (go) { ppUI.sel = go.dataset.ppgo; ppRender(); ppOpen(ppUI.sel); return; }
        const a = t.closest('[data-ppact]'); if (a && !a.disabled) ppAct(n, a.dataset.ppact, a.dataset.ppstep);
    };
    const note = el.querySelector('#pp-note'); if (note) note.oninput = () => { ppUI.note = note.value; };
    const bt = el.querySelector('#pp-bytype'); if (bt) bt.onchange = () => { ppUI.byType = bt.checked; };
}

async function ppAct(n, act, step) {
    if (!ppCanEdit() || ppUI.busy) return;
    const isNa = /na$|applies$/.test(act);
    const phase = act.startsWith('phase_');
    const state = phase ? act.slice(6) : act;
    const stepKey = phase ? 'phase_' + step : step;
    const targets = isNa && ppUI.byType && n.type ? ppUI.nodes.filter(x => x.type === n.type) : [n];
    const what = phase ? (PP_PHASES.find(p => p.k === step) || {}).label : (PP_STEPS.find(s => s.k === step) || {}).label;
    if (targets.length > 1 && !confirm(`${state === 'na' ? 'Mark' : 'Set'} "${what}" ${state === 'na' ? 'N/A' : 'as applying'} for all ${targets.length} ${n.type} assets?`)) return;
    const note = (ppUI.note || '').trim().slice(0, 300) || null;
    const rows = targets.map(x => ({ project_key: ppUI.key, subject: x.id, step: stepKey, state, note }));
    ppUI.busy = true;
    ppOpen(n.id);
    try {
        const { data, error } = await _supabase.from('launchpad_powerflow_progress').insert(rows).select('id, subject, step, state, note, created_by, created_at');
        if (error) throw error;
        ppUI.rows = (data || []).slice().reverse().concat(ppUI.rows);
        ppUI.note = '';
        ppIndex();
    } catch (e) {
        console.warn('Progression step could not be saved', e);
        alert('That change could not be saved. Check your connection and try again.');
    } finally {
        ppUI.busy = false;
        ppRender();
        ppOpen(n.id);
    }
}

function ppExport() {
    lpOpenExportPanel({ title: 'Export the progression', report: 'Power Flow Progression · ' + PP_SRC[ppUI.src], slug: 'power-flow-progression',
        cols: [['tag', 'Tag'], ['title', 'Description'], ['type', 'Type'], ['section', 'Section'], ['fed', 'Fed from'], ['now', 'Phase now'], ['next', 'Next step']].concat(PP_STEPS.map(s => [s.k, s.label]), PP_STEPS.map(s => ['h_' + s.k, s.label + ' hours']), PP_STEPS.map(s => ['c_' + s.k, s.label + ' CxA people']), PP_PHASES.map(p => ['ph_' + p.k, p.k + ' hours'])),
        filtered: () => ppFiltered(), all: () => ppUI.nodes.slice(),
        value: (n, k) => {
            if (k === 'now') return PP_NOW[ppNow(n).k][1];
            if (k === 'next') return ppNow(n).next;
            if (k.startsWith('c_')) { const c = typeof ppCxa === 'function' ? ppCxa(n, k.slice(2)) : null; return c == null ? '' : c; }
            if (k.startsWith('h_')) { const h = typeof ppHours === 'function' ? ppHours(n, k.slice(2)) : null; return h == null ? '' : h; }
            if (k.startsWith('ph_')) return typeof ppPhaseHours === 'function' ? ppPhaseHours(n, k.slice(3)) || '' : '';
            const s = PP_STEPS.find(x => x.k === k);
            if (s) { const st = ppStep(n, s); return st.st === 'done' && !st.live ? 'Done' : st.text; }
            return n[k];
        } });
}

// ---------- Shell hooks ----------

function ppEnsureMount() {
    let host = document.getElementById('pfprogress-view');
    if (!host) {
        host = document.createElement('div');
        host.id = 'pfprogress-view';
        host.style.display = 'none';
        (document.getElementById('app-body') || document.body).appendChild(host);
    }
    if (!document.getElementById('pp-ds')) host.innerHTML = '<div id="pp-ds" class="lp-ds eq-ds pp-ds"></div>';
}

if (typeof switchMainView === 'function') {
    const _ppSwitch = switchMainView;
    switchMainView = function (viewType, btn) {
        const v = document.getElementById('pfprogress-view');
        if (v) v.style.display = 'none';
        if (viewType === 'pfprogress') ppEnsureMount();
        return _ppSwitch(viewType, btn);
    };
}
if (typeof schedBandActions === 'function') {
    const _ppBand = schedBandActions;
    schedBandActions = function (viewType) {
        _ppBand(viewType);
        if (viewType !== 'pfprogress') return;
        const box = document.getElementById('page-band-actions');
        if (box) box.innerHTML = `<button type="button" class="btn btn-outline" onclick="ppOpenMatrix()">Matrix template</button><button type="button" class="btn btn-outline" onclick="ppLoad(true)">Refresh</button><button type="button" class="btn btn-outline" onclick="ppExport()"><svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M8 2v8M4.5 6.5 8 10l3.5-3.5M3 13h10" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>Export</button>`;
    };
}
if (typeof updatePageBand === 'function') {
    const _ppUpd = updatePageBand;
    updatePageBand = function (viewType, navBtn) {
        _ppUpd(viewType, navBtn);
        if (viewType === 'pfprogress') { ppEnsureMount(); ppRender(); ppLoad(); }
    };
}
