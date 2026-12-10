// Power Flow screen (ArcLab redesign, ARC-532).
//
// The canvas Power Flow: Asset diagram | Match-up | Single lines tabs, stat
// cards, status bar, and for the drawing assets a Diagram (one column per
// source path, one tier per step from the source, coloured by commissioning
// level or by next scheduled activity), Cards by level and a List. Match-up
// lists every drawing tag with how it matched and its decision. An asset
// opens its panel (levels, CHK/ISS, seals, next activity).
//
// Read-only: everything comes from the existing <powerflow-view> element's
// model (its import, decisions, Equipment Tracker rows, LP status, seals and
// schedule). Importing a drawing, the match-up rules and decisions stay in
// the existing tools ("Setup and match-up" in the page band).

const PF_LEVEL_STATE = { track: 'draft', designed: 'notStarted', l2: 'partial', l3: 'inProgress', l4: 'success', qcx: 'closed', pending: 'notStarted' };
const PF_STATE_LABELS = { draft: 'Track only, no Cx', notStarted: 'Designed', partial: 'Level 2 ready', inProgress: 'Energization / L3 ready', success: 'Level 4 ready', closed: 'QCx complete' };
const PF_STATE_ORDER = ['draft', 'notStarted', 'partial', 'inProgress', 'success', 'closed'];
// Groups for Cards and the level filter: the levels, then tags not matched yet.
const PF_GROUP_LABELS = Object.assign({}, PF_STATE_LABELS, { pending: 'Not matched yet' });
const PF_GROUP_TONE = k => k === 'pending' ? 'notStarted' : k;
const PF_DECISION = {
    pending: ['inProgress', 'Needs decision'], matched: ['success', 'Matched'], attached: ['success', 'Attached'], track: ['draft', 'Track only'],
    ignored: ['closed', 'Ignored'], drawingOnly: ['partial', 'Drawing only'], offpath: ['closed', 'Off power path']
};
const PF_EDGE_LABELS = {
    exact: 'Exact tag', unreadable: 'Unreadable tag', spare: 'Spare / space', others: 'By others', ofe: 'Owner furnished (OFE)', sub: 'Part of a larger asset',
    fuzzy: 'Tag close to a known asset', notInList: 'On drawing, not in asset list', notOnDrawing: 'In asset list, not on any drawing', custom: 'Custom rule'
};
const pfUI = { key: null, loading: false, error: '', needsSql: false, nodes: [], tags: [], imp: null, tab: 'assets', view: 'diagram', mview: 'list', colour: 'status', q: '', section: '', sel: null };
const pfEsc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pfKey = v => String(v == null ? '' : v).trim().toUpperCase();

function pfHost() { return document.querySelector('#powerflow-view-container powerflow-view'); }

async function pfLoad(force) {
    const key = window.LP_CONFIG && LP_CONFIG.projectKey;
    if (!key || pfUI.loading || (pfUI.key === key && !force)) return;
    pfUI.loading = true;
    pfUI.key = key;
    pfUI.error = '';
    pfRender();
    try {
        await ensureViewMounted('powerflow');
        const el = pfHost();
        if (!el) throw new Error('Power Flow did not load');
        if (force && el.loaded && typeof el.load === 'function') { el.loaded = false; el.load(); }
        await new Promise((resolve, reject) => {
            const t0 = Date.now();
            const tick = setInterval(() => {
                if (el.loaded || el.err || el.needsSql) { clearInterval(tick); resolve(); }
                else if (Date.now() - t0 > 60000) { clearInterval(tick); reject(new Error('timed out')); }
            }, 200);
        });
        pfBuild(el);
    } catch (e) {
        console.warn('Power Flow could not be loaded', e);
        pfUI.error = 'Power Flow could not be loaded. Check your connection and refresh.';
    } finally {
        pfUI.loading = false;
        pfRender();
    }
}

function pfBuild(el) {
    pfUI.needsSql = !!el.needsSql;
    pfUI.error = el.err || '';
    pfUI.imp = el.imp || null;
    const today = schedDayKey(new Date());
    const byKey = new Map((el.nodes || []).map(n => [n.k, n]));
    const depthOf = (n, seen) => {
        const up = n.fed ? byKey.get(pfKey(n.fed)) : null;
        if (!up || seen.has(up.k)) return 0;
        seen.add(up.k);
        return 1 + depthOf(up, seen);
    };
    pfUI.nodes = (el.nodes || []).map(n => {
        const level = el.levelOf(n);
        const cx = el.cxRows(n);
        const seals = el.sealsOf(n);
        const sched = el.schedOf(n);
        const next = sched.find(r => String(r.day_label) >= today && !/pass|complete/i.test(r.result || ''));
        const dec = PF_DECISION[n.kind] || ['notStarted', n.kind];
        const chkOpen = cx.rows.reduce((sum, r) => {
            const m = /^(\d+)\s*\/\s*(\d+)$/.exec(String(r.chk || '').trim());
            return sum + (m ? Math.max(0, Number(m[2]) - Number(m[1])) : 0);
        }, 0);
        return {
            id: n.k, tag: n.tag, title: n.description || '', type: n.type, section: n.section, fed: n.fed, source: String(n.t.row.source || '').trim().toUpperCase(),
            sheet: (n.t.row.sheets || []).join(', ') || n.t.row.sheet || '', scope: n.spa, assetName: n.assetName, kind: n.kind, level,
            status: PF_LEVEL_STATE[level] || 'notStarted', statusLabel: level === 'pending' ? 'Not matched yet' : PF_STATE_LABELS[PF_LEVEL_STATE[level]],
            group: level === 'pending' ? 'pending' : (PF_LEVEL_STATE[level] || 'notStarted'),
            match: dec[1], matchState: dec[0], cx, chkText: cx.hasTracker ? cx.rows.map(r => `${r.level} ${r.chk}`).join(' · ') : '—', chkOpen,
            issText: cx.iss, issOpen: Number((/^(\d+) open/.exec(cx.iss) || [0, 0])[1]), seals, sched, next,
            nextText: next ? `${schedFmtDate(new Date(next.day_label + 'T00:00:00'))} · ${next.activity || 'Activity'}` : '', depth: depthOf(n, new Set([n.k]))
        };
    });
    pfUI.tags = (el.tags || []).map(t => {
        const dec = PF_DECISION[t.decision.kind] || ['notStarted', t.decision.kind];
        return {
            id: 'tag:' + t.k, tag: t.row.asset_tag, asset: t.decision.asset || t.suggest || '', rule: t.decision.auto ? (t.ruleAction === 'accept' && t.edge === 'exact' ? 'Exact match' : 'By the project rule') : 'Decided by ' + (t.decision.logged && t.decision.logged.created_by || 'an admin'),
            edge: PF_EDGE_LABELS[t.edge] || t.edge || '', hint: t.hint || '', sheet: (t.row.sheets || []).join(', ') || t.row.sheet || '', section: t.row.section || '',
            status: dec[0], statusLabel: dec[1]
        };
    }).concat((el.offDrawing || []).map(o => {
        const dec = PF_DECISION[o.kind] || ['inProgress', 'Needs decision'];
        return { id: o.subj, tag: '', asset: o.name, rule: o.auto ? 'By the project rule' : 'Decided by an admin', edge: PF_EDGE_LABELS.notOnDrawing, hint: '', sheet: '', section: o.area || '', status: dec[0], statusLabel: dec[1] };
    }));
}

function pfBadge(state, label, size) {
    if (!(window.ArcLab && ArcLab.createStatusBadge)) return pfEsc(label);
    return ArcLab.createStatusBadge(state, { label, size: size || 'compact' }).outerHTML;
}

const PF_COLS = [
    ['type', 'Type', n => n.type], ['fed', 'Fed from', n => n.fed || 'No source'], ['match', 'Match-up', n => n.match],
    ['src', 'Source', n => n.source]
];
function pfFiltered() {
    const q = pfUI.q.trim().toLowerCase();
    pfUI.cf = pfUI.cf || {};
    return pfUI.nodes.filter(n => (!pfUI.section || n.section === pfUI.section) && (!pfUI.status || n.group === pfUI.status) && lpColPass(PF_COLS, pfUI.cf, n) &&
        (!q || [n.tag, n.title, n.type, n.section, n.fed, n.assetName, n.statusLabel, n.match].some(v => String(v || '').toLowerCase().includes(q))));
}

function pfRender() {
    const box = document.getElementById('pf-ds');
    if (!box) return;
    if (pfUI.loading && !pfUI.nodes.length && !pfUI.tags.length) { box.innerHTML = '<div class="lp-empty">Loading the power flow…</div>'; return; }
    if (pfUI.error) { box.innerHTML = `<div class="lp-empty">${pfEsc(pfUI.error)}</div>`; return; }
    if (pfUI.needsSql) { box.innerHTML = '<div class="lp-empty">Power Flow needs a one-time database setup: an admin runs sync/power_flow.sql in Supabase.</div>'; return; }
    const tabs = [['assets', 'Asset diagram'], ['matchup', 'Match-up'], ['single', 'Single lines']];
    const tabBar = `<div role="tablist" aria-label="Sections" class="pf-tabs">${tabs.map(t => `<button type="button" role="tab" class="tab${pfUI.tab === t[0] ? ' on' : ''}" aria-selected="${pfUI.tab === t[0]}" data-pftab="${t[0]}">${t[1]}</button>`).join('')}</div>`;
    if (!pfUI.imp) {
        box.innerHTML = tabBar + `<div class="lp-empty">No drawing has been imported for this project yet.${window.userRole === 'admin' ? ' Use "Setup and match-up" to import the power flow table from the single-line drawings.' : ' An admin imports it from the single-line drawings.'}</div>`;
        pfWire(box);
        return;
    }
    if (pfUI.tab === 'single') {
        box.innerHTML = tabBar + `<div class="pf-ph"><span class="pf-ph-t">Single lines arrive in phase 2</span><span class="pf-ph-s">Each single-line sheet will show as an image with every matched asset outlined in its commissioning level. Until then, use the asset diagram.</span></div>`;
        pfWire(box);
        return;
    }
    box.innerHTML = tabBar + (pfUI.tab === 'matchup' ? pfMatchupHtml() : pfAssetsHtml());
    pfWire(box);
}

function pfStats(cards) {
    return `<div class="stats-grid">${cards.map(s => `<div class="al-card al-stat"><div class="al-stat__label">${s[0]}</div><div class="al-stat__value">${s[1]}</div>${s[2] ? `<div class="al-stat__source">${s[2]}</div>` : ''}</div>`).join('')}</div>`;
}
function pfDist(items, order, labels) {
    const by = {}; items.forEach(x => { const k = x.group || x.status; by[k] = (by[k] || 0) + 1; });
    const n = k => by[k] || 0;
    return `<div class="lp-dist"><div class="lp-dist-bar" role="img" aria-label="Status breakdown">${order.filter(k => n(k)).map(k => `<span class="tone-${k}" style="width: ${(n(k) / Math.max(1, items.length) * 100).toFixed(2)}%;" title="${labels[k]}: ${n(k)}"></span>`).join('')}</div>
      <div class="lp-dist-legend">${order.filter(k => labels[k]).map(k => `<span><span class="dot tone-${k}"></span>${labels[k]} <strong>${n(k)}</strong></span>`).join('')}</div></div>`;
}
const PF_VIEW_ICONS = {
    diagram: '<rect x="5.5" y="1.5" width="5" height="3.5" rx="1" stroke="currentColor" stroke-width="1.4"/><rect x="1.5" y="11" width="5" height="3.5" rx="1" stroke="currentColor" stroke-width="1.4"/><rect x="9.5" y="11" width="5" height="3.5" rx="1" stroke="currentColor" stroke-width="1.4"/><path d="M8 5v3M4 11V8h8v3" stroke="currentColor" stroke-width="1.4"/>',
    card: '<rect x="2" y="2" width="5" height="5" rx="1" stroke="currentColor" stroke-width="1.5"/><rect x="9" y="2" width="5" height="5" rx="1" stroke="currentColor" stroke-width="1.5"/><rect x="2" y="9" width="5" height="5" rx="1" stroke="currentColor" stroke-width="1.5"/><rect x="9" y="9" width="5" height="5" rx="1" stroke="currentColor" stroke-width="1.5"/>',
    list: '<path d="M5 4h9M5 8h9M5 12h9M2 4h.01M2 8h.01M2 12h.01" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>'
};
function pfSeg(name, opts, cur, attr, icons) {
    return `<div class="seg" role="group" aria-label="${name}">${opts.map(o => `<button type="button" class="seg-btn${o[0] === cur ? ' on' : ''}" aria-pressed="${o[0] === cur}" ${attr}="${o[0]}">${icons && PF_VIEW_ICONS[o[0]] ? `<svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">${PF_VIEW_ICONS[o[0]]}</svg>` : ''}${pfEsc(o[1])}</button>`).join('')}</div>`;
}

function pfAssetsHtml() {
    const all = pfUI.nodes;
    const list = pfFiltered();
    const lv4 = all.filter(n => n.status === 'success' || n.status === 'closed').length;
    const needs = pfUI.tags.filter(t => t.statusLabel === 'Needs decision').length;
    const sections = [...new Set(all.map(n => n.section))].sort();
    const imp = pfUI.imp;
    pfUI.cf = pfUI.cf || {};
    const nF = (pfUI.status ? 1 : 0) + (pfUI.section ? 1 : 0) + lpColCount(pfUI.cf);
    const impText = imp ? `Drawing imported ${schedFmtDate(new Date(imp.created_at))} · ${all.length} assets · newest import wins` : '';
    let body;
    if (!list.length) body = '<div class="lp-empty">Nothing matches this search or filter.</div>';
    else if (pfUI.view === 'card') {
        const order = PF_STATE_ORDER.concat(list.some(n => n.group === 'pending') ? ['pending'] : []);
        const g = {}; order.forEach(k => { g[k] = []; });
        list.forEach(n => (g[n.group] || g.notStarted).push(n));
        body = `<div style="overflow-x: auto; padding-bottom: 4px;"><div class="kanban">${order.map(k => `
          <section class="kcol" aria-label="${PF_GROUP_LABELS[k]}"><div class="kcol-head"><span class="dot tone-${PF_GROUP_TONE(k)}"></span><h3>${PF_GROUP_LABELS[k]}</h3><span class="kcol-n">${g[k].length}</span></div>
            <div class="kcol-body">${g[k].length ? g[k].slice(0, 200).map(n => `
              <div class="cardwrap${pfUI.sel === n.id ? ' sel' : ''}"><div class="al-card"><button type="button" class="rec" data-pf="${pfEsc(n.id)}">
                <span class="rec-top"><span class="ref-pill">${pfEsc(n.tag)}</span>${pfBadge(n.status, n.statusLabel)}</span>
                <span class="rec-t"><span class="rec-title">${pfEsc(n.title || n.type)}</span><span class="rec-sub">${pfEsc(n.type)}</span></span>
                <span class="rec-meta">${[['Fed from', n.fed], ['Section', n.section], ['Match-up', n.match]].map(m => `<span><span>${m[0]}</span><span>${pfEsc(m[1] || '—')}</span></span>`).join('')}</span>
              </button></div></div>`).join('') : '<span class="kcol-empty">Nothing here.</span>'}${g[k].length > 200 ? `<span class="kcol-empty">and ${g[k].length - 200} more · narrow the search</span>` : ''}</div>
          </section>`).join('')}</div></div>`;
    } else if (pfUI.view === 'list') {
        body = `<div class="view-box br-list"><table class="eq-table"><thead><tr><th>Tag</th><th>Type</th><th>Section</th><th>Fed from</th><th class="ctr">Source</th><th>Match-up</th><th>Cx level</th></tr></thead><tbody>${list.map(n => `
          <tr data-pf="${pfEsc(n.id)}"${pfUI.sel === n.id ? ' class="sel"' : ''}><td><span class="ref-pill">${pfEsc(n.tag)}</span></td><td>${pfEsc(n.type)}</td><td>${pfEsc(n.section)}</td><td>${n.fed ? `<span class="pf-mono">${pfEsc(n.fed)}</span>` : ''}</td><td class="ctr">${pfEsc(n.source)}</td><td>${pfEsc(n.match)}</td><td>${pfBadge(n.status, n.statusLabel)}</td></tr>`).join('')}</tbody></table></div>`;
    } else body = pfDiagramHtml(list);
    return pfStats([['Drawing assets', all.length, ''], ['Level 4 ready or better', lv4, ''], ['Energization / L3 ready', all.filter(n => n.status === 'inProgress').length, ''], ['Needs a match-up decision', needs, 'Match-up tab']]) +
        pfDist(all.filter(n => n.group !== 'pending'), PF_STATE_ORDER, PF_STATE_LABELS) +
        (all.some(n => n.group === 'pending') ? `<p class="lp-muted" style="margin: -4px 0 8px;">${all.filter(n => n.group === 'pending').length} drawing tag(s) not matched to an asset yet, so not counted above.</p>` : '') + `
      <div class="filter-dock"><div class="lp-tb-row">
        ${pfSeg('View', [['diagram', 'Diagram'], ['card', 'Cards'], ['list', 'List']], pfUI.view, 'data-pfview', true)}
        <div style="flex: 1 1 220px; max-width: 360px;"><label for="pf-search" class="lp-sr">Search the drawing</label><input id="pf-search" class="input" type="search" placeholder="Search" value="${pfEsc(pfUI.q)}"></div>
        ${lpFilterButton('pf', nF, pfUI.filtersOpen)}
        <span class="lp-muted lp-count">${list.length} of ${all.length} assets</span>
      </div>
      ${pfUI.filtersOpen ? lpFilterPanel('pf', `<label class="fl"><span class="lbl">Cx level</span><select id="pf-status" class="input" style="width: auto; min-width: 200px;"><option value="">All levels</option>${PF_STATE_ORDER.concat(['pending']).map(k => `<option value="${k}"${pfUI.status === k ? ' selected' : ''}>${PF_GROUP_LABELS[k]}</option>`).join('')}</select></label>
        <label class="fl"><span class="lbl">Section</span><select id="pf-section" class="input" style="width: auto; min-width: 180px;"><option value="">All sections</option>${sections.map(s => `<option${pfUI.section === s ? ' selected' : ''}>${pfEsc(s)}</option>`).join('')}</select></label>
        ${pfUI.view === 'diagram' ? `<div class="fl"><span class="lbl">Colour by</span>${pfSeg('Colour by', [['status', 'Commissioning status'], ['sched', 'Scheduled activities']], pfUI.colour, 'data-pfcolour')}</div>` : ''}` + lpColFields('pf', PF_COLS, all, pfUI.cf), nF, `${list.length} of ${all.length} assets`) : ''}
      </div>
      ${body}
      ${pfUI.view === 'diagram' ? `<div class="pf-legend"><span class="lbl">Levels</span>${PF_STATE_ORDER.map(k => pfBadge(k, PF_STATE_LABELS[k])).join('')}<span class="lp-muted" style="margin-left: auto;">${pfEsc(impText)}</span></div>` : ''}`;
}

function pfDiagramHtml(list) {
    const cols = {};
    list.forEach(n => { const c = n.source ? 'Source ' + n.source : 'No source path'; ((cols[c] = cols[c] || [])[n.depth] = cols[c][n.depth] || []).push(n); });
    const names = Object.keys(cols).sort((a, b) => (a === 'No source path') - (b === 'No source path') || a.localeCompare(b));
    const node = n => `<button type="button" class="pf-node${pfUI.sel === n.id ? ' sel' : ''}" data-pf="${pfEsc(n.id)}" aria-label="${pfEsc(`${n.tag}, ${n.statusLabel}`)}">
        <span class="pf-node-top"><span class="pf-mono">${pfEsc(n.tag)}</span><span class="lp-muted">${pfEsc(n.type)}</span></span>
        ${pfUI.colour === 'sched' ? `<span class="pf-next"><svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true"><rect x="2" y="3" width="12" height="11" rx="1.5" stroke="currentColor" stroke-width="1.5"/><path d="M2 6.5h12M5.5 1.5v3M10.5 1.5v3" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>${pfEsc(n.nextText || 'Nothing scheduled')}</span>` : pfBadge(n.status, n.statusLabel)}
        <span class="pf-node-meta"><span>CHK ${n.cx.hasTracker ? n.chkOpen + ' open' : '—'}</span><span>ISS ${pfEsc(n.issOpen)}</span><span title="Tamper seals on record"><svg width="12" height="12" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M10 2.5 16 5v5c0 3.5-2.6 6.2-6 7.5-3.4-1.3-6-4-6-7.5V5l6-2.5Z" stroke="currentColor" stroke-width="1.8"/></svg>${n.seals.length}</span></span>
        ${n.kind === 'pending' ? '<span class="pf-needs">Needs a match-up decision</span>' : ''}
      </button>`;
    return `<div class="view-box pf-diagram"><div class="pf-cols">${names.map(c => `
      <div class="pf-col"><span class="chip">${pfEsc(c)}</span>
        ${(cols[c] || []).map((tier, i) => tier ? `<div class="pf-tier">${i > 0 ? '<div class="conn"></div>' : ''}<div class="pf-tier-row">${tier.sort((a, b) => a.tag.localeCompare(b.tag)).map(node).join('')}</div></div>` : '').join('')}
      </div>`).join('')}</div></div>`;
}

function pfMatchupHtml() {
    const all = pfUI.tags;
    const q = pfUI.q.trim().toLowerCase();
    const list = all.filter(t => (!pfUI.mstatus || t.status === pfUI.mstatus) && (!q || [t.tag, t.asset, t.rule, t.edge, t.sheet, t.section, t.statusLabel].some(v => String(v || '').toLowerCase().includes(q))));
    const labels = { inProgress: 'Needs decision', success: 'Matched', partial: 'Drawing only', draft: 'Track only', closed: 'Ignored' };
    const order = ['inProgress', 'success', 'partial', 'draft', 'closed'];
    const by = k => all.filter(t => t.status === k).length;
    let body;
    if (!list.length) body = '<div class="lp-empty">Nothing matches this search.</div>';
    else if (pfUI.mview === 'card') {
        const g = {}; order.forEach(k => { g[k] = []; });
        list.forEach(t => (g[t.status] || g.inProgress).push(t));
        body = `<div style="overflow-x: auto; padding-bottom: 4px;"><div class="kanban">${order.map(k => `
          <section class="kcol" aria-label="${labels[k]}"><div class="kcol-head"><span class="dot tone-${k}"></span><h3>${labels[k]}</h3><span class="kcol-n">${g[k].length}</span></div>
            <div class="kcol-body">${g[k].length ? g[k].slice(0, 200).map(t => `<div class="cardwrap"><div class="al-card"><div class="rec pf-rec">
              <span class="rec-top"><span class="ref-pill">${pfEsc(t.tag || '—')}</span>${pfBadge(t.status, t.statusLabel)}</span>
              <span class="rec-t"><span class="rec-title">${pfEsc(t.asset || 'No LaunchPad asset')}</span><span class="rec-sub">${pfEsc(t.section)}</span></span>
              <span class="rec-meta">${[['How it matched', t.rule], ['Edge case', t.edge], ['Sheet', t.sheet]].map(m => `<span><span>${m[0]}</span><span>${pfEsc(m[1] || '—')}</span></span>`).join('')}</span>
            </div></div></div>`).join('') : '<span class="kcol-empty">Nothing here.</span>'}</div></section>`).join('')}</div></div>`;
    } else {
        body = `<div class="view-box br-list"><table class="eq-table"><thead><tr><th>Drawing tag</th><th>LaunchPad asset</th><th>How it matched</th><th>Edge case</th><th>Sheet</th><th>Decision</th></tr></thead><tbody>${list.map(t => `
          <tr><td>${t.tag ? `<span class="ref-pill">${pfEsc(t.tag)}</span>` : '<span class="lp-muted">Not on a drawing</span>'}</td><td>${t.asset ? `<span class="pf-mono">${pfEsc(t.asset)}</span>` : '<span class="lp-muted">—</span>'}</td><td>${pfEsc(t.rule)}</td><td title="${pfEsc(t.hint)}">${pfEsc(t.edge)}</td><td>${pfEsc(t.sheet)}</td><td>${pfBadge(t.status, t.statusLabel)}</td></tr>`).join('')}</tbody></table></div>`;
    }
    const pending = by('inProgress');
    return pfStats([['Drawing tags', all.length, ''], ['Matched', by('success'), ''], ['Needs decision', pending, ''], ['Track only or ignored', by('draft') + by('closed'), '']]) +
        pfDist(all, order, labels) +
        (pending ? `<div class="banner" role="note"><svg width="18" height="18" viewBox="0 0 16 16" fill="none" aria-hidden="true" style="flex: none; margin-top: 2px;"><circle cx="8" cy="8" r="6.5" stroke="currentColor" stroke-width="1.5"/><path d="M8 7.2v4M8 4.8v.01" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg><span>${pending} tag${pending === 1 ? ' needs' : 's need'} a decision. ${window.userRole === 'admin' ? 'Decide them in Setup and match-up.' : 'An admin decides them.'}</span>${window.userRole === 'admin' ? '<button type="button" class="btn btn-primary" style="margin-left: auto; min-height: 36px;" onclick="pfOpenTools(\'matchup\')">Decide now</button>' : ''}</div>` : '') + `
      <div class="filter-dock"><div class="lp-tb-row">
        ${pfSeg('View', [['list', 'List'], ['card', 'Cards']], pfUI.mview, 'data-pfmview', true)}
        <div style="flex: 1 1 220px; max-width: 360px;"><label for="pf-search" class="lp-sr">Search tags</label><input id="pf-search" class="input" type="search" placeholder="Search" value="${pfEsc(pfUI.q)}"></div>
        ${lpFilterButton('pf', pfUI.mstatus ? 1 : 0, pfUI.filtersOpen)}
        <span class="lp-muted lp-count">${list.length} of ${all.length} tags</span>
      </div>
      ${pfUI.filtersOpen ? lpFilterPanel('pf', `<label class="fl"><span class="lbl">Decision</span><select id="pf-mstatus" class="input" style="width: auto; min-width: 180px;"><option value="">All decisions</option>${order.map(k => `<option value="${k}"${pfUI.mstatus === k ? ' selected' : ''}>${labels[k]}</option>`).join('')}</select></label>`, pfUI.mstatus ? 1 : 0, `${list.length} of ${all.length} tags`) : ''}
      </div>${body}`;
}

function pfWire(box) {
    box.onclick = e => {
        const t = e.target;
        const tb = t.closest('[data-pftab]'); if (tb) { pfUI.tab = tb.dataset.pftab; pfUI.q = ''; pfRender(); return; }
        const v = t.closest('[data-pfview]'); if (v) { pfUI.view = v.dataset.pfview; pfRender(); return; }
        const mv = t.closest('[data-pfmview]'); if (mv) { pfUI.mview = mv.dataset.pfmview; pfRender(); return; }
        const c = t.closest('[data-pfcolour]'); if (c) { pfUI.colour = c.dataset.pfcolour; pfRender(); return; }
        if (t.closest('[data-pffilters]')) { pfUI.filtersOpen = !pfUI.filtersOpen; pfRender(); return; }
        if (t.closest('[data-pfclear]')) { if (pfUI.tab === 'matchup') pfUI.mstatus = ''; else { pfUI.status = ''; pfUI.section = ''; pfUI.cf = {}; } pfRender(); return; }
        const s = t.closest('[data-pf]'); if (s) { pfUI.sel = s.dataset.pf; pfRender(); pfOpenNode(pfUI.sel); }
    };
    const q = box.querySelector('#pf-search');
    if (q) q.oninput = () => { pfUI.q = q.value; clearTimeout(pfUI._t); pfUI._t = setTimeout(() => { pfRender(); const n = document.getElementById('pf-search'); if (n) { n.focus(); n.setSelectionRange(n.value.length, n.value.length); } }, 250); };
    const sec = box.querySelector('#pf-section'); if (sec) sec.onchange = () => { pfUI.section = sec.value; pfRender(); };
    const st = box.querySelector('#pf-status'); if (st) st.onchange = () => { pfUI.status = st.value; pfRender(); };
    const ms = box.querySelector('#pf-mstatus'); if (ms) ms.onchange = () => { pfUI.mstatus = ms.value; pfRender(); };
    box.onchange = e => { pfUI.cf = pfUI.cf || {}; const k = lpColChange('pf', e, pfUI.cf); if (k) { pfRender(); lpColRefocus('#pf-ds', 'pf', k); } };
}

function pfOpenNode(id) {
    const n = pfUI.nodes.find(x => x.id === id);
    if (!n) return;
    const el = schedEnsureDrawer();
    schedDrawerRowId = null;
    const fields = [['Type', n.type], ['Section', n.section], ['Source', n.source], ['Fed from', n.fed], ['Sheet', n.sheet], ['Match-up', n.match], ['LaunchPad asset', n.assetName], ['Scope note', n.scope], ['Open ISS', n.issText], ['Tamper seals', String(n.seals.length)], ['Next activity', n.nextText]];
    const lv = n.cx.rows.map(r => `<tr><th scope="row">${r.level}</th><td>${pfEsc(r.lp || '—')}</td><td>${pfEsc(r.chk)}</td></tr>`).join('');
    const tagArg = pfEsc(n.assetName || '').replace(/'/g, '&#39;');
    el.innerHTML = `
      <div class="al-card lp-drawer-card">
        <div class="lp-drawer-top"><span class="lbl">Drawing asset</span><button type="button" class="icon-btn" aria-label="Close details" onclick="pfCloseNode()">${SCHED_ICON_X}</button></div>
        <div class="detail-band"><span class="lp-drawer-ref">${pfEsc(n.tag)}</span><h2>${pfEsc(n.title || n.type || n.tag)}</h2><div class="lp-drawer-badge">${pfBadge(n.status, n.statusLabel, 'default')}</div></div>
        ${n.kind === 'pending' ? `<div class="lp-drawer-sec"><span class="br-open-chip">Needs a match-up decision</span></div>` : ''}
        <dl class="lp-drawer-fields">${fields.map(([k, v]) => `<div><dt>${k}</dt><dd>${v ? pfEsc(v) : '<span class="lp-muted">—</span>'}</dd></div>`).join('')}</dl>
        ${n.cx.hasTracker ? `<div class="lp-drawer-sec"><span class="lbl">Commissioning levels</span><table class="pf-lv"><thead><tr><th>Level</th><th>LP status</th><th>CHK done</th></tr></thead><tbody>${lv}</tbody></table></div>` : ''}
        ${n.seals.length ? `<div class="lp-drawer-sec"><span class="lbl">Tamper seals</span><ul class="pf-seals">${n.seals.slice(0, 8).map(s => `<li><span class="pf-mono">#${pfEsc(s.seal_number)}</span> ${pfEsc(s.status)}</li>`).join('')}</ul></div>` : ''}
        <div class="lp-drawer-actions">
          ${n.assetName ? `<button type="button" class="btn btn-primary" onclick="pfViewAsset('${tagArg}')">View asset</button>` : ''}
          ${window.userRole === 'admin' ? `<button type="button" class="btn btn-secondary" onclick="pfOpenTools('matchup')">Match-up tools</button>` : ''}
        </div>
      </div>`;
    el.hidden = false;
    el.scrollTop = 0;
}
function pfCloseNode() { pfUI.sel = null; schedCloseDrawer(); pfRender(); }
function pfViewAsset(tag) {
    if (typeof schedOpenAssetPanel === 'function') schedOpenAssetPanel(tag);
    else if (typeof eqOpenAsset === 'function') eqOpenAsset(tag);
}

function pfExport() {
    if (pfUI.tab === 'matchup') {
        lpOpenExportPanel({ title: 'Export the match-up', report: 'Power Flow · Match-up', slug: 'power-flow-match-up',
            cols: [['tag', 'Drawing tag'], ['asset', 'LaunchPad asset'], ['rule', 'How it matched'], ['edge', 'Edge case'], ['sheet', 'Sheet'], ['statusLabel', 'Decision']],
            filtered: () => pfUI.tags.filter(t => !pfUI.mstatus || t.status === pfUI.mstatus), all: () => pfUI.tags.slice(), value: (t, k) => t[k] });
        return;
    }
    lpOpenExportPanel({ title: 'Export drawing assets', report: 'Power Flow · Drawing assets', slug: 'power-flow',
        cols: [['tag', 'Tag'], ['title', 'Description'], ['type', 'Type'], ['section', 'Section'], ['fed', 'Fed from'], ['source', 'Source'], ['match', 'Match-up'], ['statusLabel', 'Cx level'], ['nextText', 'Next activity']],
        filtered: () => pfFiltered(), all: () => pfUI.nodes.slice(), value: (n, k) => n[k] });
}

// Setup and match-up: the existing tools (import, rules, decisions, setup log).
function pfOpenTools(tab) {
    schedCloseDrawer();
    const host = document.getElementById('powerflow-view');
    if (host) host.classList.add('pf-classic');
    const el = pfHost();
    if (el && el.ui) { el.ui.tab = tab || 'matchup'; if (typeof el.render === 'function') el.render(); }
}
function pfCloseTools() {
    const host = document.getElementById('powerflow-view');
    if (host) host.classList.remove('pf-classic');
    pfLoad(true);
}
function pfEnsureMount() {
    const host = document.getElementById('powerflow-view');
    if (!host || document.getElementById('pf-ds')) return;
    const wrap = document.createElement('div');
    wrap.id = 'pf-ds-wrap';
    wrap.innerHTML = '<div class="eq-classic-bar pf-classic-bar lp-ds"><span>Setup and match-up: import the drawing, set the rules, decide tags and see the setup log.</span><button type="button" class="btn btn-primary" onclick="pfCloseTools()">Back to Power Flow</button></div><div id="pf-ds" class="lp-ds eq-ds pf-ds"></div>';
    host.insertBefore(wrap, host.firstChild);
}

if (typeof schedBandActions === 'function') {
    const _pfBand = schedBandActions;
    schedBandActions = function (viewType) {
        _pfBand(viewType);
        if (viewType !== 'powerflow') return;
        const box = document.getElementById('page-band-actions');
        if (box) box.innerHTML = `${window.userRole === 'admin' ? '<button type="button" class="btn btn-outline" onclick="pfOpenTools()">Setup and match-up</button>' : ''}<button type="button" class="btn btn-outline" onclick="pfExport()"><svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M8 2v8M4.5 6.5 8 10l3.5-3.5M3 13h10" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>Export</button>`;
    };
}
if (typeof updatePageBand === 'function') {
    const _pfUpd = updatePageBand;
    updatePageBand = function (viewType, navBtn) {
        _pfUpd(viewType, navBtn);
        if (viewType === 'powerflow') { pfEnsureMount(); pfRender(); pfLoad(); }
    };
}

// The nav's Settings button opens each module's own settings, which live in
// the existing tools; show those tools first so the settings are visible.
if (typeof openSettingsForCurrentView === 'function') {
    const _lpSettings = openSettingsForCurrentView;
    openSettingsForCurrentView = function () {
        const v = window.__currentView;
        if (v === 'powerflow') { pfOpenTools('matchup'); return _lpSettings(); }
        if (v === 'tamperseals' && typeof lpOpenSettings === 'function') { lpOpenSettings('ts'); return; } // ARC-705: not the old seal screen
        if (v === 'equipment' && typeof lpOpenSettings === 'function') { lpOpenSettings('eqset'); return; } // ARC-702: not the old tracker
        return _lpSettings();
    };
}
