// The Bridge <-> Smartsheet round trip (ARC-610).
//
// Import (bridge-edit.js, "Import"): rows pasted from Smartsheet keep the
// sheet's ID on every activity they become (durations come from Start and
// Finish dates), and
// the pasted rows are recorded in launchpad_bridge_sheet_imports in sheet
// order (sync/bridge_smartsheet.sql).
//
// Export (Export, then For Smartsheet): an .xlsx to paste back into the same sheet.
// The sheet has dependencies on, so Start dates of rows with predecessors
// are Smartsheet's to calculate. The export therefore gives, for every row
// in sheet order, Duration and Predecessors (lags adjusted so
// Smartsheet lands on The Bridge's dates), and lists Start dates only for
// rows without predecessors. Decisions: product owner, 2026-12-03.
//   - One Smartsheet row with several assets: earliest start to latest
//     finish across all its activities.
//   - Rows The Bridge didn't import (no asset, summary rows) keep their
//     pasted values, so pasting over them changes nothing.
//   - Lags (FS, SS, FF and SF) change only by how far The Bridge moved
//     each end of the link, so links it didn't move keep their text.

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
// Columns, found by the pasted header row when there is one. Without a
// header, the layout of the project's schedule sheet (product owner,
// 2026-12-04): ID, WBS Code, Activity, Asset, Notes, Predecessors, Start
// Date, Finish Date, Duration, Assigned To.
const BR_SS_DEFAULT_COLS = { id: 0, wbs: 1, task: 2, asset: 3, notes: 4, preds: 5, start: 6, finish: 7, duration: 8, assigned: 9 };
const BR_SS_HEADERS = [
    ['id', /^(row\s*)?id$/], ['wbs', /^wbs/], ['task', /^(activity|task|task name)$/], ['asset', /^assets?$/],
    ['notes', /^(notes?|description|comments?)$/], ['preds', /^predecessors?$/], ['start', /^start/],
    ['finish', /^(finish|end)/], ['duration', /^duration/], ['assigned', /^(assigned|contractor|owner)/]
];
function brSsHeaderCols(cells) {
    const norm = cells.map(c => String(c || '').trim().toLowerCase());
    if (!norm.some(c => /^(row\s*)?id$/.test(c)) || !norm.some(c => /^(activity|task)/.test(c))) return null;
    const cols = {};
    BR_SS_HEADERS.forEach(([k, re]) => { const i = norm.findIndex(c => re.test(c)); if (i >= 0) cols[k] = i; });
    return cols;
}
// Working days from start to finish, both included, on The Bridge's own
// Included Days and Blackout Dates (Monday to Friday until it's loaded).
function brSsIncluded(d) {
    const el = typeof brEl === 'function' ? brEl() : null;
    return el && typeof el.isDayIncluded === 'function' && typeof el.dayIndexForDate === 'function'
        ? el.isDayIncluded(Math.floor(el.dayIndexForDate(d))) : d.getDay() !== 0 && d.getDay() !== 6;
}
function brSsWorkingDays(start, finish) {
    let n = 0;
    for (let d = new Date(start), g = 0; d <= finish && g < 3660; d.setDate(d.getDate() + 1), g++) if (brSsIncluded(d)) n++;
    return Math.max(1, n);
}
// The finish date of an activity that starts on start and runs days
// working days (part of a day counts as a day). 7am, like start.
function brSsFinishFrom(start, days) {
    const want = Math.max(1, Math.ceil((Number(days) || 1) - 1e-9));
    const d = new Date(start); d.setHours(7, 0, 0, 0);
    let n = 0, last = new Date(d);
    for (let g = 0; g < 3660; g++, d.setDate(d.getDate() + 1)) {
        if (!brSsIncluded(d)) continue;
        last = new Date(d);
        if (++n >= want) break;
    }
    return last;
}
// The whole paste: one entry per sheet line, in sheet order.
//  - row: the number Predecessors refer to. When every ID is a plain number
//    (the sheet's IDs skip numbers, and links point at them), it's the ID.
//    Otherwise (IDs such as MSA-0101) it's Smartsheet's row number, counted
//    from firstInput (default 1), blank lines included.
//  - days: from Start and Finish (product owner, 2026-12-04). A one-day row
//    whose Duration is under a day (0.5d) keeps it. No Finish: Duration.
function brSsParsePaste(text, firstInput) {
    const raw = String(text || '');
    if (!raw.trim()) return { error: 'Paste the rows first.' };
    const lines = brSsCells(raw);
    while (lines.length && lines[lines.length - 1].every(c => !String(c).trim())) lines.pop();
    const head = lines.length ? brSsHeaderCols(lines[0]) : null;
    if (head) lines.shift();
    if (!lines.length) return { error: 'Paste the rows first.' };
    const cols = head || BR_SS_DEFAULT_COLS;
    const ids = lines.map(p => String(p[cols.id] == null ? '' : p[cols.id]).trim()).filter(Boolean);
    const numericIds = ids.length > 0 && ids.every(x => /^\d+$/.test(x));
    let first = parseInt(firstInput, 10);
    if (!(first >= 1)) first = 1;
    const rows = lines.map((p, i) => {
        const c = k => cols[k] === undefined ? '' : String(p[cols[k]] == null ? '' : p[cols[k]]).trim();
        const preds = brSsPreds(c('preds'));
        const start = brSsDate(c('start'));
        const finish = brSsDate(c('finish'));
        const dur = brSsDuration(c('duration'));
        let days;
        if (start && finish && finish >= start) {
            days = brSsWorkingDays(start, finish);
            if (days === 1 && dur && dur > 0 && dur < 1) days = dur;
        } else days = dur && dur > 0 ? dur : 1;
        return {
            line: i, row: numericIds ? (c('id') ? Number(c('id')) : null) : first + i,
            id: c('id'), wbs: c('wbs'), task: c('task'),
            assets: c('asset').split(/[,|]/).map(s => s.trim()).filter(Boolean),
            predsRaw: c('preds'), preds, predRows: preds.map(t => t.row),
            durationRaw: c('duration'), days,
            startRaw: c('start'), startDate: start || new Date(new Date().setHours(7, 0, 0, 0)), startOk: !!start,
            finishRaw: c('finish'), finishOk: !!finish, finishDate: finish,
            assigned: c('assigned'), notes: c('notes')
        };
    });
    return { first, numericIds, header: !!head, rows };
}

// ---------- Import record ----------
async function brSsSaveImport(el, sheet) {
    const key = window.LP_CONFIG && window.LP_CONFIG.projectKey;
    if (!el || !el._supabase || !key || !sheet) return false;
    const rows = sheet.rows.map(r => ({
        row: r.row, line: r.line, id: r.id, wbs: r.wbs, task: r.task, assets: r.assets,
        preds: r.predsRaw, duration: r.durationRaw, days: r.days,
        start: r.startRaw, startDay: r.startOk ? brIso(r.startDate.getTime()) : null, finish: r.finishRaw
    }));
    try {
        const { error } = await el._supabase.from('launchpad_bridge_sheet_imports').insert({ project_key: key, first_row: sheet.first, rows });
        if (error) throw error;
        return true;
    } catch (e) {
        console.error('Could not record the Smartsheet import', e);
        brToast('Activities were added, but the Smartsheet row order wasn\'t saved, so the For Smartsheet export can\'t include them. Has sync/bridge_smartsheet.sql been run?', 8000);
        return false;
    }
}
// Every imported row by row number, the newest import winning.
async function brSsLoadImports(el) {
    const key = window.LP_CONFIG && window.LP_CONFIG.projectKey;
    const { data, error } = await el._supabase.from('launchpad_bridge_sheet_imports').select('rows, created_at').eq('project_key', key).order('created_at', { ascending: true });
    if (error) throw error;
    const byRow = new Map();
    (data || []).forEach((imp, k) => (imp.rows || []).forEach((r, j) => {
        if (r && r.row !== null && r.row !== '' && Number.isFinite(Number(r.row))) byRow.set(Number(r.row), Object.assign({ imp: k, line: Number.isFinite(r.line) ? r.line : j }, r));
    }));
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
    // Sheet order: by import, then line. A new paste block starts wherever
    // the next row isn't the next line of the same paste.
    const nums = [...byRow.keys()].sort((a, b) => { const x = byRow.get(a), y = byRow.get(b); return (x.imp - y.imp) || (x.line - y.line) || (a - b); });
    let block = 0, prev = null;
    nums.forEach(n => {
        const r = byRow.get(n);
        if (prev === null || r.imp !== prev.imp || r.line !== prev.line + 1) block++;
        prev = r;
        const g = r.id ? groups.get(String(r.id)) : null;
        const out = { row: n, id: r.id || '', wbs: r.wbs || '', task: r.task || '', start: r.start || '', finish: r.finish || '', duration: r.duration || r.days || '', preds: r.preds || '', changed: '', block, note: '' };
        if (!g) {
            out.note = r.assets && r.assets.length && r.task ? 'No activities in The Bridge; left as it was' : 'Not in The Bridge; left as it was';
            paste.push(out);
            return;
        }
        const days = g.start === g.finish ? round2(Math.min(1, g.maxDays)) : (() => { let c = 0; for (let x = g.start; x <= g.finish; x++) if (incl(x)) c++; return c; })();
        out.duration = days;
        const us = iso => { const [y, m, d] = iso.split('-').map(Number); return `${String(m).padStart(2, '0')}/${String(d).padStart(2, '0')}/${String(y).slice(2)}`; };
        out.start = us(isoOf(g.start));
        out.finish = us(isoOf(g.finish));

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
        const startIso = isoOf(g.start);
        const startMoved = startIso !== r.startDay;
        // The sheet's own links already give its dates, including half-day
        // tasks and 0-day deliveries that share a day with what follows.
        // So a link's lag only changes by how far The Bridge moved its two
        // ends, in working days: the start (FS, SS) or finish (FF, SF) of
        // this row, against the finish (FS, FF) or start (SS, SF) of its
        // predecessor. Links that didn't move keep their text. A row The
        // Bridge didn't import (a summary row) counts as not moved.
        const shift = (rr, gg) => {
            if (!rr || !gg) return { start: 0, finish: 0 };
            const s0 = rr.startDay ? dayOf(new Date(rr.startDay + 'T07:00').getTime()) : null;
            const f = brSsDate(rr.finish);
            const f0 = f ? dayOf(f.getTime()) : s0 === null ? null : addWd(s0, Math.max(0, Math.ceil((Number(rr.days) || 1) - 1e-9) - 1));
            return { start: s0 === null ? 0 : wd(s0, gg.start), finish: f0 === null ? 0 : wd(f0, gg.finish) };
        };
        const mine = shift(r, g);
        toks.forEach(t => {
            if (t.added) {
                // A link made in The Bridge: FS, with lag only if it has a gap.
                const p = pg(t);
                const gap = p ? wd(p.finish, g.start) - 1 : 0;
                if (gap > 0) t.lag = gap;
                return;
            }
            const theirs = shift(byRow.get(t.row), pg(t));
            const delta = (t.type === 'FS' || t.type === 'SS' ? mine.start : mine.finish) - (t.type === 'FS' || t.type === 'FF' ? theirs.finish : theirs.start);
            if (delta) { t.lag += delta; t.set = true; }
        });
        out.preds = toks.map(t => (!t.added && !t.set ? t.raw : fmtTok(t))).join(', ');

        const changes = [];
        if (Math.abs((Number(r.days) || 0) - days) > 0.01) changes.push('duration');
        // Unchanged: the sheet's own text (a delivery's 0 stays 0).
        else if (r.duration) out.duration = r.duration;
        if (!mine.start && r.start) out.start = r.start;
        if (!mine.finish && r.finish) out.finish = r.finish;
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
// Returns the message the Export panel shows.
async function brSsExport() {
    const el = brEl();
    if (!el || !el.DATA || !el._supabase) return 'Open The Bridge first.';
    let byRow;
    try { byRow = await brSsLoadImports(el); }
    catch (e) { console.error('Could not load the Smartsheet imports', e); return 'Couldn\'t load the Smartsheet import. Has sync/bridge_smartsheet.sql been run?'; }
    if (!byRow.size) return 'Nothing imported from Smartsheet yet. Use Import with rows copied from the sheet first.';
    const plan = brSsPlan(el, byRow);
    try { await loadScriptOnce('https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js'); }
    catch (e) { return 'Couldn\'t load the spreadsheet library. Check your connection.'; }
    const us = iso => { const [y, m, d] = iso.split('-').map(Number); return `${m}/${d}/${String(y).slice(2)}`; };
    const X = window.XLSX;
    const wb = X.utils.book_new();
    const sheet = (rows, widths) => { const ws = X.utils.aoa_to_sheet(rows); ws['!cols'] = widths.map(w => ({ wch: w })); return ws; };
    X.utils.book_append_sheet(wb, sheet([
        ['Row', 'ID', 'WBS Code', 'Activity', 'Start Date', 'Finish Date', 'Duration', 'Predecessors', 'Changed', 'Paste block', 'Note'],
        ...plan.paste.map(p => [p.row, p.id, p.wbs, p.task, p.start, p.finish, p.duration, p.preds, p.changed, p.block, p.note])
    ], [6, 10, 20, 24, 11, 11, 10, 26, 24, 11, 40]), 'Paste into Smartsheet');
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
        ['3. Copy the Predecessors cells and paste them over the Predecessors column, starting at the first row listed. Then do the same with either Duration or Finish Date, whichever the sheet lets you edit (Smartsheet works out the other).'],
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
    return `Downloaded ${plan.paste.length} Smartsheet row${plan.paste.length === 1 ? '' : 's'}: ${changed} changed, ${plan.starts.length} start date${plan.starts.length === 1 ? '' : 's'} to set${plan.added.length ? `, ${plan.added.length} added in LaunchPad` : ''}. The How to use tab has the paste-back steps.`;
}

// The "For Smartsheet" report in The Bridge's Export panel (brExport).
function brSsExportOpts() {
    return {
        title: 'Export for Smartsheet', slug: 'bridge-for-smartsheet', cols: [],
        custom: {
            format: 'Excel (.xlsx), 4 tabs',
            label: 'Download for Smartsheet',
            about: 'Duration and Predecessors for every row imported from Smartsheet, in the sheet\'s row order with its IDs, so The Bridge\'s dates can be pasted back into the same sheet. Also lists the Start dates to set (rows with no predecessors) and the activities added in LaunchPad. Covers the whole plan; filters don\'t apply.',
            run: brSsExport
        }
    };
}
