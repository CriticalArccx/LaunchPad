// Equipment Tracker screen (ArcLab redesign, ARC-532).
//
// Reads the same data the tracker always has, read-only:
//   launchpad_equipment_tracker_data (Sheet sync: per-asset gate / support
//   checklists as "ID - Status", L2/L3/L4 overall status, issues, area)
//   launchpad_equipment_tracker_config (status lists set in System config)
//   launchpad_dashboard_data.equipment (CxAlloy: type, status, phase)
// and draws the canvas screen: stat cards, status bar, toolbar, and the
// List, Cards, Checklists and Matrix views. Clicking an asset opens the
// asset panel. The Sheet and CxAlloy stay the systems of record.
//
// The old tracker element stays mounted for System config (its settings),
// shown only while that is open.
//
// Status source (ARC-692): a project set to Engine in Settings >
// Equipment Status Tracker (launchpad_schedule_config.equipment_source)
// shows the tracker data the central engine built (the engine_* columns,
// filled by the sync job) instead of the site's own. Until that has synced,
// the live data is shown with a note. Live (the default) is unchanged.

const EQ_STATE_LABELS = { notStarted: 'Not delivered', partial: 'Delivered', inProgress: 'Installation in progress', success: 'Released', failure: 'On hold' };
const EQ_STATE_ORDER = ['notStarted', 'partial', 'inProgress', 'success', 'failure'];
const EQ_TONE_LABEL = { ok: 'Complete / closed', warn: 'Open', bad: 'Failed or blocking', info: 'Other status', none: 'None' };
const eqUI = { key: null, loading: false, rows: [], cfg: {}, eqByNorm: new Map(), syncedAt: null, source: 'live', sourceNote: '', view: eqPhoneDefaultView(), q: '', status: '', area: '', incOnly: false, f: {}, filtersOpen: false, groups: { L2: true, L3: true, L4: true, ISS: true }, open: {}, sel: null, error: '' };

// Phones open on the List, shown as condensed rows (css/launchpad-mobile.css);
// the Checklists grid is too wide for a phone screen.
function eqPhoneDefaultView() { return window.matchMedia && window.matchMedia('(max-width: 768px)').matches ? 'list' : 'checklists'; }
const eqNorm = s => String(s == null ? '' : s).toUpperCase().replace(/[\s_\-./]+/g, '');
const eqEsc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// The engine's tracker data when the project is set to Engine (ARC-692):
// null on Live (or before sync/equipment_engine_data.sql is run), { missing }
// when none has synced yet.
async function eqEngineData(key) {
    const one = (t, c) => Promise.resolve(_supabase.from(t).select(c).eq('project_key', key).maybeSingle()).catch(e => ({ error: e }));
    const s = await one('launchpad_schedule_config', 'equipment_source');
    if (s.error || !s.data || s.data.equipment_source !== 'engine') return null;
    const d = await one('launchpad_equipment_tracker_data', 'engine_data, engine_phase_rules, engine_checklist_types_by_phase, engine_synced_at');
    if (d.error || !d.data || !Array.isArray(d.data.engine_data)) return { missing: true };
    return d.data;
}

async function eqLoad(force) {
    const key = window.LP_CONFIG && LP_CONFIG.projectKey;
    if (!key || typeof _supabase === 'undefined' || eqUI.loading || (eqUI.key === key && !force)) return;
    eqUI.loading = true;
    eqUI.key = key;
    eqUI.error = '';
    try {
        const [dataRes, cfgRes, dashRes, engRes] = await Promise.all([
            _supabase.from('launchpad_equipment_tracker_data').select('data, phase_rules, checklist_types_by_phase, synced_at').eq('project_key', key).maybeSingle(),
            _supabase.from('launchpad_equipment_tracker_config').select('config').eq('project_key', key).maybeSingle(),
            _supabase.from('launchpad_dashboard_data').select('data').eq('project_key', key).maybeSingle(),
            eqEngineData(key)
        ]);
        if (dataRes.error) throw dataRes.error;
        const eng = engRes && !engRes.missing ? engRes : null;
        const src = eng ? { data: eng.engine_data, phase_rules: eng.engine_phase_rules, checklist_types_by_phase: eng.engine_checklist_types_by_phase, synced_at: eng.engine_synced_at } : (dataRes.data || {});
        eqUI.source = eng ? 'engine' : 'live';
        eqUI.sourceNote = engRes && engRes.missing ? 'This project is set to show the engine’s output, but none has synced yet, so the Sheet’s own data is shown. It syncs within 30 minutes once the site serves it (see Settings > Equipment Status Tracker).' : '';
        eqUI.rows = src.data || [];
        eqUI.syncedAt = src.synced_at;
        eqUI.cfg = Object.assign({}, (cfgRes.data && cfgRes.data.config) || {}, {
            phaseRules: src.phase_rules || [],
            checklistTypesByPhase: src.checklist_types_by_phase || {}
        });
        eqDeriveLabels(eqUI.cfg);
        eqResetCaches();
        eqUI.limit = EQ_PAGE;
        eqUI.eqByNorm = new Map();
        (((dashRes.data && dashRes.data.data) || {}).equipment || []).forEach(e => {
            [e.name, e.equipment_id, e.tag].forEach(n => { if (n) eqUI.eqByNorm.set(eqNorm(n), e); });
        });
    } catch (e) {
        console.warn('Equipment data could not be loaded', e);
        eqUI.error = 'The equipment data could not be loaded. Check your connection and refresh.';
    } finally {
        eqUI.loading = false;
        eqRender();
    }
}

// ---------- Gate and support labels ----------
// Same as the old tracker: for each level, a "Tag" checklist type is the
// gate and the other types are supports; with no types for a level (older
// sites) the columns are "Gate" and "Support".
function eqDeriveLabels(cfg) {
    cfg.gateLabelByPhase = {};
    cfg.supportTypesByPhase = {};
    ['L2', 'L3', 'L4'].forEach(l => {
        const types = ((cfg.checklistTypesByPhase || {})[l] || []).map(t => String((t && t.name) || t)).filter(Boolean);
        if (types.length) {
            const tag = types.find(t => t.toLowerCase() === 'tag');
            cfg.gateLabelByPhase[l] = tag || 'Gate';
            cfg.supportTypesByPhase[l] = tag ? types.filter(t => t !== tag) : types;
        } else {
            cfg.gateLabelByPhase[l] = 'Gate';
            cfg.supportTypesByPhase[l] = ['Support'];
        }
    });
}

// ---------- The project's System config (Settings > Equipment) ----------
// Same settings the live tracker applies: phase / column names
// (customHeaders), the per-level Show Gate Column / Enable Support CLs
// switches (a level with both off is hidden), and the status colours.
function eqHdr(k) { const h = eqUI.cfg.customHeaders || {}; return String(h[k] == null ? '' : h[k]).trim(); }
function eqLvName(l) { return eqHdr(l.toLowerCase() + 'Phase') || l; }
function eqGateHead(l) { return eqHdr(l.toLowerCase() + 'Gate') || `${eqGateLabel(l)} CL`; }
function eqStatusHead(l, dflt) { return eqHdr(l.toLowerCase() + 'Status') || dflt; }
function eqIssName() { return eqHdr('issPhase') || 'Issues'; }
function eqAreaHead() { return eqHdr('areaPrefix') || 'Location'; }
function eqShowGate(l) { return eqUI.cfg[`show${l}Gate`] !== false; }
function eqShowSupp(l) { return eqUI.cfg[`show${l}Supp`] !== false; }
function eqSchedOn() { return typeof lpModuleOn !== 'function' || lpModuleOn('schedule'); }
function eqShowLevel(l) { return eqShowGate(l) || eqShowSupp(l); }
function eqLevels() { return ['L2', 'L3', 'L4'].filter(eqShowLevel); }

// The colour the live tracker paints a status with (its getDynamicStyle
// order): a phase rule's colour, then the System config status lists'
// colours (exact name first, then contained). null when nothing matches.
function eqCfgColor(v, type) {
    const C = eqUI.cfg;
    const rules = C.phaseRules || [];
    const rule = rules.find(r => r.resultingStatus && v === String(r.resultingStatus).toLowerCase().trim())
        || rules.find(r => r.resultingStatus && String(r.resultingStatus).trim() && v.includes(String(r.resultingStatus).toLowerCase().trim()));
    if (rule && rule.color) return rule.color;
    const L = k => (C[k] || []).filter(x => x && x.name && x.color);
    const nm = x => String(x.name).toLowerCase().trim();
    let open = L('openStatuses'), closed = L('closedStatuses'), cx = L('cxCompleteStatuses');
    if (type === 'test') { open = L('testOpenStatuses'); closed = L('testClosedStatuses'); cx = []; }
    else if (type === 'issue') {
        open = L('issueOpenStatuses'); closed = L('issueClosedStatuses');
        const st = open.find(x => v.includes(nm(x))) || closed.find(x => v.includes(nm(x)));
        if (st) return st.color;
        const pri = L('gatingIssues').find(x => v.includes(nm(x))) || L('nonGatingIssues').find(x => v.includes(nm(x)));
        if (pri) return pri.color;
    }
    const hit = cx.find(x => v === nm(x)) || closed.find(x => v === nm(x)) || open.find(x => v === nm(x))
        || cx.find(x => v.includes(nm(x))) || closed.find(x => v.includes(nm(x))) || open.find(x => v.includes(nm(x)));
    return hit ? hit.color : null;
}
const eqColorTone = c => ({ success: 'ok', inProgress: 'warn', failure: 'bad', partial: 'info', notStarted: 'none', draft: 'info', closed: 'ok' }[typeof badgeFromColor === 'function' ? badgeFromColor(c) : ''] || '');

// ---------- Status words -> tones and states ----------
function eqListNames(k) { return (eqUI.cfg[k] || []).map(s => String((s && s.name) || s).toLowerCase().trim()).filter(Boolean); }
function eqTone(value, type, overall) {
    const v = String(value == null ? '' : value).toLowerCase().trim();
    if (!v || v === 'n/a' || v === 'clear' || v === '-' || /no (cl|l3|l4)/.test(v)) return 'none';
    if (!isNaN(v)) return Number(v) === 0 ? 'ok' : 'bad';
    const cfgColor = eqCfgColor(v, type);
    if (cfgColor) return eqColorTone(cfgColor) || 'info';
    const done = type === 'test' ? eqListNames('testClosedStatuses') : type === 'issue' ? eqListNames('issueClosedStatuses') : eqListNames('cxCompleteStatuses').concat(eqListNames('closedStatuses'));
    const open = type === 'test' ? eqListNames('testOpenStatuses') : type === 'issue' ? eqListNames('issueOpenStatuses') : eqListNames('openStatuses');
    if (/not (yet )?started|^new$|^not scheduled/.test(v)) return 'none';
    if (/fail|reject|hold|block/.test(v)) return 'bad';
    if (/\bincomplete\b|not complete/.test(v)) return 'warn';
    if (done.some(n => v === n || v.includes(n)) || /complete|verified|closed|passed|finished|done/.test(v)) return 'ok';
    if (open.some(n => v === n || v.includes(n)) || /open|progress|started|pending|review|scheduled/.test(v)) return 'warn';
    // An overall status nothing matches: the System config fallback colour.
    if (overall && eqUI.cfg.fallbackColor) return eqColorTone(eqUI.cfg.fallbackColor) || 'info';
    return 'info';
}
const eqToneState = { ok: 'success', warn: 'inProgress', bad: 'failure', info: 'partial', none: 'notStarted' };
// A level's overall status as a design system StatusBadge state. When
// LaunchPad's Equipment Status Tracker phase rules gave the status
// (ARC-691), the engine sends the branch's badge as "L2 Overall
// Status_Badge" (ARC-693; "_Color" from engine 3.11/3.12 reads as the
// nearest badge) and that badge is used. Else the status lists decide.
const EQ_BADGES = ['draft', 'notStarted', 'inProgress', 'partial', 'success', 'failure', 'closed', 'removed'];
const EQ_COLOR_BADGE = { success: 'success', inProgress: 'inProgress', failure: 'failure', partial: 'partial', neutral: 'notStarted' };
const EQ_BADGE_TONE = { success: 'ok', closed: 'ok', inProgress: 'warn', failure: 'bad', partial: 'info', notStarted: 'none', draft: 'none', removed: 'none' };
function eqLvState(row, l) {
    const v = row ? row[`${l} Overall Status`] : '';
    if (v && String(v).trim() !== 'N/A') {
        const b = row[`${l} Overall Status_Badge`];
        if (EQ_BADGES.includes(b)) return b;
        if (EQ_COLOR_BADGE[row[`${l} Overall Status_Color`]]) return EQ_COLOR_BADGE[row[`${l} Overall Status_Color`]];
    }
    return eqToneState[eqTone(v, l === 'L4' ? 'test' : 'checklist', true)];
}
const eqLvTone = (row, l) => EQ_BADGE_TONE[eqLvState(row, l)] || 'none';
function eqLvBadgeRow(row, l) {
    const text = row ? row[`${l} Overall Status`] : '';
    if (!text || String(text).trim() === 'N/A') return '<span class="eq-na">N/A</span>';
    return eqBadge(eqLvState(row, l), String(text));
}

// A CxAlloy equipment status as a state. The Dashboard uses this too, so an
// asset has the same status on both screens.
function eqCxState(status) {
    const s = String(status || '').toLowerCase();
    if (!s) return '';
    if (/hold|block/.test(s)) return 'failure';
    if (/release|turn ?over|accepted|complete/.test(s)) return 'success';
    if (/install|set in place|energi|start/.test(s)) return 'inProgress';
    if (/deliver|on ?site|received/.test(s)) return 'partial';
    return 'notStarted';
}
function eqAssetState(row) {
    const e = eqUI.eqByNorm.get(eqNorm(row.Asset));
    const cx = eqCxState(e && e.status);
    if (cx) return cx;
    // No CxAlloy status: infer from the levels.
    const t = ['L4', 'L3', 'L2'].map(l => eqLvTone(row, l));
    if (t[0] === 'ok') return 'success';
    if (t.includes('bad')) return 'failure';
    if (t.includes('ok') || t.includes('warn')) return 'inProgress';
    return 'notStarted';
}

function eqSplit(val) {
    const s = String(val == null ? '' : val).replace(/\(Unknown\)/ig, '').trim();
    if (!s || s === 'N/A' || s === 'Clear' || s === '-') return null;
    // "CHK-1234 (Open)" or "ISS-7 (High - Open)": the number, then its status.
    const p = s.match(/^(.+?)\s*\((.+)\)\s*$/);
    if (p && p[1].trim()) return { id: p[1].trim(), text: p[2].trim() };
    const m = s.match(/^(.+?)\s+-\s+(.+)$/);
    if (m) return { id: m[1].trim(), text: eqStatusWord(m[2]) };
    return { id: '', text: eqStatusWord(s) };
}
// The old tracker's status-list test: the exact name, or the name as part of
// the status ("High - Open" is in a gating list holding "High").
function eqStatusIn(status, key) {
    const s = String(status || '').toLowerCase().trim();
    const list = eqListNames(key);
    return !!s && list.some(n => s === n || s.includes(n));
}
// Open, as the old tracker counts it: not in the level's closed lists
// (tests: test closed; checklists: closed or Cx complete), and not "No CL".
function eqChkOpen(c, level) {
    const t = String(c.text || '').toLowerCase();
    if (!t || t.includes('no cl') || (!c.id && t === 'unknown')) return false;
    if (level === 'L4') return !eqStatusIn(c.text, 'testClosedStatuses');
    return !eqStatusIn(c.text, 'closedStatuses') && !eqStatusIn(c.text, 'cxCompleteStatuses');
}
// Open (ARC-807): its status is in the Issue Open list (Settings) and not in
// the closed list; with no Open list, anything not closed.
function eqIssueOpen(i) {
    const t = String(i.text || '').trim();
    if (!t || eqStatusIn(t, 'issueClosedStatuses')) return false;
    return eqListNames('issueOpenStatuses').length ? eqStatusIn(t, 'issueOpenStatuses') : true;
}
// A status without its wrapping parentheses.
function eqStatusWord(v) { return String(v == null ? '' : v).trim().replace(/^\((.*)\)$/, '$1').trim(); }
// Parsing a row's checklists and issues is the costly part of drawing, and
// each view asks for the same row many times, so each render parses a row
// once (eqMemo) and looks up next activities from one index (eqNextIdx).
let eqMemoMap = new WeakMap();
function eqMemo(row, key, fn) {
    let m = eqMemoMap.get(row);
    if (!m) { m = {}; eqMemoMap.set(row, m); }
    return key in m ? m[key] : (m[key] = fn());
}
let eqNextIdx = null;
function eqNextLines() {
    if (eqNextIdx) return eqNextIdx;
    const today = schedDayKey(new Date());
    eqNextIdx = new Map();
    ((typeof __lastScheduleData !== 'undefined' && __lastScheduleData) || []).forEach(r => {
        if (!r || r.day_label < today || (r.line_status && r.line_status !== 'live')) return;
        const k = eqNorm(r.asset);
        if (!k) return;
        const cur = eqNextIdx.get(k);
        if (!cur || String(r.day_label).localeCompare(String(cur.day_label)) < 0) eqNextIdx.set(k, r);
    });
    return eqNextIdx;
}
function eqResetCaches() { eqMemoMap = new WeakMap(); eqNextIdx = null; }

function eqGateLabel(l) { return ((eqUI.cfg.gateLabelByPhase || {})[l]) || 'Gate'; }
function eqGates(row, l) { return eqMemo(row, 'g' + l, () => eqGatesRaw(row, l)); }
function eqGatesRaw(row, l) {
    const out = [];
    const g = eqGateLabel(l);
    const esc = g.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const keys = Object.keys(row);
    for (let i = 1; i <= 20; i++) {
        let k = [`${l} ${g} CL ${i}`, `${l} ${g} ${i}`, `${l} ${g} CL${i}`].find(x => row[x]);
        if (!k) {
            const re = new RegExp(`^${l}\\s*${esc}\\D*?${i}$`, 'i');
            k = keys.find(x => re.test(x));
        }
        if (!k || row[k] === undefined) continue;
        const sp = eqSplit(row[k]);
        if (sp) out.push(eqWithLink(sp, row, k));
    }
    return out;
}
// The CxAlloy link the tracker data carries beside a field ("<field>_Link",
// as the old tracker read it; ARC-708). Only http(s) links are used.
function eqWithLink(item, row, key) {
    const v = String(row[`${key}_Link`] || row[`${key} Link`] || '').trim();
    return Object.assign(item, { link: /^https?:\/\//i.test(v) ? v : '' });
}
// An item's ID, linked to CxAlloy when it has a link.
function eqIdHtml(c, cls) {
    const id = eqEsc(c.id || '—');
    return c.link && c.id
        ? `<a class="${cls} eq-cxlink" href="${eqEsc(c.link)}" target="_blank" rel="noopener noreferrer" title="Open ${id} in CxAlloy">${id}</a>`
        : `<span class="${cls}">${id}</span>`;
}
// The asset's own CxAlloy page, beside its name (the old tracker linked the name).
function eqAssetCx(r) {
    return r.link && /^https?:\/\//i.test(r.link)
        ? `<a class="eq-cx" href="${eqEsc(r.link)}" target="_blank" rel="noopener noreferrer" title="Open ${eqEsc(r.ref)} in CxAlloy" aria-label="Open ${eqEsc(r.ref)} in CxAlloy"><svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true"><path d="M7 2h3v3M10 2 5.5 6.5M9 7.5V10H2V3h2.5" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></svg></a>`
        : '';
}
function eqSupports(row, l) { return eqMemo(row, 's' + l, () => eqSupportsRaw(row, l)); }
function eqSupportsRaw(row, l) {
    const types = ((eqUI.cfg.supportTypesByPhase || {})[l]) || ((eqUI.cfg.checklistTypesByPhase || {})[l]) || [];
    const out = [];
    types.forEach(t => {
        const label = (t && t.name) || t;
        for (let i = 1; i <= 100; i++) {
            const k = `${l} ${label} CL ${i}`;
            if (row[k] === undefined) continue;
            const sp = eqSplit(row[k]);
            if (sp) out.push(eqWithLink(Object.assign({ type: label }, sp), row, k));
        }
    });
    return out;
}
function eqIssues(row) { return eqMemo(row, 'i', () => eqIssuesRaw(row)); }
function eqIssuesRaw(row) {
    const out = [];
    for (let i = 1; i <= 200; i++) {
        const k = `Issue ${i}`;
        if (row[k] === undefined) continue;
        const sp = eqSplit(row[k]);
        if (sp) out.push(eqWithLink(sp, row, k));
    }
    return out;
}
function eqGating(txt) { return eqStatusIn(txt, 'gatingIssues'); }
// Non-Gating (ARC-807): its priority is in the Non-Gating list (Settings) and
// not Gating; with no Non-Gating list, anything not Gating.
function eqNonGating(txt) {
    if (eqGating(txt)) return false;
    return eqListNames('nonGatingIssues').length ? eqStatusIn(txt, 'nonGatingIssues') : true;
}

function eqRecord(row) {
    const e = eqUI.eqByNorm.get(eqNorm(row.Asset)) || {};
    const issues = eqIssues(row).filter(eqIssueOpen);
    const openChk = ['L2', 'L3', 'L4'].reduce((n, l) => n + (eqShowGate(l) ? eqGates(row, l) : []).concat(eqShowSupp(l) ? eqSupports(row, l) : []).filter(c => eqChkOpen(c, l)).length, 0);
    const nx = eqNextLines().get(eqNorm(row.Asset));
    const lines = nx ? [nx] : [];
    return {
        row, ref: String(row.Asset || 'N/A'), link: row.Asset_Link || '', area: String(row.Area || ''),
        title: e.type || e.name || '', phase: e.building_phase || '', state: eqAssetState(row),
        l2: row['L2 Overall Status'] || '', l3: row['L3 Overall Status'] || '', l4: row['L4 Overall Status'] || '',
        openChk, gating: issues.filter(i => eqGating(i.text)).length, nonGating: issues.filter(i => eqNonGating(i.text)).length,
        next: lines[0] ? `${schedFmtDate(new Date(lines[0].day_label + 'T00:00:00'))} · ${lines[0].activity || ''}` : ''
    };
}

function eqIncomplete(r) { return eqLevels().some(l => eqLvTone(r.row, l) !== 'ok'); }

// The Filters panel: a filter for every column header of the list, in the
// same order, plus Building phase (product owner, 2026-12-02). Each is a
// searchable list that can pick several values, so the Asset and Location
// lists can be narrowed to any set. [key, label, value of a record]
const EQ_FILTERS = [
    ['asset', 'Asset', r => r.ref],
    ['title', 'Description', r => r.title || '(none)'],
    ['area', 'Location', r => r.area || '(none)'],
    ['status', 'Status', r => EQ_STATE_LABELS[r.state]],
    ['l2', 'L2', r => String(r.l2 || '').trim() || 'N/A'],
    ['l3', 'L3', r => String(r.l3 || '').trim() || 'N/A'],
    ['l4', 'L4', r => String(r.l4 || '').trim() || 'N/A'],
    ['openChk', 'Open CHK', r => String(r.openChk)],
    ['gating', 'Gating Issues', r => String(r.gating)],
    ['nonGating', 'Non-Gating Issues', r => String(r.nonGating)],
    ['next', 'Next activity', r => r.next || 'Not scheduled'],
    ['phase', 'Building phase', r => r.phase || '(none)']
];
const eqSel = k => Array.isArray(eqUI.f[k]) ? eqUI.f[k] : [];
// The filters the settings show, labelled with the project's names.
function eqFiltersShown() {
    return EQ_FILTERS.filter(f => (!/^l[234]$/.test(f[0]) || eqShowLevel(f[0].toUpperCase())) && (f[0] !== 'next' || eqSchedOn()))
        .map(f => f[0] === 'area' ? [f[0], eqAreaHead(), f[2]] : /^l[234]$/.test(f[0]) ? [f[0], eqLvName(f[0].toUpperCase()), f[2]] : f);
}
function eqFilterCount() { return EQ_FILTERS.filter(f => eqSel(f[0]).length).length + (eqUI.incOnly ? 1 : 0); }
function eqPassesFilters(r) { return EQ_FILTERS.every(f => { const v = eqSel(f[0]); return !v.length || v.includes(String(f[2](r) == null ? '' : f[2](r))); }); }

function eqFiltered(all) {
    const q = eqUI.q.trim().toLowerCase();
    return (all || eqUI.rows.map(eqRecord)).filter(r =>
        eqPassesFilters(r) &&
        (!eqUI.incOnly || eqIncomplete(r)) &&
        (!q || [r.ref, r.area, r.title, r.l2, r.l3, r.l4].some(v => String(v).toLowerCase().includes(q)) ||
            Object.values(r.row).some(v => String(v).toLowerCase().includes(q))));
}

// ---------- Render ----------
function eqBadge(state, label, size) {
    if (!(window.ArcLab && ArcLab.createStatusBadge)) return eqEsc(label);
    return ArcLab.createStatusBadge(state, { label, size: size || 'compact' }).outerHTML;
}

// Large projects: the views draw EQ_PAGE assets at a time ("Show more").
const EQ_PAGE = 150;
function eqLoadingHtml(msg) { return `<div class="lp-empty" role="status" aria-live="polite"><span class="eq-spin" aria-hidden="true"></span> ${eqEsc(msg)}</div>`; }
// Opening the screen: show the loading state first, then draw on the next
// frame so the click responds straight away.
function eqRenderSoon() {
    const box = document.getElementById('eq-ds');
    if (!box) return;
    if (!box.firstElementChild || !box.querySelector('.stats-grid')) box.innerHTML = eqLoadingHtml('Loading equipment…');
    clearTimeout(eqUI._rt);
    eqUI._rt = setTimeout(() => requestAnimationFrame(eqRender), 0);
}
function eqRender() {
    const box = document.getElementById('eq-ds');
    if (!box) return;
    if (eqUI.loading && !eqUI.rows.length) { box.innerHTML = eqLoadingHtml('Loading equipment…'); return; }
    if (eqUI.error) { box.innerHTML = `<div class="lp-empty">${eqEsc(eqUI.error)}</div>`; return; }
    try { eqRenderInner(box); }
    catch (e) {
        console.error('Equipment could not be drawn', e);
        box.innerHTML = `<div class="lp-empty">The equipment view could not be drawn. <button type="button" class="btn btn-outline" onclick="eqResetCaches(); eqUI.view = 'list'; eqUI.limit = EQ_PAGE; eqRender();">Show the list</button></div>`;
    }
}
function eqRenderInner(box) {
    eqNextIdx = null;
    const all = eqUI.rows.map(eqRecord);
    const list = eqFiltered(all);
    if (!eqUI.limit) eqUI.limit = EQ_PAGE;
    const shown = list.length > eqUI.limit ? list.slice(0, eqUI.limit) : list;
    const more = list.length - shown.length;
    const by = {}; all.forEach(r => { by[r.state] = (by[r.state] || 0) + 1; });
    const n = k => by[k] || 0;
    const stats = [['Assets tracked', all.length, ''], ['Released', n('success'), ''], ['Installation in progress', n('inProgress'), ''], ['On hold', n('failure'), 'Blocked by Gating Issues']];
    const synced = (eqUI.source === 'engine' ? 'Engine output · ' : '') + (eqUI.syncedAt ? `Synced ${schedFmtDate(new Date(eqUI.syncedAt))}, ${new Date(eqUI.syncedAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}` : '');
    const views = [['list', 'List'], ['card', 'Cards'], ['checklists', 'Checklists'], ['matrix', 'Matrix']];
    box.innerHTML = `${eqUI.sourceNote ? `<div class="ds-banner" role="status">${eqEsc(eqUI.sourceNote)}</div>` : ''}
      <div class="stats-grid">${stats.map(s => `<div class="al-card al-stat"><div class="al-stat__label">${eqEsc(s[0])}</div><div class="al-stat__value">${s[1]}</div>${s[2] ? `<div class="al-stat__source">${eqEsc(s[2])}</div>` : ''}</div>`).join('')}</div>
      <div class="lp-dist">
        <div class="lp-dist-bar" role="img" aria-label="Status breakdown">${EQ_STATE_ORDER.filter(k => n(k)).map(k => `<span class="tone-${k}" style="width: ${(n(k) / Math.max(1, all.length) * 100).toFixed(2)}%;" title="${EQ_STATE_LABELS[k]}: ${n(k)}"></span>`).join('')}</div>
        <div class="lp-dist-legend">${EQ_STATE_ORDER.map(k => `<span><span class="dot tone-${k}"></span>${EQ_STATE_LABELS[k]} <strong>${n(k)}</strong></span>`).join('')}</div>
      </div>
      <div class="filter-dock eq-dock">
        <div class="lp-tb-row">
          <div class="seg" role="group" aria-label="View">${views.map(v => `<button type="button" class="seg-btn${eqUI.view === v[0] ? ' on' : ''}" aria-pressed="${eqUI.view === v[0]}" data-eqview="${v[0]}">${v[1]}</button>`).join('')}</div>
          <div style="flex: 1 1 220px; max-width: 360px;"><label for="eq-search" class="lp-sr">Search equipment</label><input id="eq-search" class="input" type="search" placeholder="Search" value="${eqEsc(eqUI.q)}"></div>
          ${lpFilterButton('eq', eqFilterCount(), eqUI.filtersOpen)}
          <span class="lp-muted lp-count">${list.length} of ${all.length} assets${synced ? ' · ' + eqEsc(synced) : ''}</span>
        </div>
        ${eqUI.filtersOpen ? lpFilterPanel('eq', eqFilterFields(all), eqFilterCount(), `${list.length} of ${all.length} assets`) : ''}
      </div>
      <div class="eq-view">${list.length ? eqViewHtml(shown) : '<div class="lp-empty">Nothing matches this search or filter.</div>'}</div>
      ${more ? `<div class="eq-more"><span class="lp-muted">Showing ${shown.length} of ${list.length} assets.</span><button type="button" class="btn btn-outline" data-eqmore="1">Show ${Math.min(EQ_PAGE, more)} more</button>${more > EQ_PAGE ? `<button type="button" class="btn btn-outline" data-eqmore="all">Show all ${list.length}</button>` : ''}</div>` : ''}`;
    eqWire(box);
}

// A pick-several list per column. Each lists the values found in the
// assets, with how many assets have each, and a search box.
function eqFilterFields(all) {
    const order = { status: EQ_STATE_ORDER.map(k => EQ_STATE_LABELS[k]) };
    return `<div class="eq-mf-grid">${eqFiltersShown().map(([k, label, get]) => {
        const cnt = {};
        all.forEach(r => { const v = String(get(r) == null ? '' : get(r)); if (v) cnt[v] = (cnt[v] || 0) + 1; });
        let vals = Object.keys(cnt);
        if (order[k]) vals = order[k].filter(v => cnt[v]);
        else vals.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
        const sel = eqSel(k);
        sel.forEach(v => { if (!vals.includes(v)) vals.unshift(v); });
        const open = eqUI.pop === k;
        const text = !sel.length ? 'All' : sel.length === 1 ? sel[0] : sel.length + ' selected';
        const id = 'eq-mf-' + k;
        const q = open ? (eqUI.popQ || '').trim().toLowerCase() : '';
        const shown = q ? vals.filter(v => v.toLowerCase().includes(q)) : vals;
        return `<div class="eq-mf"><span class="lbl" id="${id}-l">${eqEsc(label)}</span>
          <button type="button" class="eq-mf-btn${sel.length ? ' has' : ''}" aria-haspopup="listbox" aria-expanded="${open}" aria-labelledby="${id}-l ${id}-v" data-eqms="${k}"><span class="eq-mf-v" id="${id}-v">${eqEsc(text)}</span><svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true"><path d="M3 4.5 6 7.5l3-3" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
          ${open ? `<div class="eq-mf-pop" role="group" aria-label="${eqEsc(label)}">
            ${vals.length > 6 ? `<label class="lp-sr" for="${id}-q">Search ${eqEsc(label)}</label><input id="${id}-q" class="input eq-mf-q" type="search" placeholder="Search ${eqEsc(label.toLowerCase())}" value="${eqEsc(eqUI.popQ || '')}" data-eqmsq="${k}">` : ''}
            <div class="eq-mf-list" role="listbox" aria-multiselectable="true">${shown.length ? shown.map(v => `<label class="lp-chk"><input type="checkbox" data-eqmsv="${k}" value="${eqEsc(v)}"${sel.includes(v) ? ' checked' : ''}> <span>${eqEsc(v)}</span> <span class="lp-muted">${cnt[v] || 0}</span></label>`).join('') : '<span class="lp-muted">No matches.</span>'}</div>
            <div class="eq-mf-foot"><button type="button" class="fclear" data-eqmsclear="${k}">Clear</button><button type="button" class="btn btn-primary lp-mini" data-eqmsdone="1">Done</button></div>
          </div>` : ''}
        </div>`;
    }).join('')}</div><button type="button" class="btn btn-outline toggle${eqUI.incOnly ? ' on' : ''}" aria-pressed="${eqUI.incOnly}" data-eqinc="1">Incomplete only</button>`;
}

function eqViewHtml(list) {
    if (eqUI.view === 'list') {
        const lvs = eqLevels();
        return `<div class="view-box eq-table-box"><table class="eq-table"><thead><tr><th>Asset</th><th>Description</th><th>${eqEsc(eqAreaHead())}</th><th>Status</th>${lvs.map(l => `<th>${eqEsc(eqLvName(l))}</th>`).join('')}<th class="num">Open CHK</th><th class="num">Gating Issues</th><th class="num">Non-Gating Issues</th>${eqSchedOn() ? '<th>Next activity</th>' : ''}</tr></thead><tbody>
          ${list.map(r => `<tr data-asset="${eqEsc(r.ref)}"${eqUI.sel === r.ref ? ' class="sel"' : ''}><td class="eq-c-asset"><button type="button" class="mx-tag" data-asset="${eqEsc(r.ref)}">${eqEsc(r.ref)}</button>${eqAssetCx(r)}</td><td class="eq-c-desc">${eqEsc(r.title)}</td><td class="eq-c-area">${eqEsc(r.area)}</td><td class="eq-c-state">${eqBadge(r.state, EQ_STATE_LABELS[r.state])}</td>${lvs.map(l => `<td class="eq-c-lv" data-lv="${eqEsc(eqLvName(l))}">${eqLvBadgeRow(r.row, l)}</td>`).join('')}<td class="num eq-c-chk">${r.openChk}</td><td class="num eq-c-gat">${r.gating ? `<span class="cnt-chip alert">${r.gating}</span>` : '0'}</td><td class="num eq-c-ngat">${r.nonGating}</td>${eqSchedOn() ? `<td class="eq-c-next">${eqEsc(r.next) || '<span class="eq-na">—</span>'}</td>` : ''}</tr>`).join('')}
        </tbody></table></div>`;
    }
    if (eqUI.view === 'card') {
        const groups = {}; EQ_STATE_ORDER.forEach(k => { groups[k] = []; });
        list.forEach(r => groups[r.state].push(r));
        return `<div style="overflow-x: auto; padding-bottom: 4px;"><div class="kanban">${EQ_STATE_ORDER.map(k => `
          <section class="kcol${k === 'success' ? ' done' : ''}" aria-label="${EQ_STATE_LABELS[k]}">
            <div class="kcol-head"><span class="dot tone-${k}"></span><h3>${EQ_STATE_LABELS[k]}</h3><span class="kcol-n">${groups[k].length}</span></div>
            <div class="kcol-body">${groups[k].length ? groups[k].map(r => `
              <div class="cardwrap${eqUI.sel === r.ref ? ' sel' : ''}"><div class="al-card"><button type="button" class="rec" data-asset="${eqEsc(r.ref)}">
                <span class="rec-top"><span class="eq-ref">${eqEsc(r.ref)}</span><span class="rec-sub">${eqEsc(r.area)}</span></span>
                <span class="eq-lvs">${eqLevels().map(l => `<span class="eq-lv"><span>${eqEsc(eqLvName(l))}</span>${eqLvBadgeRow(r.row, l)}</span>`).join('')}</span>
                <span class="eq-iss"><span class="cnt-chip${r.gating ? ' alert' : ''}">${r.gating} Gating</span><span class="cnt-chip">${r.nonGating} Non-Gating</span><span class="rec-sub">open issues</span></span>
              </button></div></div>`).join('') : '<span class="kcol-empty">Nothing here.</span>'}</div>
          </section>`).join('')}</div></div>`;
    }
    if (eqUI.view === 'matrix') {
        const lv = eqLevels().filter(l => eqUI.groups[l]);
        const nG = l => eqShowGate(l) ? 1 : 0;
        const cols = ['140px', '160px'].concat(lv.flatMap(l => (nG(l) ? ['120px'] : []).concat(['170px']))).concat(eqUI.groups.ISS ? ['110px', '110px'] : []).join(' ');
        return `${eqGroupToggles()}<div class="view-box eq-mx-box"><div class="mx" role="table" aria-label="Equipment status matrix">
          <div class="mx-line mx-headrow" style="grid-template-columns: ${cols};"><span class="mx-cell lbl">Asset</span><span class="mx-cell lbl">${eqEsc(eqAreaHead())}</span>${lv.map(l => `<span class="mx-cell mx-gap lbl" style="grid-column: span ${1 + nG(l)};">${eqEsc(eqLvName(l))}</span>`).join('')}${eqUI.groups.ISS ? '<span class="mx-cell mx-gap lbl">Gating Issues</span><span class="mx-cell mx-gap lbl">Non-Gating Issues</span>' : ''}</div>
          <div class="mx-line mx-subrow" style="grid-template-columns: ${cols};"><span class="mx-cell"></span><span class="mx-cell"></span>${lv.map(l => (nG(l) ? `<span class="mx-cell lbl mx-gap">${eqEsc(eqGateHead(l))}</span><span class="mx-cell lbl">` : '<span class="mx-cell lbl mx-gap">') + `${eqEsc(eqStatusHead(l, 'Overall'))}</span>`).join('')}${eqUI.groups.ISS ? '<span class="mx-cell lbl mx-gap">Open</span><span class="mx-cell lbl mx-gap">Open</span>' : ''}</div>
          ${list.map(r => `<div class="mx-line mx-row${eqUI.sel === r.ref ? ' sel' : ''}" style="grid-template-columns: ${cols};" data-asset="${eqEsc(r.ref)}">
            <span class="mx-cell"><button type="button" class="mx-tag" data-asset="${eqEsc(r.ref)}">${eqEsc(r.ref)}</button>${eqAssetCx(r)}</span><span class="mx-cell eq-ell">${eqEsc(r.area)}</span>
            ${lv.map(l => { const g = eqGates(r.row, l)[0]; return (nG(l) ? `<span class="mx-cell mx-gap eq-mono">${g ? (g.id ? eqIdHtml(g, 'eq-gid') : eqEsc(g.text)) : '–'}</span><span class="mx-cell">` : '<span class="mx-cell mx-gap">') + `${eqLvBadgeRow(r.row, l)}</span>`; }).join('')}
            ${eqUI.groups.ISS ? `<span class="mx-cell mx-gap eq-mono">${r.gating}</span><span class="mx-cell mx-gap eq-mono">${r.nonGating}</span>` : ''}
          </div>`).join('')}
        </div></div><span class="lp-muted">Gate CL is the checklist that gates each level. Status words come from the project sheet.</span>`;
    }
    // Checklists (default): gate tiles and overall status per level; a level
    // opens to its support checklists; issues as tiles.
    const lv = eqLevels().filter(l => eqUI.groups[l]);
    const mx = (fn) => list.reduce((m, r) => Math.max(m, fn(r)), 1);
    const MG = {}, MS = {};
    lv.forEach(l => {
        MG[l] = eqShowGate(l) ? mx(r => eqGates(r.row, l).length) : 0;
        MS[l] = eqShowSupp(l) && eqUI.open[l] ? mx(r => eqSupports(r.row, l).length) : 0;
    });
    const maxG = l => MG[l], maxS = l => MS[l];
    const issG = row => eqIssues(row).filter(i => eqGating(i.text)), issN = row => eqIssues(row).filter(i => !eqGating(i.text));
    const maxIG = eqUI.groups.ISS && eqUI.open.ISS ? mx(r => issG(r.row).length) : 0;
    const maxIN = eqUI.groups.ISS && eqUI.open.ISS ? mx(r => issN(r.row).length) : 0;
    const colsFor = l => Array(maxG(l)).fill('128px').concat(['150px']).concat(Array(maxS(l)).fill('128px'));
    const cols = ['140px', '150px'].concat(lv.flatMap(colsFor)).concat(eqUI.groups.ISS ? ['110px'].concat(Array(maxIG).fill('128px'), ['110px'], Array(maxIN).fill('128px')) : []).join(' ');
    const tile = (c, type) => { if (!c) return '<span class="ck-blank" aria-label="None">–</span>'; const t = eqTone(c.text, type); return `<span class="ck-tile" title="${eqEsc((c.type ? c.type + ': ' : '') + (c.id ? c.id + ' - ' : '') + c.text)}">${eqIdHtml(c, 'ck-id')}<span class="ck-st ck-${t}">${eqEsc(eqStatusWord(c.text))}</span></span>`; };
    // The level's status as its design system badge (ARC-693).
    const sum = (row, l) => `<span class="ck-sum ck-badge">${row[`${l} Overall Status`] ? eqLvBadgeRow(row, l) : '–'}</span>`;
    const expBtn = l => eqShowSupp(l) ? `<button type="button" class="ck-exp" data-eqopen="${l}" aria-expanded="${!!eqUI.open[l]}">${eqUI.open[l] ? '−' : '+'}</button>` : '';
    const head = `<div class="ck-line ck-headrow" style="grid-template-columns: ${cols};"><span class="ck-h ck-frz">Asset</span><span class="ck-h ck-frz2">${eqEsc(eqAreaHead())}</span>
      ${lv.map(l => `<span class="ck-h ck-grp ck-gap" style="grid-column: span ${maxG(l) + 1 + maxS(l)};">${expBtn(l)}${eqEsc(eqLvName(l))}</span>`).join('')}
      ${eqUI.groups.ISS ? [['Gating Issues', maxIG], ['Non-Gating Issues', maxIN]].map(([t, n]) => `<span class="ck-h ck-grp ck-gap" style="grid-column: span ${1 + n};"><button type="button" class="ck-exp" data-eqopen="ISS" aria-expanded="${!!eqUI.open.ISS}" aria-label="${eqUI.open.ISS ? 'Close' : 'Open'} the issues">${eqUI.open.ISS ? '−' : '+'}</button>${t}</span>`).join('') : ''}</div>`;
    const sub = `<div class="ck-line ck-subrow" style="grid-template-columns: ${cols};"><span class="ck-h ck-frz"></span><span class="ck-h ck-frz2"></span>
      ${lv.map(l => (maxG(l) ? `<span class="ck-h ck-gap" style="grid-column: span ${maxG(l)};">${eqEsc(eqGateHead(l))}</span><span class="ck-h">` : '<span class="ck-h ck-gap">') + `${eqEsc(eqStatusHead(l, 'Overall status'))}</span>${maxS(l) ? `<span class="ck-h" style="grid-column: span ${maxS(l)};">Support checklists</span>` : ''}`).join('')}
      ${eqUI.groups.ISS ? [maxIG, maxIN].map(n => `<span class="ck-h ck-gap">Open</span>${n ? `<span class="ck-h" style="grid-column: span ${n};">${eqEsc(eqIssName())}</span>` : ''}`).join('') : ''}</div>`;
    const rows = list.map(r => {
        const cells = lv.map(l => {
            const g = eqGates(r.row, l), s = eqSupports(r.row, l);
            return Array.from({ length: maxG(l) }, (_, i) => `<span class="ck-c${i === 0 ? ' ck-gap' : ''}">${tile(g[i], l === 'L4' ? 'test' : 'checklist')}</span>`).join('') +
                `<span class="ck-c${maxG(l) ? '' : ' ck-gap'}">${sum(r.row, l)}</span>` +
                Array.from({ length: maxS(l) }, (_, i) => `<span class="ck-c">${tile(s[i])}</span>`).join('');
        }).join('');
        const tiles = (list, n) => Array.from({ length: n }, (_, i) => `<span class="ck-c">${tile(list[i], 'issue')}</span>`).join('');
        const issCells = eqUI.groups.ISS ? `<span class="ck-c ck-gap"><span class="ck-sum ck-${r.gating ? 'bad' : 'ok'}">${r.gating}</span></span>` + tiles(issG(r.row), maxIG) +
            `<span class="ck-c ck-gap"><span class="ck-sum ck-${r.nonGating ? 'warn' : 'ok'}">${r.nonGating}</span></span>` + tiles(issN(r.row), maxIN) : '';
        return `<div class="ck-line ck-row${eqUI.sel === r.ref ? ' sel' : ''}" style="grid-template-columns: ${cols};" data-asset="${eqEsc(r.ref)}"><span class="ck-c ck-frz"><button type="button" class="mx-tag" data-asset="${eqEsc(r.ref)}">${eqEsc(r.ref)}</button>${eqAssetCx(r)}</span><span class="ck-c ck-frz2 ck-area">${eqEsc(r.area)}</span>${cells}${issCells}</div>`;
    }).join('');
    return `${eqGroupToggles(true)}<div class="view-box eq-ck-box"><div class="ck" role="table" aria-label="Checklists by asset">${head}${sub}${rows}</div></div>
      <span class="lp-muted">Each level shows its gate checklist and overall status; press + on a level to open its support checklists (or issues), and − to close it. Pick an asset to see it on the right.</span>`;
}

function eqGroupToggles(withExpand) {
    const allOpen = eqLevels().filter(eqShowSupp).concat(['ISS']).every(k => eqUI.open[k]);
    return `<div class="eq-groups" role="group" aria-label="Show column groups"><span class="lbl">Show</span>
      ${eqLevels().map(l => [l, eqLvName(l)]).concat([['ISS', eqIssName()]]).map(g => `<button type="button" class="btn btn-outline toggle${eqUI.groups[g[0]] ? ' on' : ''}" aria-pressed="${eqUI.groups[g[0]]}" data-eqgroup="${g[0]}">${eqEsc(g[1])}</button>`).join('')}
      ${withExpand ? `<button type="button" class="btn btn-outline" data-eqexpand="1">${allOpen ? 'Close all levels' : 'Open all levels'}</button>
        <span class="eq-legend">${['ok', 'warn', 'bad', 'info', 'none'].map(t => `<span><span class="ck-sw ck-${t}"></span>${EQ_TONE_LABEL[t]}</span>`).join('')}</span>` : ''}
    </div>`;
}

function eqWire(box) {
    box.onclick = e => {
        const t = e.target;
        if (t.closest('a[href]')) return; // a CxAlloy link opens on its own (ARC-708)
        const mo = t.closest('[data-eqmore]'); if (mo) { eqUI.limit = mo.dataset.eqmore === 'all' ? Infinity : (eqUI.limit || EQ_PAGE) + EQ_PAGE; eqRender(); return; }
        const v = t.closest('[data-eqview]'); if (v) { eqUI.view = v.dataset.eqview; eqUI.limit = EQ_PAGE; eqRender(); return; }
        if (t.closest('[data-eqinc]')) { eqUI.incOnly = !eqUI.incOnly; eqRender(); return; }
        if (t.closest('[data-eqfilters]')) { eqUI.filtersOpen = !eqUI.filtersOpen; eqRender(); const b = document.querySelector('#eq-ds [data-eqfilters].fbtn'); if (b) b.focus(); return; }
        if (t.closest('[data-eqclear]')) { eqUI.f = {}; eqUI.incOnly = false; eqUI.pop = null; eqRender(); return; }
        const ms = t.closest('[data-eqms]');
        if (ms) { eqUI.pop = eqUI.pop === ms.dataset.eqms ? null : ms.dataset.eqms; eqUI.popQ = ''; eqRender(); const q = document.querySelector('#eq-ds .eq-mf-q, #eq-ds [data-eqmsv]'); if (q) q.focus(); return; }
        const mc = t.closest('[data-eqmsclear]'); if (mc) { delete eqUI.f[mc.dataset.eqmsclear]; eqRender(); return; }
        if (t.closest('[data-eqmsdone]')) { const k = eqUI.pop; eqUI.pop = null; eqRender(); const b = document.querySelector(`#eq-ds [data-eqms="${k}"]`); if (b) b.focus(); return; }
        if (eqUI.pop && !t.closest('.eq-mf-pop')) { eqUI.pop = null; eqRender(); return; }
        const g = t.closest('[data-eqgroup]'); if (g) { eqUI.groups[g.dataset.eqgroup] = !eqUI.groups[g.dataset.eqgroup]; eqRender(); return; }
        const o = t.closest('[data-eqopen]'); if (o) { eqUI.open[o.dataset.eqopen] = !eqUI.open[o.dataset.eqopen]; eqRender(); return; }
        if (t.closest('[data-eqexpand]')) { const ks = eqLevels().filter(eqShowSupp).concat(['ISS']); const all = ks.every(k => eqUI.open[k]); ks.forEach(k => { eqUI.open[k] = !all; }); eqRender(); return; }
        const a = t.closest('[data-asset]');
        if (a) { eqUI.sel = a.dataset.asset; eqRender(); eqOpenAsset(a.dataset.asset); }
    };
    const q = box.querySelector('#eq-search');
    if (q) q.oninput = () => { eqUI.q = q.value; eqUI.limit = EQ_PAGE; clearTimeout(eqUI._t); eqUI._t = setTimeout(() => { eqRender(); const n = document.getElementById('eq-search'); if (n) { n.focus(); n.setSelectionRange(n.value.length, n.value.length); } }, 250); };
    box.onchange = e => {
        const c = e.target.closest('[data-eqmsv]');
        if (!c) return;
        const k = c.dataset.eqmsv;
        const sel = eqSel(k).filter(v => v !== c.value);
        if (c.checked) sel.push(c.value);
        if (sel.length) eqUI.f[k] = sel; else delete eqUI.f[k];
        eqUI.limit = EQ_PAGE;
        eqRender();
        const n = document.querySelector(`#eq-ds [data-eqmsv="${k}"][value="${CSS.escape(c.value)}"]`); if (n) n.focus();
    };
    box.oninput = e => {
        const q = e.target.closest('[data-eqmsq]');
        if (!q) return;
        eqUI.popQ = q.value;
        eqRender();
        const n = document.querySelector('#eq-ds .eq-mf-q'); if (n) { n.focus(); n.setSelectionRange(n.value.length, n.value.length); }
    };
    box.onkeydown = e => {
        if (e.key === 'Escape' && eqUI.pop) { const k = eqUI.pop; eqUI.pop = null; eqRender(); const b = document.querySelector(`#eq-ds [data-eqms="${k}"]`); if (b) b.focus(); }
    };
}

function eqOpenAsset(tag) {
    if (typeof schedOpenAssetPanel !== 'function') return;
    const go = () => { schedDrawerRowId = null; schedOpenAssetPanel(tag); };
    if (typeof schedReady !== 'undefined' && !schedReady.loaded && typeof schedReadinessLoad === 'function') {
        schedReadinessLoad().then(go);
    } else go();
}

// Export (page band): the shared export panel (lp-export.js), CSV or PDF.
// "Filtered" follows the search and Filters panel.
function eqExport() {
    if (typeof lpOpenExportPanel !== 'function') return;
    eqNextIdx = null;
    const all = eqUI.rows.map(eqRecord), list = eqFiltered(all);
    lpOpenExportPanel({
        title: 'Export · Equipment', report: 'Equipment Tracker', slug: 'equipment',
        filtered: () => list, all: () => all,
        value: (r, k) => k === 'state' ? EQ_STATE_LABELS[r.state] : r[k],
        groups: { label: 'Statuses', list: EQ_STATE_ORDER.map(k => [EQ_STATE_LABELS[k], EQ_STATE_LABELS[k]]), of: r => EQ_STATE_LABELS[r.state] },
        cols: [['ref', 'Asset'], ['title', 'Description'], ['area', eqAreaHead()], ['phase', 'Building phase'], ['state', 'Status']].concat(eqLevels().map(l => [l.toLowerCase(), `${eqLvName(l)} ${eqStatusHead(l, 'overall status')}`])).concat([['openChk', 'Open CHK'], ['gating', 'Open Gating Issues'], ['nonGating', 'Open Non-Gating Issues']]).concat(eqSchedOn() ? [['next', 'Next activity']] : [])
    });
}

// System config: the old tracker's settings. Opened only from the Settings
// page (Module settings), never from inside the module (product owner,
// 2026-12-01).
// ARC-702: the tracker's setup is in Settings now; the old System config isn't opened.
function eqOpenSystemConfig() {
    if (typeof lpOpenSettings === 'function') lpOpenSettings('eqset');
}
function eqCloseClassic() {
    const host = document.getElementById('equipment-tracker-view');
    if (host) host.classList.remove('eq-classic');
    eqRenderSoon();
    eqLoad(true);
}

// Mount: the new screen sits above the old element inside the view.
function eqEnsureMount() {
    const host = document.getElementById('equipment-tracker-view');
    if (!host || document.getElementById('eq-ds')) return;
    const wrap = document.createElement('div');
    wrap.id = 'eq-ds-wrap';
    wrap.innerHTML = '<div class="eq-classic-bar lp-ds"><span>System config (the tracker\'s settings) is open below.</span><button type="button" class="btn btn-primary" onclick="eqCloseClassic()">Back to Equipment</button></div><div id="eq-ds" class="lp-ds eq-ds"></div>';
    host.insertBefore(wrap, host.firstChild);
}

// Page band buttons for Equipment.
if (typeof schedBandActions === 'function') {
    const _bandBase = schedBandActions;
    schedBandActions = function (viewType) {
        _bandBase(viewType);
        if (viewType !== 'equipment') return;
        const box = document.getElementById('page-band-actions');
        if (!box) return;
        box.innerHTML = `<button type="button" class="btn btn-outline" onclick="eqExport()"><svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M8 2v8M4.5 6.5 8 10l3.5-3.5M3 13h10" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>Export</button>`;
    };
}

// Open Equipment: mount and load (switchMainView -> updatePageBand).
if (typeof updatePageBand === 'function') {
    const _bandUpd = updatePageBand;
    updatePageBand = function (viewType, navBtn) {
        _bandUpd(viewType, navBtn);
        if (viewType === 'equipment') { eqEnsureMount(); eqRenderSoon(); eqLoad(); }
    };
}

window.addEventListener('lp:modules', () => { if (document.getElementById('eq-ds') && eqUI.rows.length && typeof eqRender === 'function') eqRender(); });
