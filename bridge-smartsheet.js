// The Bridge <-> Smartsheet round trip (ARC-610).
//
// Import (bridge-edit.js, "Import"): rows pasted from Smartsheet keep the
// sheet's ID (its auto-number column) on every activity they become, and
// the pasted rows are recorded in launchpad_bridge_sheet_imports in sheet
// order (sync/bridge_smartsheet.sql).
//
// Export ("For Smartsheet"): an .xlsx to paste back into the same sheet.
// The sheet has dependencies on, so Start dates of rows with predecessors
// are Smartsheet's to calculate. The export therefore gives, for every row
// in sheet order, Duration and Predecessors (with lags worked out so
// Smartsheet lands on The Bridge's dates), and lists Start dates only for
// rows without predecessors. Decisions: product owner, 2026-12-03.
//   - One Smartsheet row with several assets: earliest start to latest
//     finish across all its activities.
//   - Rows The Bridge didn't import (no asset, summary rows) keep their
//     pasted values, so pasting over them changes nothing.
//   - FF and SF links are kept as they were; only FS and SS lags are set.

// ---------- Reading Smartsheet values ----------
// Durations: "3", "3d", "2w" (5 working days), "4h" (8-hour day).
function brSsDuration(raw) {
    const m = String(raw == null ? '' : raw).trim().toLowerCase().match(/^(-?\d+(?:\.\d+)?)\s*(d|days?|w|wks?|weeks?|h|hrs?|hours?)?$/);
    if (!m) return null;
    let n = parseFloat(m[1]);
    const u = (m[2] || 'd')[0];
    if (u === 'w') n *= 5; else if (u === 'h') n /= 8;
    return Math.round(n * 100) / 100;
}
// Predecessors: "5", "5FS +2d", "5SS", "7FF -1d", comma separated. Each
// number is a Smartsheet row number.
function brSsPreds(raw) {
    return String(raw == null ? '' : raw).replace(/"/g, '').split(/[,;]/).map(t => t.trim()).filter(Boolean).map(t => {
        const m = t.match(/^(\d+)\s*(FS|SS|FF|SF)?\s*(?:([+-])\s*(\d+(?:\.\d+)?)\s*([dwh])?)?$/i);
        if (!m) return null;
        let lag = m[4] ? parseFloat(m[4]) : 0;
        const u = (m[5] || 'd').toLowerCase();
        if (u === 'w') lag *= 5; else if (u === 'h') lag /= 8;
        if (m[3] === '-') lag = -lag;
        return { row: Number(m[1]), type: (m[2] || 'FS').toUpperCase(), lag: Math.round(lag), raw: t };
    }).filter(Boolean);
}
// Dates as Smartsheet copies them: 12/7/26, 12/07/2026, 2026-12-07, or text
// the browser understands. 7am local, as the rest of The Bridge uses.
function brSsDate(raw) {
    const s = String(raw == null ? '' : raw).trim();
    if (!s) return null;
    let y, mo, d;
    let m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/);
    if (m) { mo = +m[1]; d = +m[2]; y = m[3].length === 2 ? 2000 + +m[3] : +m[3]; }
    else if ((m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/))) { y = +m[1]; mo = +m[2]; d = +m[3]; }
    else { const t = new Date(s); if (isNaN(t)) return null; y = t.getFullYear(); mo = t.getMonth() + 1; d = t.getDate(); }
    const out = new Date(y, mo - 1, d, 7, 0, 0);
    return isNaN(out) ? null : out;
}
// Tab-separated (a spreadsheet copy) or comma-separated text into rows of
// cells. Quoted cells may hold tabs, commas and line breaks.
function brSsCells(text) {
    const delim = text.includes('\t') ? '\t' : ',';
    const rows = [];
    let row = [], cell = '', q = false;
    for (let i = 0; i < text.length; i++) {
        const c = text[i];
        if (q) {
            if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
            else if (c === '"') q = false;
            else cell += c;
        } else if (c === '"' && cell === '') q = true;
        else if (c === delim) { row.push(cell); cell = ''; }
        else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
        else if (c !== '\r') cell += c;
    }
    row.push(cell); rows.push(row);
    return rows;
}
// The whole paste: one entry per sheet row, numbered from the first row.
function brSsParsePaste(text, firstInput) {
    const raw = String(text || '');
    if (!raw.trim()) return { error: 'Paste the rows first.' };
    const lines = brSsCells(raw);
    while (lines.length && lines[lines.length - 1].every(c => !String(c).trim())) lines.pop();
    if (lines.length && /^\s*id\b/i.test(lines[0][0] || '') && lines[0].some(c => /activity|task/i.test(c))) lines.shift();
    if (!lines.length) return { error: 'Paste the rows first.' };
    let first = parseInt(firstInput, 10);
    if (!(first >= 1)) {
        // Not given: a plain-number ID on the first row is taken as its row
        // number (how this box was used before), otherwise row 1.
        const id0 = String(lines[0][0] || '').trim();
        first = /^\d+$/.test(id0) ? Number(id0) : 1;
    }
    const rows = lines.map((p, i) => {
        const c = k => String(p[k] == null ? '' : p[k]).trim();
        const preds = brSsPreds(c(3));
        const days = brSsDuration(c(4));
        const start = brSsDate(c(5));
        return {
            row: first + i, id: c(0), task: c(1),
            assets: c(2).split(/[,|]/).map(s => s.trim()).filter(Boolean),
            predsRaw: c(3), preds, predRows: preds.map(t => t.row),
            durationRaw: c(4), days: days && days > 0 ? days : 1,
            startRaw: c(5), startDate: start || new Date(new Date().setHours(7, 0, 0, 0)), startOk: !!start,
            assigned: c(6), notes: c(7)
        };
    });
    return { first, rows };
}

// ---------- Import record ----------
async function brSsSaveImport(el, sheet) {
    const key = window.LP_CONFIG && window.LP_CONFIG.projectKey;
    if (!el || !el._supabase || !key || !sheet) return false;
    const rows = sheet.rows.map(r => ({
        row: r.row, id: r.id, task: r.task, assets: r.assets,
        preds: r.predsRaw, duration: r.durationRaw, days: r.days,
        start: r.startRaw, startDay: r.startOk ? brIso(r.startDate.getTime()) : null
    }));
    try {
        const { error } = await el._supabase.from('launchpad_bridge_sheet_imports').insert({ project_key: key, first_row: sheet.first, rows });
        if (error) throw error;
        return true;
    } catch (e) {
        console.error('Could not record the Smartsheet import', e);
        brToast('Activities were added, but the Smartsheet row order wasn\'t saved, so "For Smartsheet" can\'t include them. Has sync/bridge_smartsheet.sql been run?', 8000);
        return false;
    }
}
// Every imported row by row number, the newest import winning.
async function brSsLoadImports(el) {
    const key = window.LP_CONFIG && window.LP_CONFIG.projectKey;
    const { data, error } = await el._supabase.from('launchpad_bridge_sheet_imports').select('rows, created_at').eq('project_key', key).order('created_at', { ascending: true });
    if (error) throw error;
    const byRow = new Map();
    (data || []).forEach(imp => (imp.rows || []).forEach(r => { if (r && Number.isFinite(Number(r.row))) byRow.set(Number(r.row), r); }));
    return byRow;
}

// ---------- Working out the export ----------
// el: the <bridge-view> element (items, Included Days); byRow: brSsLoadImports().
function brSsPlan(el, byRow) {
    const items = (el.DATA && el.DATA.items) || [];
    const byId = new Map(items.map(i => [String(i.id), i]));
    // An activity rescheduled from the Schedule is replaced by a new one;
    // the replacement stands in for its Smartsheet row.
    const ref = new Map();
    items.forEach(i => { if (i.sheet_ref) ref.set(String(i.id), String(i.sheet_ref)); });
    for (let pass = 0, grew = true; grew && pass < 50; pass++) {
        grew = false;
        items.forEach(i => {
            const r = ref.get(String(i.id));
            if (r && i.superseded_by && !ref.has(String(i.superseded_by))) { ref.set(String(i.superseded_by), r); grew = true; }
        });
    }
    const live = items.filter(i => !(i.superseded_by && byId.has(String(i.superseded_by))));

    const incl = d => el.isDayIncluded(d);
    const dayOf = ms => Math.floor(el.dayIndexForDate(new Date(ms)));
    const isoOf = d => brIso(el.dayIndexToMs(d));
    const wd = (a, b) => { // signed working days from a to b
        let n = 0;
        if (b > a) { for (let x = a + 1; x <= b; x++) if (incl(x)) n++; }
        else if (b < a) { for (let x = b + 1; x <= a; x++) if (incl(x)) n--; }
        return n;
    };
    const addWd = (d, n) => {
        let x = d;
        if (n > 0) { for (let g = 0; n > 0 && g < 3650; g++) { x++; if (incl(x)) n--; } }
        else if (n < 0) { for (let g = 0; n < 0 && g < 3650; g++) { x--; if (incl(x)) n++; } }
        return x;
    };

    // Each Smartsheet ID's span in The Bridge.
    const groups = new Map();
    live.forEach(i => {
        const r = ref.get(String(i.id));
        if (!r) return;
        // Activities start at 7am, so a one-day activity ends at 7am the
        // next day; count whole days from the start day instead.
        const s = dayOf(new Date(i.start_ts).getTime());
        const f = s + Math.max(0, Math.ceil((Number(i.duration_hours) || 24) / 24 - 1e-9) - 1);
        const g = groups.get(r) || { start: Infinity, finish: -Infinity, maxDays: 0, items: [] };
        g.start = Math.min(g.start, s); g.finish = Math.max(g.finish, f);
        g.maxDays = Math.max(g.maxDays, (Number(i.duration_hours) || 24) / 24);
        g.items.push(i);
        groups.set(r, g);
    });
    const rowOfId = new Map();
    byRow.forEach((r, n) => { if (r.id) rowOfId.set(String(r.id), n); });

    const round2 = n => Math.round(n * 100) / 100;
    const norm = s => String(s || '').replace(/\s+/g, '').toUpperCase();
    const fmtTok = t => (t.type === 'FS' && !t.lag) ? String(t.row)
        : `${t.row}${t.type}${t.lag ? (t.lag > 0 ? ' +' : ' -') + Math.abs(t.lag) + 'd' : ''}`;

    const paste = [], starts = [];
    const nums = [...byRow.keys()].sort((a, b) => a - b);
    let block = 0, prev = null;
    nums.forEach(n => {
        if (prev === null || n !== prev + 1) block++;
        prev = n;
        const r = byRow.get(n);
        const g = r.id ? groups.get(String(r.id)) : null;
        const out = { row: n, id: r.id || '', task: r.task || '', duration: r.duration || '', preds: r.preds || '', changed: '', block, note: '' };
        if (!g) {
            out.note = r.assets && r.assets.length && r.task ? 'No activities in The Bridge; left as it was' : 'Not in The Bridge; left as it was';
            paste.push(out);
            return;
        }
        const days = g.start === g.finish ? round2(Math.min(1, g.maxDays)) : (() => { let c = 0; for (let x = g.start; x <= g.finish; x++) if (incl(x)) c++; return c; })();
        out.duration = days;

        // Predecessor rows now linked in The Bridge.
        const own = new Set(g.items.map(i => String(i.id)));
        const bridgeRows = new Set();
        g.items.forEach(i => (i.predecessor_ids || []).forEach(pid => {
            if (own.has(String(pid))) return;
            const pr = ref.get(String(pid));
            if (pr && pr !== String(r.id) && rowOfId.has(pr)) bridgeRows.add(rowOfId.get(pr));
        }));
        // Start from the sheet's own links; drop links removed in The Bridge
        // (only between rows it imported), add ones made there.
        const orig = brSsPreds(r.preds);
        const importedRow = n2 => { const x = byRow.get(n2); return !!(x && x.id && groups.has(String(x.id))); };
        const toks = orig.filter(t => !importedRow(t.row) || bridgeRows.has(t.row)).map(t => Object.assign({}, t));
        bridgeRows.forEach(n2 => { if (!toks.some(t => t.row === n2)) toks.push({ row: n2, type: 'FS', lag: 0, added: true }); });

        const pg = t => { const x = byRow.get(t.row); return x && x.id ? groups.get(String(x.id)) : null; };
        const implied = t => { const p = pg(t); return t.type === 'FS' ? addWd(p.finish, 1 + t.lag) : addWd(p.start, t.lag); };
        const need = t => { const p = pg(t); return t.type === 'FS' ? wd(p.finish, g.start) - 1 : wd(p.start, g.start); };
        const drivers = toks.filter(t => (t.type === 'FS' || t.type === 'SS') && pg(t));
        const startIso = isoOf(g.start);
        const startMoved = startIso !== r.startDay;
        // A link to a row The Bridge didn't import (a summary row, say) may
        // be what sets this row's date; then only add lag if the row moved.
        const unknownDriver = toks.some(t => (t.type === 'FS' || t.type === 'SS') && !pg(t));
        drivers.forEach(t => { if (implied(t) > g.start) { t.lag = need(t); t.set = true; } });
        if (drivers.length && (startMoved || !unknownDriver)) {
            const top = drivers.reduce((a, b) => implied(b) > implied(a) ? b : a);
            if (implied(top) < g.start) { top.lag = need(top); top.set = true; }
        }
        out.preds = toks.map(t => (!t.added && !t.set ? t.raw : fmtTok(t))).join(', ');
        if (toks.some(t => t.type === 'FF' || t.type === 'SF')) out.note = 'FF/SF links kept as they were';

        const changes = [];
        if (Math.abs((Number(r.days) || 0) - days) > 0.01) changes.push('duration');
        if (norm(out.preds) !== norm(r.preds)) changes.push('predecessors');
        if (!toks.length) {
            if (startMoved) changes.push('start');
            starts.push({ row: n, id: r.id, task: r.task, start: startIso, changed: startMoved ? 'Yes' : '' });
        }
        out.changed = changes.length ? changes.join(', ') : '';
        paste.push(out);
    });

    const added = live.filter(i => !ref.has(String(i.id))).map(i => ({
        asset: i.asset_name || '', activity: i.activity_name || '',
        start: isoOf(dayOf(new Date(i.start_ts).getTime())),
        days: round2((Number(i.duration_hours) || 24) / 24), contractor: i.contractor_name || ''
    })).sort((a, b) => a.start.localeCompare(b.start));
    return { paste, starts, added, blocks: block };
}

// ---------- The file ----------
async function brSsExport() {
    const el = brEl();
    if (!el || !el.DATA || !el._supabase) { brToast('Open The Bridge first.'); return; }
    let byRow;
    try { byRow = await brSsLoadImports(el); }
    catch (e) { console.error('Could not load the Smartsheet imports', e); brToast('Couldn\'t load the Smartsheet import. Has sync/bridge_smartsheet.sql been run?', 6000); return; }
    if (!byRow.size) { brToast('Nothing imported from Smartsheet yet. Use Import with rows copied from the sheet first.', 6000); return; }
    const plan = brSsPlan(el, byRow);
    try { await loadScriptOnce('https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js'); }
    catch (e) { brToast('Couldn\'t load the spreadsheet library. Check your connection.', 5000); return; }
    const us = iso => { const [y, m, d] = iso.split('-').map(Number); return `${m}/${d}/${String(y).slice(2)}`; };
    const X = window.XLSX;
    const wb = X.utils.book_new();
    const sheet = (rows, widths) => { const ws = X.utils.aoa_to_sheet(rows); ws['!cols'] = widths.map(w => ({ wch: w })); return ws; };
    X.utils.book_append_sheet(wb, sheet([
        ['Row', 'ID', 'Task', 'Duration', 'Predecessors', 'Changed', 'Paste block', 'Note'],
        ...plan.paste.map(p => [p.row, p.id, p.task, p.duration, p.preds, p.changed, p.block, p.note])
    ], [6, 14, 34, 10, 26, 24, 11, 40]), 'Paste into Smartsheet');
    X.utils.book_append_sheet(wb, sheet([
        ['Row', 'ID', 'Task', 'Start', 'Changed'],
        ...plan.starts.map(s => [s.row, s.id, s.task, us(s.start), s.changed])
    ], [6, 14, 34, 10, 9]), 'Start dates');
    X.utils.book_append_sheet(wb, sheet([
        ['Asset', 'Activity', 'Start', 'Duration (days)', 'Contractor'],
        ...plan.added.map(a => [a.asset, a.activity, us(a.start), a.days, a.contractor])
    ], [20, 30, 10, 15, 24]), 'Added in LaunchPad');
    X.utils.book_append_sheet(wb, sheet([
        ['Putting The Bridge\'s dates back into Smartsheet'],
        [''],
        ['1. Open the Smartsheet you imported from. Clear any filters, expand every row, and don\'t re-sort it.'],
        ['2. On "Paste into Smartsheet", check that the Row and ID columns match the sheet\'s row numbers and IDs.'],
        ['3. Copy the Duration cells and paste them over the Duration column, starting at the first row listed. Do the same with Predecessors.'],
        ['   If "Paste block" has more than one number, paste each block separately at its own first row.'],
        ['4. On "Start dates", set each listed row\'s Start in Smartsheet (only rows with no predecessors; Smartsheet works out the rest).'],
        ['5. Rows on "Added in LaunchPad" were created in The Bridge and have no Smartsheet row; add them by hand if they belong in the sheet.'],
        [''],
        ['Lags are in working days from LaunchPad\'s Included Days and Blackout Dates. If Smartsheet\'s working days differ, some dates can land a day apart.'],
        ['A row with several assets covers its earliest start to its latest finish in The Bridge.']
    ], [120]), 'How to use');
    const key = (window.LP_CONFIG && window.LP_CONFIG.projectKey) || 'project';
    X.writeFile(wb, `launchpad-${key}-bridge-for-smartsheet-${brIso(Date.now())}.xlsx`);
    const changed = plan.paste.filter(p => p.changed).length;
    brToast(`Exported ${plan.paste.length} Smartsheet row${plan.paste.length === 1 ? '' : 's'}: ${changed} changed, ${plan.starts.length} start date${plan.starts.length === 1 ? '' : 's'} to set${plan.added.length ? `, ${plan.added.length} added in LaunchPad` : ''}.`, 6000);
}

// "For Smartsheet" next to Export on The Bridge's page band.
if (typeof schedBandActions === 'function') {
    const _brSsBand = schedBandActions;
    schedBandActions = function (viewType) {
        _brSsBand(viewType);
        if (viewType !== 'bridge') return;
        const box = document.getElementById('page-band-actions');
        if (!box || box.querySelector('[data-br-ss]')) return;
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'btn btn-outline';
        b.dataset.brSs = '1';
        b.title = 'Duration, Predecessors and Start dates to paste back into the Smartsheet you imported from';
        b.innerHTML = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M8 2v8M4.5 6.5 8 10l3.5-3.5M3 13h10" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>For Smartsheet';
        b.onclick = brSsExport;
        const exp = box.querySelector('[onclick="brExport()"]');
        if (exp && exp.nextSibling) box.insertBefore(b, exp.nextSibling); else box.appendChild(b);
    };
}
