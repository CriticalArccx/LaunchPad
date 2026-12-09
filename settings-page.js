// Settings page (ArcLab redesign, ARC-532).
//
// The canvas Settings artboard, shown in the main app area as the
// "settings" view (the nav's Settings button opens it):
//   Schedule                  Open item rules & checklist types (admins edit,
//                             everyone else reads). Saved to
//                             launchpad_schedule_config.readiness_rules as
//                             { version: 2, tree, types, status } (see
//                             schedule-readiness.js), with an explicit Save.
//   Schedule > Phase rules    Which checklist statuses are Open / Ready to
//                             walk / Closed, which issue statuses are Open /
//                             Closed, which issue priorities are Gating /
//                             Non-gating (ARC-632). Saved to the status lists
//                             in launchpad_equipment_tracker_config.config,
//                             which the Schedule, the Equipment Status
//                             Tracker and the central Sheet engine read.
//   Equipment Status Tracker  Phase rules, read-only: they belong to each
//                             project's Google Sheet and sync into
//                             launchpad_equipment_tracker_data.phase_rules.
//   Project                   Appearance (light / dark header), plus links
//                             to Manage access, Asset attributes, Dropdown
//                             lists and Modules (existing screens, admins).
//   Module settings           Each module's own settings (admins).

const ST_PHASES = [['L2', 'L2 installation verification'], ['L3', 'L3 start-up verification'], ['L4', 'L4 functional testing']];
// Issues are picked as Gating Issues or Non-Gating Issues (product owner,
// 2026-12-01); they are still saved as item "issue" with sev, so older
// rules keep working. "All issues" only shows for an older rule that has it.
const ST_KINDS = ['Checklist', 'Test', 'Gating Issues', 'Non-Gating Issues', 'Tamper seal'];
// The rule builder's item choices: no "Tamper seal" when Tamper Seals is off
// for this project, unless a saved rule already uses it (so it still reads).
function stKindsShown(lf) {
    const cur = stKindName(lf);
    let k = ST_KINDS.filter(x => x !== 'Tamper seal' || typeof lpModuleOn !== 'function' || lpModuleOn('tamperseals') || cur === x);
    if (lf.item === 'issue' && cur === 'All issues') k = k.concat(['All issues']);
    return k;
}
const ST_KIND_KEY = { 'Checklist': 'checklist', 'Test': 'test', 'Gating Issues': 'issue', 'Non-Gating Issues': 'issue', 'All issues': 'issue', 'Tamper seal': 'seal' };
const ST_KIND_SEV = { 'Gating Issues': 'Gating', 'Non-Gating Issues': 'Non-gating', 'All issues': 'Any' };
const ST_KIND_NAME = { checklist: 'Checklist', test: 'Test', issue: 'Gating Issues', seal: 'Tamper seal' };
const stKindName = lf => lf.item !== 'issue' ? ST_KIND_NAME[lf.item] : lf.sev === 'Gating' ? 'Gating Issues' : lf.sev === 'Non-gating' ? 'Non-Gating Issues' : 'All issues';
const ST_STATES = { checklist: ['Open', 'Ready to walk', 'Closed'], test: ['Not passed', 'Failed'], issue: ['Open'], seal: ['Broken', 'Not applied', 'Re-inspection due'] };
const ST_METRICS = [['maxGate', 'Gate CL open'], ['maxSupport', 'Support CL open'], ['maxSupportPendingCx', 'Support CL closed, not Cx complete'], ['maxGatingIssues', 'Gating Issues open'], ['maxNonGatingIssues', 'Non-Gating Issues open']];
const ST_MODULES = [
    ['schedule', 'Schedule', 'Columns, system data and schedule options'],
    ['equipment', 'Equipment Tracker', 'System config'],
    ['tamperseals', 'Tamper Seals', 'Seal tracker settings'],
    ['dashboard', 'Dashboard', 'Dashboard settings'],
    ['powerflow', 'Power Flow', 'Match-up settings']
];
const ST_TITLES = { sched: 'Schedule settings', phase: 'Schedule phase rules', dur: 'Schedule durations', eq: 'Equipment Status Tracker settings', app: 'Appearance' };
// The three phase rule cards (ARC-632): the group keys are SCHED_GROUPS'.
// Checklist type groups (ARC-665), as the Sheet's Settings tab has them:
// [key, label, the switch that turns the column on in the tracker config].
const ST_TYPE_GROUPS = [
    ['l2Gate', 'L2 Gate', 'showL2Gate'], ['l2Supp', 'L2 Support', 'showL2Supp'],
    ['l3Gate', 'L3 Gate', 'showL3Gate'], ['l3Supp', 'L3 Support', 'showL3Supp'],
    ['l4Gate', 'L4 Gate', 'showL4Gate'], ['l4Supp', 'L4 Support', 'showL4Supp'],
    ['other', 'Other', null]
];
const ST_SHOW_KEYS = ST_TYPE_GROUPS.filter(x => x[2]).map(x => x[2]);
// The colour a status gets when it has none: its group's (the tracker's defaults).
const ST_GROUP_COLOR = { 'checklist.open': '#fff9c4', 'checklist.ready': '#c8e6c9', 'checklist.closed': '#81c784', 'issueStatus.open': '#fff9c4', 'issueStatus.closed': '#c8e6c9', 'issuePriority.gating': '#ffcdd2', 'issuePriority.nonGating': '#ffe0b2' };
const ST_GROUP_CARDS = [
    ['checklist', 'Checklist statuses', 'Checklist status', 'A checklist whose status is in no group counts as Open. A verified checklist counts as Closed.', 'Not assigned (counts as Open)'],
    ['issueStatus', 'Issue statuses', 'Issue status', 'Only issues whose status is in Open count as open items.', 'Not assigned (not open)'],
    ['issuePriority', 'Issue priority', 'Priority', 'A priority is Gating when it is, or contains, a Gating entry (so “High” also covers “1 - High”), unless it is listed as Non-gating itself. Any other priority counts as Non-gating on the Schedule.', 'Not assigned (Non-gating on the Schedule)']
];

const stUI = {
    sec: 'sched',
    sched: { key: null, loading: false, loaded: false, err: '', colMissing: false, draft: null, base: '', saving: false, status: '', open: {}, typesOpen: false, newType: '', newAct: '', pv: 0 },
    eq: { key: null, loading: false, loaded: false, err: '', rules: [], rows: [], syncedAt: null, closed: {}, pv: 0 },
    phase: { key: null, loading: false, loaded: false, err: '', draft: null, base: '', source: '', saving: false, status: '', added: { checklist: [], issueStatus: [], issuePriority: [] }, newVal: {} },
    // The Schedule's status rules (ARC-666): launchpad_schedule_config.phase_rules,
    // kept and saved apart from the Equipment Status Tracker's rules.
    lp: { key: null, loading: false, loaded: false, err: '', colMissing: false, source: '', headers: [], rows: [], base: '', saving: false, status: '', closed: {} },
    // Schedule status source (ARC-659): 'live' or 'engine', and the setup
    // checks shown before switching.
    src: { key: null, value: 'live', colMissing: false, failed: false, saving: false, msg: '', hasRules: null, hasDur: null },
    dur: { key: null, loading: false, loaded: false, err: '', colMissing: false, draft: null, base: '', saving: false, status: '', paste: '', pasteOpen: false, pasteMsg: '', newType: '' },
    appStatus: ''
};

const stEsc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const stIsAdmin = () => window.userRole === 'admin';
const stClone = x => JSON.parse(JSON.stringify(x));
const stCaret = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="m6 3.5 4.5 4.5L6 12.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const stOpt = (list, cur) => {
    const l = list.slice();
    if (cur && !l.includes(cur)) l.push(cur);
    return l.map(o => `<option value="${stEsc(o)}"${o === cur ? ' selected' : ''}>${stEsc(o)}</option>`).join('');
};

if (typeof PAGE_BANDS === 'object' && PAGE_BANDS && !PAGE_BANDS.settings) {
    PAGE_BANDS.settings = { title: 'Settings', desc: 'Open item rules and appearance for this project; admins also see phase rules and each module\'s own settings.' };
}

// ---------- Mount and routing ----------
function stEnsureMount() {
    if (document.getElementById('st-ds')) return;
    let host = document.getElementById('settings-view');
    if (!host) {
        const fb = document.getElementById('feedback-view');
        if (!fb || !fb.parentNode) return;
        host = document.createElement('div');
        host.id = 'settings-view';
        host.style.display = 'none';
        fb.parentNode.insertBefore(host, fb);
    }
    host.classList.add('st-host');
    const box = document.createElement('div');
    box.id = 'st-ds';
    box.className = 'lp-ds st-ds';
    host.appendChild(box);
    box.addEventListener('click', stOnClick);
    box.addEventListener('change', stOnChange);
    box.addEventListener('input', stOnInput);
    box.addEventListener('keydown', stOnKey);
}

// Open the Settings page, optionally on a section ('sched' | 'eq' | 'app').
// opts.activity opens that activity's rule.
function lpOpenSettings(section, opts) {
    stEnsureMount();
    if (section && ST_TITLES[section]) stUI.sec = section;
    if (!stIsAdmin() && stUI.sec === 'sched' && !section) stUI.sec = 'app';
    if (!stIsAdmin() && stUI.sec === 'eq') stUI.sec = 'app'; // phase rules are admin-only
    if (opts && opts.activity) stUI.sched.wantAct = String(opts.activity);
    const btn = document.getElementById('nav-settings') || document.querySelector('#sidebar .nav-item');
    if (window.__currentView !== 'settings' && typeof switchMainView === 'function' && btn) switchMainView('settings', btn);
    else { stRender(); stLoad(); }
}

if (typeof updatePageBand === 'function') {
    const _stUpd = updatePageBand;
    updatePageBand = function (viewType, navBtn) {
        if (viewType === 'settings') stEnsureMount();
        _stUpd(viewType, navBtn);
        if (viewType === 'settings') { stRender(); stLoad(); }
    };
}

(function stInit() {
    const go = () => {
        stEnsureMount();
        const b = document.getElementById('nav-settings');
        if (b) b.onclick = () => lpOpenSettings();
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', go); else go();
})();

// ---------- Loading ----------
function stLoad() {
    if (stUI.sec === 'sched') stLoadSched();
    if (stUI.sec === 'phase') { stLoadPhase(); stLoadLp(); }
    if (stUI.sec === 'dur') stLoadDur();
    if (stUI.sec === 'eq' && stIsAdmin()) stLoadEq();
}

async function stLoadSched(force) {
    const S = stUI.sched;
    const key = window.LP_CONFIG && LP_CONFIG.projectKey;
    if (!key || typeof _supabase === 'undefined' || S.loading || (S.key === key && S.loaded && !force)) { stApplyWant(); return; }
    S.loading = true; S.key = key; S.err = ''; S.colMissing = false;
    stRender();
    try {
        const [res] = await Promise.all([
            _supabase.from('launchpad_schedule_config').select('readiness_rules').eq('project_key', key).maybeSingle(),
            typeof schedReadinessLoad === 'function' ? schedReadinessLoad() : null
        ]);
        if (res.error && res.error.code === '42703') S.colMissing = true;
        else if (res.error) throw res.error;
        stSetDraft(res.data && res.data.readiness_rules);
        S.loaded = true;
    } catch (e) {
        console.warn('Open item rules could not be loaded', e);
        S.err = 'The open item rules could not be loaded. Check your connection and try again.';
    } finally {
        S.loading = false;
        stApplyWant();
        stRender();
    }
}

function stSetDraft(raw) {
    const S = stUI.sched;
    const c = schedRulesToV2(raw || {});
    if (!c.types) c.types = schedDefaultTypes();
    if (!c.status) c.status = stClone(SCHED_STATUS_DEFAULT);
    S.draft = c;
    S.base = JSON.stringify(c);
    S.status = '';
    if (!Object.keys(S.open).length && c.tree[0]) S.open = { [c.tree[0].id]: true };
}

function stApplyWant() {
    const S = stUI.sched;
    if (!S.wantAct || !S.draft) return;
    const a = schedRuleFor(S.wantAct, S.draft);
    if (a) S.open = Object.assign({}, S.open, { [a.id]: true });
    else if (stIsAdmin()) S.newAct = S.wantAct;
    S.wantAct = null;
}

async function stLoadEq(force) {
    const E = stUI.eq;
    const key = window.LP_CONFIG && LP_CONFIG.projectKey;
    if (!key || typeof _supabase === 'undefined' || E.loading || (E.key === key && E.loaded && !force)) return;
    E.loading = true; E.key = key; E.err = '';
    stRender();
    try {
        const { data, error } = await _supabase.from('launchpad_equipment_tracker_data')
            .select('data, phase_rules, synced_at').eq('project_key', key).maybeSingle();
        if (error) throw error;
        E.rules = (data && Array.isArray(data.phase_rules)) ? data.phase_rules : [];
        E.rows = (data && Array.isArray(data.data)) ? data.data : [];
        E.syncedAt = (data && data.synced_at) || null;
        E.loaded = true;
    } catch (e) {
        console.warn('Phase rules could not be loaded', e);
        E.err = 'The phase rules could not be loaded. Check your connection and try again.';
    } finally {
        E.loading = false;
        stRender();
    }
}

// ---------- Phase rules (ARC-632) ----------
// The project's status lists, from launchpad_equipment_tracker_config. A
// project that never saved them there starts from its Google Sheet's
// Settings tab (read only), else from the built-in lists.
async function stLoadPhase(force) {
    const P = stUI.phase;
    const key = window.LP_CONFIG && LP_CONFIG.projectKey;
    if (!key || typeof _supabase === 'undefined' || P.loading || (P.key === key && P.loaded && !force)) return;
    P.loading = true; P.key = key; P.err = ''; P.status = '';
    stLoadSource(key);
    stRender();
    try {
        const [res] = await Promise.all([
            _supabase.from('launchpad_equipment_tracker_config').select('config').eq('project_key', key).maybeSingle(),
            typeof schedReadinessLoad === 'function' ? schedReadinessLoad() : null
        ]);
        if (res.error) throw res.error;
        const saved = (res.data && res.data.config) || null;
        let g = saved ? schedGroupsFromConfig(saved) : null;
        let from = saved;
        P.source = 'saved';
        if (!g || !Object.values(g.checklist).some(l => l.length)) {
            const sheet = await stSheetLists();
            if (sheet) { g = schedGroupsFromConfig(sheet); P.source = 'sheet'; from = sheet; }
        }
        if (!g || !Object.values(g.checklist).some(l => l.length)) { P.source = 'default'; from = saved; }
        const draft = schedGroupsOrDefault(g);
        // Colours, checklist type groups and the Gate / Support switches
        // (ARC-665), from the same place as the lists.
        draft.colors = stColorsFrom(from);
        draft.shows = {};
        ST_SHOW_KEYS.forEach(k => { draft.shows[k] = !(from && from[k] === false); });
        const savedTypes = saved && saved.checklistTypeGroups && typeof saved.checklistTypeGroups === 'object' ? saved.checklistTypeGroups : null;
        P.typesSource = savedTypes ? 'saved' : 'suggested';
        draft.types = savedTypes ? stTypesClean(savedTypes) : stSuggestTypes(Object.keys((schedReady.values || {}).checklistType || {}));
        P.draft = draft;
        // A start from the Sheet or the built-in lists is unsaved until an
        // admin saves it; so are suggested checklist type groups.
        P.base = P.source === 'saved' && savedTypes ? JSON.stringify(draft) : '';
        P.added = { checklist: [], issueStatus: [], issuePriority: [], ctype: [] };
        P.loaded = true;
    } catch (e) {
        console.warn('Schedule phase rules could not be loaded', e);
        P.err = 'The phase rules could not be loaded. Check your connection and try again.';
    } finally {
        P.loading = false;
        stRender();
    }
}

// ---------- Schedule status rules (ARC-666) ----------
// The rules that give each asset its status on the Schedule (the Sheet's
// "Phase Rules LP" tab; the central engine runs them). Stored as the tab is
// laid out, { headers, rows }, so the columns are found by name the way the
// engine finds them. Cell text is kept exactly as typed ("L2 Open: ").
const ST_LP_DEFAULT_HEADERS = ['Rule Active?', 'Phase', 'Required Prev Status', 'Max Gate CL Open', 'Max Support CL Open', 'Max Gating Issues Open', 'Max Non-Gating Issues Open', 'Include Open CHKs Per Phase', 'Include Open Gating Issues', 'Resulting Status'];
// [key, label, how the engine finds the column, header added if missing]
const ST_LP_CONDS = [
    ['gate', 'Gate CL open', h => h.includes('gate cl')],
    ['supp', 'Support CL open', h => h.includes('support cl') && !h.includes('pend')],
    ['suppPend', 'Support CL closed, not Cx complete', h => h.includes('pend. cx') || h.includes('pending cx') || (h.includes('supp') && h.includes('pend'))],
    ['gating', 'Gating Issues open', h => h.includes('max gating') || (h.includes('gating issue') && !h.includes('non') && !h.includes('include'))],
    ['nonGating', 'Non-Gating Issues open', h => (h.includes('non-gating') || h.includes('non gating')) && !h.includes('include')]
];
// What a branch lists with its status, by the Phase rules groups:
// [key, group, status, how the column is found, header added if missing].
// Open checklists and Gating issues are the engine's own two columns; the
// others are listed by LaunchPad on the Schedule.
const ST_LP_INCS = [
    ['incChk', 'Checklists', 'Open', h => h.includes('include open chk'), 'Include Open CHKs Per Phase'],
    ['incReady', 'Checklists', 'Ready to walk', h => h.includes('include ready'), 'Include Ready to Walk CHKs'],
    ['incClosed', 'Checklists', 'Closed', h => h.includes('include closed'), 'Include Closed CHKs'],
    ['incIss', 'Issues', 'Gating', h => h.includes('include open gating'), 'Include Open Gating Issues'],
    ['incNon', 'Issues', 'Non-gating', h => h.includes('include non'), 'Include Non-Gating Issues'],
    ['incIntact', 'Tamper seals', 'Intact', h => h.includes('include intact'), 'Include Intact Seals'],
    ['incBroken', 'Tamper seals', 'Broken', h => h.includes('include broken'), 'Include Broken Seals']
];
function stLpCols(headers) {
    const h = headers.map(x => String(x == null ? '' : x).toLowerCase().trim());
    const f = fn => h.findIndex(fn);
    const c = { active: 0, phase: f(x => x.includes('phase') && !x.includes('chk')), prev: f(x => x.includes('prev')), result: f(x => x.includes('result')), color: f(x => x.includes('color') || x.includes('colour')) };
    ST_LP_CONDS.forEach(([k, , fn]) => { c[k] = f(fn); });
    ST_LP_INCS.forEach(([k, , , fn]) => { c[k] = f(fn); });
    return c;
}
const stLpYes = v => v === true || String(v).trim().toUpperCase() === 'TRUE';
const stLpBoolCol = h => { const l = String(h).toLowerCase(); return l.includes('active') || l.includes('include'); };
function stLpNormalize(headers, rows) {
    const hs = (headers || []).map(x => String(x == null ? '' : x));
    const rs = (rows || []).map(r => hs.map((h, i) => { const v = Array.isArray(r) ? r[i] : ''; return stLpBoolCol(h) ? stLpYes(v) : (v == null ? '' : v); }));
    return { headers: hs, rows: rs };
}
const stLpSerial = L => JSON.stringify({ headers: L.headers, rows: L.rows });
const stLpDirty = () => stUI.lp.loaded && stLpSerial(stUI.lp) !== stUI.lp.base;

async function stLoadLp(force) {
    const L = stUI.lp;
    const key = window.LP_CONFIG && LP_CONFIG.projectKey;
    if (!key || typeof _supabase === 'undefined' || L.loading || (L.key === key && L.loaded && !force)) return;
    L.loading = true; L.key = key; L.err = ''; L.status = ''; L.colMissing = false; L.loaded = false;
    stRender();
    try {
        const res = await _supabase.from('launchpad_schedule_config').select('phase_rules').eq('project_key', key).maybeSingle();
        if (res.error && res.error.code === '42703') L.colMissing = true;
        else if (res.error) throw res.error;
        const saved = res.data && res.data.phase_rules;
        let t = null;
        if (saved && Array.isArray(saved.headers) && saved.headers.length) { t = saved; L.source = 'launchpad'; }
        else if (window.GOOGLE_SCRIPT_URL) {
            try {
                const r = await fetch(`${window.GOOGLE_SCRIPT_URL}?action=getPhaseRules&t=${Date.now()}`);
                const j = await r.json();
                if (j && j.status === 'success' && Array.isArray(j.data) && j.data.length) { t = { headers: j.data[0], rows: j.data.slice(1) }; L.source = 'sheet'; }
            } catch (e) { console.warn('The Sheet\'s Phase Rules LP tab could not be read', e); }
        }
        if (!t) { t = { headers: ST_LP_DEFAULT_HEADERS, rows: [] }; L.source = 'none'; }
        const n = stLpNormalize(t.headers, t.rows);
        L.headers = n.headers; L.rows = n.rows;
        L.base = L.source === 'launchpad' ? stLpSerial(L) : '';
        L.loaded = true;
    } catch (e) {
        console.warn('Schedule status rules could not be loaded', e);
        L.err = 'The Schedule\'s status rules could not be loaded. Check your connection and try again.';
    } finally {
        L.loading = false;
        stRender();
    }
}

// The column for key, adding it (at the end, so the Sheet's other columns
// keep their places) if the table hasn't got it.
function stLpEnsureCol(key) {
    const L = stUI.lp;
    let c = stLpCols(L.headers)[key];
    if (c !== -1) return c;
    const def = ST_LP_INCS.find(x => x[0] === key);
    if (!def) return -1;
    L.headers.push(def[4]);
    L.rows.forEach(r => r.push(false));
    return L.headers.length - 1;
}
function stLpMut(fn) {
    if (!stIsAdmin() || !stUI.lp.loaded || stUI.lp.colMissing) return;
    fn(stUI.lp);
    stUI.lp.status = '';
    stRender();
}
function stLpAdd(ph) {
    stLpMut(L => {
        const c = stLpCols(L.headers);
        const row = L.headers.map(h => stLpBoolCol(h) ? false : '');
        row[0] = true;
        if (c.phase !== -1) row[c.phase] = ph;
        let at = -1;
        L.rows.forEach((r, i) => { if (c.phase !== -1 && String(r[c.phase]).trim().toUpperCase() === ph) at = i; });
        L.rows.splice(at === -1 ? L.rows.length : at + 1, 0, row);
    });
}
// Move a rule up or down among its phase's rules.
function stLpMove(i, dir) {
    stLpMut(L => {
        const c = stLpCols(L.headers);
        const ph = r => c.phase === -1 ? '' : String(r[c.phase]).trim().toUpperCase();
        let j = i + dir;
        while (j >= 0 && j < L.rows.length && ph(L.rows[j]) !== ph(L.rows[i])) j += dir;
        if (j < 0 || j >= L.rows.length) return;
        const t = L.rows[i]; L.rows[i] = L.rows[j]; L.rows[j] = t;
    });
}
function stLpBar() {
    const L = stUI.lp;
    const dirty = stLpDirty();
    const st = L.saving ? 'Saving…' : (/^Not saved/.test(L.status) ? L.status : (dirty ? 'Unsaved changes' : L.status));
    return `<span class="st-saved${/^Not saved/.test(st) ? ' err' : (st === 'Unsaved changes' ? ' warn' : '')}" role="status" aria-live="polite">${stEsc(st)}</span><span class="st-grow"></span>
      ${dirty && !L.saving && L.base ? '<button type="button" class="btn btn-outline" data-st="lpDiscard" data-fk="lpDiscard">Discard changes</button>' : ''}
      <button type="button" class="btn btn-primary" data-st="lpSave" data-fk="lpSave"${!dirty || L.saving ? ' disabled' : ''}>Save status rules</button>`;
}
function stLpRefreshBar() {
    const bar = document.querySelector('#st-ds .st-lpbar');
    if (bar) bar.innerHTML = stLpBar();
}
async function stSaveLp() {
    const L = stUI.lp;
    const key = window.LP_CONFIG && LP_CONFIG.projectKey;
    if (!stIsAdmin() || !L.loaded || L.saving || L.colMissing || !key) return;
    const table = { headers: L.headers.slice(), rows: L.rows.map(r => r.slice()) };
    L.saving = true; L.status = 'Saving…';
    stRender();
    try {
        const { error } = await _supabase.from('launchpad_schedule_config')
            .upsert({ project_key: key, phase_rules: table, updated_by: window.__currentUserEmail || null }, { onConflict: 'project_key' });
        if (error) throw error;
        L.base = stLpSerial(L);
        L.source = 'launchpad';
        L.status = 'Saved';
        if (schedReady.key === key) { schedReady.lpRules = table; if (typeof autoCleanUI === 'function') autoCleanUI(); }
        // Copy to the Sheet's Phase Rules LP tab, as the Schedule config does,
        // so a site still on its own script keeps working. LaunchPad's copy is
        // the one kept; a failed copy only leaves the Sheet behind.
        if (window.GOOGLE_SCRIPT_URL) {
            const rows = [table.headers].concat(table.rows.map(r => r.map((v, i) => {
                if (stLpBoolCol(table.headers[i])) return v === true ? 'TRUE' : 'FALSE';
                const s = String(v == null ? '' : v);
                return /^\s*[=+\-]/.test(s) ? "'" + s : s;
            })));
            try { await fetch(window.GOOGLE_SCRIPT_URL, { method: 'POST', body: JSON.stringify({ action: 'setPhaseRules', data: rows }), mode: 'no-cors' }); }
            catch (e) { console.warn('The status rules could not be copied to the Google Sheet', e); }
        }
    } catch (e) {
        L.status = 'Not saved: ' + ((e && e.message) || 'try again');
    } finally {
        L.saving = false;
        stRender();
    }
}

function stLpHtml(admin) {
    const L = stUI.lp;
    const head = `<div class="st-col" style="gap: 4px;"><h2 id="st-lp-h" class="h2">Schedule status rules</h2>
        <p class="cap">For each phase, branches are tried from the top. The first branch whose conditions all hold sets the asset's status on the Schedule (the central engine runs these rules). A blank condition always holds; a number on its own means “at most”; “= 0” and “>= 1” also work. These are the Schedule's own rules, saved apart from the <button type="button" class="st-inlink" data-st="go" data-sec="eq">Equipment Status Tracker's phase rules</button>.</p></div>`;
    if (L.err) return `<section class="card" aria-labelledby="st-lp-h">${head}<div class="lp-empty">${stEsc(L.err)}<div style="margin-top: 12px;"><button type="button" class="btn btn-outline" data-st="lpRetry">Try again</button></div></div></section>`;
    if (!L.loaded) return `<section class="card" aria-labelledby="st-lp-h">${head}<div class="lp-empty">${L.loading ? 'Loading the status rules…' : 'Open a project to see its status rules.'}</div></section>`;
    const edit = admin && !L.colMissing;
    const dis = edit ? '' : ' disabled';
    const c = stLpCols(L.headers);
    const notes = (L.colMissing ? stBanner('Shown from the Google Sheet. They can\'t be saved in LaunchPad until an admin runs <code>sync/schedule_phase_rules.sql</code> in Supabase.', 'warn') : '')
        + (!L.colMissing && L.source === 'sheet' ? stBanner('Read from the project\'s Google Sheet (Phase Rules LP tab) and not saved in LaunchPad yet. Save to keep them in LaunchPad.', 'warn') : '')
        + (!L.colMissing && L.source === 'none' ? stBanner('No status rules were found in LaunchPad or the Google Sheet. Add a branch to start.', 'warn') : '')
        + (c.result === -1 ? stBanner('The rules have no Resulting Status column, so the engine can\'t use them.', 'warn') : '');
    const ph = r => c.phase === -1 ? '' : String(r[c.phase] == null ? '' : r[c.phase]).trim().toUpperCase();
    const phases = ['L2', 'L3', 'L4'];
    L.rows.forEach(r => { const p = ph(r); if (p && !phases.includes(p)) phases.push(p); });
    const condBad = v => { const s = String(v == null ? '' : v).trim().replace(/^'/, ''); return s !== '' && !/^(>=|<=|>|<|=)?\s*\d+$/.test(s); };
    const tree = phases.map(p => {
        const idxs = L.rows.map((r, i) => ph(r) === p ? i : -1).filter(i => i !== -1);
        const isOpen = !L.closed[p];
        let nActive = 0;
        const brs = idxs.map((ri, n) => {
            const r = L.rows[ri];
            const on = stLpYes(r[0]);
            const fld = (k, label, ph2) => c[k] === -1 ? '' : `<div class="t-leaf"><span class="andtag">${'{AND}'}</span><span class="mlabel">${label}</span><input class="input st-lpin${k === 'prev' ? ' wide' : ''}${condBad(r[c[k]]) && k !== 'prev' ? ' bad' : ''}" type="text" aria-label="${stEsc(p + ' branch ' + (n + 1) + ' ' + label)}" placeholder="${ph2 || 'any'}" value="${stEsc(r[c[k]])}" data-sti="lpCell" data-r="${ri}" data-c="${c[k]}" data-fk="lp-${ri}-${c[k]}"${dis}>${k !== 'prev' && condBad(r[c[k]]) ? '<span class="cap">not a number rule, so this branch never holds</span>' : ''}</div>`;
            let conds = [fld('prev', 'Previous phase status contains', 'any (start with ! for “does not contain”)')].concat(ST_LP_CONDS.map(([k, label]) => fld(k, label))).filter(Boolean);
            const hasCond = (c.prev !== -1 && String(r[c.prev]).trim()) || ST_LP_CONDS.some(([k]) => c[k] !== -1 && String(r[c[k]]).trim());
            conds = conds.map((h, i) => h.replace('{AND}', i === 0 ? 'IF' : 'AND'));
            const pill = !on ? 'OFF' : (!hasCond ? (nActive ? 'ELSE' : 'ALWAYS') : (nActive ? 'ELSE IF' : 'IF'));
            const pillCls = !on ? 'off' : (!hasCond ? (nActive ? 'else' : 'always') : 'if');
            if (on) nActive++;
            const color = c.color !== -1 ? stSafeColor(r[c.color]) : '';
            const incs = ['Checklists', 'Issues', 'Tamper seals'].map(g => `<span class="st-incg"><span class="mlabel">${g}</span>${ST_LP_INCS.filter(x => x[1] === g).map(([k, , label]) => `<label class="st-inc"><input type="checkbox" data-stc="lpInc" data-r="${ri}" data-k="${k}" data-fk="lpi-${ri}-${k}"${c[k] !== -1 && stLpYes(r[c[k]]) ? ' checked' : ''}${dis}>${label}</label>`).join('')}</span>`).join('');
            return `<div class="t-br${on ? '' : ' off'}" role="treeitem" aria-label="${pill} branch ${n + 1}">
                <div class="t-brhead"><span class="pill ${pillCls}">${pill}</span>
                  <label class="st-inc"><input type="checkbox" data-stc="lpOn" data-r="${ri}" data-fk="lpon-${ri}"${on ? ' checked' : ''}${dis}>On</label>
                  ${edit ? `<span class="st-grow"></span><button type="button" class="btn btn-outline lp-mini" aria-label="Move up" data-st="lpUp" data-r="${ri}" data-fk="lpup-${ri}"${n === 0 ? ' disabled' : ''}>↑</button><button type="button" class="btn btn-outline lp-mini" aria-label="Move down" data-st="lpDown" data-r="${ri}" data-fk="lpdn-${ri}"${n === idxs.length - 1 ? ' disabled' : ''}>↓</button><button type="button" class="tdel" aria-label="Delete ${stEsc(p)} branch ${n + 1}" data-st="lpDel" data-r="${ri}" data-fk="lpdel-${ri}">×</button>` : ''}</div>
                <div class="t-leaves" role="group">
                  ${conds.join('')}
                  <div class="t-leaf result"><span class="then">THEN status</span>
                    ${c.result !== -1 ? `<input class="input st-lpres" type="text" aria-label="${stEsc(p + ' branch ' + (n + 1))} resulting status" placeholder="e.g. L2 Open: " value="${stEsc(r[c.result])}" data-sti="lpCell" data-r="${ri}" data-c="${c.result}" data-fk="lp-${ri}-${c.result}"${dis}>` : ''}
                    ${c.color !== -1 ? `<input type="color" class="st-color" aria-label="Colour" value="${stEsc(/^#[0-9a-f]{6}$/i.test(color) ? color : '#e0e0e0')}" data-stc="lpColor" data-r="${ri}" data-c="${c.color}" data-fk="lpc-${ri}"${dis}>` : ''}
                  </div>
                  <div class="t-leaf st-incs"><span class="then">AND LIST</span>${incs}</div>
                </div>
              </div>`;
        }).join('');
        return `<div class="t-act" role="treeitem" aria-expanded="${isOpen}" aria-label="${stEsc(p)}">
            <div class="t-acthead">
              <button type="button" class="t-toggle" aria-label="${isOpen ? 'Close' : 'Open'} ${stEsc(p)}" aria-expanded="${isOpen}" data-st="lpToggle" data-ph="${stEsc(p)}" data-fk="lpt-${stEsc(p)}"><span class="caret${isOpen ? ' open' : ''}">${stCaret}</span></button>
              <span class="pill when">PHASE</span><span class="t-name">${stEsc(p)}</span><span class="cap">${idxs.filter(i => stLpYes(L.rows[i][0])).length} of ${idxs.length} ${idxs.length === 1 ? 'branch' : 'branches'} on</span>
            </div>
            ${isOpen ? `<div class="t-kids" role="group">${brs || '<span class="t-leaf empty"><span class="cap">No branches for this phase.</span></span>'}
              ${edit ? `<button type="button" class="btn btn-outline st-lpadd" data-st="lpAdd" data-ph="${stEsc(p)}" data-fk="lpadd-${stEsc(p)}">Add ${stEsc(p)} branch</button>` : ''}</div>` : ''}
          </div>`;
    }).join('');
    return `<section class="card" aria-labelledby="st-lp-h">${head}${notes}
        ${edit ? `<div class="st-row st-lpbar">${stLpBar()}</div>` : ''}
        <p class="cap">“And list” picks what each branch lists with its status, by the groups set below (checklists: Open, Ready to walk, Closed; issues: Gating, Non-gating; tamper seals: Intact, Broken). Open checklists and Gating issues go into the status text by the engine, as before. The others are listed by LaunchPad on the Schedule (line hover and panel) when it uses the engine's status: open Non-gating issues and broken seals count as open items, the rest are listed for information.</p>
        <div class="tree" role="tree" aria-label="Schedule status rules">${tree}</div>
      </section>`;
}

// ---------- Colours and checklist types (ARC-665) ----------
// { 'checklist|not started': '#fff9c4', ... } from a tracker config's lists
// (saved in LaunchPad, or the Sheet's Settings tab).
function stColorsFrom(cfg) {
    const out = {};
    if (!cfg) return out;
    const put = (part, list) => (Array.isArray(list) ? list : []).forEach(x => {
        if (x && typeof x === 'object' && x.name && x.color) out[part + '|' + schedLow(x.name)] = String(x.color);
    });
    put('checklist', cfg.openStatuses); put('checklist', cfg.closedStatuses); put('checklist', cfg.cxCompleteStatuses);
    put('issueStatus', cfg.issueOpenStatuses); put('issueStatus', cfg.issueClosedStatuses);
    put('issuePriority', cfg.gatingIssues); put('issuePriority', cfg.nonGatingIssues);
    return out;
}
const stColorOf = (P, part, v) => (P.draft.colors || {})[part + '|' + schedLow(v)] || ST_GROUP_COLOR[part + '.' + (stGroupOf(P.draft, part, v) || SCHED_GROUPS[part][0][0])] || '#e0e0e0';
// The level and Gate / Support a CxAlloy checklist type name suggests:
// "L2 - TAG" is L2 Gate, "L2A - Receipt" L2 Support, "Level 4" L4 Support.
// No level in the name: Other.
function stSuggestType(name) {
    const n = String(name || '');
    const m = n.match(/level\s*-?\s*(\d)/i) || n.match(/\bL\s*-?\s*(\d)/i);
    const lv = m ? m[1] : '';
    if (!['2', '3', '4'].includes(lv)) return 'other';
    return 'l' + lv + (/\b(tag|gate)\b/i.test(n) ? 'Gate' : 'Supp');
}
function stTypesClean(t) {
    const out = {};
    ST_TYPE_GROUPS.forEach(([k]) => { out[k] = schedListNames(t && t[k]); });
    return out;
}
function stSuggestTypes(names) {
    const out = stTypesClean(null);
    names.slice().sort((a, b) => a.localeCompare(b)).forEach(n => { out[stSuggestType(n)].push(n); });
    return out;
}
const stTypeGroupOf = (types, v) => { const l = schedLow(v); const hit = ST_TYPE_GROUPS.find(([k]) => (types[k] || []).some(x => schedLow(x) === l)); return hit ? hit[0] : ''; };
function stMoveType(v, to) {
    const P = stUI.phase;
    if (!stIsAdmin() || !P.draft) return;
    const l = schedLow(v);
    ST_TYPE_GROUPS.forEach(([k]) => { P.draft.types[k] = (P.draft.types[k] || []).filter(x => schedLow(x) !== l); });
    if (to && P.draft.types[to]) P.draft.types[to].push(v);
    P.status = '';
    stRender();
}
// Copy the colours from the project's Google Sheet (Settings tab) onto the
// statuses with the same names. Unsaved until Save.
async function stSheetColors() {
    const P = stUI.phase;
    if (!stIsAdmin() || !P.draft) return;
    P.status = 'Reading the Sheet’s colours…';
    stRender();
    const sheet = await stSheetLists();
    if (!sheet) { P.status = 'Not saved: the Sheet’s colours couldn’t be read'; stRender(); return; }
    const c = stColorsFrom(sheet);
    let n = 0;
    Object.keys(c).forEach(k => { if (P.draft.colors[k] !== c[k]) { P.draft.colors[k] = c[k]; n++; } });
    P.status = n ? `${n} colour${n === 1 ? '' : 's'} copied from the Sheet. Check and save.` : 'The colours already match the Sheet.';
    stRender();
}

function stTypesHtml(admin) {
    const P = stUI.phase;
    const T = P.draft.types;
    const dis = admin ? '' : ' disabled';
    const seen = (schedReady.values || {}).checklistType || {};
    const names = [];
    const add = v => { if (v && !names.some(x => schedLow(x) === schedLow(v))) names.push(v); };
    Object.keys(seen).sort((a, b) => a.localeCompare(b)).forEach(add);
    ST_TYPE_GROUPS.forEach(([k]) => (T[k] || []).forEach(add));
    (P.added.ctype || []).forEach(add);
    const cols = ST_TYPE_GROUPS.map(([k, label, show]) => {
        const on = show ? P.draft.shows[show] !== false : true;
        const tick = show
            ? `<label class="st-tgon"><input type="checkbox" data-stc="phshow" data-k="${show}" data-fk="show-${show}"${on ? ' checked' : ''}${dis}><span class="lp-sr">${stEsc(label)} </span>On</label>`
            : '<span class="cap">Storage only</span>';
        return `<div class="st-tgcol${on ? '' : ' off'}"><span class="bk-h">${stEsc(label)}</span>${tick}
          <ul>${(T[k] || []).map(n => `<li>${stEsc(n)}</li>`).join('') || '<li class="cap">None</li>'}</ul></div>`;
    }).join('');
    const rows = names.map((v, i) => {
        const nKey = Object.keys(seen).find(x => schedLow(x) === schedLow(v));
        const cur = stTypeGroupOf(T, v);
        return `<tr><th scope="row">${stEsc(v)}</th><td class="cap">${nKey ? seen[nKey] : '<span title="Not in the CxAlloy data right now">0</span>'}</td>
          <td><select class="sel" aria-label="Group for ${stEsc(v)}" data-stc="ctgroup" data-v="${stEsc(v)}" data-fk="ct-${i}"${dis}>
            ${ST_TYPE_GROUPS.map(([k, label]) => `<option value="${k}"${cur === k ? ' selected' : ''}>${stEsc(label)}</option>`).join('')}
            <option value=""${cur ? '' : ' selected'}>Not assigned (Other)</option></select></td></tr>`;
    }).join('');
    const addRow = admin ? `<div class="st-row"><input class="input st-typein" type="text" aria-label="Add a checklist type" placeholder="Add a checklist type not in the data yet" value="${stEsc(P.newVal.ctype || '')}" data-sti="phaseNew" data-p="ctype" data-fk="phnew-ctype"><button type="button" class="btn btn-outline" data-st="phaseAdd" data-p="ctype" data-fk="phadd-ctype">Add</button></div>` : '';
    return `<section class="card" aria-labelledby="st-ph-ctype-h">
        <div class="st-col" style="gap: 4px;"><h2 id="st-ph-ctype-h" class="h2">Checklist types</h2>
          <p class="cap">Sort each CxAlloy checklist type into its level's Gate or Support, as in the Sheet's Settings tab. Other is only for keeping a type somewhere; it isn't used. Untick a column to turn it off (the Equipment Status Tracker hides it). On the Schedule, the open item rules' “${stEsc(SCHED_GATE_TYPE)}” checks use the Gate types.</p></div>
        ${P.typesSource === 'suggested' ? stBanner('No checklist type groups are saved yet, so each type is placed from its name (its level, and Gate if it says Tag or Gate). Check them and save.', 'warn') : ''}
        <div class="st-tggrid">${cols}</div>
        <div class="st-phtable"><table><thead><tr><th scope="col">Checklist type</th><th scope="col">In CxAlloy</th><th scope="col">Group</th></tr></thead><tbody>${rows || `<tr><td colspan="3" class="cap">No checklist types yet.</td></tr>`}</tbody></table></div>
        ${addRow}
      </section>`;
}

// ---------- Schedule status source (ARC-659) ----------
// One read per column, so a column whose SQL hasn't been run yet doesn't
// stop the others. A failed read keeps 'live'.
async function stLoadSource(key) {
    const C = stUI.src;
    C.key = key; C.msg = ''; C.colMissing = false; C.failed = false;
    const one = col => Promise.resolve(_supabase.from('launchpad_schedule_config').select(col).eq('project_key', key).maybeSingle()).catch(e => ({ error: e }));
    const [s, r, d] = await Promise.all([one('status_source'), one('phase_rules'), one('durations')]);
    if (C.key !== key) return;
    if (s.error) { C.colMissing = s.error.code === '42703'; C.failed = !C.colMissing; C.value = 'live'; }
    else C.value = s.data && s.data.status_source === 'engine' ? 'engine' : 'live';
    const has = (x, col) => x.error ? null : !!(x.data && x.data[col] && Array.isArray(x.data[col].rows) && x.data[col].rows.length);
    C.hasRules = has(r, 'phase_rules');
    C.hasDur = has(d, 'durations');
    stRender();
}

async function stSetSource(v) {
    const C = stUI.src;
    const key = window.LP_CONFIG && LP_CONFIG.projectKey;
    if (!stIsAdmin() || C.saving || C.colMissing || C.failed || !key || (v !== 'live' && v !== 'engine') || v === C.value) return;
    C.saving = true; C.msg = 'Saving…';
    stRender();
    try {
        const { error } = await _supabase.from('launchpad_schedule_config')
            .upsert({ project_key: key, status_source: v, updated_by: window.__currentUserEmail || null }, { onConflict: 'project_key' });
        if (error) {
            if (error.code === '42703') { C.colMissing = true; C.msg = ''; }
            else C.msg = 'Not saved: ' + (error.message || 'try again');
            return;
        }
        C.value = v;
        C.msg = v === 'engine' ? 'Saved. The Schedule now uses the engine\'s status.' : 'Saved. The Schedule is back on the live open item rules.';
        if (schedReady.key === key) { schedReady.engine = v === 'engine'; if (typeof autoCleanUI === 'function') autoCleanUI(); }
    } catch (e) {
        C.msg = 'Not saved: ' + ((e && e.message) || 'try again');
    } finally {
        C.saving = false;
        stRender();
    }
}

function stSourceHtml(admin) {
    const C = stUI.src;
    const P = stUI.phase;
    const dis = !admin || C.colMissing || C.failed || C.saving ? ' disabled' : '';
    const opt = (v, title, text) => `<label class="st-srcopt${C.value === v ? ' on' : ''}"><input type="radio" name="st-src" value="${v}" data-stc="source" data-fk="src-${v}"${C.value === v ? ' checked' : ''}${dis}><span class="st-col" style="gap: 2px;"><b>${title}</b><span class="cap">${text}</span></span></label>`;
    const tick = (ok, text, optional) => `<li class="${ok === true ? 'ok' : ok === false ? (optional ? 'opt' : 'no') : 'unk'}"><span aria-hidden="true">${ok === true ? '✓' : ok === false ? (optional ? '–' : '✗') : '?'}</span> ${text}${ok === false ? (optional ? ' (optional)' : ' (not yet)') : ok === null ? ' (can\'t tell: run its SQL first)' : ''}</li>`;
    return `<section class="card" aria-labelledby="st-src-h">
        <div class="st-col" style="gap: 4px;"><h2 id="st-src-h" class="h2">Schedule status source</h2>
          <p class="cap">Which rules mark each Schedule line open or ready (the marker, its hover list, the week's "with open items" count, the "Ready activities" filter and the line panel). Keep this on <b>Live</b> until the engine is set up and checked for this project; you can switch back at any time.</p></div>
        ${C.colMissing ? stBanner('This can\'t be switched yet: run <code>sync/schedule_status_source.sql</code> in Supabase once. Until then the Schedule stays on Live.', 'warn') : ''}
        ${C.failed ? stBanner('The current setting couldn\'t be read, so it can\'t be changed now. The Schedule stays on Live. Reload to try again.', 'warn') : ''}
        <div class="st-srcopts" role="radiogroup" aria-label="Schedule status source">
          ${opt('live', 'Live: open item rules (current)', 'LaunchPad\'s open item rules (Settings > Schedule > Open item rules) mark each line, as now.')}
          ${opt('engine', 'Engine: phase rules', 'The line\'s status, worked out by the central engine from these phase rules, marks it. Red statuses ("L2 Open: …", "Incomplete") are open. The open item rules are kept but not used.')}
        </div>
        ${C.msg ? `<p class="cap${/^Not saved/.test(C.msg) ? ' st-err' : ''}" role="status">${stEsc(C.msg)}</p>` : ''}
        <div class="st-col" style="gap: 4px;"><span class="cap"><b>Before switching to Engine</b></span>
          <ul class="st-checks">
            ${tick(P.draft ? P.source === 'saved' : null, 'Status lists saved in LaunchPad (the groups below)')}
            ${tick(C.hasRules, 'Schedule phase rules saved in LaunchPad (Schedule > Schedule config > Phase rules)')}
            ${tick(C.hasDur, 'Durations saved in LaunchPad (Settings > Schedule > Durations)', true)}
            <li class="unk"><span aria-hidden="true">•</span> The site is set to <b>live</b> on the Engine Sheet's Sites tab, and its shadow run matched (see the engine README)</li>
          </ul></div>
      </section>`;
}

// The status lists on the project's Google Sheet (its script's default
// read, which returns them with the tracker data). Read only.
async function stSheetLists() {
    if (!window.GOOGLE_SCRIPT_URL) return null;
    try {
        const r = await fetch(window.GOOGLE_SCRIPT_URL);
        const j = await r.json();
        return j && j.config && (j.config.openStatuses || j.config.closedStatuses) ? j.config : null;
    } catch (e) {
        console.warn('The Sheet\'s status lists could not be read', e);
        return null;
    }
}

const stPhaseDirty = () => !!stUI.phase.draft && JSON.stringify(stUI.phase.draft) !== stUI.phase.base;

// Which group a value is in ('' = none).
function stGroupOf(g, part, v) {
    const l = schedLow(v);
    const hit = SCHED_GROUPS[part].find(([k]) => (g[part][k] || []).some(x => schedLow(x) === l));
    return hit ? hit[0] : '';
}

function stMovePhase(part, v, to) {
    const P = stUI.phase;
    if (!stIsAdmin() || !P.draft) return;
    const l = schedLow(v);
    SCHED_GROUPS[part].forEach(([k]) => { P.draft[part][k] = (P.draft[part][k] || []).filter(x => schedLow(x) !== l); });
    if (to && P.draft[part][to]) P.draft[part][to].push(v);
    P.status = '';
    stRender();
}

async function stSavePhase() {
    const P = stUI.phase;
    if (!stIsAdmin() || !P.draft || P.saving) return;
    const key = LP_CONFIG.projectKey;
    P.saving = true; P.status = 'Saving…';
    stRender();
    try {
        // Read the row again just before writing, so settings saved from
        // the tracker's System config meanwhile are kept.
        const cur = await _supabase.from('launchpad_equipment_tracker_config').select('config').eq('project_key', key).maybeSingle();
        if (cur.error) throw cur.error;
        const config = schedGroupsToConfig(P.draft, (cur.data && cur.data.config) || {});
        // Colours as set here (ARC-665): each list entry takes its status's colour.
        const colorKey = { openStatuses: 'checklist', closedStatuses: 'checklist', cxCompleteStatuses: 'checklist', issueOpenStatuses: 'issueStatus', issueClosedStatuses: 'issueStatus', gatingIssues: 'issuePriority', nonGatingIssues: 'issuePriority' };
        Object.keys(colorKey).forEach(k => (config[k] || []).forEach(x => { const c = (P.draft.colors || {})[colorKey[k] + '|' + schedLow(x.name)]; if (c) x.color = c; }));
        config.checklistTypeGroups = stTypesClean(P.draft.types);
        ST_SHOW_KEYS.forEach(k => { config[k] = P.draft.shows[k] !== false; });
        const { error } = await _supabase.from('launchpad_equipment_tracker_config')
            .upsert({ project_key: key, config, updated_by: window.__currentUserEmail || null }, { onConflict: 'project_key' });
        if (error) throw error;
        P.base = JSON.stringify(P.draft);
        P.source = 'saved';
        P.typesSource = 'saved';
        P.status = 'Saved';
        if (typeof schedSetGroups === 'function' && schedReady.key === key) schedSetGroups(config);
        if (typeof eqUI === 'object' && eqUI && eqUI.key === key) eqUI.key = null; // the tracker reloads its lists
        if (typeof autoCleanUI === 'function') autoCleanUI();
    } catch (e) {
        P.status = 'Not saved: ' + ((e && e.message) || 'try again');
    } finally {
        P.saving = false;
        stRender();
    }
}

function stDiscardPhase() {
    const P = stUI.phase;
    if (!P.base) { stLoadPhase(true); return; }
    P.draft = JSON.parse(P.base);
    P.status = 'Changes discarded';
    stRender();
}

function stPhaseHtml(admin) {
    const P = stUI.phase;
    if (P.err) return `<div class="lp-empty">${stEsc(P.err)}<div style="margin-top: 12px;"><button type="button" class="btn btn-outline" data-st="retry">Try again</button></div></div>`;
    if (!P.draft) return `<div class="lp-empty">${P.loading ? 'Loading the phase rules…' : 'Open a project to see its phase rules.'}</div>`;
    const dis = admin ? '' : ' disabled';
    const vals = schedReady.values || {};
    const notes = stBanner('Phase rules decide which CxAlloy statuses count as open on the Schedule. The Equipment Status Tracker and the central Google Sheet engine use the same lists for their output.')
        + (P.source === 'sheet' ? stBanner('These lists were read from this project\'s Google Sheet (Settings tab) and aren\'t saved in LaunchPad yet. Check them and save.', 'warn') : '')
        + (P.source === 'default' ? stBanner('This project has no status lists saved yet, so LaunchPad\'s built-in lists are shown. Check them and save.', 'warn') : '')
        + (!admin ? stBanner('Only project admins can change the phase rules.') : '')
        + (!schedReady.loaded ? stBanner('The project\'s CxAlloy data isn\'t loaded, so only the statuses already in the lists are shown.', 'warn') : '');
    const srcCard = stSourceHtml(admin);
    const cards = ST_GROUP_CARDS.map(([part, title, colName, hint, none]) => {
        const g = P.draft[part];
        const seen = vals[part] || {};
        const names = [];
        const add = v => { if (v && !names.some(x => schedLow(x) === schedLow(v))) names.push(v); };
        Object.keys(seen).sort((a, b) => a.localeCompare(b)).forEach(add);
        SCHED_GROUPS[part].forEach(([k]) => (g[k] || []).forEach(add));
        (P.added[part] || []).forEach(add);
        const id = 'st-ph-' + part;
        const summary = `<div class="stbuckets">${SCHED_GROUPS[part].map(([k, label]) => `<div class="bk"><span class="bk-h">${stEsc(label)}</span><span class="cap">${stEsc((g[k] || []).join(', ') || 'None')}</span></div>`).join('')}</div>`;
        const rows = names.map((v, i) => {
            const n = Object.keys(seen).find(x => schedLow(x) === schedLow(v));
            const cur = stGroupOf(P.draft, part, v);
            // A priority not listed itself may still be Gating by containing
            // a Gating entry ("1 - High" contains "High").
            const via = !cur && part === 'issuePriority' ? (g.gating || []).find(x => schedLow(x) && schedLow(v).includes(schedLow(x))) : null;
            const noneLabel = via ? `Not assigned (Gating: contains “${via}”)` : none;
            const col = stColorOf(P, part, v);
            return `<tr><th scope="row"><span class="st-sw" style="background: ${stEsc(col)};" aria-hidden="true"></span>${stEsc(v)}</th><td class="cap">${n ? seen[n] : '<span title="Not in the CxAlloy data right now">0</span>'}</td>
              <td><select class="sel" aria-label="Group for ${stEsc(v)}" data-stc="phase" data-p="${part}" data-v="${stEsc(v)}" data-fk="ph-${part}-${i}"${dis}>
                ${SCHED_GROUPS[part].map(([k, label]) => `<option value="${k}"${cur === k ? ' selected' : ''}>${stEsc(label)}</option>`).join('')}
                <option value=""${cur ? '' : ' selected'}>${stEsc(noneLabel)}</option></select></td>
              <td><input type="color" class="st-color" aria-label="Colour for ${stEsc(v)}" value="${stEsc(/^#[0-9a-f]{6}$/i.test(col) ? col : '#e0e0e0')}" data-stc="phcolor" data-p="${part}" data-v="${stEsc(v)}" data-fk="pc-${part}-${i}"${dis}></td></tr>`;
        }).join('');
        const addRow = admin ? `<div class="st-row"><input class="input st-typein" type="text" aria-label="Add a ${stEsc(colName.toLowerCase())}" placeholder="Add a ${stEsc(colName.toLowerCase())} not in the data yet" value="${stEsc(P.newVal[part] || '')}" data-sti="phaseNew" data-p="${part}" data-fk="phnew-${part}"><button type="button" class="btn btn-outline" data-st="phaseAdd" data-p="${part}" data-fk="phadd-${part}">Add</button></div>` : '';
        return `<section class="card" aria-labelledby="${id}-h">
            <div class="st-col" style="gap: 4px;"><h2 id="${id}-h" class="h2">${stEsc(title)}</h2><p class="cap">${stEsc(hint)}</p></div>
            ${summary}
            <div class="st-phtable"><table><thead><tr><th scope="col">${stEsc(colName)}</th><th scope="col">In CxAlloy</th><th scope="col">Group</th><th scope="col">Colour</th></tr></thead><tbody>${rows || `<tr><td colspan="4" class="cap">Nothing here yet.</td></tr>`}</tbody></table></div>
            ${addRow}
          </section>`;
    }).join('');
    const colorsRow = admin ? `<div class="st-row"><span class="cap">Status colours start from the Sheet's Settings tab. </span><button type="button" class="btn btn-outline" data-st="sheetColors" data-fk="sheetColors">Copy colours from the Sheet</button></div>` : '';
    return notes + srcCard + stLpHtml(admin) + colorsRow + cards + stTypesHtml(admin);
}

// ---------- Durations (ARC-658) ----------
// Hours per asset type for each phase: the table that was the "Duration"
// tab in the project's Google Sheet. Kept in
// launchpad_schedule_config.durations as { headers, rows }, laid out as the
// tab was, so the central engine reads it the same way and writes the
// Schedule's Duration ("N hours") into LP_Data.
const ST_DUR_HEADERS = ['Asset Type', 'Duration L2', 'Duration L3', 'Duration L4'];
const ST_DUR_PHASES = ['L2', 'L3', 'L4'];
// Hours as typed: '' (none) or a number of hours, 0 or more.
function stDurHours(v) {
    const s = String(v == null ? '' : v).trim().replace(/\s*(hours?|hrs?|h)$/i, '');
    if (s === '') return '';
    const n = Number(s);
    return isFinite(n) && n >= 0 ? n : null;
}
// { headers, rows } (or the tab's own layout) to [{ type, L2, L3, L4 }].
function stDurFromTable(t) {
    if (!t || !Array.isArray(t.headers)) return [];
    const h = t.headers.map(x => String(x == null ? '' : x).trim().toLowerCase());
    const col = (...names) => { for (const n of names) { const i = h.indexOf(n); if (i !== -1) return i; } return -1; };
    const ti = col('asset types', 'asset type');
    const pi = { L2: col('duration l2', 'l2'), L3: col('duration l3', 'l3'), L4: col('duration l4', 'l4') };
    if (ti === -1) return [];
    const out = [];
    (Array.isArray(t.rows) ? t.rows : []).forEach(r => {
        const type = String((r || [])[ti] == null ? '' : r[ti]).trim();
        if (!type || out.some(x => schedLow(x.type) === schedLow(type))) return;
        const o = { type };
        ST_DUR_PHASES.forEach(p => { const v = pi[p] === -1 ? '' : stDurHours(r[pi[p]]); o[p] = v == null ? '' : v; });
        out.push(o);
    });
    return out;
}
// What is saved: rows with a type and at least one duration.
function stDurToTable(rows) {
    return {
        headers: ST_DUR_HEADERS.slice(),
        rows: (rows || []).filter(r => String(r.type || '').trim() && ST_DUR_PHASES.some(p => r[p] !== '' && r[p] != null))
            .map(r => [String(r.type).trim()].concat(ST_DUR_PHASES.map(p => r[p] === '' || r[p] == null ? '' : Number(r[p]))))
    };
}
// The asset types in the project's CxAlloy data that have no row yet.
function stDurAddTypes(rows) {
    ((schedReady.fieldValues || {})['Asset type'] || []).forEach(t => {
        if (t && !rows.some(x => schedLow(x.type) === schedLow(t))) rows.push({ type: t, L2: '', L3: '', L4: '' });
    });
    return rows;
}
const stDurSerial = rows => JSON.stringify(stDurToTable(rows));
const stDurDirty = () => !!stUI.dur.draft && stDurSerial(stUI.dur.draft) !== stUI.dur.base;
const stDurBad = () => (stUI.dur.draft || []).some(r => ST_DUR_PHASES.some(p => r[p] === null));

async function stLoadDur(force) {
    const D = stUI.dur;
    const key = window.LP_CONFIG && LP_CONFIG.projectKey;
    if (!key || typeof _supabase === 'undefined' || D.loading || (D.key === key && D.loaded && !force)) return;
    D.loading = true; D.key = key; D.err = ''; D.status = ''; D.colMissing = false;
    stRender();
    try {
        const [res] = await Promise.all([
            _supabase.from('launchpad_schedule_config').select('durations').eq('project_key', key).maybeSingle(),
            typeof schedReadinessLoad === 'function' ? schedReadinessLoad() : null
        ]);
        if (res.error && res.error.code === '42703') D.colMissing = true;
        else if (res.error) throw res.error;
        const saved = stDurFromTable(res.data && res.data.durations);
        D.base = stDurSerial(saved);
        D.saved = saved.length > 0;
        D.draft = stDurAddTypes(saved);
        D.loaded = true;
    } catch (e) {
        console.warn('Schedule durations could not be loaded', e);
        D.err = 'The durations could not be loaded. Check your connection and try again.';
        D.draft = null;
    } finally {
        D.loading = false;
        stRender();
    }
}

// Rows pasted from the Sheet's Duration tab (or any table): tab-separated,
// type then L2, L3, L4 hours. A header row, if there is one, says which
// column is which. Types already listed get the pasted hours.
function stDurPaste() {
    const D = stUI.dur;
    if (!stIsAdmin() || !D.draft) return;
    const lines = String(D.paste || '').split(/\r?\n/).map(l => l.split('\t')).filter(c => c.some(x => String(x).trim()));
    if (!lines.length) { D.pasteMsg = 'Nothing to import: paste the rows first.'; stRender(); return; }
    const first = lines[0].map(x => String(x).trim().toLowerCase());
    const hasHead = first.some(x => /type/.test(x)) && first.some(x => /l\s*[234]/.test(x));
    const table = hasHead
        ? { headers: lines[0].map(x => String(x).trim().replace(/^duration\s*/i, 'Duration ').replace(/^asset\s*types?$/i, 'Asset Type')), rows: lines.slice(1) }
        : { headers: ST_DUR_HEADERS, rows: lines };
    const got = stDurFromTable(table);
    let bad = 0;
    table.rows.forEach(r => { if (r.slice(1).some(v => stDurHours(v) === null)) bad++; });
    if (!got.length) { D.pasteMsg = 'No rows found. Paste the type in the first column and the L2, L3 and L4 hours after it, separated by tabs (as copied from a Sheet).'; stRender(); return; }
    let added = 0, changed = 0;
    got.forEach(g => {
        const cur = D.draft.find(x => schedLow(x.type) === schedLow(g.type));
        if (cur) { ST_DUR_PHASES.forEach(p => { cur[p] = g[p]; }); changed++; }
        else { D.draft.push(g); added++; }
    });
    D.paste = '';
    D.pasteOpen = false;
    D.pasteMsg = '';
    D.status = `Imported ${got.length} type${got.length === 1 ? '' : 's'} (${added} new, ${changed} updated)` + (bad ? `; ${bad} row${bad === 1 ? '' : 's'} had hours that aren't numbers and were left blank` : '') + '. Check and save.';
    stRender();
}

async function stSaveDur() {
    const D = stUI.dur;
    if (!stIsAdmin() || !D.draft || D.saving || D.colMissing || stDurBad()) return;
    const key = LP_CONFIG.projectKey;
    const durations = stDurToTable(D.draft);
    D.saving = true; D.status = 'Saving…';
    stRender();
    try {
        const { error } = await _supabase.from('launchpad_schedule_config')
            .upsert({ project_key: key, durations, updated_by: window.__currentUserEmail || null }, { onConflict: 'project_key' });
        if (error) {
            if (error.code === '42703') { D.colMissing = true; D.status = ''; }
            else D.status = 'Not saved: ' + (error.message || 'try again');
            return;
        }
        D.base = JSON.stringify(durations);
        D.saved = durations.rows.length > 0;
        D.status = 'Saved';
    } catch (e) {
        D.status = 'Not saved: ' + ((e && e.message) || 'try again');
    } finally {
        D.saving = false;
        stRender();
    }
}

function stDiscardDur() {
    const D = stUI.dur;
    const t = JSON.parse(D.base || '{"headers":[],"rows":[]}');
    D.draft = stDurAddTypes(stDurFromTable(t));
    D.status = 'Changes discarded';
    stRender();
}

function stDurHtml(admin) {
    const D = stUI.dur;
    if (D.err) return `<div class="lp-empty">${stEsc(D.err)}<div style="margin-top: 12px;"><button type="button" class="btn btn-outline" data-st="retry">Try again</button></div></div>`;
    if (!D.draft) return `<div class="lp-empty">${D.loading ? 'Loading the durations…' : 'Open a project to see its durations.'}</div>`;
    const dis = admin && !D.colMissing ? '' : ' disabled';
    const types = new Set(((schedReady.fieldValues || {})['Asset type'] || []).map(schedLow));
    const notes = stBanner('How many hours each asset type takes in each phase. The central Google Sheet engine uses them for the Duration on each Schedule line. An asset type with no hours gets no duration.')
        + (D.colMissing ? stBanner('Durations can\'t be saved yet: run <code>sync/schedule_durations.sql</code> in Supabase once.', 'warn') : '')
        + (!D.saved && !D.colMissing ? stBanner('This project has no durations saved in LaunchPad yet, so the engine still uses its Google Sheet\'s Duration tab. To start from that tab, copy its rows (with the header row) and use <b>Paste from the Sheet</b>.', 'warn') : '')
        + (!admin ? stBanner('Only project admins can change the durations.') : '')
        + (!schedReady.loaded ? stBanner('The project\'s CxAlloy data isn\'t loaded, so only the asset types already saved are listed.', 'warn') : '');
    const rows = D.draft.map((r, i) => {
        const cells = ST_DUR_PHASES.map(p => {
            const bad = r[p] === null;
            const shown = bad ? (r['_raw' + p] || '') : r[p];
            return `<td><input class="input st-hrs${bad ? ' bad' : ''}" type="text" inputmode="decimal" aria-label="${stEsc(r.type)} ${p} hours" aria-invalid="${bad}" value="${stEsc(shown)}" placeholder="—" data-sti="durHrs" data-i="${i}" data-p="${p}" data-fk="dur-${i}-${p}"${dis}></td>`;
        }).join('');
        const inData = types.has(schedLow(r.type));
        return `<tr><th scope="row">${stEsc(r.type)}${inData ? '' : ' <span class="cap" title="No asset of this type in the CxAlloy data right now">(not in CxAlloy)</span>'}</th>${cells}</tr>`;
    }).join('');
    const addRow = admin && !D.colMissing ? `<div class="st-row"><input class="input st-typein" type="text" aria-label="Add an asset type" placeholder="Add an asset type not in the data yet" value="${stEsc(D.newType)}" data-sti="durNew" data-fk="durnew"><button type="button" class="btn btn-outline" data-st="durAdd" data-fk="duradd">Add</button>
        <span class="st-grow"></span><button type="button" class="btn btn-outline" data-st="durPasteOpen" data-fk="durpaste" aria-expanded="${D.pasteOpen}">Paste from the Sheet</button></div>` : '';
    const paste = admin && D.pasteOpen ? `<div class="st-col" style="gap: 8px;">
        <label class="cap" for="st-durpaste">Copy the Duration tab's rows in the Sheet (with its header row) and paste them here. Types already listed take the pasted hours.</label>
        <textarea id="st-durpaste" class="input st-paste" rows="6" data-sti="durPaste" data-fk="durpastebox" placeholder="Asset Type&#9;Duration L2&#9;Duration L3&#9;Duration L4">${stEsc(D.paste)}</textarea>
        ${D.pasteMsg ? `<p class="cap st-err" role="alert">${stEsc(D.pasteMsg)}</p>` : ''}
        <div class="st-row"><button type="button" class="btn btn-primary" data-st="durImport" data-fk="durimport">Import rows</button><button type="button" class="btn btn-outline" data-st="durPasteOpen" data-fk="durpastecancel">Cancel</button></div>
      </div>` : '';
    return notes + `<section class="card" aria-labelledby="st-dur-h">
        <div class="st-col" style="gap: 4px;"><h2 id="st-dur-h" class="h2">Hours by asset type</h2><p class="cap">Hours, for example 4 or 1.5. Leave a phase blank for no duration.</p></div>
        ${addRow}${paste}
        <div class="st-phtable st-durtable"><table><thead><tr><th scope="col">Asset type</th>${ST_DUR_PHASES.map(p => `<th scope="col">${p} hours</th>`).join('')}</tr></thead><tbody>${rows || `<tr><td colspan="4" class="cap">No asset types yet. Add one, or paste from the Sheet.</td></tr>`}</tbody></table></div>
      </section>`;
}

// ---------- Saving (open item rules) ----------
const stDirty = () => !!stUI.sched.draft && JSON.stringify(stUI.sched.draft) !== stUI.sched.base;

async function stSave() {
    const S = stUI.sched;
    if (!stIsAdmin() || !S.draft || S.saving || S.colMissing) return;
    const key = LP_CONFIG.projectKey;
    const cfg = { version: 2, tree: S.draft.tree, types: S.draft.types, status: S.draft.status };
    S.saving = true; S.status = 'Saving…';
    stRender();
    try {
        const { error } = await _supabase.from('launchpad_schedule_config')
            .upsert({ project_key: key, readiness_rules: cfg, updated_by: window.__currentUserEmail || null }, { onConflict: 'project_key' });
        if (error) {
            if (error.code === '42703') { S.colMissing = true; S.status = ''; }
            else S.status = 'Not saved: ' + (error.message || 'try again');
            return;
        }
        S.base = JSON.stringify(S.draft);
        S.status = 'Saved';
        if (typeof schedSetRules === 'function' && schedReady.key === key) schedSetRules(stClone(cfg));
        if (typeof autoCleanUI === 'function') autoCleanUI();
    } catch (e) {
        S.status = 'Not saved: ' + (e.message || 'try again');
    } finally {
        S.saving = false;
        stRender();
    }
}

function stDiscard() {
    const S = stUI.sched;
    if (!S.base) return;
    S.draft = JSON.parse(S.base);
    S.status = 'Changes discarded';
    stRender();
}

// Change the draft, then redraw.
function stMut(fn, msg) {
    const S = stUI.sched;
    if (!stIsAdmin() || !S.draft) return;
    fn(S.draft);
    S.status = msg || '';
    stRender();
}

// ---------- Nav actions (existing screens) ----------
function stNavBtn(view) {
    return document.querySelector(`#sidebar .nav-item[onclick*="switchMainView('${view}'"]`);
}

function stOpenConfigAt(selector) {
    if (typeof openScheduleConfigModal !== 'function') return;
    openScheduleConfigModal();
    setTimeout(() => {
        const t = document.querySelector(selector);
        if (t) t.scrollIntoView({ block: 'start', behavior: 'smooth' });
    }, 60);
}

async function stOpenModule(view) {
    const btn = stNavBtn(view);
    if (btn) btn.click();
    if (typeof ensureViewMounted === 'function') { try { await ensureViewMounted(view); } catch (e) { /* the module shows its own error */ } }
    await new Promise(r => setTimeout(r, 60));
    if (view === 'schedule') openScheduleConfigModal();
    else if (view === 'equipment') { if (typeof eqOpenSystemConfig === 'function') eqOpenSystemConfig(); }
    else if (view === 'tamperseals') {
        if (typeof tsOpenTools === 'function') tsOpenTools(true);
        const el = document.querySelector('tamperseal-view');
        if (el && typeof el.openSettings === 'function') el.openSettings();
    } else if (view === 'powerflow') {
        if (typeof pfOpenTools === 'function') pfOpenTools('matchup');
        const el = document.querySelector('powerflow-view');
        if (el && typeof el.openSettings === 'function') el.openSettings();
    } else if (view === 'dashboard') { if (typeof openDashboardSettingsModal === 'function') openDashboardSettingsModal(); }
}

function stAction(a) {
    if (!stIsAdmin()) return;
    if (a === 'access') {
        const p = document.getElementById('admin-panel');
        if (typeof toggleAdminPanel === 'function' && (!p || p.style.display === 'none' || !p.style.display)) toggleAdminPanel();
    } else if (a === 'attributes') {
        const b = stNavBtn('attributes');
        if (b && typeof switchMainView === 'function') switchMainView('attributes', b);
    } else if (a === 'dropdowns') stOpenConfigAt('#settings-container');
    else if (a === 'modules') stOpenConfigAt('#cfg-nav-schedule');
    else if (a.startsWith('mod:')) stOpenModule(a.slice(4));
}

function stGo(sec) {
    if (!ST_TITLES[sec]) return;
    stUI.sec = sec;
    stRender();
    stLoad();
    const h = document.querySelector('#st-ds .st-main h1');
    if (h) h.focus({ preventScroll: true });
}

function stSetTheme(dark) {
    if (typeof setChromeDark === 'function') setChromeDark(dark);
    try { localStorage.setItem(typeof LP_CHROME_DARK_KEY === 'string' ? LP_CHROME_DARK_KEY : 'launchpad_chrome_dark', dark ? 'enabled' : 'disabled'); } catch (e) { /* the choice still applies to this visit */ }
    stUI.appStatus = (dark ? 'Dark' : 'Light') + ' theme on';
    stRender();
    const on = document.querySelector('#st-ds .theme-opt[aria-checked="true"]');
    if (on) on.focus();
}

// ---------- Events ----------
function stOnClick(e) {
    const t = e.target.closest('[data-st]');
    if (!t || t.disabled) return;
    const S = stUI.sched;
    const a = +t.dataset.a, b = +t.dataset.b, l = +t.dataset.l;
    const act = t.dataset.st;
    switch (act) {
        case 'go': stGo(t.dataset.sec); break;
        case 'nav': stAction(t.dataset.v); break;
        case 'save': stUI.sec === 'phase' ? stSavePhase() : stUI.sec === 'dur' ? stSaveDur() : stSave(); break;
        case 'discard': stUI.sec === 'phase' ? stDiscardPhase() : stUI.sec === 'dur' ? stDiscardDur() : stDiscard(); break;
        case 'retry': stUI.sec === 'eq' ? stLoadEq(true) : stUI.sec === 'phase' ? stLoadPhase(true) : stUI.sec === 'dur' ? stLoadDur(true) : stLoadSched(true); break;
        case 'durPasteOpen': stUI.dur.pasteOpen = !stUI.dur.pasteOpen; stUI.dur.pasteMsg = ''; stRender(); break;
        case 'durImport': stDurPaste(); break;
        case 'durAdd': {
            const D = stUI.dur, v = String(D.newType || '').trim();
            if (!stIsAdmin() || !D.draft || !v) break;
            if (!D.draft.some(x => schedLow(x.type) === schedLow(v))) D.draft.push({ type: v, L2: '', L3: '', L4: '' });
            D.newType = '';
            D.status = '';
            stRender();
            break;
        }
        case 'phaseAdd': {
            const P = stUI.phase, part = t.dataset.p;
            const v = String(P.newVal[part] || '').trim();
            if (!v || !P.draft) return;
            P.newVal[part] = '';
            if (part === 'ctype') {
                // A new checklist type starts where its name suggests.
                if (!P.added.ctype.some(x => schedLow(x) === schedLow(v))) P.added.ctype.push(v);
                if (!stTypeGroupOf(P.draft.types, v)) stMoveType(v, stSuggestType(v)); else stRender();
                break;
            }
            if (!P.added[part].some(x => schedLow(x) === schedLow(v))) P.added[part].push(v);
            // A new entry starts in the first group (Open / Gating).
            if (!stGroupOf(P.draft, part, v)) stMovePhase(part, v, SCHED_GROUPS[part][0][0]); else stRender();
            break;
        }
        case 'sheetColors': stSheetColors(); break;
        case 'lpSave': stSaveLp(); break;
        case 'lpDiscard': { const L = stUI.lp; if (L.base) { const b = JSON.parse(L.base); L.headers = b.headers; L.rows = b.rows; L.status = 'Changes discarded'; stRender(); } break; }
        case 'lpRetry': stLoadLp(true); break;
        case 'lpAdd': stLpAdd(t.dataset.ph); break;
        case 'lpUp': stLpMove(+t.dataset.r, -1); break;
        case 'lpDown': stLpMove(+t.dataset.r, 1); break;
        case 'lpDel': stLpMut(L => { L.rows.splice(+t.dataset.r, 1); }); break;
        case 'lpToggle': { const k = t.dataset.ph; stUI.lp.closed = Object.assign({}, stUI.lp.closed, { [k]: !stUI.lp.closed[k] }); stRender(); break; }
        case 'resync': stRunResync(); break;
        case 'resyncStop': stResync.stop = true; stRender(); break;
        case 'theme': stSetTheme(t.dataset.v === 'dark'); break;
        case 'types': S.typesOpen = !S.typesOpen; stRender(); break;
        case 'addType': {
            const v = String(S.newType || '').trim();
            if (!v || S.draft.types.some(x => x.toLowerCase() === v.toLowerCase())) return;
            S.newType = '';
            stMut(d => { d.types.push(v); }, 'Added ' + v);
            break;
        }
        case 'delType': { const n = S.draft.types[+t.dataset.i]; stMut(d => { d.types.splice(+t.dataset.i, 1); }, 'Removed ' + n); break; }
        case 'toggle': { const id = S.draft.tree[a].id; S.open = Object.assign({}, S.open, { [id]: !S.open[id] }); stRender(); break; }
        case 'expandAll': { const all = S.draft.tree.length && S.draft.tree.every(x => S.open[x.id]); const o = {}; S.draft.tree.forEach(x => { o[x.id] = !all; }); S.open = o; stRender(); break; }
        case 'delAct': { const n = S.draft.tree[a].name; stMut(d => { d.tree.splice(a, 1); }, 'Removed ' + n); break; }
        case 'addAct': {
            const v = S.newAct;
            if (!v || schedRuleFor(v, S.draft)) return;
            const id = schedNid('ac');
            S.newAct = '';
            S.open = Object.assign({}, S.open, { [id]: true });
            stMut(d => { d.tree.push({ id, name: v, branches: [{ id: schedNid('br'), kind: 'always', field: '', op: 'is', value: '', leaves: [] }] }); }, 'Added ' + v);
            break;
        }
        case 'addIf': stMut(d => {
            const bs = d.tree[a].branches;
            const at = bs.findIndex(x => x.kind === 'else' || x.kind === 'always');
            const vals = (schedReady.fieldValues || {})['Asset type'] || [];
            const nb = { id: schedNid('br'), kind: 'if', field: 'Asset type', op: 'is', value: vals[0] || '', leaves: [] };
            if (at >= 0 && bs[at].kind === 'always') bs[at].kind = 'else';
            if (at >= 0) bs.splice(at, 0, nb); else bs.push(nb);
        }, 'Branch added'); break;
        case 'addElse': stMut(d => { const bs = d.tree[a].branches; bs.push({ id: schedNid('br'), kind: bs.length ? 'else' : 'always', field: '', op: 'is', value: '', leaves: [] }); }, 'Branch added'); break;
        case 'delBr': stMut(d => {
            const bs = d.tree[a].branches;
            bs.splice(b, 1);
            if (bs.length === 1 && bs[0].kind === 'else') bs[0].kind = 'always';
        }, 'Branch removed'); break;
        case 'addLeaf': stMut(d => { d.tree[a].branches[b].leaves.push({ id: schedNid('lf'), item: 'checklist', ctype: 'Any type', level: 'L2', state: 'Open', states: ['Open'], out: 'open' }); }, 'Check added'); break;
        case 'delLeaf': stMut(d => { d.tree[a].branches[b].leaves.splice(l, 1); }, 'Check removed'); break;
        case 'pv': {
            S.pv = +t.dataset.i;
            const smp = stSamples()[S.pv];
            const hit = smp && schedRuleFor(smp.activity, S.draft);
            if (hit) S.open = Object.assign({}, S.open, { [hit.id]: true });
            stRender();
            break;
        }
        case 'eqToggle': { const k = t.dataset.ph; stUI.eq.closed = Object.assign({}, stUI.eq.closed, { [k]: !stUI.eq.closed[k] }); stRender(); break; }
        case 'epv': stUI.eq.pv = +t.dataset.i; stRender(); break;
    }
}

function stOnChange(e) {
    const t = e.target.closest('[data-stc]');
    if (!t) return;
    const S = stUI.sched;
    const a = +t.dataset.a, b = +t.dataset.b, l = +t.dataset.l;
    const v = t.value;
    switch (t.dataset.stc) {
        case 'navsel':
            if (v.startsWith('sec:')) stGo(v.slice(4));
            else { stAction(v); t.value = 'sec:' + stUI.sec; }
            break;
        case 'newAct': S.newAct = v; stRender(); break;
        case 'phase': stMovePhase(t.dataset.p, t.dataset.v, v); break;
        case 'ctgroup': stMoveType(t.dataset.v, v); break;
        case 'lpOn': stLpMut(L => { L.rows[+t.dataset.r][0] = t.checked; }); break;
        case 'lpInc': stLpMut(L => { const col = stLpEnsureCol(t.dataset.k); if (col !== -1) L.rows[+t.dataset.r][col] = t.checked; }); break;
        case 'lpColor': stLpMut(L => { L.rows[+t.dataset.r][+t.dataset.c] = v; }); break;
        case 'phshow': if (stIsAdmin() && stUI.phase.draft) { stUI.phase.draft.shows[t.dataset.k] = t.checked; stUI.phase.status = ''; stRender(); } break;
        case 'phcolor': if (stIsAdmin() && stUI.phase.draft) { stUI.phase.draft.colors[t.dataset.p + '|' + schedLow(t.dataset.v)] = v; stUI.phase.status = ''; stRender(); } break;
        case 'source': stSetSource(v); break;
        case 'bfield': stMut(d => { const x = d.tree[a].branches[b]; x.field = v; x.value = ((schedReady.fieldValues || {})[v] || [''])[0] || ''; }); break;
        case 'bvalue': stMut(d => { d.tree[a].branches[b].value = v; }); break;
        case 'kind': stMut(d => {
            const x = d.tree[a].branches[b].leaves[l];
            x.item = ST_KIND_KEY[v]; x.state = ST_STATES[x.item][0]; x.states = [x.state];
            if (x.item === 'test') { x.level = x.level === 'L4' ? 'L4' : 'L3'; delete x.ctype; delete x.sev; }
            if (x.item === 'issue') { x.sev = ST_KIND_SEV[v] || 'Gating'; delete x.level; delete x.ctype; }
            if (x.item === 'seal') { delete x.level; delete x.ctype; delete x.sev; }
            if (x.item === 'checklist') { x.ctype = x.ctype || 'Any type'; x.level = x.level || 'L2'; delete x.sev; }
        }); break;
        case 'stateTog': stMut(d => {
            // At least one state stays ticked; kept in the list's order.
            const x = d.tree[a].branches[b].leaves[l], ord = ST_STATES[x.item] || [];
            const s = schedLeafStates(x).filter(z => z !== t.dataset.s);
            if (t.checked) s.push(t.dataset.s);
            if (!s.length) return;
            const at = z => { const i = ord.indexOf(z); return i === -1 ? 99 : i; };
            s.sort((p, q) => at(p) - at(q));
            x.states = s; x.state = s[0];
        }); break;
        case 'ctype': case 'level': case 'sev': stMut(d => { d.tree[a].branches[b].leaves[l][t.dataset.stc] = v; }); break;
        case 'out': stMut(d => { d.tree[a].branches[b].leaves[l].out = v === 'warn' || v === 'info' ? v : 'open'; }); break;
    }
}

function stOnInput(e) {
    if (e.target.dataset.sti === 'newType') stUI.sched.newType = e.target.value;
    if (e.target.dataset.sti === 'phaseNew') stUI.phase.newVal[e.target.dataset.p] = e.target.value;
    if (e.target.dataset.sti === 'durNew') stUI.dur.newType = e.target.value;
    if (e.target.dataset.sti === 'lpCell') {
        const L = stUI.lp, r = L.rows[+e.target.dataset.r];
        if (!r || !stIsAdmin() || L.colMissing) return;
        r[+e.target.dataset.c] = e.target.value; // exactly as typed
        L.status = '';
        stLpRefreshBar();
    }
    if (e.target.dataset.sti === 'durPaste') stUI.dur.paste = e.target.value;
    if (e.target.dataset.sti === 'durHrs') {
        const D = stUI.dur, r = D.draft && D.draft[+e.target.dataset.i], p = e.target.dataset.p;
        if (!r || !stIsAdmin()) return;
        r[p] = stDurHours(e.target.value);
        r['_raw' + p] = e.target.value;
        const bad = r[p] === null;
        e.target.classList.toggle('bad', bad);
        e.target.setAttribute('aria-invalid', String(bad));
        D.status = '';
        stRenderHead();
    }
}

function stOnKey(e) {
    if (e.key === 'Enter' && e.target.dataset.sti === 'newType') { e.preventDefault(); const b = document.querySelector('#st-ds [data-st="addType"]'); if (b) b.click(); return; }
    if (e.key === 'Enter' && e.target.dataset.sti === 'durNew') { e.preventDefault(); const b = document.querySelector('#st-ds [data-st="durAdd"]'); if (b) b.click(); return; }
    if (e.key === 'Enter' && e.target.dataset.sti === 'phaseNew') { e.preventDefault(); const b = document.querySelector(`#st-ds [data-st="phaseAdd"][data-p="${e.target.dataset.p}"]`); if (b) b.click(); return; }
    // Theme radios: arrow keys move the choice.
    const r = e.target.closest('.theme-opt');
    if (r && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
        e.preventDefault();
        stSetTheme(r.dataset.v !== 'dark');
    }
}

// ---------- Preview samples (real schedule lines) ----------
function stIso(d) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }

// Up to six of this week's lines with an activity and asset, those with a
// rule first; if this week has none, the most recent lines.
function stSamples() {
    const data = (typeof __lastScheduleData !== 'undefined' && Array.isArray(__lastScheduleData)) ? __lastScheduleData : [];
    const ok = data.filter(r => r && r.activity && r.asset && r.day_label && (!r.line_status || r.line_status === 'live'));
    const t0 = new Date(); t0.setHours(0, 0, 0, 0);
    const t7 = new Date(t0); t7.setDate(t7.getDate() + 6);
    const from = stIso(t0), to = stIso(t7);
    let pool = ok.filter(r => r.day_label >= from && r.day_label <= to);
    if (!pool.length) pool = ok.slice().sort((x, y) => String(y.day_label).localeCompare(String(x.day_label))).slice(0, 30);
    const draft = stUI.sched.draft;
    const has = r => !!(draft && schedRuleFor(r.activity, draft));
    pool = pool.slice().sort((x, y) => (has(y) - has(x)) || String(x.day_label).localeCompare(String(y.day_label)));
    const seen = new Set();
    return pool.filter(r => { const k = schedLow(r.activity) + '|' + schedNorm(r.asset); if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 6);
}

function stHitText(item, x) {
    if (item === 'checklist') return [x.name || 'Checklist', x.type_name, x.level].filter(Boolean).join(' ') + ' · ' + String(x.status || 'open').toLowerCase();
    if (item === 'test') return (x.name || 'Test') + ' · ' + String(x.status || '').toLowerCase();
    if (item === 'issue') return (x.name || 'Issue') + ' open' + (x.priority ? ' · ' + String(x.priority).toLowerCase() : '');
    if (item === 'seal') return 'Tamper seal ' + (x.seal_number || x.asset_name || '') + ' · ' + String(x.status || '').toLowerCase();
    return '';
}

// A check's states as tick boxes (ARC-671): any of them counts. A state
// saved before the list changed is shown on its own check until unticked.
function stStatesHtml(lf, da, dis) {
    const list = ST_STATES[lf.item] || [], cur = schedLeafStates(lf);
    const opts = list.concat(cur.filter(x => x && !list.includes(x)));
    if (opts.length < 2) return `<span class="vbox">${stEsc(opts[0] || '')}</span>`;
    return `<span class="st-states" role="group" aria-label="States (any of)">${opts.map((o, i) => `<label class="st-stchk"><input type="checkbox" data-stc="stateTog" data-s="${stEsc(o)}" ${da} data-fk="st-${lf.id}-${i}"${cur.includes(o) ? ' checked' : ''}${dis}>${stEsc(o)}</label>`).join('')}</span>`;
}

// The preview: which activity / branch / checks the picked line hits.
function stPreview() {
    const S = stUI.sched;
    const samples = stSamples();
    if (!samples.length) return { samples, none: true };
    if (S.pv >= samples.length) S.pv = 0;
    const sm = samples[S.pv];
    const act = schedRuleFor(sm.activity, S.draft);
    const rec = schedReady.byNorm ? schedReady.byNorm.get(schedNorm(sm.asset)) : null;
    const out = { samples, sm, act, rec, leafHits: {}, hits: [], noRule: !act, noData: !schedReady.loaded, noMatch: false };
    if (!act) return out;
    if (!rec && !(schedReady.seals && schedReady.seals.has(schedNorm(sm.asset)))) { out.noMatch = true; return out; }
    const ev = schedEvalActivity(act, rec, sm.asset, S.draft);
    out.branch = ev.branch;
    ev.hits.forEach(h => {
        out.leafHits[h.leaf.id] = h;
        h.list.forEach(x => out.hits.push({ text: stHitText(h.leaf.item, x), warn: h.warn, info: h.info }));
    });
    out.ready = !out.hits.some(h => !h.warn && !h.info);
    return out;
}

// ---------- Render ----------
function stRender() {
    const box = document.getElementById('st-ds');
    if (!box) return;
    // Keep keyboard focus on the same control across the redraw.
    const fa = document.activeElement;
    const fk = fa && box.contains(fa) ? fa.getAttribute('data-fk') : null;
    const admin = stIsAdmin();
    if (!admin && stUI.sec === 'eq') stUI.sec = 'app'; // phase rules are admin-only
    if (!admin && stUI.sec === 'sched' && !stUI.sched.draft && !stUI.sched.loading && !stUI.sched.loaded && !stUI.sched.err) { /* read-only view still loads */ }
    const S = stUI.sched;
    const sec = stUI.sec;
    let status = '';
    if (sec === 'sched' && admin && S.draft) status = S.saving ? 'Saving…' : (/^Not saved/.test(S.status) ? S.status : (stDirty() ? 'Unsaved changes' : S.status));
    if (sec === 'app') status = stUI.appStatus;
    const P = stUI.phase;
    if (sec === 'phase' && admin && P.draft) status = P.saving ? 'Saving…' : (/^Not saved/.test(P.status) ? P.status : (stPhaseDirty() ? (/copied from the Sheet/.test(P.status) ? P.status : 'Unsaved changes') : P.status));
    status = sec === 'dur' ? stDurStatus(admin) : status;
    const actions = sec === 'dur' ? stDurActions(admin)
        : sec === 'sched' && admin && S.draft && !S.colMissing
        ? `${stDirty() && !S.saving ? '<button type="button" class="btn btn-outline" data-st="discard" data-fk="discard">Discard changes</button>' : ''}<button type="button" class="btn btn-primary" data-st="save" data-fk="save"${!stDirty() || S.saving ? ' disabled' : ''}>Save rules</button>`
        : sec === 'phase' && admin && P.draft
        ? `${stPhaseDirty() && !P.saving && P.base ? '<button type="button" class="btn btn-outline" data-st="discard" data-fk="discard">Discard changes</button>' : ''}<button type="button" class="btn btn-primary" data-st="save" data-fk="save"${!stPhaseDirty() || P.saving ? ' disabled' : ''}>Save phase rules</button>`
        : '';
    box.innerHTML = `<div class="st-wrap">
        ${stNavHtml(admin)}
        <div class="st-main">
          <div class="st-row st-headrow">
            <h1 class="st-h1" tabindex="-1">${ST_TITLES[sec]}</h1>
            <span class="st-saved${/^Not saved/.test(status) ? ' err' : (status === 'Unsaved changes' ? ' warn' : '')}" role="status" aria-live="polite">${stEsc(status)}</span>
            <span class="st-grow"></span>${actions}
          </div>
          ${sec === 'sched' ? (admin ? stResyncCard() : '') + stSchedHtml(admin) : sec === 'phase' ? stPhaseHtml(admin) : sec === 'dur' ? stDurHtml(admin) : sec === 'eq' ? stEqHtml() : stAppHtml()}
        </div>
      </div>`;
    if (fk) { const n = box.querySelector(`[data-fk="${CSS.escape(fk)}"]`); if (n) n.focus({ preventScroll: true }); }
}

// Durations: the status text and Save buttons. Typing hours updates only
// these (stRenderHead), so the field being typed in isn't redrawn.
function stDurStatus(admin) {
    const D = stUI.dur;
    if (!admin || !D.draft || D.colMissing) return '';
    if (D.saving) return 'Saving…';
    if (/^Not saved/.test(D.status)) return D.status;
    if (stDurBad()) return 'Not saved: hours must be a number, 0 or more';
    return stDurDirty() ? (/^Imported/.test(D.status) ? D.status : 'Unsaved changes') : D.status;
}
function stDurActions(admin) {
    const D = stUI.dur;
    if (!admin || !D.draft || D.colMissing) return '';
    return `${stDurDirty() && !D.saving ? '<button type="button" class="btn btn-outline" data-st="discard" data-fk="discard">Discard changes</button>' : ''}<button type="button" class="btn btn-primary" data-st="save" data-fk="save"${!stDurDirty() || D.saving || stDurBad() ? ' disabled' : ''}>Save durations</button>`;
}
function stRenderHead() {
    const box = document.getElementById('st-ds');
    const head = box && box.querySelector('.st-headrow');
    if (!head || stUI.sec !== 'dur') return;
    const admin = stIsAdmin();
    const status = stDurStatus(admin);
    const st = head.querySelector('.st-saved');
    st.textContent = status;
    st.className = 'st-saved' + (/^Not saved/.test(status) ? ' err' : (status === 'Unsaved changes' || /^Imported/.test(status) ? ' warn' : ''));
    head.querySelectorAll('.btn').forEach(b => b.remove());
    head.insertAdjacentHTML('beforeend', stDurActions(admin));
}

function stNavHtml(admin) {
    const sec = stUI.sec;
    const b = (s, label) => `<button type="button" class="${sec === s ? 'on' : ''}" data-st="go" data-sec="${s}" data-fk="nav-${s}"${sec === s ? ' aria-current="page"' : ''}>${label}</button>`;
    const link = (v, label, hint) => `<button type="button" class="st-link" data-st="nav" data-v="${v}" data-fk="nav-${v}">${label}<small>${hint}</small></button>`;
    const mods = ST_MODULES.filter(m => { const nb = stNavBtn(m[0]); return nb && nb.style.display !== 'none'; });
    const side = `<nav class="st-side" aria-label="Settings sections">
        <span class="grp">Schedule</span>${b('sched', 'Open item rules &amp; checklist types')}${b('phase', 'Phase rules')}${b('dur', 'Durations')}
        ${admin ? `<span class="grp">Equipment Status Tracker</span>${b('eq', 'Phase rules')}` : ''}
        <span class="grp">Project</span>${b('app', 'Appearance')}
        ${admin ? link('access', 'Manage access', 'opens panel') + link('attributes', 'Asset attributes', 'opens screen') + link('dropdowns', 'Dropdown lists', 'opens window') + link('modules', 'Modules', 'opens window') : ''}
        ${admin && mods.length ? `<span class="grp">Module settings</span>${mods.map(m => link('mod:' + m[0], m[1], 'opens in module')).join('')}` : ''}
      </nav>`;
    const opt = (v, label) => `<option value="${v}"${v === 'sec:' + sec ? ' selected' : ''}>${label}</option>`;
    const sel = `<label class="st-navsel"><span class="lp-sr">Settings section</span><select class="input" data-stc="navsel" data-fk="navsel">
        <optgroup label="Schedule">${opt('sec:sched', 'Open item rules &amp; checklist types')}${opt('sec:phase', 'Phase rules')}${opt('sec:dur', 'Durations')}</optgroup>
        ${admin ? `<optgroup label="Equipment Status Tracker">${opt('sec:eq', 'Phase rules')}</optgroup>` : ''}
        <optgroup label="Project">${opt('sec:app', 'Appearance')}${admin ? opt('access', 'Manage access ↗') + opt('attributes', 'Asset attributes ↗') + opt('dropdowns', 'Dropdown lists ↗') + opt('modules', 'Modules ↗') : ''}</optgroup>
        ${admin && mods.length ? `<optgroup label="Module settings">${mods.map(m => opt('mod:' + m[0], m[1] + ' ↗')).join('')}</optgroup>` : ''}
      </select></label>`;
    return side + sel;
}

function stBanner(text, tone) {
    return `<div class="banner st-banner${tone ? ' ' + tone : ''}" role="note"><svg width="18" height="18" viewBox="0 0 20 20" fill="none" aria-hidden="true" style="flex: none; margin-top: 2px;"><circle cx="10" cy="10" r="7.5" stroke="currentColor" stroke-width="1.6"/><path d="M10 9v5M10 6.2v.1" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg><span>${text}</span></div>`;
}

// Admin: resync every Schedule line's Status from the site Sheet
// (resyncAllScheduleStatuses in index.html). Shown above the rules.
const stResync = { running: false, stop: false, p: null, msg: '', err: '' };
function stResyncCard() {
    const R = stResync, p = R.p;
    const pct = p && p.total ? Math.round(p.done / p.total * 100) : 0;
    const progress = R.running && p ? `<div class="st-col" style="gap: 6px;">
          <div class="st-progress" role="progressbar" aria-valuemin="0" aria-valuemax="${p.total}" aria-valuenow="${p.done}" aria-label="Lines checked"><span style="width: ${pct}%;"></span></div>
          <span class="cap">${p.done} of ${p.total} lines checked · ${p.changed} updated${p.failed ? ` · ${p.failed} couldn't be checked` : ''}</span></div>` : '';
    return `<section class="card" aria-labelledby="st-resync-h">
        <div class="st-row" style="align-items: flex-start; gap: 12px; flex-wrap: wrap;">
          <div class="st-col" style="gap: 4px; flex: 1 1 320px;">
            <h2 id="st-resync-h" class="h2">Status from the Google Sheet</h2>
            <p class="cap">Each line's Status (and Duration) comes from this project's Google Sheet. LaunchPad keeps the next 7 days current on its own. Resync looks every line up again, past and future, and saves any that changed. It can take a few minutes on a large schedule; keep this tab open until it finishes.</p>
          </div>
          ${R.running ? `<button type="button" class="btn btn-outline" data-st="resyncStop" data-fk="resyncStop"${R.stop ? ' disabled' : ''}>${R.stop ? 'Stopping…' : 'Stop'}</button>`
            : `<button type="button" class="btn btn-primary" data-st="resync" data-fk="resync"${window.GOOGLE_SCRIPT_URL ? '' : ' disabled title="This project has no Google Sheet script set up."'}>Resync all statuses</button>`}
        </div>
        ${progress}
        ${!R.running && R.msg ? `<p class="cap" role="status" style="margin: 0; color: #22663b;">${stEsc(R.msg)}</p>` : ''}
        ${!R.running && R.err ? `<p class="cap" role="alert" style="margin: 0; color: #a32a2a;">${stEsc(R.err)}</p>` : ''}
      </section>`;
}
async function stRunResync() {
    if (stResync.running || !stIsAdmin() || typeof resyncAllScheduleStatuses !== 'function') return;
    if (!confirm("Look every Schedule line's Status up from the Google Sheet again?\n\nEvery line, past and future, is checked against the Sheet and any changed Status or Duration is saved. Keep this tab open until it finishes.")) return;
    Object.assign(stResync, { running: true, stop: false, p: null, msg: '', err: '' });
    stRender();
    try {
        const r = await resyncAllScheduleStatuses(p => { stResync.p = p; stRender(); }, () => stResync.stop);
        stResync.msg = `${r.stopped ? 'Stopped' : 'Done'} · ${r.done} of ${r.total} lines checked, ${r.changed} updated${r.failed ? `, ${r.failed} couldn't be checked` : ''} · ${new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
    } catch (e) {
        console.error('Status resync failed', e);
        stResync.err = 'The resync stopped: ' + (e && e.message ? e.message : e);
    } finally {
        stResync.running = false;
        stRender();
        if (typeof autoCleanUI === 'function') autoCleanUI();
    }
}

function stSchedHtml(admin) {
    const S = stUI.sched;
    if (S.err) return `<div class="lp-empty">${stEsc(S.err)}<div style="margin-top: 12px;"><button type="button" class="btn btn-outline" data-st="retry">Try again</button></div></div>`;
    if (!S.draft) return `<div class="lp-empty">${S.loading ? 'Loading the open item rules…' : 'Open a project to see its rules.'}</div>`;
    const D = S.draft;
    const dis = admin ? '' : ' disabled';
    const pv = stPreview();
    const notes = (schedReady.engine ? stBanner('This project\'s Schedule uses the engine\'s status (<button type="button" class="st-inlink" data-st="go" data-sec="phase">Phase rules</button> > Schedule status source), so these open item rules aren\'t used on the Schedule right now. They\'re kept, and are used again if the project is switched back to Live.', 'warn') : '')
        + (S.colMissing ? stBanner('Open item rules can\'t be saved yet: an admin must run <code>sync/readiness_rules.sql</code> in Supabase first.', 'warn') : '')
        + (!admin ? stBanner('Only project admins can change these rules. This is how LaunchPad decides the Schedule\'s open items for this project.') : '')
        + (!schedReady.loaded ? stBanner('The project\'s CxAlloy data isn\'t loaded, so branch values and the preview are limited.', 'warn') : '');

    // Checklist types card.
    const typesCard = `<section class="card" aria-labelledby="st-types-h">
        <button type="button" class="sec-head" aria-expanded="${S.typesOpen}" aria-controls="st-types-body" data-st="types" data-fk="types"><span class="caret${S.typesOpen ? ' open' : ''}">${stCaret}</span><span id="st-types-h" class="h2">Checklist types</span><span class="cap">${D.types.length} types · ${stEsc(D.types.join(', '))}</span></button>
        ${S.typesOpen ? `<div id="st-types-body" class="st-col">
          <p class="cap">The checklist types used on this project. Checks in the rules below pick from this list; “${SCHED_GATE_TYPE}” is the checklist that gates each level (CxAlloy checklist types with “Tag” or “Gate” in the name).</p>
          <div class="chips">${D.types.map((n, i) => `<span class="tchip">${stEsc(n)}${admin && n !== SCHED_GATE_TYPE ? `<button type="button" class="tdel" aria-label="Remove ${stEsc(n)}" data-st="delType" data-i="${i}">×</button>` : ''}</span>`).join('')}</div>
          ${admin ? `<div class="st-row"><input class="input st-typein" type="text" aria-label="New checklist type" placeholder="Add a checklist type, e.g. Commissioning" value="${stEsc(S.newType)}" data-sti="newType" data-fk="newType"><button type="button" class="btn btn-outline" data-st="addType" data-fk="addType">Add type</button></div>` : ''}
          <p class="cap">Which checklist statuses count as Open, Ready to walk or Closed is set in <button type="button" class="st-inlink" data-st="go" data-sec="phase">Phase rules</button>.</p>
        </div>` : ''}
      </section>`;

    // Rule tree.
    const FIELDS = Object.keys(SCHED_FIELD_KEYS);
    const allOpen = D.tree.length && D.tree.every(a => S.open[a.id]);
    // A checklist check's type (ARC-667): Gate, only where that level's
    // Gate is turned on in Phase rules > Checklist types, or Support (every
    // other checklist at that level). A type saved before stays listed.
    const typeSel = lf => {
        const lv = String(lf.level || 'L2').replace(/^L/i, '');
        const opts = [['Any type', 'Any type']].concat(schedGateOn(lv) ? [[SCHED_GATE_TYPE, 'Gate']] : [], [[SCHED_SUPPORT_TYPE, 'Support']]);
        const cur = lf.ctype || 'Any type';
        if (!opts.some(o => o[0] === cur)) opts.push([cur, cur === SCHED_GATE_TYPE ? 'Gate (turned off for this level)' : cur]);
        return opts.map(([v, label]) => `<option value="${stEsc(v)}"${v === cur ? ' selected' : ''}>${stEsc(label)}</option>`).join('');
    };
    const acts = D.tree.map((a, ai) => {
        const isOpen = !!S.open[a.id];
        const nl = a.branches.reduce((n, b) => n + b.leaves.length, 0);
        const isHitAct = pv.act && pv.act.id === a.id;
        const canElse = !a.branches.some(b => b.kind === 'else' || b.kind === 'always');
        const brs = a.branches.map((b, bi) => {
            const isHit = isHitAct && pv.branch && pv.branch.id === b.id;
            const pill = b.kind === 'if' ? (bi === 0 ? 'IF' : 'ELSE IF') : (b.kind === 'else' ? 'OTHERWISE' : 'ALWAYS');
            const vals = (schedReady.fieldValues || {})[b.field] || [];
            const cond = b.kind === 'if'
                ? `<select class="sel" aria-label="Condition field" data-stc="bfield" data-a="${ai}" data-b="${bi}" data-fk="bf-${b.id}"${dis}>${stOpt(FIELDS, b.field)}</select><span class="cap">is</span>`
                  + (vals.length ? `<select class="sel" aria-label="Condition value" data-stc="bvalue" data-a="${ai}" data-b="${bi}" data-fk="bv-${b.id}"${dis}>${stOpt(vals, b.value)}</select>`
                      : `<input class="sel" type="text" aria-label="Condition value" value="${stEsc(b.value)}" data-stc="bvalue" data-a="${ai}" data-b="${bi}" data-fk="bv-${b.id}"${dis}>`)
                : `<span class="cap">${b.kind === 'else' ? 'no branch above matched' : 'every asset'}</span>`;
            const leaves = b.leaves.map((lf, li) => {
                const h = isHit ? pv.leafHits[lf.id] : null;
                const n = h ? h.list.length : 0;
                const hitCls = h ? (n ? (lf.out === 'warn' ? 'hitwarn' : lf.out === 'info' ? 'hitinfo' : 'hit') : 'hitok') : '';
                const da = `data-a="${ai}" data-b="${bi}" data-l="${li}"`;
                const fk = k => `data-fk="${k}-${lf.id}"`;
                return `<div class="t-leaf ${hitCls}" role="treeitem" aria-label="${stEsc(schedLeafLabel(lf, n).replace(/: \d+ /, ' '))}">
                    <select class="sel" aria-label="Item" data-stc="kind" ${da} ${fk('k')}${dis}>${stOpt(stKindsShown(lf), stKindName(lf))}</select>
                    ${lf.item === 'checklist' ? `<span class="cap">type</span><select class="sel" aria-label="Checklist type" data-stc="ctype" ${da} ${fk('t')}${dis}>${typeSel(lf)}</select>` : ''}
                    ${lf.item === 'checklist' || lf.item === 'test' ? `<span class="cap">at</span><select class="sel" aria-label="Level" data-stc="level" ${da} ${fk('lv')}${dis}>${stOpt(lf.item === 'test' ? ['L3', 'L4'] : ['L2', 'L3', 'L4'], lf.level || 'L2')}</select>` : ''}
                    <span class="cap">is</span>${stStatesHtml(lf, da, dis)}
                    <span class="arrow" aria-hidden="true">→</span>
                    <select class="sel o-${lf.out === 'warn' || lf.out === 'info' ? lf.out : 'open'}" aria-label="Outcome" title="Open item: the line isn't ready. Warning: flagged, the line stays Ready. Info: listed only, not an issue." data-stc="out" ${da} ${fk('o')}${dis}><option value="open"${lf.out !== 'warn' && lf.out !== 'info' ? ' selected' : ''}>Open item</option><option value="warn"${lf.out === 'warn' ? ' selected' : ''}>Warning</option><option value="info"${lf.out === 'info' ? ' selected' : ''}>Info (not an issue)</option></select>
                    ${h && n ? `<span class="hitn">${n} match${n === 1 ? '' : 'es'}</span>` : ''}
                    ${admin ? `<button type="button" class="tdel" aria-label="Remove check" data-st="delLeaf" ${da}>×</button>` : ''}
                  </div>`;
            }).join('');
            return `<div class="t-br${isHit ? ' hit' : ''}" role="treeitem" aria-expanded="true" aria-label="${pill}${b.kind === 'if' ? ' ' + stEsc(b.field + ' is ' + b.value) : ''}">
                <div class="t-brhead"><span class="pill ${b.kind}">${pill}</span>${cond}
                  ${isHit ? '<span class="hitchip">Preview follows this branch</span>' : ''}
                  ${admin ? `<button type="button" class="tdel" aria-label="Remove branch" data-st="delBr" data-a="${ai}" data-b="${bi}">×</button>` : ''}</div>
                <div class="t-leaves" role="group">
                  <span class="then">THEN check</span>
                  ${b.leaves.length ? leaves : '<span class="t-leaf empty"><span class="cap">No checks: lines on this branch are always Ready.</span></span>'}
                  ${admin ? `<button type="button" class="addbtn" data-st="addLeaf" data-a="${ai}" data-b="${bi}" data-fk="al-${b.id}">+ Add check</button>` : ''}
                </div>
              </div>`;
        }).join('');
        return `<div class="t-act${isHitAct ? ' hit' : ''}" role="treeitem" aria-expanded="${isOpen}" aria-label="When ${stEsc(a.name)}">
            <div class="t-acthead">
              <button type="button" class="t-toggle" aria-label="${isOpen ? 'Close' : 'Open'} ${stEsc(a.name)}" aria-expanded="${isOpen}" data-st="toggle" data-a="${ai}" data-fk="tg-${a.id}"><span class="caret${isOpen ? ' open' : ''}">${stCaret}</span></button>
              <span class="pill when">WHEN</span><span class="t-name">${stEsc(a.name)}</span>
              <span class="cap">${a.branches.length} ${a.branches.length === 1 ? 'branch' : 'branches'} · ${nl} ${nl === 1 ? 'check' : 'checks'}</span>
              ${admin ? `<button type="button" class="tdel" aria-label="Remove ${stEsc(a.name)}" data-st="delAct" data-a="${ai}">×</button>` : ''}
            </div>
            ${isOpen ? `<div class="t-kids" role="group">${brs}
              ${admin ? `<div class="st-row"><button type="button" class="addbtn" data-st="addIf" data-a="${ai}" data-fk="ai-${a.id}">+ IF branch</button>${canElse ? `<button type="button" class="addbtn" data-st="addElse" data-a="${ai}" data-fk="ae-${a.id}">+ Otherwise branch</button>` : ''}</div>` : ''}
            </div>` : ''}
          </div>`;
    }).join('');
    const taken = new Set(D.tree.map(a => schedLow(a.name)));
    const actList = ((window.dropdownData && window.dropdownData.col3) || []).filter(x => x && !taken.has(schedLow(x)));
    if (S.newAct && !actList.includes(S.newAct) && !taken.has(schedLow(S.newAct))) actList.unshift(S.newAct);
    const addRow = admin ? `<div class="st-row">
        <label class="cap" for="st-add-act">Add an activity</label>
        <select id="st-add-act" class="sel st-actsel" data-stc="newAct" data-fk="newAct"><option value="">Pick from the Activities list…</option>${actList.map(o => `<option value="${stEsc(o)}"${o === S.newAct ? ' selected' : ''}>${stEsc(o)}</option>`).join('')}</select>
        <button type="button" class="btn btn-primary" data-st="addAct" data-fk="addAct"${S.newAct ? '' : ' disabled'}>Add activity</button>
        ${!actList.length ? '<span class="cap">Every activity in the Activities dropdown list has rules. Add activities under Dropdown lists.</span>' : ''}
      </div>` : '';
    const treeCard = `<section class="card" aria-labelledby="st-tree-h">
        <div class="st-row st-between">
          <div class="st-col" style="gap: 4px; flex: 1 1 280px;">
            <h2 id="st-tree-h" class="h2">Open item rules</h2>
            <p class="cap">When a schedule line has this activity, follow the branch that matches its asset. The checks at the end of the branch are what count as open items; “Warning” shows them without stopping the line.</p>
          </div>
          ${D.tree.length ? `<button type="button" class="btn btn-outline" data-st="expandAll" data-fk="expandAll">${allOpen ? 'Collapse all' : 'Expand all'}</button>` : ''}
        </div>
        ${D.tree.length ? `<div class="tree" role="tree" aria-label="Open item rules by activity">${acts}</div>` : '<p class="t-leaf empty cap">No rules yet. Lines show Ready until an activity has rules that find open items.</p>'}
        ${addRow}
      </section>`;

    // Preview.
    let pvOut;
    if (pv.none) pvOut = '<p class="cap">No schedule lines with an activity and asset are loaded yet. Open the Schedule once, then come back to try the rules on this week\'s lines.</p>';
    else {
        const path = !pv.act ? `${stEsc(pv.sm.activity)}` : (pv.noMatch ? `${stEsc(pv.sm.activity)} → asset not in CxAlloy data` : `${stEsc(pv.sm.activity)} → ${pv.branch ? stEsc(schedBranchText(pv.branch)) : 'no branch matched'}`);
        pvOut = `<div class="pv-list">${pv.samples.map((x, i) => {
            const rec = schedReady.byNorm ? schedReady.byNorm.get(schedNorm(x.asset)) : null;
            const sub = [x.asset, schedFieldValue('Asset type', rec), schedFieldValue('Asset phase', rec)].filter(Boolean).join(' · ');
            const d = typeof schedFmtDate === 'function' ? schedFmtDate(new Date(x.day_label + 'T00:00:00')) : x.day_label;
            return `<button type="button" class="pv-item${i === S.pv ? ' on' : ''}" aria-pressed="${i === S.pv}" data-st="pv" data-i="${i}" data-fk="pv-${i}"><span class="mono">${stEsc(d)}</span><span>${stEsc(x.activity)}</span><span class="cap">${stEsc(sub)}</span></button>`;
        }).join('')}</div>
        <div class="pv-out" aria-live="polite">
          <span class="cap">${path}</span>
          ${pv.noRule ? '<span class="cap">No rule for this activity, so the line shows Ready.</span>'
            : pv.noMatch ? '<span class="cap">This asset isn\'t in the project\'s CxAlloy data, so nothing can be checked and the line shows Ready.</span>'
            : (pv.ready ? '<span class="ready">Ready</span>' : '') + (pv.hits.length ? `<ul class="st-open-list">${pv.hits.map(h => `<li class="${h.warn ? 'warn' : h.info ? 'info' : ''}">${h.warn ? '<span class="lp-sr">Warning: </span>' : h.info ? '<span class="lp-sr">Info: </span>' : ''}${stEsc(h.text)}</li>`).join('')}</ul>` : '')}
        </div>`;
    }
    const preview = `<aside class="card preview" aria-labelledby="st-pv-h">
        <h2 id="st-pv-h" class="h2">Preview</h2>
        <p class="cap">Try the rules${admin && stDirty() ? ', including unsaved changes,' : ''} on this week's schedule lines.</p>
        ${pvOut}
      </aside>`;
    const typesNote = stBanner('A checklist check\'s type is Gate or Support. Which CxAlloy checklist types are Gate, and whether each level\'s Gate is on, is set in <button type="button" class="st-inlink" data-st="go" data-sec="phase">Phase rules</button> (Checklist types); every other checklist at that level is Support.');
    return notes + typesNote + `<div class="split">${treeCard}${preview}</div>`;
}

// ---------- Phase rules (read-only, from the project's Google Sheet) ----------
const stIsActive = r => r.active === true || String(r.active).trim().toUpperCase() === 'TRUE';

function stCond(str) {
    const s = String(str == null ? '' : str).trim().replace(/^'/, '');
    if (!s) return null;
    const m = s.match(/^(>=|<=|>|<|=)?\s*(\d+)$/);
    if (!m) return { text: s, bad: true };
    const op = m[1] || '<=';
    return { text: ({ '>=': '≥', '<=': '≤', '>': '>', '<': '<', '=': '=' }[op]) + ' ' + m[2] };
}

function stContrast(hex) {
    const h = String(hex || '').replace('#', '');
    if (!/^[0-9a-f]{6}$/i.test(h)) return '#141718';
    const r = parseInt(h.slice(0, 2), 16), g = parseInt(h.slice(2, 4), 16), b = parseInt(h.slice(4, 6), 16);
    return (r * 299 + g * 587 + b * 114) / 1000 >= 140 ? '#141718' : '#ffffff';
}
const stSafeColor = c => /^#[0-9a-f]{3,8}$/i.test(String(c || '').trim()) ? String(c).trim() : '#e0e0e0';

// Which rule produced a status the Sheet wrote ("L2 Complete", maybe with
// open items appended): the longest matching resulting status.
function stRuleForStatus(rules, status) {
    const s = schedLow(status);
    if (!s) return null;
    let best = null;
    rules.forEach(r => {
        const rs = schedLow(r.resultingStatus);
        if (rs && (s === rs || s.startsWith(rs)) && (!best || rs.length > schedLow(best.resultingStatus).length)) best = r;
    });
    return best;
}

function stEqHtml() {
    const E = stUI.eq;
    const banner = stBanner('Phase rules come from this project\'s Google Sheet (the Phase Rules tab) and sync into LaunchPad. They are read-only here: to change a rule, edit it in the Sheet.');
    if (E.err) return banner + `<div class="lp-empty">${stEsc(E.err)}<div style="margin-top: 12px;"><button type="button" class="btn btn-outline" data-st="retry">Try again</button></div></div>`;
    if (!E.loaded) return banner + `<div class="lp-empty">${E.loading ? 'Loading the phase rules…' : 'Open a project to see its phase rules.'}</div>`;
    // Preview: real assets and the status the Sheet gave each phase.
    const assets = E.rows.filter(r => r && r.Asset && ST_PHASES.some(p => r[p[0] + ' Overall Status'])).slice(0, 8);
    if (E.pv >= assets.length) E.pv = 0;
    const asset = assets[E.pv] || null;
    const phases = ST_PHASES.map(([ph, title]) => {
        const rules = E.rules.filter(r => String(r.phase || '').trim().toUpperCase() === ph);
        const active = rules.filter(stIsActive);
        const st = asset ? String(asset[ph + ' Overall Status'] || '').trim() : '';
        const hit = asset ? stRuleForStatus(active, st) : null;
        return { ph, title, rules, active, st, hit };
    });
    const tree = phases.map(p => {
        const isOpen = !E.closed[p.ph];
        let nActive = 0;
        const brs = p.rules.map((r, i) => {
            const on = stIsActive(r);
            const conds = [];
            const prev = String(r.prevStatus == null ? '' : r.prevStatus).trim();
            if (prev && !['n/a', 'none', '-'].includes(prev.toLowerCase())) {
                const not = prev.startsWith('!');
                conds.push(`<span class="mlabel">Previous phase status</span><span class="cap">${not ? 'does not contain' : 'contains'}</span><span class="vbox">${stEsc(not ? prev.slice(1).trim() : prev)}</span>`);
            }
            ST_METRICS.forEach(([k, label]) => {
                const c = stCond(r[k]);
                if (c) conds.push(`<span class="mlabel">${label}</span><span class="vbox${c.bad ? ' bad' : ''}">${stEsc(c.text)}</span>${c.bad ? '<span class="cap">not a number rule, so this branch never holds</span>' : ''}`);
            });
            const pill = !on ? 'OFF' : (!conds.length ? (nActive ? 'ELSE' : 'ALWAYS') : (nActive ? 'ELSE IF' : 'IF'));
            const pillCls = !on ? 'off' : (!conds.length ? (nActive ? 'else' : 'always') : 'if');
            if (on) nActive++;
            const isHit = p.hit === r;
            const color = stSafeColor(r.color);
            const extras = [];
            const yes = v => v === true || String(v).toLowerCase() === 'true';
            if (yes(r.includeOpenCHKs)) extras.push('lists the open checklists');
            if (yes(r.includeOpenGatingIssues)) extras.push('lists the open Gating Issues');
            return `<div class="t-br${isHit ? ' hit' : ''}${on ? '' : ' off'}" role="treeitem" aria-label="${pill} rule ${i + 1}">
                <div class="t-brhead"><span class="pill ${pillCls}">${pill}</span>
                  ${!on ? '<span class="cap">turned off in the Sheet</span>' : (!conds.length ? `<span class="cap">${nActive > 1 ? 'none of the branches above held' : 'every asset'}</span>` : '')}
                  ${isHit ? `<span class="hitchip">Preview: ${stEsc(asset.Asset)} lands here</span>` : ''}</div>
                <div class="t-leaves" role="group">
                  ${conds.map((c, ci) => `<div class="t-leaf"><span class="andtag">${ci === 0 ? 'IF' : 'AND'}</span>${c}</div>`).join('')}
                  <div class="t-leaf result"><span class="then">THEN status</span><span class="stchip" style="background: ${color}; color: ${stContrast(color)};">${stEsc(r.resultingStatus || '(no status)')}</span>${extras.length ? `<span class="cap">and ${extras.join(' and ')}</span>` : ''}</div>
                </div>
              </div>`;
        }).join('');
        return `<div class="t-act" role="treeitem" aria-expanded="${isOpen}" aria-label="${stEsc(p.title)}">
            <div class="t-acthead">
              <button type="button" class="t-toggle" aria-label="${isOpen ? 'Close' : 'Open'} ${stEsc(p.title)}" aria-expanded="${isOpen}" data-st="eqToggle" data-ph="${p.ph}" data-fk="eq-${p.ph}"><span class="caret${isOpen ? ' open' : ''}">${stCaret}</span></button>
              <span class="pill when">PHASE</span><span class="t-name">${stEsc(p.title)}</span><span class="cap">${p.active.length} of ${p.rules.length} ${p.rules.length === 1 ? 'branch' : 'branches'} on</span>
            </div>
            ${isOpen ? `<div class="t-kids" role="group">${brs || '<span class="t-leaf empty"><span class="cap">No rules for this phase in the Sheet.</span></span>'}</div>` : ''}
          </div>`;
    }).join('');
    const card = `<section class="card" aria-labelledby="st-eq-h">
        <div class="st-col" style="gap: 4px;">
          <h2 id="st-eq-h" class="h2">Phase rules</h2>
          <p class="cap">For each phase, branches are tried from the top. The first branch whose conditions all hold sets the phase status shown in the Equipment Status Tracker. A blank number rule always holds; a number on its own means “at most”.</p>
          ${E.syncedAt ? `<span class="cap">Synced from the Sheet ${stEsc(new Date(E.syncedAt).toLocaleString())}</span>` : ''}
        </div>
        ${E.rules.length ? `<div class="tree" role="tree" aria-label="Phase rules">${tree}</div>` : '<p class="t-leaf empty cap">No phase rules have synced from this project\'s Sheet yet.</p>'}
      </section>`;
    const preview = `<aside class="card preview" aria-labelledby="st-epv-h">
        <h2 id="st-epv-h" class="h2">Preview</h2>
        <p class="cap">The status the Sheet gave a real asset in each phase, and the branch it came from.</p>
        ${assets.length ? `<div class="pv-list">${assets.map((x, i) => `<button type="button" class="pv-item${i === E.pv ? ' on' : ''}" aria-pressed="${i === E.pv}" data-st="epv" data-i="${i}" data-fk="epv-${i}"><span class="mono">${stEsc(x.Asset)}</span><span class="cap">${stEsc(x.Area || '')}</span></button>`).join('')}</div>
        <div class="pv-out" aria-live="polite">${phases.map(p => {
            const color = p.hit ? stSafeColor(p.hit.color) : '#ecebe6';
            const why = !p.st ? 'No status yet' : (p.hit ? `Branch ${p.rules.indexOf(p.hit) + 1} held` : (/no rule matched/i.test(p.st) ? 'No branch held' : 'Not from a current rule'));
            return `<div class="epv-row"><span class="mono">${p.ph}</span><span class="stchip" style="background: ${color}; color: ${stContrast(color)};">${stEsc(p.st || '—')}</span><span class="cap">${why}</span></div>`;
        }).join('')}</div>` : '<p class="cap">No synced assets with phase statuses yet.</p>'}
      </aside>`;
    return banner + `<div class="split">${card}${preview}</div>`;
}

// ---------- Appearance ----------
function stAppHtml() {
    const dark = document.body.classList.contains('chrome-dark');
    const opt = (key, label, desc) => {
        const on = (key === 'dark') === dark;
        return `<button type="button" class="theme-opt${on ? ' on' : ''}" role="radio" aria-checked="${on}" tabindex="${on ? 0 : -1}" data-st="theme" data-v="${key}" data-fk="theme-${key}">
            <span class="mini ${key}" aria-hidden="true"><span class="mh"><i></i></span><span class="mn"><i></i><i></i><i></i></span><span class="mb"><span class="band"></span><span class="cardx"></span></span></span>
            <span class="radio"><span class="dotr"></span>${label}${key === 'light' ? '<span class="deftag">Default</span>' : ''}</span>
            <span class="cap">${desc}</span>
          </button>`;
    };
    return `<section class="card" aria-labelledby="st-app-h">
        <div class="st-col" style="gap: 4px;">
          <h2 id="st-app-h" class="h2">Theme</h2>
          <p class="cap">Light is the default. Dark switches every screen to ArcSite’s dark colours: header, side menu, title strips and content. One setting for all of LaunchPad on this browser: every module switches together, straight away.</p>
        </div>
        <div class="themes" role="radiogroup" aria-labelledby="st-app-h">
          ${opt('light', 'Light', 'White header and side menu with Arc Green accents.')}${opt('dark', 'Dark', 'ArcSite dark colours on every screen.')}
        </div>
      </section>`;
}
