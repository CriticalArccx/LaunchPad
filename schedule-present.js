// Schedule presentation mode (ArcLab redesign, ARC-532, stage 6): the
// canvas's full-screen wall display. Day or week, previous/next/Today, a
// light or dark screen, five big numbers, and a large-type table of the
// lines. Cells stay editable as on the canvas: each one opens LaunchPad's
// own cell menu (or text box) for the real list cell, so saving, history
// and the reschedule prompt work exactly as in the list.

const schedPres = { on: false, scope: 'day', day: null, dark: false };

function schedPresentOpen() {
    schedPres.on = true;
    schedPres.day = schedDayKey(new Date());
    let el = document.getElementById('sched-pres');
    if (!el) {
        el = document.createElement('section');
        el.id = 'sched-pres';
        el.className = 'pres lp-ds';
        el.setAttribute('role', 'dialog');
        el.setAttribute('aria-label', 'Schedule presentation');
        document.body.appendChild(el);
        el.addEventListener('click', schedPresClick);
        el.addEventListener('change', schedPresTextChange);
        document.addEventListener('keydown', e => { if (schedPres.on && e.key === 'Escape' && !schedPresMenuOpen()) schedPresentClose(); });
        // Re-draw after any cell change (single menus fire change; the multi
        // menu writes data-selected).
        document.addEventListener('change', e => { if (schedPres.on && e.target.closest && e.target.closest('#main-content-area')) setTimeout(schedPresRender, 50); }, true);
        const area = document.getElementById('main-content-area');
        if (area && window.MutationObserver) new MutationObserver(() => { if (schedPres.on) schedPresRenderSoon(); })
            .observe(area, { subtree: true, attributes: true, attributeFilter: ['data-selected'] });
    }
    el.hidden = false;
    document.documentElement.style.overflow = 'hidden';
    schedPresRender();
}

function schedPresentClose() {
    schedPres.on = false;
    const el = document.getElementById('sched-pres');
    if (el) el.hidden = true;
    document.documentElement.style.overflow = '';
}

function schedPresMenuOpen() {
    return ['single-select-menu', 'multi-select-menu'].some(id => { const m = document.getElementById(id); return m && m.style.display === 'flex'; });
}

let _schedPresTimer = null;
function schedPresRenderSoon() { clearTimeout(_schedPresTimer); _schedPresTimer = setTimeout(schedPresRender, 80); }

function schedPresRange() {
    const d = new Date(schedPres.day + 'T00:00:00');
    if (schedPres.scope === 'day') return { from: schedPres.day, to: schedPres.day, start: d };
    const start = new Date(d); start.setDate(d.getDate() - ((d.getDay() + 6) % 7)); // Monday
    const end = new Date(start); end.setDate(start.getDate() + 6);
    return { from: schedDayKey(start), to: schedDayKey(end), start };
}

function schedPresLongDate(key) {
    return new Date(key + 'T00:00:00').toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
}

const SCHED_PRES_BASE = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
// The project's own column names, without its hidden columns.
function schedPresCols() { return SCHED_PRES_BASE.filter(id => !schedColHidden(id)).map(id => [id, schedColName(id)]); }

function schedPresRender() {
    const el = document.getElementById('sched-pres');
    if (!el || !schedPres.on) return;
    const rng = schedPresRange();
    const data = (typeof __lastScheduleData !== 'undefined' && Array.isArray(__lastScheduleData)) ? __lastScheduleData : [];
    const all = data.filter(r => schedIsRealLine(r) && (!r.line_status || r.line_status === 'live') && r.day_label >= rng.from && r.day_label <= rng.to)
        .sort((a, b) => String(a.day_label).localeCompare(String(b.day_label)) || schedTimeKey(a.time) - schedTimeKey(b.time));
    const ready = r => (typeof schedReadinessForLine === 'function') ? schedReadinessForLine(r) : null;
    const st = r => schedStateFrom(r.result, schedLineStatus(r));
    const cnt = f => all.filter(f).length;
    const anyReadiness = typeof schedLineIsReady === 'function' && schedReady.loaded;
    const kpis = [
        ['Lines', all.length, 'info'],
        ['Ready', anyReadiness ? cnt(r => schedLineIsReady(ready(r)) && st(r) !== 'success') : '—', 'ok'],
        ['With open items', anyReadiness ? cnt(r => { const x = ready(r); return x && x.items && x.items.length && st(r) !== 'success'; }) : '—', 'bad'],
        ['In progress', cnt(r => st(r) === 'inProgress'), 'warn'],
        // Complete: done on the line, or marked Complete by the rules (ARC-678).
        ['Complete', cnt(r => st(r) === 'success' || (anyReadiness && typeof schedLineIsComplete === 'function' && schedLineIsComplete(ready(r)))), 'ok']
    ];
    const heading = schedPres.scope === 'day'
        ? 'Schedule · ' + schedPresLongDate(rng.from)
        : 'Schedule · week of ' + schedPresLongDate(rng.from);
    const days = [...new Set(all.map(r => r.day_label))];
    const cell = (r, col) => {
        const row = document.getElementById(`row-wrapper-${r.id}`);
        const listEl = row && row.querySelector(`[data-col-index="${col}"]`);
        let val = row ? schedCellValue(row, col) : String({ 1: r.time, 2: r.place, 3: r.activity, 4: r.asset, 6: r.trade_partners, 7: r.result, 8: r.notes, 9: r.duration, 10: r.loto, 11: r.people }[col] || '');
        if (col === 11 && typeof lpPeopleText === 'function') val = lpPeopleText(val); // names (ARC-695)
        if (col === 5) {
            const s = st(r);
            const x = ready(r);
            return `<div role="cell" class="ed-cell"><div class="pr-status"><span class="pr-chip s-${s}">${SCHED_STATE_LABELS[s]}</span>` +
                (x && x.ready ? '<span class="pr-ready">Ready</span>' : '') +
                (x && x.items && x.items.length ? `<ul class="pr-open">${x.items.map(i => `<li>${schedEsc(i)}</li>`).join('')}</ul>` : '') + '</div></div>';
        }
        if (!listEl) return `<div role="cell" class="ed-cell"><span class="pr-text">${schedEsc(val) || '—'}</span></div>`;
        if (col === 8) {
            return `<div role="cell" class="ed-cell"><textarea class="ed-input" rows="2" aria-label="Notes" data-row="${r.id}" data-col="8">${schedEsc(val)}</textarea></div>`;
        }
        return `<div role="cell" class="ed-cell"><button type="button" class="dd-btn${val ? '' : ' empty'}" data-row="${r.id}" data-col="${col}" aria-haspopup="listbox" aria-label="${SCHED_COL_NAMES[col]}: ${schedEsc(val || 'not set')}"><span class="dd-val">${schedEsc(val || 'Select…')}</span><svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true"><path d="m3 4.5 3 3 3-3" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg></button></div>`;
    };
    const rowsHtml = days.map(day => {
        const rs = all.filter(r => r.day_label === day);
        return (schedPres.scope === 'week' ? `<div class="pr-day" role="row"><span role="cell">${schedEsc(schedPresLongDate(day))}</span><span class="pr-daycount">${rs.length} line${rs.length === 1 ? '' : 's'}</span></div>` : '') +
            rs.map(r => `<div class="pr-row" role="row">${schedPresCols().map(c => cell(r, c[0])).join('')}</div>`).join('');
    }).join('');
    const now = new Date();
    el.className = 'pres lp-ds' + (schedPres.dark ? ' pr-dark' : '');
    el.innerHTML = `
      <header class="pr-top">
        <div class="pr-title"><span class="pr-brand">LaunchPad · ${schedEsc((window.LP_CONFIG && LP_CONFIG.projectKey) || '')}</span><h1>${schedEsc(heading)}</h1></div>
        <div class="pr-ctl">
          <div class="pr-seg" role="group" aria-label="Range">
            <button type="button" class="${schedPres.scope === 'day' ? 'on' : ''}" aria-pressed="${schedPres.scope === 'day'}" data-act="day">Day</button>
            <button type="button" class="${schedPres.scope === 'week' ? 'on' : ''}" aria-pressed="${schedPres.scope === 'week'}" data-act="week">Week</button>
          </div>
          <button type="button" class="pr-btn" data-act="prev" aria-label="${schedPres.scope === 'day' ? 'Previous day' : 'Previous week'}"><svg width="20" height="20" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="m10 3-5 5 5 5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
          <button type="button" class="pr-btn" data-act="next" aria-label="${schedPres.scope === 'day' ? 'Next day' : 'Next week'}"><svg width="20" height="20" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="m6 3 5 5-5 5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
          <button type="button" class="pr-btn wide" data-act="today">Today</button>
          <button type="button" class="pr-btn wide" data-act="theme">${schedPres.dark ? 'Light screen' : 'Dark screen'}</button>
          <button type="button" class="pr-btn wide exit" data-act="exit">Exit</button>
        </div>
      </header>
      <div class="pr-kpis">${kpis.map(k => `<div class="pr-kpi ${k[2]}"><span class="pr-kv">${k[1]}</span><span class="pr-kl">${k[0]}</span></div>`).join('')}</div>
      <div class="pr-scroll"><div class="pr-table" role="table" aria-label="Schedule lines">
        <div class="pr-row pr-head" role="row">${schedPresCols().map(c => `<span role="columnheader">${schedEsc(c[1])}</span>`).join('')}</div>
        ${rowsHtml || `<div class="pr-empty">No schedule lines for this ${schedPres.scope}.</div>`}
      </div></div>
      <footer class="pr-foot"><span>As of ${schedEsc(now.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }))} · changes save as you make them</span><span class="pr-pages">${all.length} line${all.length === 1 ? '' : 's'}</span></footer>`;
}

function schedPresClick(e) {
    const act = e.target.closest('[data-act]');
    if (act) {
        const a = act.dataset.act;
        const step = schedPres.scope === 'day' ? 1 : 7;
        const d = new Date(schedPres.day + 'T00:00:00');
        if (a === 'day' || a === 'week') schedPres.scope = a;
        else if (a === 'prev') { d.setDate(d.getDate() - step); schedPres.day = schedDayKey(d); }
        else if (a === 'next') { d.setDate(d.getDate() + step); schedPres.day = schedDayKey(d); }
        else if (a === 'today') schedPres.day = schedDayKey(new Date());
        else if (a === 'theme') schedPres.dark = !schedPres.dark;
        else if (a === 'exit') { schedPresentClose(); return; }
        schedPresRender();
        return;
    }
    const btn = e.target.closest('.dd-btn[data-row]');
    if (!btn) return;
    const row = document.getElementById(`row-wrapper-${btn.dataset.row}`);
    const col = Number(btn.dataset.col);
    const cellEl = row && row.querySelector(`[data-col-index="${col}"]`);
    if (!cellEl) return;
    const place = () => {
        const menu = document.getElementById(col === 6 || col === 11 ? 'multi-select-menu' : 'single-select-menu');
        if (!menu) return;
        const r = btn.getBoundingClientRect();
        menu.style.zIndex = '3200';
        menu.style.top = `${Math.min(r.bottom + 4, window.innerHeight - 340) + window.scrollY}px`;
        menu.style.left = `${Math.min(r.left, window.innerWidth - 300) + window.scrollX}px`;
    };
    if (col === 6 || col === 11) {
        Promise.resolve(openMultiSelectMenu(cellEl, btn.dataset.row, row.getAttribute('data-date'))).then(place);
    } else {
        openSearchableSingleSelect(cellEl, col);
        place();
    }
}

// Notes typed in the presentation go into the list's Notes cell and are
// saved by its own blur handler.
function schedPresTextChange(e) {
    const ta = e.target.closest('textarea[data-row]');
    if (!ta) return;
    const row = document.getElementById(`row-wrapper-${ta.dataset.row}`);
    const listTa = row && row.querySelector('textarea[data-col-index="8"]');
    if (!listTa) return;
    listTa.value = ta.value;
    if (typeof listTa.onblur === 'function') listTa.onblur();
}
