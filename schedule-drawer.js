// Schedule line side panel (ArcLab redesign, ARC-532, stage 4).
// Opens when a line is clicked (schedPickRow() in schedule-ui.js calls
// schedOpenLine). Everything shown is read from the line's own cells, so it
// always matches the list; edits still happen in the list's cells.
//
// Sections, as the canvas's line drawer: header band (line, activity,
// status), details grid, open items (filled in by the readiness rules,
// schedule-readiness.js), asset box with "View asset", notes, activity
// history (from the project's edit_history table, read-only), and the
// "Mark complete" / "Open in The Bridge" actions.

const SCHED_COL_NAMES = {
    1: 'Time', 2: 'Place', 3: 'Activity', 4: 'Asset', 5: 'Status', 6: 'Trade partners',
    7: 'Result', 8: 'Notes', 9: 'Duration', 10: 'LOTO', 11: 'People'
};

let schedDrawerRowId = null;

function schedCellValue(row, col) {
    const el = row.querySelector(`[data-col-index="${col}"]`);
    if (!el) return '';
    if (col === 6 || col === 11) return el.getAttribute('data-selected') || '';
    if (el.tagName === 'SELECT' || el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') return el.value || '';
    return el.textContent || '';
}

function schedRowNumericId(row) {
    return String(row.id || '').replace('row-wrapper-', '');
}

function schedFmtLineDate(iso) {
    if (!iso) return '';
    const d = new Date(iso + 'T00:00:00');
    return isNaN(d) ? iso : d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
}

function schedEnsureDrawer() {
    let el = document.getElementById('sched-drawer');
    if (el) return el;
    el = document.createElement('aside');
    el.id = 'sched-drawer';
    el.className = 'drawer lp-ds';
    el.setAttribute('aria-label', 'Details');
    el.hidden = true;
    document.body.appendChild(el);
    document.addEventListener('keydown', e => {
        if (e.key === 'Escape' && !el.hidden) schedCloseDrawer();
    });
    return el;
}

function schedCloseDrawer() {
    const el = document.getElementById('sched-drawer');
    if (el) el.hidden = true;
    schedDrawerRowId = null;
    document.querySelectorAll('#main-content-area .cell-row.lp-sel').forEach(r => r.classList.remove('lp-sel'));
}

const SCHED_ICON_X = '<svg width="18" height="18" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>';

function schedOpenLine(row) {
    const el = schedEnsureDrawer();
    schedDrawerRowId = row.id;
    const id = schedRowNumericId(row);
    const date = row.getAttribute('data-date') || '';
    const v = c => schedCellValue(row, c);
    const state = schedRowState(row);
    const activity = v(3) || 'Schedule line';
    const asset = v(4);
    const fields = [
        ['Date', schedFmtLineDate(date)], ['Time', v(1)], ['Place', v(2)], ['Asset', asset],
        ['Trade partners', v(6)], ['Result', v(7)], ['Duration', v(9)], ['LOTO', v(10)]
    ];
    if (row.querySelector('[data-col-index="11"]')) fields.push(['People', v(11)]);
    const lineRef = `${schedFmtDate(new Date(date + 'T00:00:00'))} · line ${row.getAttribute('data-row-index') || ''}`.trim();
    const notes = v(8).trim();
    const done = state === 'success';
    const passOpt = ((window.dropdownData && window.dropdownData.col7) || []).find(o => /^(pass|passed|complete|completed)\b/i.test(o));

    el.innerHTML = `
      <div class="al-card lp-drawer-card">
        <div class="lp-drawer-top">
          <span class="lbl">Schedule line</span>
          <button type="button" class="icon-btn" aria-label="Close details" onclick="schedCloseDrawer()">${SCHED_ICON_X}</button>
        </div>
        <div class="detail-band">
          <span class="lp-drawer-ref">${schedEsc(lineRef)}</span>
          <h2>${schedEsc(activity)}</h2>
          <div class="lp-drawer-badge"></div>
          <div class="lp-drawer-bullets"></div>
        </div>
        <dl class="lp-drawer-fields">
          ${fields.map(([k, val]) => `<div><dt>${schedEsc(k)}</dt><dd>${val ? schedEsc(val) : '<span class="lp-muted">—</span>'}</dd></div>`).join('')}
        </dl>
        <section class="lp-drawer-open" aria-label="Open items" hidden></section>
        ${asset ? `<div class="lp-drawer-asset"><span class="lp-drawer-asset-t"><span class="lbl">Asset</span><span class="lp-drawer-asset-tag">${schedEsc(asset)}</span></span>
          <button type="button" class="btn btn-secondary" style="min-height: 36px;" onclick="schedViewAsset('${schedEsc(asset).replace(/'/g, '&#39;')}')">View asset</button></div>` : ''}
        ${notes ? `<div class="lp-drawer-sec"><span class="lbl">Notes</span><p>${schedEsc(notes)}</p></div>` : ''}
        <div class="lp-drawer-sec lp-drawer-history"><span class="lbl">Activity</span><span class="lp-muted">Loading…</span></div>
        <div class="lp-drawer-actions">
          ${!done && passOpt ? `<button type="button" class="btn btn-primary" onclick="schedMarkComplete()">Mark complete</button>` : ''}
          <button type="button" class="btn btn-secondary" onclick="schedOpenInBridge()">Open in The Bridge</button>
        </div>
      </div>`;

    // Status badge (design system component).
    const badgeSlot = el.querySelector('.lp-drawer-badge');
    if (window.ArcLab && ArcLab.createStatusBadge) {
        badgeSlot.appendChild(ArcLab.createStatusBadge(state, { label: SCHED_STATE_LABELS[state] }));
    } else {
        badgeSlot.textContent = SCHED_STATE_LABELS[state];
    }

    // Open items for this activity (readiness rules), when they're loaded.
    if (typeof schedReadinessForRow === 'function') schedRenderDrawerOpenItems(el, row);

    el.hidden = false;
    el.scrollTop = 0;
    schedLoadLineHistory(el, id);
}

async function schedLoadLineHistory(el, id) {
    const box = el.querySelector('.lp-drawer-history');
    if (!box) return;
    let rows = [];
    try {
        if (typeof _supabase !== 'undefined' && window.LP_CONFIG && window.LP_CONFIG.tablePrefix) {
            const { data, error } = await _supabase.from(T('edit_history')).select('col_index, old_value, new_value, changed_by, changed_at')
                .eq('row_id', Number(id)).order('changed_at', { ascending: false }).limit(20);
            if (!error && data) rows = data;
        }
    } catch (e) { /* shown as "No changes recorded" */ }
    if (schedDrawerRowId !== `row-wrapper-${id}`) return; // another line was opened meanwhile
    const who = email => {
        const e = String(email || '').toLowerCase();
        return (window.lpNames && window.lpNames[e]) || email || 'Someone';
    };
    box.innerHTML = '<span class="lbl">Activity</span>' + (rows.length ? rows.map(h => {
        const col = SCHED_COL_NAMES[h.col_index] || 'Line';
        const text = h.new_value ? `${col} set to ${h.new_value}` : `${col} cleared`;
        const when = h.changed_at ? new Date(h.changed_at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
        return `<div class="lp-hist"><span>${schedEsc(text)}</span><span class="lp-muted">${schedEsc(who(h.changed_by))} · ${schedEsc(when)}</span></div>`;
    }).join('') : '<span class="lp-muted">No changes recorded for this line yet.</span>');
}

// "Mark complete": sets the line's Result to the project's Pass option
// through the cell itself, so the normal save, history and reschedule rules
// all run.
function schedMarkComplete() {
    const row = schedDrawerRowId && document.getElementById(schedDrawerRowId);
    if (!row) return;
    const sel = row.querySelector('select[data-col-index="7"]');
    const passOpt = ((window.dropdownData && window.dropdownData.col7) || []).find(o => /^(pass|passed|complete|completed)\b/i.test(o));
    if (!sel || !passOpt) return;
    if (!Array.from(sel.options).some(o => o.value === passOpt)) sel.add(new Option(passOpt, passOpt));
    sel.value = passOpt;
    sel.dispatchEvent(new Event('change'));
    setTimeout(() => { autoCleanUI(); schedOpenLine(row); }, 0);
}

function schedOpenInBridge() {
    const nav = document.querySelector('#sidebar .nav-item[onclick*="bridge"]');
    schedCloseDrawer();
    if (nav) nav.click();
}

// "View asset" opens the asset panel (schedule-readiness.js) when the
// project's CxAlloy data is available.
function schedViewAsset(tag) {
    if (typeof schedOpenAssetPanel === 'function') schedOpenAssetPanel(tag);
}

// Close the panel when the list is rebuilt under it (look-ahead switch etc.).
window.addEventListener('load', () => {
    const area = document.getElementById('main-content-area');
    if (!area || !window.MutationObserver) return;
    new MutationObserver(() => {
        if (schedDrawerRowId && !document.getElementById(schedDrawerRowId)) schedCloseDrawer();
    }).observe(area, { childList: true });
});
