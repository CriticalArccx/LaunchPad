// Schedule readiness (ArcLab redesign, ARC-532, stage 7).
//
// Each activity can list the checks that must be clear on the line's
// asset (launchpad_schedule_config.readiness_rules, sync/readiness_rules.sql).
// The Status column then shows "Ready" or the open items, and the line and
// asset panels list them. Everything is worked out in the browser from data
// LaunchPad already has:
//   - launchpad_dashboard_data.data (CxAlloy via each project's Sheet):
//     equipment, checklists, tests, issues, linked by asset_key = equipment_id
//   - the project's tamper seal Assets table (asset_name, status)
// CxAlloy and the Sheet stay the systems of record; nothing is written
// except the rules themselves.

const SCHED_RULE_CATS = [
    ['chkL2', 'L2 checklists open', 'Checklists'], ['chkL3', 'L3 checklists open', 'Checklists'], ['chkL4', 'L4 checklists open', 'Checklists'],
    ['tstL3', 'L3 tests not passed', 'Tests'], ['tstL4', 'L4 tests not passed', 'Tests'], ['tstFail', 'Failed tests needing retest', 'Tests'],
    ['issGating', 'Gating issues open', 'Issues'], ['issNon', 'Non-gating issues open', 'Issues'],
    ['sealBroken', 'Broken tamper seals', 'Tamper seals'], ['sealNotApplied', 'Seals requested, not applied', 'Tamper seals'],
    ['sealReinspect', 'Seals due for re-inspection', 'Tamper seals']
];
const SCHED_CAT_SHORT = {
    chkL2: ['L2 checklists', 'open'], chkL3: ['L3 checklists', 'open'], chkL4: ['L4 checklists', 'open'],
    tstL3: ['L3 tests', 'not passed'], tstL4: ['L4 tests', 'not passed'], tstFail: ['Tests', 'failed'],
    issGating: ['Gating issues', 'open'], issNon: ['Non-gating issues', 'open'],
    sealBroken: ['Tamper seals', 'broken'], sealNotApplied: ['Tamper seals', 'not applied'], sealReinspect: ['Tamper seals', 're-inspection due']
};

const schedReady = { key: null, loading: false, loaded: false, rules: {}, rulesColumn: true, byNorm: new Map(), seals: new Map(), syncedAt: null };

const schedNorm = s => String(s || '').toUpperCase().replace(/[\s_\-./]+/g, '');

// Completion vocabularies, as dashboard.js uses them.
const SCHED_CL_DONE = ['finished', 'checklist complete', 'verified', 'verified - not included in sampling'];
const SCHED_ISSUE_OPEN = ['open', 'in progress', 'pending review'];

async function schedReadinessLoad() {
    const key = window.LP_CONFIG && LP_CONFIG.projectKey;
    if (!key || typeof _supabase === 'undefined' || schedReady.loading || schedReady.key === key) return;
    schedReady.loading = true;
    schedReady.key = key;
    try {
        const [rulesRes, dashRes, sealRes] = await Promise.all([
            _supabase.from('launchpad_schedule_config').select('readiness_rules').eq('project_key', key).maybeSingle(),
            _supabase.from('launchpad_dashboard_data').select('data, synced_at').eq('project_key', key).maybeSingle(),
            LP_CONFIG.tablePrefix ? _supabase.from(T('Assets')).select('asset_name, status') : Promise.resolve({ data: [] })
        ]);
        schedReady.rulesColumn = !(rulesRes.error && rulesRes.error.code === '42703');
        schedReady.rules = (rulesRes.data && rulesRes.data.readiness_rules) || {};
        const d = (dashRes.data && dashRes.data.data) || {};
        schedReady.syncedAt = (dashRes.data && dashRes.data.synced_at) || null;
        const byKey = new Map();
        (d.equipment || []).forEach(e => {
            const rec = { eq: e, checklists: [], tests: [], issues: [] };
            byKey.set(String(e.equipment_id), rec);
            [e.name, e.equipment_id, e.tag].forEach(n => { if (n) schedReady.byNorm.set(schedNorm(n), rec); });
        });
        const attach = (list, field, nameField) => (list || []).forEach(x => {
            let rec = byKey.get(String(x.asset_key));
            if (!rec && x[nameField]) rec = schedReady.byNorm.get(schedNorm(x[nameField]));
            if (rec) rec[field].push(x);
        });
        attach(d.checklists, 'checklists', 'asset_name');
        attach(d.tests, 'tests', 'asset_name');
        attach(d.issues, 'issues', 'asset_name');
        schedReady.seals = new Map();
        ((sealRes && sealRes.data) || []).forEach(s => {
            const k = schedNorm(s.asset_name);
            if (!k) return;
            if (!schedReady.seals.has(k)) schedReady.seals.set(k, []);
            schedReady.seals.get(k).push(s);
        });
        schedReady.loaded = true;
    } catch (e) {
        console.warn('Readiness data could not be loaded', e);
    } finally {
        schedReady.loading = false;
        if (typeof autoCleanUI === 'function') autoCleanUI();
    }
}

function schedRuleFor(activity) {
    const a = String(activity || '').trim().toLowerCase();
    if (!a) return null;
    const k = Object.keys(schedReady.rules || {}).find(x => x.trim().toLowerCase() === a);
    return k ? schedReady.rules[k] : null;
}

const schedLevelOf = x => {
    const m = String(x.level || x.type || x.name || '').match(/(?:level|lvl|\bl)\s*-?\s*([234])/i);
    return m ? m[1] : null;
};

// The open items behind each check, for one asset.
function schedOpenByCat(rec, assetText) {
    const out = {};
    const cl = (rec && rec.checklists) || [];
    const ts = (rec && rec.tests) || [];
    const is = (rec && rec.issues) || [];
    const clOpen = lv => cl.filter(c => schedLevelOf(c) === lv && !(c.is_verified === true || SCHED_CL_DONE.includes(String(c.status || '').toLowerCase())));
    out.chkL2 = clOpen('2'); out.chkL3 = clOpen('3'); out.chkL4 = clOpen('4');
    const notPassed = lv => ts.filter(t => (schedLevelOf(t) || '3') === lv && String(t.status || '').toLowerCase() !== 'passed');
    out.tstL3 = notPassed('3'); out.tstL4 = notPassed('4');
    out.tstFail = ts.filter(t => /fail/i.test(t.status || ''));
    const issOpen = is.filter(i => SCHED_ISSUE_OPEN.includes(String(i.status || '').toLowerCase()));
    const gating = i => /high|critical|gating|urgent|^1\b/i.test(i.priority || '');
    out.issGating = issOpen.filter(gating);
    out.issNon = issOpen.filter(i => !gating(i));
    const seals = schedReady.seals.get(schedNorm(assetText)) || (rec && rec.eq ? schedReady.seals.get(schedNorm(rec.eq.name)) : null) || [];
    out.sealBroken = seals.filter(s => /broken|non-approved|non approved/i.test(s.status || ''));
    out.sealNotApplied = seals.filter(s => /requested|ready for reseal|pending/i.test(s.status || ''));
    out.sealReinspect = seals.filter(s => /re-?inspect/i.test(s.status || ''));
    return out;
}

// Readiness for a schedule line ({activity, asset}).
//   null              no rule for this activity (keep the typed Status)
//   {noMatch: true}   rule set, but the asset isn't in the CxAlloy data
//   {ready, items[], byCat, cats[]}
function schedReadinessForLine(r) {
    if (!schedReady.loaded) return null;
    const cats = schedRuleFor(r.activity);
    if (!cats) return null;
    const rec = schedReady.byNorm.get(schedNorm(r.asset));
    if (!rec && !schedReady.seals.has(schedNorm(r.asset))) return { noMatch: true, items: [], cats };
    const byCat = schedOpenByCat(rec, r.asset);
    const items = cats.filter(c => byCat[c] && byCat[c].length).map(c => {
        const s = SCHED_CAT_SHORT[c] || [c, 'open'];
        return `${s[0]}: ${byCat[c].length} ${s[1]}`;
    });
    return { ready: items.length === 0, items, byCat, cats, rec };
}

function schedReadinessForRow(row) {
    return schedReadinessForLine({ activity: schedCellValue(row, 3), asset: schedCellValue(row, 4) });
}

// ---------- Status column ----------
// The status cell's HTML is saved to the database as-is, so readiness is
// drawn from attributes on the cell (css/launchpad-schedule.css), never
// written inside it.
function schedPaintReadiness() {
    if (!schedReady.loaded) return;
    document.querySelectorAll('#main-content-area .cell-row').forEach(row => {
        const cell = row.querySelector('.status-cell[data-col-index="5"]');
        if (!cell) return;
        const res = isRowReallyBlank(row) ? null : schedReadinessForRow(row);
        if (!res) { cell.removeAttribute('data-lp-ready'); cell.removeAttribute('data-lp-text'); return; }
        if (res.noMatch) { cell.setAttribute('data-lp-ready', 'nomatch'); cell.setAttribute('data-lp-text', 'No CxAlloy match'); return; }
        cell.setAttribute('data-lp-ready', res.ready ? 'ready' : 'open');
        cell.setAttribute('data-lp-text', res.ready ? 'Ready' : res.items.map(i => '• ' + i).join('\n'));
    });
    // Week headers: "n with open items".
    document.querySelectorAll('#main-content-area .week-container').forEach(wk => {
        const head = wk.querySelector(':scope > .week-header');
        if (!head) return;
        const n = wk.querySelectorAll('.cell-row .status-cell[data-lp-ready="open"]').length;
        let chip = head.querySelector('.lp-open-chip');
        if (!chip) { chip = document.createElement('span'); chip.className = 'cnt-chip alert lp-open-chip'; head.insertBefore(chip, head.querySelector('.roll')); }
        chip.hidden = !n;
        chip.textContent = `${n} with open items`;
    });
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
    const res = schedReadinessForRow(row);
    return !!(res && res.ready);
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
function schedItemLabel(cat, x) {
    if (cat.startsWith('seal')) return { ref: x.seal_number ? '#' + x.seal_number : 'Seal', title: x.asset_name || '', status: x.status || '' };
    return { ref: x.name || x.number || x.id || '', title: [x.level, x.type, x.assigned_company].filter(Boolean).join(' · '), status: x.status || x.priority || '' };
}

function schedRenderDrawerOpenItems(el, row) {
    const box = el.querySelector('.lp-drawer-open');
    if (!box) return;
    const activity = schedCellValue(row, 3);
    const res = schedReadinessForRow(row);
    const isAdmin = !!window.isAdmin;
    if (!schedReady.loaded) { box.hidden = true; return; }
    box.hidden = false;
    if (!res) {
        box.innerHTML = `<div class="lp-oi-h"><h3>Open items for this activity</h3></div>
          <span class="lp-oi-sub">No checks are set for ${schedEsc(activity || 'this activity')} yet, so the Status column shows the typed status.</span>
          ${isAdmin ? `<button type="button" class="btn btn-secondary lp-oi-edit">Choose checks</button>` : ''}`;
    } else {
        const all = [];
        if (!res.noMatch) res.cats.forEach(c => (res.byCat[c] || []).forEach(x => all.push([c, x])));
        box.style.borderColor = res.noMatch ? '#d6d3cb' : (res.ready ? '#74c690' : '#ee8080');
        box.style.background = res.noMatch ? '#ffffff' : (res.ready ? '#f4faf6' : '#fff7f7');
        box.innerHTML = `<div class="lp-oi-h"><h3>Open items for this activity</h3><span class="cnt-chip${all.length ? ' alert' : ''}">${all.length}</span></div>
          <span class="lp-oi-sub">Checks: ${res.cats.map(c => schedEsc((SCHED_RULE_CATS.find(x => x[0] === c) || [c, c])[1])).join(', ') || 'none'}${isAdmin ? ' · <button type="button" class="fb-link lp-oi-edit">Change</button>' : ''}</span>
          ${res.noMatch ? `<span class="lp-oi-sub">This asset isn't in the project's CxAlloy data, so it can't be checked.</span>` :
            res.ready ? `<span class="lp-oi-ok"><svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="m3.5 8.5 3 3 6-7" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>Nothing open for this line.</span>` :
            all.slice(0, 8).map(([c, x]) => { const l = schedItemLabel(c, x); return `<div class="lp-oi-row"><span class="ref-pill">${schedEsc(l.ref)}</span><span class="lp-oi-t"><span>${schedEsc((SCHED_CAT_SHORT[c] || [c])[0])}</span><span class="lp-muted">${schedEsc(l.title)}</span></span><span class="lp-oi-st">${schedEsc(l.status)}</span></div>`; }).join('') +
            (all.length > 8 ? `<span class="lp-oi-sub">and ${all.length - 8} more</span>` : '')}`;
    }
    const edit = box.querySelector('.lp-oi-edit');
    if (edit) edit.onclick = () => schedEditRule(box, activity, row);
}

// Admin: pick the checks for an activity (saved per project).
function schedEditRule(box, activity, row) {
    if (!schedReady.rulesColumn) {
        box.innerHTML = `<span class="lp-oi-sub">Readiness rules need sync/readiness_rules.sql to be run in Supabase first.</span>`;
        return;
    }
    const cur = schedRuleFor(activity) || [];
    let groups = '';
    ['Checklists', 'Tests', 'Issues', 'Tamper seals'].forEach(g => {
        groups += `<span class="lbl">${g}</span>` + SCHED_RULE_CATS.filter(c => c[2] === g).map(c =>
            `<label class="lp-chk"><input type="checkbox" value="${c[0]}"${cur.includes(c[0]) ? ' checked' : ''}> ${schedEsc(c[1])}</label>`).join('');
    });
    box.style.borderColor = '#d6d3cb';
    box.style.background = '#ffffff';
    box.innerHTML = `<div class="lp-oi-h"><h3>Checks for ${schedEsc(activity)}</h3></div>
      <span class="lp-oi-sub">A line for this activity is Ready when none of these are open on its asset.</span>
      <div class="lp-oi-cats">${groups}</div>
      <div style="display: flex; gap: 8px;"><button type="button" class="btn btn-primary lp-oi-save">Save checks</button><button type="button" class="btn btn-outline lp-oi-cancel">Cancel</button></div>
      <span class="lp-err" hidden></span>`;
    box.querySelector('.lp-oi-cancel').onclick = () => schedRenderDrawerOpenItems(box.closest('#sched-drawer'), row);
    box.querySelector('.lp-oi-save').onclick = async () => {
        const cats = Array.from(box.querySelectorAll('input[type="checkbox"]:checked')).map(i => i.value);
        const rules = Object.assign({}, schedReady.rules);
        Object.keys(rules).forEach(k => { if (k.trim().toLowerCase() === activity.trim().toLowerCase()) delete rules[k]; });
        rules[activity] = cats;
        const { error } = await _supabase.from('launchpad_schedule_config')
            .upsert({ project_key: LP_CONFIG.projectKey, readiness_rules: rules, updated_by: window.__currentUserEmail || null }, { onConflict: 'project_key' });
        if (error) {
            const e = box.querySelector('.lp-err');
            e.textContent = error.code === '42703' ? 'Run sync/readiness_rules.sql in Supabase first.' : 'Could not save: ' + error.message;
            e.hidden = false;
            return;
        }
        schedReady.rules = rules;
        autoCleanUI();
        schedOpenLine(row);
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
        ${rec ? sec('Checklists', rec.checklists, c => row3(c.level || 'Checklist', c.name || c.type || '', c.status || '')) : ''}
        ${rec ? sec('Functional tests', rec.tests, t => row3(t.attempt_count ? `Attempt ${t.attempt_count}` : 'Test', t.name || '', t.status || '')) : ''}
        ${sec('Tamper seals', seals, s => row3(s.seal_number ? '#' + s.seal_number : 'Seal', s.location || '', s.status || ''))}
        ${sec('Scheduled activities', lines, r => row3(schedFmtDate(new Date(r.day_label + 'T00:00:00')), r.activity || '', SCHED_STATE_LABELS[schedStateFrom(r.result, r.status)]))}
        ${schedReady.syncedAt ? `<span class="lp-muted" style="font-size: 12px;">CxAlloy data as of ${schedEsc(new Date(schedReady.syncedAt).toLocaleString())}</span>` : ''}
      </div>`;
    const back = el.querySelector('.lp-back');
    if (back) back.onclick = () => { const row = document.getElementById(backRowId); if (row) schedOpenLine(row); };
    el.hidden = false;
    el.scrollTop = 0;
}
