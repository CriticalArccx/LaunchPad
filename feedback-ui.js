// Feedback screen (ArcLab redesign, ARC-532).
//
// The canvas Feedback page: stat cards, status bar, Cards by status / List /
// Calendar, a Filters panel (status, category, Cx phase, mine only), votes,
// and a side panel for a post (details, history, admin status) and for the
// "Give feedback" form.
//
// Data (sync/feedback.sql, then sync/feedback_redesign.sql), all append-only:
//   launchpad_feedback         posts; an edit is a new version (supersedes_id)
//   launchpad_feedback_status  status changes by the project's admins
//   launchpad_feedback_votes   votes; taking one back stamps retracted_at
// Status and votes hang off the first version of a post (its thread).

const FB_STATUS = { 'New': 'notStarted', 'Under review': 'inProgress', 'Planned': 'partial', 'Released': 'success', 'Closed': 'closed' };
const FB_STATE_LABELS = { notStarted: 'New', inProgress: 'Under review', partial: 'Planned', success: 'Released', closed: 'Closed' };
const FB_STATE_ORDER = ['notStarted', 'inProgress', 'partial', 'success', 'closed'];
const FB_CATEGORIES = ['Schedule', 'Equipment Tracker', 'The Bridge', 'Tamper Seals', 'Seal Form', 'Asset Attributes', 'Dashboard', 'Power Flow', 'General / other'];
const FB_PHASES = ['L2 installation verification', 'L3 start-up verification', 'L4 functional testing', 'Complete'];
const fbUI = {
    key: null, loading: false, error: '', rows: [], posts: [], statusRows: [], votes: [], statusOk: true, votesOk: true, fieldsOk: true,
    view: 'card', q: '', sf: '', cat: '', phase: '', mine: false, filtersOpen: false, sel: null, cal: null, mode: null, editing: null, saving: false, formErr: ''
};
const fbEsc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fbMe = () => (localStorage.getItem('launchpad_email') || window.__currentUserEmail || '').toLowerCase();
const fbIsAdmin = () => window.userRole === 'admin';
const fbName = email => (typeof lpDisplayName === 'function' ? lpDisplayName(email) : email) || '';
const fbDay = iso => iso ? schedFmtDate(new Date(iso)) : '';

async function fbLoad(force) {
    const key = window.LP_CONFIG && LP_CONFIG.projectKey;
    if (!key || typeof _supabase === 'undefined' || fbUI.loading || (fbUI.key === key && !force)) return;
    fbUI.loading = true;
    fbUI.key = key;
    fbUI.error = '';
    fbRender();
    try {
        if (typeof loadPeopleNames === 'function') { try { await loadPeopleNames(); } catch (e) { /* names are optional */ } }
        // Every live (not archived) version, so edits can be traced back to their thread.
        const { data, error } = await _supabase.from('launchpad_feedback').select('*')
            .eq('project_key', key).is('archived_at', null).order('created_at', { ascending: true });
        if (error) throw error;
        fbUI.rows = data || [];
        const st = await _supabase.from('launchpad_feedback_status').select('*').eq('project_key', key).order('created_at', { ascending: true });
        fbUI.statusOk = !st.error;
        fbUI.statusRows = st.error ? [] : (st.data || []);
        const vt = await _supabase.from('launchpad_feedback_votes').select('*').eq('project_key', key).is('retracted_at', null);
        fbUI.votesOk = !vt.error;
        fbUI.votes = vt.error ? [] : (vt.data || []);
        fbUI.fieldsOk = !fbUI.rows.length || 'cx_phase' in fbUI.rows[0];
        fbBuild();
    } catch (e) {
        console.warn('Feedback could not be loaded', e);
        fbUI.error = "Feedback couldn't be loaded. If this is new, run sync/feedback.sql in Supabase.";
    } finally {
        fbUI.loading = false;
        fbRender();
    }
}

// One entry per thread: its current version, plus thread status and votes.
function fbBuild() {
    const byId = new Map(fbUI.rows.map(r => [r.id, r]));
    const rootOf = r => { let x = r; const seen = new Set(); while (x && x.supersedes_id && byId.has(x.supersedes_id) && !seen.has(x.id)) { seen.add(x.id); x = byId.get(x.supersedes_id); } return x ? x.id : r.id; };
    const versions = {};
    fbUI.rows.forEach(r => { const root = rootOf(r); (versions[root] = versions[root] || []).push(r); });
    const statusBy = {}; fbUI.statusRows.forEach(s => { (statusBy[s.feedback_id] = statusBy[s.feedback_id] || []).push(s); });
    const votesBy = {}; fbUI.votes.forEach(v => { (votesBy[v.feedback_id] = votesBy[v.feedback_id] || []).push(v); });
    const me = fbMe();
    fbUI.posts = fbUI.rows.filter(r => !r.superseded_at).map(r => {
        const root = rootOf(r);
        const first = byId.get(root) || r;
        const sts = statusBy[root] || [];
        const statusWord = sts.length ? sts[sts.length - 1].status : 'New';
        const vs = votesBy[root] || [];
        return {
            id: r.id, root, row: r, ref: 'FB-' + root, title: r.title || '', issue: r.details || '', impact: r.impact_note || '', impactLevel: r.impact || '',
            recommendation: r.recommendation || '', category: r.area || '', phase: r.cx_phase || '', asset: r.asset || '', type: r.type || '',
            submitter: first.submitted_by || r.submitted_by || '', submitted: first.created_at, status: FB_STATUS[statusWord] || 'notStarted',
            votes: vs.length, myVote: vs.find(v => String(v.voter || '').toLowerCase() === me) || null,
            history: (versions[root] || []).map(v => ({ at: v.created_at, who: v.submitted_by, text: v.id === root ? 'Posted' : 'Edited' }))
                .concat(sts.map(s => ({ at: s.created_at, who: s.set_by, text: 'Status set to ' + s.status + (s.note ? ': ' + s.note : '') })))
                .sort((a, b) => String(b.at).localeCompare(String(a.at)))
        };
    }).sort((a, b) => String(b.submitted).localeCompare(String(a.submitted)));
}

function fbFiltered() {
    const q = fbUI.q.trim().toLowerCase();
    const me = fbMe();
    return fbUI.posts.filter(p => (!fbUI.sf || p.status === fbUI.sf) && (!fbUI.cat || p.category === fbUI.cat) && (!fbUI.phase || p.phase === fbUI.phase) &&
        (!fbUI.mine || String(p.submitter).toLowerCase() === me) &&
        (!q || [p.ref, p.title, p.issue, p.impact, p.recommendation, p.category, p.phase, p.asset, p.submitter, fbName(p.submitter)].some(v => String(v || '').toLowerCase().includes(q))));
}

function fbBadge(p, size) {
    const label = FB_STATE_LABELS[p.status];
    if (!(window.ArcLab && ArcLab.createStatusBadge)) return fbEsc(label);
    return ArcLab.createStatusBadge(p.status, { label, size: size || 'compact' }).outerHTML;
}
function fbVoteBtn(p) {
    if (!fbUI.votesOk) return '';
    return `<button type="button" class="vote${p.myVote ? ' on' : ''}" aria-pressed="${!!p.myVote}" aria-label="Vote for ${fbEsc(p.title)}, ${p.votes} vote${p.votes === 1 ? '' : 's'}" data-fbvote="${p.id}"><svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="m3 10 5-5 5 5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>${p.votes}</button>`;
}

function fbRender() {
    const box = document.getElementById('fb-ds');
    if (!box) return;
    if (fbUI.loading && !fbUI.posts.length) { box.innerHTML = '<div class="lp-empty">Loading feedback…</div>'; return; }
    if (fbUI.error) { box.innerHTML = `<div class="lp-empty">${fbEsc(fbUI.error)}</div>`; return; }
    const all = fbUI.posts;
    const list = fbFiltered();
    const by = {}; all.forEach(p => { by[p.status] = (by[p.status] || 0) + 1; });
    const n = k => by[k] || 0;
    const nFilters = [fbUI.sf, fbUI.cat, fbUI.phase, fbUI.mine].filter(Boolean).length;
    const cats = [...new Set(FB_CATEGORIES.concat(all.map(p => p.category)).filter(Boolean))];
    const views = [['card', 'Cards', '<rect x="2" y="2" width="5" height="5" rx="1" stroke="currentColor" stroke-width="1.5"/><rect x="9" y="2" width="5" height="5" rx="1" stroke="currentColor" stroke-width="1.5"/><rect x="2" y="9" width="5" height="5" rx="1" stroke="currentColor" stroke-width="1.5"/><rect x="9" y="9" width="5" height="5" rx="1" stroke="currentColor" stroke-width="1.5"/>'], ['list', 'List', '<path d="M5 4h9M5 8h9M5 12h9M2 4h.01M2 8h.01M2 12h.01" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>'], ['calendar', 'Calendar', '<rect x="2" y="3" width="12" height="11" rx="1.5" stroke="currentColor" stroke-width="1.5"/><path d="M2 6.5h12M5.5 1.5v3M10.5 1.5v3" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>']];
    const setup = !fbUI.statusOk || !fbUI.votesOk || !fbUI.fieldsOk
        ? `<div class="banner" role="note"><svg width="18" height="18" viewBox="0 0 16 16" fill="none" aria-hidden="true" style="flex: none; margin-top: 2px;"><circle cx="8" cy="8" r="6.5" stroke="currentColor" stroke-width="1.5"/><path d="M8 7.2v4M8 4.8v.01" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg><span>${fbIsAdmin() ? 'Status, votes and the new fields need sync/feedback_redesign.sql to be run in Supabase.' : 'Status and votes will appear once an admin finishes setting up Feedback.'}</span></div>` : '';
    box.innerHTML = setup + `
      <div class="stats-grid">${[['Posts', all.length], ['New', n('notStarted')], ['Planned', n('partial')], ['Released', n('success')]].map(s => `<div class="al-card al-stat"><div class="al-stat__label">${s[0]}</div><div class="al-stat__value">${s[1]}</div></div>`).join('')}</div>
      <div class="lp-dist">
        <div class="lp-dist-bar" role="img" aria-label="Status breakdown">${FB_STATE_ORDER.filter(k => n(k)).map(k => `<span class="tone-${k}" style="width: ${(n(k) / Math.max(1, all.length) * 100).toFixed(2)}%;" title="${FB_STATE_LABELS[k]}: ${n(k)}"></span>`).join('')}</div>
        <div class="lp-dist-legend">${FB_STATE_ORDER.map(k => `<span><span class="dot tone-${k}"></span>${FB_STATE_LABELS[k]} <strong>${n(k)}</strong></span>`).join('')}</div>
      </div>
      <div class="filter-dock">
        <div class="lp-tb-row">
          <div class="seg" role="group" aria-label="View">${views.map(v => `<button type="button" class="seg-btn${fbUI.view === v[0] ? ' on' : ''}" aria-pressed="${fbUI.view === v[0]}" data-fbview="${v[0]}"><svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">${v[2]}</svg>${v[1]}</button>`).join('')}</div>
          <div style="flex: 1 1 220px; max-width: 360px;"><label for="fb-search" class="lp-sr">Search feedback</label><input id="fb-search" class="input" type="search" placeholder="Search" value="${fbEsc(fbUI.q)}"></div>
          <button type="button" class="btn btn-outline fbtn${nFilters ? ' on' : ''}" aria-expanded="${fbUI.filtersOpen}" aria-controls="fb-filter-panel" data-fbfilters="1"><svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M2.5 3.5h11l-4.2 5v4l-2.6 1.2V8.5l-4.2-5Z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>Filters${nFilters ? `<span class="fbadge">${nFilters}</span>` : ''}</button>
          ${nFilters ? '<button type="button" class="fclear" data-fbclear="1">Clear all</button>' : ''}
          <span class="lp-muted lp-count">${list.length} of ${all.length} posts</span>
        </div>
        ${fbUI.filtersOpen ? `<div id="fb-filter-panel" class="fpanel" role="group" aria-label="All filters">
          <div class="fpanel-row">
            <label class="fl"><span class="lbl">Status</span><select id="fb-sf" class="input" style="width: auto; min-width: 180px;"><option value="">All statuses</option>${FB_STATE_ORDER.map(k => `<option value="${k}"${fbUI.sf === k ? ' selected' : ''}>${FB_STATE_LABELS[k]}</option>`).join('')}</select></label>
            <label class="fl"><span class="lbl">Category</span><select id="fb-cat" class="input" style="width: auto; min-width: 170px;"><option value="">All categories</option>${cats.map(c => `<option${fbUI.cat === c ? ' selected' : ''}>${fbEsc(c)}</option>`).join('')}</select></label>
            <label class="fl"><span class="lbl">Cx phase</span><select id="fb-phase" class="input" style="width: auto; min-width: 210px;"><option value="">All Cx phases</option>${FB_PHASES.map(c => `<option${fbUI.phase === c ? ' selected' : ''}>${fbEsc(c)}</option>`).join('')}</select></label>
            <label class="fb-mine"><input type="checkbox" id="fb-mine"${fbUI.mine ? ' checked' : ''}>Mine only</label>
          </div>
          <div class="fpanel-foot"><span class="cap-s">${nFilters ? `${nFilters} filter${nFilters === 1 ? '' : 's'} on · ${list.length} of ${all.length} posts` : 'No filters on'}</span><button type="button" class="btn btn-primary" style="min-height: 34px;" data-fbfilters="1">Done</button></div>
        </div>` : ''}
      </div>
      <div class="fb-view">${!all.length ? '<div class="lp-empty">No feedback yet. Use "Give feedback" to report a bug or share an idea.</div>' : list.length ? fbViewHtml(list) : '<div class="lp-empty">Nothing matches this search or filter.</div>'}</div>`;
    fbWire(box);
}

function fbViewHtml(list) {
    if (fbUI.view === 'list') {
        return `<div class="view-box br-list fb-list"><table class="eq-table"><thead><tr><th>Post</th><th>Issue seen</th><th>Category</th><th>Cx phase</th><th>System / asset</th><th>Submitter</th><th>Submitted</th><th class="num">Votes</th><th>Status</th></tr></thead><tbody>${list.map(p => `
          <tr data-fb="${p.id}"${fbUI.sel === p.id ? ' class="sel"' : ''}><td><span class="ref-pill">${fbEsc(p.ref)}</span></td><td class="fb-tcell">${fbEsc(p.title)}</td><td>${fbEsc(p.category)}</td><td>${fbEsc(p.phase)}</td><td>${p.asset ? `<span class="fb-mono">${fbEsc(p.asset)}</span>` : ''}</td><td>${fbEsc(fbName(p.submitter))}</td><td>${fbEsc(fbDay(p.submitted))}</td><td class="num">${p.votes}</td><td>${fbBadge(p)}</td></tr>`).join('')}</tbody></table></div>`;
    }
    if (fbUI.view === 'calendar') {
        if (!fbUI.cal) { const t = new Date(); fbUI.cal = new Date(t.getFullYear(), t.getMonth(), 1); }
        const first = fbUI.cal;
        const start = new Date(first); start.setDate(1 - first.getDay());
        const byDay = {};
        list.forEach(p => { const k = schedDayKey(new Date(p.submitted)); (byDay[k] = byDay[k] || []).push(p); });
        const today = schedDayKey(new Date());
        let cells = '';
        for (let i = 0; i < 42; i++) {
            const d = new Date(start); d.setDate(start.getDate() + i);
            if (i === 35 && d.getMonth() !== first.getMonth()) break;
            const k = schedDayKey(d); const ev = byDay[k] || [];
            cells += `<div class="cal-day${d.getMonth() !== first.getMonth() ? ' out' : ''}${k === today ? ' today' : ''}"><span class="cal-num">${d.getDate()}</span>
              ${ev.slice(0, 3).map(p => `<button type="button" class="cal-ev${fbUI.sel === p.id ? ' sel' : ''}" data-fb="${p.id}" title="${fbEsc(`${p.ref} · ${p.title} · ${FB_STATE_LABELS[p.status]}`)}"><span class="dot tone-${p.status}"></span><span class="t">${fbEsc(p.ref)} · ${fbEsc(p.title)}</span></button>`).join('')}
              ${ev.length > 3 ? `<span class="cal-more">+${ev.length - 3} more</span>` : ''}</div>`;
        }
        return `<div class="view-box lp-cal"><div class="lp-cal-head"><h2>${fbEsc(first.toLocaleDateString(undefined, { month: 'long', year: 'numeric' }))}</h2>
            <button type="button" class="icon-btn" aria-label="Previous month" data-fbcal="-1">‹</button><button type="button" class="icon-btn" aria-label="Next month" data-fbcal="1">›</button>
            <button type="button" class="btn btn-outline" style="min-height: 36px;" data-fbcal="0">Today</button><span class="lp-muted" style="margin-left: auto;">Placed by date submitted</span></div>
          <div class="lp-cal-dow">${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(x => `<span class="lbl">${x}</span>`).join('')}</div><div class="lp-cal-grid">${cells}</div></div>`;
    }
    const g = {}; FB_STATE_ORDER.forEach(k => { g[k] = []; });
    list.forEach(p => g[p.status].push(p));
    return `<div style="overflow-x: auto; padding-bottom: 4px;"><div class="kanban">${FB_STATE_ORDER.filter(k => !fbUI.sf || k === fbUI.sf).map(k => `
      <section class="kcol${k === 'success' ? ' done' : ''}" aria-label="${FB_STATE_LABELS[k]}"><div class="kcol-head"><span class="dot tone-${k}"></span><h3>${FB_STATE_LABELS[k]}</h3><span class="kcol-n">${g[k].length}</span></div>
        <div class="kcol-body">${g[k].length ? g[k].map(p => `
          <div class="cardwrap${fbUI.sel === p.id ? ' sel' : ''}"><div class="al-card fb-card"><button type="button" class="rec" data-fb="${p.id}">
            <span class="rec-top"><span class="ref-pill">${fbEsc(p.ref)}</span>${fbBadge(p)}</span>
            <span class="rec-t"><span class="rec-title">${fbEsc(p.title)}</span><span class="rec-sub">${fbEsc(fbName(p.submitter))}</span></span>
            <span class="rec-meta">${[['Category', p.category], ['Cx phase', p.phase], ['System / asset', p.asset]].map(m => `<span><span>${m[0]}</span><span>${fbEsc(m[1] || '—')}</span></span>`).join('')}</span>
          </button>${fbUI.votesOk ? `<div class="fb-vote-row">${fbVoteBtn(p)}</div>` : ''}</div></div>`).join('') : '<span class="kcol-empty">Nothing here.</span>'}</div>
      </section>`).join('')}</div></div>`;
}

function fbWire(box) {
    box.onclick = e => {
        const t = e.target;
        const vt = t.closest('[data-fbvote]'); if (vt) { e.stopPropagation(); fbToggleVote(Number(vt.dataset.fbvote)); return; }
        const v = t.closest('[data-fbview]'); if (v) { fbUI.view = v.dataset.fbview; fbRender(); return; }
        if (t.closest('[data-fbfilters]')) { fbUI.filtersOpen = !fbUI.filtersOpen; fbRender(); return; }
        if (t.closest('[data-fbclear]')) { fbUI.sf = ''; fbUI.cat = ''; fbUI.phase = ''; fbUI.mine = false; fbRender(); return; }
        const c = t.closest('[data-fbcal]'); if (c) { const k = Number(c.dataset.fbcal); const d = new Date(); fbUI.cal = k === 0 ? new Date(d.getFullYear(), d.getMonth(), 1) : new Date(fbUI.cal.getFullYear(), fbUI.cal.getMonth() + k, 1); fbRender(); return; }
        const s = t.closest('[data-fb]'); if (s) { fbUI.sel = Number(s.dataset.fb); fbRender(); fbOpenPost(fbUI.sel); }
    };
    const q = box.querySelector('#fb-search');
    if (q) q.oninput = () => { fbUI.q = q.value; clearTimeout(fbUI._t); fbUI._t = setTimeout(() => { fbRender(); const n = document.getElementById('fb-search'); if (n) { n.focus(); n.setSelectionRange(n.value.length, n.value.length); } }, 250); };
    const on = (id, fn) => { const el = box.querySelector(id); if (el) el.onchange = () => { fn(el); fbRender(); }; };
    on('#fb-sf', el => { fbUI.sf = el.value; });
    on('#fb-cat', el => { fbUI.cat = el.value; });
    on('#fb-phase', el => { fbUI.phase = el.value; });
    on('#fb-mine', el => { fbUI.mine = el.checked; });
}

// ---------- Side panel: a post ----------
function fbOpenPost(id) {
    const p = fbUI.posts.find(x => x.id === Number(id));
    if (!p) return;
    fbUI.mode = 'detail';
    const el = schedEnsureDrawer();
    schedDrawerRowId = null;
    const mine = String(p.submitter).toLowerCase() === fbMe();
    const canManage = fbIsAdmin() || mine;
    const fields = [['Category', p.category], ['Cx phase', p.phase], ['System / asset', p.asset], ['Submitter', fbName(p.submitter)], ['Submitted', fbDay(p.submitted)], ['Votes', fbUI.votesOk ? String(p.votes) : '']];
    if (p.impactLevel) fields.push(['Impact level', p.impactLevel]);
    const long = [['Issue seen', p.issue], ['Impact', p.impact], ['Recommendation', p.recommendation]].filter(x => x[1]);
    el.innerHTML = `
      <div class="al-card lp-drawer-card">
        <div class="lp-drawer-top"><span class="lbl">Feedback</span><button type="button" class="icon-btn" aria-label="Close details" onclick="fbClosePanel()">${SCHED_ICON_X}</button></div>
        <div class="detail-band"><span class="lp-drawer-ref">${fbEsc(p.ref)}</span><h2>${fbEsc(p.title)}</h2><div class="lp-drawer-badge">${fbBadge(p, 'default')}${fbVoteBtn(p)}</div></div>
        <dl class="lp-drawer-fields">${fields.map(([k, v]) => `<div><dt>${k}</dt><dd>${v ? fbEsc(v) : '<span class="lp-muted">—</span>'}</dd></div>`).join('')}</dl>
        ${long.map(([k, v]) => `<div class="lp-drawer-sec"><span class="lbl">${k}</span><p>${fbEsc(v)}</p></div>`).join('')}
        ${fbIsAdmin() && fbUI.statusOk ? `<div class="lp-drawer-sec fb-status-set"><label for="fb-set-status" class="lbl">Status</label>
          <div class="fb-status-row"><select id="fb-set-status" class="input">${Object.keys(FB_STATUS).map(w => `<option${FB_STATUS[w] === p.status ? ' selected' : ''}>${w}</option>`).join('')}</select>
          <button type="button" class="btn btn-primary" onclick="fbSetStatus(${p.id})">Set status</button></div>
          <span class="lp-muted" style="font-size: 12px;">Everyone on the project sees the new status. Earlier statuses stay in the history.</span></div>` : ''}
        ${p.history.length ? `<div class="lp-drawer-sec"><span class="lbl">History</span><ol class="lp-history">${p.history.map(h => `<li><span class="lp-history-when">${fbEsc(fbDay(h.at))}</span><span>${fbEsc(h.text)} by ${fbEsc(fbName(h.who))}</span></li>`).join('')}</ol></div>` : ''}
        ${canManage ? `<div class="lp-drawer-actions"><button type="button" class="btn btn-secondary" onclick="fbOpenForm(${p.id})">Edit</button><button type="button" class="btn btn-outline fb-archive" onclick="fbArchive(${p.id})">Archive</button></div>` : ''}
      </div>`;
    el.hidden = false;
    el.scrollTop = 0;
}
function fbClosePanel() { fbUI.sel = null; fbUI.mode = null; schedCloseDrawer(); fbRender(); }

// ---------- Side panel: Give feedback / Edit ----------
function fbAssetOptions() {
    const list = (window.dropdownData && window.dropdownData.col4) || [];
    return [...new Set(list.map(String).filter(Boolean))].sort();
}
function fbOpenForm(editId) {
    const p = editId ? fbUI.posts.find(x => x.id === Number(editId)) : null;
    fbUI.mode = 'form';
    fbUI.editing = p || null;
    fbUI.formErr = '';
    const el = schedEnsureDrawer();
    schedDrawerRowId = null;
    const assets = fbAssetOptions();
    const assetKnown = !p || !p.asset || p.asset === 'General / other' || assets.includes(p.asset);
    const me = fbMe();
    const opt = (v, cur) => `<option${v === cur ? ' selected' : ''}>${fbEsc(v)}</option>`;
    el.innerHTML = `
      <div class="al-card lp-drawer-card">
        <div class="lp-drawer-top"><span class="lbl">${p ? 'Edit feedback' : 'Give feedback'}</span><button type="button" class="icon-btn" aria-label="Close" onclick="fbClosePanel()">${SCHED_ICON_X}</button></div>
        <form id="fb-form" class="lp-form" novalidate>
          <label class="lp-field"><span class="lbl">Cx phase</span><select name="phase" class="input"><option value="">Pick a phase</option>${FB_PHASES.map(x => opt(x, p && p.phase)).join('')}</select><span class="lp-help">Where in commissioning you saw it.</span></label>
          <label class="lp-field"><span class="lbl">System / asset</span><select name="asset" class="input" id="fb-asset"><option value="">Pick a system or asset</option>${opt('General / other', p && p.asset)}${assets.map(x => opt(x, p && p.asset)).join('')}<option value="__other"${assetKnown ? '' : ' selected'}>Another asset (type it)</option></select></label>
          <label class="lp-field" id="fb-asset-other-wrap"${assetKnown ? ' hidden' : ''}><span class="lbl">Asset name</span><input name="assetOther" class="input" type="text" maxlength="120" value="${assetKnown ? '' : fbEsc(p.asset)}"></label>
          <label class="lp-field"><span class="lbl">Category</span><select name="category" class="input"><option value="">Pick the part of LaunchPad</option>${[...new Set(FB_CATEGORIES.concat(p && p.category ? [p.category] : []))].map(x => opt(x, p && p.category)).join('')}</select></label>
          <label class="lp-field"><span class="lbl">Issue seen</span><textarea name="issue" class="input" rows="4" placeholder="What did you see, and where?">${fbEsc(p ? p.issue || p.title : '')}</textarea></label>
          <label class="lp-field"><span class="lbl">Impact</span><textarea name="impact" class="input" rows="3" placeholder="Who or what does it hold up?">${fbEsc(p ? p.impact : '')}</textarea></label>
          <label class="lp-field"><span class="lbl">Recommendation</span><textarea name="recommendation" class="input" rows="3" placeholder="What would fix it?">${fbEsc(p ? p.recommendation : '')}</textarea></label>
          <div class="lp-field"><span class="lbl">Submitter</span><span class="fb-ro">${fbEsc(fbName(p ? p.submitter : me) || me)}</span><span class="lp-help">Taken from your sign-in, with this project, the screen and your browser.</span></div>
          <p class="fb-err" id="fb-form-err" role="alert" hidden></p>
          <div class="lp-drawer-actions"><button type="submit" class="btn btn-primary" id="fb-save">${p ? 'Save' : 'Send'}</button><button type="button" class="btn btn-secondary" onclick="${p ? `fbOpenPost(${p.id})` : 'fbClosePanel()'}">Cancel</button></div>
        </form>
      </div>`;
    el.hidden = false;
    el.scrollTop = 0;
    const form = el.querySelector('#fb-form');
    form.asset.onchange = () => { document.getElementById('fb-asset-other-wrap').hidden = form.asset.value !== '__other'; };
    form.onsubmit = e => { e.preventDefault(); fbSave(form); };
    form.phase.focus();
}

function fbFormError(msg) {
    const p = document.getElementById('fb-form-err');
    if (p) { p.textContent = msg; p.hidden = false; }
}

async function fbSave(form) {
    if (fbUI.saving) return;
    const v = k => String((form[k] && form[k].value) || '').trim();
    const issue = v('issue');
    let asset = v('asset');
    if (asset === '__other') asset = v('assetOther');
    if (!v('category')) return fbFormError('Pick the part of LaunchPad this is about.');
    if (!issue) return fbFormError('Say what you saw under "Issue seen".');
    const old = fbUI.editing ? fbUI.editing.row : null;
    const firstSentence = issue.split(/(?<=[.!?])\s/)[0];
    const row = {
        project_key: LP_CONFIG.projectKey,
        type: old ? old.type : 'Other',
        area: v('category'),
        title: firstSentence.length > 90 ? firstSentence.slice(0, 87).trimEnd() + '…' : firstSentence,
        details: issue,
        impact: old ? old.impact : null,
        cx_phase: v('phase') || null,
        asset: asset || null,
        impact_note: v('impact') || null,
        recommendation: v('recommendation') || null,
        context: old ? old.context : { view: window.__currentView || 'feedback', screen: `${window.innerWidth}x${window.innerHeight}`, userAgent: navigator.userAgent, page: window.location.pathname },
        submitted_by: fbMe(),
        submitted_by_company: window.userCompany || null
    };
    if (old) row.supersedes_id = old.id;
    const btn = document.getElementById('fb-save');
    fbUI.saving = true;
    if (btn) btn.disabled = true;
    try {
        let { data, error } = await _supabase.from('launchpad_feedback').insert([row]).select('id');
        if (error && /cx_phase|impact_note|recommendation|asset|column/i.test(error.message)) {
            // sync/feedback_redesign.sql not run yet: keep the new fields in the details.
            const legacy = Object.assign({}, row);
            ['cx_phase', 'asset', 'impact_note', 'recommendation'].forEach(k => delete legacy[k]);
            legacy.details = [issue, row.cx_phase && 'Cx phase: ' + row.cx_phase, row.asset && 'System / asset: ' + row.asset,
                row.impact_note && 'Impact: ' + row.impact_note, row.recommendation && 'Recommendation: ' + row.recommendation].filter(Boolean).join('\n\n');
            ({ data, error } = await _supabase.from('launchpad_feedback').insert([legacy]).select('id'));
        }
        if (error) {
            console.error('Feedback: save failed', error);
            return fbFormError(/row-level security/i.test(error.message) ? 'Only people on this project can send feedback here.'
                : /cx_phase|impact_note|recommendation|column/i.test(error.message) ? 'Feedback needs a database update first: an admin has to run sync/feedback_redesign.sql.'
                : 'Could not send: ' + error.message);
        }
        if (old) {
            const { data: up, error: supErr } = await _supabase.from('launchpad_feedback').update({ superseded_at: new Date().toISOString() }).eq('id', old.id).select('id');
            if (supErr || !up || !up.length) {
                console.error('Feedback: could not retire the previous version', supErr);
                alert('Your edit was saved, but the previous version could not be retired, so both may show. An admin of this project can archive the old one.');
            }
        }
        await fbLoad(true);
        const id = data && data[0] && data[0].id;
        if (id) { fbUI.sel = id; fbRender(); fbOpenPost(id); } else fbClosePanel();
    } finally {
        fbUI.saving = false;
        if (btn) btn.disabled = false;
    }
}

async function fbArchive(id) {
    const p = fbUI.posts.find(x => x.id === Number(id));
    if (!p || !confirm(`Archive "${p.title}"? It will no longer be listed, but is kept on record.`)) return;
    const { data, error } = await _supabase.from('launchpad_feedback')
        .update({ archived_at: new Date().toISOString(), archived_by: fbMe() }).eq('id', p.id).select('id');
    if (error || !data || !data.length) {
        console.error('Feedback: archive failed', error);
        alert('Could not archive this. Only the person who sent it or an admin of this project can.');
        return;
    }
    fbClosePanel();
    fbLoad(true);
}

async function fbSetStatus(id) {
    const p = fbUI.posts.find(x => x.id === Number(id));
    const sel = document.getElementById('fb-set-status');
    if (!p || !sel) return;
    if (FB_STATUS[sel.value] === p.status) return;
    const { error } = await _supabase.from('launchpad_feedback_status')
        .insert([{ project_key: LP_CONFIG.projectKey, feedback_id: p.root, status: sel.value, set_by: fbMe() }]);
    if (error) {
        console.error('Feedback: status change failed', error);
        alert(/row-level security/i.test(error.message) ? 'Only admins of this project can change a status.' : 'Could not change the status: ' + error.message);
        return;
    }
    await fbLoad(true);
    fbOpenPost(id);
}

async function fbToggleVote(id) {
    const p = fbUI.posts.find(x => x.id === Number(id));
    if (!p || fbUI._voting) return;
    fbUI._voting = true;
    try {
        const res = p.myVote
            ? await _supabase.from('launchpad_feedback_votes').update({ retracted_at: new Date().toISOString() }).eq('id', p.myVote.id).select('id')
            : await _supabase.from('launchpad_feedback_votes').insert([{ project_key: LP_CONFIG.projectKey, feedback_id: p.root, voter: fbMe() }]).select('id');
        if (res.error) {
            console.error('Feedback: vote failed', res.error);
            alert(/row-level security/i.test(res.error.message) ? 'Only people on this project can vote here.' : 'Could not save your vote: ' + res.error.message);
            return;
        }
        await fbLoad(true);
        if (fbUI.mode === 'detail' && fbUI.sel) fbOpenPost(fbUI.sel);
    } finally {
        fbUI._voting = false;
    }
}

function fbExport() {
    const list = fbFiltered();
    const esc = v => { v = String(v == null ? '' : v); return /[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    const head = ['Post', 'Issue seen', 'Impact', 'Recommendation', 'Category', 'Cx phase', 'System / asset', 'Submitter', 'Submitted', 'Votes', 'Status'];
    const rows = list.map(p => [p.ref, p.issue || p.title, p.impact, p.recommendation, p.category, p.phase, p.asset, fbName(p.submitter), schedDayKey(new Date(p.submitted)), p.votes, FB_STATE_LABELS[p.status]]);
    const text = '﻿' + [head].concat(rows).map(r => r.map(esc).join(',')).join('\r\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv' }));
    a.download = `launchpad-${String((window.LP_CONFIG && LP_CONFIG.projectKey) || 'launchpad').toLowerCase()}-feedback-${schedDayKey(new Date())}.csv`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function fbEnsureMount() {
    const host = document.getElementById('feedback-view');
    if (!host || document.getElementById('fb-ds')) return;
    host.classList.add('fb-host');
    const box = document.createElement('div');
    box.id = 'fb-ds';
    box.className = 'lp-ds eq-ds fb-ds';
    host.insertBefore(box, host.firstChild);
}

// The shell calls openFeedbackView() when the tab opens.
openFeedbackView = function () { fbEnsureMount(); fbRender(); fbLoad(true); };

if (typeof schedBandActions === 'function') {
    const _fbBand = schedBandActions;
    schedBandActions = function (viewType) {
        _fbBand(viewType);
        if (viewType !== 'feedback') return;
        const box = document.getElementById('page-band-actions');
        if (box) box.innerHTML = `<button type="button" class="btn btn-outline" onclick="fbExport()"><svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M8 2v8M4.5 6.5 8 10l3.5-3.5M3 13h10" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>Export</button><button type="button" class="btn btn-primary" onclick="fbOpenForm()"><svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M8 3v10M3 8h10" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>Give feedback</button>`;
    };
}
