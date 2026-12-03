// Dashboard screen (ArcLab redesign, ARC-532).
//
// Reads the project's synced commissioning data (launchpad_dashboard_data)
// and the Friday checklist snapshots (launchpad_checklist_snapshots),
// read-only, and draws the canvas Dashboard: filters, then the Overview,
// Issue tracking, Checklists, Functional tests and Equipment tabs. Charts are
// plain SVG and HTML, so this screen never waits on Plotly. The Overview also
// summarises the Schedule, The Bridge and Tamper Seals from whatever those
// screens already have loaded; it adds no reads of its own for them.
//
// The old Plotly dashboard (dashboard.js) stays reachable from the page band
// ("Classic dashboard") and is only loaded when it is opened.
//
// Vocabulary rules are copied from dashboard.js (see DASHBOARD-README.md):
// keep them in step with that file.

const DB_COMPLETE_STATUSES = ['Finished', 'Checklist Complete', 'Verified', 'Verified - Not Included in Sampling'];
const DB_VERIFIED_STATUSES = ['Finished', 'Verified', 'Verified - Not Included in Sampling'];
const DB_TEST_PASS_STATUSES = ['Passed'];
const DB_TEST_FAIL_STATUSES = ['Failed'];
const DB_ISSUE_STATUS_ORDER = ['Open', 'In Progress', 'Pending Review', 'Closed'];
const DB_ISSUE_OPEN_STATUSES = ['Open', 'In Progress', 'Pending Review'];
const DB_LEVEL_ORDER = ['L2', 'L3', 'L4', 'FAT', 'Pre-Functional', 'Functional', 'Documentation Review', 'Closeout'];
const DB_UNASSIGNED = ['not assigned yet', 'not assigned', '', 'nan', 'none'];
const DB_TABS = [['overview', 'Overview'], ['issues', 'Issue tracking'], ['checklists', 'Checklists'], ['tests', 'Functional tests'], ['equipment', 'Equipment']];
const DB_DAY = 86400000;
// Gating Issues: the same test the Schedule's open item rules use (priority
// high / critical / gating / urgent / 1). Everything else is Non-Gating.
const dbGating = i => typeof schedGatingIssue === 'function' ? schedGatingIssue(i) : /high|critical|gating|urgent|^1\b/i.test(i.priority || '');
const DB_WEEK = 7 * DB_DAY;
// Canvas labels for each state, used where records are counted by state.
const DB_LABELS = {
    issues: { notStarted: 'Open', inProgress: 'In progress', partial: 'Pending review', closed: 'Closed' },
    checklists: { notStarted: 'Not started', inProgress: 'In progress', partial: 'Checklist complete', success: 'Verified' },
    tests: { notStarted: 'Not started', inProgress: 'In progress', success: 'Passed', failure: 'Failed' },
    equipment: { notStarted: 'Not delivered', partial: 'Delivered', inProgress: 'Installation in progress', success: 'Released', failure: 'On hold' }
};
const DB_ICON_DOWN = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M8 2v8M4.5 6.5 8 10l3.5-3.5M3 13h10" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const DB_ICON_REFRESH = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M13 8a5 5 0 1 1-1.5-3.5M13 2.5V5h-2.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';

const dbUI = { key: null, loading: false, error: '', data: null, syncedAt: null, snaps: [], tab: 'overview', f: {}, more: {}, q: {}, thresh: 30, eqB: '', eqF: '', eqS: '', eqInc: false, sel: null, recs: {}, classic: false, fOpen: false, pop: null, ovMore: null, ovLists: {} };
const DB_OV_LIM = 3; // items shown in each Overview card list; "+ N more" opens the rest
const dbEsc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const dbIsBad = v => v === null || v === undefined || ['', 'nan', 'none', '0'].includes(String(v).trim().toLowerCase());
const dbUniq = a => [...new Set(a)];
const dbIsComplete = c => c.is_verified === true || DB_COMPLETE_STATUSES.includes(c.status);
const dbIsVerified = c => c.is_verified === true || DB_VERIFIED_STATUSES.includes(c.status);
const dbPass = t => DB_TEST_PASS_STATUSES.includes(t.status);
const dbFail = t => DB_TEST_FAIL_STATUSES.includes(t.status);
const dbUnitOf = a => { const m = String(a || '').match(/^([A-Za-z]+\d+)/); return m ? m[1] : null; };
const dbDaysOpen = i => +i.days_open || 0;
const dbPct = (n, d) => d ? Math.round(n / d * 100) : 0;
const dbPlural = (n, w, ws) => n + ' ' + (n === 1 ? w : (ws || w + 's'));
const dbPaceKey = () => 'ca_pace_target_' + ((window.LP_CONFIG && window.LP_CONFIG.projectKey) || '');

// Distinct values, known ones first in the given order, the rest A to Z.
function dbOrderVals(values, preferred) {
    const present = dbUniq(values).filter(v => !dbIsBad(v));
    const known = (preferred || []).filter(v => present.includes(v));
    return known.concat(present.filter(v => !known.includes(v)).sort());
}
function dbSev(p) {
    p = String(p || '').toLowerCase();
    if (['critical', 'p0', 'high'].some(x => p.includes(x))) return 0;
    if (['moderate', 'p1', 'medium'].some(x => p.includes(x))) return 1;
    if (['low', 'p2', 'minor'].some(x => p.includes(x))) return 2;
    return 3;
}
// A date from the data, as local midnight ('YYYY-MM-DD' is not read as UTC).
function dbDay(v) {
    if (!v) return null;
    const s = String(v);
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
    const d = m ? new Date(+m[1], +m[2] - 1, +m[3]) : new Date(s);
    if (isNaN(d)) return null;
    d.setHours(0, 0, 0, 0);
    return d;
}
const dbToday = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };
const dbIso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const dbFmt = (d, long) => d ? d.toLocaleDateString('en-US', long ? { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' } : { month: 'short', day: 'numeric' }) : '';
const dbFmtY = v => { const d = dbDay(v); return d ? d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : ''; };
const dbMonday = d => { const x = new Date(d); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; };
function dbAssigned(r) {
    const n = String(r.assigned_name || '').trim(), c = String(r.assigned_company || '').trim();
    return n && c && n !== c ? `${n} (${c})` : (c || n);
}

// Each record's canvas state (badge colour); the badge keeps the project's word.
function dbIssueState(s) {
    s = String(s || '');
    if (s === 'Closed' || /void|cancel/i.test(s)) return 'closed';
    if (/pending/i.test(s)) return 'partial';
    if (/progress/i.test(s)) return 'inProgress';
    return 'notStarted';
}
function dbChkState(c) {
    if (dbIsVerified(c)) return 'success';
    if (dbIsComplete(c)) return 'partial';
    if (/progress|to verify|review/i.test(String(c.status || ''))) return 'inProgress';
    return 'notStarted';
}
function dbTestState(t) {
    if (dbPass(t)) return 'success';
    if (dbFail(t)) return 'failure';
    if (/progress|partial/i.test(String(t.status || ''))) return 'inProgress';
    return 'notStarted';
}
// Same mapping as the Equipment Tracker (eqCxState in equipment-ui.js), so an
// asset has the same status on both screens.
function dbEqState(s) {
    if (typeof eqCxState === 'function') return eqCxState(s) || 'notStarted';
    s = String(s || '');
    if (/released/i.test(s)) return 'success';
    if (/^delivered/i.test(s)) return 'partial';
    if (/install/i.test(s)) return 'inProgress';
    return 'notStarted';
}
function dbBadge(state, label, size) {
    if (!(window.ArcLab && ArcLab.createStatusBadge)) return dbEsc(label);
    return ArcLab.createStatusBadge(state, { label: String(label || ''), size: size || 'compact' }).outerHTML;
}

// ---------- Data (read-only) ----------
function dbClient() {
    if (window.launchpadSupabaseClient) return window.launchpadSupabaseClient;
    return typeof _supabase !== 'undefined' ? _supabase : null;
}

async function dbLoad(force) {
    const key = window.LP_CONFIG && LP_CONFIG.projectKey;
    const supa = dbClient();
    if (!key || !supa || dbUI.loading || (dbUI.key === key && !force)) return;
    dbUI.loading = true;
    if (dbUI.key !== key) { dbUI.data = null; dbUI.snaps = []; dbUI.f = {}; dbUI.more = {}; dbUI.q = {}; dbUI.eqB = ''; dbUI.eqF = ''; }
    dbUI.key = key;
    dbUI.error = '';
    dbRender();
    try {
        const { data: row, error } = await supa.from('launchpad_dashboard_data').select('data, synced_at').eq('project_key', key).maybeSingle();
        if (error) throw error;
        const data = (row && row.data) || {};
        if (data.error) throw new Error(data.error);
        ['equipment', 'companies', 'issues', 'checklists', 'tests'].forEach(k => { if (!Array.isArray(data[k])) data[k] = []; });
        const snaps = [];
        try {
            for (let from = 0; from < 50000; from += 1000) {
                const { data: s, error: e2 } = await supa.from('launchpad_checklist_snapshots')
                    .select('snapshot_date, type_name, discipline, assigned_company, status, checklist_count')
                    .eq('project_key', key).order('snapshot_date').range(from, from + 999);
                if (e2) throw e2;
                snaps.push(...(s || []));
                if (!s || s.length < 1000) break;
            }
        } catch (e) { console.warn('Checklist snapshots unavailable; Path to Completion will show no history.', e); }
        if (dbUI.key !== key) return;
        dbUI.data = data;
        dbUI.syncedAt = data.data_synced_at || (row && row.synced_at) || null;
        dbUI.snaps = snaps;
    } catch (e) {
        console.warn('Dashboard data could not be loaded', e);
        dbUI.error = 'The dashboard data could not be loaded. Check your connection and refresh.';
    } finally {
        dbUI.loading = false;
        dbRender();
    }
}

// Filtered record sets for the current filters.
function dbModel() {
    const d = dbUI.data;
    ['issues', 'checklists', 'tests', 'equipment'].forEach(k => (d[k] || []).forEach((r, i) => { if (r.__i === undefined) r.__i = i; }));
    const eqById = new Map(d.equipment.map(e => [String(e.equipment_id), e]));
    const phaseOf = r => r.building_phase || (eqById.get(String(r.asset_key)) || {}).building_phase || 'Unknown';
    const assetOf = r => r.asset_name || (eqById.get(String(r.asset_key)) || {}).name || '';
    // One level across the whole project says nothing: group by type_name.
    const flat = dbUniq(d.checklists.map(c => c.level)).length <= 1 && d.checklists.some(c => c.type_name);
    const chkAll = flat ? d.checklists.map(c => Object.assign({}, c, { level: c.type_name || 'Untyped' })) : d.checklists;
    const f = dbUI.f;
    const has = k => f[k] && f[k].length;
    const keep = (r, tab, opt) => {
        if (has('disc') && !f.disc.includes(r.discipline)) return false;
        if (!opt.noCon && has('con') && !f.con.includes(r.assigned_company)) return false;
        if (has('phase') && !f.phase.includes(phaseOf(r))) return false;
        // A tab's own Status filter (and the checklist Level filter) only
        // applies on that tab, where the filter panel shows it; on other tabs
        // (Overview included) it would change numbers with no sign of why.
        if (!opt.noStatus && dbUI.tab === tab && has('stat_' + tab) && !f['stat_' + tab].includes(r.status)) return false;
        if (tab === 'checklists' && dbUI.tab === 'checklists' && has('level') && !f.level.includes(r.level)) return false;
        return true;
    };
    return {
        d, eqById, phaseOf, assetOf, chkAll,
        iss: d.issues.filter(r => keep(r, 'issues', {})),
        // Open-issue counts on tests and equipment ignore the Issue status filter.
        issAny: d.issues.filter(r => keep(r, 'issues', { noStatus: true })),
        chk: chkAll.filter(r => keep(r, 'checklists', {})),
        tst: d.tests.filter(r => keep(r, 'tests', {})),
        // Equipment rows carry no contractor, so that filter is not applied.
        eq: d.equipment.filter(r => keep(r, 'equipment', { noCon: true }))
    };
}

// ---------- Small render helpers ----------
const dbH2 = (t, sub) => `<div class="db-sec"><h2>${t}</h2>${sub ? `<span class="lp-muted">${sub}</span>` : ''}</div>`;
const dbCard = (title, inner, extra) => `<section class="al-card db-card"${extra || ''}>${title ? `<h3>${title}</h3>` : ''}${inner}</section>`;
const dbStats = list => `<div class="stats-grid">${list.map(s => `<div class="al-card al-stat"><div class="al-stat__label">${s[0]}</div><div class="al-stat__value">${s[1]}${s[2] ? `<span class="al-stat__unit">${s[2]}</span>` : ''}</div>${s[3] ? `<div class="al-stat__source">${s[3]}</div>` : ''}</div>`).join('')}</div>`;
const dbMinis = list => `<div class="db-minis">${list.map(m => `<div class="db-mini"><span class="lbl">${m[0]}</span><span class="db-mini-v">${m[1]}</span><span class="lp-muted">${m[2] || ''}</span></div>`).join('')}</div>`;
const dbLegend = items => items.length ? `<div class="db-legend">${items.map(x => `<span><span class="dot ${x[1]}"></span>${dbEsc(x[0])}</span>`).join('')}</div>` : '';

function dbBars(pairs, cls, unit, lw) {
    if (!pairs.length) return '<span class="lp-muted">Nothing to show with these filters.</span>';
    const mx = Math.max(1, ...pairs.map(p => p[1]));
    return `<div class="db-bars" style="--lw: ${lw || 120}px;">${pairs.map(p => `<div class="db-bar" title="${dbEsc(p[0] + ': ' + p[1] + ' ' + unit)}"><span class="db-bar-l">${dbEsc(p[0])}</span><span class="db-bar-t"><span class="db-fill ${p[2] || cls}" style="width: ${(p[1] / mx * 88).toFixed(1)}%;"></span><span class="db-num">${p[1]}</span></span></div>`).join('')}</div>`;
}
function dbStack(rows, unit, lw) {
    if (!rows.length) return '<span class="lp-muted">Nothing to show with these filters.</span>';
    const tot = r => r.parts.reduce((a, p) => a + p[1], 0);
    const mx = Math.max(1, ...rows.map(tot));
    return `<div class="db-bars" style="--lw: ${lw || 120}px;">${rows.map(r => {
        const t = tot(r); const parts = r.parts.filter(p => p[1] > 0);
        const say = `${r.label}: ${t} ${unit}` + (parts.length ? ', ' + parts.map(p => `${p[0]} ${p[1]}`).join(', ') : '');
        return `<div class="db-bar"><span class="db-bar-l" title="${dbEsc(r.label)}">${dbEsc(r.label)}</span><span class="db-bar-t"><span class="db-stack" role="img" aria-label="${dbEsc(say)}" style="width: ${(t / mx * 88).toFixed(1)}%;">${parts.map(p => `<span class="${p[2]}" style="flex: ${p[1]} 1 0;" title="${dbEsc(r.label + ' · ' + p[0] + ': ' + p[1])}"></span>`).join('')}</span><span class="db-num">${t}</span></span></div>`;
    }).join('')}</div>`;
}
function dbDonut(parts, center, sub, aria) {
    const C = 2 * Math.PI * 60; const tot = parts.reduce((a, p) => a + p[1], 0) || 1; let cum = 0;
    const n = parts.filter(p => p[1]).length;
    const segs = parts.filter(p => p[1]).map(p => {
        const frac = p[1] / tot; const dash = Math.max(frac * C - (n > 1 ? 2 : 0), 0.5);
        const s = `<circle class="s-${p[2]}" cx="80" cy="80" r="60" fill="none" stroke-width="18" stroke-dasharray="${dash.toFixed(2)} ${C.toFixed(2)}" stroke-dashoffset="${(-cum * C).toFixed(2)}" transform="rotate(-90 80 80)"><title>${dbEsc(p[0] + ': ' + p[1])}</title></circle>`;
        cum += frac; return s;
    }).join('');
    const say = aria + ': ' + parts.map(p => `${p[0]} ${p[1]}`).join(', ');
    return {
        svg: `<svg width="160" height="160" viewBox="0 0 160 160" role="img" aria-label="${dbEsc(say)}" class="db-donut"><circle class="db-track" cx="80" cy="80" r="60" fill="none" stroke="#f3f2ee" stroke-width="18"></circle>${segs}<text class="db-tstrong" x="80" y="78" text-anchor="middle" font-size="26" font-weight="600" fill="#141718">${dbEsc(center)}</text><text x="80" y="98" text-anchor="middle" font-size="12" fill="#6a675f">${dbEsc(sub)}</text></svg>`,
        rows: `<div class="db-drows">${parts.map(p => `<span class="db-drow"><span class="dot tone-${p[2]}"></span><span class="db-drow-l">${dbEsc(p[0])}</span><span class="db-num">${p[1]}</span><span class="db-drow-p">${Math.round(p[1] / tot * 100)}%</span></span>`).join('')}</div>`
    };
}
function dbAxis(max, h) {
    const top = 16, bot = h - 40; const step = Math.max(1, Math.ceil(max / 4)); const mx = step * 4;
    const Y = v => bot - v / mx * (bot - top);
    return { Y, grid: [0, 1, 2, 3, 4].map(i => `<line x1="48" x2="784" y1="${Y(i * step).toFixed(1)}" y2="${Y(i * step).toFixed(1)}" stroke="#e7e5df" stroke-width="1"></line><text x="40" y="${(Y(i * step) + 4).toFixed(1)}" text-anchor="end" font-size="11" fill="#6a675f">${i * step}</text>`).join('') };
}
function dbItems(list, empty, max) {
    const shown = max ? list.slice(0, max) : list;
    return `<div class="db-items">${shown.map(it => `<div class="db-item"><span class="ref-pill" title="${dbEsc(it.ref || '')}">${dbEsc(it.ref || '—')}</span><span class="db-item-t"><span class="db-item-title" title="${dbEsc(it.title)}">${dbEsc(it.title)}</span><span class="lp-muted">${dbEsc(it.sub)}</span></span>${dbBadge(it.state, it.label)}</div>`).join('')}${list.length ? '' : `<span class="lp-muted db-item-more">${empty}</span>`}</div>`;
}
// Rows shown so far for a paged table, and its "Show more" button.
function dbPage(key, rows, size) {
    const lim = dbUI.more[key] || size; const shown = rows.slice(0, lim); const left = rows.length - shown.length;
    return { rows: shown, foot: left > 0 ? `<div class="db-more"><span class="lp-muted">Showing ${shown.length} of ${rows.length}</span><button type="button" class="btn btn-outline" data-dbmore="${key}" data-dbsize="${size}">Show ${Math.min(size, left)} more</button></div>` : '' };
}
// cols: [key, label, opts] where opts.num right-aligns and opts.html skips escaping.
function dbTable(cols, rows, caption, pageKey, size) {
    const pg = dbPage(pageKey, rows, size || 10);
    return `<div class="view-box db-tbox"><table class="eq-table db-table"><caption class="lp-sr">${dbEsc(caption)}</caption><thead><tr>${cols.map(c => `<th scope="col"${c[2] && c[2].num ? ' class="num"' : ''}>${c[1]}</th>`).join('')}</tr></thead><tbody>${pg.rows.map(r => {
        const rec = r._rec ? ` data-dbrec="${dbEsc(r._rec)}" tabindex="0"${dbUI.sel === r._rec ? ' class="sel"' : ''}` : '';
        return `<tr${rec}>${cols.map(c => { const o = c[2] || {}; const v = r[c[0]]; return `<td${o.num ? ' class="num"' : ''}${o.wrap ? ' class="db-wrap"' : ''}>${o.html ? (v || '') : (v === '' || v == null ? '<span class="lp-muted">—</span>' : dbEsc(v))}</td>`; }).join('')}</tr>`;
    }).join('')}</tbody></table></div>${pg.foot}${rows.length ? '' : '<span class="lp-muted">Nothing to show with these filters.</span>'}`;
}

// ---------- Records (detail panel) ----------
function dbRecIssue(m, i) {
    const id = 'issue:' + i.__i;
    dbUI.recs[id] = { kind: 'Issue', ref: i.name, title: i.description || i.name || 'Issue', state: dbIssueState(i.status), label: i.status || 'Open', asset: m.assetOf(i),
        fields: [['Asset', m.assetOf(i)], ['Priority', i.priority], ['Division', i.discipline], ['Assigned to', dbAssigned(i)], ['Building phase', m.phaseOf(i)], ['Date created', dbFmtY(i.date_created)], ['In progress date', dbFmtY(i.in_progress_date)], ['Date closed', dbFmtY(i.date_closed)], ['Days open', i.days_open], ['Aging', i.aging_category]],
        long: i.description ? ['Description', i.description] : null };
    return id;
}
function dbRecChk(m, c) {
    const id = 'checklist:' + c.__i;
    dbUI.recs[id] = { kind: 'Checklist', ref: c.level, title: m.assetOf(c) || 'Checklist', state: dbChkState(c), label: c.status || 'Not started', asset: m.assetOf(c),
        fields: [['Asset', m.assetOf(c)], ['Level', c.level], ['Type', c.type_name], ['Discipline', c.discipline], ['Assigned to', c.assigned_company], ['Building phase', m.phaseOf(c)]] };
    return id;
}
function dbRecTest(m, t) {
    const id = 'test:' + t.__i;
    dbUI.recs[id] = { kind: 'Functional test', ref: t.name, title: t.asset_name || t.name || 'Functional test', state: dbTestState(t), label: t.status || 'Not started', asset: m.assetOf(t),
        fields: [['Asset', m.assetOf(t)], ['Unit', dbUnitOf(t.asset_name)], ['Attempts', t.attempt_count], ['Assigned to', t.assigned_name], ['Contractor', t.assigned_company], ['Discipline', t.discipline], ['Building phase', m.phaseOf(t)]] };
    return id;
}
function dbRecEq(e) {
    const id = 'equipment:' + e.__i;
    dbUI.recs[id] = { kind: 'Equipment', ref: e.name, title: e.type || e.name || 'Equipment', state: dbEqState(e.status), label: e.status || 'Not delivered', asset: e.name,
        fields: [['Type', e.type], ['Discipline', e.discipline], ['Space', e.space], ['Building', e.building_phase], ['Floor', e.floor_parsed], ['Checklists', e.cl_total], ['CL done', e.cl_done], ['Tests', e.ts_total], ['Tests passed', e.ts_passed], ['Issues', e.iss_total], ['Issues open', e.iss_open]] };
    return id;
}
function dbOpenRec(id) {
    const r = dbUI.recs[id];
    if (!r || typeof schedEnsureDrawer !== 'function') return;
    dbUI.sel = id;
    document.querySelectorAll('#db-ds tr[data-dbrec]').forEach(tr => tr.classList.toggle('sel', tr.dataset.dbrec === id));
    const el = schedEnsureDrawer();
    if (typeof schedDrawerRowId !== 'undefined') schedDrawerRowId = null;
    const x = typeof SCHED_ICON_X !== 'undefined' ? SCHED_ICON_X : '×';
    const canAsset = r.asset && typeof eqOpenAsset === 'function';
    el.innerHTML = `
      <div class="al-card lp-drawer-card">
        <div class="lp-drawer-top"><span class="lbl">${dbEsc(r.kind)}</span><button type="button" class="icon-btn" aria-label="Close details" onclick="schedCloseDrawer()">${x}</button></div>
        <div class="detail-band">${r.ref ? `<span class="lp-drawer-ref">${dbEsc(r.ref)}</span>` : ''}<h2>${dbEsc(r.title)}</h2><div class="lp-drawer-badge">${dbBadge(r.state, r.label, 'default')}</div></div>
        <dl class="lp-drawer-fields">${r.fields.map(([k, v]) => `<div><dt>${k}</dt><dd>${v === '' || v == null || v === 'Unknown' ? '<span class="lp-muted">—</span>' : dbEsc(v)}</dd></div>`).join('')}</dl>
        ${r.long ? `<div class="lp-drawer-sec"><span class="lbl">${r.long[0]}</span><p>${dbEsc(r.long[1])}</p></div>` : ''}
        ${canAsset ? `<div class="lp-drawer-asset"><span class="lp-drawer-asset-t"><span class="lbl">Asset</span><span class="lp-drawer-asset-tag">${dbEsc(r.asset)}</span></span><button type="button" class="btn btn-secondary" style="min-height: 36px;" data-dbasset="${dbEsc(r.asset)}">View asset</button></div>` : ''}
        <p class="lp-muted" style="margin: 0;">Read-only. Changes are made in CxAlloy and reach LaunchPad on the next sync.</p>
      </div>`;
    const b = el.querySelector('[data-dbasset]');
    if (b) b.onclick = () => { schedCloseDrawer(); eqOpenAsset(b.dataset.dbasset); };
    el.hidden = false;
    el.scrollTop = 0;
}

// ---------- Filters and tabs ----------
function dbFilterHtml(m) {
    const d = m.d; const tab = dbUI.tab; const f = dbUI.f;
    const all = [].concat(d.issues, d.checklists, d.tests, d.equipment);
    let cons = dbUniq(d.companies.map(c => c && c.name)).filter(x => !dbIsBad(x)).sort();
    if (!cons.length) cons = dbUniq([].concat(d.issues, d.checklists, d.tests).map(r => r.assigned_company)).filter(x => !dbIsBad(x) && !DB_UNASSIGNED.includes(String(x).trim().toLowerCase())).sort();
    const statusOf = { issues: dbOrderVals(d.issues.map(i => i.status), DB_ISSUE_STATUS_ORDER), checklists: dbOrderVals(d.checklists.map(c => c.status), ['Not Started', 'In Progress', 'GC to Verify', 'Checklist Complete', 'Verified', 'Verified - Not Included in Sampling', 'Finished']), tests: dbOrderVals(d.tests.map(t => t.status), DB_TEST_PASS_STATUSES.concat(DB_TEST_FAIL_STATUSES)), equipment: dbOrderVals(d.equipment.map(e => e.status), ['Released', 'Delivered', 'Installation in Progress']) };
    const statLabel = { issues: 'Issue status', checklists: 'Checklist status', tests: 'Test status', equipment: 'Equipment status' };
    const phases = dbUniq(d.equipment.map(e => e.building_phase)).filter(x => x && x !== 'Unknown').sort().concat(['Unknown']);
    // Multi-select dropdown (canvas .dfp-*): "All", the one value, or "N selected".
    const pop = (key, label, values) => {
        if (!values.length) return '';
        const cur = (f[key] || []).filter(v => values.includes(v));
        const open = dbUI.pop === key;
        const text = !cur.length ? 'All' : cur.length === 1 ? cur[0] : cur.length + ' selected';
        const id = 'db-pop-' + key.replace(/[^a-z0-9_]/gi, '');
        return `<span class="dfp-wrap"><span class="lbl dfp-lab" id="${id}-l">${label}</span><button type="button" class="dfp-btn${cur.length ? ' has' : ''}" aria-haspopup="listbox" aria-expanded="${open}" aria-labelledby="${id}-l ${id}-v" data-dbpop="${key}"><span class="dfp-val" id="${id}-v">${dbEsc(text)}</span><svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true"><path d="M3 4.5 6 7.5l3-3" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg></button>` +
            (open ? `<button type="button" class="dd-back" aria-label="Close menu" data-dbpopclose="1"></button><div class="dfp-pop" role="listbox" aria-multiselectable="true" aria-label="${label}">${values.map(v => `<button type="button" class="dfp-opt${cur.includes(v) ? ' on' : ''}" role="option" aria-selected="${cur.includes(v)}" data-dbchip="${key}" data-v="${dbEsc(v)}"><span class="dfp-box" aria-hidden="true"></span><span>${dbEsc(v)}</span></button>`).join('')}<div class="dfp-foot"><button type="button" class="dfp-link" data-dbpopclear="${key}">Clear</button><button type="button" class="btn btn-primary" style="min-height: 30px; padding: 0 12px;" data-dbpopclose="1">Done</button></div></div>` : '') + '</span>';
    };
    const n = Object.keys(f).reduce((a, k) => a + (f[k] || []).length, 0);
    const count = { issues: [m.iss.length, d.issues.length, 'issues'], checklists: [m.chk.length, d.checklists.length, 'checklists'], tests: [m.tst.length, d.tests.length, 'tests'], equipment: [m.eq.length, d.equipment.length, 'equipment'] }[tab];
    const summary = n ? `${dbPlural(n, 'filter')} on` + (count ? ` · ${count[0]} of ${count[1]} ${count[2]}` : '') : 'No filters on';
    return `<div class="filter-dock db-dock" role="region" aria-label="Filters">
      <div class="db-dock-row"><button type="button" class="btn btn-outline fbtn${n ? ' on' : ''}" aria-expanded="${dbUI.fOpen}" aria-controls="db-fpanel" data-dbfilters="1">Filters${n ? `<span class="fbadge">${n}</span>` : ''}</button>${n ? '<button type="button" class="fclear" data-dbclear="1">Clear all</button>' : ''}<span class="cap-s db-fsum">${summary}</span><span class="db-dock-end"><span class="db-asof" id="db-asof">${dbEsc(dbAsOf())}</span><button type="button" class="btn btn-outline" data-dbrefresh="1">${DB_ICON_REFRESH}Refresh data</button></span></div>
      ${dbUI.fOpen ? `<div id="db-fpanel" class="fpanel" role="group" aria-label="All filters">
        <div class="dfp-row">
          ${pop('disc', 'Division / discipline', dbUniq(all.map(r => r.discipline)).filter(x => !dbIsBad(x)).sort())}
          ${tab !== 'equipment' ? pop('con', 'Contractor / assigned to', cons) : ''}
          ${tab !== 'overview' ? pop('stat_' + tab, statLabel[tab], statusOf[tab]) : ''}
          ${tab === 'checklists' ? pop('level', 'Checklist level', dbOrderVals(m.chkAll.map(c => c.level), DB_LEVEL_ORDER)) : ''}
          ${pop('phase', 'Building phase', phases)}
        </div>
        <div class="fpanel-foot"><span class="cap-s">${summary}${tab === 'overview' ? ' · Status filters change with each tab.' : ''}</span><button type="button" class="btn btn-primary" style="min-height: 34px;" data-dbfilters="1">Done</button></div>
      </div>` : ''}
    </div>`;
}
const dbTabsHtml = () => `<div class="db-tabs" role="tablist" aria-label="Dashboard sections">${DB_TABS.map(t => `<button type="button" role="tab" id="db-tab-${t[0]}" class="db-tab${dbUI.tab === t[0] ? ' on' : ''}" aria-selected="${dbUI.tab === t[0]}" aria-controls="db-panel" tabindex="${dbUI.tab === t[0] ? 0 : -1}" data-dbtab="${t[0]}">${t[1]}</button>`).join('')}</div>`;

// ---------- Overview ----------
function dbScheduleWeek() {
    if (typeof __lastScheduleData === 'undefined' || !Array.isArray(__lastScheduleData)) return null;
    const mon = dbMonday(new Date()); const sun = new Date(mon); sun.setDate(mon.getDate() + 6);
    const from = dbIso(mon), to = dbIso(sun), today = dbIso(dbToday());
    const stateOf = r => typeof schedStateFrom === 'function' ? schedStateFrom(r.result, String(r.status || '').replace(/<[^>]*>/g, ' ')) : 'notStarted';
    const live = __lastScheduleData.filter(r => (String(r.activity || '').trim() || String(r.asset || '').trim()) && (!r.line_status || r.line_status === 'live'));
    const week = live.filter(r => String(r.day_label || '') >= from && String(r.day_label || '') <= to).map(r => Object.assign({ _st: stateOf(r) }, r));
    return { week, from: mon, to: sun, today: week.filter(r => String(r.day_label) === today) };
}
function dbBridgeNow() {
    const key = window.LP_CONFIG && LP_CONFIG.projectKey;
    if (typeof brUI === 'undefined' || brUI.key !== key || brUI.loading || brUI.error || !brUI.items || !brUI.items.length) return null;
    const live = brUI.items.filter(x => x.status !== 'closed');
    const todayMs = dbToday().getTime();
    let ms = null, req = live;
    const list = brUI.ms && !brUI.msErr ? (brUI.ms.milestones || []).slice().sort((a, b) => a.t - b.t) : [];
    if (list.length) {
        ms = list.find(k => k.t >= todayMs) || list[list.length - 1];
        try {
            const M = brUI.ms._model(); const byId = new Map(brUI.items.map(x => [String(x.id), x]));
            req = [...M.reqOf(ms)].map(id => byId.get(String(id))).filter(x => x && x.status !== 'closed');
        } catch (e) { ms = null; req = live; }
    }
    return { live, ms, req, todayMs };
}
function dbSealsNow() {
    const key = window.LP_CONFIG && LP_CONFIG.projectKey;
    if (typeof tsUI === 'undefined' || typeof tsState !== 'function' || tsUI.key !== key || tsUI.loading || tsUI.error) return null;
    return tsUI.rows || [];
}
// Overview card lists show DB_OV_LIM items; the full list is kept for the "+ N more" dialog.
const DB_OV_MORE = {
    today: ['Schedule · this week', 'Today’s lines', 'data-dbnav="schedule"', 'Open Schedule'],
    blocked: ['The Bridge', 'Blocked or at risk', 'data-dbnav="bridge"', 'Open The Bridge'],
    broken: ['Tamper seals', 'Broken seals to re-seal', 'data-dbnav="tamperseals"', 'Open Tamper Seals'],
    issues: ['Issues', 'Open issues, oldest high priority first', 'data-dbtab="issues"', 'Open Issue tracking']
};
function dbOvList(key, list, empty) { dbUI.ovLists[key] = list; return dbItems(list, empty, DB_OV_LIM); }
function dbOvCard(title, body, moreKey, openAttr, openLabel) {
    const extra = moreKey && body.includes('db-items') ? (dbUI.ovLists[moreKey] || []).length - DB_OV_LIM : 0;
    return `<section class="ov-card"><h3>${title}</h3><div class="ov-body">${body}</div><div class="ov-foot">${extra > 0 ? `<button type="button" class="ov-more" data-dbovmore="${moreKey}" aria-haspopup="dialog">+ ${extra} more</button>` : ''}<span class="ov-gap"></span><button type="button" class="ov-open" ${openAttr}>${openLabel} →</button></div></section>`;
}
function dbOvModal() {
    const k = dbUI.ovMore; const mm = DB_OV_MORE[k];
    if (!mm) return '';
    const list = dbUI.ovLists[k] || [];
    return `<button type="button" class="ov-back" aria-label="Close" data-dbmoreclose="1"></button>
      <section class="ov-modal" role="dialog" aria-modal="true" aria-labelledby="db-ovm-t">
        <div class="ov-mhead"><div class="ov-mtitle"><span class="lbl">${mm[0]}</span><h3 id="db-ovm-t">${mm[1]} (${list.length})</h3></div><button type="button" class="ov-x" aria-label="Close" data-dbmoreclose="1">×</button></div>
        <div class="ov-mbody">${dbItems(list, 'Nothing here.')}</div>
        <div class="ov-mfoot"><button type="button" class="btn btn-secondary" style="min-height: 36px;" data-dbmoreclose="1">Close</button><button type="button" class="btn btn-primary" style="min-height: 36px;" ${mm[2]}>${mm[3]} →</button></div>
      </section>`;
}

function dbOverview(m) {
    const { iss, chk, tst, eq } = m;
    const open = iss.filter(i => i.status !== 'Closed');
    const high = open.filter(dbGating).length;
    const ver = chk.filter(dbIsVerified).length, cdone = chk.filter(dbIsComplete).length;
    const passed = tst.filter(dbPass).length, failed = tst.filter(dbFail).length;
    // Only modules switched on for this project (lpModuleOn, index.html).
    const on = k => typeof lpModuleOn !== 'function' || lpModuleOn(k);
    const sched = on('schedule') ? dbScheduleWeek() : null; const br = on('bridge') ? dbBridgeNow() : null; const seals = on('tamperseals') ? dbSealsNow() : null;
    const BRL = typeof BR_STATE_LABELS !== 'undefined' ? BR_STATE_LABELS : { notStarted: 'Planned', partial: 'Ready', inProgress: 'In progress', success: 'Done', failure: 'Blocked', closed: 'Superseded' };
    const SL = typeof SCHED_STATE_LABELS !== 'undefined' ? SCHED_STATE_LABELS : { notStarted: 'Scheduled', inProgress: 'In progress', success: 'Complete', partial: 'Partial', failure: 'Failed', closed: 'Cancelled' };
    const daysTo = t => { const n = Math.round((t - dbToday().getTime()) / DB_DAY); return n === 0 ? 'Today' : n > 0 ? dbPlural(n, 'day') + ' to go' : dbPlural(-n, 'day') + ' ago'; };
    const kpis = [
        ['Open issues', open.length, '', high + ' Gating · ' + (open.length - high) + ' Non-Gating'],
        ['Checklists verified', dbPct(ver, chk.length), '%', `${ver} of ${chk.length}`],
        ['Tests passed', passed, '', `${failed} failed of ${tst.length}`],
        ['Equipment released', eq.filter(e => dbEqState(e.status) === 'success').length, '', 'of ' + eq.length]
    ];
    if (br) {
        const done = br.req.filter(x => x.status === 'success').length;
        kpis.push([br.ms ? dbEsc(br.ms.name) + ' readiness' : 'Bridge lines done', dbPct(done, br.req.length), '%', br.ms ? daysTo(br.ms.t) : `${done} of ${br.req.length}`]);
    }
    if (seals) kpis.push(['Broken seals', seals.filter(s => tsState(s.status) === 'failure').length, '', 'Need re-seal']);

    // Schedule this week.
    let schedHtml;
    if (!sched) schedHtml = '<p class="db-note">Open the Schedule to load this week\'s lines.</p>';
    else {
        const w = sched.week; const n = k => w.filter(r => r._st === k).length;
        schedHtml = dbMinis([['Lines', w.length, `${dbFmt(sched.from)} – ${dbFmt(sched.to)}`], ['Complete', n('success'), ''], ['In progress', n('inProgress'), ''], ['Failed or partial', n('failure') + n('partial'), 'May need a reschedule']]) +
            `<span class="lbl">Today’s lines</span>` + dbOvList('today', sched.today.map(r => ({ ref: r.time || '—', title: [r.activity, r.asset].filter(Boolean).join(' · '), sub: r.place || '', state: r._st, label: SL[r._st] })), 'Nothing scheduled today.');
    }
    // The Bridge.
    let brHtml, brTitle = 'The Bridge readiness';
    if (!br) brHtml = '<p class="db-note">Open The Bridge to load readiness.</p>';
    else {
        const order = ['success', 'inProgress', 'partial', 'notStarted', 'failure'];
        const done = br.req.filter(x => x.status === 'success').length; const p = dbPct(done, br.req.length);
        if (br.ms) brTitle = `The Bridge · ${dbEsc(br.ms.name)} readiness`;
        const cnt = k => br.req.filter(x => x.status === k).length;
        const soon = br.todayMs + DB_WEEK;
        const risk = br.live.filter(x => x.status === 'failure' || (x.critical && x.status !== 'success' && x.start <= soon)).sort((a, b) => a.start - b.start);
        brHtml = `<div class="db-ms"><div class="db-ms-n"><span class="db-big">${p}%</span><span class="lp-muted">${done} of ${br.req.length} lines done${br.ms ? ' · ' + dbFmt(new Date(br.ms.t), true) + ' · ' + daysTo(br.ms.t) : ''}</span></div>
            <div class="db-ms-bar"><div class="db-seg" role="img" aria-label="${dbEsc(order.filter(cnt).map(k => BRL[k] + ' ' + cnt(k)).join(', ') || 'No lines')}">${order.filter(cnt).map(k => `<span class="tone-${k}" style="flex: ${cnt(k)} 1 0;" title="${BRL[k]}: ${cnt(k)}"></span>`).join('')}</div>${dbLegend(order.filter(cnt).map(k => [BRL[k] + ' ' + cnt(k), 'tone-' + k]))}</div></div>` +
            dbMinis([['Ready to start', br.live.filter(x => x.status === 'partial').length, ''], ['Blocked', br.live.filter(x => x.status === 'failure').length, ''], ['Critical, not done', br.live.filter(x => x.critical && x.status !== 'success').length, 'On the critical path']]) +
            `<span class="lbl">Blocked or at risk</span>` + dbOvList('blocked', risk.map(x => ({ ref: x.asset, title: x.title + (x.contractor ? ' · ' + x.contractor : ''), sub: 'Starts ' + dbFmt(new Date(x.start)) + (x.critical ? ' · Critical path' : ''), state: x.status, label: BRL[x.status] })), 'Nothing blocked.');
    }
    // Tamper seals.
    let tsHtml;
    if (!seals) tsHtml = '<p class="db-note">Open Tamper Seals to load the seal log.</p>';
    else {
        const n = k => seals.filter(s => tsState(s.status) === k).length;
        const broken = seals.filter(s => tsState(s.status) === 'failure');
        tsHtml = dbMinis([['Applied', n('success'), ''], ['Broken', n('failure'), ''], ['Re‑inspection due', n('inProgress'), ''], ['Requested', n('notStarted'), 'Waiting on CCM']]) +
            `<span class="lbl">Broken seals to re-seal</span>` + dbOvList('broken', broken.map(s => ({ ref: '#' + (s.seal_number || ''), title: [s.asset_name, s.sub_area].filter(Boolean).join(' · '), sub: (s.break_date ? 'Broken ' + dbFmt(dbDay(s.break_date)) : 'Broken') + (s.break_reason ? ' · ' + s.break_reason : ''), state: 'failure', label: s.status || 'Broken' })), 'No broken seals.');
    }
    // Issues.
    // Same boundaries as the Issues tab (over 30 up to 60, ...); a fractional
    // day count falls in exactly one band.
    const bands = [['Under 30 days', -Infinity, 30], ['30–60 days', 30, 60], ['60–90 days', 60, 90], ['Over 90 days', 90, Infinity]];
    const top = open.slice().sort((a, b) => dbSev(a.priority) - dbSev(b.priority) || dbDaysOpen(b) - dbDaysOpen(a));
    const issHtml = dbMinis([['Gating Issues', high, 'Open'], ['Non-Gating Issues', open.length - high, 'Open'], ['Over 60 days', open.filter(i => dbDaysOpen(i) > 60).length, 'Escalate']]) +
        dbBars(bands.map(b => [b[0], open.filter(i => dbDaysOpen(i) > b[1] && dbDaysOpen(i) <= b[2]).length]), 'tone-petrol', 'open issues', 110) +
        `<span class="lbl">Oldest open, high priority first</span>` + dbOvList('issues', top.map(i => ({ ref: i.name, title: i.description || i.name, sub: [m.assetOf(i), dbPlural(dbDaysOpen(i), 'day'), i.priority].filter(Boolean).join(' · '), state: dbIssueState(i.status), label: i.status })), 'No open issues.');
    // Checklists.
    const pre = chk.filter(c => c.type_name === 'Pre-Functional'); const pv = pre.filter(dbIsVerified).length;
    let target = null; try { target = dbDay(localStorage.getItem(dbPaceKey())); } catch (e) { target = null; }
    const wl = target ? (target - dbToday()) / DB_WEEK : null;
    const preN = pre.length || chk.length; const preV = pre.length ? pv : ver;
    let req = ['—', 'Set a completion date on the Checklists tab'];
    if (preN - preV === 0) req = ['0', 'All verified'];
    else if (target && wl <= 0) req = ['—', 'Completion date has passed'];
    else if (target) req = [((preN - preV) / wl).toFixed(1), `${pre.length ? 'Pre-functional' : 'Checklists'} a week to ${dbFmt(target)}`];
    const co = ['notStarted', 'inProgress', 'partial', 'success']; const CL = DB_LABELS.checklists;
    const lvls = dbOrderVals(chk.map(c => c.level), DB_LEVEL_ORDER);
    const chkHtml = dbMinis([['Contractor complete', dbPct(cdone, chk.length) + '%', `${cdone} of ${chk.length}`], ['Verified', dbPct(ver, chk.length) + '%', `${ver} of ${chk.length}`], ['Required pace', req[0], req[1]]]) +
        dbStack(lvls.map(lv => ({ label: lv, parts: co.map(k => [CL[k], chk.filter(c => c.level === lv && dbChkState(c) === k).length, 'tone-' + k]) })), 'checklists', 90) + dbLegend(co.map(k => [CL[k], 'tone-' + k]));
    // Tests and equipment.
    const pr = tst.length ? passed / tst.length * 100 : 0;
    const eo = ['success', 'inProgress', 'partial', 'notStarted']; const EL = DB_LABELS.equipment;
    const ecount = k => eq.filter(e => dbEqState(e.status) === k).length;
    const teHtml = dbMinis([['Total', tst.length, ''], ['Passed', passed, ''], ['Failed', failed, ''], ['Outstanding', tst.length - passed - failed, '']]) +
        `<div class="db-pass"><span class="lbl">Pass rate ${pr.toFixed(1)}%</span><div class="db-meter" role="meter" aria-label="Pass rate" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pr.toFixed(1)}"><span class="tone-success" style="width: ${pr.toFixed(1)}%;"></span></div></div>` +
        `<span class="lbl">Equipment status</span>` + dbStack([{ label: 'All equipment', parts: eo.map(k => [EL[k], ecount(k), 'tone-' + k]) }], 'equipment', 100) + dbLegend(eo.filter(ecount).map(k => [EL[k] + ' ' + ecount(k), 'tone-' + k]));

    return dbH2('Project at a glance', 'The most important numbers from every module, as of today, ' + dbFmt(dbToday()) + ', ' + dbToday().getFullYear() + '.') + dbStats(kpis) +
        `<div class="db-grid db-grid-ov">
          ${on('schedule') ? dbOvCard('Schedule · this week', schedHtml, 'today', 'data-dbnav="schedule"', 'Open Schedule') : ''}
          ${on('bridge') ? dbOvCard(brTitle, brHtml, 'blocked', 'data-dbnav="bridge"', 'Open The Bridge') : ''}
          ${on('tamperseals') ? dbOvCard('Tamper seals', tsHtml, 'broken', 'data-dbnav="tamperseals"', 'Open Tamper Seals') : ''}
          ${dbOvCard('Issues', issHtml, 'issues', 'data-dbtab="issues"', 'Open Issue tracking')}
          ${dbOvCard('Checklists', chkHtml, '', 'data-dbtab="checklists"', 'Open Checklists')}
          ${dbOvCard('Functional tests and equipment', teHtml, '', 'data-dbtab="tests"', 'Open Functional tests')}
        </div>` + dbOvModal();
}

// ---------- Issue tracking ----------
function dbEscHtml(open) {
    const th = dbUI.thresh;
    const aged = open.filter(i => dbDaysOpen(i) > th);
    const cos = dbUniq(aged.map(i => i.assigned_company || 'Unassigned'));
    const rows = cos.map(co => {
        const r = aged.filter(i => (i.assigned_company || 'Unassigned') === co);
        const band = (lo, hi) => r.filter(i => dbDaysOpen(i) > lo && (hi === null || dbDaysOpen(i) <= hi)).length;
        return { co, aged: r.length, b90: band(90, null), b60: band(60, 90), b30: band(30, 60), old: Math.max(...r.map(dbDaysOpen)) };
    }).sort((a, b) => b.aged - a.aged);
    return `<span class="lp-muted">${dbPlural(aged.length, 'open issue')} aging more than ${th} days, across ${dbPlural(cos.length, 'contractor')}.</span>` +
        dbTable([['co', 'Contractor'], ['aged', 'Aged issues', { num: 1 }], ['b90', 'Over 90 days', { num: 1 }], ['b60', '60–90 days', { num: 1 }], ['b30', '30–60 days', { num: 1 }], ['old', 'Oldest (days)', { num: 1 }]], rows, 'Escalation by contractor', 'esc', 10);
}
function dbBurndown(iss) {
    const cM = new Map(), xM = new Map();
    iss.forEach(i => {
        const a = dbDay(i.date_created); if (a) { const k = dbMonday(a).getTime(); cM.set(k, (cM.get(k) || 0) + 1); }
        const b = dbDay(i.date_closed); if (b) { const k = dbMonday(b).getTime(); xM.set(k, (xM.get(k) || 0) + 1); }
    });
    if (!cM.size) return { svg: '<div class="lp-empty">No dated issues to chart.</div>', cap: '' };
    const now = dbMonday(new Date()).getTime();
    const weeks = []; const first = Math.min(...cM.keys(), ...xM.keys());
    for (let w = new Date(first); w.getTime() <= now; w.setDate(w.getDate() + 7)) weeks.push(new Date(w));
    let cc = 0, cx = 0; const opened = [], closed = [], backlog = [];
    weeks.forEach(w => { const k = w.getTime(); cc += cM.get(k) || 0; cx += xM.get(k) || 0; opened.push(cM.get(k) || 0); closed.push(xM.get(k) || 0); backlog.push(cc - cx); });
    const ax = dbAxis(Math.max(1, ...opened, ...closed, ...backlog), 260);
    const gw = 736 / Math.max(1, weeks.length); const bw = Math.max(1, (gw - Math.min(10, gw * 0.3)) / 2);
    const every = Math.max(1, Math.ceil(weeks.length / 10));
    const rect = (v, i, k, fill, lbl) => `<rect x="${(48 + gw * i + (gw - 2 * bw) / 2 + k * bw).toFixed(1)}" y="${ax.Y(v).toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(0, ax.Y(0) - ax.Y(v)).toFixed(1)}" rx="2" fill="${fill}"><title>Week of ${dbFmt(weeks[i])}: ${v} ${lbl}</title></rect>`;
    const pts = backlog.map((v, i) => [(48 + gw * i + gw / 2).toFixed(1), ax.Y(v).toFixed(1)]);
    const last = weeks.length - 1;
    const svg = `<div class="db-chart"><svg viewBox="0 0 800 260" width="100%" role="img" aria-label="Issues opened and closed each week, with the open backlog. Latest week: ${opened[last]} opened, ${closed[last]} closed, ${backlog[last]} open.">${ax.grid}` +
        weeks.map((w, i) => i % every === 0 ? `<text x="${(48 + gw * i + gw / 2).toFixed(1)}" y="252" text-anchor="middle" font-size="11" fill="#6a675f">${dbFmt(w)}</text>` : '').join('') +
        opened.map((v, i) => rect(v, i, 0, '#c3c9d0', 'opened')).join('') + closed.map((v, i) => rect(v, i, 1, '#74c690', 'closed')).join('') +
        `<polyline points="${pts.map(p => p.join(',')).join(' ')}" fill="none" stroke="#358537" stroke-width="2" stroke-linejoin="round"></polyline>` +
        pts.map((p, i) => `<circle cx="${p[0]}" cy="${p[1]}" r="${weeks.length > 40 ? 2.5 : 4}" fill="#358537" stroke="#ffffff" stroke-width="${weeks.length > 40 ? 1 : 2}"><title>Week of ${dbFmt(weeks[i])}: ${backlog[i]} open</title></circle>`).join('') + '</svg></div>';
    const last3 = closed.slice(-3); const avg = last3.length ? last3.reduce((a, b) => a + b, 0) / last3.length : 0; const bl = backlog[last] || 0;
    let cap;
    if (avg > 0) { const wks = Math.ceil(bl / avg); cap = `Trailing 3-week close rate: ${avg.toFixed(1)} a week · Open backlog: ${bl} · At this pace, cleared in about ${dbPlural(wks, 'week')} (${dbFmt(new Date(dbToday().getTime() + wks * DB_WEEK), true)}).`; }
    else cap = `Open backlog: ${bl} · No closures in the last 3 weeks, so no projection.`;
    return { svg, cap };
}
function dbIssuesTab(m) {
    const iss = m.iss; const open = iss.filter(i => i.status !== 'Closed');
    const e90 = open.filter(i => dbDaysOpen(i) > 90).length, e60 = open.filter(i => dbDaysOpen(i) > 60 && dbDaysOpen(i) <= 90).length, e30 = open.filter(i => dbDaysOpen(i) > 30 && dbDaysOpen(i) <= 60).length;
    const bd = dbBurndown(iss);
    const cnt = k => { const mp = new Map(); iss.forEach(i => { const v = i[k]; if (!dbIsBad(v)) mp.set(v, (mp.get(v) || 0) + 1); }); return mp; };
    const pm = cnt('priority'); const sm = cnt('status');
    const cm = new Map(); iss.forEach(i => { const v = dbIsBad(i.assigned_company) ? 'Unassigned' : i.assigned_company; cm.set(v, (cm.get(v) || 0) + 1); });
    const agingLbl = { '>60 Days': 'Over 60 days', '45-60 Days': '45–60 days', 'Under 45 Days': 'Under 45 days' };
    const q = String(dbUI.q.issues || '').trim().toLowerCase();
    const allRows = iss.filter(i => !q || [i.name, i.description, i.status, i.priority, i.discipline, i.assigned_company, i.assigned_name, m.assetOf(i)].some(v => String(v || '').toLowerCase().includes(q)));
    return dbH2('Key metrics') +
        dbStats([['Total open issues', open.length, '', 'Not closed'], ['Critical · over 90 days', e90, '', 'Escalate now'], ['Escalate · 60–90 days', e60, '', 'Past due'], ['Watch · 30–60 days', e30, '', 'Aging'], ['Gating Issues', open.filter(dbGating).length, '', 'Open'], ['Non-Gating Issues', open.filter(i => !dbGating(i)).length, '', 'Open']]) +
        dbH2('Issue burn-down and projection') +
        dbCard('Weekly opened and closed, with open backlog', bd.svg + dbLegend([['Opened', 'tone-notStarted'], ['Closed', 'tone-success'], ['Open backlog', 'tone-petrol']]) + (bd.cap ? `<p class="db-cap">${bd.cap} <span class="lp-muted">Indicative, based on issue closures only.</span></p>` : '')) +
        dbH2('Issue breakdown') +
        `<div class="db-grid db-grid-2">${dbCard('All issues by priority', dbBars([...pm.keys()].sort((a, b) => dbSev(a) - dbSev(b) || String(a).localeCompare(String(b))).map(p => [p, pm.get(p)]), 'tone-petrol', 'issues', 110))}${dbCard('All issues by status', dbBars(dbOrderVals([...sm.keys()], DB_ISSUE_STATUS_ORDER).map(s => [s, sm.get(s), 'tone-' + dbIssueState(s)]), '', 'issues', 130))}</div>` +
        dbH2('Issues by contractor') +
        dbCard('All issues per contractor', dbBars([...cm.keys()].sort((a, b) => cm.get(b) - cm.get(a)).slice(0, 15).map(k => [k, cm.get(k)]), 'tone-petrol', 'issues', 180)) +
        dbH2('Escalation by contractor') +
        dbCard('Open issues aging past the threshold', `<div class="db-range"><label for="db-thresh">Show open issues aging more than <span id="db-thval">${dbUI.thresh}</span> days</label><input id="db-thresh" type="range" min="0" max="180" step="5" value="${dbUI.thresh}"></div><div id="db-esc">${dbEscHtml(open)}</div>`) +
        dbH2('Open issues detail', 'Pick an issue to see its details.') +
        (open.length ? dbTable([['ref', 'Issue #'], ['aging', 'Aging'], ['days', 'Days open', { num: 1 }], ['priority', 'Priority'], ['disc', 'Division'], ['who', 'Assigned to'], ['st', 'Status', { html: 1 }], ['desc', 'Description', { wrap: 1 }]],
            open.slice().sort((a, b) => dbDaysOpen(b) - dbDaysOpen(a)).map(i => ({ _rec: dbRecIssue(m, i), ref: i.name, aging: agingLbl[i.aging_category] || i.aging_category, days: i.days_open, priority: i.priority, disc: i.discipline, who: dbAssigned(i), st: dbBadge(dbIssueState(i.status), i.status), desc: i.description })), 'Open issues', 'open', 10)
            : '<p class="db-cap">No open issues with the current filters.</p>') +
        dbAllHead('issues', 'All issues', iss.length, allRows.length) +
        dbTable([['ref', 'Issue #'], ['priority', 'Priority'], ['st', 'Status', { html: 1 }], ['disc', 'Division'], ['who', 'Assigned to'], ['c', 'Date created'], ['p', 'In progress date'], ['x', 'Date closed'], ['days', 'Days open', { num: 1 }], ['desc', 'Description', { wrap: 1 }]],
            allRows.map(i => ({ _rec: dbRecIssue(m, i), ref: i.name, priority: i.priority, st: dbBadge(dbIssueState(i.status), i.status), disc: i.discipline, who: dbAssigned(i), c: dbFmtY(i.date_created), p: dbFmtY(i.in_progress_date), x: dbFmtY(i.date_closed), days: i.days_open, desc: i.description })), 'All issues', 'all-issues', 10);
}
const dbAllHead = (tab, title, total, shown) => `<div class="db-sec db-allhead"><h2>${title} (${total})</h2><div class="db-search"><label for="db-q" class="lp-sr">Search ${title.toLowerCase()}</label><input id="db-q" class="input" type="search" placeholder="Search" data-dbq="${tab}" value="${dbEsc(dbUI.q[tab] || '')}"><span class="lp-muted">${shown} of ${total}</span></div></div>`;

// ---------- Checklists ----------
function dbPace(m) {
    const chk = m.chk;
    const pre = chk.filter(c => c.type_name === 'Pre-Functional'); const rows = pre.length ? pre : chk; const scopeType = pre.length ? 'Pre-Functional' : null;
    const total = rows.length, v = rows.filter(dbIsVerified).length, rem = total - v;
    let tStr = ''; try { tStr = localStorage.getItem(dbPaceKey()) || ''; } catch (e) { tStr = ''; }
    const target = dbDay(tStr); const today = dbToday();
    const weeksLeft = target ? (target - today) / DB_WEEK : null;
    // Friday snapshots, filtered like the live rows (no phase: they carry no asset).
    const f = dbUI.f; const per = new Map();
    dbUI.snaps.forEach(s => {
        if (scopeType && s.type_name !== scopeType) return;
        if (f.disc && f.disc.length && !f.disc.includes(s.discipline)) return;
        if (f.con && f.con.length && !f.con.includes(s.assigned_company)) return;
        per.set(s.snapshot_date, (per.get(s.snapshot_date) || 0) + (dbIsVerified({ status: s.status }) ? (+s.checklist_count || 0) : 0));
    });
    const dates = [...per.keys()].sort(); const hist = dates.map(d => [dbDay(d), per.get(d)]).filter(p => p[0]);
    let pace = null, back = 0;
    if (hist.length >= 2) {
        back = Math.min(4, hist.length - 1);
        const wks = (hist[hist.length - 1][0] - hist[hist.length - 1 - back][0]) / DB_WEEK;
        if (wks > 0) pace = (hist[hist.length - 1][1] - hist[hist.length - 1 - back][1]) / wks;
    }
    let reqVal = '—', reqSub = 'Set a completion date';
    if (rem === 0) { reqVal = '0'; reqSub = 'All verified'; } else if (target && weeksLeft <= 0) { reqSub = 'Completion date has passed'; } else if (target) { reqVal = (rem / weeksLeft).toFixed(1); reqSub = 'a week to hit ' + dbFmt(target); }
    const paceSub = pace === null ? 'Needs 2 Fridays of snapshots' : (pace > 0 && rem ? `a week · finish about ${dbFmt(new Date(today.getTime() + rem / pace * DB_WEEK), true)}` : `a week, last ${dbPlural(back, 'week')}`);
    const kpis = [['Verified', v, '', `of ${total} (${dbPct(v, total)}%)`], ['Remaining', rem, '', ''], ['Weeks left', weeksLeft === null ? '—' : Math.max(0, weeksLeft).toFixed(1), '', target ? 'to ' + dbFmt(target) : 'Set a completion date'], ['Required pace', reqVal, '', reqSub], ['Current pace', pace === null ? '—' : pace.toFixed(1), '', paceSub]];
    // Chart: snapshots then today, with the required pace to the target dashed.
    const x0 = hist.length ? hist[0][0].getTime() : today.getTime() - 4 * DB_WEEK;
    const x1 = Math.max(target ? target.getTime() : 0, today.getTime() + DB_WEEK);
    const X = ms => (48 + (ms - x0) / Math.max(1, x1 - x0) * 736).toFixed(1);
    const ax = dbAxis(Math.max(1, total), 260);
    const pts = hist.map(p => [X(p[0].getTime()), ax.Y(p[1]).toFixed(1), 4, `Friday ${dbFmt(p[0])}: ${p[1]} verified`]).concat([[X(today.getTime()), ax.Y(v).toFixed(1), 6, `Today: ${v} verified`]]);
    const xl = [0, 1, 2, 3, 4].map(i => { const ms = x0 + (x1 - x0) * i / 4; return `<text x="${X(ms)}" y="252" text-anchor="${i === 0 ? 'start' : i === 4 ? 'end' : 'middle'}" font-size="11" fill="#6a675f">${dbFmt(new Date(ms))}</text>`; }).join('');
    const reqLine = target && weeksLeft > 0 && rem > 0 ? `<line x1="${X(today.getTime())}" y1="${ax.Y(v).toFixed(1)}" x2="${X(target.getTime())}" y2="${ax.Y(total).toFixed(1)}" stroke="#6a675f" stroke-width="1.5" stroke-dasharray="5 4"><title>Required pace: ${reqVal} a week</title></line>` : '';
    const svg = `<div class="db-chart"><svg viewBox="0 0 800 260" width="100%" role="img" aria-label="Verified checklists by Friday snapshot, then today: ${v} of ${total} verified.${hist.length ? ` ${hist.length} snapshots, the last ${hist[hist.length - 1][1]} on ${dbFmt(hist[hist.length - 1][0])}.` : ' No snapshots yet.'}${reqLine ? ` Required pace ${reqVal} a week to ${dbFmt(target)}.` : ''}">${ax.grid}${xl}${reqLine}` +
        `<line x1="48" x2="784" y1="${ax.Y(total).toFixed(1)}" y2="${ax.Y(total).toFixed(1)}" stroke="#141718" stroke-width="1" stroke-dasharray="2 3"></line><text x="784" y="${(ax.Y(total) - 6).toFixed(1)}" class="db-tstrong" text-anchor="end" font-size="11" fill="#141718">Total ${total}</text>` +
        `<polyline points="${pts.map(p => p[0] + ',' + p[1]).join(' ')}" fill="none" stroke="#358537" stroke-width="2" stroke-linejoin="round"></polyline>` +
        pts.map(p => `<circle cx="${p[0]}" cy="${p[1]}" r="${p[2]}" fill="#358537" stroke="#ffffff" stroke-width="2"><title>${p[3]}</title></circle>`).join('') + '</svg></div>';
    const notes = ['History comes from the Friday snapshots; the last point is today\'s live count.'];
    if (!hist.length) notes.push('Verified history is saved every Friday evening; the first point appears after the next snapshot.');
    if (f.phase && f.phase.length) notes.push('The Building phase filter applies to today\'s count but not to the Friday history.');
    notes.push('The completion date is remembered in this browser only.');
    return dbH2(`${pre.length ? 'Pre-functional checklists' : 'Checklists'}: path to completion`) +
        `<div class="db-target"><label for="db-target">Est. completion date</label><input id="db-target" class="input" type="date" value="${dbEsc(target ? dbIso(target) : '')}"></div>` +
        dbStats(kpis) +
        dbCard('Verified over time', svg + dbLegend([['Verified (Friday snapshots, then today)', 'tone-petrol'], ['Required pace to the completion date (dashed)', 'tone-neutral']]) + `<span class="lp-muted">${notes.join(' ')}</span>`);
}
function dbChecklistsTab(m) {
    const chk = m.chk; const CL = DB_LABELS.checklists;
    const order = ['notStarted', 'inProgress', 'partial', 'success'];
    const levels = dbOrderVals(chk.map(c => c.level), DB_LEVEL_ORDER);
    const donuts = levels.map(lv => {
        const rs = chk.filter(c => c.level === lv);
        const dn = dbDonut(order.map(k => [CL[k], rs.filter(c => dbChkState(c) === k).length, k]), dbPct(rs.filter(dbIsComplete).length, rs.length) + '%', 'complete', lv + ' checklist status');
        return dbCard(dbEsc(lv) + ' · ' + dbPlural(rs.length, 'checklist'), `<div class="db-donut-box">${dn.svg}${dn.rows}</div>`, ' style="align-items: center;"');
    }).join('');
    const discs = dbUniq(chk.map(c => c.discipline)).filter(x => !dbIsBad(x)).sort();
    const DC = {}; discs.forEach((dc, i) => { DC[dc] = 'cat' + (i % 8 + 1); });
    const LC = {}; levels.forEach((lv, i) => { LC[lv] = 'cat' + (i % 8 + 1); });
    const discRows = discs.map(dc => { const rs = chk.filter(c => c.discipline === dc); const vv = rs.filter(dbIsVerified).length; const cd = rs.filter(c => dbIsComplete(c) && !dbIsVerified(c)).length; return { label: dc, parts: [['Verified (Cx)', vv, 'tone-success'], ['Checklist complete (contractor)', cd, 'tone-partial'], ['Remaining', rs.length - vv - cd, 'tone-notStarted']] }; });
    const ldRows = levels.map(lv => ({ label: lv, parts: discs.map(dc => [dc, chk.filter(c => c.level === lv && c.discipline === dc).length, DC[dc]]) }));
    // Open checklists by company and level.
    const openCl = chk.filter(c => !dbIsComplete(c)); const cm = new Map();
    openCl.forEach(c => { const k = dbIsBad(c.assigned_company) ? 'Not assigned' : c.assigned_company; cm.set(k, (cm.get(k) || 0) + 1); });
    const top = [...cm.keys()].sort((a, b) => cm.get(b) - cm.get(a)).slice(0, 10);
    const coOf = c => dbIsBad(c.assigned_company) ? 'Not assigned' : c.assigned_company;
    const mxc = Math.max(1, ...top.map(co => Math.max(0, ...levels.map(lv => openCl.filter(c => coOf(c) === co && c.level === lv).length))));
    const coHtml = top.length ? `<div class="db-bars db-gbars" style="--lw: 170px;">${top.map(co => {
        const bars = levels.map(lv => [lv, openCl.filter(c => coOf(c) === co && c.level === lv).length]);
        return `<div class="db-bar" role="img" aria-label="${dbEsc(co + ': ' + bars.map(b => b[0] + ' ' + b[1]).join(', ') + ' open')}"><span class="db-bar-l" title="${dbEsc(co)}">${dbEsc(co)}</span><span class="db-gb">${bars.map(b => `<span class="db-gb-r" title="${dbEsc(co + ' · ' + b[0] + ': ' + b[1] + ' open')}"><span class="db-fill ${LC[b[0]]}" style="width: ${(b[1] / mxc * 85).toFixed(1)}%;"></span><span class="db-gb-n">${dbEsc(b[0])} ${b[1]}</span></span>`).join('')}</span></div>`;
    }).join('')}</div>` : '<span class="lp-muted">No open checklists with these filters.</span>';
    // Completion by contractor and pending assignment.
    const classify = c => { const n = String(c.assigned_company || '').trim().toLowerCase(); if (DB_UNASSIGNED.includes(n)) return 'unassigned'; return String(c.assigned_type || '').trim().toLowerCase() === 'role' ? 'role' : 'contractor'; };
    const contr = chk.filter(c => classify(c) === 'contractor');
    const ccRows = dbUniq(contr.map(c => c.assigned_company)).map(co => { const rs = contr.filter(c => c.assigned_company === co); const dn = rs.filter(dbIsComplete).length; return { co, total: rs.length, done: dn, pct: (rs.length ? (dn / rs.length * 100).toFixed(1) : '0.0') + '%' }; }).sort((a, b) => b.total - a.total);
    const pend = chk.filter(c => classify(c) !== 'contractor'); const pm = new Map();
    pend.forEach(c => { const k = classify(c) === 'unassigned' ? 'No contractor assigned' : c.assigned_company; pm.set(k, (pm.get(k) || 0) + 1); });
    const pdRows = [...pm.keys()].map(k => ({ k, n: pm.get(k) })).sort((a, b) => b.n - a.n);
    const q = String(dbUI.q.checklists || '').trim().toLowerCase();
    const allRows = chk.filter(c => !q || [m.assetOf(c), c.level, c.type_name, c.discipline, c.assigned_company, c.status].some(v => String(v || '').toLowerCase().includes(q)));
    return dbPace(m) +
        dbH2('Checklist status by level') + (levels.length ? `<div class="db-grid db-grid-donut">${donuts}</div>` : '<span class="lp-muted">No checklists with these filters.</span>') +
        dbH2('Completion by discipline') + dbCard('Verified, contractor complete and remaining', dbStack(discRows, 'checklists', 160) + dbLegend([['Verified (Cx)', 'tone-success'], ['Checklist complete (contractor)', 'tone-partial'], ['Remaining', 'tone-notStarted']])) +
        dbH2('Checklists by level and discipline') + dbCard('Checklists per level, split by discipline', dbStack(ldRows, 'checklists', 110) + dbLegend(discs.map(dc => [dc, DC[dc]]))) +
        dbH2('Open checklists by company and level') + dbCard('Top companies by open checklists', coHtml + dbLegend(levels.map(lv => [lv, LC[lv]]))) +
        dbH2('Completion by contractor') + dbTable([['co', 'Contractor'], ['total', 'Total', { num: 1 }], ['done', 'Completed', { num: 1 }], ['pct', 'Completion %', { num: 1 }]], ccRows, 'Completion by contractor', 'cc', 10) +
        (pdRows.length ? dbH2('Pending assignment') + dbTable([['k', 'Role / status'], ['n', 'Count', { num: 1 }]], pdRows, 'Pending assignment', 'pd', 10) : '') +
        dbAllHead('checklists', 'All checklists', chk.length, allRows.length) +
        dbTable([['asset', 'Asset'], ['level', 'Level'], ['type', 'Type'], ['disc', 'Discipline'], ['who', 'Assigned to'], ['st', 'Status', { html: 1 }]],
            allRows.map(c => ({ _rec: dbRecChk(m, c), asset: m.assetOf(c), level: c.level, type: c.type_name, disc: c.discipline, who: c.assigned_company, st: dbBadge(dbChkState(c), c.status || 'Not started') })), 'All checklists', 'all-checklists', 10);
}

// ---------- Functional tests ----------
function dbTestsTab(m) {
    const tst = m.tst; const TL = DB_LABELS.tests;
    const passed = tst.filter(dbPass).length, failed = tst.filter(dbFail).length, total = tst.length;
    const order = ['success', 'failure', 'inProgress', 'notStarted'];
    const dn = dbDonut(order.map(k => [TL[k], tst.filter(t => dbTestState(t) === k).length, k]), String(total), 'tests', 'Tests by status');
    const pr = total ? passed / total * 100 : 0;
    const units = dbUniq(tst.map(t => dbUnitOf(t.asset_name)).filter(Boolean)).sort();
    const present = order.filter(k => tst.some(t => dbTestState(t) === k));
    const unitRows = units.map(u => ({ label: u, parts: present.map(k => [TL[k], tst.filter(t => dbUnitOf(t.asset_name) === u && dbTestState(t) === k).length, 'tone-' + k]) }));
    const cos = dbUniq(tst.map(t => dbIsBad(t.assigned_company) ? 'Unassigned' : t.assigned_company)).sort();
    const coOf = t => dbIsBad(t.assigned_company) ? 'Unassigned' : t.assigned_company;
    const conRows = cos.map(co => { const rs = tst.filter(t => coOf(t) === co); const p = rs.filter(dbPass).length, fl = rs.filter(dbFail).length; return { label: co, parts: [['Passed', p, 'tone-success'], ['Failed', fl, 'tone-failure'], ['Not started / in progress', rs.length - p - fl, 'tone-notStarted']] }; });
    // Heat map: units by attempt count.
    const atts = dbUniq(tst.map(t => +t.attempt_count || 0).filter(n => n > 0)).sort((a, b) => a - b);
    let heat = '<span class="lp-muted">No attempt data to chart.</span>';
    if (atts.length && units.length) {
        const z = units.map(u => atts.map(a => tst.filter(t => dbUnitOf(t.asset_name) === u && (+t.attempt_count || 0) === a).length));
        const zmax = Math.max(1, ...[].concat(...z));
        heat = `<div class="db-chart db-heat-wrap"><div class="db-heat" role="table" aria-label="Tests per unit by attempt count" style="grid-template-columns: 110px repeat(${atts.length}, minmax(72px, 1fr));"><div role="row" class="db-heat-row"><span role="columnheader"></span>${atts.map(a => `<span role="columnheader" class="lbl">${dbPlural(a, 'attempt')}</span>`).join('')}</div>` +
            units.map((u, i) => `<div role="row" class="db-heat-row"><span role="rowheader" class="db-heat-u">${dbEsc(u)}</span>${atts.map((a, j) => { const n = z[i][j]; const al = n ? 0.15 + 0.85 * n / zmax : 0; return `<span role="cell" class="db-heat-c${n ? '' : ' db-heat-0'}${al > 0.5 ? ' db-heat-dk' : ''}" title="${dbEsc(`Unit ${u} · ${dbPlural(a, 'attempt')} · ${dbPlural(n, 'test')}`)}"${n ? ` style="background: rgba(78, 189, 79, ${al.toFixed(2)});"` : ''}>${n || '<span class="lp-sr">0</span>'}</span>`; }).join('')}</div>`).join('') +
            '</div></div><span class="lp-muted">Scale: lighter is fewer tests, darker is more. Counts are written in each cell.</span>';
    }
    // Open issues on equipment at each attempt level (Issue status filter ignored).
    const assetAtt = new Map(); tst.forEach(t => { const k = String(t.asset_key); assetAtt.set(k, Math.max(assetAtt.get(k) || 0, +t.attempt_count || 0)); });
    const openIss = m.issAny.filter(i => i.status !== 'Closed');
    const issAtt = atts.map(a => ['#' + a, openIss.filter(i => assetAtt.get(String(i.asset_key)) === a).length]);
    const q = String(dbUI.q.tests || '').trim().toLowerCase();
    const allRows = tst.filter(t => !q || [t.name, t.status, t.assigned_name, t.assigned_company, t.discipline, t.asset_name].some(v => String(v || '').toLowerCase().includes(q)));
    return dbH2('Functional test summary') +
        dbStats([['Total tests', total, '', ''], ['Passed', passed, '', ''], ['Failed', failed, '', ''], ['Outstanding', total - passed - failed, '', 'Not started or in progress']]) +
        `<div class="db-grid db-grid-2">${dbCard('Tests by status', `<div class="db-donut-box db-donut-row">${dn.svg}${dn.rows}</div>`)}${dbCard('Pass rate', `<span class="db-huge">${pr.toFixed(1)}<span>%</span></span><div class="db-meter db-meter-l" role="meter" aria-label="Pass rate" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pr.toFixed(1)}"><span class="tone-success" style="width: ${pr.toFixed(1)}%;"></span></div><span class="lp-muted">${passed} of ${dbPlural(total, 'test')} passed</span>`)}</div>` +
        dbH2('Results by equipment unit') + dbCard('Tests per unit, by status', dbStack(unitRows, 'tests', 110) + dbLegend(present.map(k => [TL[k], 'tone-' + k]))) +
        dbH2('Results by contractor') + dbCard('Passed, failed and still to run', dbStack(conRows, 'tests', 180) + dbLegend([['Passed', 'tone-success'], ['Failed', 'tone-failure'], ['Not started / in progress', 'tone-notStarted']])) +
        dbH2('Test attempt concentration', 'More attempts mean more re-testing effort. Darker cells are being run repeatedly.') + dbCard('Tests per unit by attempt count', heat) +
        dbH2('Open issues by test attempt count', 'How many open issues sit on equipment at each attempt level.') +
        dbCard('Open issues on tested equipment', issAtt.some(x => x[1]) ? dbBars(issAtt, 'tone-failure', 'open issues', 90) : '<span class="lp-muted">No open issues linked to tested equipment.</span>') +
        dbAllHead('tests', 'All tests', tst.length, allRows.length) +
        dbTable([['ref', 'Name'], ['st', 'Status', { html: 1 }], ['who', 'Assigned to'], ['disc', 'Discipline'], ['att', 'Attempts', { num: 1 }], ['asset', 'Asset']],
            allRows.map(t => ({ _rec: dbRecTest(m, t), ref: t.name, st: dbBadge(dbTestState(t), t.status || 'Not started'), who: t.assigned_name, disc: t.discipline, att: t.attempt_count, asset: t.asset_name })), 'All tests', 'all-tests', 10);
}

// ---------- Equipment ----------
function dbEquipmentRows(m) {
    const cl = new Map(), ts = new Map(), is = new Map();
    m.chk.forEach(c => { const k = String(c.asset_key); const a = cl.get(k) || { total: 0, done: 0 }; a.total++; if (dbIsComplete(c)) a.done++; cl.set(k, a); });
    m.tst.forEach(t => { const k = String(t.asset_key); const a = ts.get(k) || { total: 0, passed: 0 }; a.total++; if (dbPass(t)) a.passed++; ts.set(k, a); });
    m.issAny.forEach(i => { const k = String(i.asset_key); const a = is.get(k) || { total: 0, open: 0 }; a.total++; if (DB_ISSUE_OPEN_STATUSES.includes(i.status)) a.open++; is.set(k, a); });
    return m.eq.map(e => {
        const k = String(e.equipment_id); const c = cl.get(k) || { total: 0, done: 0 }; const t = ts.get(k) || { total: 0, passed: 0 }; const i = is.get(k) || { total: 0, open: 0 };
        return Object.assign({}, e, { cl_total: c.total, cl_done: c.done, ts_total: t.total, ts_passed: t.passed, iss_total: i.total, iss_open: i.open });
    });
}
function dbEquipmentTab(m) {
    const all = dbEquipmentRows(m);
    const bOpts = dbUniq(all.map(e => e.building_phase)).filter(b => b && b !== 'Unknown').sort();
    const fOpts = dbUniq(all.map(e => e.floor_parsed)).filter(f => f && f !== 'Unknown').sort();
    if (dbUI.eqB && !bOpts.includes(dbUI.eqB)) dbUI.eqB = '';
    if (dbUI.eqF && !fOpts.includes(dbUI.eqF)) dbUI.eqF = '';
    const eq = all.filter(e => (!dbUI.eqB || e.building_phase === dbUI.eqB) && (!dbUI.eqF || e.floor_parsed === dbUI.eqF));
    const n = k => eq.filter(e => dbEqState(e.status) === k).length;
    const tm = new Map(); eq.forEach(e => { const t = dbIsBad(e.type) ? 'No type' : e.type; tm.set(t, (tm.get(t) || 0) + 1); });
    const eqS = dbUI.eqS.trim().toLowerCase();
    let rs = eq.filter(e => e.cl_total > 0);
    if (dbUI.eqInc) rs = rs.filter(e => e.cl_done < e.cl_total);
    if (eqS) rs = rs.filter(e => (String(e.name || '') + ' ' + String(e.type || '')).toLowerCase().includes(eqS));
    rs = rs.map(e => ({ e, p: Math.round(e.cl_done / e.cl_total * 100) })).sort((a, b) => a.p - b.p || b.e.iss_open - a.e.iss_open);
    const q = String(dbUI.q.equipment || '').trim().toLowerCase();
    const allRows = eq.filter(e => !q || [e.name, e.type, e.discipline, e.status, e.space, e.building_phase, e.floor_parsed].some(v => String(v || '').toLowerCase().includes(q)));
    const sel = (id, label, opts, cur) => `<span class="lbl">${label}</span><label for="${id}" class="lp-sr">${label}</label><select id="${id}" class="input db-select"><option value="">All</option>${opts.map(o => `<option${o === cur ? ' selected' : ''}>${dbEsc(o)}</option>`).join('')}</select>`;
    return dbH2('Equipment overview') +
        dbStats([['Total equipment', eq.length, '', ''], ['Released', n('success'), '', ''], ['Delivered', n('partial'), '', ''], ['Installing', n('inProgress'), '', 'Installation in progress']]) +
        `<div class="db-eqf">${sel('db-eqb', 'Building phase', bOpts, dbUI.eqB)}${sel('db-eqf', 'Floor', fOpts, dbUI.eqF)}<span class="lp-muted">Showing ${eq.length} of ${all.length} equipment</span></div>` +
        dbH2('Equipment by type') + dbCard('Count of equipment per type', dbBars([...tm.keys()].sort((a, b) => tm.get(b) - tm.get(a) || String(a).localeCompare(String(b))).map(k => [k, tm.get(k)]), 'tone-petrol', 'equipment', 150)) +
        dbH2('Checklist completion by equipment', 'Sorted by lowest completion, so the holdbacks rise to the top. Pick a row to see its details.') +
        `<div class="db-eqf"><div class="db-search-in"><label for="db-eqs" class="lp-sr">Search equipment</label><input id="db-eqs" class="input" type="search" placeholder="Search name or type" value="${dbEsc(dbUI.eqS)}"></div><button type="button" class="btn btn-outline toggle${dbUI.eqInc ? ' on' : ''}" aria-pressed="${dbUI.eqInc}" data-dbinc="1">Incomplete only</button><span class="lp-muted">${dbPlural(rs.length, 'item')}</span></div>` +
        dbTable([['ref', 'Equipment'], ['type', 'Type'], ['b', 'Phase'], ['f', 'Floor'], ['t', 'Checklists', { num: 1 }], ['d', 'Done', { num: 1 }], ['p', 'Completion', { num: 1 }], ['o', 'Open issues', { num: 1 }]],
            rs.map(({ e, p }) => ({ _rec: dbRecEq(e), ref: e.name, type: e.type, b: e.building_phase, f: e.floor_parsed, t: e.cl_total, d: e.cl_done, p: p + '%', o: e.iss_open })), 'Checklist completion by equipment', 'eqcl', 10) +
        dbAllHead('equipment', 'All equipment', eq.length, allRows.length) +
        dbTable([['ref', 'Name'], ['type', 'Type'], ['disc', 'Discipline'], ['st', 'Status', { html: 1 }], ['space', 'Space'], ['b', 'Building'], ['f', 'Floor'], ['ct', 'Checklists', { num: 1 }], ['cd', 'CL done', { num: 1 }], ['tt', 'Tests', { num: 1 }], ['tp', 'Tests passed', { num: 1 }], ['it', 'Issues', { num: 1 }], ['io', 'Issues open', { num: 1 }]],
            allRows.map(e => ({ _rec: dbRecEq(e), ref: e.name, type: e.type, disc: e.discipline, st: dbBadge(dbEqState(e.status), e.status || 'Not delivered'), space: e.space, b: e.building_phase, f: e.floor_parsed, ct: e.cl_total, cd: e.cl_done, tt: e.ts_total, tp: e.ts_passed, it: e.iss_total, io: e.iss_open })), 'All equipment', 'all-equipment', 10);
}

// ---------- Render and wiring ----------
function dbAsOf() {
    const t = dbUI.syncedAt ? new Date(dbUI.syncedAt) : null;
    const name = (window.LP_CONFIG && LP_CONFIG.dashboardDisplayName) || (dbUI.data && dbUI.data.project_name) || 'Commissioning progress dashboard';
    if (!dbUI.data) return dbUI.loading ? 'Loading data…' : '';
    return name + (t && !isNaN(t) ? ' · Data as of ' + t.toLocaleString('en-US', { month: 'long', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '');
}
function dbRender() {
    const box = document.getElementById('db-ds');
    if (!box) return;
    const asof = document.getElementById('db-asof'); if (asof) asof.textContent = dbAsOf();
    if (dbUI.error) { box.innerHTML = `<div class="lp-empty">${dbEsc(dbUI.error)}</div>`; return; }
    if (!dbUI.data) { box.innerHTML = '<div class="lp-empty">Loading the dashboard…</div>'; return; }
    const d = dbUI.data;
    if (!d.issues.length && !d.checklists.length && !d.tests.length && !d.equipment.length) {
        box.innerHTML = '<div class="lp-empty">No commissioning data has been synced for this project yet. It arrives from the project\'s sheet every 15 minutes once the sync is set up.</div>';
        return;
    }
    const m = dbModel();
    dbUI.recs = {}; dbUI.ovLists = {};
    const body = { overview: dbOverview, issues: dbIssuesTab, checklists: dbChecklistsTab, tests: dbTestsTab, equipment: dbEquipmentTab }[dbUI.tab](m);
    box.innerHTML = dbFilterHtml(m) + dbTabsHtml() + `<div class="db-panel" id="db-panel" role="tabpanel" aria-labelledby="db-tab-${dbUI.tab}">${body}</div>`;
    dbWire(box);
}
function dbRefocus(id) {
    const n = document.getElementById(id);
    if (n) { n.focus(); try { n.setSelectionRange(n.value.length, n.value.length); } catch (e) { /* not a text input */ } }
}
// Escape closes the open dropdown, then the "+ more" dialog, then the filter panel.
function dbEscape(e) {
    if (e.key !== 'Escape' || !(dbUI.pop || dbUI.ovMore || dbUI.fOpen)) return;
    const host = document.getElementById('dashboard-view');
    if (!host || host.style.display === 'none' || host.classList.contains('db-classic')) return;
    e.preventDefault();
    if (dbUI.pop) { const k = dbUI.pop; dbUI.pop = null; dbRender(); dbFocus(`#db-ds [data-dbpop="${k}"]`); }
    else if (dbUI.ovMore) { const k = dbUI.ovMore; dbUI.ovMore = null; dbRender(); dbFocus(`#db-ds [data-dbovmore="${k}"]`); }
    else { dbUI.fOpen = false; dbRender(); dbFocus('#db-ds [data-dbfilters].fbtn'); }
}
function dbFocus(sel) { const n = document.querySelector(sel); if (n) n.focus({ preventScroll: true }); }
function dbWire(box) {
    box.onclick = e => {
        const t = e.target;
        const tb = t.closest('[data-dbtab]');
        if (tb) { dbUI.tab = tb.dataset.dbtab; dbUI.sel = null; dbUI.ovMore = null; dbUI.pop = null; dbRender(); const n = document.getElementById('db-tab-' + dbUI.tab); if (n && tb.getAttribute('role') === 'tab') { if (e.detail === 0) n.focus(); } else { const host = document.getElementById('dashboard-view'); if (host) host.scrollTop = 0; } return; }
        const ch = t.closest('[data-dbchip]');
        if (ch) {
            const k = ch.dataset.dbchip; const v = ch.dataset.v; const cur = (dbUI.f[k] || []).slice(); const i = cur.indexOf(v);
            if (i >= 0) cur.splice(i, 1); else cur.push(v);
            dbUI.f[k] = cur; dbUI.more = {}; dbRender();
            const again = [...document.querySelectorAll('#db-ds .dfp-pop [data-dbchip]')].find(b => b.dataset.dbchip === k && b.dataset.v === v); if (again) again.focus();
            return;
        }
        if (t.closest('[data-dbrefresh]')) { dbLoad(true); return; }
        if (t.closest('[data-dbclear]')) { dbUI.f = {}; dbUI.more = {}; dbRender(); return; }
        const fb = t.closest('[data-dbfilters]'); if (fb) { dbUI.fOpen = !dbUI.fOpen; dbUI.pop = null; dbRender(); dbFocus('#db-ds [data-dbfilters].fbtn'); return; }
        const pp = t.closest('[data-dbpop]'); if (pp) { const k = pp.dataset.dbpop; dbUI.pop = dbUI.pop === k ? null : k; dbRender(); dbFocus(dbUI.pop ? '#db-ds .dfp-pop .dfp-opt' : `#db-ds [data-dbpop="${k}"]`); return; }
        if (t.closest('[data-dbpopclose]')) { const k = dbUI.pop; dbUI.pop = null; dbRender(); if (k) dbFocus(`#db-ds [data-dbpop="${k}"]`); return; }
        const pc = t.closest('[data-dbpopclear]'); if (pc) { dbUI.f[pc.dataset.dbpopclear] = []; dbUI.more = {}; dbRender(); dbFocus('#db-ds .dfp-pop .dfp-opt'); return; }
        const om = t.closest('[data-dbovmore]'); if (om) { dbUI.ovMore = om.dataset.dbovmore; dbRender(); dbFocus('#db-ds .ov-modal .ov-x'); return; }
        if (t.closest('[data-dbmoreclose]')) { const k = dbUI.ovMore; dbUI.ovMore = null; dbRender(); if (k) dbFocus(`#db-ds [data-dbovmore="${k}"]`); return; }
        const mo = t.closest('[data-dbmore]'); if (mo) { const k = mo.dataset.dbmore; dbUI.more[k] = (dbUI.more[k] || +mo.dataset.dbsize) + +mo.dataset.dbsize; dbRender(); return; }
        const nv = t.closest('[data-dbnav]'); if (nv) { dbUI.ovMore = null; const b = document.querySelector(`.nav-item[onclick*="'${nv.dataset.dbnav}'"]`); if (b) b.click(); return; }
        if (t.closest('[data-dbinc]')) { dbUI.eqInc = !dbUI.eqInc; dbUI.more.eqcl = 0; dbRender(); return; }
        const rec = t.closest('[data-dbrec]'); if (rec) dbOpenRec(rec.dataset.dbrec);
    };
    box.onkeydown = e => {
        const rec = e.target.closest && e.target.closest('tr[data-dbrec]');
        if (rec && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); dbOpenRec(rec.dataset.dbrec); return; }
        const tab = e.target.closest && e.target.closest('[role="tab"][data-dbtab]');
        if (tab && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
            e.preventDefault();
            const ids = DB_TABS.map(x => x[0]); const i = ids.indexOf(tab.dataset.dbtab);
            dbUI.tab = ids[(i + (e.key === 'ArrowRight' ? 1 : ids.length - 1)) % ids.length]; dbUI.sel = null; dbRender();
            const n = document.getElementById('db-tab-' + dbUI.tab); if (n) n.focus();
        }
    };
    const th = box.querySelector('#db-thresh');
    if (th) th.oninput = () => {
        dbUI.thresh = +th.value; dbUI.more.esc = 0;
        document.getElementById('db-thval').textContent = th.value;
        const open = dbModel().iss.filter(i => i.status !== 'Closed');
        document.getElementById('db-esc').innerHTML = dbEscHtml(open);
    };
    const tg = box.querySelector('#db-target');
    if (tg) tg.onchange = () => { try { localStorage.setItem(dbPaceKey(), tg.value); } catch (e) { /* stays for this view */ } dbRender(); dbRefocus('db-target'); };
    const eb = box.querySelector('#db-eqb'); if (eb) eb.onchange = () => { dbUI.eqB = eb.value; dbUI.more = {}; dbRender(); dbRefocus('db-eqb'); };
    const ef = box.querySelector('#db-eqf'); if (ef) ef.onchange = () => { dbUI.eqF = ef.value; dbUI.more = {}; dbRender(); dbRefocus('db-eqf'); };
    const es = box.querySelector('#db-eqs');
    if (es) es.oninput = () => { dbUI.eqS = es.value; clearTimeout(dbUI._t); dbUI._t = setTimeout(() => { dbUI.more.eqcl = 0; dbRender(); dbRefocus('db-eqs'); }, 250); };
    const q = box.querySelector('#db-q');
    if (q) q.oninput = () => { dbUI.q[q.dataset.dbq] = q.value; clearTimeout(dbUI._t); dbUI._t = setTimeout(() => { dbUI.more['all-' + q.dataset.dbq] = 0; dbRender(); dbRefocus('db-q'); }, 250); };
}

// ---------- Export (CSV of the current tab) ----------
// Export (page band): the shared export panel (lp-export.js), with options
// that follow the tab you're on (product owner, 2026-12-02): each tab picks
// its own columns and what to include; Overview picks its sections.
// "Filtered" uses the dashboard filters; "All" ignores them.
function dbExportModels() {
    const filtered = dbModel();
    const f = dbUI.f; dbUI.f = {};
    let all;
    try { all = dbModel(); } finally { dbUI.f = f; }
    return { filtered, all };
}
function dbExport() {
    if (!dbUI.data || typeof lpOpenExportPanel !== 'function') return;
    const tab = dbUI.tab;
    const M = dbExportModels();
    const tabName = DB_TABS.find(t => t[0] === tab)[1];
    const base = { title: 'Export · ' + tabName, report: 'Dashboard · ' + tabName, slug: 'dashboard-' + tab, scopeLabels: ['With dashboard filters', 'Everything'] };
    const v = (r, k) => r[k];
    const groupsFrom = (label, rows, of, order) => {
        const keys = dbUniq(rows.map(of)).filter(x => x !== '' && x != null);
        const ord = order ? order.filter(k => keys.includes(k)).concat(keys.filter(k => !order.includes(k)).sort()) : keys.sort();
        return { label, list: ord.map(k => [k, k]), of };
    };
    if (tab === 'issues') {
        const row = (m, i) => ({ name: i.name, priority: i.priority, gating: dbGating(i) ? 'Gating' : 'Non-Gating', status: i.status, discipline: i.discipline, assigned: dbAssigned(i), asset: m.assetOf(i), phase: m.phaseOf(i), created: dbIso2(i.date_created), progress: dbIso2(i.in_progress_date), closed: dbIso2(i.date_closed), days: i.days_open, aging: i.aging_category, description: i.description });
        const f = M.filtered.iss.map(i => row(M.filtered, i)), a = M.all.d.issues.map(i => row(M.all, i));
        lpOpenExportPanel(Object.assign(base, {
            filtered: () => f, all: () => a, value: v, dateLabel: 'Date created', dateOf: r => r.created, ranges: ['all', 'past7', 'past30', 'past90', 'custom'],
            groups: groupsFrom('Statuses', a, r => r.status || 'No status', DB_ISSUE_STATUS_ORDER),
            cols: [['name', 'Issue #'], ['gating', 'Gating / Non-Gating'], ['priority', 'Priority'], ['status', 'Status'], ['discipline', 'Division'], ['assigned', 'Assigned to'], ['asset', 'Asset'], ['phase', 'Building phase'], ['created', 'Date created'], ['progress', 'In progress date'], ['closed', 'Date closed'], ['days', 'Days open'], ['aging', 'Aging'], ['description', 'Description']]
        }));
    } else if (tab === 'checklists') {
        const row = (m, c) => ({ asset: m.assetOf(c), level: c.level, type: c.type_name, discipline: c.discipline, company: c.assigned_company, phase: m.phaseOf(c), status: c.status, verified: dbIsVerified(c) ? 'Yes' : 'No', complete: dbIsComplete(c) ? 'Yes' : 'No' });
        const f = M.filtered.chk.map(c => row(M.filtered, c)), a = M.all.chkAll.map(c => row(M.all, c));
        lpOpenExportPanel(Object.assign(base, {
            filtered: () => f, all: () => a, value: v,
            groups: groupsFrom('Levels', a, r => r.level || 'No level', DB_LEVEL_ORDER),
            cols: [['asset', 'Asset'], ['level', 'Level'], ['type', 'Type'], ['discipline', 'Discipline'], ['company', 'Assigned to'], ['phase', 'Building phase'], ['status', 'Status'], ['complete', 'Contractor complete'], ['verified', 'Verified']]
        }));
    } else if (tab === 'tests') {
        const row = (m, t) => ({ name: t.name, status: t.status, result: dbPass(t) ? 'Passed' : dbFail(t) ? 'Failed' : 'Outstanding', person: t.assigned_name, company: t.assigned_company, discipline: t.discipline, attempts: t.attempt_count, asset: t.asset_name || m.assetOf(t), phase: m.phaseOf(t) });
        const f = M.filtered.tst.map(t => row(M.filtered, t)), a = M.all.d.tests.map(t => row(M.all, t));
        lpOpenExportPanel(Object.assign(base, {
            filtered: () => f, all: () => a, value: v,
            groups: { label: 'Results', list: [['Passed', 'Passed'], ['Failed', 'Failed'], ['Outstanding', 'Outstanding']], of: r => r.result },
            cols: [['name', 'Name'], ['status', 'Status'], ['result', 'Result'], ['person', 'Assigned to'], ['company', 'Contractor'], ['discipline', 'Discipline'], ['attempts', 'Attempts'], ['asset', 'Asset'], ['phase', 'Building phase']]
        }));
    } else if (tab === 'equipment') {
        const row = e => ({ name: e.name, type: e.type, discipline: e.discipline, status: e.status, state: DB_LABELS.equipment[dbEqState(e.status)] || e.status || 'No status', space: e.space, phase: e.building_phase, floor: e.floor_parsed, cl_total: e.cl_total, cl_done: e.cl_done, ts_total: e.ts_total, ts_passed: e.ts_passed, iss_total: e.iss_total, iss_open: e.iss_open });
        const onTab = e => (!dbUI.eqB || e.building_phase === dbUI.eqB) && (!dbUI.eqF || e.floor_parsed === dbUI.eqF);
        const f = dbEquipmentRows(M.filtered).filter(onTab).map(row), a = dbEquipmentRows(M.all).map(row);
        lpOpenExportPanel(Object.assign(base, {
            filtered: () => f, all: () => a, value: v,
            groups: groupsFrom('Equipment statuses', a, r => r.state, Object.values(DB_LABELS.equipment)),
            cols: [['name', 'Name'], ['type', 'Type'], ['discipline', 'Discipline'], ['status', 'Status'], ['space', 'Space'], ['phase', 'Building phase'], ['floor', 'Floor'], ['cl_total', 'Checklists'], ['cl_done', 'Checklists done'], ['ts_total', 'Tests'], ['ts_passed', 'Tests passed'], ['iss_total', 'Issues'], ['iss_open', 'Issues open']]
        }));
    } else {
        const f = dbOverviewRows(M.filtered), a = dbOverviewRows(M.all);
        lpOpenExportPanel(Object.assign(base, {
            filtered: () => f, all: () => a, value: v,
            groups: { label: 'Sections', list: DB_OV_SECTIONS.filter(x => typeof lpModuleOn !== 'function' || ({ 'Schedule this week': 'schedule', 'The Bridge': 'bridge', 'Tamper seals': 'tamperseals' }[x] ? lpModuleOn({ 'Schedule this week': 'schedule', 'The Bridge': 'bridge', 'Tamper seals': 'tamperseals' }[x]) : true)).map(x => [x, x]), of: r => r.section }, groupHeadings: true,
            cols: [['section', 'Section'], ['measure', 'Measure'], ['value', 'Value'], ['note', 'Note']]
        }));
    }
}
// Overview export: the numbers behind each overview card, one per row.
const DB_OV_SECTIONS = ['Project at a glance', 'Schedule this week', 'The Bridge', 'Tamper seals', 'Issues', 'Checklists', 'Functional tests', 'Equipment'];
function dbOverviewRows(m) {
    const out = [];
    const add = (section, measure, value, note) => out.push({ section, measure, value, note: note || '' });
    const open = m.iss.filter(i => i.status !== 'Closed');
    const gating = open.filter(dbGating).length;
    const ver = m.chk.filter(dbIsVerified).length, cdone = m.chk.filter(dbIsComplete).length;
    const p = m.tst.filter(dbPass).length, fl = m.tst.filter(dbFail).length;
    const released = m.eq.filter(e => dbEqState(e.status) === 'success').length;
    add('Project at a glance', 'Open issues', open.length, gating + ' Gating · ' + (open.length - gating) + ' Non-Gating');
    add('Project at a glance', 'Checklists verified', dbPct(ver, m.chk.length) + '%', ver + ' of ' + m.chk.length);
    add('Project at a glance', 'Tests passed', p, fl + ' failed of ' + m.tst.length);
    add('Project at a glance', 'Equipment released', released, 'of ' + m.eq.length);
    const on = k => typeof lpModuleOn !== 'function' || lpModuleOn(k);
    const sw = on('schedule') ? dbScheduleWeek() : null;
    if (!on('schedule')) { /* module off: no section */ }
    else if (sw) {
        const SL = typeof SCHED_STATE_LABELS !== 'undefined' ? SCHED_STATE_LABELS : {};
        add('Schedule this week', 'Lines', sw.week.length, dbIso(sw.from) + ' to ' + dbIso(sw.to));
        Object.keys(SL).forEach(k => { const n = sw.week.filter(r => r._st === k).length; if (n) add('Schedule this week', SL[k], n); });
        add('Schedule this week', "Today's lines", sw.today.length);
    } else add('Schedule this week', 'Lines', '', 'Open the Schedule first to include it');
    const br = on('bridge') ? dbBridgeNow() : null;
    if (!on('bridge')) { /* module off: no section */ }
    else if (br) {
        const BL = typeof BR_STATE_LABELS !== 'undefined' ? BR_STATE_LABELS : {};
        add('The Bridge', 'Activities in plan', br.live.length);
        Object.keys(BL).forEach(k => { const n = br.live.filter(x => x.status === k).length; if (n) add('The Bridge', BL[k], n); });
        if (br.ms) { const d = br.req.filter(x => x.status === 'success').length; add('The Bridge', br.ms.name + ' readiness', dbPct(d, br.req.length) + '%', d + ' of ' + br.req.length + ' lines done'); }
    } else add('The Bridge', 'Activities in plan', '', 'Open The Bridge first to include it');
    const seals = on('tamperseals') ? dbSealsNow() : null;
    if (!on('tamperseals')) { /* module off: no section */ }
    else if (seals) {
        const TL = typeof TS_STATE_LABELS !== 'undefined' ? TS_STATE_LABELS : {};
        add('Tamper seals', 'Seals', seals.length);
        Object.keys(TL).forEach(k => { const n = seals.filter(r => tsState(r.status) === k).length; if (n) add('Tamper seals', TL[k], n); });
    } else add('Tamper seals', 'Seals', '', 'Open Tamper Seals first to include it');
    add('Issues', 'Open', open.length);
    add('Issues', 'Gating Issues (open)', gating);
    add('Issues', 'Non-Gating Issues (open)', open.length - gating);
    add('Issues', 'Open over 60 days', open.filter(i => dbDaysOpen(i) > 60).length, 'Escalate');
    add('Checklists', 'Total', m.chk.length);
    add('Checklists', 'Contractor complete', cdone, dbPct(cdone, m.chk.length) + '%');
    add('Checklists', 'Verified', ver, dbPct(ver, m.chk.length) + '%');
    dbOrderVals(m.chk.map(c => c.level), DB_LEVEL_ORDER).forEach(l => { const c = m.chk.filter(x => x.level === l); add('Checklists', l + ' verified', c.filter(dbIsVerified).length, 'of ' + c.length); });
    add('Functional tests', 'Total', m.tst.length);
    add('Functional tests', 'Passed', p);
    add('Functional tests', 'Failed', fl);
    add('Functional tests', 'Outstanding', m.tst.length - p - fl);
    add('Equipment', 'Total', m.eq.length);
    Object.keys(DB_LABELS.equipment).forEach(k => add('Equipment', DB_LABELS.equipment[k], m.eq.filter(e => dbEqState(e.status) === k).length));
    return out;
}
const dbIso2 = v => { const d = dbDay(v); return d ? dbIso(d) : ''; };

// ---------- Classic dashboard, mount and page band ----------
// The old Plotly dashboard is only loaded when "Classic dashboard" is opened.
if (typeof ensureDashboardMounted === 'function') {
    const _dbMount = ensureDashboardMounted;
    ensureDashboardMounted = function () {
        return dbUI.classic ? _dbMount() : Promise.resolve();
    };
}
function dbOpenClassic() {
    if (typeof schedCloseDrawer === 'function') schedCloseDrawer();
    dbUI.classic = true;
    const host = document.getElementById('dashboard-view');
    if (host) { host.classList.add('db-classic'); host.scrollTop = 0; }
    if (typeof ensureDashboardMounted === 'function') {
        Promise.resolve(ensureDashboardMounted()).then(() => window.dispatchEvent(new Event('resize'))).catch(() => { /* logged by ensureDashboardMounted */ });
    }
}
function dbCloseClassic() {
    const host = document.getElementById('dashboard-view');
    if (host) { host.classList.remove('db-classic'); host.scrollTop = 0; }
    dbRender();
}
function dbEnsureMount() {
    const host = document.getElementById('dashboard-view');
    if (!host || document.getElementById('db-ds')) return;
    const wrap = document.createElement('div');
    wrap.id = 'db-ds-wrap';
    wrap.innerHTML = '<div class="eq-classic-bar db-classic-bar lp-ds"><span>Classic dashboard: the previous charts, kept while the new screen settles in.</span><button type="button" class="btn btn-primary" onclick="dbCloseClassic()">Back to Dashboard</button></div><div id="db-ds" class="lp-ds eq-ds db-ds"></div>';
    host.insertBefore(wrap, host.firstChild);
    document.addEventListener('keydown', dbEscape);
}

if (typeof schedBandActions === 'function') {
    const _dbBand = schedBandActions;
    schedBandActions = function (viewType) {
        _dbBand(viewType);
        if (viewType !== 'dashboard') return;
        const box = document.getElementById('page-band-actions');
        if (box) box.innerHTML = `<button type="button" class="btn btn-outline" onclick="dbExport()">${DB_ICON_DOWN}Export</button>`;
    };
}
if (typeof updatePageBand === 'function') {
    const _dbUpd = updatePageBand;
    updatePageBand = function (viewType, navBtn) {
        _dbUpd(viewType, navBtn);
        if (viewType === 'dashboard') {
            dbEnsureMount();
            dbUI.classic = document.getElementById('dashboard-view').classList.contains('db-classic');
            dbRender(); dbLoad();
        }
    };
}

// Module switches changed (project load or Settings): redraw if it's showing.
window.addEventListener('lp:modules', () => { if (document.getElementById('db-ds') && typeof dbRender === 'function') { try { dbRender(); } catch (e) { console.warn('Dashboard redraw failed', e); } } });
