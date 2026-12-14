// Schedule screen (ArcLab redesign, ARC-532): stat cards, status bar, the
// sticky filter dock (views, find, filters, look-ahead, add line) and the
// filter panel. Markup is in index.html (#sched-top); styles are in
// css/launchpad-schedule.css.
//
// This file only drives the new controls. Filtering itself still runs
// through index.html's refreshRowVisibility()/autoCleanUI(), and the
// controls call the same functions the old toolbar and filter sidebar did
// (togglePlaceFilter, toggleMyActivitiesFilter, openDeletedLines, …).
// Loaded after index.html's main script, so its top-level `let`s
// (selectedPlaces, currentView, __lastScheduleData, …) are in scope.

// ---------- Line status ----------
// The canvas gives each Schedule line one of seven states. LaunchPad has no
// stored line status, so it comes from the Result (what happened) and, before
// there is a Result, from an "in progress" Status. Status text otherwise
// describes readiness (Ready, Open issues…), which isn't the line's progress.
const SCHED_STATE_LABELS = {
    notStarted: 'Scheduled',
    inProgress: 'In progress',
    success: 'Complete',
    partial: 'Partial',
    failure: 'Failed',
    closed: 'Cancelled',
    removed: 'Deleted'
};
const SCHED_STATE_ORDER = ['notStarted', 'inProgress', 'success', 'partial', 'failure', 'closed'];

// A line's state. A Result counts as the badge it shows in the list (the
// Status badges rules in Settings), so the stat cards, status bar and
// Cards view always agree with the Result column (product owner,
// 2026-12-01). A Result with no badge counts by its Status, like a blank one.
const SCHED_BADGE_STATE = { success: 'success', inProgress: 'inProgress', failure: 'failure', partial: 'partial', notStarted: 'notStarted', closed: 'closed', draft: 'notStarted', removed: 'closed' };
// An admin's choice in Settings > Schedule > General > Summary categories
// (ARC-734, resultCategories in index.html) comes first; a Result with no
// choice is Automatic, as below.
// A blank Result is set under the key SCHED_BLANK_RESULT ("No result",
// ARC-753); on Automatic it counts by its Status, as before.
const SCHED_BLANK_RESULT = '__blank__';
function schedStateFrom(resultText, statusText) {
    const r = String(resultText || '').trim().toLowerCase();
    const cats = typeof resultCategories !== 'undefined' && resultCategories ? resultCategories : null;
    const key = r || SCHED_BLANK_RESULT;
    if (cats && SCHED_STATE_ORDER.includes(cats[key])) return cats[key];
    return schedAutoState(resultText, statusText);
}

// The Automatic category: the Result's badge, else its Status.
function schedAutoState(resultText, statusText) {
    const r = String(resultText || '').trim().toLowerCase();
    if (r && typeof scheduleValueBadge === 'function' && typeof statusColorRules !== 'undefined') {
        const st = SCHED_BADGE_STATE[scheduleValueBadge(resultText)];
        if (st) return st;
    } else if (r) {
        if (/^(pass|passed|complete|completed|done)\b/.test(r)) return 'success';
        if (/^partial/.test(r)) return 'partial';
        if (/^(fail|failed|reschedule)/.test(r)) return 'failure';
        if (/^(cancel|n\/a|na)\b/.test(r)) return 'closed';
        if (/incomplete/.test(r)) return 'partial';
    }
    const s = String(statusText || '').trim().toLowerCase();
    if (/in[\s-]?progress|started/.test(s)) return 'inProgress';
    return 'notStarted';
}

function schedRowState(row) {
    const res = row.querySelector('[data-col-index="7"]');
    const st = row.querySelector('[data-col-index="5"]');
    const cellText = el => !el ? '' : (el.tagName === 'SELECT' || el.tagName === 'INPUT' || el.tagName === 'TEXTAREA')
        ? (el.value || el.getAttribute('data-selected') || '') : (el.textContent || '');
    const resultText = cellText(res);
    const statusText = cellText(st);
    return schedStateFrom(resultText, statusText);
}

// ---------- Look-ahead window ----------
function schedDayKey(d) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function schedWindow() {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const view = (typeof currentView !== 'undefined' && currentView) || 'view2';
    const la = typeof getLookAheadRange === 'function' ? getLookAheadRange(view) : null;
    if (la) return { start: la.start, end: la.end, overall: false };
    let start = null, end = null;
    try {
        start = new Date(START_DATE + 'T00:00:00');
        end = new Date(start);
        end.setDate(start.getDate() + (WEEKS_TO_SHOW * 7) - 1);
    } catch (e) { /* no project dates yet */ }
    return { start, end, overall: true };
}

function schedFmtDate(d) {
    return d ? d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '';
}

function schedIsRealLine(r) {
    return !!(String(r.activity || '').trim() || String(r.asset || '').trim());
}

function schedWindowLines() {
    const data = (typeof __lastScheduleData !== 'undefined' && Array.isArray(__lastScheduleData)) ? __lastScheduleData : [];
    const w = schedWindow();
    const from = w.start ? schedDayKey(w.start) : '';
    const to = w.end ? schedDayKey(w.end) : '9999';
    return data.filter(r => schedIsRealLine(r) && (!r.line_status || r.line_status === 'live') &&
        (!from || (String(r.day_label || '') >= from && String(r.day_label || '') <= to)));
}

// ---------- Filters added by the redesign ----------
let schedStatusFilter = '';

function schedExtraRowFilter(row) {
    if (!schedStatusFilter) return true;
    return schedRowState(row) === schedStatusFilter;
}

function schedSetStatusFilter(value) {
    schedStatusFilter = value || '';
    autoCleanUI();
}

function schedActiveFilterCount() {
    let n = 0;
    if (schedStatusFilter) n++;
    if (typeof isMyActivitiesActive !== 'undefined' && isMyActivitiesActive) n++;
    if (typeof isCriticalPathFilterActive !== 'undefined' && isCriticalPathFilterActive) n++;
    n += (selectedPlaces.length ? 1 : 0) + (selectedActivities.length ? 1 : 0) + (selectedResults.length ? 1 : 0);
    return n;
}

function schedResetFilters() {
    schedStatusFilter = '';
    const sel = document.getElementById('sched-status-filter');
    if (sel) sel.value = '';
    if (typeof resetAllFilters === 'function') resetAllFilters();
    autoCleanUI();
}

function schedToggleFilters(force) {
    const panel = document.getElementById('sched-filter-panel');
    const btn = document.getElementById('sched-filter-btn');
    if (!panel || !btn) return;
    const open = typeof force === 'boolean' ? force : panel.hidden;
    panel.hidden = !open;
    btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (!open) schedPopClose();
    schedRefreshTop();
}

// ---------- Places / Activities / Results pop-overs ----------
const SCHED_POPS = {
    places: { list: () => selectedPlaces, opts: () => (window.filterOptionsData || {}).places || [], toggle: v => togglePlaceFilter(v), field: 'place' },
    acts: { list: () => selectedActivities, opts: () => (window.filterOptionsData || {}).activities || [], toggle: v => toggleActivityFilter(v), field: 'activity' },
    results: { list: () => selectedResults, opts: () => (window.filterOptionsData || {}).results || [], toggle: v => toggleResultFilter(v), field: 'result' }
};
let schedOpenPop = null;

function schedPopToggle(key) {
    const opening = schedOpenPop !== key;
    schedPopClose();
    if (opening) {
        schedOpenPop = key;
        document.getElementById(`sched-pop-${key}`).hidden = false;
        document.getElementById(`sched-pop-${key}-back`).hidden = false;
        document.getElementById(`sched-ms-${key}`).setAttribute('aria-expanded', 'true');
        schedRenderPop(key);
    }
}

function schedPopClose() {
    Object.keys(SCHED_POPS).forEach(k => {
        const pop = document.getElementById(`sched-pop-${k}`);
        if (pop) pop.hidden = true;
        const back = document.getElementById(`sched-pop-${k}-back`);
        if (back) back.hidden = true;
        const b = document.getElementById(`sched-ms-${k}`);
        if (b) b.setAttribute('aria-expanded', 'false');
    });
    schedOpenPop = null;
}

function schedEsc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function schedRenderPop(key) {
    const def = SCHED_POPS[key];
    const pop = document.getElementById(`sched-pop-${key}`);
    if (!def || !pop) return;
    const chosen = def.list();
    const counts = {};
    schedWindowLines().forEach(r => {
        const v = String(r[def.field] || '').trim().toLowerCase();
        if (v) counts[v] = (counts[v] || 0) + 1;
    });
    const opts = def.opts().filter(o => String(o).trim() !== '');
    pop.innerHTML = opts.map((o, i) => {
        const on = chosen.includes(o);
        return `<button type="button" class="fr-opt${on ? ' on' : ''}" role="option" aria-selected="${on}" data-i="${i}">` +
            `<span class="fr-box" aria-hidden="true">${on ? '&#10003;' : ''}</span><span class="fr-l">${schedEsc(o)}</span>` +
            `<span class="fr-n">${counts[String(o).trim().toLowerCase()] || 0}</span></button>`;
    }).join('') + '<div class="fb-popfoot"><button type="button" class="fb-link" data-act="clear">Clear</button>' +
        '<button type="button" class="btn btn-primary" style="min-height: 32px; padding: 0 12px;" data-act="done">Done</button></div>';
    pop.onclick = e => {
        const opt = e.target.closest('.fr-opt');
        const act = e.target.closest('[data-act]');
        if (opt) { def.toggle(opts[Number(opt.dataset.i)]); schedRenderPop(key); }
        else if (act && act.dataset.act === 'clear') { def.toggle('All'); schedRenderPop(key); }
        else if (act && act.dataset.act === 'done') schedPopClose();
    };
}

// ---------- Views, add line, present ----------
let schedView = 'list';

function schedSetView(view) {
    schedView = view;
    document.querySelectorAll('#sched-views .seg-btn').forEach(b => {
        const on = b.dataset.view === view;
        b.classList.toggle('on', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    // The old week calendar (calendar mode) is replaced by the month
    // Calendar view in schedule-views.js, so it stays off.
    const cb = document.getElementById('calendar-view-checkbox');
    if (cb && cb.checked) { cb.checked = false; if (typeof setScheduleCalendarMode === 'function') setScheduleCalendarMode(false); }
    if (typeof schedRenderAltView === 'function') schedRenderAltView(view);
}

function schedAddToggle(force) {
    const menu = document.getElementById('sched-add-menu');
    const back = document.getElementById('sched-add-back');
    const btn = document.getElementById('sched-add-btn');
    if (!menu) return;
    const open = typeof force === 'boolean' ? force : menu.hidden;
    menu.hidden = !open;
    back.hidden = !open;
    btn.setAttribute('aria-expanded', open ? 'true' : 'false');
}

// "One line": opens a blank line on today (or the first day shown).
function schedAddSingle() {
    schedAddToggle(false);
    if (typeof schedOpenNewLineForm === 'function') { schedOpenNewLineForm(); return; }
    const todayKey = schedDayKey(new Date());
    const day = document.querySelector(`[data-day-label="${todayKey}"]`) || document.querySelector('.rows-container');
    const btn = day ? (day.querySelector('.add-rows-btn') || day.parentElement.querySelector('.add-rows-btn')) : document.querySelector('.add-rows-btn');
    if (btn) { btn.scrollIntoView({ block: 'center' }); btn.click(); }
}

function schedOpenPresent() {
    if (typeof schedPresentOpen === 'function') schedPresentOpen();
}

// ---------- Top area refresh (stat cards, status bar, counts, badges) ----------
function schedRefreshTop() {
    const top = document.getElementById('sched-top');
    if (!top) return;
    const lines = schedWindowLines();
    const byState = {};
    lines.forEach(r => {
        const st = schedStateFrom(r.result, schedLineStatus(r));
        byState[st] = (byState[st] || 0) + 1;
    });
    const total = lines.length;
    const n = k => byState[k] || 0;

    // Stat cards, as the canvas: Lines this period, Complete, In progress,
    // Failed or partial.
    const stats = [
        { label: 'Lines this period', value: total, source: (() => { const w = schedWindow(); return w.overall ? 'Across the whole schedule' : 'Mon ' + schedFmtDate(w.start) + ' to Sun ' + schedFmtDate(w.end); })() },
        { label: 'Complete', value: n('success'), source: total ? `${Math.round(n('success') / total * 100)}% of lines` : '' },
        { label: 'In progress', value: n('inProgress'), source: '' },
        { label: 'Failed or partial', value: n('failure') + n('partial'), source: 'May need a reschedule' }
    ];
    document.getElementById('sched-stats').innerHTML = stats.map(s =>
        `<div class="al-card al-stat"><div class="al-stat__label">${schedEsc(s.label)}</div>` +
        `<div class="al-stat__value">${s.value}</div>` +
        (s.source ? `<div class="al-stat__source">${schedEsc(s.source)}</div>` : '') + '</div>').join('');

    // Status bar and legend.
    const present = SCHED_STATE_ORDER.filter(k => n(k) > 0);
    document.getElementById('sched-dist-bar').innerHTML = present.map(k =>
        `<span class="tone-${k}" style="width: ${(n(k) / total * 100).toFixed(2)}%;" title="${SCHED_STATE_LABELS[k]}: ${n(k)}"></span>`).join('');
    document.getElementById('sched-dist-legend').innerHTML = SCHED_STATE_ORDER.map(k =>
        `<span><span class="dot tone-${k}"></span>${SCHED_STATE_LABELS[k]} <strong>${n(k)}</strong></span>`).join('');

    // Status filter options (kept in sync with the counts).
    const sel = document.getElementById('sched-status-filter');
    if (sel) {
        sel.innerHTML = `<option value="">All statuses (${total})</option>` + SCHED_STATE_ORDER.map(k =>
            `<option value="${k}">${SCHED_STATE_LABELS[k]} (${n(k)})</option>`).join('');
        sel.value = schedStatusFilter;
    }

    // Window and line count.
    const w = schedWindow();
    document.getElementById('sched-window-text').textContent = w.start && w.end ? `${schedFmtDate(w.start)} – ${schedFmtDate(w.end)}` : '';
    const visible = Array.from(document.querySelectorAll('#main-content-area .cell-row'))
        .filter(r => r.style.display !== 'none' && lpRowIsLine(r)).length;
    const active = schedActiveFilterCount();
    document.getElementById('sched-count-text').textContent = active ? `${visible} of ${total} lines` : `${total} line${total === 1 ? '' : 's'}`;

    // Look-ahead buttons: switchView() marks .active; the canvas styles .on.
    document.querySelectorAll('#schedule-header-controls .seg-btn').forEach(b => {
        const on = b.classList.contains('active');
        b.classList.toggle('on', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });

    // Filter button badge, Clear all, Reset, summary.
    const badge = document.getElementById('sched-filter-count');
    badge.hidden = !active;
    badge.textContent = active;
    document.getElementById('sched-filter-btn').classList.toggle('on', active > 0);
    document.getElementById('sched-clear-all').hidden = !active;
    const reset = document.getElementById('sched-reset');
    reset.hidden = !active;
    reset.textContent = `✕ Reset filters (${active})`;
    document.getElementById('sched-filter-summary').textContent = active
        ? `${active} filter${active === 1 ? '' : 's'} on · showing ${visible} of ${total} lines`
        : `No filters on · ${total} lines`;

    // Toggle buttons.
    const setToggle = (id, on) => {
        const b = document.getElementById(id);
        if (b) { b.classList.toggle('on', !!on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); }
    };
    setToggle('my-activities-btn', typeof isMyActivitiesActive !== 'undefined' && isMyActivitiesActive);
    setToggle('critical-path-filter-btn', typeof isCriticalPathFilterActive !== 'undefined' && isCriticalPathFilterActive);
    const readyPanel = document.getElementById('ready-activities-panel');
    setToggle('ready-activities-btn', !!(readyPanel && readyPanel.style.display && readyPanel.style.display !== 'none'));

    // Counts next to My activities and Critical path.
    const company = (window.userCompany || '').toLowerCase();
    document.getElementById('sched-mine-n').textContent = company
        ? lines.filter(r => String(r.trade_partners || '').toLowerCase().includes(company)).length : '';
    document.getElementById('sched-crit-n').textContent =
        document.querySelectorAll('#main-content-area .cell-row.critical-path-row').length || '';

    // Places / Activities / Results buttons.
    Object.keys(SCHED_POPS).forEach(k => {
        const count = SCHED_POPS[k].list().length;
        const b = document.getElementById(`sched-ms-${k}`);
        const nb = document.getElementById(`sched-ms-${k}-n`);
        if (b) b.classList.toggle('has', count > 0);
        if (nb) { nb.hidden = !count; nb.textContent = count; }
    });
    if (schedOpenPop) schedRenderPop(schedOpenPop);

    schedPinHeader();
    schedDecorateList();

    // Empty state.
    document.getElementById('sched-empty').hidden = !(active && total && !visible);
}

// ---------- The list (stage 2) ----------
// Week headers get a line count and a status roll-up; day headers get a line
// count. Rebuilt on every refresh (cheap: a few headers).
function schedDecorateList() {
    document.querySelectorAll('#main-content-area .week-container').forEach(wk => {
        const head = wk.querySelector(':scope > .week-header');
        if (!head) return;
        const rows = Array.from(wk.querySelectorAll('.cell-row')).filter(r => r.style.display !== 'none' && lpRowIsLine(r));
        const byState = {};
        rows.forEach(r => { const s = schedRowState(r); byState[s] = (byState[s] || 0) + 1; });
        let count = head.querySelector('.lp-wk-count');
        if (!count) {
            count = document.createElement('span');
            count.className = 'lp-wk-count';
            head.appendChild(count);
        }
        count.textContent = rows.length ? `${rows.length} line${rows.length === 1 ? '' : 's'}` : '';
        let roll = head.querySelector('.roll');
        if (!roll) {
            roll = document.createElement('span');
            roll.className = 'roll';
            roll.setAttribute('aria-label', 'Status roll-up');
            head.appendChild(roll);
        }
        roll.innerHTML = SCHED_STATE_ORDER.filter(k => byState[k]).map(k =>
            `<span class="roll-i"><span class="dot tone-${k}"></span>${SCHED_STATE_LABELS[k]} <b>${byState[k]}</b></span>`).join('');
    });
    document.querySelectorAll('#main-content-area .date-header').forEach(h => {
        const rowsDiv = h.nextElementSibling;
        const c = h.querySelector('.day-line-count');
        if (!rowsDiv || !c) return;
        const n = Array.from(rowsDiv.querySelectorAll('.cell-row')).filter(r => r.style.display !== 'none' && lpRowIsLine(r)).length;
        c.textContent = n ? `${n} line${n === 1 ? '' : 's'}` : '';
    });
}

// Clicking a line (not one of its cells) selects it and opens its card.
let schedSelectedRowId = null;
function schedPickRow(row) {
    document.querySelectorAll('#main-content-area .cell-row.lp-sel').forEach(r => r.classList.remove('lp-sel'));
    schedSelectedRowId = row ? row.id : null;
    if (row) row.classList.add('lp-sel');
    if (row && typeof schedOpenLine === 'function') schedOpenLine(row);
}
// Only a click on the line itself, outside its cells, opens the card
// (ARC-696). Not when the click closes a dropdown menu that was open (the
// menus close on the press), and not when the press started on a cell and
// was let go over the line: the browser then reports a click on the line.
const SCHED_CELL_SEL = 'select, input, textarea, button, a, label, [data-col-index], [data-multi-view], [role="button"]';
const SCHED_MENU_IDS = ['single-select-menu', 'multi-select-menu'];
let schedRowPress = null;
function schedLineSpot(t) {
    const row = t && t.closest && t.closest('#main-content-area .cell-row');
    return row && !t.closest(SCHED_CELL_SEL) ? row : null;
}
document.addEventListener('pointerdown', e => {
    const menuOpen = SCHED_MENU_IDS.some(id => { const m = document.getElementById(id); return m && m.style.display !== 'none' && m.style.display !== '' && !m.contains(e.target); });
    schedRowPress = menuOpen ? null : schedLineSpot(e.target);
}, true);
document.addEventListener('click', e => {
    const row = schedLineSpot(e.target);
    const pressed = schedRowPress;
    schedRowPress = null;
    if (!row || pressed !== row) return;
    if (!lpRowIsLine(row)) return;
    schedPickRow(row);
});

// The list's column header sticks just under the pinned filter dock, whose
// height changes when the filter panel opens or the toolbar wraps.
// Done once per frame: reading the dock's height straight away forced a
// full page layout on every refresh while the list was still being built.
let schedPinFrame = 0;
function schedPinHeader() {
    if (schedPinFrame) return;
    schedPinFrame = requestAnimationFrame(() => {
        schedPinFrame = 0;
        const dock = document.getElementById('sched-dock');
        const frozen = document.querySelector('#schedule-view .frozen-bar');
        if (!dock || !frozen) return;
        const top = dock.offsetHeight + 'px';
        if (frozen.style.top !== top) frozen.style.top = top;
    });
}

// Refresh once the page has finished its own start-up.
// ---- Edit activities (ARC-685, ARC-731) -------------------------------
// The button was "Move activities"; ARC-731 renamed it and added Delete,
// so the picker's footer offers both for the lines picked.
// The redesign hid the tick boxes and the bulk bar that held "Move to"
// (ARC-532), so the move had no way in. This picker lists the lines drawn
// in the current view (what the filters show), lets the user tick one or
// more, then hands them to the existing Move to Date step
// (openBulkDateModal('move') in index.html). That step keeps doing the
// Included Days check, the Bridge cascade preview, the slot check (ARC-550)
// and keeps the old line as "moved" (ADR 0004).
let schedMovePicked = new Set();

function schedMoveLines() {
    const val = (row, c) => {
        const el = row.querySelector(`[data-col-index="${c}"]`);
        return el ? String(el.value || '').trim() : '';
    };
    return Array.from(document.querySelectorAll('#main-content-area .rows-container .cell-row'))
        .filter(r => r.id && r.style.display !== 'none' && lpRowIsLine(r))
        .map(r => {
            const rows = r.closest('.rows-container');
            return {
                id: r.id,
                day: rows ? rows.id.replace(/^rows-/, '') : '',
                time: val(r, 1), place: val(r, 2), activity: val(r, 3), asset: val(r, 4)
            };
        });
}

// "2026-12-09" -> "Wed 9 Dec 2026"; anything else is shown as-is.
function schedMoveDayName(key) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key || '');
    if (!m) return key || '';
    const d = new Date(+m[1], +m[2] - 1, +m[3]);
    return d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
}

function schedMoveOpen() {
    schedMovePicked = new Set();
    if (schedSelectedRowId && document.getElementById(schedSelectedRowId)) schedMovePicked.add(schedSelectedRowId);
    document.getElementById('sched-move-search').value = '';
    document.getElementById('sched-move-modal').hidden = false;
    schedMoveRender();
    setTimeout(() => document.getElementById('sched-move-search').focus({ preventScroll: true }), 30);
}

function schedMoveClose() {
    document.getElementById('sched-move-modal').hidden = true;
}

function schedMoveRender() {
    const list = document.getElementById('sched-move-list');
    const q = document.getElementById('sched-move-search').value.trim().toLowerCase();
    const esc = s => String(s).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
    const lines = schedMoveLines().filter(l => !q ||
        [l.day, l.time, l.place, l.activity, l.asset].join(' ').toLowerCase().includes(q));
    if (!lines.length) {
        list.innerHTML = `<p class="lp-muted sched-move-empty">${q ? 'No lines match this search.' : 'No lines in this view. Change the view or filters to show the lines to move.'}</p>`;
    } else {
        let html = '', day = null;
        lines.forEach(l => {
            if (l.day !== day) {
                day = l.day;
                html += `<div class="sched-move-day">${esc(schedMoveDayName(day))}</div>`;
            }
            const what = [l.activity, l.asset].filter(Boolean).join(' \u00b7 ');
            const where = [l.time, l.place].filter(Boolean).join(' \u00b7 ');
            html += `<label class="sched-move-row"><input type="checkbox" value="${esc(l.id)}"${schedMovePicked.has(l.id) ? ' checked' : ''} onchange="schedMoveTick(this)"><span><strong>${esc(what)}</strong>${where ? `<small>${esc(where)}</small>` : ''}</span></label>`;
        });
        list.innerHTML = html;
    }
    schedMoveCount();
}

function schedMoveTick(cb) {
    if (cb.checked) schedMovePicked.add(cb.value); else schedMovePicked.delete(cb.value);
    schedMoveCount();
}

function schedMoveAll(on) {
    document.querySelectorAll('#sched-move-list input[type="checkbox"]').forEach(cb => {
        cb.checked = on;
        if (on) schedMovePicked.add(cb.value); else schedMovePicked.delete(cb.value);
    });
    schedMoveCount();
}

function schedMoveCount() {
    // Only count lines still on the page (a filter or reload may drop one).
    const n = Array.from(schedMovePicked).filter(id => document.getElementById(id)).length;
    document.getElementById('sched-move-count').textContent = n ? `${n} selected` : '';
    document.getElementById('sched-move-next').disabled = !n;
    document.getElementById('sched-move-delete').disabled = !n;
}

// Delete the picked lines (ARC-731). Same path as a single line's Delete:
// deleteFullRow() in index.html, so each line is kept with line_status
// 'deleted' and can be restored from Deleted lines (ARC-298).
async function schedEditDelete() {
    const ids = Array.from(schedMovePicked).filter(id => document.getElementById(id));
    if (!ids.length) return;
    const msg = ids.length === 1
        ? "Delete 1 line? It's kept, and you can restore it from Deleted lines."
        : `Delete ${ids.length} lines? They're kept, and you can restore them from Deleted lines.`;
    if (!confirm(msg)) return;
    schedMoveClose();
    const ind = document.getElementById('saveIndicator');
    if (ind) { ind.innerText = 'Deleting...'; ind.style.display = 'inline-block'; }
    for (const id of ids) await deleteFullRow(id, true);
    schedMovePicked = new Set();
    if (ind) ind.innerText = 'Saved';
}

function schedMoveNext() {
    const ids = Array.from(schedMovePicked).filter(id => document.getElementById(id));
    if (!ids.length) return;
    schedMoveClose();
    uncheckAll();
    ids.forEach(id => selectedRowIds.add(id));
    openBulkDateModal('move');
    const t = document.getElementById('bulk-modal-title');
    if (t) t.innerText = ids.length === 1 ? 'Move 1 activity to' : `Move ${ids.length} activities to`;
}

document.addEventListener('keydown', e => {
    const m = document.getElementById('sched-move-modal');
    if (e.key === 'Escape' && m && !m.hidden) schedMoveClose();
});

window.addEventListener('load', () => {
    setTimeout(schedRefreshTop, 0);
    const dock = document.getElementById('sched-dock');
    if (dock && window.ResizeObserver) new ResizeObserver(schedPinHeader).observe(dock);
});
