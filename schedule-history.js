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
// Read-only apart from log(); uses the app's own Supabase client.
(function () {
    const LINE = 0; // col_index of the line entries
    const MAX_HOPS = 8;
    const COLS = 'row_id, col_index, old_value, new_value, changed_by, changed_at';

    const ms = iso => Date.parse(iso);
    // To the second (UTC), moved by `add` seconds.
    const secIso = (iso, add) => new Date(Math.floor(ms(iso) / 1000) * 1000 + (add || 0) * 1000).toISOString();
    const GAP = 1500; // entries by one person this close together are one action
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
        const items = [];
        const cache = new Map();
        let slot = Number(id), before = null, skipOp = null;
        for (let hop = 0; hop < MAX_HOPS && slot && items.length < max; hop++) {
            const rows = await slotRows(sb, table, slot, before);
            let next = null;
            for (let i = 0; i < rows.length && items.length < max; i++) {
                const h = rows[i];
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
                group.forEach(g => items.push({ kind: 'edit', col: Number(g.col_index), old: g.old_value, new: g.new_value, by: g.changed_by, at: g.changed_at }));
                i = j;
            }
            if (!next) break;
            slot = next.slot; before = next.before; skipOp = next.op;
        }
        return items;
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

    window.LPLineHistory = { load, log, lineText, slotLabel, LINE };
})();
