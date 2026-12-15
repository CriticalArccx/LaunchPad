// Settings page (ArcLab redesign, ARC-532).
//
// The canvas Settings artboard, shown in the main app area as the
// "settings" view (the nav's Settings button opens it):
// Section names were swapped in ARC-686: 'phase' is now called "Open item
// rules & checklist types" and listed first; 'sched' is called "Phase rules".
//   Schedule > Phase rules    The open item rules tree (admins edit,
//                             everyone else reads). Saved to
//                             launchpad_schedule_config.readiness_rules as
//                             { version: 2, tree, types, status } (see
//                             schedule-readiness.js), with an explicit Save.
//   Schedule > Open item rules & checklist types
//                             Which checklist statuses are Open / Ready to
//                             walk / Closed, which issue statuses are Open /
//                             Closed, which issue priorities are Gating /
//                             Non-gating (ARC-632). Saved to the status lists
//                             in launchpad_equipment_tracker_config.config,
//                             which the Schedule, the Equipment Status
//                             Tracker and the central Sheet engine read.
//   Equipment Status Tracker  Phase rules (ARC-691): the same rule editor
//                             as Schedule > Phase rules, for Level 2 / 3 / 4,
//                             saved with the Schedule's rules as
//                             readiness_rules.est.tree. "Copy from Schedule
//                             phase rules" copies the Schedule's levels in.
//                             The central engine uses them for the tracker's
//                             L2/L3/L4 Overall Status; a level with none keeps
//                             the project Sheet's Phase Rules tab, still shown
//                             read-only below them.
//   Copy from another project (ARC-755): on both phase rule editors an
//                             admin can copy rules from one of their other
//                             projects (read only there) into this draft.
//                             Same-named activities / levels are replaced,
//                             the rest added; Save keeps them.
//                             Status source (ARC-692): Live (the Sheet's own
//                             tracker data, default) or Engine (the data the
//                             central engine built), per project, in
//                             launchpad_schedule_config.equipment_source.
//   Project                   Appearance (light / dark header), plus links
//                             to Manage access, Asset attributes, Dropdown
//                             lists and Modules (existing screens, admins).
//   Module settings           Each module's own settings (admins).

const ST_PHASES = [['L2', 'L2 installation verification'], ['L3', 'L3 start-up verification'], ['L4', 'L4 functional testing']];
// Issues are picked as Gating Issues or Non-Gating Issues (product owner,
// 2026-12-01); they are still saved as item "issue" with sev, so older
// rules keep working. "All issues" only shows for an older rule that has it.
const ST_KINDS = ['Checklist', 'Test', 'Gating Issues', 'Non-Gating Issues', 'Tamper seal', 'Phase status'];
// The rule builder's item choices: no "Tamper seal" when Tamper Seals is off
// for this project, unless a saved rule already uses it (so it still reads).
function stKindsShown(lf) {
    const cur = stKindName(lf);
    let k = ST_KINDS.filter(x => x !== 'Tamper seal' || typeof lpModuleOn !== 'function' || lpModuleOn('tamperseals') || cur === x);
    if (lf.item === 'issue' && cur === 'All issues') k = k.concat(['All issues']);
    return k;
}
const ST_KIND_KEY = { 'Checklist': 'checklist', 'Test': 'test', 'Gating Issues': 'issue', 'Non-Gating Issues': 'issue', 'All issues': 'issue', 'Tamper seal': 'seal', 'Phase status': 'phase' };
const ST_KIND_SEV = { 'Gating Issues': 'Gating', 'Non-Gating Issues': 'Non-gating', 'All issues': 'Any' };
const ST_KIND_NAME = { checklist: 'Checklist', test: 'Test', issue: 'Gating Issues', seal: 'Tamper seal', phase: 'Phase status' };
const stKindName = lf => lf.item !== 'issue' ? ST_KIND_NAME[lf.item] : lf.sev === 'Gating' ? 'Gating Issues' : lf.sev === 'Non-gating' ? 'Non-Gating Issues' : 'All issues';
const ST_STATES = { checklist: ['Open', 'Ready to walk', 'Closed'], test: ['Open', 'Complete', 'Failed'], issue: ['Open', 'Closed'], seal: ['Broken', 'Not applied', 'Re-inspection due'], phase: Object.keys(SCHED_PHASE_STATES) };
// The phases a Phase status condition can read (ARC-682): Level 2 to 4 and
// any other activity with rules, not the condition's own activity. The
// previous level is the default.
function stPhaseChoices(tree, own, cur) {
    const ownL = schedLow(own), seen = new Set(), out = [];
    ['Level 2', 'Level 3', 'Level 4'].concat((tree || []).map(x => x.name), cur ? [cur] : []).forEach(n => {
        const k = schedLow(n);
        if (!k || k === ownL || seen.has(k)) return;
        seen.add(k); out.push(n);
    });
    return out;
}
function stPrevPhase(tree, own) {
    const lv = +(schedLevelOf({ name: own }) || 0);
    const choices = stPhaseChoices(tree, own);
    return (lv > 2 && choices.find(n => schedLow(n) === 'level ' + (lv - 1))) || choices[0] || 'Level 2';
}
const ST_METRICS = [['maxGate', 'Gate CL open'], ['maxSupport', 'Support CL open'], ['maxSupportPendingCx', 'Support CL closed, not Cx complete'], ['maxGatingIssues', 'Gating Issues open'], ['maxNonGatingIssues', 'Non-Gating Issues open']];
const ST_MODULES = [
    ['dashboard', 'Dashboard', 'Dashboard settings'],
    ['powerflow', 'Power Flow', 'Match-up settings']
];
const ST_TITLES = { sched: 'Schedule phase rules', phase: 'Schedule settings', dur: 'Schedule durations', eq: 'Equipment Status Tracker settings', eqset: 'Equipment Status Tracker setup', app: 'Appearance', mods: 'Modules', bridge: 'The Bridge', ts: 'Tamper Seals settings',
    gen: 'Schedule general settings' };
// Schedule > General (ARC-690): the blocks moved here from the Schedule's
// config popup (ARC-688), admins only, one card each on one page. They are
// the popup's own blocks (index.html, data-st-part), moved into the page
// while shown and back into the (hidden) popup otherwise, so the popup's
// fill and save code keeps working. Saved together by saveScheduleSetup().
const ST_PARTS = { gen: ['layout', 'dropdowns', 'equiv', 'resched', 'cats', 'days', 'refresh'] };
const ST_PART_LABELS = { layout: 'Columns', dropdowns: 'Dropdown lists', equiv: 'Equivalent activity statuses', resched: 'Reschedule trigger results', cats: 'Summary categories', days: 'Included days and blackout dates', refresh: 'Status refresh schedule' };
// The separate sections ARC-688 had: they open General at that card.
const ST_PART_ALIAS = { cols: 'layout', dd: 'dropdowns', equiv: 'equiv', resched: 'resched', cats: 'cats', days: 'days', refresh: 'refresh' };
function stSecAlias(sec) {
    if (!ST_PART_ALIAS[sec]) return sec;
    stUI.genFocus = ST_PART_ALIAS[sec];
    return 'gen';
}
// The three phase rule cards (ARC-632): the group keys are SCHED_GROUPS'.
// Checklist type groups (ARC-665), as the Sheet's Settings tab has them:
// [key, label, the switch that turns the column on in the tracker config].
const ST_TYPE_GROUPS = [
    ['l2Gate', 'L2 Gate', 'showL2Gate'], ['l2Supp', 'L2 Support', 'showL2Supp'],
    ['l3Gate', 'L3 Gate', 'showL3Gate'], ['l3Supp', 'L3 Support', 'showL3Supp'],
    ['other', 'Other', null]
];
// Level 4's switches are with its test keywords (ARC-701).
const ST_SHOW_KEYS = ST_TYPE_GROUPS.filter(x => x[2]).map(x => x[2]).concat(['showL4Gate', 'showL4Supp']);
// The colour a status gets when it has none: its group's (the tracker's defaults).
const ST_GROUP_COLOR = { 'checklist.open': '#fff9c4', 'checklist.ready': '#c8e6c9', 'checklist.closed': '#81c784', 'issueStatus.open': '#fff9c4', 'issueStatus.closed': '#c8e6c9', 'issuePriority.gating': '#ffcdd2', 'issuePriority.nonGating': '#ffe0b2', 'testStatus.open': '#fff9c4', 'testStatus.closed': '#c8e6c9' };
const ST_GROUP_CARDS = [
    ['checklist', 'Checklist statuses', 'Checklist status', 'A checklist whose status is in no group counts as Open. A verified checklist counts as Closed.', 'Not assigned (counts as Open)'],
    ['issueStatus', 'Issue statuses', 'Issue status', 'Only issues whose status is in Open count as open items.', 'Not assigned (not open)'],
    ['issuePriority', 'Issue priority', 'Priority', 'A priority is Gating when it is, or contains, a Gating entry (so “High” also covers “1 - High”), unless it is listed as Non-gating itself. Any other priority counts as Non-gating on the Schedule.', 'Not assigned (Non-gating on the Schedule)'],
    ['testStatus', 'Test statuses', 'Test status', 'Level 4 is tests: its checks use these groups. The statuses are the ones in the project’s CxAlloy tests (the API Sheet’s Tests tab). A test whose status is in no group counts as Open.', 'Not assigned (counts as Open)']
];

const stUI = {
    sec: 'phase',
    sched: { key: null, loading: false, loaded: false, err: '', colMissing: false, draft: null, base: '', saving: false, status: '', open: {}, typesOpen: false, newType: '', newAct: '', pv: 0 },
    eq: { key: null, loading: false, loaded: false, err: '', rules: [], rows: [], syncedAt: null, closed: {}, pv: 0, sheetOpen: false },
    phase: { key: null, loading: false, loaded: false, err: '', draft: null, base: '', source: '', saving: false, status: '', added: { checklist: [], issueStatus: [], issuePriority: [], testStatus: [] }, newVal: {} },
    // Schedule status source (ARC-659): 'live' or 'engine', and the setup
    // checks shown before switching.
    src: { key: null, value: 'live', colMissing: false, failed: false, saving: false, msg: '', hasRules: null, hasDur: null },
    // Equipment Status Tracker status source (ARC-692): 'live' or 'engine',
    // and when the engine's output last synced.
    esrc: { key: null, value: 'live', colMissing: false, failed: false, saving: false, msg: '', syncedAt: null, builtBy: '' },
    dur: { key: null, loading: false, loaded: false, err: '', colMissing: false, draft: null, base: '', saving: false, status: '', paste: '', pasteOpen: false, pasteMsg: '', newType: '' },
    // Equipment Status Tracker setup (ARC-702): headers, switches, fallback colour.
    eset: { key: null, loading: false, loaded: false, err: '', draft: null, base: '', saving: false, status: '' },
    // Project > Modules and The Bridge (ARC-705): the side menu switches and Bridge features.
    nav: { key: null, draft: null, base: '', saving: false, status: '' },
    // Copy phase rules from another project (ARC-755). est: which editor
    // the panel was opened on; src: the other project's tree; pick: index -> on.
    copy: { open: false, est: false, key: null, projects: null, projectsFor: null, loading: false, err: '', from: '', src: null, srcLoading: false, pick: {} },
    tsEl: null,
    appStatus: ''
};

// Sections only admins see.
const ST_ADMIN_SECS = ['eq', 'eqset', 'mods', 'bridge', 'ts'];
const stEsc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const stIsAdmin = () => window.userRole === 'admin';
const stClone = x => JSON.parse(JSON.stringify(x));
// A design system StatusBadge (ARC-693), as HTML; plain text without ArcLab.
const stBadge = (state, label) => window.ArcLab && ArcLab.createStatusBadge ? ArcLab.createStatusBadge(state, { label: String(label || ''), size: 'compact' }).outerHTML : `<span>${stEsc(label)}</span>`;
// Which tree the rule editor works on (ARC-691): on Equipment Status Tracker
// > Phase rules the tracker's own (draft.est.tree), else the Schedule's.
const stEstScope = () => stUI.sec === 'eq';
const stTree = d => stEstScope() ? d.est.tree : d.tree;
const ST_EST_LEVELS = ['Level 2', 'Level 3', 'Level 4'];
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
    // After Save in a moved section reloads LaunchPad, come back to it (ARC-688).
    if (!section) {
        let back = null;
        try { back = sessionStorage.getItem('launchpad_settings_sec'); sessionStorage.removeItem('launchpad_settings_sec'); } catch (e) { /* storage blocked */ }
        if (back) section = back;
    }
    if (section) section = stSecAlias(section);
    if (section && ST_TITLES[section]) stUI.sec = section;
    if (!stIsAdmin() && stUI.sec === 'phase' && !section) stUI.sec = 'app';
    if (!stIsAdmin() && ST_PARTS[stUI.sec]) stUI.sec = 'app';
    if (!stIsAdmin() && ST_ADMIN_SECS.includes(stUI.sec)) stUI.sec = 'app'; // admin-only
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
    if (stUI.sec === 'phase') stLoadPhase();
    if (stUI.sec === 'dur') stLoadDur();
    if (stUI.sec === 'eqset' && stIsAdmin()) stLoadEset();
    if ((stUI.sec === 'mods' || stUI.sec === 'bridge') && stIsAdmin()) { stNavInit(); stRender(); }
    if (stUI.sec === 'eq' && stIsAdmin()) {
        stLoadSched(); stLoadEq();
        const key = window.LP_CONFIG && LP_CONFIG.projectKey;
        if (key && stUI.esrc.key !== key) stLoadEqSource(key);
    }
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
    if (!c.est) c.est = { tree: [] };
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
            typeof schedReadinessLoad === 'function' ? schedReadinessLoad() : null,
            stCxSettings(force)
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
        // Test statuses (ARC-698): saved lists from before then have none,
        // so they start from the Sheet's Settings tab (Test Open / Complete
        // Statuses), unsaved until an admin saves them.
        let testSheet = null;
        if (g && P.source === 'saved' && !Object.values(g.testStatus || {}).some(l => l.length)) {
            const sheet = await stSheetLists();
            const tg = sheet ? schedGroupsFromConfig(sheet).testStatus : null;
            if (tg && Object.values(tg).some(l => l.length)) { g.testStatus = tg; testSheet = sheet; }
        }
        const draft = schedGroupsOrDefault(g);
        // Colours, checklist type groups and the Gate / Support switches
        // (ARC-665), from the same place as the lists.
        draft.colors = stColorsFrom(from);
        if (testSheet) { const tc = stColorsFrom(testSheet); Object.keys(tc).filter(k => /^testStatus\|/.test(k)).forEach(k => { draft.colors[k] = tc[k]; }); }
        draft.shows = {};
        ST_SHOW_KEYS.forEach(k => { draft.shows[k] = !(from && from[k] === false); });
        const savedTypes = saved && saved.checklistTypeGroups && typeof saved.checklistTypeGroups === 'object' ? saved.checklistTypeGroups : null;
        P.typesSource = savedTypes ? 'saved' : 'suggested';
        // With no saved groups, the types (from CxAlloy Settings and the data) are placed by name.
        const typeNames = Object.keys((schedReady.values || {}).checklistType || {});
        (stCxList('ctype') || []).forEach(o => { if (!typeNames.some(x => schedLow(x) === schedLow(o.name))) typeNames.push(o.name); });
        draft.types = savedTypes ? stTypesClean(savedTypes) : stSuggestTypes(typeNames);
        draft.testKeys = stTestKeysClean(saved && saved.testTypeKeywords);
        // A start from the Sheet or the built-in lists is unsaved until an
        // admin saves it; so are suggested checklist type groups.
        P.base = P.source === 'saved' && savedTypes && !testSheet ? JSON.stringify(draft) : '';
        // Colours from the API Sheet's CxAlloy Settings tab (ARC-759). If
        // CxAlloy changed one since the last save, the page has a change to save.
        const cxChanged = stApplyCx(draft);
        P.draft = draft;
        if (testSheet) P.status = 'Test statuses copied from the Sheet. Check and save.';
        else if (cxChanged && P.base) P.status = `${cxChanged} colour${cxChanged === 1 ? '' : 's'} changed in CxAlloy since the last save. ${stIsAdmin() ? 'Save to use them on the Schedule and tracker.' : 'A project admin needs to save them.'}`;
        P.added = { checklist: [], issueStatus: [], issuePriority: [], testStatus: [], ctype: [] };
        P.loaded = true;
    } catch (e) {
        console.warn('Schedule phase rules could not be loaded', e);
        P.err = 'The phase rules could not be loaded. Check your connection and try again.';
    } finally {
        P.loading = false;
        stRender();
    }
}

// ---------- CxAlloy Settings tab (ARC-759) ----------
// The project's API Sheet keeps a "CxAlloy Settings" tab that its script
// fills from CxAlloy: checklist status names and colours, checklist type
// names, issue status names and colours, issue priority names and colours.
// The Settings page reads it live (?action=getCxAlloySettings) every time
// the phase rules load, so those names and colours come from CxAlloy, not
// from LaunchPad. Which group each name is in (Open / Closed, Gate /
// Support) is still set here: CxAlloy doesn't have it.
// CxAlloy colour names, as the soft fills the tracker and Schedule use.
const ST_CX_COLOR = {
    gray: '#e0e0e0', grey: '#e0e0e0', red: '#ffcdd2', orange: '#ffe0b2', yellow: '#fff9c4', green: '#c8e6c9',
    blue: '#bbdefb', purple: '#e1bee7', pink: '#f8bbd0', teal: '#b2dfdb', brown: '#d7ccc8', black: '#9e9e9e', white: '#ffffff'
};
function stCxColor(c) {
    const s = String(c || '').trim().toLowerCase();
    if (/^#[0-9a-f]{6}$/.test(s)) return s;
    if (/^#[0-9a-f]{3}$/.test(s)) return '#' + s.slice(1).split('').map(x => x + x).join('');
    return ST_CX_COLOR[s] || '';
}
// The parts the tab covers, and its columns for each.
const ST_CX_PARTS = {
    checklist: ['Checklist Status Name', 'Checklist Status Color'],
    ctype: ['Checklist Type Name', ''],
    issueStatus: ['Issue Status Name', 'Issue Status Color'],
    issuePriority: ['Issue Priority Name', 'Issue Priority Color']
};
// { checklist: [{name, color}], ctype, issueStatus, issuePriority, at }, or
// null when the project's script doesn't serve the tab (no such action, or
// no such tab), so the page keeps working as before.
async function stCxSettings(force) {
    const P = stUI.phase;
    const url = window.GOOGLE_SCRIPT_URL;
    if (!url) { P.cx = null; P.cxUrl = ''; return null; }
    if (!force && P.cxUrl === url && P.cx !== undefined) return P.cx;
    let cx = null;
    try {
        const r = await fetch(url + (url.includes('?') ? '&' : '?') + 'action=getCxAlloySettings');
        const j = await r.json();
        const rows = j && Array.isArray(j.data) ? j.data : null;
        if (rows && rows.some(x => x && typeof x === 'object' && 'Checklist Status Name' in x)) {
            cx = { at: Date.now() };
            Object.keys(ST_CX_PARTS).forEach(part => {
                const [nCol, cCol] = ST_CX_PARTS[part];
                const out = [];
                rows.forEach(x => {
                    const name = String((x && x[nCol]) || '').trim();
                    if (name && !out.some(o => schedLow(o.name) === schedLow(name))) out.push({ name, color: cCol ? stCxColor(x[cCol]) : '' });
                });
                cx[part] = out;
            });
        }
    } catch (e) {
        console.warn('The API Sheet\'s CxAlloy Settings tab could not be read', e);
    }
    if (window.GOOGLE_SCRIPT_URL !== url) return null; // project changed meanwhile
    P.cx = cx; P.cxUrl = url;
    return cx;
}
const stCxList = part => { const cx = stUI.phase.cx; return cx && Array.isArray(cx[part]) && cx[part].length ? cx[part] : null; };
const stCxHit = (part, v) => { const l = stCxList(part); return l ? l.find(o => schedLow(o.name) === schedLow(v)) || null : null; };
// Puts the tab's colours on the draft. Returns how many changed.
function stApplyCx(draft) {
    let n = 0;
    ['checklist', 'issueStatus', 'issuePriority'].forEach(part => (stCxList(part) || []).forEach(o => {
        if (!o.color) return;
        const k = part + '|' + schedLow(o.name);
        if (draft.colors[k] !== o.color) { draft.colors[k] = o.color; n++; }
    }));
    return n;
}
async function stCxRefresh() {
    const P = stUI.phase;
    if (!P.draft) return;
    P.status = 'Reading the CxAlloy Settings tab…';
    stRender();
    const cx = await stCxSettings(true);
    if (!cx) { P.status = 'The CxAlloy Settings tab couldn’t be read'; stRender(); return; }
    const n = stApplyCx(P.draft);
    P.status = n ? `${n} colour${n === 1 ? '' : 's'} updated from CxAlloy. ${stIsAdmin() ? 'Save to use them on the Schedule and tracker.' : 'A project admin needs to save them.'}` : 'Up to date with the CxAlloy Settings tab.';
    stRender();
}
// "Collect settings": reads this project's CxAlloy Settings tab again and
// brings everything in it onto the page, unsaved until Save:
// - colours for checklist statuses, issue statuses and priorities;
// - each CxAlloy name that's in no group takes the group of the LaunchPad
//   entry it stands for ("P0 - Critical" takes "P0"'s), and that older
//   entry, which CxAlloy doesn't have, is replaced by the CxAlloy name;
// - each checklist type that's in no group is placed from its name.
// Names CxAlloy doesn't have and nothing replaces are kept, marked.
// A whole word of one name inside the other ("P0" in "P0 - Critical").
function stCxStandsFor(cxName, old) {
    const a = schedLow(cxName), b = schedLow(old);
    if (!a || !b || a === b) return false;
    const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const has = (hay, w) => new RegExp('(^|[^a-z0-9])' + esc(w) + '([^a-z0-9]|$)').test(hay);
    return has(a, b) || has(b, a);
}
// After it, each list holds only the tab's names (ARC-759: the lists
// mirror CxAlloy). A tab name in no group takes, in turn: the group of the
// older entry it stands for; the built-in group with that exact name; else
// none (left for the admin to place).
function stCxPlace(draft) {
    const n = { placed: 0, removed: 0, unplaced: 0, types: 0 };
    const defaults = schedDefaultGroups();
    ['checklist', 'issueStatus', 'issuePriority'].forEach(part => {
        const list = stCxList(part);
        if (!list) return;
        const g = draft[part];
        const groups = SCHED_GROUPS[part].map(([k]) => k);
        const inCx = v => list.some(o => schedLow(o.name) === schedLow(v));
        list.forEach(o => {
            if (stGroupOf(draft, part, o.name)) return;
            let to = groups.find(k => (g[k] || []).some(x => !inCx(x) && stCxStandsFor(o.name, x)))
                || groups.find(k => (defaults[part][k] || []).some(x => schedLow(x) === schedLow(o.name)));
            if (!to) { n.unplaced++; return; }
            g[to] = (g[to] || []).concat(o.name);
            n.placed++;
        });
        groups.forEach(k => {
            const before = (g[k] || []).length;
            g[k] = (g[k] || []).filter(inCx);
            n.removed += before - g[k].length;
            g[k] = g[k].map(x => list.find(o => schedLow(o.name) === schedLow(x)).name); // CxAlloy's spelling
        });
    });
    const types = stCxList('ctype');
    if (types) {
        types.forEach(o => {
            if (stTypeGroupOf(draft.types, o.name)) return;
            const k = stSuggestType(o.name);
            draft.types[k] = (draft.types[k] || []).concat(o.name);
            n.types++;
        });
        ST_TYPE_GROUPS.forEach(([k]) => {
            const before = (draft.types[k] || []).length;
            draft.types[k] = (draft.types[k] || []).filter(v => stCxHit('ctype', v)).map(v => stCxHit('ctype', v).name);
            n.removed += before - draft.types[k].length;
        });
    }
    return n;
}
async function stCxCollect() {
    const P = stUI.phase;
    if (!stIsAdmin() || !P.draft || P.collecting) return;
    P.collecting = true;
    P.status = 'Collecting settings from the CxAlloy Settings tab…';
    stRender();
    try {
        const cx = await stCxSettings(true);
        if (!cx) { P.status = 'Nothing collected: this project’s API Sheet doesn’t share a CxAlloy Settings tab (or its script is an older one).'; return; }
        const c = stApplyCx(P.draft);
        const n = stCxPlace(P.draft);
        const bits = [];
        if (n.placed) bits.push(`${n.placed} name${n.placed === 1 ? '' : 's'} placed in groups`);
        if (n.types) bits.push(`${n.types} checklist type${n.types === 1 ? '' : 's'} placed`);
        if (n.removed) bits.push(`${n.removed} name${n.removed === 1 ? '' : 's'} not in CxAlloy removed`);
        if (c) bits.push(`${c} colour${c === 1 ? '' : 's'} updated`);
        const left = n.unplaced ? ` ${n.unplaced} name${n.unplaced === 1 ? '' : 's'} still need${n.unplaced === 1 ? 's' : ''} a group.` : '';
        P.status = bits.length ? `Collected from CxAlloy: ${bits.join(', ')}.${left} Check them and save.`
            : (stPhaseDirty() ? 'Collected. Nothing new in CxAlloy; save to keep the earlier changes.' : 'Collected. Already up to date with CxAlloy.');
    } finally {
        P.collecting = false;
        stRender();
    }
}
// One line above the status cards saying where the names and colours come from.
function stCxRowHtml(admin) {
    const P = stUI.phase;
    const btn = (label) => window.GOOGLE_SCRIPT_URL
        ? (admin ? `<button type="button" class="btn btn-primary" data-st="cxCollect" data-fk="cxCollect"${P.collecting ? ' disabled' : ''}>${label}</button>`
            : `<button type="button" class="btn btn-outline" data-st="cxRefresh" data-fk="cxRefresh">Read again</button>`)
        : '';
    if (P.cx) {
        const at = new Date(P.cx.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
        return `<div class="st-row"><span class="cap">Status, checklist type and priority names and colours come from the API Sheet’s CxAlloy Settings tab (read ${stEsc(at)}). Change them in CxAlloy.${admin ? ' Collect settings brings in new names and colours.' : ''} </span>${btn('Collect settings')}</div>`;
    }
    const why = window.GOOGLE_SCRIPT_URL ? 'This project’s API Sheet doesn’t share a CxAlloy Settings tab yet, so names and colours are set here.' : '';
    return admin ? `<div class="st-row"><span class="cap">${why ? stEsc(why) + ' ' : ''}Status colours start from the Sheet's Settings tab. </span>${btn('Collect settings')}<button type="button" class="btn btn-outline" data-st="sheetColors" data-fk="sheetColors">Copy colours from the Sheet</button></div>`
        : (why ? `<p class="cap">${stEsc(why)}</p>` : '');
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
    put('testStatus', cfg.testOpenStatuses); put('testStatus', cfg.testClosedStatuses);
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
    if (!['2', '3'].includes(lv)) return 'other'; // Level 4 is tests (ARC-701)
    return 'l' + lv + (/\b(tag|gate)\b/i.test(n) ? 'Gate' : 'Supp');
}
function stTypesClean(t) {
    const out = {};
    ST_TYPE_GROUPS.forEach(([k]) => { out[k] = schedListNames(t && t[k]); });
    // Level 4 is tests (ARC-701): checklist types once in L4 Gate / Support are kept under Other.
    out.other = schedListNames(out.other.concat((t && t.l4Gate) || [], (t && t.l4Supp) || []));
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
    // With the CxAlloy Settings tab (ARC-759): its types, in its order, plus
    // any older type still in a group (marked) until Collect settings.
    const cxl = stCxList('ctype');
    (cxl || []).forEach(o => add(o.name));
    if (!cxl) Object.keys(seen).sort((a, b) => a.localeCompare(b)).forEach(add);
    ST_TYPE_GROUPS.forEach(([k]) => (T[k] || []).forEach(add));
    if (!cxl) (P.added.ctype || []).forEach(add);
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
        const notCx = stCxList('ctype') && !stCxHit('ctype', v) ? ' <span class="cap" title="Not in the API Sheet’s CxAlloy Settings tab">(not in CxAlloy settings)</span>' : '';
        return `<tr><th scope="row">${stEsc(v)}${notCx}</th><td class="cap">${nKey ? seen[nKey] : '<span title="Not in the CxAlloy data right now">0</span>'}</td>
          <td><select class="sel" aria-label="Group for ${stEsc(v)}" data-stc="ctgroup" data-v="${stEsc(v)}" data-fk="ct-${i}"${dis}>
            ${ST_TYPE_GROUPS.map(([k, label]) => `<option value="${k}"${cur === k ? ' selected' : ''}>${stEsc(label)}</option>`).join('')}
            <option value=""${cur ? '' : ' selected'}>Not assigned (Other)</option></select></td></tr>`;
    }).join('');
    const addRow = admin && !stCxList('ctype') ? `<div class="st-row"><input class="input st-typein" type="text" aria-label="Add a checklist type" placeholder="Add a checklist type not in the data yet" value="${stEsc(P.newVal.ctype || '')}" data-sti="phaseNew" data-p="ctype" data-fk="phnew-ctype"><button type="button" class="btn btn-outline" data-st="phaseAdd" data-p="ctype" data-fk="phadd-ctype">Add</button></div>` : '';
    return `<section class="card" aria-labelledby="st-ph-ctype-h">
        <div class="st-col" style="gap: 4px;"><h2 id="st-ph-ctype-h" class="h2">Checklist types</h2>
          <p class="cap">Sort each CxAlloy checklist type into its level's Gate or Support, as in the Sheet's Settings tab. Levels 2 and 3 only: Level 4 is tests, set by keyword below. Other is only for keeping a type somewhere; it isn't used. Untick a column to turn it off (the Equipment Status Tracker hides it). On the Schedule, the open item rules' “${stEsc(SCHED_GATE_TYPE)}” checks use the Gate types.</p></div>
        ${P.typesSource === 'suggested' ? stBanner('No checklist type groups are saved yet, so each type is placed from its name (its level, and Gate if it says Tag or Gate). Check them and save.', 'warn') : ''}
        <div class="st-tggrid">${cols}</div>
        <div class="st-phtable"><table><thead><tr><th scope="col">Checklist type</th><th scope="col">In CxAlloy</th><th scope="col">Group</th></tr></thead><tbody>${rows || `<tr><td colspan="3" class="cap">No checklist types yet.</td></tr>`}</tbody></table></div>
        ${addRow}
      </section>`;
}

// ---------- Level 4 tests: Gate and Support keywords (ARC-701) ----------
// Level 4 is tests, which have no checklist type: their Gate and Support
// come from keywords in the test's title (testTypeKeywords in the tracker
// config). The L4 Gate / Support switches live here too.
const ST_TEST_KEYS = [['l4Gate', 'L4 Gate', 'showL4Gate'], ['l4Supp', 'L4 Support', 'showL4Supp']];
function stTestKeysClean(k) { return { l4Gate: schedListNames(k && k.l4Gate), l4Supp: schedListNames(k && k.l4Supp) }; }
function stTestKeysHtml(admin) {
    const P = stUI.phase;
    const K = P.draft.testKeys || stTestKeysClean(null);
    const dis = admin ? '' : ' disabled';
    const kw = { gate: K.l4Gate, supp: K.l4Supp };
    const gateOn = P.draft.shows.showL4Gate !== false;
    const cols = ST_TEST_KEYS.map(([k, label, show]) => {
        const on = P.draft.shows[show] !== false;
        const list = K[k] || [];
        const chips = list.map((w, i) => `<li class="st-kw">${stEsc(w)}${admin ? `<button type="button" class="st-kwx" data-st="tkDel" data-k="${k}" data-v="${stEsc(w)}" data-fk="tkdel-${k}-${i}" aria-label="Remove keyword ${stEsc(w)} from ${label}" title="Remove">×</button>` : ''}</li>`).join('');
        const add = admin ? `<div class="st-row st-kwadd"><input class="input st-typein" type="text" aria-label="Add a ${label} keyword" placeholder="Add a keyword" value="${stEsc(P.newVal['tk-' + k] || '')}" data-sti="tkNew" data-k="${k}" data-fk="tknew-${k}"><button type="button" class="btn btn-outline" data-st="tkAdd" data-k="${k}" data-fk="tkadd-${k}">Add</button></div>` : '';
        return `<div class="st-tgcol${on ? '' : ' off'}"><span class="bk-h">${label}</span>
          <label class="st-tgon"><input type="checkbox" data-stc="phshow" data-k="${show}" data-fk="show-${show}"${on ? ' checked' : ''}${dis}><span class="lp-sr">${label} </span>On</label>
          <ul class="st-kws" aria-label="${label} keywords">${chips || `<li class="cap">${k === 'l4Supp' ? 'No keywords: every Level 4 test that isn’t Gate' : 'No keywords'}</li>`}</ul>${add}</div>`;
    }).join('');
    const names = schedReady.testNames || [];
    const kind = n => schedTestKind({ name: n }, kw, gateOn);
    const tally = { gate: 0, support: 0, none: 0 };
    names.forEach(n => { tally[kind(n) || 'none']++; });
    const shown = names.slice(0, 200);
    const rows = shown.map(n => { const g = kind(n); return `<tr><th scope="row">${stEsc(n)}</th><td>${g === 'gate' ? 'L4 Gate' : g === 'support' ? 'L4 Support' : '<span class="cap">Neither</span>'}</td></tr>`; }).join('');
    const summary = names.length
        ? `In the CxAlloy data now: ${tally.gate} Gate, ${tally.support} Support${tally.none ? `, ${tally.none} neither` : ''}, of ${names.length} Level 4 test${names.length === 1 ? '' : 's'}.`
        : (schedReady.loaded ? 'No Level 4 tests in the CxAlloy data yet.' : 'The project’s CxAlloy data isn’t loaded, so its tests can’t be shown.');
    return `<section class="card" aria-labelledby="st-ph-tk-h">
        <div class="st-col" style="gap: 4px;"><h2 id="st-ph-tk-h" class="h2">Level 4 tests: Gate and Support</h2>
          <p class="cap">Level 4 is tests, so its Gate and Support come from words in each test’s title, not from a checklist type. A test is L4 Gate when its title contains a Gate keyword, and L4 Support when it contains a Support keyword. With no Support keywords, every Level 4 test that isn’t Gate is Support. Case is ignored. Untick a column to turn it off. The open item rules’ Gate and Support test checks use these.</p></div>
        <div class="st-tggrid st-tkgrid">${cols}</div>
        <p class="cap" role="status">${summary}</p>
        ${names.length ? `<div class="st-phtable"><table><thead><tr><th scope="col">Level 4 test</th><th scope="col">Group</th></tr></thead><tbody>${rows}</tbody></table></div>${names.length > shown.length ? `<p class="cap">The first ${shown.length} are shown.</p>` : ''}` : ''}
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
        if (schedReady.key === key) {
            schedReady.engine = v === 'engine';
            // ARC-706: load (or drop) the synced LP_Data for the Status column.
            if (typeof schedSheetLoad === 'function') await schedSheetLoad(key);
            if (typeof autoCleanUI === 'function') autoCleanUI();
        }
    } catch (e) {
        C.msg = 'Not saved: ' + ((e && e.message) || 'try again');
    } finally {
        C.saving = false;
        stRender();
    }
}

// ---------- Project > Modules and The Bridge (ARC-705) ----------
// Moved here from the Schedule's config popup: which modules show in the
// side menu (launchpad_nav_config.sidebar_config.sidebar) and The Bridge's
// Milestones (sidebar_config.bridgeFeatures). One draft for both pages;
// Save writes both and reloads LaunchPad, as the popup did, so the menu
// and every module pick the change up.
const ST_NAV_MODS = [
    ['schedule', 'schedule', 'Schedule'], ['equipment', 'equipment', 'Equipment Tracker'], ['attributes', 'attributes', 'Asset Attributes'],
    ['dashboard', 'dashboard', 'Dashboard'], ['bridge', 'bridge', 'The Bridge'], ['tamperSeals', 'tamperseals', 'Tamper Seals'],
    ['sealForm', 'sealform', 'Seal Form'], ['feedback', 'feedback', 'Feedback'], ['powerFlow', 'powerflow', 'Power Flow']
];
const stAppCfg = () => (typeof appConfig === 'object' && appConfig) || { sidebar: {}, bridgeFeatures: {} };
function stNavInit(force) {
    const N = stUI.nav;
    const key = window.LP_CONFIG && LP_CONFIG.projectKey;
    if (!force && N.draft && N.key === key) return;
    const c = stAppCfg();
    const sb = c.sidebar || {};
    N.key = key;
    N.draft = { sidebar: {}, milestones: !!(c.bridgeFeatures && c.bridgeFeatures.milestones) };
    ST_NAV_MODS.forEach(([k]) => { N.draft.sidebar[k] = !!sb[k]; });
    N.base = JSON.stringify(N.draft);
    N.status = '';
}
const stNavDirty = () => !!stUI.nav.draft && JSON.stringify(stUI.nav.draft) !== stUI.nav.base;
function stNavStatus(admin) {
    const N = stUI.nav;
    if (!admin || !N.draft) return '';
    if (N.saving) return 'Saving…';
    if (/^Not saved/.test(N.status)) return N.status;
    return stNavDirty() ? 'Unsaved changes' : N.status;
}
function stNavActions(admin) {
    const N = stUI.nav;
    if (!admin || !N.draft) return '';
    return `${stNavDirty() && !N.saving ? '<button type="button" class="btn btn-outline" data-st="discard" data-fk="discard">Discard changes</button>' : ''}<button type="button" class="btn btn-primary" data-st="save" data-fk="save"${!stNavDirty() || N.saving ? ' disabled' : ''}>Save and reload</button>`;
}
async function stSaveNav() {
    const N = stUI.nav;
    if (!stIsAdmin() || !N.draft || N.saving) return;
    const key = LP_CONFIG.projectKey;
    N.saving = true; N.status = 'Saving…';
    stRender();
    try {
        // Read the row again just before writing, so other settings in it
        // (the dropdown source and anything saved meanwhile) are kept.
        const cur = await _supabase.from('launchpad_nav_config').select('sidebar_config').eq('project_key', key).maybeSingle();
        if (cur.error) throw cur.error;
        const saved = (cur.data && cur.data.sidebar_config) || {};
        const c = stAppCfg();
        const cfg = Object.assign({}, c, saved);
        cfg.sidebar = Object.assign({}, c.sidebar || {}, saved.sidebar || {}, N.draft.sidebar);
        cfg.bridgeFeatures = Object.assign({}, c.bridgeFeatures || {}, saved.bridgeFeatures || {}, { milestones: !!N.draft.milestones });
        const { error } = await _supabase.from('launchpad_nav_config')
            .upsert({ project_key: key, sidebar_config: cfg, updated_by: window.__currentUserEmail || null }, { onConflict: 'project_key' });
        if (error) throw error;
        if (typeof LP_CACHE !== 'undefined' && LP_CACHE && LP_CACHE.set) LP_CACHE.set('appConfig', cfg);
        try { sessionStorage.setItem('launchpad_settings_sec', stUI.sec); sessionStorage.setItem('launchpad_skip_picker_once', key); } catch (e) { /* storage blocked */ }
        N.status = 'Saved. Reloading…';
        stRender();
        location.reload();
    } catch (e) {
        N.status = 'Not saved: ' + ((e && e.message) || 'try again');
        N.saving = false;
        stRender();
    }
}
function stModsHtml(admin) {
    const N = stUI.nav;
    if (!N.draft) return '<div class="lp-empty">Open a project to see its modules.</div>';
    const dis = admin ? '' : ' disabled';
    const bands = typeof PAGE_BANDS === 'object' ? PAGE_BANDS : {};
    const rows = ST_NAV_MODS.map(([k, view, label]) => `<label class="st-modrow"><input type="checkbox" data-stc="navMod" data-k="${k}" data-fk="mod-${k}"${N.draft.sidebar[k] ? ' checked' : ''}${dis}><span class="st-col" style="gap: 2px;"><b>${stEsc(label)}</b>${bands[view] ? `<span class="cap">${stEsc(bands[view].desc)}</span>` : ''}</span></label>`).join('');
    return stBanner('Choose which modules this project shows in the side menu. A module that’s off isn’t shown, linked to or counted anywhere else. Save reloads LaunchPad.')
        + `<section class="card" aria-labelledby="st-mods-h"><h2 id="st-mods-h" class="h2">Modules</h2><div class="st-mods">${rows}</div></section>`;
}
function stBridgeHtml(admin) {
    const N = stUI.nav;
    if (!N.draft) return '<div class="lp-empty">Open a project to see The Bridge settings.</div>';
    const dis = admin ? '' : ' disabled';
    const off = !N.draft.sidebar.bridge;
    return (off ? stBanner('The Bridge is off for this project (Project > Modules), so these features don’t show until it’s turned on.', 'warn') : '')
        + `<section class="card" aria-labelledby="st-br-h"><h2 id="st-br-h" class="h2">Features</h2>
        <p class="cap">Extra features inside The Bridge for this project. Each is off until an admin turns it on. Save reloads LaunchPad.</p>
        <div class="st-mods"><label class="st-modrow"><input type="checkbox" data-stc="navMilestones" data-fk="br-milestones"${N.draft.milestones ? ' checked' : ''}${dis}><span class="st-col" style="gap: 2px;"><b>Milestones</b><span class="cap">Adds a Milestones view next to Schedule. Set key dates such as FR1 and track the lines each one needs, counting back week by week.</span></span></label></div>
      </section>`;
}

// ---------- Tamper Seals settings (ARC-705) ----------
// The seal log's own settings editor (columns, status flow, status order,
// notifications), shown here in a settings-only copy of the component: it
// loads only launchpad_tamperseal_config, not the seal log, and saves the
// same way. The old tamper seal screen isn't opened.
function stTsHtml() {
    return `<section class="card" aria-label="Tamper Seals settings"><div id="st-ts-host"><div class="lp-empty">Loading the Tamper Seals settings…</div></div></section>`;
}
async function stTsAttach() {
    const host = document.getElementById('st-ts-host');
    const key = window.LP_CONFIG && LP_CONFIG.projectKey;
    if (!host || !key) return;
    if (!customElements.get('tamperseal-view')) {
        try { await import('./tamperseal-view.js'); } catch (e) { host.innerHTML = '<div class="lp-empty">The Tamper Seals settings couldn’t be loaded. Reload to try again.</div>'; return; }
        if (stUI.sec !== 'ts') return;
        return stTsAttach();
    }
    let el = stUI.tsEl;
    if (!el || el.getAttribute('project') !== key) {
        el = document.createElement('tamperseal-view');
        el.setAttribute('settings-only', '');
        el.setAttribute('project', key);
        if (LP_CONFIG.googleScriptUrl) el.setAttribute('script-url', LP_CONFIG.googleScriptUrl);
        if (window.userRole) el.setAttribute('role', window.userRole);
        if (window.__currentUserEmail) el.setAttribute('email', window.__currentUserEmail);
        el.supabaseClient = window.launchpadSupabaseClient;
        stUI.tsEl = el;
    }
    const cur = document.getElementById('st-ts-host');
    if (cur && el.parentNode !== cur) { cur.innerHTML = ''; cur.appendChild(el); }
}

// ---------- Equipment Status Tracker: phase setup & toggles (ARC-702) ----------
// Moved here from the old tracker's System config popup: each level's name
// and column headers (customHeaders), its Show Gate column / Show Support
// switches, the location header and the fallback colour. Saved into
// launchpad_equipment_tracker_config.config, keeping everything else there.
const ST_ESET_LEVELS = [
    ['l2', 'Level 2', 'L2', 'L2 Verification'], ['l3', 'Level 3', 'L3', 'L3 Functional'], ['l4', 'Level 4', 'L4', 'L4 Integrated'], ['iss', 'Issues', '', 'Issues']
];
const ST_ESET_HDRS = ['areaPrefix'].concat(...ST_ESET_LEVELS.map(([k]) => k === 'iss' ? ['issPhase', 'issStatus'] : [k + 'Phase', k + 'Gate', k + 'Status']));
const ST_ESET_SHOWS = ['showL2Gate', 'showL2Supp', 'showL3Gate', 'showL3Supp', 'showL4Gate', 'showL4Supp'];
const stEsetDirty = () => !!stUI.eset.draft && JSON.stringify(stUI.eset.draft) !== stUI.eset.base;
function stEsetDraft(cfg) {
    const h = (cfg && cfg.customHeaders) || {};
    const d = { h: {}, shows: {}, fallbackColor: /^#[0-9a-f]{6}$/i.test((cfg && cfg.fallbackColor) || '') ? cfg.fallbackColor : '#f5f5f5' };
    ST_ESET_HDRS.forEach(k => { d.h[k] = h[k] == null ? '' : String(h[k]); });
    ST_ESET_SHOWS.forEach(k => { d.shows[k] = !(cfg && cfg[k] === false); });
    return d;
}
async function stLoadEset(force) {
    const E = stUI.eset;
    const key = window.LP_CONFIG && LP_CONFIG.projectKey;
    if (!key || typeof _supabase === 'undefined' || E.loading || (E.key === key && E.loaded && !force)) return;
    E.loading = true; E.key = key; E.err = ''; E.status = '';
    stRender();
    try {
        const { data, error } = await _supabase.from('launchpad_equipment_tracker_config').select('config').eq('project_key', key).maybeSingle();
        if (error) throw error;
        E.draft = stEsetDraft(data && data.config);
        E.base = JSON.stringify(E.draft);
        E.loaded = true;
    } catch (e) {
        E.err = 'The tracker setup couldn’t be loaded: ' + ((e && e.message) || 'try again');
    } finally {
        E.loading = false;
        stRender();
    }
}
async function stSaveEset() {
    const E = stUI.eset;
    if (!stIsAdmin() || !E.draft || E.saving) return;
    const key = LP_CONFIG.projectKey;
    E.saving = true; E.status = 'Saving…';
    stRender();
    try {
        // Read the row again just before writing, so the status lists and
        // rules saved elsewhere are kept.
        const cur = await _supabase.from('launchpad_equipment_tracker_config').select('config').eq('project_key', key).maybeSingle();
        if (cur.error) throw cur.error;
        const config = Object.assign({}, (cur.data && cur.data.config) || {});
        const h = Object.assign({}, config.customHeaders || {});
        ST_ESET_HDRS.forEach(k => { h[k] = String(E.draft.h[k] || '').trim(); });
        config.customHeaders = h;
        ST_ESET_SHOWS.forEach(k => { config[k] = E.draft.shows[k] !== false; });
        config.fallbackColor = E.draft.fallbackColor;
        const { error } = await _supabase.from('launchpad_equipment_tracker_config')
            .upsert({ project_key: key, config, updated_by: window.__currentUserEmail || null }, { onConflict: 'project_key' });
        if (error) throw error;
        ST_ESET_HDRS.forEach(k => { E.draft.h[k] = h[k]; });
        E.base = JSON.stringify(E.draft);
        E.status = 'Saved';
        // The other places these show switches are read reload them.
        if (stUI.phase.key === key && !stPhaseDirty()) stUI.phase.key = null;
        if (typeof schedSetGroups === 'function' && schedReady.key === key) schedSetGroups(config);
        if (typeof eqUI === 'object' && eqUI && eqUI.key === key) eqUI.key = null;
    } catch (e) {
        E.status = 'Not saved: ' + ((e && e.message) || 'try again');
    } finally {
        E.saving = false;
        stRender();
    }
}
function stEsetHtml(admin) {
    const E = stUI.eset;
    if (E.err) return `<div class="lp-empty">${stEsc(E.err)}<div style="margin-top: 12px;"><button type="button" class="btn btn-outline" data-st="retry">Try again</button></div></div>`;
    if (!E.draft) return `<div class="lp-empty">${E.loading ? 'Loading the tracker setup…' : 'Open a project to see its tracker setup.'}</div>`;
    const dis = admin ? '' : ' disabled';
    const D = E.draft;
    const txt = (k, label, ph) => `<input class="input" type="text" aria-label="${stEsc(label)}" placeholder="${stEsc(ph)}" value="${stEsc(D.h[k])}" data-sti="eset" data-k="${k}" data-fk="eset-${k}"${dis}>`;
    const tog = (k, label) => `<label class="st-esettog"><input type="checkbox" data-stc="esetShow" data-k="${k}" data-fk="eset-${k}"${D.shows[k] !== false ? ' checked' : ''}${dis}><span>On</span><span class="lp-sr"> ${stEsc(label)}</span></label>`;
    const na = '<span class="cap" aria-hidden="true">—</span>';
    const head = ST_ESET_LEVELS.map(([, label]) => `<th scope="col">${label}</th>`).join('');
    const row = (label, cell) => `<tr><th scope="row">${label}</th>${ST_ESET_LEVELS.map(lv => `<td>${cell(lv)}</td>`).join('')}</tr>`;
    const off = ST_ESET_LEVELS.filter(([k, , L]) => L && D.shows['show' + L + 'Gate'] === false && D.shows['show' + L + 'Supp'] === false).map(([, label]) => label);
    return stBanner('The Equipment Status Tracker’s level names, column headers and switches, moved here from the tracker’s old System config. Blank uses the default shown in grey. The status lists are in Schedule > Open item rules & checklist types, and the tracker’s rules in Phase rules.')
        + `<section class="card" aria-labelledby="st-eset-h">
        <div class="st-col" style="gap: 4px;"><h2 id="st-eset-h" class="h2">Phase setup &amp; toggles</h2>
          <p class="cap">Name each level’s column group and its columns. Untick Show Gate column or Show Support to hide them; a level with both off is hidden. The Schedule’s Gate and Support checks use the same switches.</p></div>
        <div class="st-phtable st-esettable"><table>
          <thead><tr><td></td>${head}</tr></thead>
          <tbody>
            ${row('Group name', ([k, label, , ph]) => txt(k + 'Phase', label + ' group name', ph))}
            ${row('Gate column header', ([k, label, L]) => L ? txt(k + 'Gate', label + ' gate column header', L + ' Gate CL') : na)}
            ${row('Status column header', ([k, label, L]) => txt(k + 'Status', label + ' status column header', L ? 'Status' : 'Open Issues'))}
            ${row('Show Gate column', ([, label, L]) => L ? tog('show' + L + 'Gate', label + ' show Gate column') : na)}
            ${row('Show Support', ([, label, L]) => L ? tog('show' + L + 'Supp', label + ' show Support') : na)}
          </tbody></table></div>
        ${off.length ? `<p class="cap" role="status">Hidden in the tracker: ${stEsc(off.join(', '))}.</p>` : ''}
      </section>
      <section class="card" aria-labelledby="st-eset-g">
        <h2 id="st-eset-g" class="h2">General</h2>
        <div class="st-row st-esetgen">
          <label class="st-col"><span class="cap">Location header</span>${txt('areaPrefix', 'Location header', 'Location')}</label>
          <label class="st-col"><span class="cap">Fallback colour (a status no list or rule matches)</span><input type="color" class="st-esetcolor" aria-label="Fallback colour" value="${stEsc(D.fallbackColor)}" data-stc="esetColor" data-fk="eset-fallback"${dis}></label>
        </div>
      </section>`;
}

// ---------- Equipment Status Tracker status source (ARC-692) ----------
async function stLoadEqSource(key) {
    const C = stUI.esrc;
    C.key = key; C.msg = ''; C.colMissing = false; C.failed = false; C.syncedAt = null; C.builtBy = '';
    const one = (t, col) => Promise.resolve(_supabase.from(t).select(col).eq('project_key', key).maybeSingle()).catch(e => ({ error: e }));
    const [s, d] = await Promise.all([one('launchpad_schedule_config', 'equipment_source'), one('launchpad_equipment_tracker_data', 'engine_synced_at, engine_built_by')]);
    if (C.key !== key) return;
    if (s.error) { C.colMissing = s.error.code === '42703'; C.failed = !C.colMissing; C.value = 'live'; }
    else C.value = s.data && s.data.equipment_source === 'engine' ? 'engine' : 'live';
    if (!d.error && d.data) { C.syncedAt = d.data.engine_synced_at || null; C.builtBy = d.data.engine_built_by || ''; }
    stRender();
}

async function stSetEqSource(v) {
    const C = stUI.esrc;
    const key = window.LP_CONFIG && LP_CONFIG.projectKey;
    if (!stIsAdmin() || C.saving || C.colMissing || C.failed || !key || (v !== 'live' && v !== 'engine') || v === C.value) return;
    C.saving = true; C.msg = 'Saving…';
    stRender();
    try {
        const { error } = await _supabase.from('launchpad_schedule_config')
            .upsert({ project_key: key, equipment_source: v, updated_by: window.__currentUserEmail || null }, { onConflict: 'project_key' });
        if (error) {
            if (error.code === '42703') { C.colMissing = true; C.msg = ''; }
            else C.msg = 'Not saved: ' + (error.message || 'try again');
            return;
        }
        C.value = v;
        C.msg = v === 'engine'
            ? (C.syncedAt ? 'Saved. The Equipment Status Tracker now shows the engine\'s output.' : 'Saved. The engine\'s output is fetched from the next sync (within 30 minutes); until then the tracker shows the Sheet\'s own data.')
            : 'Saved. The Equipment Status Tracker is back on the Sheet\'s own data.';
        if (typeof eqUI !== 'undefined' && eqUI.key === key && typeof eqLoad === 'function') eqLoad(true);
    } catch (e) {
        C.msg = 'Not saved: ' + ((e && e.message) || 'try again');
    } finally {
        C.saving = false;
        stRender();
    }
}

function stEqSourceHtml(admin) {
    const C = stUI.esrc;
    const dis = !admin || C.colMissing || C.failed || C.saving ? ' disabled' : '';
    const opt = (v, title, text) => `<label class="st-srcopt${C.value === v ? ' on' : ''}"><input type="radio" name="st-esrc" value="${v}" data-stc="esource" data-fk="esrc-${v}"${C.value === v ? ' checked' : ''}${dis}><span class="st-col" style="gap: 2px;"><b>${title}</b><span class="cap">${text}</span></span></label>`;
    const when = C.syncedAt ? new Date(C.syncedAt).toLocaleString() : '';
    return `<section class="card" aria-labelledby="st-esrc-h">
        <div class="st-col" style="gap: 4px;"><h2 id="st-esrc-h" class="h2">Status source</h2>
          <p class="cap">Which data the Equipment Status Tracker shows: the checklists, issues and each level's Overall Status. Keep this on <b>Live</b> until the engine is set up and checked for this project; you can switch back at any time.</p></div>
        ${C.colMissing ? stBanner('This can\'t be switched yet: run <code>sync/equipment_engine_data.sql</code> in Supabase once. Until then the tracker stays on Live.', 'warn') : ''}
        ${C.failed ? stBanner('The current setting couldn\'t be read, so it can\'t be changed now. The tracker stays on Live. Reload to try again.', 'warn') : ''}
        <div class="st-srcopts" role="radiogroup" aria-label="Equipment Status Tracker status source">
          ${opt('live', 'Live: the Sheet (current)', 'The tracker data the project\'s Google Sheet builds with its own scripts and Phase Rules tab, as now.')}
          ${opt('engine', 'Engine: central engine output', 'The tracker data the central engine builds for the site: each level\'s Overall Status from the phase rules below for a level that has them, else from the Sheet\'s Phase Rules tab. Until it has synced, the Sheet\'s own data is shown.')}
        </div>
        ${C.msg ? `<p class="cap${/^Not saved/.test(C.msg) ? ' st-err' : ''}" role="status">${stEsc(C.msg)}</p>` : ''}
        <div class="st-col" style="gap: 4px;"><span class="cap"><b>Before switching to Engine</b></span>
          <ul class="st-checks">
            <li class="unk"><span aria-hidden="true">•</span> The site is in <b>shadow</b> or <b>live</b> mode on the Engine Sheet's Sites tab, and the engine has run for it</li>
            <li class="unk"><span aria-hidden="true">•</span> <code>SiteReader.gs</code> is in the site's Apps Script with the <code>lpEngineServe_</code> line at the top of <code>doGet</code>, and the web app is redeployed (engine README, step 5.2 and 5.4)</li>
            <li class="${C.syncedAt ? 'ok' : 'unk'}"><span aria-hidden="true">${C.syncedAt ? '✓' : '•'}</span> ${C.syncedAt ? `Engine output synced ${stEsc(when)}${C.builtBy ? ' (' + stEsc(C.builtBy) + ')' : ''}` : 'Engine output synced to LaunchPad: the sync fetches it only once this is set to Engine, within 30 minutes'}</li>
          </ul></div>
      </section>`;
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
          ${opt('live', 'Live: open item rules (current)', 'LaunchPad\'s open item rules (Settings > Schedule > Phase rules) mark each line, as now.')}
          ${opt('engine', 'Engine: central engine status', 'The status the central engine works out for each line (from the open item rules here for each level that has them, else the Sheet\'s Phase Rules LP tab), synced from the project\'s Google Sheet (LP_Data) every 30 minutes, shows in the Status column and marks the line. "L2 Open: …" and other red statuses are open. Until the first sync, lines show their saved status.')}
        </div>
        ${C.msg ? `<p class="cap${/^Not saved/.test(C.msg) ? ' st-err' : ''}" role="status">${stEsc(C.msg)}</p>` : ''}
        <div class="st-col" style="gap: 4px;"><span class="cap"><b>Before switching to Engine</b></span>
          <ul class="st-checks">
            ${tick(P.draft ? P.source === 'saved' : null, 'Status lists saved in LaunchPad (the groups below)')}
            ${tick(C.hasRules, 'Phase rules saved in LaunchPad earlier; if none, the engine uses the Sheet\'s Phase Rules LP tab', true)}
            ${tick(C.hasDur, 'Durations saved in LaunchPad (Settings > Schedule > Durations)', true)}
            <li class="unk"><span aria-hidden="true">•</span> The site is set to <b>live</b> on the Engine Sheet's Sites tab, and its shadow run matched (see the engine README)</li>
            <li class="unk"><span aria-hidden="true">•</span> The site's script has <b>SiteReader.gs</b> (with getLpStatus) and is redeployed, and <code>sync/lp_status.sql</code> has been run</li>
            ${schedReady.engine && schedReady.sheetKey === (window.LP_CONFIG && LP_CONFIG.projectKey) ? `<li class="${schedReady.sheet && schedReady.sheet.size ? 'ok' : 'unk'}"><span aria-hidden="true">${schedReady.sheet && schedReady.sheet.size ? '✓' : '?'}</span> ${schedReady.sheet && schedReady.sheet.size ? `Synced from the Sheet: ${schedReady.sheet.size} LP_Data rows${schedReady.sheetSyncedAt ? ', ' + stEsc(new Date(schedReady.sheetSyncedAt).toLocaleString()) : ''}` : 'Not synced from the Sheet yet (the sync runs every 30 minutes)'}</li>` : ''}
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
        const colorKey = { openStatuses: 'checklist', closedStatuses: 'checklist', cxCompleteStatuses: 'checklist', issueOpenStatuses: 'issueStatus', issueClosedStatuses: 'issueStatus', gatingIssues: 'issuePriority', nonGatingIssues: 'issuePriority', testOpenStatuses: 'testStatus', testClosedStatuses: 'testStatus' };
        Object.keys(colorKey).forEach(k => (config[k] || []).forEach(x => { const c = (P.draft.colors || {})[colorKey[k] + '|' + schedLow(x.name)]; if (c) x.color = c; }));
        config.checklistTypeGroups = stTypesClean(P.draft.types);
        config.testTypeKeywords = stTestKeysClean(P.draft.testKeys);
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
        if (stUI.eset.key === key && !stEsetDirty()) stUI.eset.key = null; // the tracker setup reloads its switches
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
        // With the CxAlloy Settings tab (ARC-759): its names, in its order,
        // plus any older name still in a group (marked) until Collect settings.
        const cxl = stCxList(part);
        (cxl || []).forEach(o => add(o.name));
        if (!cxl) Object.keys(seen).sort((a, b) => a.localeCompare(b)).forEach(add);
        SCHED_GROUPS[part].forEach(([k]) => (g[k] || []).forEach(add));
        if (!cxl) (P.added[part] || []).forEach(add);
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
            const cxHit = stCxHit(part, v);
            const notCx = stCxList(part) && !cxHit ? ' <span class="cap" title="Not in the API Sheet’s CxAlloy Settings tab">(not in CxAlloy settings)</span>' : '';
            return `<tr><th scope="row"><span class="st-sw" style="background: ${stEsc(col)};" aria-hidden="true"></span>${stEsc(v)}${notCx}</th><td class="cap">${n ? seen[n] : '<span title="Not in the CxAlloy data right now">0</span>'}</td>
              <td><select class="sel" aria-label="Group for ${stEsc(v)}" data-stc="phase" data-p="${part}" data-v="${stEsc(v)}" data-fk="ph-${part}-${i}"${dis}>
                ${SCHED_GROUPS[part].map(([k, label]) => `<option value="${k}"${cur === k ? ' selected' : ''}>${stEsc(label)}</option>`).join('')}
                <option value=""${cur ? '' : ' selected'}>${stEsc(noneLabel)}</option></select></td>
              <td><input type="color" class="st-color" aria-label="Colour for ${stEsc(v)}" value="${stEsc(/^#[0-9a-f]{6}$/i.test(col) ? col : '#e0e0e0')}" data-stc="phcolor" data-p="${part}" data-v="${stEsc(v)}" data-fk="pc-${part}-${i}"${dis || (cxHit && cxHit.color ? ' disabled title="Set in CxAlloy (API Sheet, CxAlloy Settings tab)"' : '')}></td></tr>`;
        }).join('');
        // A list from the CxAlloy Settings tab is complete: names are added in CxAlloy.
        const addRow = admin && !stCxList(part) ? `<div class="st-row"><input class="input st-typein" type="text" aria-label="Add a ${stEsc(colName.toLowerCase())}" placeholder="Add a ${stEsc(colName.toLowerCase())} not in the data yet" value="${stEsc(P.newVal[part] || '')}" data-sti="phaseNew" data-p="${part}" data-fk="phnew-${part}"><button type="button" class="btn btn-outline" data-st="phaseAdd" data-p="${part}" data-fk="phadd-${part}">Add</button></div>` : '';
        return `<section class="card" aria-labelledby="${id}-h">
            <div class="st-col" style="gap: 4px;"><h2 id="${id}-h" class="h2">${stEsc(title)}</h2><p class="cap">${stEsc(hint)}</p></div>
            ${summary}
            <div class="st-phtable"><table><thead><tr><th scope="col">${stEsc(colName)}</th><th scope="col">In CxAlloy</th><th scope="col">Group</th><th scope="col">Colour</th></tr></thead><tbody>${rows || `<tr><td colspan="4" class="cap">Nothing here yet.</td></tr>`}</tbody></table></div>
            ${addRow}
          </section>`;
    }).join('');
    const colorsRow = stCxRowHtml(admin);
    return notes + srcCard + colorsRow + cards + stTypesHtml(admin) + stTestKeysHtml(admin);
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
    const fix = t => t.map(a => Object.assign({}, a, { branches: a.branches.map(b => b.conds && b.conds.length ? Object.assign({}, b, { cond: b.conds[0] }) : b) }));
    // The tracker's rules (ARC-691) are saved with the Schedule's.
    const cfg = { version: 2, tree: fix(S.draft.tree), est: { tree: fix(S.draft.est.tree) }, types: S.draft.types, status: S.draft.status };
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

// ---------- Copy phase rules from another project (ARC-755) ----------
// Read only on the other project: its launchpad_schedule_config row is read,
// and the picked activities (Schedule) or levels (Equipment Status Tracker)
// go into this project's draft. Nothing is written until Save.
const stCopyOn = () => {
    const C = stUI.copy;
    return C.open && C.est === stEstScope() && C.key === (window.LP_CONFIG && LP_CONFIG.projectKey);
};
// One of this editor's activities / levels, copied with new ids.
function stCopyAct(a) {
    const x = stClone(a);
    x.id = schedNid('ac');
    (x.branches || []).forEach(b => {
        b.id = schedNid('br');
        (b.conds || []).forEach(c => { c.id = schedNid('cd'); });
        (b.leaves || []).forEach(l => { l.id = schedNid('lf'); });
    });
    return x;
}

async function stCopyOpen() {
    const C = stUI.copy;
    const key = window.LP_CONFIG && LP_CONFIG.projectKey;
    if (!stIsAdmin() || !key || typeof _supabase === 'undefined') return;
    Object.assign(C, { open: true, est: stEstScope(), key, from: '', src: null, pick: {}, err: '' });
    if (C.projects && C.projectsFor === key) { stRender(); return; }
    C.loading = true; C.projects = null;
    stRender();
    try {
        // The projects this person is a member of, as the project picker lists them.
        const email = (localStorage.getItem('launchpad_email') || '').toLowerCase();
        const { data: mem, error } = await _supabase.from('launchpad_memberships').select('project_key').eq('email', email);
        if (error) throw error;
        const keys = [...new Set((mem || []).map(m => m.project_key))].filter(k => k && k !== key);
        let list = [];
        if (keys.length) {
            const { data: pr, error: e2 } = await _supabase.from('launchpad_projects').select('project_key, project_name').in('project_key', keys);
            if (e2) throw e2;
            list = (pr || []).map(p => ({ key: p.project_key, name: p.project_name || '' }));
        }
        list.sort((x, y) => x.key.localeCompare(y.key));
        C.projects = list; C.projectsFor = key;
    } catch (e) {
        console.warn('Projects to copy from could not be loaded', e);
        C.err = 'Your other projects could not be loaded. Check your connection and try again.';
    } finally {
        C.loading = false;
        stRender();
    }
}

async function stCopyFrom(fromKey) {
    const C = stUI.copy;
    C.from = fromKey; C.src = null; C.pick = {}; C.err = '';
    if (!fromKey) { stRender(); return; }
    C.srcLoading = true;
    stRender();
    try {
        const { data, error } = await _supabase.from('launchpad_schedule_config').select('readiness_rules').eq('project_key', fromKey).maybeSingle();
        if (error) throw error;
        if (C.from !== fromKey) return; // another project was picked meanwhile
        const c = schedRulesToV2((data && data.readiness_rules) || {});
        C.src = C.est ? c.est.tree.filter(a => ST_EST_LEVELS.some(n => schedLow(n) === schedLow(a.name))) : c.tree;
        C.src.forEach((a, i) => { C.pick[i] = true; });
    } catch (e) {
        console.warn('Phase rules to copy could not be loaded', e);
        if (C.from === fromKey) C.err = 'That project\'s phase rules could not be loaded. Check your connection and try again.';
    } finally {
        if (C.from === fromKey) { C.srcLoading = false; stRender(); }
    }
}

function stCopyApply() {
    const C = stUI.copy, S = stUI.sched;
    if (!stIsAdmin() || !S.draft || !C.src || !stCopyOn()) return;
    const picked = C.src.filter((a, i) => C.pick[i]);
    if (!picked.length) return;
    const has = new Set(stTree(S.draft).map(a => schedLow(a.name)));
    const over = picked.filter(a => has.has(schedLow(a.name))).map(a => a.name);
    if (over.length && !window.confirm('Replace this project\'s rules for ' + over.join(', ') + ' with ' + C.from + '\'s? Nothing is saved until you press Save.')) return;
    const copied = picked.map(stCopyAct);
    const word = C.est ? (copied.length === 1 ? 'level' : 'levels') : (copied.length === 1 ? 'activity' : 'activities');
    stMut(d => {
        const T = C.est ? d.est.tree : d.tree;
        copied.forEach(x => {
            const i = T.findIndex(a => schedLow(a.name) === schedLow(x.name));
            if (i >= 0) T[i] = x; else T.push(x);
        });
        if (C.est) T.sort((x, y) => ST_EST_LEVELS.indexOf(x.name) - ST_EST_LEVELS.indexOf(y.name));
    }, 'Copied ' + copied.length + ' ' + word + ' from ' + C.from + '. Press Save to keep ' + (copied.length === 1 ? 'it.' : 'them.'));
    S.open = Object.assign({}, S.open, ...copied.map(x => ({ [x.id]: true })));
    C.open = false;
    stRender();
}

function stCopyPanel() {
    const C = stUI.copy, S = stUI.sched;
    if (!stCopyOn()) return '';
    const est = C.est;
    let body = '';
    if (C.loading) body = '<p class="cap">Loading your projects…</p>';
    else if (C.err && !C.projects) body = `<p class="cap st-cperr">${stEsc(C.err)}</p>`;
    else if (C.projects && !C.projects.length) body = '<p class="cap">You aren\'t a member of any other project to copy from.</p>';
    else if (C.projects) {
        const sel = `<div class="st-row"><label class="cap" for="st-cp-proj">Copy from</label>
          <select id="st-cp-proj" class="sel st-cpsel" data-stc="cpProj" data-fk="cpProj"><option value="">Pick one of your projects…</option>${C.projects.map(p => `<option value="${stEsc(p.key)}"${p.key === C.from ? ' selected' : ''}>${stEsc(p.key + (p.name ? ' · ' + p.name : ''))}</option>`).join('')}</select></div>`;
        let list = '';
        if (C.srcLoading) list = '<p class="cap">Loading its phase rules…</p>';
        else if (C.err) list = `<p class="cap st-cperr">${stEsc(C.err)}</p>`;
        else if (C.src && !C.src.length) list = `<p class="cap">${stEsc(C.from)} has no ${est ? 'Equipment Status Tracker phase rules for Level 2, 3 or 4' : 'Schedule phase rules'} yet.</p>`;
        else if (C.src) {
            const has = new Set(stTree(S.draft).map(a => schedLow(a.name)));
            const acts = new Set(((window.dropdownData && window.dropdownData.col3) || []).map(schedLow));
            const n = C.src.filter((a, i) => C.pick[i]).length;
            const all = n === C.src.length;
            list = `<p class="cap">Pick the ${est ? 'levels' : 'activities'} to copy. One this project already has rules for is replaced; the others are added. Checklist types and status groups stay this project's own. Nothing is saved until you press Save.</p>
              <div class="st-cplist" role="group" aria-label="${est ? 'Levels' : 'Activities'} in ${stEsc(C.from)}">${C.src.map((a, i) => {
                const nb = (a.branches || []).length;
                const tags = [has.has(schedLow(a.name)) ? 'replaces this project\'s rules' : 'new here']
                    .concat(!est && acts.size && !acts.has(schedLow(a.name)) ? ['not in this project\'s Activities list'] : []);
                return `<label class="st-modrow"><input type="checkbox" data-stc="cpPick" data-i="${i}" data-fk="cp-${i}"${C.pick[i] ? ' checked' : ''}><span class="st-col" style="gap: 2px;"><b>${stEsc(a.name)}</b><span class="cap">${nb} ${nb === 1 ? 'branch' : 'branches'} · ${stEsc(tags.join(' · '))}</span></span></label>`;
              }).join('')}</div>
              <div class="st-row">
                <button type="button" class="btn btn-primary" data-st="cpApply" data-fk="cpApply"${n ? '' : ' disabled'}>Copy ${n} selected</button>
                <button type="button" class="btn btn-outline" data-st="cpAll" data-fk="cpAll">${all ? 'Select none' : 'Select all'}</button>
              </div>`;
        }
        body = sel + list;
    }
    return `<div class="st-copy" role="region" aria-label="Copy phase rules from another project">
        <div class="st-row st-between"><b>Copy from another project</b><button type="button" class="btn btn-outline" data-st="cpClose" data-fk="cpClose">Cancel</button></div>
        ${body}
      </div>`;
}

// ---------- Equipment Status Tracker phase rules (ARC-691) ----------
// Copy the Schedule's phase rules for Level 2 / 3 / 4 into the tracker's
// (the draft; Save keeps them). A Schedule activity counts for a level when
// it is named "Level 2" ..., else when its name says the level ("L2 ...").
// Copies get new ids; a Phase status condition that reads another copied
// activity is pointed at that level's name.
function stEstCopy() {
    const S = stUI.sched;
    if (!stIsAdmin() || !S.draft) return;
    const src = S.draft.tree, est = S.draft.est.tree;
    const pick = name => src.find(a => schedLow(a.name) === schedLow(name))
        || src.find(a => schedLevelOf({ name: a.name }) === name.slice(-1));
    const found = ST_EST_LEVELS.map(n => [n, pick(n)]).filter(x => x[1]);
    if (!found.length) { S.status = 'The Schedule has no phase rules for Level 2, 3 or 4 to copy'; stRender(); return; }
    const names = found.map(x => x[0]);
    const over = est.filter(a => names.some(n => schedLow(n) === schedLow(a.name))).map(a => a.name);
    if (over.length && !window.confirm('Replace the tracker\'s rules for ' + over.join(', ') + ' with the Schedule\'s? Nothing is saved until you press Save.')) return;
    // The Schedule activity names copied -> the level name they become.
    const rename = new Map(found.map(([n, a]) => [schedLow(a.name), n]));
    const copied = found.map(([n, a]) => {
        const x = stClone(a);
        x.id = schedNid('ac');
        x.name = n;
        x.branches.forEach(b => {
            b.id = schedNid('br');
            (b.conds || []).forEach(c => { c.id = schedNid('cd'); if (c.item === 'phase' && rename.has(schedLow(c.phase))) c.phase = rename.get(schedLow(c.phase)); });
        });
        return x;
    });
    stMut(d => {
        const keep = d.est.tree.filter(a => !names.some(n => schedLow(n) === schedLow(a.name)));
        d.est.tree = keep.concat(copied).sort((x, y) => ST_EST_LEVELS.indexOf(x.name) - ST_EST_LEVELS.indexOf(y.name));
    }, 'Copied ' + names.join(', ') + ' from the Schedule. Press Save to keep them.');
    S.open = Object.assign({}, S.open, ...copied.map(x => ({ [x.id]: true })));
    stRender();
}

// The preview: a real asset's L2 / L3 / L4 result under the tracker's rules
// (unsaved changes included), and the Sheet's status for a level with none.
function stEstPreview() {
    const S = stUI.sched, E = stUI.eq;
    const T = S.draft.est.tree;
    const by = schedReady.byNorm || new Map();
    const has = r => by.has(schedNorm(r.Asset));
    const assets = (E.rows || []).filter(r => r && r.Asset).slice().sort((x, y) => has(y) - has(x)).slice(0, 8);
    const out = { est: true, assets, hitIds: new Map(), levels: [] };
    if (!assets.length) { out.none = true; return out; }
    if (E.pv >= assets.length) E.pv = 0;
    const row = out.row = assets[E.pv];
    const rec = by.get(schedNorm(row.Asset)) || null;
    const known = !!rec || !!(schedReady.seals && schedReady.seals.has(schedNorm(row.Asset)));
    out.levels = ST_EST_LEVELS.map((name, i) => {
        const ph = 'L' + (i + 2);
        const act = T.find(a => schedLow(a.name) === schedLow(name)) || null;
        const sheet = String(row[ph + ' Overall Status'] || '').trim();
        if (!act) return { ph, name, act, sheet };
        if (!known) return { ph, name, act, sheet, noMatch: true };
        schedPhaseCfg = { tree: T };
        let res;
        try { res = schedLineResult(act, rec, row.Asset); } finally { schedPhaseCfg = null; }
        const hits = [];
        res.hits.forEach(h => h.list.forEach(x => hits.push({ text: stHitText(h.leaf.item, x), warn: h.warn, info: h.info })));
        if (res.branch) out.hitIds.set(res.branch.id, hits.length);
        return { ph, name, act, sheet, res, hits, branch: res.branch };
    });
    return out;
}
// A level's result as the engine words it (Engine.gs buildReadiness_), short.
function stEstWord(l) {
    const r = l.res;
    if (!r || !r.branch) return 'No Rule Matched / N/A';
    const p = l.ph + ' ';
    if (r.out === 'complete') return p + 'Completed';
    if (r.out === 'text') return r.text || 'No Rule Matched / N/A';
    if (r.out === 'open') return p + 'Open' + (r.items.length ? ': ' + r.items.join('; ') : '');
    if (r.out === 'warn') return p + 'Ready - Warning' + (r.warnings.length ? ': ' + r.warnings.join('; ') : '');
    if (r.out === 'info') return p + 'Ready' + (r.info.length ? ': ' + r.info.join('; ') : '');
    return p + 'Ready';
}

// ---------- Nav actions (existing screens) ----------
function stNavBtn(view) {
    return document.querySelector(`#sidebar .nav-item[onclick*="switchMainView('${view}'"]`);
}

async function stOpenModule(view) {
    const btn = stNavBtn(view);
    if (btn) btn.click();
    if (typeof ensureViewMounted === 'function') { try { await ensureViewMounted(view); } catch (e) { /* the module shows its own error */ } }
    await new Promise(r => setTimeout(r, 60));
    if (view === 'schedule') lpOpenSettings('gen'); // ARC-705: not the old popup
    else if (view === 'equipment') lpOpenSettings('eqset'); // ARC-702: not the old tracker
    else if (view === 'tamperseals') lpOpenSettings('ts'); // ARC-705: not the old seal screen
    else if (view === 'powerflow') {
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
    } else if (a === 'dropdowns') stGo('dd');
    else if (a === 'modules') stGo('mods');
    else if (a === 'mod:equipment') stGo('eqset');
    else if (a.startsWith('mod:')) stOpenModule(a.slice(4));
}

function stGo(sec) {
    sec = stSecAlias(sec);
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
        case 'setupSave': stSetupSave(); break;
        case 'setupDiscard': stSetupFill(true); stUI.setupStatus = 'Changes discarded'; stRender(); break;
        case 'setupWidths': stSetupWidths(); break;
        case 'nav': stAction(t.dataset.v); break;
        case 'save': stUI.sec === 'phase' ? stSavePhase() : stUI.sec === 'dur' ? stSaveDur() : stUI.sec === 'eqset' ? stSaveEset() : (stUI.sec === 'mods' || stUI.sec === 'bridge') ? stSaveNav() : stSave(); break;
        case 'discard': (stUI.sec === 'mods' || stUI.sec === 'bridge') ? (stUI.nav.draft = JSON.parse(stUI.nav.base), stUI.nav.status = 'Changes discarded', stRender()) : stUI.sec === 'phase' ? stDiscardPhase() : stUI.sec === 'dur' ? stDiscardDur() : stUI.sec === 'eqset' ? (stUI.eset.draft = JSON.parse(stUI.eset.base), stUI.eset.status = 'Changes discarded', stRender()) : stDiscard(); break;
        case 'retry': stUI.sec === 'eqset' ? stLoadEset(true) : stUI.sec === 'eq' ? (stLoadSched(true), stLoadEq(true)) : stUI.sec === 'phase' ? stLoadPhase(true) : stUI.sec === 'dur' ? stLoadDur(true) : stLoadSched(true); break;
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
        case 'tkAdd': {
            const P = stUI.phase, k = t.dataset.k;
            if (!stIsAdmin() || !P.draft || !ST_TEST_KEYS.some(x => x[0] === k)) return;
            const v = String(P.newVal['tk-' + k] || '').trim();
            if (!v) return;
            P.newVal['tk-' + k] = '';
            P.draft.testKeys = P.draft.testKeys || stTestKeysClean(null);
            if (!P.draft.testKeys[k].some(x => schedLow(x) === schedLow(v))) P.draft.testKeys[k].push(v);
            P.status = '';
            stRender();
            break;
        }
        case 'tkDel': {
            const P = stUI.phase, k = t.dataset.k;
            if (!stIsAdmin() || !P.draft || !P.draft.testKeys || !P.draft.testKeys[k]) return;
            P.draft.testKeys[k] = P.draft.testKeys[k].filter(x => schedLow(x) !== schedLow(t.dataset.v));
            P.status = '';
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
        case 'cxRefresh': stCxRefresh(); break;
        case 'cxCollect': stCxCollect(); break;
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
        case 'toggle': { const id = stTree(S.draft)[a].id; S.open = Object.assign({}, S.open, { [id]: !S.open[id] }); stRender(); break; }
        case 'expandAll': { const all = stTree(S.draft).length && stTree(S.draft).every(x => S.open[x.id]); const o = {}; stTree(S.draft).forEach(x => { o[x.id] = !all; }); S.open = o; stRender(); break; }
        case 'delAct': { const n = stTree(S.draft)[a].name; stMut(d => { stTree(d).splice(a, 1); }, 'Removed ' + n); break; }
        case 'addAct': {
            const v = S.newAct;
            if (!v || stTree(S.draft).some(x => schedLow(x.name) === schedLow(v))) return;
            const id = schedNid('ac');
            S.newAct = '';
            S.open = Object.assign({}, S.open, { [id]: true });
            stMut(d => { stTree(d).push({ id, name: v, branches: [{ id: schedNid('br'), kind: 'if', field: '', op: 'is', value: '', conds: [stNewCond(v)], out: 'open' }, { id: schedNid('br'), kind: 'else', field: '', op: 'is', value: '', conds: [], out: 'ready' }] }); }, 'Added ' + v);
            break;
        }
        case 'addIf': stMut(d => {
            const bs = stTree(d)[a].branches;
            const at = bs.findIndex(x => x.kind === 'else' || x.kind === 'always');
            const nb = { id: schedNid('br'), kind: 'if', field: '', op: 'is', value: '', conds: [stNewCond(stTree(d)[a].name)], out: 'open' };
            if (at >= 0 && bs[at].kind === 'always') bs[at].kind = 'else';
            if (at >= 0) bs.splice(at, 0, nb); else bs.push(nb);
        }, 'Branch added'); break;
        case 'addElse': stMut(d => { const bs = stTree(d)[a].branches; bs.push({ id: schedNid('br'), kind: bs.length ? 'else' : 'always', field: '', op: 'is', value: '', conds: [], out: 'ready' }); }, 'Branch added'); break;
        case 'delBr': stMut(d => {
            const bs = stTree(d)[a].branches;
            bs.splice(b, 1);
            if (bs.length === 1 && bs[0].kind === 'else') bs[0].kind = 'always';
        }, 'Branch removed'); break;
        // Move an IF branch up or down (ARC-718): branches are tested in
        // order, and the first that holds sets the line's result.
        case 'mvBr': {
            const dir = +t.dataset.dir;
            stMut(d => {
                const bs = stTree(d)[a].branches, to = b + dir;
                if (!bs[b] || !bs[to] || bs[b].kind !== 'if' || bs[to].kind !== 'if') return;
                [bs[b], bs[to]] = [bs[to], bs[b]];
            }, dir < 0 ? 'Branch moved up' : 'Branch moved down');
            break;
        }
        case 'condNew': stMut(d => { const x = stTree(d)[a].branches[b]; x.conds = [stNewCond(stTree(d)[a].name)]; x.field = ''; x.value = ''; }); break;
        case 'addCond': stMut(d => { const x = stTree(d)[a].branches[b]; x.conds.push(Object.assign(stNewCond(stTree(d)[a].name), { join: 'and' })); }); break;
        case 'delCond': stMut(d => { const x = stTree(d)[a].branches[b]; if (x.conds.length > 1) { x.conds.splice(+t.dataset.c, 1); x.conds[0].join = 'and'; } }); break;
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
        case 'eqSheet': stUI.eq.sheetOpen = !stUI.eq.sheetOpen; stRender(); break;
        case 'estCopy': stEstCopy(); break;
        case 'cpOpen': stCopyOpen(); break;
        case 'cpClose': stUI.copy.open = false; stRender(); break;
        case 'cpApply': stCopyApply(); break;
        case 'cpAll': {
            const C = stUI.copy;
            if (!C.src) break;
            const all = C.src.every((x, i) => C.pick[i]);
            C.pick = {};
            if (!all) C.src.forEach((x, i) => { C.pick[i] = true; });
            stRender();
            break;
        }
    }
}

function stOnChange(e) {
    const t = e.target.closest('[data-stc]');
    if (!t) return;
    const S = stUI.sched;
    const a = +t.dataset.a, b = +t.dataset.b, l = +t.dataset.l;
    const v = t.value;
    // A check: one at the end of a branch, or an IF's own check (data-l="c").
    const chk = d => stTree(d)[a].branches[b].conds[+String(t.dataset.l || '').replace(/^c/, '')];
    switch (t.dataset.stc) {
        case 'navMod': if (stIsAdmin() && stUI.nav.draft) { stUI.nav.draft.sidebar[t.dataset.k] = t.checked; stUI.nav.status = ''; stRender(); } return;
        case 'navMilestones': if (stIsAdmin() && stUI.nav.draft) { stUI.nav.draft.milestones = t.checked; stUI.nav.status = ''; stRender(); } return;
        case 'esetShow': if (stIsAdmin() && stUI.eset.draft) { stUI.eset.draft.shows[t.dataset.k] = t.checked; stUI.eset.status = ''; stRender(); } return;
        case 'esetColor': if (stIsAdmin() && stUI.eset.draft) { stUI.eset.draft.fallbackColor = v; stUI.eset.status = ''; stRender(); } return;
        case 'navsel':
            if (v.startsWith('sec:')) stGo(v.slice(4));
            else { stAction(v); t.value = 'sec:' + stUI.sec; }
            break;
        case 'newAct': S.newAct = v; stRender(); break;
        case 'cpProj': stCopyFrom(v); break;
        case 'cpPick': stUI.copy.pick = Object.assign({}, stUI.copy.pick, { [t.dataset.i]: t.checked }); stRender(); break;
        case 'phase': stMovePhase(t.dataset.p, t.dataset.v, v); break;
        case 'ctgroup': stMoveType(t.dataset.v, v); break;
        case 'phshow': if (stIsAdmin() && stUI.phase.draft) { stUI.phase.draft.shows[t.dataset.k] = t.checked; stUI.phase.status = ''; stRender(); } break;
        case 'phcolor': if (stIsAdmin() && stUI.phase.draft) { stUI.phase.draft.colors[t.dataset.p + '|' + schedLow(t.dataset.v)] = v; stUI.phase.status = ''; stRender(); } break;
        case 'source': stSetSource(v); break;
        case 'esource': stSetEqSource(v); break;
        // any / no / none exist (ARC-710: checklists and tests only).
        case 'cop': stMut(d => { const x = chk(d); if (x) x.op = schedCondOp(Object.assign({}, x, { op: v })); }); break;
        case 'clist': stMut(d => { const x = chk(d); if (x) { if (t.checked) delete x.list; else x.list = false; } }); break;
        case 'cjoin': stMut(d => { const x = chk(d); if (x) x.join = SCHED_JOINS[v] ? v : 'and'; }); break;
        case 'kind': stMut(d => {
            const x = chk(d);
            x.item = ST_KIND_KEY[v]; x.state = ST_STATES[x.item][0]; x.states = [x.state];
            // Level 4 is tests, Levels 2 and 3 checklists (ARC-698).
            if (x.item === 'test') { x.level = x.level === 'L3' ? 'L3' : 'L4'; x.ctype = x.ctype === SCHED_GATE_TYPE || x.ctype === SCHED_SUPPORT_TYPE ? x.ctype : 'Any type'; delete x.sev; }
            if (x.item === 'issue') { x.sev = ST_KIND_SEV[v] || 'Gating'; delete x.level; delete x.ctype; }
            if (x.item === 'seal') { delete x.level; delete x.ctype; delete x.sev; }
            // Phase status (ARC-682): decides, isn't listed by default.
            if (x.item === 'phase') { x.phase = x.phase || stPrevPhase(stTree(d), stTree(d)[a].name); x.list = false; delete x.level; delete x.ctype; delete x.sev; }
            else delete x.phase;
            if (x.item === 'checklist') { x.ctype = x.ctype || 'Any type'; x.level = x.level === 'L3' ? 'L3' : 'L2'; delete x.sev; }
            // "none exist" is for checklists and tests only (ARC-710).
            if (x.op === 'empty' && !SCHED_EMPTY_ITEMS.includes(x.item)) x.op = 'none';
        }); break;
        case 'stateTog': stMut(d => {
            // At least one state stays ticked; kept in the list's order.
            const x = chk(d), ord = ST_STATES[x.item] || [];
            const s = schedLeafStates(x).filter(z => z !== t.dataset.s);
            if (t.checked) s.push(t.dataset.s);
            if (!s.length) return;
            const at = z => { const i = ord.indexOf(z); return i === -1 ? 99 : i; };
            s.sort((p, q) => at(p) - at(q));
            x.states = s; x.state = s[0];
        }); break;
        case 'ctype': case 'level': case 'sev': stMut(d => { chk(d)[t.dataset.stc] = v; }); break;
        case 'cphase': stMut(d => { chk(d).phase = v; }); break;
        case 'bout': stMut(d => { stTree(d)[a].branches[b].out = SCHED_OUTS.includes(v) ? v : 'open'; }); break;
        case 'bbadge': stMut(d => { const br = stTree(d)[a].branches[b]; delete br.color; delete br.icon; if (schedIsBadge(v)) br.badge = v; else delete br.badge; }); break;
    }
}

function stOnInput(e) {
    if (e.target.dataset.sti === 'newType') stUI.sched.newType = e.target.value;
    if (e.target.dataset.sti === 'phaseNew') stUI.phase.newVal[e.target.dataset.p] = e.target.value;
    if (e.target.dataset.sti === 'tkNew') stUI.phase.newVal['tk-' + e.target.dataset.k] = e.target.value;
    if (e.target.dataset.sti === 'durNew') stUI.dur.newType = e.target.value;
    if (e.target.dataset.sti === 'eset' && stUI.eset.draft && stIsAdmin()) { stUI.eset.draft.h[e.target.dataset.k] = e.target.value; stUI.eset.status = ''; stRenderHead(); }
    if (e.target.dataset.sti === 'brText') {
        const d = stUI.sched.draft, t = e.target.dataset;
        const br = d && stTree(d)[+t.a] && stTree(d)[+t.a].branches[+t.b];
        if (!br || !stIsAdmin()) return;
        if (e.target.value.trim()) br.text = e.target.value; else delete br.text;
        stUI.sched.status = '';
        stSchedRefreshActs();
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
    if (e.key === 'Enter' && e.target.dataset.sti === 'tkNew') { e.preventDefault(); const b = document.querySelector(`#st-ds [data-st="tkAdd"][data-k="${e.target.dataset.k}"]`); if (b) b.click(); return; }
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
    if (item === 'phase') return (x.phase || 'Phase') + ' status is ' + x.result;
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

// A new IF's check: Gate checklists at the activity's level are Closed.
function stNewCond(activity) {
    const lv = schedLevelOf({ name: activity }) || '2';
    // Level 4 is tests (ARC-698): its tests are Complete.
    if (lv === '4') return { id: schedNid('cd'), item: 'test', level: 'L4', state: 'Complete', states: ['Complete'], op: 'any' };
    return { id: schedNid('cd'), item: 'checklist', ctype: schedGateOn(lv) ? SCHED_GATE_TYPE : 'Any type', level: 'L' + lv, state: 'Closed', states: ['Closed'], op: 'any' };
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
    const out = { samples, sm, act, rec, hits: [], noRule: !act, noData: !schedReady.loaded, noMatch: false };
    if (!act) return out;
    if (!rec && !(schedReady.seals && schedReady.seals.has(schedNorm(sm.asset)))) { out.noMatch = true; return out; }
    // Phase status conditions read the draft, as shown (ARC-682).
    schedPhaseCfg = S.draft;
    let res;
    try { res = schedLineResult(act, rec, sm.asset); } finally { schedPhaseCfg = null; }
    out.branch = res.branch;
    res.hits.forEach(h => h.list.forEach(x => out.hits.push({ text: stHitText(h.leaf.item, x), warn: h.warn, info: h.info })));
    out.ready = res.ready;
    out.complete = res.complete;
    out.text = res.items.concat(res.warnings, res.info).join('; ');
    return out;
}

// Save / Discard for the open item rules: in the page header and again
// under the rules (ARC-672), so they can be saved without scrolling back up.
function stSchedActs(sfx) {
    const S = stUI.sched;
    return `${stDirty() && !S.saving ? `<button type="button" class="btn btn-outline" data-st="discard" data-fk="discard${sfx}">Discard changes</button>` : ''}<button type="button" class="btn btn-primary" data-st="save" data-fk="save${sfx}"${!stDirty() || S.saving ? ' disabled' : ''}>Save phase rules</button>`;
}
// After typing (no redraw, so the field keeps focus): refresh the buttons
// and the "Unsaved changes" note.
function stSchedRefreshActs() {
    const box = document.getElementById('st-ds');
    if (!box) return;
    box.querySelectorAll('[data-acts]').forEach(el => { el.innerHTML = stSchedActs(el.getAttribute('data-acts')); });
    const st = box.querySelector('.st-saved');
    if (st && !stUI.sched.saving) { const d = stDirty(); st.textContent = d ? 'Unsaved changes' : stUI.sched.status; st.classList.toggle('warn', d); st.classList.remove('err'); }
}

// ---------- Render ----------
function stRender() {
    const box = document.getElementById('st-ds');
    if (!box) return;
    // Keep keyboard focus on the same control across the redraw.
    const fa = document.activeElement;
    const fk = fa && box.contains(fa) ? fa.getAttribute('data-fk') : null;
    const admin = stIsAdmin();
    if (!admin && ST_ADMIN_SECS.includes(stUI.sec)) stUI.sec = 'app'; // admin-only
    if (!admin && ST_PARTS[stUI.sec]) stUI.sec = 'app';
    stParkParts();
    if (!admin && stUI.sec === 'sched' && !stUI.sched.draft && !stUI.sched.loading && !stUI.sched.loaded && !stUI.sched.err) { /* read-only view still loads */ }
    const S = stUI.sched;
    const sec = stUI.sec;
    let status = '';
    if ((sec === 'sched' || sec === 'eq') && admin && S.draft) status = S.saving ? 'Saving…' : (/^Not saved/.test(S.status) ? S.status : (stDirty() ? 'Unsaved changes' : S.status));
    if (sec === 'app') status = stUI.appStatus;
    const P = stUI.phase;
    if (sec === 'phase' && admin && P.draft) status = P.saving ? 'Saving…' : (/^Not saved/.test(P.status) ? P.status : (stPhaseDirty() ? (/copied from the Sheet/.test(P.status) ? P.status : 'Unsaved changes') : P.status));
    status = sec === 'dur' ? stDurStatus(admin) : sec === 'eqset' ? stEsetStatus(admin) : (sec === 'mods' || sec === 'bridge') ? stNavStatus(admin) : status;
    if (ST_PARTS[sec]) status = stUI.setupStatus || '';
    const actions = ST_PARTS[sec] ? `<button type="button" class="btn btn-outline" data-st="setupDiscard" data-fk="setupdiscard"${stUI.setupSaving ? ' disabled' : ''}>Discard changes</button><button type="button" class="btn btn-primary" data-st="setupSave" data-fk="setupsave"${stUI.setupSaving ? ' disabled' : ''}>Save schedule settings</button>`
        : sec === 'dur' ? stDurActions(admin)
        : sec === 'eqset' ? stEsetActions(admin)
        : (sec === 'mods' || sec === 'bridge') ? stNavActions(admin)
        : (sec === 'sched' || sec === 'eq') && admin && S.draft && !S.colMissing
        ? `<span data-acts="" style="display: contents;">${stSchedActs('')}</span>`
        : sec === 'phase' && admin && P.draft
        ? `${stPhaseDirty() && !P.saving && P.base ? '<button type="button" class="btn btn-outline" data-st="discard" data-fk="discard">Discard changes</button>' : ''}<button type="button" class="btn btn-primary" data-st="save" data-fk="save"${!stPhaseDirty() || P.saving ? ' disabled' : ''}>Save rules</button>`
        : '';
    box.innerHTML = `<div class="st-wrap">
        ${stNavHtml(admin)}
        <div class="st-main">
          <div class="st-row st-headrow">
            <h1 class="st-h1" tabindex="-1">${ST_TITLES[sec]}</h1>
            <span class="st-saved${/^Not saved/.test(status) ? ' err' : (status === 'Unsaved changes' ? ' warn' : '')}" role="status" aria-live="polite">${stEsc(status)}</span>
            <span class="st-grow"></span>${actions}
          </div>
          ${ST_PARTS[sec] ? stPartsHtml(sec) : sec === 'sched' ? (admin ? stResyncCard() : '') + stSchedHtml(admin) : sec === 'phase' ? stPhaseHtml(admin) : sec === 'dur' ? stDurHtml(admin) : sec === 'eq' ? stEqHtml(admin) : sec === 'eqset' ? stEsetHtml(admin) : sec === 'mods' ? stModsHtml(admin) : sec === 'bridge' ? stBridgeHtml(admin) : sec === 'ts' ? stTsHtml() : stAppHtml()}
        </div>
      </div>`;
    if (ST_PARTS[sec]) stMountParts(sec);
    if (sec === 'ts' && admin) stTsAttach();
    if (fk) {
        let n = box.querySelector(`[data-fk="${CSS.escape(fk)}"]`);
        // A move arrow that is now off (the branch reached the top or the
        // last IF place, ARC-718): its other arrow takes the focus.
        if (n && n.disabled && n.classList.contains('st-mvb')) n = n.parentElement.querySelector('.st-mvb:not([disabled])') || n;
        if (n) n.focus({ preventScroll: true });
    }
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
function stEsetStatus(admin) {
    const E = stUI.eset;
    if (!admin || !E.draft) return '';
    if (E.saving) return 'Saving…';
    if (/^Not saved/.test(E.status)) return E.status;
    return stEsetDirty() ? 'Unsaved changes' : E.status;
}
function stEsetActions(admin) {
    const E = stUI.eset;
    if (!admin || !E.draft) return '';
    return `${stEsetDirty() && !E.saving ? '<button type="button" class="btn btn-outline" data-st="discard" data-fk="discard">Discard changes</button>' : ''}<button type="button" class="btn btn-primary" data-st="save" data-fk="save"${!stEsetDirty() || E.saving ? ' disabled' : ''}>Save tracker setup</button>`;
}
function stRenderHead() {
    const box = document.getElementById('st-ds');
    const head = box && box.querySelector('.st-headrow');
    if (!head || (stUI.sec !== 'dur' && stUI.sec !== 'eqset')) return;
    const admin = stIsAdmin();
    const status = stUI.sec === 'eqset' ? stEsetStatus(admin) : stDurStatus(admin);
    const st = head.querySelector('.st-saved');
    st.textContent = status;
    st.className = 'st-saved' + (/^Not saved/.test(status) ? ' err' : (status === 'Unsaved changes' || /^Imported/.test(status) ? ' warn' : ''));
    head.querySelectorAll('.btn').forEach(b => b.remove());
    head.insertAdjacentHTML('beforeend', stUI.sec === 'eqset' ? stEsetActions(admin) : stDurActions(admin));
}

function stNavHtml(admin) {
    const sec = stUI.sec;
    const b = (s, label) => `<button type="button" class="${sec === s ? 'on' : ''}" data-st="go" data-sec="${s}" data-fk="nav-${s}"${sec === s ? ' aria-current="page"' : ''}>${label}</button>`;
    const link = (v, label, hint) => `<button type="button" class="st-link" data-st="nav" data-v="${v}" data-fk="nav-${v}">${label}<small>${hint}</small></button>`;
    const mods = ST_MODULES.filter(m => { const nb = stNavBtn(m[0]); return nb && nb.style.display !== 'none'; });
    const side = `<nav class="st-side" aria-label="Settings sections">
        <span class="grp">Schedule</span>${b('phase', 'Open item rules &amp; checklist types')}${b('sched', 'Phase rules')}${b('dur', 'Durations')}${admin ? b('gen', 'General') : ''}
        ${admin ? `<span class="grp">Equipment Status Tracker</span>${b('eqset', 'Phase setup &amp; toggles')}${b('eq', 'Phase rules')}` : ''}
        ${admin ? `<span class="grp">The Bridge</span>${b('bridge', 'Features')}<span class="grp">Tamper Seals</span>${b('ts', 'Seal settings')}` : ''}
        <span class="grp">Project</span>${b('app', 'Appearance')}${admin ? b('mods', 'Modules') : ''}
        ${admin ? link('access', 'Manage access', 'opens panel') : ''}
        ${admin && mods.length ? `<span class="grp">Module settings</span>${mods.map(m => link('mod:' + m[0], m[1], 'opens in module')).join('')}` : ''}
      </nav>`;
    const opt = (v, label) => `<option value="${v}"${v === 'sec:' + sec ? ' selected' : ''}>${label}</option>`;
    const sel = `<label class="st-navsel"><span class="lp-sr">Settings section</span><select class="input" data-stc="navsel" data-fk="navsel">
        <optgroup label="Schedule">${opt('sec:phase', 'Open item rules &amp; checklist types')}${opt('sec:sched', 'Phase rules')}${opt('sec:dur', 'Durations')}${admin ? opt('sec:gen', 'General') : ''}</optgroup>
        ${admin ? `<optgroup label="Equipment Status Tracker">${opt('sec:eqset', 'Phase setup &amp; toggles')}${opt('sec:eq', 'Phase rules')}</optgroup>` : ''}
        ${admin ? `<optgroup label="The Bridge">${opt('sec:bridge', 'Features')}</optgroup><optgroup label="Tamper Seals">${opt('sec:ts', 'Seal settings')}</optgroup>` : ''}
        <optgroup label="Project">${opt('sec:app', 'Appearance')}${admin ? opt('sec:mods', 'Modules') + opt('access', 'Manage access ↗') : ''}</optgroup>
        ${admin && mods.length ? `<optgroup label="Module settings">${mods.map(m => opt('mod:' + m[0], m[1] + ' ↗')).join('')}</optgroup>` : ''}
      </select></label>`;
    return side + sel;
}

// ---------- Sections moved from the Schedule's config popup (ARC-688) ----------
function stPartsHtml(sec) {
    const widths = `<div class="st-row"><span class="cap" style="flex: 1;">Column widths are set on the Schedule itself, by dragging each column's edge.</span><button type="button" class="btn btn-outline" data-st="setupWidths" data-fk="setupwidths">Change column widths</button></div>`;
    return stBanner('Save schedule settings saves everything on this page together. LaunchPad then reloads to use it.')
        + ST_PARTS[sec].map(p => `<section class="card st-moved" data-host="${p}" aria-label="${stEsc(ST_PART_LABELS[p])}">${p === 'layout' ? widths : ''}</section>`).join('');
}
// Fill the moved blocks from the loaded config once per visit (or again on
// Discard), so moving between these sections keeps unsaved edits.
function stSetupFill(force) {
    if (typeof fillScheduleConfig !== 'function') return;
    if (stUI.setupFilled && !force) return;
    fillScheduleConfig();
    stUI.setupFilled = true;
}
function stMountParts(sec) {
    stSetupFill();
    ST_PARTS[sec].forEach(p => {
        const host = document.querySelector(`#st-ds .st-moved[data-host="${p}"]`);
        if (!host) return;
        document.querySelectorAll(`[data-st-part="${p}"]`).forEach(n => {
            if (!n.__stMark) { n.__stMark = document.createComment('st-part ' + p); n.parentNode.insertBefore(n.__stMark, n); }
            host.appendChild(n);
        });
    });
    // Opened for one block (an old section link): show that card.
    const f = stUI.genFocus;
    stUI.genFocus = null;
    const card = f && document.querySelector(`#st-ds .st-moved[data-host="${f}"]`);
    if (card) setTimeout(() => card.scrollIntoView({ block: 'start' }), 0);
}
function stParkParts() {
    document.querySelectorAll('#st-ds [data-st-part]').forEach(n => {
        if (n.__stMark && n.__stMark.parentNode) n.__stMark.parentNode.insertBefore(n, n.__stMark.nextSibling);
    });
}
async function stSetupSave() {
    if (typeof saveScheduleSetup !== 'function' || stUI.setupSaving) return;
    stSetupFill();
    stUI.setupSaving = true;
    stUI.setupStatus = 'Saving…';
    stRender();
    try { sessionStorage.setItem('launchpad_settings_sec', stUI.sec); } catch (e) { /* storage blocked */ }
    const ok = await saveScheduleSetup();
    if (ok) return; // LaunchPad reloads
    try { sessionStorage.removeItem('launchpad_settings_sec'); } catch (e) { /* ignore */ }
    stUI.setupSaving = false;
    stUI.setupStatus = 'Not saved: check your connection and try again.';
    stRender();
}
// Column widths are dragged on the Schedule (the popup's "Change column widths").
function stSetupWidths() {
    const b = stNavBtn('schedule');
    if (b) b.click();
    setTimeout(() => { if (typeof enterLayoutEditMode === 'function') enterLayoutEditMode(); }, 80);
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
    // On Equipment Status Tracker > Phase rules (ARC-691): the tracker's tree.
    const est = stEstScope(), T = stTree(D);
    const where = est ? 'the Equipment Status Tracker' : 'the Schedule';
    const dis = admin ? '' : ' disabled';
    const pv = est ? stEstPreview() : stPreview();
    const notes = (!est && schedReady.engine ? stBanner('This project\'s Schedule uses the engine\'s status (<button type="button" class="st-inlink" data-st="go" data-sec="phase">Open item rules &amp; checklist types</button> > Schedule status source), so these open item rules aren\'t used on the Schedule right now. They\'re kept, and are used again if the project is switched back to Live.', 'warn') : '')
        + (S.colMissing ? stBanner('Open item rules can\'t be saved yet: an admin must run <code>sync/readiness_rules.sql</code> in Supabase first.', 'warn') : '')
        + (!admin ? stBanner('Only project admins can change these rules. This is how LaunchPad decides the Schedule\'s open items for this project.') : '')
        + (est ? stBanner('The central engine uses these rules for the Equipment Status Tracker\'s L2, L3 and L4 Overall Status, for each level that has rules here, on its next run. A level with no rules here keeps the project Sheet\'s Phase Rules tab (shown at the bottom). The tracker shows the engine\'s results when its Status source (above) is Engine; on Live it shows the Sheet\'s own.') : '')
        + (!schedReady.loaded ? stBanner('The project\'s CxAlloy data isn\'t loaded, so branch values and the preview are limited.', 'warn') : '');

    // Checklist types card.
    const typesCard = `<section class="card" aria-labelledby="st-types-h">
        <button type="button" class="sec-head" aria-expanded="${S.typesOpen}" aria-controls="st-types-body" data-st="types" data-fk="types"><span class="caret${S.typesOpen ? ' open' : ''}">${stCaret}</span><span id="st-types-h" class="h2">Checklist types</span><span class="cap">${D.types.length} types · ${stEsc(D.types.join(', '))}</span></button>
        ${S.typesOpen ? `<div id="st-types-body" class="st-col">
          <p class="cap">The checklist types used on this project. Checks in the rules below pick from this list; “${SCHED_GATE_TYPE}” is the checklist that gates each level (CxAlloy checklist types with “Tag” or “Gate” in the name).</p>
          <div class="chips">${D.types.map((n, i) => `<span class="tchip">${stEsc(n)}${admin && n !== SCHED_GATE_TYPE ? `<button type="button" class="tdel" aria-label="Remove ${stEsc(n)}" data-st="delType" data-i="${i}">×</button>` : ''}</span>`).join('')}</div>
          ${admin ? `<div class="st-row"><input class="input st-typein" type="text" aria-label="New checklist type" placeholder="Add a checklist type, e.g. Commissioning" value="${stEsc(S.newType)}" data-sti="newType" data-fk="newType"><button type="button" class="btn btn-outline" data-st="addType" data-fk="addType">Add type</button></div>` : ''}
          <p class="cap">Which checklist statuses count as Open, Ready to walk or Closed is set in <button type="button" class="st-inlink" data-st="go" data-sec="phase">Open item rules &amp; checklist types</button>.</p>
        </div>` : ''}
      </section>`;

    // Rule tree.
    const allOpen = T.length && T.every(a => S.open[a.id]);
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
    // A check's controls: item, type, level and its states. Used for the
    // checks at the end of a branch and for an IF's own check.
    const checkCtl = (lf, da, fk, own) => `<select class="sel" aria-label="Item" data-stc="kind" ${da} ${fk('k')}${dis}>${stOpt(stKindsShown(lf), stKindName(lf))}</select>
                    ${lf.item === 'phase' ? `<span class="cap">of</span><select class="sel" aria-label="Phase" title="That phase's result for the same asset, from its own open item rules" data-stc="cphase" ${da} ${fk('ph')}${dis}>${stOpt(stPhaseChoices(T, own, lf.phase), lf.phase || '')}</select>` : ''}
                    ${lf.item === 'checklist' || lf.item === 'test' ? `<span class="cap">type</span><select class="sel" aria-label="${lf.item === 'test' ? 'Test type (by title keyword)' : 'Checklist type'}" data-stc="ctype" ${da} ${fk('t')}${dis}>${typeSel(lf)}</select>` : ''}
                    ${lf.item === 'checklist' || lf.item === 'test' ? `<span class="cap">at</span><select class="sel" aria-label="Level" data-stc="level" ${da} ${fk('lv')}${dis}>${stOpt(lf.item === 'test' ? (lf.level === 'L3' ? ['L3', 'L4'] : ['L4']) : ['L2', 'L3'], lf.level || (lf.item === 'test' ? 'L4' : 'L2'))}</select>` : ''}
                    ${lf.op === 'empty' && SCHED_EMPTY_ITEMS.includes(lf.item) ? '<span class="cap" title="Holds when the asset has no checklists / tests of this type at this level, whatever their status">at all, any status</span>' : `<span class="cap">is</span>${stStatesHtml(lf, da, dis)}`}`;
    const acts = T.map((a, ai) => {
        const isOpen = !!S.open[a.id];
        const nl = a.branches.reduce((n, b) => n + ((b.conds && b.conds.length) || 0), 0);
        const isHitAct = est ? a.branches.some(b => pv.hitIds.has(b.id)) : !!(pv.act && pv.act.id === a.id);
        const canElse = !a.branches.some(b => b.kind === 'else' || b.kind === 'always');
        // IF branches can be moved up and down among themselves (ARC-718);
        // they come first, and an Otherwise / Always branch stays last.
        const nIf = a.branches.filter(b => b.kind === 'if').length;
        const brs = a.branches.map((b, bi) => {
            const isHit = est ? pv.hitIds.has(b.id) : !!(isHitAct && pv.branch && pv.branch.id === b.id);
            const pill = b.kind === 'if' ? (bi === 0 ? 'IF' : 'ELSE IF') : (b.kind === 'else' ? 'OTHERWISE' : 'ALWAYS');
            // The activity already picks the rule, so an IF tests a check
            // (ARC-673): "IF any Checklist Gate at L2 is Closed".
            const bda = `data-a="${ai}" data-b="${bi}"`;
            const cond = b.kind !== 'if' ? `<span class="cap">${b.kind === 'else' ? 'no branch above matched' : 'every asset'}</span>`
                : b.conds && b.conds.length ? `<span class="st-conds">${b.conds.map((c, ci) => {
                    const cda = `${bda} data-l="c${ci}"`;
                    return `<span class="st-cond">${ci ? `<select class="sel st-join" aria-label="How this condition joins the one above" title="AND: both hold. OR: only one holds, not both. AND/OR: either or both hold." data-stc="cjoin" ${cda} data-fk="cj-${ci}-${b.id}"${dis}>${Object.keys(SCHED_JOINS).map(k => `<option value="${k}"${(c.join || 'and') === k ? ' selected' : ''}>${SCHED_JOINS[k]}</option>`).join('')}</select>` : ''}`
                        + `<select class="sel" aria-label="Condition holds when the check finds" data-stc="cop" ${cda} data-fk="cop-${ci}-${b.id}"${dis}><option value="any"${c.op !== 'none' && c.op !== 'empty' ? ' selected' : ''}>any</option><option value="none"${c.op === 'none' ? ' selected' : ''}>no</option>${SCHED_EMPTY_ITEMS.includes(c.item) ? `<option value="empty"${c.op === 'empty' ? ' selected' : ''}>none exist</option>` : ''}</select>`
                        + checkCtl(c, cda, k => `data-fk="${k}-c${ci}-${b.id}"`, a.name)
                        + `<label class="st-stchk st-clist" title="List what this condition finds on the Schedule, and count it in {n}"><input type="checkbox" data-stc="clist" ${cda} data-fk="cl-${ci}-${b.id}"${c.op !== 'none' && c.op !== 'empty' && c.list !== false ? ' checked' : ''}${c.op === 'none' || c.op === 'empty' ? ' disabled' : ''}${dis}>list</label>`
                        + (admin && b.conds.length > 1 ? `<button type="button" class="tdel" aria-label="Remove this condition" data-st="delCond" ${bda} data-c="${ci}">×</button>` : '') + '</span>';
                }).join('')}${admin ? `<span class="st-cond"><button type="button" class="addbtn" data-st="addCond" ${bda} data-fk="ca-${b.id}">+ Add condition</button></span>` : ''}</span>`
                : `<span class="vbox">${stEsc(b.field)} is ${stEsc(b.value)}</span><span class="cap">(set before IFs tested checks; still used)</span>${admin ? `<button type="button" class="btn btn-outline" data-st="condNew" ${bda} data-fk="cn-${b.id}">Use a check instead</button>` : ''}`;
            // The branch's result (ARC-677): one for the whole branch.
            const o = SCHED_OUTS.includes(b.out) ? b.out : 'open';
            const nHit = isHit ? (est ? pv.hitIds.get(b.id) : pv.hits.length) : 0;
            const result = `<div class="t-leaf st-result${isHit ? (o === 'ready' || o === 'complete' ? ' hitok' : o === 'warn' ? ' hitwarn' : o === 'info' || o === 'text' ? ' hitinfo' : ' hit') : ''}">
                    <span class="then">THEN</span>
                    <select class="sel o-${o}" aria-label="Result for lines on this branch" title="Ready: nothing to show. Complete: the line's work is done. Open item: the line isn't ready. Warning: flagged, the line stays Ready. Info: listed only, not an issue. Text: the line shows only the text typed next to it (open if the text shows as a red Status badge)." data-stc="bout" ${bda} data-fk="bo-${b.id}"${dis}>${[['ready', 'Ready'], ['complete', 'Complete'], ['open', 'Open item'], ['warn', 'Warning'], ['info', 'Info (not an issue)'], ['text', 'Text']].map(([v, l]) => `<option value="${v}"${o === v ? ' selected' : ''}>${l}</option>`).join('')}</select>
                    ${o !== 'ready' && o !== 'complete' && (admin || b.text) ? `<span class="cap">show</span><input class="input st-brin" type="text" aria-label="Text shown on the Schedule (optional; {n} is the count)" title="Shown on the Schedule instead of the conditions' wording. {n} is the number of items found; {1}, {2}, ... the number the 1st, 2nd, ... condition found." placeholder="${o === 'text' ? 'Text to show ({n} = count found)' : 'Optional text ({n} = count found)'}" value="${stEsc(b.text || '')}" data-sti="brText" ${bda} data-fk="bt-${b.id}"${dis}>` : ''}
                    <span class="cap">badge</span><select class="sel st-brbadge" aria-label="${est ? 'Status badge in the Equipment Status Tracker for assets on this branch' : 'Cx Status badge on the Schedule for lines on this branch'}" title="${est ? 'The design system status badge the level\'s Overall Status shows in the Equipment Status Tracker for assets on this branch. Tracker colours: as before, from the status lists.' : 'The design system status badge the Cx Status shows on the Schedule for lines on this branch. Status badge rules: from the keywords in Schedule config > Status badges, as before.'}" data-stc="bbadge" ${bda} data-fk="bb-${b.id}"${dis}>${[['', est ? 'Tracker colours' : 'Status badge rules']].concat(SCHED_BADGES).map(([v, l]) => `<option value="${v}"${(b.badge || '') === v ? ' selected' : ''}>${l}</option>`).join('')}</select>${b.badge ? stBadge(b.badge, schedBadgeLabel(b.badge)) : ''}
                    ${nHit ? `<span class="hitn">${nHit} found</span>` : ''}
                  </div>`;
            return `<div class="t-br${isHit ? ' hit' : ''}" role="treeitem" aria-expanded="true" aria-label="${stEsc(b.kind === 'if' ? schedBranchText(b) : pill)}">
                <div class="t-brhead"><span class="pill ${b.kind}">${pill}</span>${cond}
                  ${isHit ? '<span class="hitchip">Preview follows this branch</span>' : ''}
                  ${admin && b.kind === 'if' && nIf > 1 ? `<span class="st-mv"><button type="button" class="st-mvb" aria-label="Move this branch up" title="Move up: tested earlier" data-st="mvBr" data-dir="-1" ${bda} data-fk="mu-${b.id}"${bi === 0 ? ' disabled' : ''}>▲</button><button type="button" class="st-mvb" aria-label="Move this branch down" title="Move down: tested later" data-st="mvBr" data-dir="1" ${bda} data-fk="md-${b.id}"${bi >= nIf - 1 ? ' disabled' : ''}>▼</button></span>` : ''}
                  ${admin ? `<button type="button" class="tdel" aria-label="Remove branch" data-st="delBr" data-a="${ai}" data-b="${bi}">×</button>` : ''}</div>
                <div class="t-leaves" role="group">${result}</div>
              </div>`;
        }).join('');
        return `<div class="t-act${isHitAct ? ' hit' : ''}" role="treeitem" aria-expanded="${isOpen}" aria-label="When ${stEsc(a.name)}">
            <div class="t-acthead">
              <button type="button" class="t-toggle" aria-label="${isOpen ? 'Close' : 'Open'} ${stEsc(a.name)}" aria-expanded="${isOpen}" data-st="toggle" data-a="${ai}" data-fk="tg-${a.id}"><span class="caret${isOpen ? ' open' : ''}">${stCaret}</span></button>
              <span class="pill when">WHEN</span><span class="t-name">${stEsc(a.name)}</span>
              <span class="cap">${a.branches.length} ${a.branches.length === 1 ? 'branch' : 'branches'} · ${nl} ${nl === 1 ? 'condition' : 'conditions'}</span>
              ${admin ? `<button type="button" class="tdel" aria-label="Remove ${stEsc(a.name)}" data-st="delAct" data-a="${ai}">×</button>` : ''}
            </div>
            ${isOpen ? `<div class="t-kids" role="group">${brs}
              ${admin ? `<div class="st-row"><button type="button" class="addbtn" data-st="addIf" data-a="${ai}" data-fk="ai-${a.id}">+ IF branch</button>${canElse ? `<button type="button" class="addbtn" data-st="addElse" data-a="${ai}" data-fk="ae-${a.id}">+ Otherwise branch</button>` : ''}</div>` : ''}
            </div>` : ''}
          </div>`;
    }).join('');
    const taken = new Set(T.map(a => schedLow(a.name)));
    const actList = (est ? ST_EST_LEVELS : ((window.dropdownData && window.dropdownData.col3) || [])).filter(x => x && !taken.has(schedLow(x)));
    if (S.newAct && !actList.includes(S.newAct) && !taken.has(schedLow(S.newAct))) actList.unshift(S.newAct);
    const addRow = admin ? `<div class="st-row">
        <label class="cap" for="st-add-act">${est ? 'Add a level' : 'Add an activity'}</label>
        <select id="st-add-act" class="sel st-actsel" data-stc="newAct" data-fk="newAct"><option value="">${est ? 'Pick a level…' : 'Pick from the Activities list…'}</option>${actList.map(o => `<option value="${stEsc(o)}"${o === S.newAct ? ' selected' : ''}>${stEsc(o)}</option>`).join('')}</select>
        <button type="button" class="btn btn-primary" data-st="addAct" data-fk="addAct"${S.newAct ? '' : ' disabled'}>${est ? 'Add level' : 'Add activity'}</button>
        ${!actList.length ? `<span class="cap">${est ? 'Level 2, 3 and 4 all have rules.' : 'Every activity in the Activities dropdown list has rules. Add activities under Dropdown lists.'}</span>` : ''}
      </div>` : '';
    const treeCard = `<section class="card" aria-labelledby="st-tree-h">
        <div class="st-row st-between">
          <div class="st-col" style="gap: 4px; flex: 1 1 280px;">
            <h2 id="st-tree-h" class="h2">${est ? 'Phase rules' : 'Open item rules'}</h2>
            <p class="cap">${est ? 'For each asset and level, the level\'s branches are tried from the top. The first whose conditions hold sets the level\'s Overall Status in the Equipment Status Tracker: Ready, Complete, Open (with what it found), Warning, Info or your own Text. Conditions use the same checklist types, issue types and status groups as the Schedule\'s rules.' : 'When a schedule line has this activity, its branches are tried from the top. The first whose conditions hold gives the line its result: Ready, Complete (the work is done), Open item (the line isn\'t ready), Warning or Info (listed, the line stays Ready).'}</p>
          </div>
          ${est && admin ? `<button type="button" class="btn btn-outline" data-st="estCopy" data-fk="estCopy" title="Copy the Schedule's phase rules for Level 2, 3 and 4 here, replacing the tracker's rules for those levels">Copy from Schedule phase rules</button>` : ''}
          ${admin && !stCopyOn() ? `<button type="button" class="btn btn-outline" data-st="cpOpen" data-fk="cpOpen" title="Copy ${est ? 'Equipment Status Tracker' : 'Schedule'} phase rules from one of your other projects into this one">Copy from another project</button>` : ''}
          ${T.length ? `<button type="button" class="btn btn-outline" data-st="expandAll" data-fk="expandAll">${allOpen ? 'Collapse all' : 'Expand all'}</button>` : ''}
        </div>
        ${admin ? stCopyPanel() : ''}
        ${T.length ? `<div class="tree" role="tree" aria-label="${est ? 'Phase rules by level' : 'Open item rules by activity'}">${acts}</div>` : `<p class="t-leaf empty cap">${est ? 'No rules yet, so every level keeps the Sheet\'s Phase Rules tab. Add a level, or copy the Schedule\'s phase rules.' : 'No rules yet. Lines show Ready until an activity has rules that find open items.'}</p>`}
        ${addRow}
        ${admin && !stUI.sched.colMissing ? `<div class="st-row st-schedbar"><span class="st-grow"></span><span data-acts="-b" style="display: contents;">${stSchedActs('-b')}</span></div>` : ''}
      </section>`;

    // Preview.
    let pvOut;
    if (est) pvOut = stEstPreviewHtml(pv);
    else if (pv.none) pvOut = '<p class="cap">No schedule lines with an activity and asset are loaded yet. Open the Schedule once, then come back to try the rules on this week\'s lines.</p>';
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
            : (pv.ready ? `<span class="ready">${pv.complete ? 'Complete' : 'Ready'}</span>` : '') + (pv.text ? `<span class="cap"><b>Shown on the Schedule:</b> ${stEsc(pv.text)}</span>` : '') + (pv.branch && schedBranchBadge(pv.branch) ? `<span class="cap st-pvbadge"><b>Cx Status:</b> ${stBadge(schedBranchBadge(pv.branch), pv.text || (pv.complete ? 'Complete' : pv.ready ? 'Ready' : schedBadgeLabel(schedBranchBadge(pv.branch))))}</span>` : '') + (pv.hits.length ? `<ul class="st-open-list">${pv.hits.map(h => `<li class="${h.warn ? 'warn' : h.info ? 'info' : ''}">${h.warn ? '<span class="lp-sr">Warning: </span>' : h.info ? '<span class="lp-sr">Info: </span>' : ''}${stEsc(h.text)}</li>`).join('')}</ul>` : '')}
        </div>`;
    }
    const preview = `<aside class="card preview" aria-labelledby="st-pv-h">
        <h2 id="st-pv-h" class="h2">Preview</h2>
        <p class="cap">Try the rules${admin && stDirty() ? ', including unsaved changes,' : ''} on ${est ? 'assets in the tracker' : 'this week\'s schedule lines'}.</p>
        ${pvOut}
      </aside>`;
    const typesNote = stBanner('A checklist check\'s type is Gate or Support. Which CxAlloy checklist types are Gate, and whether each level\'s Gate is on, is set in <button type="button" class="st-inlink" data-st="go" data-sec="phase">Open item rules &amp; checklist types</button> (Checklist types); every other checklist at that level is Support.');
    return notes + typesNote + `<div class="split">${treeCard}${preview}</div>`;
}

function stEstPreviewHtml(pv) {
    if (pv.none) return '<p class="cap">No assets have synced to the Equipment Status Tracker yet.</p>';
    const E = stUI.eq;
    const list = `<div class="pv-list">${pv.assets.map((x, i) => `<button type="button" class="pv-item${i === E.pv ? ' on' : ''}" aria-pressed="${i === E.pv}" data-st="epv" data-i="${i}" data-fk="epv-${i}"><span class="mono">${stEsc(x.Asset)}</span><span class="cap">${stEsc(x.Area || '')}</span></button>`).join('')}</div>`;
    const rows = pv.levels.map(l => {
        if (!l.act) return `<div class="epv-row"><span class="mono">${l.ph}</span><span class="cap">No rules here: the Sheet's Phase Rules give “${stEsc(l.sheet || '—')}”</span></div>`;
        if (l.noMatch) return `<div class="epv-row"><span class="mono">${l.ph}</span><span class="cap">This asset isn't in the project's CxAlloy data, so no branch is followed (No Rule Matched / N/A).</span></div>`;
        const c = schedBranchBadge(l.branch);
        return `<div class="epv-row"><span class="mono">${l.ph}</span>${c ? stBadge(c, stEstWord(l)) : `<span class="st-plain">${stEsc(stEstWord(l))}</span>`}<span class="cap">${l.branch ? stEsc(schedBranchText(l.branch)) : 'No branch matched'}${c ? '' : ' · tracker colours'}</span></div>`
            + (l.hits.length ? `<ul class="st-open-list">${l.hits.map(h => `<li class="${h.warn ? 'warn' : h.info ? 'info' : ''}">${stEsc(h.text)}</li>`).join('')}</ul>` : '');
    }).join('');
    return list + `<div class="pv-out" aria-live="polite">${rows}</div>`;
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

function stEqHtml(admin) {
    const E = stUI.eq;
    const sheet = !E.err && !E.loaded ? `<div class="lp-empty">${E.loading ? 'Loading the Sheet\'s phase rules…' : 'Open a project to see its phase rules.'}</div>` : stEqSheetHtml();
    return (admin ? stEqSourceHtml(admin) : '') + stSchedHtml(admin) + `<section class="card" aria-labelledby="st-eqs-h">
        <button type="button" class="sec-head" aria-expanded="${E.sheetOpen}" aria-controls="st-eqs-body" data-st="eqSheet" data-fk="eqSheet"><span class="caret${E.sheetOpen ? ' open' : ''}">${stCaret}</span><span id="st-eqs-h" class="h2">The Sheet's Phase Rules tab</span><span class="cap">read-only · used for a level with no rules above</span></button>
        ${E.sheetOpen ? `<div id="st-eqs-body">${sheet}</div>` : ''}
      </section>`;
}

// The project Sheet's own Phase Rules (read-only): edited in the Sheet.
function stEqSheetHtml() {
    const E = stUI.eq;
    const banner = stBanner('These come from this project\'s Google Sheet (the Phase Rules tab) and sync into LaunchPad. They are read-only here: to change one, edit it in the Sheet.');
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
    return banner + card;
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
