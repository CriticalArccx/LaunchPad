// Schedule Cards, Calendar and Gantt views (ArcLab redesign, ARC-532,
// stage 5). The List view is the existing editable list; these three are
// read views built from the loaded schedule data with the same filters and
// search as the list. Clicking a line opens the line side panel.
//
// Calendar is the canvas's month grid (it replaces the old week calendar).

let schedCalMonth = null; // first day of the month shown in Calendar

function schedFilteredLines(useWindow) {
    const data = (typeof __lastScheduleData !== 'undefined' && Array.isArray(__lastScheduleData)) ? __lastScheduleData : [];
    const w = schedWindow();
    const from = useWindow && w.start ? schedDayKey(w.start) : '';
    const to = useWindow && w.end ? schedDayKey(w.end) : '9999';
    const lc = s => String(s || '').trim().toLowerCase();
    const company = lc(window.userCompany);
    const q = lc((document.getElementById('app-search-input') || {}).value);
    const crit = new Set(Array.from(document.querySelectorAll('.cell-row.critical-path-row')).map(r => String(r.id).replace('row-wrapper-', '')));
    return data.filter(r => {
        if (!schedIsRealLine(r) || (r.line_status && r.line_status !== 'live')) return false;
        const day = String(r.day_label || '');
        if (from && (day < from || day > to)) return false;
        if (selectedPlaces.length && !selectedPlaces.some(p => lc(p) === lc(r.place))) return false;
        if (selectedActivities.length && !selectedActivities.some(a => lc(a) === lc(r.activity))) return false;
        if (selectedResults.length && !selectedResults.some(x => lc(x) === lc(r.result))) return false;
        if (schedStatusFilter && schedStateFrom(r.result, schedLineStatus(r)) !== schedStatusFilter) return false;
        if (typeof isMyActivitiesActive !== 'undefined' && isMyActivitiesActive && !lc(r.trade_partners).includes(company)) return false;
        if (typeof isCriticalPathFilterActive !== 'undefined' && isCriticalPathFilterActive && !crit.has(String(r.id))) return false;
        if (q && ![r.time, r.place, r.activity, r.asset, r.status, r.trade_partners, r.result, r.notes, r.people, typeof lpPeopleText === 'function' ? lpPeopleText(r.people) : ''].some(v => lc(v).includes(q))) return false;
        return true;
    }).sort((a, b) => String(a.day_label).localeCompare(String(b.day_label)) || schedTimeKey(a.time) - schedTimeKey(b.time));
}

function schedTimeKey(t) {
    const m = String(t || '').match(/(\d{1,2}):(\d{2})\s*(am|pm)?/i);
    if (!m) return 9999;
    let h = Number(m[1]) % 12;
    if (m[3] && m[3].toLowerCase() === 'pm') h += 12;
    if (!m[3] && Number(m[1]) === 12) h = 12;
    return h * 60 + Number(m[2]);
}

function schedLineRef(r) {
    const d = new Date(String(r.day_label) + 'T00:00:00');
    return `${schedFmtDate(d)}${r.time ? ' · ' + r.time : ''}`;
}

// Opens the side panel for a line from the data (its list row must exist).
function schedOpenLineById(id) {
    let row = document.getElementById(`row-wrapper-${id}`);
    if (!row) {
        // The day may not be built yet (collapsed); open it first.
        const r = (__lastScheduleData || []).find(x => String(x.id) === String(id));
        const head = r && Array.from(document.querySelectorAll('.date-header')).find(h => (h.parentElement && h.parentElement.querySelector(`[data-date="${r.day_label}"]`)) || (h.nextElementSibling && h.nextElementSibling.id && h.nextElementSibling.id.includes(r.day_label)));
        if (head) head.click();
        row = document.getElementById(`row-wrapper-${id}`);
    }
    if (row) schedPickRow(row);
}

function schedBadgeHtml(state, size) {
    if (!(window.ArcLab && ArcLab.createStatusBadge)) return schedEsc(SCHED_STATE_LABELS[state]);
    return ArcLab.createStatusBadge(state, { label: SCHED_STATE_LABELS[state], size: size || 'compact' }).outerHTML;
}

function schedOpenBulletsHtml(r) {
    if (typeof schedReadinessForLine !== 'function') return '';
    const res = schedReadinessForLine(r);
    if (!res || !res.items || !res.items.length) return '';
    return `<ul class="open-list" aria-label="Open items">${res.items.map(i => `<li>${schedEsc(i)}</li>`).join('')}</ul>`;
}

// ---------- Cards ----------
function schedRenderCards(box) {
    const lines = schedFilteredLines(true);
    const groups = {};
    SCHED_STATE_ORDER.forEach(k => { groups[k] = []; });
    lines.forEach(r => { groups[schedStateFrom(r.result, schedLineStatus(r))].push(r); });
    box.innerHTML = `<div style="overflow-x: auto; padding-bottom: 4px;"><div class="kanban">` + SCHED_STATE_ORDER.map(k => {
        const cards = groups[k];
        return `<section aria-label="${SCHED_STATE_LABELS[k]}" class="kcol${k === 'success' ? ' done' : ''}">
          <div class="kcol-head"><span class="dot tone-${k}"></span><h3>${SCHED_STATE_LABELS[k]}</h3><span class="kcol-n">${cards.length}</span></div>
          <div class="kcol-body">${cards.length ? cards.map(r => {
            const st = schedStateFrom(r.result, schedLineStatus(r));
            const meta = [['Asset', r.asset], ['Place', r.place], ['Trade partners', r.trade_partners], ['LOTO', r.loto]].filter(m => m[1]);
            return `<div class="cardwrap${schedSelectedRowId === 'row-wrapper-' + r.id ? ' sel' : ''}"><div class="al-card">
              <button type="button" class="rec" data-id="${r.id}" aria-label="Open ${schedEsc(schedLineRef(r))} ${schedEsc(r.activity)}">
                <span class="rec-top"><span class="ref-pill">${schedEsc(schedLineRef(r))}</span>${schedBadgeHtml(st)}</span>
                ${schedOpenBulletsHtml(r)}
                <span class="rec-t"><span class="rec-title">${schedEsc(r.activity || r.asset)}</span><span class="rec-sub">${schedEsc(r.time || '')}</span></span>
                ${meta.length ? `<span class="rec-meta">${meta.map(m => `<span><span>${schedEsc(m[0])}</span><span>${schedEsc(m[1])}</span></span>`).join('')}</span>` : ''}
              </button></div></div>`;
          }).join('') : '<span class="kcol-empty">Nothing here.</span>'}</div>
        </section>`;
    }).join('') + `</div></div>`;
    box.onclick = e => { const b = e.target.closest('.rec'); if (b) schedOpenLineById(b.dataset.id); };
}

// ---------- Calendar (month) ----------
function schedRenderCalendar(box) {
    if (!schedCalMonth) { const t = new Date(); schedCalMonth = new Date(t.getFullYear(), t.getMonth(), 1); }
    const lines = schedFilteredLines(false);
    const byDay = {};
    lines.forEach(r => { (byDay[r.day_label] = byDay[r.day_label] || []).push(r); });
    const first = new Date(schedCalMonth);
    const start = new Date(first); start.setDate(1 - first.getDay());
    const todayKey = schedDayKey(new Date());
    let cells = '';
    for (let i = 0; i < 42; i++) {
        const d = new Date(start); d.setDate(start.getDate() + i);
        if (i === 35 && d.getMonth() !== first.getMonth()) break; // 5 weeks are enough
        const key = schedDayKey(d);
        const evs = byDay[key] || [];
        const shown = evs.slice(0, 3);
        cells += `<div class="cal-day${d.getMonth() !== first.getMonth() ? ' out' : ''}${key === todayKey ? ' today' : ''}">
          <span class="cal-num">${d.getDate()}</span>
          ${shown.map(r => { const st = schedStateFrom(r.result, schedLineStatus(r));
            return `<button type="button" class="cal-ev${schedSelectedRowId === 'row-wrapper-' + r.id ? ' sel' : ''}" data-id="${r.id}" title="${schedEsc(`${r.time || ''} ${r.activity || ''} · ${r.asset || ''} · ${SCHED_STATE_LABELS[st]}`)}"><span class="dot tone-${st}"></span><span class="t">${schedEsc(`${r.time ? r.time + ' ' : ''}${r.activity || ''}${r.asset ? ' · ' + r.asset : ''}`)}</span></button>`; }).join('')}
          ${evs.length > 3 ? `<span class="cal-more">+${evs.length - 3} more</span>` : ''}
        </div>`;
    }
    const monthLabel = first.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
    box.innerHTML = `<div class="view-box lp-cal">
        <div class="lp-cal-head">
          <h2>${schedEsc(monthLabel)}</h2>
          <button type="button" class="icon-btn" aria-label="Previous month" data-nav="-1"><svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="m10 3-5 5 5 5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
          <button type="button" class="icon-btn" aria-label="Next month" data-nav="1"><svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="m6 3 5 5-5 5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
          <button type="button" class="btn btn-outline" style="min-height: 36px;" data-nav="0">Today</button>
          <span class="lp-muted" style="margin-left: auto;">Placed by date</span>
        </div>
        <div class="lp-cal-dow">${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(x => `<span class="lbl">${x}</span>`).join('')}</div>
        <div class="lp-cal-grid">${cells}</div>
      </div>`;
    box.onclick = e => {
        const nav = e.target.closest('[data-nav]');
        if (nav) {
            const n = Number(nav.dataset.nav);
            if (n === 0) { const t = new Date(); schedCalMonth = new Date(t.getFullYear(), t.getMonth(), 1); }
            else schedCalMonth = new Date(schedCalMonth.getFullYear(), schedCalMonth.getMonth() + n, 1);
            schedRenderCalendar(box);
            return;
        }
        const ev = e.target.closest('.cal-ev');
        if (ev) schedOpenLineById(ev.dataset.id);
    };
}

// ---------- Gantt ----------
function schedRenderGantt(box) {
    const lines = schedFilteredLines(true);
    const w = schedWindow();
    let start = w.start, end = w.end;
    if (w.overall || !start) {
        const days = lines.map(r => r.day_label).sort();
        start = days.length ? new Date(days[0] + 'T00:00:00') : new Date();
        end = days.length ? new Date(days[days.length - 1] + 'T00:00:00') : new Date();
    }
    const spanDays = Math.max(1, Math.round((end - start) / 86400000) + 1);
    const pct = d => (Math.round((d - start) / 86400000) / spanDays * 100);
    const step = spanDays <= 14 ? 1 : spanDays <= 60 ? 7 : 14;
    const ticks = [];
    for (let i = 0; i < spanDays; i += step) {
        const d = new Date(start); d.setDate(start.getDate() + i);
        ticks.push(`<span class="lbl g-tick" style="left: ${(i / spanDays * 100).toFixed(3)}%;">${schedEsc(d.toLocaleDateString(undefined, step === 1 ? { weekday: 'short', day: 'numeric' } : { month: 'short', day: 'numeric' }))}</span>`);
    }
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const showToday = today >= start && today <= end;
    const todayLeft = `${(pct(today) + 0.5 / spanDays * 100).toFixed(3)}%`;
    const rows = lines.map(r => {
        const st = schedStateFrom(r.result, schedLineStatus(r));
        const d = new Date(r.day_label + 'T00:00:00');
        return `<button type="button" class="g-row${schedSelectedRowId === 'row-wrapper-' + r.id ? ' sel' : ''}" data-id="${r.id}" aria-label="${schedEsc(`${schedLineRef(r)} ${r.activity || ''}, ${SCHED_STATE_LABELS[st]}`)}">
          <span class="g-lab"><span class="g-lab1"><span class="g-ref">${schedEsc(r.asset || '')}</span><span class="g-title">${schedEsc(r.activity || '')}</span></span>
            <span class="g-lab2">${schedEsc(schedLineRef(r))} · ${SCHED_STATE_LABELS[st]}</span></span>
          <span class="g-track">${showToday ? `<span class="g-today" style="left: ${todayLeft};"></span>` : ''}<span class="g-bar tone-${st}" style="left: ${pct(d).toFixed(3)}%; width: ${(100 / spanDays).toFixed(3)}%;"></span></span>
        </button>`;
    }).join('');
    box.innerHTML = `<div class="view-box lp-gantt"><div style="min-width: 860px;">
        <div class="g-head"><span class="lbl" style="padding: 8px 12px;">Activity</span><span class="g-ticks">${ticks.join('')}</span></div>
        ${rows || '<div class="lp-empty" style="border: 0; border-radius: 0;">No lines in this period.</div>'}
        <div class="g-legend">${showToday ? `<span><span class="g-key-today"></span>Today, ${schedEsc(schedFmtDate(today))}</span>` : ''}<span>Bar colour follows status; the status is also written under each activity.</span></div>
      </div></div>`;
    box.onclick = e => { const g = e.target.closest('.g-row'); if (g) schedOpenLineById(g.dataset.id); };
}

// ---------- Phone List: read-only cards, one group per day ----------
// The editable grid can't show a line on a phone screen, so on phones the
// List view is these cards (ARC-837). Tapping one opens the line panel,
// where it is edited as before.
const SCHED_PHONE_MQ = window.matchMedia ? window.matchMedia('(max-width: 768px)') : null;
function schedIsPhone() { return !!(SCHED_PHONE_MQ && SCHED_PHONE_MQ.matches); }
const SCHED_DAY_CARD_MAX = 300;
function schedRenderDayCards(box) {
    const lines = schedFilteredLines(true);
    const shown = lines.slice(0, SCHED_DAY_CARD_MAX);
    const days = [];
    shown.forEach(r => { const d = days[days.length - 1]; if (d && d.key === r.day_label) d.lines.push(r); else days.push({ key: r.day_label, lines: [r] }); });
    const todayKey = schedDayKey(new Date());
    const dayName = k => new Date(k + 'T00:00:00').toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
    box.innerHTML = days.length ? `<div class="sched-dc">${days.map(d => `
      <section class="sched-dc-day${d.key === todayKey ? ' today' : ''}" aria-label="${schedEsc(dayName(d.key))}">
        <h3 class="sched-dc-head"><span>${schedEsc(dayName(d.key))}${d.key === todayKey ? ' · Today' : ''}</span><span class="kcol-n">${d.lines.length}</span></h3>
        ${d.lines.map(r => {
            const st = schedStateFrom(r.result, schedLineStatus(r));
            const where = [r.asset, r.place].filter(Boolean).join(' · ');
            return `<button type="button" class="sched-dc-card${schedSelectedRowId === 'row-wrapper-' + r.id ? ' sel' : ''}" data-id="${r.id}" aria-label="Open ${schedEsc(schedLineRef(r))} ${schedEsc(r.activity)}">
              <span class="sched-dc-l1"><span class="sched-dc-time">${schedEsc(r.time || '')}</span><span class="sched-dc-act">${schedEsc(r.activity || r.asset || '')}</span>${schedBadgeHtml(st)}</span>
              ${where ? `<span class="sched-dc-l2">${schedEsc(where)}</span>` : ''}
              ${r.trade_partners ? `<span class="sched-dc-l3">${schedEsc(r.trade_partners)}</span>` : ''}
            </button>`;
        }).join('')}
      </section>`).join('')}
      ${lines.length > shown.length ? `<p class="lp-muted sched-dc-more">Showing the first ${shown.length} of ${lines.length} lines. Narrow the look-ahead, search or filters to see the rest.</p>` : ''}
    </div>` : '<div class="lp-empty">No lines in this period.</div>';
    box.onclick = e => { const b = e.target.closest('.sched-dc-card'); if (b) schedOpenLineById(b.dataset.id); };
}

// ---------- Switching ----------
function schedRenderAltView(view) {
    const alt = document.getElementById('sched-alt');
    const listParts = ['.lp-list-banner', '#schedule-view .frozen-bar', '#main-content-area'];
    const dayCards = view === 'list' && schedIsPhone();
    const isList = view === 'list' && !dayCards;
    listParts.forEach(sel => document.querySelectorAll(sel).forEach(el => { el.style.display = isList ? '' : 'none'; }));
    if (!alt) return;
    alt.hidden = isList;
    if (isList) { alt.innerHTML = ''; return; }
    if (dayCards) schedRenderDayCards(alt);
    else if (view === 'card') schedRenderCards(alt);
    else if (view === 'calendar') schedRenderCalendar(alt);
    else if (view === 'gantt') schedRenderGantt(alt);
}

// Keep the open alternative view current when data or filters change.
const _schedRefreshTopBase = schedRefreshTop;
schedRefreshTop = function () {
    _schedRefreshTopBase();
    if (schedView && (schedView !== 'list' || schedIsPhone())) schedRenderAltView(schedView);
};
// Turning a phone or resizing across the phone width swaps the List between
// the cards and the editable grid.
if (SCHED_PHONE_MQ && SCHED_PHONE_MQ.addEventListener) SCHED_PHONE_MQ.addEventListener('change', () => { if (schedView === 'list') schedRenderAltView('list'); });

// Search narrows the Cards, Calendar and Gantt views too.
window.addEventListener('load', () => {
    const q = document.getElementById('app-search-input');
    if (q) q.addEventListener('input', () => { if (schedView !== 'list' || schedIsPhone()) schedRenderAltView(schedView); });
    if (schedIsPhone()) schedRenderAltView(schedView || 'list');
});
