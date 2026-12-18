// Schedule readiness (ArcLab redesign, ARC-532, stage 7; rule trees in the
// Settings page).
//
// Each activity has open item rules (launchpad_schedule_config.readiness_rules,
// sync/readiness_rules.sql), edited in Settings > Schedule > Phase rules
// (the section names were swapped in ARC-686).
// The Status column then shows "Ready" or the open items, and the line and
// asset panels list them. Everything is worked out in the browser from data
// LaunchPad already has:
//   - launchpad_dashboard_data.data (CxAlloy via each project's Sheet):
//     equipment, checklists, tests, issues, linked by asset_key = equipment_id
//   - the project's tamper seal Assets table (asset_name, status)
// CxAlloy and the Sheet stay the systems of record; nothing is written
// except the rules themselves (settings-page.js).
//
// readiness_rules formats:
//   version 2 (Settings page):
//     { version: 2,
//       tree: [ { id, name: "<activity>", branches: [
//                 { id, kind: "if"|"else"|"always",
//                   conds: [ { id, item: "checklist"|"test"|"issue"|"seal"|"phase", ctype, level, sev, phase,
//                              states: [...], op: "any"|"none"|"empty", join: "and"|"xor"|"or" } ],
//                              (op "empty", ARC-710: checklists and tests only; holds
//                              when the asset has none of that level and type at all)
//                   out: "ready"|"complete"|"open"|"warn"|"info"|"text", text } ] } ],
//                 (ARC-677; saves before then ended each branch in checks
//                 with their own outcome, "leaves", and are converted on load)
//       est: { tree: [...] },   the Equipment Status Tracker's phase rules
//                               (ARC-691): the same tree for "Level 2/3/4",
//                               used by the central engine for the tracker's
//                               L2/L3/L4 Overall Status
//       types: ["Gate (Tag)", ...],                  checklist types for the editor
//       status: { "Open": [...], "Closed": [...], "Cx complete": [...] } }   checklist status buckets
//   old (line panel "Choose checks"): { "<activity>": ["chkL2", "issGating", ...] }
//
// Phase rules (ARC-632, Settings > Schedule > Open item rules & checklist types): which checklist
// statuses are Open / Ready to walk / Closed, which issue statuses are Open /
// Closed and which issue priorities are Gating / Non-gating. They are the
// status lists in launchpad_equipment_tracker_config.config (the same lists
// the Equipment Status Tracker and the site Sheet use), so there is one copy:
//   Open           openStatuses
//   Ready to walk  closedStatuses that aren't in cxCompleteStatuses
//   Closed         cxCompleteStatuses
//   issue status   issueOpenStatuses / issueClosedStatuses
//   issue priority gatingIssues / nonGatingIssues (words found in the priority)
// When a project has no lists saved, the built-in lists below are used.
// The open item rules' own "status" (older saves) is no longer read.
//     Read as one Always branch per activity with the same checks.
// For a line, the first IF branch whose conditions hold is followed (an
// Always branch straight away), else the Otherwise branch. The branch's
// result marks the line: Open item (not ready), Warning or Info (listed,
// the line stays Ready) or Ready.

const SCHED_RULE_CATS = [
    ['chkL2', 'L2 checklists open', 'Checklists'], ['chkL3', 'L3 checklists open', 'Checklists'], ['chkL4', 'L4 checklists open', 'Checklists'],
    ['tstL3', 'L3 tests not passed', 'Tests'], ['tstL4', 'L4 tests not passed', 'Tests'], ['tstFail', 'Failed tests needing retest', 'Tests'],
    ['issGating', 'Gating Issues open', 'Issues'], ['issNon', 'Non-Gating Issues open', 'Issues'],
    ['sealBroken', 'Broken tamper seals', 'Tamper seals'], ['sealNotApplied', 'Seals requested, not applied', 'Tamper seals'],
    ['sealReinspect', 'Seals due for re-inspection', 'Tamper seals']
];
const SCHED_CAT_SHORT = {
    chkL2: ['L2 checklists', 'open'], chkL3: ['L3 checklists', 'open'], chkL4: ['L4 tests', 'open'],
    tstL3: ['L3 tests', 'not passed'], tstL4: ['L4 tests', 'not passed'], tstFail: ['Tests', 'failed'],
    issGating: ['Gating Issues', 'open'], issNon: ['Non-Gating Issues', 'open'],
    sealBroken: ['Tamper seals', 'broken'], sealNotApplied: ['Tamper seals', 'not applied'], sealReinspect: ['Tamper seals', 're-inspection due']
};
// Old check keys as tree leaves (back-compat).
const SCHED_OLD_LEAVES = {
    chkL2: [{ item: 'checklist', ctype: 'Any type', level: 'L2', state: 'Open' }],
    chkL3: [{ item: 'checklist', ctype: 'Any type', level: 'L3', state: 'Open' }],
    chkL4: [{ item: 'test', level: 'L4', state: 'Open' }], // Level 4 is tests (ARC-698)
    tstL3: [{ item: 'test', level: 'L3', state: 'Not passed' }],
    tstL4: [{ item: 'test', level: 'L4', state: 'Not passed' }],
    tstFail: [{ item: 'test', level: 'L3', state: 'Failed' }, { item: 'test', level: 'L4', state: 'Failed' }],
    issGating: [{ item: 'issue', sev: 'Gating', state: 'Open' }],
    issNon: [{ item: 'issue', sev: 'Non-gating', state: 'Open' }],
    sealBroken: [{ item: 'seal', state: 'Broken' }],
    sealNotApplied: [{ item: 'seal', state: 'Not applied' }],
    sealReinspect: [{ item: 'seal', state: 'Re-inspection due' }]
};
// Checklist statuses by bucket (case-insensitive). A status in none of
// them counts as Open; is_verified counts as Cx complete.
const SCHED_STATUS_DEFAULT = {
    'Open': ['Not started', 'In progress', 'Returned', 'Open'],
    'Closed': ['Checklist complete', 'Finished', 'Closed'],
    'Cx complete': ['Verified', 'Verified - Not Included in Sampling', 'Cx complete']
};
const SCHED_GATE_TYPE = 'Gate (Tag)';
// Branch condition fields, read from the asset's CxAlloy equipment record.
const SCHED_FIELD_KEYS = { 'Asset type': ['type'], 'Asset phase': ['building_phase'], 'Area': ['space', 'area', 'location'] };

const schedReady = { key: null, engine: false, loading: false, loaded: false, error: '', promise: null, sheet: new Map(), sheetSyncedAt: null, sheetKey: null, rules: {}, cfg: null, rulesColumn: true, byNorm: new Map(), seals: new Map(), syncedAt: null, clTypes: [], fieldValues: {}, groups: null, groupsConfig: null, values: { checklist: {}, issueStatus: {}, issuePriority: {} } };

const schedNorm = s => String(s == null ? '' : s).toUpperCase().replace(/[\s_\-./]+/g, '');
const schedLow = s => String(s == null ? '' : s).trim().toLowerCase();


// ---------- Phase rules (ARC-632) ----------
const SCHED_GROUPS = {
    checklist: [['open', 'Open'], ['ready', 'Ready to walk'], ['closed', 'Closed']],
    issueStatus: [['open', 'Open'], ['closed', 'Closed']],
    issuePriority: [['gating', 'Gating'], ['nonGating', 'Non-gating']],
    // Level 4 is tests (ARC-698): the tracker's Test Open / Complete lists.
    testStatus: [['open', 'Open'], ['closed', 'Complete']]
};
// Where each group lives in the tracker config, and the colour a new entry gets.
const SCHED_GROUP_LISTS = {
    'checklist.open': ['openStatuses', '#fff9c4'],
    'checklist.closed': ['cxCompleteStatuses', '#81c784'],
    'issueStatus.open': ['issueOpenStatuses', '#fff9c4'],
    'issueStatus.closed': ['issueClosedStatuses', '#c8e6c9'],
    'issuePriority.gating': ['gatingIssues', '#ffcdd2'],
    'issuePriority.nonGating': ['nonGatingIssues', '#ffe0b2'],
    'testStatus.open': ['testOpenStatuses', '#fff9c4'],
    'testStatus.closed': ['testClosedStatuses', '#c8e6c9']
};
const schedListNames = l => {
    const seen = new Set(), out = [];
    (Array.isArray(l) ? l : []).forEach(x => {
        const n = String(x && typeof x === 'object' ? (x.name == null ? '' : x.name) : (x == null ? '' : x)).trim();
        if (n && !seen.has(n.toLowerCase())) { seen.add(n.toLowerCase()); out.push(n); }
    });
    return out;
};

// CxAlloy's test statuses, for a project with no test lists saved (ARC-698).
const SCHED_TEST_DEFAULT = { open: ['Not Started', 'In Progress', 'Failed'], closed: ['Passed', 'Complete'] };

// Tracker config lists -> phase rule groups (names as written).
function schedGroupsFromConfig(c) {
    c = c || {};
    const cx = schedListNames(c.cxCompleteStatuses);
    const cxL = new Set(cx.map(schedLow));
    return {
        checklist: { open: schedListNames(c.openStatuses), ready: schedListNames(c.closedStatuses).filter(n => !cxL.has(schedLow(n))), closed: cx },
        issueStatus: { open: schedListNames(c.issueOpenStatuses), closed: schedListNames(c.issueClosedStatuses) },
        issuePriority: { gating: schedListNames(c.gatingIssues), nonGating: schedListNames(c.nonGatingIssues) },
        testStatus: { open: schedListNames(c.testOpenStatuses), closed: schedListNames(c.testClosedStatuses) }
    };
}

// The built-in lists, as groups (a project with nothing saved). The same
// lists the Schedule used before phase rules.
function schedDefaultGroups() {
    return {
        checklist: { open: SCHED_STATUS_DEFAULT['Open'].slice(), ready: SCHED_STATUS_DEFAULT['Closed'].slice(), closed: SCHED_STATUS_DEFAULT['Cx complete'].slice() },
        issueStatus: { open: ['Open', 'In progress', 'Pending review'], closed: ['Closed'] },
        issuePriority: { gating: ['High', 'Critical', 'Gating', 'Urgent'], nonGating: [] },
        testStatus: { open: SCHED_TEST_DEFAULT.open.slice(), closed: SCHED_TEST_DEFAULT.closed.slice() }
    };
}

// Each part on its own: a project that saved checklist lists but no issue
// lists still gets the built-in issue lists.
function schedGroupsOrDefault(g) {
    const d = schedDefaultGroups();
    const out = {};
    Object.keys(SCHED_GROUPS).forEach(k => {
        const part = g && g[k];
        out[k] = part && Object.values(part).some(l => l && l.length) ? part : d[k];
    });
    return out;
}

// Phase rule groups -> the tracker config, keeping every other setting and
// each status's colour. Ready to walk and Closed are both "complete" to the
// Sheet (closedStatuses); Closed alone is Cx complete.
function schedGroupsToConfig(g, base) {
    const out = Object.assign({}, base || {});
    const colorIn = (keys, n) => {
        for (const k of keys) {
            const hit = (Array.isArray(out[k]) ? out[k] : []).find(x => x && typeof x === 'object' && schedLow(x.name) === schedLow(n) && x.color);
            if (hit) return hit.color;
        }
        return '';
    };
    const mk = (key, names, def, also) => names.map(n => ({ name: n, color: colorIn([key].concat(also || []), n) || def }));
    const next = {};
    Object.keys(SCHED_GROUP_LISTS).forEach(path => {
        const [grp, k] = path.split('.');
        const [key, def] = SCHED_GROUP_LISTS[path];
        next[key] = mk(key, (g[grp] && g[grp][k]) || [], def);
    });
    next.closedStatuses = mk('closedStatuses', (g.checklist.ready || []).concat(g.checklist.closed || []), '#c8e6c9', ['cxCompleteStatuses']);
    return Object.assign(out, next);
}

// The groups in use: the project's saved lists, else the built-in ones.
function schedGroups() {
    return schedReady.groupsUsed || (schedReady.groupsUsed = schedGroupsOrDefault(schedReady.groups));
}
function schedSetGroups(config) {
    schedReady.groupsConfig = config || null;
    schedReady.groups = config ? schedGroupsFromConfig(config) : null;
    schedReady.groupsUsed = null;
}

// Checklist buckets for the open item checks, from the phase rules.
function schedStatusBuckets() {
    const g = schedGroups().checklist;
    return { 'Open': g.open, 'Closed': g.ready, 'Cx complete': g.closed };
}

let _schedNid = 0;
const schedNid = p => p + Date.now().toString(36) + (++_schedNid);

// A branch's result (ARC-677).
// Complete (ARC-678): the line's work is done. It isn't open, and isn't
// counted as Ready (to do) either.
// Text (ARC-684): the line shows the branch's text and nothing else. Whether
// it counts as open is up to the words: open when the text shows as a red
// (failure) Status badge, the way engine mode reads a status.
const SCHED_OUTS = ['ready', 'complete', 'open', 'warn', 'info', 'text'];
// A branch's status badge (ARC-693): one of the design system's StatusBadge
// states, each with its own colour and icon (ArcLab, arclab-components.js).
// It sets the Cx Status badge on the Schedule, and the level's status badge
// in the Equipment Status Tracker, instead of the Status badge rules'
// keyword match. Rules saved with a colour (ARC-687) read as the nearest
// state; a separate icon (ARC-689) is no longer used, as each badge has its own.
const SCHED_BADGES = [['draft', 'Draft'], ['notStarted', 'Not started'], ['inProgress', 'In progress'], ['partial', 'Partial'], ['success', 'Success'], ['failure', 'Failure'], ['closed', 'Closed'], ['removed', 'Removed']];
const schedIsBadge = v => SCHED_BADGES.some(c => c[0] === v);
const SCHED_COLOR_BADGE = { success: 'success', inProgress: 'inProgress', failure: 'failure', partial: 'partial', neutral: 'notStarted' };
const schedBranchBadge = b => !b ? '' : schedIsBadge(b.badge) ? b.badge : (SCHED_COLOR_BADGE[b.color] || '');
const schedBadgeLabel = v => (SCHED_BADGES.find(c => c[0] === v) || [, ''])[1];
// Branches saved before ARC-677 ended in checks, each with its own outcome.
// Each becomes branches that hold when the IF's conditions AND one of
// those checks find something, most serious outcome first, then one with
// the IF's conditions alone that gives Ready, so a line still stops at
// that branch when its checks find nothing.
function schedBranchesToResults(branches) {
    const out = [], tail = [];
    branches.forEach(b => {
        if (b.out) { const x = Object.assign({}, b); delete x.leaves; (b.kind === 'if' ? out : tail).push(x); return; }
        const base = b.conds || [];
        const to = b.kind === 'if' ? out : tail;
        ['open', 'warn', 'info'].forEach(o => {
            const ls = (b.leaves || []).filter(l => l.out === o);
            if (!ls.length) return;
            const conds = [];
            ls.forEach((l, i) => {
                base.forEach((c, ci) => conds.push(Object.assign({}, c, { id: schedNid('cd'), join: ci ? c.join : (i ? 'or' : 'and'), list: false })));
                const lc = Object.assign({}, l, { id: schedNid('cd'), op: 'any', join: base.length ? 'and' : (i ? 'or' : 'and') });
                delete lc.out;
                conds.push(lc);
            });
            out.push(Object.assign({ id: schedNid('br'), kind: 'if', field: b.kind === 'if' ? b.field : '', op: b.op, value: b.kind === 'if' ? b.value : '', conds, out: o }, b.text ? { text: b.text } : {}));
        });
        to.push({ id: b.id, kind: b.kind === 'if' ? 'if' : 'else', field: b.field, op: b.op, value: b.value, conds: base.map(c => Object.assign({}, c)), out: 'ready' });
    });
    return out.concat(tail.slice(0, 1).map(b => Object.assign(b, { kind: out.length ? 'else' : 'always' })));
}

// Any stored readiness_rules value -> { version: 2, tree, est, types, status }.
function schedRulesToV2(raw) {
    const r = raw && typeof raw === 'object' ? raw : {};
    if (r.version === 2 && Array.isArray(r.tree)) {
        return {
            version: 2,
            tree: schedTreeToV2(r.tree),
            // The Equipment Status Tracker's own rules (ARC-691): the same
            // kind of tree, for Level 2 / 3 / 4, kept in the same value.
            est: { tree: schedTreeToV2(r.est && Array.isArray(r.est.tree) ? r.est.tree : []) },
            types: Array.isArray(r.types) ? r.types.map(String) : null,
            status: r.status && typeof r.status === 'object' ? r.status : null
        };
    }
    const tree = Object.keys(r).filter(k => Array.isArray(r[k])).map(name => {
        const leaves = [];
        r[name].forEach(c => (SCHED_OLD_LEAVES[c] || []).forEach(l => leaves.push(Object.assign({ id: schedNid('lf') }, l, { out: 'open' }))));
        return { id: schedNid('ac'), name, branches: schedBranchesToResults([{ id: schedNid('br'), kind: 'always', field: '', op: 'is', value: '', conds: [], leaves }]) };
    });
    return { version: 2, tree, est: { tree: [] }, types: null, status: null };
}

// A saved version 2 tree -> the tree as the editor and the Schedule use it.
function schedTreeToV2(list) {
    return list.filter(a => a && a.name).map(a => ({
                id: a.id || schedNid('ac'), name: String(a.name),
                branches: schedBranchesToResults((Array.isArray(a.branches) ? a.branches : []).map(b => {
                    const raw = (Array.isArray(b.leaves) ? b.leaves : []).filter(l => l && l.item);
                    // One text per branch (ARC-674). Text saved on a check
                    // before then (ARC-672) moves to its branch.
                    const own = String(b.text != null && String(b.text).trim() ? b.text : ((raw.find(l => l.text && String(l.text).trim()) || {}).text || ''));
                    return Object.assign({
                        id: b.id || schedNid('br'), kind: ['if', 'else', 'always'].includes(b.kind) ? b.kind : 'always',
                        field: b.field || '', op: b.op || 'is', value: b.value == null ? '' : String(b.value),
                        // An IF's checks (ARC-676), joined by AND / OR. Rules
                        // saved before then have one "cond".
                        conds: (Array.isArray(b.conds) ? b.conds : (b.cond ? [b.cond] : [])).filter(c => c && c.item)
                            .map((c, i) => { const x = Object.assign({}, c, { id: c.id || schedNid('cd') }, schedLeafStatesNorm(c)); return Object.assign(x, { op: schedCondOp(x), join: i && SCHED_JOINS[c.join] ? c.join : 'and' }); }),
                        leaves: raw.map(l => { const x = Object.assign({ id: l.id || schedNid('lf') }, l, { out: l.out === 'warn' || l.out === 'info' ? l.out : 'open' }, schedLeafStatesNorm(l)); delete x.text; return x; })
                    }, SCHED_OUTS.includes(b.out) && !raw.length ? { out: b.out } : {}, own.trim() ? { text: own } : {}, schedBranchBadge(b) ? { badge: schedBranchBadge(b) } : {});
                }))
            }));
}

// Checklist types to offer: saved list, else the gate type plus the
// project's own checklist type names.
function schedDefaultTypes() {
    const own = (schedReady.clTypes || []).filter(t => !/\b(tag|gate)\b/i.test(t));
    return [SCHED_GATE_TYPE].concat(own);
}

async function schedReadinessLoad() {
    const key = window.LP_CONFIG && LP_CONFIG.projectKey;
    if (!key || typeof _supabase === 'undefined') return;
    if (schedReady.loading && schedReady.promise) return schedReady.promise;
    // Loaded, or already failed for this project: don't load again on every
    // refresh (a failure would loop). Retry (button) or a Schedule reload does.
    if (schedReady.key === key && (schedReady.loaded || schedReady.error)) return;
    schedReady.loading = true;
    schedReady.key = key;
    schedReady.error = '';
    schedReady.promise = (async () => {
        try {
            const [rulesRes, dashRes, sealRes, groupsRes, sourceRes, lpRulesRes] = await Promise.all([
                _supabase.from('launchpad_schedule_config').select('readiness_rules').eq('project_key', key).maybeSingle(),
                _supabase.from('launchpad_dashboard_data').select('data, synced_at').eq('project_key', key).maybeSingle(),
                // Tamper Seals off for this project: no seal checks anywhere.
                LP_CONFIG.tablePrefix && (typeof lpModuleOn !== 'function' || lpModuleOn('tamperseals')) ? _supabase.from(T('Assets')).select('asset_name, status') : Promise.resolve({ data: [] }),
                // Phase rules (status groups). If they can't be read, the
                // built-in lists are used, as before.
                _supabase.from('launchpad_equipment_tracker_config').select('config').eq('project_key', key).maybeSingle(),
                // Schedule status source (ARC-659). Read on its own, so a
                // missing column (SQL not run) or a failed read leaves the
                // live behaviour on and nothing else is affected.
                Promise.resolve(_supabase.from('launchpad_schedule_config').select('status_source').eq('project_key', key).maybeSingle()).catch(e => ({ error: e })),
                // The Schedule's status rules (ARC-666), for the tamper seals
                // a rule asks to include. Read on its own, like the switch.
                Promise.resolve(_supabase.from('launchpad_schedule_config').select('phase_rules').eq('project_key', key).maybeSingle()).catch(e => ({ error: e }))
            ]);
            schedReady.lpRules = lpRulesRes && !lpRulesRes.error && lpRulesRes.data ? lpRulesRes.data.phase_rules || null : null;
            schedReady.engine = !!(sourceRes && !sourceRes.error && sourceRes.data && sourceRes.data.status_source === 'engine');
            await schedSheetLoad(key); // ARC-706: the synced LP_Data, for an Engine project
            if (groupsRes && groupsRes.error) console.warn('Phase rules could not be loaded; using the built-in status lists', groupsRes.error);
            schedSetGroups(groupsRes && !groupsRes.error && groupsRes.data ? groupsRes.data.config : null);
            // A failed read must not look like "no open items" (every line Ready).
            if (dashRes.error) throw dashRes.error;
            const noSealTable = sealRes && sealRes.error && (sealRes.error.code === 'PGRST205' || sealRes.error.code === '42P01' || /could not find the table|does not exist/i.test(sealRes.error.message || ''));
            if (sealRes && sealRes.error && !noSealTable) throw sealRes.error;
            if (rulesRes.error && rulesRes.error.code !== '42703') throw rulesRes.error;
            schedReady.rulesColumn = !(rulesRes.error && rulesRes.error.code === '42703');
            schedSetRules((rulesRes.data && rulesRes.data.readiness_rules) || {});
            const d = (dashRes.data && dashRes.data.data) || {};
            schedReady.syncedAt = (dashRes.data && dashRes.data.synced_at) || null;
            schedSetData(d, (!noSealTable && sealRes && sealRes.data) || []);
            schedReady.loaded = true;
        } catch (e) {
            console.warn('Readiness data could not be loaded', e);
            // Keep the last good data if there is any; otherwise lines show the
            // site Sheet's own Status. Retry or a Schedule reload tries again.
            schedReady.error = 'LaunchPad\'s open item checks could not be loaded. The Cx Status column still shows the site Sheet\'s status.';
        } finally {
            schedReady.loading = false;
            schedReadyNotice();
            if (typeof autoCleanUI === 'function') autoCleanUI();
        }
    })();
    return schedReady.promise;
}

function schedSetRules(raw) {
    schedReady.rules = raw || {};
    schedReady.cfg = schedRulesToV2(schedReady.rules);
}

// One label per asset (ARC-830), in the order given: its name, or when
// another asset has the same name "Name (Type)", and "Name (Type, id)" when
// the type is shared too. The central engine (assetLabels_ in Engine.gs) and
// sync/sync-dropdown-options.mjs label assets the same way: change all three
// together. assets: [{ name, type, id }].
function schedAssetLabels(assets) {
    const count = {}, countTyped = {};
    const typed = a => a.name + ' (' + (a.type || 'no type') + ')';
    assets.forEach(a => { count[a.name] = (count[a.name] || 0) + 1; countTyped[typed(a)] = (countTyped[typed(a)] || 0) + 1; });
    return assets.map(a => {
        if (count[a.name] < 2) return a.name;
        if (countTyped[typed(a)] < 2 || !a.id) return typed(a);
        return a.name + ' (' + (a.type || 'no type') + ', ' + a.id + ')';
    });
}

// Index the CxAlloy data by asset, plus the lists the rule editor offers.
// Assets with the same name (ARC-830) are each found by their label
// ("Name (Type)", as the asset dropdown lists them) and their equipment_id;
// the shared name itself finds all of them together, as it did before.
function schedSetData(d, sealRows) {
    schedReady.byNorm = new Map();
    const byKey = new Map();
    const fv = { 'Asset type': new Set(), 'Asset phase': new Set(), 'Area': new Set() };
    const eqs = (d.equipment || []).filter(e => e);
    const labels = schedAssetLabels(eqs.map(e => ({ name: String(e.name || '').trim(), type: String(e.type || '').trim(), id: String(e.equipment_id || '').trim() })));
    const shared = new Map();
    eqs.forEach((e, i) => {
        const rec = { eq: e, checklists: [], tests: [], issues: [] };
        byKey.set(String(e.equipment_id), rec);
        const name = String(e.name || '').trim();
        if (labels[i] !== name) {
            if (!shared.has(name)) shared.set(name, []);
            shared.get(name).push(rec);
        }
        [labels[i], labels[i] !== name ? '' : e.name, e.equipment_id, e.tag].forEach(n => { if (n) schedReady.byNorm.set(schedNorm(n), rec); });
        Object.keys(fv).forEach(f => { const v = schedFieldValue(f, rec); if (v) fv[f].add(v); });
    });
    // A shared name: every asset with it (filled as the items attach below).
    const both = new Map();
    shared.forEach((recs, name) => {
        const rec = { eq: recs[0].eq, checklists: [], tests: [], issues: [], shared: recs };
        both.set(name, rec);
        schedReady.byNorm.set(schedNorm(name), rec);
    });
    const attach = (list, field, nameField) => (list || []).forEach(x => {
        let rec = byKey.get(String(x.asset_key));
        if (!rec && x[nameField]) rec = schedReady.byNorm.get(schedNorm(x[nameField]));
        if (!rec) return;
        rec[field].push(x);
        const all = !rec.shared && both.get(String(rec.eq && rec.eq.name || '').trim());
        if (all) all[field].push(x);
    });
    attach(d.checklists, 'checklists', 'asset_name');
    attach(d.tests, 'tests', 'asset_name');
    attach(d.issues, 'issues', 'asset_name');
    const types = new Set();
    (d.checklists || []).forEach(c => { const t = String(c.type_name || '').trim(); if (t) types.add(t); });
    // The statuses and priorities CxAlloy actually uses, for Phase rules.
    // { name: count }, names as CxAlloy writes them.
    const seen = (list, f) => {
        const o = {};
        (list || []).forEach(x => { const v = String(x[f] == null ? '' : x[f]).trim(); if (v) o[v] = (o[v] || 0) + 1; });
        return o;
    };
    schedReady.values = { checklist: seen(d.checklists, 'status'), issueStatus: seen(d.issues, 'status'), issuePriority: seen(d.issues, 'priority'), testStatus: seen(d.tests, 'status'), checklistType: seen(d.checklists, 'type_name') };
    // Level 4 test titles, for Settings' Gate / Support keywords (ARC-701).
    schedReady.testNames = [...new Set((d.tests || []).filter(t => (schedLevelOf(t) || '4') === '4').map(t => String(t.name || '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b));
    schedReady.clTypes = [...types].sort();
    schedReady.fieldValues = {};
    Object.keys(fv).forEach(f => { schedReady.fieldValues[f] = [...fv[f]].sort(); });
    schedReady.seals = new Map();
    (sealRows || []).forEach(s => {
        const k = schedNorm(s.asset_name);
        if (!k) return;
        if (!schedReady.seals.has(k)) schedReady.seals.set(k, []);
        schedReady.seals.get(k).push(s);
    });
}

// The activity's rule (a tree node), or null.
function schedRuleFor(activity, cfg) {
    const a = schedLow(activity);
    if (!a) return null;
    const c = cfg || schedReady.cfg || schedRulesToV2(schedReady.rules);
    if (!cfg && !schedReady.cfg) schedReady.cfg = c;
    return (c.tree || []).find(x => schedLow(x.name) === a) || null;
}

const schedLevelOf = x => {
    const m = String(x.level || x.type || x.name || '').match(/(?:level|lvl|\bl)\s*-?\s*([234])/i);
    return m ? m[1] : null;
};

function schedFieldValue(field, rec) {
    const eq = (rec && rec.eq) || {};
    const k = (SCHED_FIELD_KEYS[field] || []).find(x => eq[x] != null && String(eq[x]).trim() !== '');
    return k ? String(eq[k]).trim() : '';
}

// The branch a line follows: Always straight away, else the first IF whose
// field matches the asset, else Otherwise; null when none applies.
// An IF's checks joined by AND, OR or AND/OR (ARC-676):
//   AND     both hold
//   OR      exactly one holds, not both
//   AND/OR  either or both hold
// AND binds first, then OR and AND/OR are taken left to right.
const SCHED_JOINS = { and: 'AND', xor: 'OR', or: 'AND/OR' };
function schedCondsHold(conds, rec, assetText, status) {
    const groups = [];
    conds.forEach((c, i) => { if (!i || c.join !== 'and') groups.push({ join: c.join, list: [] }); groups[groups.length - 1].list.push(c); });
    const holds = c => {
        if (c.op === 'empty') return schedLeafAll(c, rec).length === 0;
        const n = schedLeafHits(c, rec, assetText, status).length;
        return c.op === 'none' ? n === 0 : n > 0;
    };
    return groups.reduce((acc, g, i) => {
        const v = g.list.every(holds);
        return !i ? v : g.join === 'xor' ? acc !== v : acc || v;
    }, false);
}
// An IF tests a check (ARC-673): it holds when the check finds any item
// (op 'any') or none ('none'), or (op 'empty', ARC-710) when the asset has no
// checklists / tests of that level and type at all, whatever their status. Branches saved before then test an asset
// field ("Area is ..."), and still work until changed.
function schedPickBranch(act, rec, assetText, status) {
    for (const b of (act && act.branches) || []) {
        if (b.kind === 'always') return b;
        if (b.kind !== 'if') continue;
        const hasConds = !!(b.conds && b.conds.length);
        if (!hasConds && !b.field) continue;
        const fieldOk = !b.field || schedLow(schedFieldValue(b.field, rec)) === schedLow(b.value);
        if (fieldOk && (!hasConds || schedCondsHold(b.conds, rec, assetText, status))) return b;
    }
    return ((act && act.branches) || []).find(b => b.kind === 'else') || null;
}

function schedClBucket(c, status) {
    if (c.is_verified === true) return 'Cx complete';
    const s = schedLow(c.status);
    const st = status || schedStatusBuckets();
    for (const b of ['Cx complete', 'Closed', 'Open']) if ((st[b] || []).some(x => schedLow(x) === s)) return b;
    return 'Open';
}

// Issues, by the phase rules: open by status, gating by priority.
function schedIssueClosed(i) {
    const s = schedLow(i.status);
    return schedGroups().issueStatus.closed.some(x => schedLow(x) === s);
}
// A test's group (ARC-698): Complete when its status is in the Complete
// list, else Open (a status in neither list counts as Open, as for checklists).
function schedTestBucket(t) {
    const s = schedLow(t.status);
    return schedGroups().testStatus.closed.some(x => schedLow(x) === s) ? 'Complete' : 'Open';
}

function schedIssueOpen(i) {
    const s = schedLow(i.status);
    return schedGroups().issueStatus.open.some(x => schedLow(x) === s);
}

function schedTypeMatch(ctype, c) {
    if (!ctype || ctype === 'Any type') return true;
    const t = schedLow(c.type_name || c.checklist_type);
    if (ctype === SCHED_GATE_TYPE) return schedIsGateCl(c);
    if (ctype === SCHED_SUPPORT_TYPE) return !schedIsGateCl(c);
    return t === schedLow(ctype);
}
// Support (ARC-667): every checklist at the level that isn't its Gate.
const SCHED_SUPPORT_TYPE = 'Support';
// Is a level's Gate turned on (Phase rules > Checklist types)? On unless
// switched off.
function schedGateOn(lv) {
    const cfg = schedReady.groupsConfig;
    return !(cfg && cfg['showL' + String(lv).replace(/^L/i, '') + 'Gate'] === false);
}
// A Gate checklist: its level's Gate is on and its type is a Gate type (set
// in Phase rules, ARC-665), else, with none set, "Tag" or "Gate" in the name.
function schedIsGateCl(c) {
    const lv = schedClLevel(c);
    if (lv && !schedGateOn(lv)) return false;
    const t = schedLow(c.type_name || c.checklist_type);
    const gates = schedGateTypes();
    return gates ? gates.has(t) : /\b(tag|gate)\b/.test(t);
}
// A checklist's level (ARC-717): the level whose Gate or Support types
// (Phase rules > Checklist types) list its type, else L2/L3/L4 in its type
// or name (schedLevelOf). Types such as "Pre-Functional" name no level.
function schedClLevel(c) {
    const g = schedReady.groupsConfig && schedReady.groupsConfig.checklistTypeGroups;
    const t = schedLow(c && (c.type_name || c.checklist_type));
    if (t && g && typeof g === 'object') {
        for (const lv of ['2', '3', '4']) {
            if (['l' + lv + 'Gate', 'l' + lv + 'Supp'].some(k => schedListNames(g[k]).some(n => schedLow(n) === t))) return lv;
        }
    }
    return schedLevelOf(c);
}
// The checklist type names in an L2/L3/L4 Gate group (Phase rules,
// checklistTypeGroups in the tracker config), or null if none are set.
function schedGateTypes() {
    const g = schedReady.groupsConfig && schedReady.groupsConfig.checklistTypeGroups;
    if (!g || typeof g !== 'object') return null;
    const names = ['l2Gate', 'l3Gate', 'l4Gate'].reduce((a, k) => a.concat(Array.isArray(g[k]) ? g[k] : []), []).map(schedLow).filter(Boolean);
    return names.length ? new Set(names) : null;
}

// Level 4 Gate / Support tests (ARC-701): by keywords in the test's title
// (Settings > Open item rules > Level 4 tests; testTypeKeywords in the
// tracker config), not a checklist type. Gate: the title contains a Gate
// keyword (and L4 Gate is on). Support: it contains a Support keyword, or,
// with no Support keywords, it isn't Gate. Case is ignored.
function schedTestKeywords() {
    const k = schedReady.groupsConfig && schedReady.groupsConfig.testTypeKeywords;
    return { gate: schedListNames(k && k.l4Gate), supp: schedListNames(k && k.l4Supp) };
}
function schedTestKind(t, kw, gateOn) {
    kw = kw || schedTestKeywords();
    const n = schedLow(t && t.name);
    const has = list => list.some(x => schedLow(x) && n.includes(schedLow(x)));
    if ((gateOn === undefined ? schedGateOn('4') : gateOn) && has(kw.gate)) return 'gate';
    if (kw.supp.length ? has(kw.supp) : true) return 'support';
    return '';
}
function schedTestTypeMatch(ctype, t) {
    if (!ctype || ctype === 'Any type') return true;
    const k = schedTestKind(t);
    return ctype === SCHED_GATE_TYPE ? k === 'gate' : ctype === SCHED_SUPPORT_TYPE ? k === 'support' : true;
}

// Seal states for the open item rules, from the Tamper Seal log's own
// mapping (tsState in tamperseals-ui.js), so both screens agree.
const SCHED_SEAL_STATE = { 'Broken': 'failure', 'Not applied': 'notStarted', 'Re-inspection due': 'inProgress' };
const schedSealIs = (s, label) => typeof tsState === 'function' && tsState(s && s.status) === SCHED_SEAL_STATE[label];
// A priority is Gating when it is, or contains, a Gating entry (the way the
// Sheet matches them), unless it is listed as Non-gating word for word.
function schedGatingIssue(i) {
    const p = schedLow(i.priority);
    if (!p) return false;
    const g = schedGroups().issuePriority;
    if (g.nonGating.some(x => schedLow(x) === p)) return false;
    return g.gating.some(x => schedLow(x) && p.includes(schedLow(x)));
}

// Phase status (ARC-682): a condition on another phase's result for the
// same asset, worked out from that phase's own open item rules. "phase" is
// the activity's name (Level 2 ...); its states are these results.
const SCHED_PHASE_STATES = { 'Ready': 'ready', 'Complete': 'complete', 'Open item': 'open', 'Warning': 'warn', 'Info': 'info', 'Text': 'text', 'No rule matched': 'none' };
// The rules a phase condition reads: the Settings draft while previewing,
// else the saved ones. The activities being worked out, so a phase that
// (through others) reads itself finds "No rule matched" instead of looping.
let schedPhaseCfg = null;
const schedPhaseStack = [];
function schedPhaseResult(phase, rec, assetText) {
    const name = schedLow(phase);
    if (!name || schedPhaseStack.includes(name)) return 'none';
    const act = schedRuleFor(phase, schedPhaseCfg || undefined);
    if (!act) return 'none';
    schedPhaseStack.push(name);
    try {
        const r = schedLineResult(act, rec, assetText);
        return r.branch ? r.out : 'none';
    } finally { schedPhaseStack.pop(); }
}

// Checklist check state -> status bucket (schedClBucket).
const SCHED_CL_STATE = { 'Open': 'Open', 'Not closed': 'Open', 'Ready to walk': 'Closed', 'Closed': 'Cx complete' };

// A check can look for several states at once (ARC-671): "states" lists
// them; rules saved before then have one "state". "state" is kept as the
// first, so older readers still work.
function schedLeafStates(lf) {
    const s = Array.isArray(lf && lf.states) && lf.states.length ? lf.states : [lf && lf.state != null ? lf.state : ''];
    return s.map(String).filter((x, i, a) => a.indexOf(x) === i);
}
function schedLeafStatesNorm(l) {
    // Level 4 is tests (ARC-698): an L4 checklist check reads as an L4 test
    // check, Open as Open, Ready to walk and Closed as Complete. A test
    // check's "Not passed" (before then) is Open.
    const toTest = l.item === 'checklist' && String(l.level || '').toUpperCase() === 'L4';
    const item = toTest ? 'test' : l.item;
    const map = x => item === 'checklist' ? (x === 'Not closed' ? 'Open' : x)
        : item === 'test' ? (toTest ? (x === 'Ready to walk' || x === 'Closed' ? 'Complete' : 'Open') : (x === 'Not passed' ? 'Open' : x))
        : x;
    // "Not closed" counted the same checklists as Open (ARC-669).
    const s = schedLeafStates(l).map(map).filter((x, i, a) => a.indexOf(x) === i);
    // A Gate or Support L4 checklist check keeps it: Gate / Support tests by keyword (ARC-701).
    const keep = l.ctype === SCHED_GATE_TYPE || l.ctype === SCHED_SUPPORT_TYPE;
    return toTest ? { item: 'test', ctype: keep ? l.ctype : undefined, states: s, state: s[0] } : { states: s, state: s[0] };
}

// A condition's op (ARC-710). 'any' / 'none': items in its states, found or
// not. 'empty' (checklists and tests only; on anything else it reads as
// 'none'): the asset has none of that level
// and type at all, whatever their status ("IF none exist").
const SCHED_EMPTY_ITEMS = ['checklist', 'test'];
function schedCondOp(c) {
    return c.op === 'empty' ? (SCHED_EMPTY_ITEMS.includes(c.item) ? 'empty' : 'none') : c.op === 'none' ? 'none' : 'any';
}
// Every checklist / test of a check's level and type on an asset, any status.
function schedLeafAll(lf, rec) {
    const lv = String(lf.level || '').replace(/\D/g, '');
    if (lf.item === 'checklist') return ((rec && rec.checklists) || []).filter(c => schedClLevel(c) === lv && schedTypeMatch(lf.ctype, c));
    if (lf.item === 'test') return ((rec && rec.tests) || []).filter(t => (schedLevelOf(t) || '4') === lv && schedTestTypeMatch(lf.ctype, t));
    return [];
}

// What one check finds on an asset: everything in any of its states.
function schedLeafHits(lf, rec, assetText, status) {
    const out = [];
    schedLeafStates(lf).forEach(st => schedLeafHitsFor(lf, st, rec, assetText, status).forEach(x => { if (!out.includes(x)) out.push(x); }));
    return out;
}
function schedLeafHitsFor(lf, state, rec, assetText, status) {
    const cl = (rec && rec.checklists) || [];
    const ts = (rec && rec.tests) || [];
    const is = (rec && rec.issues) || [];
    const lv = String(lf.level || '').replace(/\D/g, '');
    if (lf.item === 'checklist') {
        // Open / Ready to walk / Closed are the Phase rules checklist groups
        // (ARC-669). "Not Cx complete" is only on rules saved before then.
        const want = SCHED_CL_STATE[state] || 'Open';
        return cl.filter(c => schedClLevel(c) === lv && schedTypeMatch(lf.ctype, c) && (() => {
            const b = schedClBucket(c, status);
            return state === 'Not Cx complete' ? b !== 'Cx complete' : b === want;
        })());
    }
    if (lf.item === 'test') {
        // Open / Complete by the Phase rules test status lists (ARC-698); a
        // test with no level in its name is a Level 4 test.
        const want = state === 'Complete' ? 'Complete' : 'Open';
        return ts.filter(t => (schedLevelOf(t) || '4') === lv && schedTestTypeMatch(lf.ctype, t) && (state === 'Failed' ? /fail/i.test(t.status || '') : schedTestBucket(t) === want));
    }
    if (lf.item === 'issue') {
        // Open or Closed by the Phase rules issue status lists (ARC-675).
        const inState = state === 'Closed' ? schedIssueClosed : schedIssueOpen;
        return is.filter(i => inState(i) && (lf.sev === 'Gating' ? schedGatingIssue(i) : lf.sev === 'Non-gating' ? !schedGatingIssue(i) : true));
    }
    if (lf.item === 'seal') {
        const seals = schedReady.seals.get(schedNorm(assetText)) || (rec && rec.eq ? schedReady.seals.get(schedNorm(rec.eq.name)) : null) || [];
        return SCHED_SEAL_STATE[state] ? seals.filter(s => schedSealIs(s, state)) : [];
    }
    if (lf.item === 'phase') {
        const want = SCHED_PHASE_STATES[state];
        if (!want) return [];
        const got = schedPhaseResult(lf.phase, rec, assetText);
        return got === want ? [{ phase: lf.phase, result: state }] : [];
    }
    return [];
}

// A level's status name (Settings > Schedule > Equivalent activity
// statuses, ARC-721), else the level itself ("L2"). ARC-729.
function schedLevelName(level) {
    const eq = typeof equivalentActivitiesConfig === 'object' && equivalentActivitiesConfig ? equivalentActivitiesConfig : {};
    const n = eq.names && typeof eq.names === 'object' ? String(eq.names[String(level || '').toUpperCase()] || '').replace(/\s+/g, ' ').trim() : '';
    return n || level;
}

// "L2 checklists: 2 open", the Status column's wording.
function schedLeafLabel(lf, n) {
    // "IF none exist" (ARC-710): "L2 Gate (Tag) checklists: none exist".
    if (n === 'empty' && lf.item === 'checklist') return `${schedLevelName(lf.level)} ${lf.ctype && lf.ctype !== 'Any type' ? lf.ctype + ' ' : ''}checklists: none exist`;
    if (n === 'empty' && lf.item === 'test') return `${schedLevelName(lf.level)} ${lf.ctype === SCHED_GATE_TYPE ? 'Gate ' : lf.ctype === SCHED_SUPPORT_TYPE ? 'Support ' : ''}tests: none exist`;
    if (lf.item === 'checklist') {
        const t = lf.ctype && lf.ctype !== 'Any type' ? lf.ctype + ' ' : '';
        const w = schedLeafStates(lf).map(s => s === 'Not Cx complete' ? 'not Cx complete' : s === 'Ready to walk' ? 'ready to walk' : s === 'Closed' ? 'closed' : 'open').join(' or ');
        return `${schedLevelName(lf.level)} ${t}checklists: ${n} ${w}`;
    }
    if (lf.item === 'test') return `${schedLevelName(lf.level)} ${lf.ctype === SCHED_GATE_TYPE ? 'Gate ' : lf.ctype === SCHED_SUPPORT_TYPE ? 'Support ' : ''}tests: ${n} ${schedLeafStates(lf).map(s => s === 'Failed' ? 'failed' : s === 'Complete' ? 'complete' : 'open').join(' or ')}`;
    if (lf.item === 'issue') return `${lf.sev === 'Gating' ? 'Gating Issues' : lf.sev === 'Non-gating' ? 'Non-Gating Issues' : 'Issues'}: ${n} ${schedLeafStates(lf).join(' or ').toLowerCase()}`;
    if (lf.item === 'seal') return `Tamper seals: ${n} ${schedLeafStates(lf).join(' or ').toLowerCase()}`;
    if (lf.item === 'phase') return `${lf.phase || 'Phase'} status ${n === 'none' ? 'is not' : 'is'} ${schedLeafStates(lf).join(' or ')}`;
    return `${lf.item}: ${n}`;
}

// A branch's own text (ARC-674): shown on the Schedule instead of the
// conditions' wording. {n} is the number of items its conditions found;
// {1}, {2}, ... the number the 1st, 2nd, ... condition found. Only
// conditions set to list count towards {n}.
function schedBranchOwnText(branch, ev) {
    const t = branch ? String(branch.text || '').trim() : '';
    if (!t) return '';
    return t.replace(/\{n\}/gi, String(ev.total)).replace(/\{(\d+)\}/g, (m, k) => String(ev.counts[+k - 1] == null ? m : ev.counts[+k - 1]));
}

// One line through an activity's rule: the branch followed and each check's hits.
function schedEvalActivity(act, rec, assetText, cfg) {
    // Checklist buckets come from Settings > Schedule > Phase rules (ARC-632).
    const status = schedStatusBuckets();
    const branch = schedPickBranch(act, rec, assetText, status);
    const conds = (branch && branch.conds) || [];
    // A "none exist" condition (ARC-710) finds nothing to list.
    const lists = conds.map(c => c.op === 'empty' ? [] : schedLeafHits(c, rec, assetText, status));
    // What the branch's listed "any" conditions found, each item once
    // (ARC-677). A condition set not to list (list: false) only decides.
    const listed = c => c.op !== 'none' && c.op !== 'empty' && c.list !== false;
    const seen = new Set();
    const hits = !branch || branch.out === 'ready' || branch.out === 'complete' || branch.out === 'text' ? [] : conds.map((c, i) => {
        if (!listed(c)) return null;
        const list = lists[i].filter(x => !seen.has(x) && seen.add(x));
        return { leaf: c, list, warn: branch.out === 'warn', info: branch.out === 'info', label: schedLeafLabel(c, list.length) };
    }).filter(Boolean);
    return { branch, hits, counts: lists.map(l => l.length), total: new Set([].concat(...lists.filter((l, i) => listed(conds[i])))).size };
}

// A line's result from an activity's rule (ARC-677): the branch followed,
// what it found, and what it shows. Used by the Schedule and the preview.
function schedLineResult(act, rec, assetText) {
    const ev = schedEvalActivity(act, rec, assetText);
    const out = ev.branch ? ev.branch.out || 'open' : 'ready';
    const text = schedBranchOwnText(ev.branch, ev);
    const labels = ev.hits.filter(h => h.list.length).map(h => h.label);
    if (out === 'text') {
        // Only the typed text (ARC-684); open when it badges red.
        const open = !!text && typeof scheduleValueBadge === 'function' && scheduleValueBadge(text) === 'failure';
        return { ready: !open, complete: false, out, text, items: open ? [text] : [], warnings: [], info: !open && text ? [text] : [], branch: ev.branch, hits: ev.hits };
    }
    const shown = text ? [text] : (labels.length ? labels : (ev.branch ? [schedBranchText(ev.branch).replace(/^IF /, '')] : []));
    return {
        ready: out !== 'open', complete: out === 'complete', out, text,
        items: out === 'open' ? shown : [], warnings: out === 'warn' ? shown : [], info: out === 'info' ? shown : [],
        branch: ev.branch, hits: ev.hits
    };
}

// Readiness for a schedule line ({activity, asset}).
//   null              no rule for this activity (the line shows Ready)
//   {noMatch: true}   rule set, but the asset isn't in the CxAlloy data
//                     (nothing to check, so the line shows Ready)
//   {ready, items[], warnings[], byCat, cats[], rec, branch, hits[]}
//     items are open items ("L2 checklists: 2 open"); warnings are checks
//     set to "Warning" that found something (the line stays Ready);
//     info lists checks set to "Info" (ARC-668): shown, never an issue.
//     byCat maps each check (cats = check ids) to what it found.
// Schedule status source (ARC-659), set per project in Settings > Schedule
// > Phase rules:
//   'live' (default): LaunchPad's open item rules mark each line, as before.
//   'engine': the line's status (worked out by the central engine from the
//   Schedule phase rules, read from the site Sheet) marks it. The open item
//   rules are kept but not used. A line is open when its status shows as a
//   red (failure) badge under the Status badge rules, e.g. "L2 Open: ..." or
//   "L2 Incomplete"; anything else, or no status, is ready.
// The live version stays exactly as it was until an admin switches a
// project over, and can be switched back at any time.
const schedStripHtml = t => String(t == null ? '' : t).replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
// "L2", "L3", "L4" or a level's status name (Settings > Schedule >
// Equivalent activity statuses, ARC-721), as a regular expression group.
function schedLevelPrefix() {
    const eq = typeof equivalentActivitiesConfig === 'object' && equivalentActivitiesConfig ? equivalentActivitiesConfig : {};
    const names = Object.values((eq.names && typeof eq.names === 'object') ? eq.names : {})
        .map(n => String(n || '').replace(/\s+/g, ' ').trim()).filter(Boolean)
        .map(n => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+'));
    return '(?:L[234]' + names.map(n => '|' + n).join('') + ')';
}

function schedEngineResult(r) {
    const text = schedStripHtml(schedLineStatus(r));
    if (!text) return { engine: true, ready: true, noStatus: true, status: '', items: [], warnings: [] };
    const tone = typeof scheduleValueBadge === 'function' ? scheduleValueBadge(text) : '';
    // The engine's own wording (ARC-706; engine README, "Branch result") says
    // what it is, whatever the Status badge keywords: "L2 Open: ..." is open;
    // "L2 Ready", "L2 Ready - Warning: ...", "L2 Ready: ..." and
    // "L2 Completed" are not. Other wording (a Text branch, Phase Rules LP
    // results such as "L2 Incomplete") goes by the badge: red is open.
    // A level's status name (Settings, ARC-721) is read as its "L2".
    const lvl = schedLevelPrefix();
    const engOpen = new RegExp('^' + lvl + ' Open\\b', 'i').test(text);
    const engDone = new RegExp('^' + lvl + ' Completed\\b', 'i').test(text);
    const engReady = engDone || new RegExp('^' + lvl + ' Ready\\b', 'i').test(text);
    const open = engOpen || (!engReady && tone === 'failure');
    // "L2 Open: Open CHK(s): CL-1, CL-2 | Open Gating Issue(s): ISS-1", or
    // the engine's bullet lines from the Open item rules (ARC-681):
    // "L2 Open: • Checklists: 8728, 8729 • Issues: ISS-1"
    const i = text.indexOf(':');
    const parts = (i === -1 ? '' : text.slice(i + 1)).split(/[|\u2022]/).map(x => x.trim()).filter(Boolean);
    const items = open ? (parts.length ? parts : [text]) : [];
    // What the rule that gave this status asks to list (ARC-666), beyond the
    // engine's open checklists and Gating issues, which are in the text.
    const x = schedEngineExtras(r, text);
    return { engine: true, ready: !open && !x.open.length, complete: engDone && !x.open.length, status: text, items: items.concat(x.open), info: x.info, warnings: [] };
}
// The rule (Schedule status rules) whose Resulting Status starts this
// line's status, for its phase, and what it asks to list; null if none.
function schedEngineRule(r, text) {
    const t = schedReady.lpRules;
    if (!t || !Array.isArray(t.headers) || !Array.isArray(t.rows)) return null;
    const h = t.headers.map(x => String(x == null ? '' : x).toLowerCase().trim());
    const col = f => h.findIndex(f);
    const iPhase = col(x => x.includes('phase') && !x.includes('chk'));
    const iRes = col(x => x.includes('result'));
    const lv = schedLevelOf({ name: r.activity });
    if (iRes === -1 || !lv) return null;
    const yes = v => v === true || String(v).trim().toUpperCase() === 'TRUE';
    const low = String(text).toLowerCase();
    const row = t.rows.find(x => Array.isArray(x) && yes(x[0]) && (iPhase === -1 || String(x[iPhase] || '').trim().toUpperCase() === 'L' + lv)
        && String(x[iRes] || '').trim() && low.startsWith(String(x[iRes]).trim().toLowerCase()));
    if (!row) return null;
    const on = f => { const i = col(f); return i !== -1 && yes(row[i]); };
    return { lv, ready: on(x => x.includes('include ready')), closed: on(x => x.includes('include closed')), nonGating: on(x => x.includes('include non')), intact: on(x => x.includes('include intact')), broken: on(x => x.includes('include broken')) };
}
function schedEngineExtras(r, text) {
    const out = { open: [], info: [] };
    const rule = schedEngineRule(r, text);
    if (!rule) return out;
    const rec = schedReady.byNorm.get(schedNorm(r.asset));
    const ref = x => x.name || x.number || x.id || '';
    const list = (label, xs) => xs.length ? `${label}: ${xs.map(ref).filter(Boolean).join(', ') || xs.length}` : '';
    const cl = ((rec && rec.checklists) || []).filter(c => schedClLevel(c) === rule.lv);
    if (rule.ready) { const t = list('Ready to walk CHK(s)', cl.filter(c => schedClBucket(c) === 'Closed')); if (t) out.info.push(t); }
    if (rule.closed) { const t = list('Closed CHK(s)', cl.filter(c => schedClBucket(c) === 'Cx complete')); if (t) out.info.push(t); }
    if (rule.nonGating) { const t = list('Open Non-Gating Issue(s)', ((rec && rec.issues) || []).filter(i => schedIssueOpen(i) && !schedGatingIssue(i))); if (t) out.open.push(t); }
    const seals = schedReady.seals.get(schedNorm(r.asset)) || (rec && rec.eq ? schedReady.seals.get(schedNorm(rec.eq.name)) : null) || [];
    const st = s => typeof tsState === 'function' ? tsState(s && s.status) : '';
    if (rule.broken) { const n = seals.filter(s => st(s) === 'failure').length; if (n) out.open.push(`Tamper seals broken: ${n}`); }
    if (rule.intact) { const n = seals.filter(s => st(s) === 'success').length; if (n) out.info.push(`Tamper seals intact: ${n}`); }
    return out;
}

function schedReadinessForLine(r) {
    if (!schedReady.loaded) return null;
    if (schedReady.engine) return schedEngineResult(r);
    const act = schedRuleFor(r.activity);
    if (!act) return null;
    const cats = [];
    act.branches.forEach(b => (b.conds || []).forEach(c => cats.push(c.id)));
    const rec = schedReady.byNorm.get(schedNorm(r.asset));
    if (!rec && !schedReady.seals.has(schedNorm(r.asset))) return { noMatch: true, ready: true, items: [], warnings: [], cats };
    const res = schedLineResult(act, rec, r.asset);
    const byCat = {};
    res.hits.forEach(h => { byCat[h.leaf.id] = h.list; });
    return Object.assign(res, { byCat, cats: res.hits.map(h => h.leaf.id), rec });
}

// Ready unless a rule found open items: lines with no rule, or whose asset
// isn't in the CxAlloy data, count as Ready (product owner, 2026-12-01).
// A line the rules mark Complete (ARC-678) is done, not Ready.
function schedLineIsReady(res) {
    return !!schedReady.loaded && (!res || !!res.noMatch || (!!res.ready && !res.complete));
}
function schedLineIsComplete(res) {
    return !!schedReady.loaded && !!(res && res.complete);
}

// The status badge the open item rules set for a line's Cx Status (ARC-687,
// ARC-693): the badge on the branch the line follows, or '' to use the
// Status badge rules. Read from the rules in either status source, since the engine
// writes the status from these same rules.
function schedRuleBranch(activity, asset, res) {
    if (!schedReady.loaded) return null;
    if (res && !res.engine && res.branch) return res.branch;
    const act = schedRuleFor(activity);
    if (!act) return null;
    const rec = schedReady.byNorm.get(schedNorm(asset));
    if (!rec && !schedReady.seals.has(schedNorm(asset))) return null;
    return schedEvalActivity(act, rec, asset).branch || null;
}
function schedRuleTone(activity, asset, res) {
    const branch = schedRuleBranch(activity, asset, res);
    return schedBranchBadge(branch);
}

function schedReadinessForRow(row) {
    return schedReadinessForLine({ activity: schedCellValue(row, 3), asset: schedCellValue(row, 4), status: schedCellValue(row, 5) });
}

// The open items behind each old check key, for one asset (asset panel).
function schedOpenByCat(rec, assetText) {
    const out = {};
    const cl = (rec && rec.checklists) || [];
    const ts = (rec && rec.tests) || [];
    const is = (rec && rec.issues) || [];
    const clOpen = lv => cl.filter(c => schedClLevel(c) === lv && schedClBucket(c) === 'Open');
    out.chkL2 = clOpen('2'); out.chkL3 = clOpen('3'); out.chkL4 = clOpen('4');
    const notPassed = lv => ts.filter(t => (schedLevelOf(t) || '3') === lv && String(t.status || '').toLowerCase() !== 'passed');
    out.tstL3 = notPassed('3'); out.tstL4 = notPassed('4');
    out.tstFail = ts.filter(t => /fail/i.test(t.status || ''));
    const issOpen = is.filter(schedIssueOpen);
    out.issGating = issOpen.filter(schedGatingIssue);
    out.issNon = issOpen.filter(i => !schedGatingIssue(i));
    const seals = schedReady.seals.get(schedNorm(assetText)) || (rec && rec.eq ? schedReady.seals.get(schedNorm(rec.eq.name)) : null) || [];
    out.sealBroken = seals.filter(s => schedSealIs(s, 'Broken'));
    out.sealNotApplied = seals.filter(s => schedSealIs(s, 'Not applied'));
    out.sealReinspect = seals.filter(s => schedSealIs(s, 'Re-inspection due'));
    return out;
}

// ---------- Sheet status ----------
// The Status column shows the site Sheet's status for the line's Activity
// (Level 2/3/4) and Asset. Live projects read it as the live version does:
// the per-line Sheet lookup saved on the line (product owner, 2026-12-03).
// A project whose Schedule status source is Engine (ARC-706) reads the synced
// copy of the Sheet's LP_Data instead (launchpad_lp_status, filled by the
// sync job every 30 minutes); a line it has no row for keeps its saved status.
const schedSheetNorm = v => String(v == null ? '' : v).trim().replace(/\s+/g, ' ').toLowerCase();
async function schedSheetLoad(key) {
    if (!schedReady.engine) { schedReady.sheet = new Map(); schedReady.sheetSyncedAt = null; schedReady.sheetKey = key; return; }
    try {
        const { data, error } = await _supabase.from('launchpad_lp_status').select('rows, synced_at').eq('project_key', key).maybeSingle();
        if (error) throw error;
        const m = new Map();
        ((data && data.rows) || []).forEach(r => { if (r && r.asset) m.set(schedSheetNorm(r.phase) + '|' + schedSheetNorm(r.asset), { status: String(r.status || ''), link: String(r.link || '') }); });
        schedReady.sheet = m;
        schedReady.sheetSyncedAt = (data && data.synced_at) || null;
    } catch (e) {
        // Not set up yet (sync/lp_status.sql) or not readable: keep the saved status.
        if (!(e && (e.code === 'PGRST205' || e.code === '42P01'))) console.warn('The synced Sheet status could not be loaded; lines show their saved status.', e);
        schedReady.sheet = new Map();
        schedReady.sheetSyncedAt = null;
    }
    schedReady.sheetKey = key;
}
// The Sheet's own wording is shown as is, as the live version shows it
// (product owner, 2026-12-03), except "No Rule Matched / N/A", which shows
// as Ready (product owner, 2026-12-07): no rule holding anything back means
// the line is ready.
const SCHED_NO_RULE = /^\s*no rule matched/i;
const schedIsNoRule = t => SCHED_NO_RULE.test(String(t == null ? '' : t).replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' '));
const schedShownStatus = t => schedIsNoRule(t) ? 'Ready' : t;
// The Sheet's status for an Activity and Asset, or null if none is synced.
// The phase the Sheet is asked for: "Level 2/3/4" for an activity listed as
// equivalent to that level (Schedule settings), else the activity itself,
// as the per-line lookup does.
function schedSheetPhase(activity) {
    const a = schedSheetNorm(activity);
    const eq = typeof equivalentActivitiesConfig === 'object' && equivalentActivitiesConfig ? equivalentActivitiesConfig : {};
    const lv = ['L2', 'L3', 'L4'].find(l => (eq[l] || []).some(v => schedSheetNorm(v) === a));
    return lv ? 'level ' + lv.slice(1) : a;
}
function schedSheetStatus(activity, asset) {
    if (!schedReady.sheet || !schedReady.sheet.size || !asset) return null;
    const s = schedReady.sheet.get(schedSheetPhase(activity) + '|' + schedSheetNorm(asset));
    return s && s.status ? Object.assign({}, s, { status: schedShownStatus(s.status) }) : null;
}
// A line's status text: the synced Sheet status, else what's saved on the line.
function schedLineStatus(r) {
    const s = r ? schedSheetStatus(r.activity, r.asset) : null;
    return s ? s.status : (r ? schedShownStatus(r.status) : '');
}

// ---------- Status column ----------
// A status drawn over the cell hides the cell's own link, so the cell itself
// opens the CxAlloy link (ARC-708): the synced LP_Data link, else the one
// saved in the cell. Click, or Enter when focused. '' removes it.
function schedStatusLink(cell, link) {
    const ok = /^https?:\/\//i.test(String(link || ''));
    if (ok) {
        cell.setAttribute('data-lp-link', link);
        cell.setAttribute('role', 'link');
        cell.setAttribute('tabindex', '0');
    } else if (cell.hasAttribute('data-lp-link')) {
        ['data-lp-link', 'role', 'tabindex'].forEach(a => cell.removeAttribute(a));
    }
}
function schedStatusLinkOpen(e) {
    const cell = e.target && e.target.closest && e.target.closest('.status-cell[data-lp-link]');
    if (!cell || !cell.hasAttribute('data-lp-ready')) return;
    if (e.type === 'keydown' && e.key !== 'Enter') return;
    e.preventDefault();
    window.open(cell.getAttribute('data-lp-link'), '_blank', 'noopener');
}
document.addEventListener('click', schedStatusLinkOpen);
document.addEventListener('keydown', schedStatusLinkOpen);

// The cell's saved HTML is never changed here. When the Sheet's status is
// synced, it is drawn over the cell (data-lp-ready="sheet", data-lp-text,
// data-lp-tone from the Status badge rules; css/launchpad-schedule.css);
// otherwise the saved status shows as before. LaunchPad's open item rules
// don't change the column: they mark the row (data-lp-rules) for the hover,
// the week counts and the "Ready activities" filter, and list in the panel.
function schedPaintReadiness() {
    document.querySelectorAll('#main-content-area .cell-row').forEach(row => {
        const cell = row.querySelector('.status-cell[data-col-index="5"]');
        if (!cell) return;
        if (!lpRowIsLine(row)) { ['data-lp-ready', 'data-lp-text', 'data-lp-tone', 'data-lp-rules', 'title'].forEach(a => cell.removeAttribute(a)); schedStatusLink(cell, ''); return; }
        const sheet = schedSheetStatus(schedCellValue(row, 3), schedCellValue(row, 4));
        // The link saved in the cell (the per-line lookup's CxAlloy link).
        const saved = cell.querySelector('a[href]');
        const savedLink = saved ? saved.getAttribute('href') : '';
        if (sheet) {
            cell.setAttribute('data-lp-ready', 'sheet');
            cell.setAttribute('data-lp-text', sheet.status);
            const tone = typeof scheduleValueBadge === 'function' ? scheduleValueBadge(sheet.status) : '';
            if (tone) cell.setAttribute('data-lp-tone', tone); else cell.removeAttribute('data-lp-tone');
            schedStatusLink(cell, sheet.link || savedLink);
        } else if (schedIsNoRule(cell.textContent)) {
            // The Status saved on the line says no rule matched: show Ready.
            cell.setAttribute('data-lp-ready', 'sheet');
            cell.setAttribute('data-lp-text', 'Ready');
            const tone = typeof scheduleValueBadge === 'function' ? scheduleValueBadge('Ready') : '';
            if (tone) cell.setAttribute('data-lp-tone', tone); else cell.removeAttribute('data-lp-tone');
            schedStatusLink(cell, savedLink);
        } else {
            ['data-lp-ready', 'data-lp-text', 'data-lp-tone'].forEach(a => cell.removeAttribute(a));
            schedStatusLink(cell, ''); // the saved link shows as it is
        }
        if (!schedReady.loaded) { cell.removeAttribute('data-lp-rules'); cell.removeAttribute('title'); return; }
        const res = schedReadinessForRow(row);
        const rb = schedRuleBranch(schedCellValue(row, 3), schedCellValue(row, 4), res);
        schedApplyRuleTone(cell, schedBranchBadge(rb));
        cell.removeAttribute('data-lp-icon');
        const w = (res && res.warnings) || [];
        const open = res && !res.noMatch && !res.ready;
        cell.setAttribute('data-lp-rules', open ? 'open' : res && res.complete ? 'complete' : 'ready');
        const by = res && res.engine ? 'the engine\'s status (phase rules)' : 'LaunchPad\'s phase rules';
        const info = (res && res.info) || [];
        cell.setAttribute('title', open
            ? 'Open items (' + by + '):\n' + res.items.map(i => '• ' + i).join('\n') + (w.length ? '\n' + w.map(i => '⚠ ' + i).join('\n') : '')
            : (res && res.complete ? 'Complete by ' : 'Ready by ') + by + (w.length ? '\n' + w.map(i => '⚠ ' + i).join('\n') : ''));
        if (info.length) cell.setAttribute('title', cell.getAttribute('title') + '\nAlso listed:\n' + info.map(i => '• ' + i).join('\n'));
    });
    if (!schedReady.loaded) return;
    // Week headers: "n with open items" (LaunchPad's rules).
    document.querySelectorAll('#main-content-area .week-container').forEach(wk => {
        const head = wk.querySelector(':scope > .week-header');
        if (!head) return;
        const n = wk.querySelectorAll('.cell-row .status-cell[data-lp-rules="open"]').length;
        let chip = head.querySelector('.lp-open-chip');
        if (!chip) { chip = document.createElement('span'); chip.className = 'cnt-chip alert lp-open-chip'; head.insertBefore(chip, head.querySelector('.roll')); }
        chip.hidden = !n;
        chip.textContent = `${n} with open items`;
    });
}

// The Status cell's badge from its rule (ARC-687, ARC-693): a design system
// StatusBadge state. The synced status is drawn with data-lp-tone; a status
// saved on the line uses data-badge (css/launchpad-ds.css). With no rule
// badge, a cell this changed goes back to its Status badge rule.
function schedApplyRuleTone(cell, tone) {
    const sheet = cell.getAttribute('data-lp-ready') === 'sheet';
    if (tone) {
        cell.setAttribute('data-lp-rtone', tone);
        const attr = sheet ? 'data-lp-tone' : 'data-badge';
        if (!sheet && !cell.textContent.trim()) return;
        cell.setAttribute(attr, tone);
        return;
    }
    if (!cell.hasAttribute('data-lp-rtone')) return;
    cell.removeAttribute('data-lp-rtone');
    if (!sheet && typeof scheduleValueBadge === 'function') {
        const b = scheduleValueBadge(cell.textContent.trim());
        if (b) cell.setAttribute('data-badge', b); else cell.removeAttribute('data-badge');
    }
}


// A notice above the Schedule when readiness couldn't be loaded, with Retry.
function schedReadyNotice() {
    const host = document.getElementById('main-content-area');
    if (!host || !host.parentNode) return;
    let n = document.getElementById('sched-ready-notice');
    if (!schedReady.error) { if (n) n.remove(); return; }
    if (!n) {
        n = document.createElement('div');
        n.id = 'sched-ready-notice';
        n.className = 'lp-ds';
        n.style.margin = '0 0 12px';
        host.parentNode.insertBefore(n, host);
    }
    n.innerHTML = `<div class="banner lp-warn" role="status"><span style="flex: 1;">${schedEsc(schedReady.error)}${schedReadyOnly ? ' The "Ready activities" filter is off until it loads.' : ''}</span><button type="button" class="btn btn-outline lp-mini" onclick="schedReadinessRetry()">Retry</button></div>`;
}
function schedReadinessRetry() {
    schedReady.key = null;
    schedReady.sheetKey = null;
    schedReady.error = '';
    schedReady.promise = null;
    return schedReadinessLoad();
}
// Reloading the Schedule (back in view, connection restored) refreshes
// readiness too, so it doesn't stay at the first load of the session.
if (typeof reloadScheduleIfStale === 'function') {
    const _schedReloadBase = reloadScheduleIfStale;
    reloadScheduleIfStale = function (reason) {
        _schedReloadBase(reason);
        if (window.LP_CONFIG && LP_CONFIG.projectKey) schedReadinessRetry().catch(() => {});
    };
}

// ---------- Ready activities filter ----------
let schedReadyOnly = false;
function schedToggleReady() {
    schedReadyOnly = !schedReadyOnly;
    autoCleanUI();
}
const _schedExtraRowFilterBase = schedExtraRowFilter;
schedExtraRowFilter = function (row) {
    if (!_schedExtraRowFilterBase(row)) return false;
    if (!schedReadyOnly) return true;
    if (!schedReady.loaded) return true; // no readiness data: the filter can't tell (see the notice)
    return schedLineIsReady(schedReadinessForRow(row));
};
const _schedActiveFilterCountBase = schedActiveFilterCount;
schedActiveFilterCount = function () { return _schedActiveFilterCountBase() + (schedReadyOnly ? 1 : 0); };
const _schedResetFiltersBase = schedResetFilters;
schedResetFilters = function () { schedReadyOnly = false; _schedResetFiltersBase(); };

// Load once a project is open; paint after every refresh.
const _schedRefreshTopReadyBase = schedRefreshTop;
schedRefreshTop = function () {
    if (window.LP_CONFIG && LP_CONFIG.projectKey && schedReady.key !== LP_CONFIG.projectKey) {
        schedReady.loaded = false;
        schedReady.byNorm = new Map();
        schedReadinessLoad();
    }
    schedPaintReadiness();
    _schedRefreshTopReadyBase();
    const b = document.getElementById('ready-activities-btn');
    if (b) { b.classList.toggle('on', schedReadyOnly); b.setAttribute('aria-pressed', schedReadyOnly ? 'true' : 'false'); }
};


// ---------- Line panel: open items ----------
function schedItemLabel(item, x) {
    if (item === 'seal') return { ref: x.seal_number ? '#' + x.seal_number : 'Seal', title: x.asset_name || '', status: x.status || '' };
    return { ref: x.name || x.number || x.id || '', title: [x.level, x.type_name || x.type, x.assigned_company].filter(Boolean).join(' · '), status: x.status || x.priority || '' };
}

const schedIsRulesAdmin = () => window.userRole === 'admin' || window.isAdmin === true;

// "IF Asset type is UPS" / "Otherwise" / "Always", for the branch a line follows.
function schedBranchText(b) {
    if (!b) return 'No branch matched this asset';
    if (b.kind === 'if') return b.conds && b.conds.length ? 'IF ' + b.conds.map((c, i) => (i ? ' ' + (SCHED_JOINS[c.join] || 'AND') + ' ' : '') + schedLeafLabel(c, c.op === 'none' || c.op === 'empty' ? c.op : 'any')).join('') : `IF ${String(b.field || '').toLowerCase()} is ${b.value}`;
    return b.kind === 'else' ? 'Otherwise' : 'Always';
}

function schedRenderDrawerOpenItems(el, row) {
    const box = el.querySelector('.lp-drawer-open');
    if (!box) return;
    const activity = schedCellValue(row, 3);
    const res = schedReadinessForRow(row);
    const isAdmin = schedIsRulesAdmin();
    if (!schedReady.loaded) { box.hidden = true; return; }
    box.hidden = false;
    box.style.borderColor = '';
    box.style.background = '';
    if (res && res.engine) {
        // Engine status source (ARC-659): the open items are the ones the
        // line's status lists.
        box.style.borderColor = res.ready ? '#74c690' : '#ee8080';
        box.style.background = res.ready ? '#f4faf6' : '#fff7f7';
        box.innerHTML = `<div class="lp-oi-h"><h3>Open items for this activity</h3><span class="cnt-chip${res.items.length ? ' alert' : ''}">${res.items.length}</span></div>
          <span class="lp-oi-sub">From the line's status, worked out by the engine from the Schedule phase rules${isAdmin ? ' · <button type="button" class="fb-link lp-oi-edit">Phase rules in Settings</button>' : ''}</span>
          ${res.noStatus ? `<span class="lp-oi-sub">This line has no status yet, so it shows Ready.</span>`
            : res.ready ? `<span class="lp-oi-ok"><svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="m3.5 8.5 3 3 6-7" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>Nothing open for this line (${schedEsc(res.status)}).</span>`
            : res.items.map(i => `<div class="lp-oi-row"><span class="lp-oi-t"><span>${schedEsc(i)}</span></span></div>`).join('')}
          ${(res.info || []).length ? `<span class="lp-oi-sub" style="margin-top: 4px; font-weight: 600;">Also listed</span>` + res.info.map(i => `<div class="lp-oi-row"><span class="lp-oi-t"><span class="lp-muted">${schedEsc(i)}</span></span></div>`).join('') : ''}`;
        const ed = box.querySelector('.lp-oi-edit');
        if (ed) ed.onclick = () => {
            if (typeof schedCloseDrawer === 'function') schedCloseDrawer();
            if (typeof lpOpenSettings === 'function') lpOpenSettings('sched');
        };
        return;
    }
    if (!res) {
        box.innerHTML = `<div class="lp-oi-h"><h3>Open items for this activity</h3></div>
          <span class="lp-oi-sub">No phase rules are set for ${schedEsc(activity || 'this activity')} yet, so the line shows Ready.</span>
          ${isAdmin ? `<button type="button" class="btn btn-secondary lp-oi-edit">Add rules in Settings</button>` : ''}`;
    } else {
        const open = [], warn = [], info = [];
        if (!res.noMatch) res.hits.forEach(h => h.list.forEach(x => (h.info ? info : h.warn ? warn : open).push([h, x])));
        box.style.borderColor = res.ready ? '#74c690' : '#ee8080';
        box.style.background = res.ready ? '#f4faf6' : '#fff7f7';
        const rowHtml = ([h, x]) => {
            const l = schedItemLabel(h.leaf.item, x);
            return `<div class="lp-oi-row"><span class="ref-pill">${schedEsc(l.ref)}</span><span class="lp-oi-t"><span>${schedEsc((h.warn ? 'Warning · ' : '') + h.label.split(':')[0])}</span><span class="lp-muted">${schedEsc(l.title)}</span></span><span class="lp-oi-st">${schedEsc(l.status)}</span></div>`;
        };
        box.innerHTML = `<div class="lp-oi-h"><h3>Open items for this activity</h3><span class="cnt-chip${open.length ? ' alert' : ''}">${open.length}</span></div>
          <span class="lp-oi-sub">${res.noMatch ? 'Rule set for this activity' : 'Rule: ' + schedEsc(schedBranchText(res.branch))}${isAdmin ? ' · <button type="button" class="fb-link lp-oi-edit">Edit rules in Settings</button>' : ''}</span>
          ${res.text ? `<span class="lp-oi-sub" style="font-weight: 600;">${schedEsc(res.text)}</span>` : ''}
          ${res.noMatch ? `<span class="lp-oi-sub">This asset isn't in the project's CxAlloy data, so it can't be checked. The line shows Ready.</span>` :
            (res.ready ? `<span class="lp-oi-ok"><svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="m3.5 8.5 3 3 6-7" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>${res.complete ? 'Complete: the rules mark this line\'s work as done.' : 'Nothing open for this line.'}</span>` : '') +
            (!res.ready && !open.length && !res.text ? res.items.map(i => `<div class="lp-oi-row"><span class="lp-oi-t"><span>${schedEsc(i)}</span></span></div>`).join('') : '') +
            open.slice(0, 8).map(rowHtml).join('') + (open.length > 8 ? `<span class="lp-oi-sub">and ${open.length - 8} more</span>` : '') +
            (warn.length ? `<span class="lp-oi-sub" style="margin-top: 4px; font-weight: 600; color: #7a5600;">Warnings · ${warn.length} (the line stays Ready)</span>` + warn.slice(0, 6).map(rowHtml).join('') + (warn.length > 6 ? `<span class="lp-oi-sub">and ${warn.length - 6} more</span>` : '') : '') +
            (info.length ? `<span class="lp-oi-sub" style="margin-top: 4px; font-weight: 600;">Also listed · ${info.length} (not an issue)</span>` + info.slice(0, 6).map(rowHtml).join('') + (info.length > 6 ? `<span class="lp-oi-sub">and ${info.length - 6} more</span>` : '') : '')}`;
    }
    const edit = box.querySelector('.lp-oi-edit');
    if (edit) edit.onclick = () => {
        if (typeof schedCloseDrawer === 'function') schedCloseDrawer();
        if (typeof lpOpenSettings === 'function') lpOpenSettings('sched', { activity });
    };
}

// ---------- Asset panel ----------
function schedOpenAssetPanel(tag) {
    const el = schedEnsureDrawer();
    const backRowId = schedDrawerRowId;
    const rec = schedReady.byNorm.get(schedNorm(tag));
    const seals = schedReady.seals.get(schedNorm(tag)) || [];
    const eq = rec ? rec.eq : null;
    const lines = ((typeof __lastScheduleData !== 'undefined' && __lastScheduleData) || [])
        .filter(r => schedNorm(r.asset) === schedNorm(tag) && (!r.line_status || r.line_status === 'live'))
        .sort((a, b) => String(a.day_label).localeCompare(String(b.day_label)));
    const sec = (title, items, map) => `<section class="lp-drawer-sec"><span class="lbl">${title} · ${items.length}</span>${items.length ? items.slice(0, 12).map(map).join('') : '<span class="lp-muted">None.</span>'}${items.length > 12 ? `<span class="lp-muted">and ${items.length - 12} more</span>` : ''}</section>`;
    const row3 = (ref, t, st) => `<div class="lp-oi-row"><span class="ref-pill">${schedEsc(ref)}</span><span class="lp-oi-t"><span>${schedEsc(t)}</span></span><span class="lp-oi-st">${schedEsc(st)}</span></div>`;
    const byCat = rec ? schedOpenByCat(rec, tag) : null;
    // Checklist numbers come from the Equipment Tracker rows ("CHK-1234 (Open)");
    // the CxAlloy summary rows carry only the level and type.
    const modOn = k => typeof lpModuleOn !== 'function' || lpModuleOn(k);
    const trk = modOn('equipment') ? schedTrackerChecklists(tag) : null;
    if (!trk && modOn('equipment') && typeof eqLoad === 'function' && typeof eqUI !== 'undefined' && !eqUI.loading && eqUI.key !== (window.LP_CONFIG && LP_CONFIG.projectKey)) {
        eqLoad().then(() => { if (schedTrackerChecklists(tag) && !el.hidden && el.dataset.assetTag === tag) schedOpenAssetPanel(tag); });
    }
    const openCount = byCat ? Object.values(byCat).reduce((n, a) => n + a.length, 0) - (byCat.tstFail || []).length : 0;
    el.innerHTML = `
      <div class="al-card lp-drawer-card">
        <div class="lp-drawer-top">
          ${backRowId ? '<button type="button" class="btn btn-outline lp-mini lp-back">← Back to line</button>' : ''}
          <span class="lbl" style="flex-grow: 1;">Asset</span>
          <button type="button" class="icon-btn" aria-label="Close details" onclick="schedCloseDrawer()">${SCHED_ICON_X}</button>
        </div>
        <div class="detail-band">
          <span class="lp-drawer-ref" style="font-size: 15px;">${schedEsc(tag)}</span>
          <h2>${schedEsc((eq && (eq.type || eq.name)) || tag)}</h2>
          ${eq ? `<span class="lp-muted">${schedEsc([eq.status, eq.building_phase, eq.discipline].filter(Boolean).join(' · '))}</span>` : '<span class="lp-muted">Not in the project\'s CxAlloy data.</span>'}
        </div>
        ${rec ? `<section class="lp-drawer-open" style="border-color: ${openCount ? '#ee8080' : '#74c690'}; background: ${openCount ? '#fff7f7' : '#f4faf6'};">
          <div class="lp-oi-h"><h3>Open items on this asset</h3><span class="cnt-chip${openCount ? ' alert' : ''}">${openCount}</span></div>
          ${SCHED_RULE_CATS.filter(c => c[0] !== 'tstFail' && byCat[c[0]].length).map(c => `<span class="lp-oi-sub">• ${schedEsc((SCHED_CAT_SHORT[c[0]] || [c[0]])[0])}: ${byCat[c[0]].length} ${(SCHED_CAT_SHORT[c[0]] || ['', 'open'])[1]}</span>`).join('') || '<span class="lp-oi-ok">Nothing open on this asset.</span>'}
        </section>` : ''}
        ${rec ? sec('Issues', rec.issues, i => row3(i.name || '', [i.priority, i.discipline].filter(Boolean).join(' · '), i.status || '')) : ''}
        ${trk ? sec('Checklists', trk, c => row3(c.id, c.label, c.status)) : rec ? sec('Checklists', rec.checklists, c => row3(c.name || c.level || 'Checklist', [c.level, c.type_name || c.type].filter(Boolean).join(' · '), c.status || '')) : ''}
        ${rec ? sec('Functional tests', rec.tests, t => row3(t.attempt_count ? `Attempt ${t.attempt_count}` : 'Test', t.name || '', t.status || '')) : ''}
        ${modOn('tamperseals') ? sec('Tamper seals', seals, s => row3(s.seal_number ? '#' + s.seal_number : 'Seal', s.location || '', s.status || '')) : ''}
        ${!modOn('schedule') ? '' : sec('Scheduled activities', lines, r => row3(schedFmtDate(new Date(r.day_label + 'T00:00:00')), r.activity || '', SCHED_STATE_LABELS[schedStateFrom(r.result, r.status)]))}
        ${schedReady.syncedAt ? `<span class="lp-muted" style="font-size: 12px;">CxAlloy data as of ${schedEsc(new Date(schedReady.syncedAt).toLocaleString())}</span>` : ''}
      </div>`;
    el.dataset.assetTag = tag;
    const back = el.querySelector('.lp-back');
    if (back) back.onclick = () => { const row = document.getElementById(backRowId); if (row) schedOpenLine(row); };
    el.hidden = false;
    el.scrollTop = 0;
}

// An asset's checklists from its Equipment Tracker row: columns like
// "L2 Gate CL 1" hold "CHK-1234 (Open)". null when the row isn't loaded.
function schedTrackerChecklists(tag) {
    if (typeof eqUI === 'undefined' || !eqUI.rows || !eqUI.rows.length) return null;
    const row = eqUI.rows.find(r => schedNorm(r.Asset || r['Asset Name']) === schedNorm(tag));
    if (!row) return null;
    const out = [];
    Object.keys(row).forEach(col => {
        const m = /^(L\d)\s+(.+?)\s+CL\s*\d+$/i.exec(col);
        if (!m) return;
        const v = String(row[col] == null ? '' : row[col]).trim();
        if (!v || /^(n\/a|clear|-|no cl|unknown)$/i.test(v)) return;
        const p = /^(.*?)\s*\(([^()]+)\)\s*$/.exec(v) || /^(.+?)\s+-\s+(.+)$/.exec(v);
        out.push({ id: p && p[1].trim() ? p[1].trim() : v, label: m[1].toUpperCase() + ' · ' + m[2], status: p ? p[2].trim() : '' });
    });
    return out;
}
