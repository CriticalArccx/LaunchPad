// Schedule line history that follows the line (ARC-712).
//
// A project's edit_history is kept per slot (row_id = a day's slot,
// yyyymmdd * 100 + n), not per line. When a line moves to another slot
// (Order, drag to reorder, Move to day, Bridge), its history stayed in the
// old slot, and the slot's next line showed it as its own. So:
//
// - A move adds one entry to the history of the slot the line moved to:
//   col_index 0, old_value = the slot it came from, new_value =
//   "moved:<how>|<op>". A line removed from a slot (deleted, moved away,
//   cleared by a drag) adds "removed:<why>|<op>" / "cleared:<how>|<op>" to
//   that slot. These are new rows only: nothing in the history is changed.
//   All of one operation's entries are written in one insert (<op> is the
//   same for all of them).
// - load() reads a slot's history back to the entry where its line arrived:
//   a "moved" entry is followed to the slot it came from, at the time of
//   the move; any other line entry ends the line's history.
//
// Before this, Order and drag to reorder rewrote every line of the day and
// logged each moved cell as a new edit by whoever clicked, at the same
// second. load() recognises those past bursts (one person, within a second
// or so, three or more slots, this line's Activity or Asset among them) and shows them as one "Reordered" entry instead. It
// finds the slot the line was in before from the burst: the slot of that
// day whose Activity and Asset just before the burst were the ones the
// burst wrote here. Where none matches and this slot had another line
// before, the earlier changes are left out, as they were to another line.
//
// Cleaned for reading (ARC-719), without changing what is stored:
// - The history stops where the line was entered: the Activity and Asset
//   set by one person within ENTRY_WINDOW, plus that person's other entries
//   from then. Older entries in the slot were to a line that was there
//   before (one MSA3A line showed an October line's history).
// - Status (worked out by the page, not typed), reordering a day (Order,
//   drag to reorder: the line is still followed back through it) and saves
//   that set a cell to the value it already had are left out.
// - "Before" is the value the history had for that cell just before. The
//   page logs a cell's value before the edit only after a first edit in
//   that visit, so most stored entries say "" there.
//
// Read-only apart from log(); uses the app's own Supabase client.
(function () {
    const LINE = 0; // col_index of the line entries
    const MAX_HOPS = 8;
    const COLS = 'row_id, col_index, old_value, new_value, changed_by, changed_at';

    const ms = iso => Date.parse(iso);
    // To the second (UTC), moved by `add` seconds.
    const secIso = (iso, add) => new Date(Math.floor(ms(iso) / 1000) * 1000 + (add || 0) * 1000).toISOString();
    const GAP = 1500; // entries by one person this close together are one action
    const ENTRY_WINDOW = 30 * 60 * 1000; // a line typed in over up to 30 minutes
    const EDIT_RUN = 2 * 60 * 1000; // the line panel: one person's edits this close are one row
    const STATUS = 5; // col_index of Status, which the page fills in itself
    const dayOf = slot => Math.floor(Number(slot) / 100);
    const trim = v => String(v == null ? '' : v).trim();

    function parseLine(h) {
        const [ev, op] = String(h.new_value || '').split('|');
        const [kind, how] = ev.split(':');
        return { kind: kind || '', how: how || '', op: op || '', from: /^\d+$/.test(trim(h.old_value)) ? Number(trim(h.old_value)) : null };
    }

    // "Dec 11, line 6" for a slot id.
    function slotLabel(slot) {
        const d = String(dayOf(slot));
        if (d.length !== 8) return 'line ' + slot;
        const date = new Date(Number(d.slice(0, 4)), Number(d.slice(4, 6)) - 1, Number(d.slice(6, 8)));
        return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) + ', line ' + (Number(slot) % 100 + 1);
    }

    async function slotRows(sb, table, slot, before) {
        let q = sb.from(table).select(COLS).eq('row_id', slot);
        if (before) q = q.lt('changed_at', before);
        const { data, error } = await q.order('changed_at', { ascending: false }).limit(300);
        if (error) throw error;
        return data || [];
    }

    // A past Order / drag burst that this group of entries is part of:
    // { from } the slot the line was in before (this slot when it stayed),
    // { from: null } when that can't be told, or null when not a burst.
    async function burstOf(sb, table, slot, group, older, cache) {
        // The whole action: one person, from a second before this group to
        // a second after (a reorder can run over a second boundary).
        const by = group[0].changed_by;
        const start = secIso(group[group.length - 1].changed_at, -1), end = secIso(group[0].changed_at, 2);
        const key = by + '|' + start + '|' + end;
        if (!cache.has(key)) {
            cache.set(key, (async () => {
                const { data, error } = await sb.from(table).select('row_id, col_index, new_value')
                    .eq('changed_by', by).gte('changed_at', start).lt('changed_at', end).limit(3000);
                if (error) throw error;
                return data || [];
            })());
        }
        const burst = await cache.get(key);
        const slots = [...new Set(burst.map(h => Number(h.row_id)))];
        // A reorder rewrote lines' Activity / Asset; other bursts (such as
        // Critical Path notes set on several lines) are real changes.
        const rewrote = new Set(burst.filter(h => Number(h.col_index) === 3 || Number(h.col_index) === 4).map(h => Number(h.row_id)));
        if (slots.length < 3 || rewrote.size < 2) return null;
        // This line's Activity / Asset weren't rewritten: it stayed here.
        if (!rewrote.has(slot)) return { from: slot, start };
        const mine = {};
        burst.filter(h => Number(h.row_id) === slot).forEach(h => { mine[h.col_index] = trim(h.new_value); });
        // What each slot of the day held just before the burst.
        const cands = slots.filter(x => dayOf(x) === dayOf(slot));
        const { data, error } = await sb.from(table).select('row_id, col_index, new_value, changed_at')
            .in('row_id', cands).in('col_index', [1, 3, 4]).lt('changed_at', start)
            .order('changed_at', { ascending: false }).limit(3000);
        if (error) throw error;
        const pre = {};
        (data || []).forEach(h => {
            const p = pre[h.row_id] || (pre[h.row_id] = {});
            if (!(h.col_index in p)) p[h.col_index] = trim(h.new_value);
        });
        const hits = cands.filter(x => pre[x] && (pre[x][3] || '') === (mine[3] || '') && (pre[x][4] || '') === (mine[4] || ''));
        if (hits.length) {
            hits.sort((a, b) => ((pre[b][1] || '') === (mine[1] || '')) - ((pre[a][1] || '') === (mine[1] || ''))
                || (b === slot) - (a === slot) || Math.abs(a - slot) - Math.abs(b - slot));
            return { from: hits[0], start };
        }
        const hadLine = older.some(h => (h.col_index === 3 || h.col_index === 4) && trim(h.new_value) && trim(h.new_value) !== '...');
        return hadLine ? { from: null, start } : null;
    }

    // The history of the line now in slot `id`, newest first: items of
    //   { kind: 'edit', col, old, new, by, at }
    //   { kind: 'moved', how, from, by, at }        a move into a slot
    //   { kind: 'reordered', from, stayed, by, at } a past Order / drag burst
    //   { kind: 'untraced', by, at }                earlier changes were to another line
    async function load(sb, table, id, opts) {
        const max = (opts && opts.max) || 40;
        const rawMax = max * 4; // room for what clean() leaves out
        const items = [];
        const cache = new Map();
        // Where the line was entered (ARC-719): { by, at } once this line's
        // Activity and Asset were both set by one person.
        let entered = null;
        const typed = {}; // person -> { 3: time, 4: time } of Activity / Asset entries
        const pastEntry = h => entered && (h.changed_by !== entered.by || entered.at - ms(h.changed_at) > ENTRY_WINDOW);
        let slot = Number(id), before = null, skipOp = null;
        for (let hop = 0; hop < MAX_HOPS && slot && items.length < rawMax; hop++) {
            const rows = await slotRows(sb, table, slot, before);
            let next = null;
            for (let i = 0; i < rows.length && items.length < rawMax; i++) {
                const h = rows[i];
                if (pastEntry(h)) { next = null; break; }
                if (Number(h.col_index) === LINE) {
                    const m = parseLine(h);
                    if (skipOp && m.op === skipOp) continue; // the same move, seen from the other side
                    if (m.kind === 'moved' && m.from) {
                        items.push({ kind: 'moved', how: m.how, from: m.from, by: h.changed_by, at: h.changed_at });
                        next = { slot: m.from, before: h.changed_at, op: m.op };
                    }
                    break; // removed / cleared: the line started after this
                }
                let j = i;
                while (j + 1 < rows.length && Number(rows[j + 1].col_index) !== LINE && rows[j + 1].changed_by === h.changed_by
                    && ms(rows[j].changed_at) - ms(rows[j + 1].changed_at) <= GAP) j++;
                const group = rows.slice(i, j + 1);
                const b = group.length >= 2 ? await burstOf(sb, table, slot, group, rows.slice(j + 1), cache) : null;
                if (b) {
                    if (b.from === null) {
                        items.push({ kind: 'untraced', by: h.changed_by, at: h.changed_at });
                        next = null;
                        i = rows.length;
                        break;
                    }
                    items.push({ kind: 'reordered', from: b.from, stayed: b.from === slot, by: h.changed_by, at: h.changed_at });
                    if (b.from !== slot) { next = { slot: b.from, before: b.start, op: null }; break; }
                    i = j;
                    continue;
                }
                for (const g of group) {
                    if (pastEntry(g)) { next = null; i = rows.length; break; }
                    const col = Number(g.col_index);
                    items.push({ kind: 'edit', col, old: g.old_value, new: g.new_value, by: g.changed_by, at: g.changed_at });
                    const v = trim(g.new_value);
                    if ((col === 3 || col === 4) && v && v !== '...' && !entered) {
                        const t = typed[g.changed_by] || (typed[g.changed_by] = {});
                        t[col] = ms(g.changed_at);
                        if (t[3] != null && t[4] != null && Math.abs(t[3] - t[4]) <= ENTRY_WINDOW) {
                            entered = { by: g.changed_by, at: Math.min(t[3], t[4]) };
                        }
                    }
                }
                if (i < rows.length) i = j;
            }
            if (!next) break;
            slot = next.slot; before = next.before; skipOp = next.op;
        }
        return clean(items).slice(0, max);
    }

    // What is worth reading (ARC-719), newest first as given: no Status, no
    // reordering (Order, drag to reorder), no saves of the value a cell
    // already had; "old" is the value the history had for the cell just
    // before.
    function clean(items) {
        const out = [];
        const last = {};
        for (let k = items.length - 1; k >= 0; k--) { // oldest first
            const it = items[k];
            // Reordering a day (Order, drag) is not a change to the line: its
            // history is still followed through it, but it isn't shown.
            if (it.kind === 'reordered' || (it.kind === 'moved' && (it.how === 'order' || it.how === 'drag'))) continue;
            if (it.kind !== 'edit') { out.push(it); continue; }
            if (it.col === STATUS) continue;
            const v = trim(it.new);
            if (it.col in last) {
                if (v === last[it.col]) continue;
                it.old = last[it.col];
            }
            last[it.col] = v;
            out.push(it);
        }
        return out.reverse();
    }

    // Rows for the line panel (ARC-719): one person's entries made together
    // are one row. Returns [{ text, by, at }], newest first; a line being
    // added is { added: true, fields: [{ col, name, value }], by, at }, the
    // values it was entered with, in column order. names: column index ->
    // name.
    function summarize(items, names) {
        const name = c => (names && names[c]) || 'Line';
        const addedRow = (vals, it) => ({
            added: true, text: 'Line added', by: it.by, at: it.at,
            fields: Object.keys(vals).map(Number).sort((a, b) => a - b).filter(c => vals[c]).map(c => ({ col: c, name: name(c), value: vals[c] }))
        });
        const rows = [];
        // The line being typed in: its author's first edits, up to
        // ENTRY_WINDOW after the first, with Activity or Asset among them.
        // One "added this line" row with the values it ended with.
        let end = items.length;
        const first = items[items.length - 1];
        if (first && first.kind === 'edit') {
            let k = items.length - 1;
            while (k - 1 >= 0 && items[k - 1].kind === 'edit' && items[k - 1].by === first.by
                && ms(items[k - 1].at) - ms(first.at) <= ENTRY_WINDOW) k--;
            const run = items.slice(k);
            const vals = {};
            run.slice().reverse().forEach(g => { vals[g.col] = trim(g.new); });
            if (vals[3] || vals[4]) {
                end = k;
                var entry = addedRow(vals, first);
            }
        }
        for (let i = 0; i < end; i++) {
            const it = items[i];
            if (it.kind !== 'edit') { rows.push({ text: lineText(it), by: it.by, at: it.at }); continue; }
            // One person's edits up to EDIT_RUN apart are one row, with the
            // value each cell ended with, in column order: picking three
            // trade partners is one change, not three.
            let j = i;
            while (j + 1 < items.length && items[j + 1].kind === 'edit' && items[j + 1].by === it.by
                && ms(items[j].at) - ms(items[j + 1].at) <= EDIT_RUN) j++;
            const group = items.slice(i, j + 1).reverse(); // in the order they were made
            const cols = new Set(group.map(g => g.col));
            const added = cols.has(3) && cols.has(4) && group.every(g => !trim(g.old));
            const endVal = {};
            group.forEach(g => { endVal[g.col] = trim(g.new); });
            if (added) { rows.push(addedRow(endVal, it)); i = j; continue; }
            const parts = Object.keys(endVal).map(Number).sort((a, b) => a - b).map(c => endVal[c]
                ? `${name(c)} set to ${endVal[c]}` : `${name(c)} cleared`);
            rows.push({ text: parts.join('; '), by: it.by, at: it.at });
            i = j;
        }
        if (entry) rows.push(entry);
        return rows;
    }

    // One sentence for a line item (not 'edit').
    function lineText(it) {
        const how = { order: 'Order', drag: 'drag to reorder', day: 'Move to day', bridge: 'The Bridge' }[it.how] || it.how;
        if (it.kind === 'moved') return `Moved here from ${slotLabel(it.from)}` + (how ? ` (${how})` : '');
        if (it.kind === 'reordered') return it.stayed ? 'Lines reordered; this line stayed here' : `Lines reordered; moved here from ${slotLabel(it.from)}`;
        if (it.kind === 'untraced') return 'Earlier changes in this spot were to another line, so they are not shown';
        return '';
    }

    // Adds line entries, one insert per operation: [{ rowId, event, from }].
    async function log(sb, table, events) {
        if (!sb || !table || !events || !events.length) return;
        const op = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
        let by = 'Unknown';
        try { by = localStorage.getItem('launchpad_email') || 'Unknown'; } catch (e) { /* private mode */ }
        const rows = events.map(e => ({
            row_id: Number(e.rowId), col_index: LINE,
            old_value: e.from != null ? String(e.from) : '',
            new_value: `${e.event}|${op}`, changed_by: by
        }));
        try {
            const { error } = await sb.from(table).insert(rows);
            if (error) console.error('Line history entries not saved (ARC-712)', error);
        } catch (err) {
            console.error('Line history entries not saved (ARC-712)', err);
        }
    }

    window.LPLineHistory = { load, log, lineText, slotLabel, summarize, clean, LINE };
})();
