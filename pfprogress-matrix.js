// Power Flow Progression matrix (ARC-840): which phases and steps each
// asset needs, and how many hours each takes.
//
// The template is one sheet (CSV, opens in Google Sheets), one row per
// line:
//   Type rows   the default for every drawing asset of that type
//   Asset rows  one drawing asset; a filled cell overrides its type, a
//               blank cell keeps the type's value
// Columns: Scope, Asset tag, Type, Description, Section, Fed from, then for
// each phase "L1 required", "L1 hours" and for each of its steps
// "<step> required", "<step> hours". Required is Y or N (blank: as the type,
// else required); hours are numbers (blank: none set). Only N does
// anything to the progression: it marks the phase or step N/A. Y (or blank)
// is required, which on an Asset row undoes its type's N. A phase's hours are
// its own "Lx hours" if set, else the sum of its required steps' hours.
//
// Feeding stays with Power Flow: "Fed from" is filled in from the drawing as
// a reference, and an upload that differs is flagged, not applied.
//
// An admin uploads the filled sheet; it is kept in launchpad_powerflow_matrix
// (sync/power_flow_progress.sql), insert-only, the newest upload wins. In
// the progression each N counts as an N/A row made when the matrix was
// uploaded, so "Applies" pressed later wins, and a newer upload wins over
// that. N/A marked by hand in LaunchPad is never undone by an upload.

const ppMx = { imp: null, byTag: new Map(), byType: new Map(), check: null, text: '', name: '', note: '', busy: false, msg: '' };
const ppLow = v => String(v == null ? '' : v).trim().toLowerCase();

// The template's columns: [header, kind, key].
function ppMxCols() {
    const cols = [['Scope', 'scope'], ['Asset tag', 'tag'], ['Type', 'type'], ['Description', 'desc'], ['Section', 'section'], ['Fed from (from Power Flow, for reference)', 'fed']];
    PP_PHASES.forEach(p => {
        cols.push([p.k + ' required', 'req', 'phase_' + p.k], [p.k + ' hours', 'hours', 'phase_' + p.k]);
        p.steps.forEach(s => cols.push([s.label + ' required', 'req', s.k], [s.label + ' hours', 'hours', s.k]));
    });
    return cols;
}
const ppMxNorm = h => ppLow(h).replace(/\(.*?\)/g, '').replace(/[^a-z0-9]/g, '');

function ppMatrixSet(row) {
    ppMx.imp = row || null;
    ppMx.byTag = new Map();
    ppMx.byType = new Map();
    ((row && row.rows) || []).forEach(r => {
        if (r.scope === 'asset' && r.tag) ppMx.byTag.set(ppKey(r.tag), r);
        else if (r.scope === 'type' && r.type) ppMx.byType.set(ppLow(r.type), r);
    });
    if (ppUI.memo) ppUI.memo = new Map();
}

// The asset's value for a column: its own row, else its type's, else null.
function ppMxGet(n, field, key) {
    const a = ppMx.byTag.get(n.id);
    const own = a && a[field] ? a[field][key] : undefined;
    if (own !== undefined && own !== null) return own;
    const t = n.type ? ppMx.byType.get(ppLow(n.type)) : null;
    const ty = t && t[field] ? t[field][key] : undefined;
    return ty === undefined ? null : ty;
}
function ppMatrixNa(n, step) {
    if (!ppMx.imp) return null;
    const ph = ppMxGet(n, 'req', 'phase_' + step.phase);
    const st = ppMxGet(n, 'req', step.k);
    // An Asset row's Y on the phase overrides its type's N on a step only
    // when the asset says nothing about that step itself.
    return ph === false || st === false ? { state: 'na', created_at: ppMx.imp.created_at, id: 0, matrix: true } : null;
}
function ppHours(n, stepKey) {
    const h = ppMx.imp ? ppMxGet(n, 'hours', stepKey) : null;
    return typeof h === 'number' ? h : null;
}
function ppPhaseHours(n, phase) {
    if (!ppMx.imp) return 0;
    const own = ppHours(n, 'phase_' + phase);
    if (own != null) return own;
    const p = PP_PHASES.find(x => x.k === phase);
    return Math.round(p.steps.reduce((sum, s) => {
        const st = ppStep(n, Object.assign({ phase }, s));
        return sum + (st.st === 'na' ? 0 : (ppHours(n, s.k) || 0));
    }, 0) * 100) / 100;
}
// Hours still to do: required steps not done, or a whole phase's own hours
// while any of its steps is not done (when it has no step hours).
function ppHoursLeft(nodes) {
    if (!ppMx.imp) return 0;
    let left = 0;
    nodes.forEach(n => PP_PHASES.forEach(p => {
        const steps = p.steps.map(s => [s, ppStep(n, Object.assign({ phase: p.k }, s))]);
        const open = steps.filter(([, st]) => st.st !== 'done' && st.st !== 'na');
        if (!open.length) return;
        const stepHours = steps.some(([s]) => ppHours(n, s.k) != null);
        if (stepHours) open.forEach(([s]) => { left += ppHours(n, s.k) || 0; });
        else left += ppHours(n, 'phase_' + p.k) || 0;
    }));
    return left;
}

// ---------- The template ----------

function ppMxRows() {
    const cols = ppMxCols();
    const yn = v => v === true ? 'Y' : (v === false ? 'N' : '');
    const cell = (r, c) => c[1] === 'req' ? yn(r.req && r.req[c[2]]) : (c[1] === 'hours' ? (r.hours && r.hours[c[2]] != null ? String(r.hours[c[2]]) : '') : (r[c[1]] || ''));
    const out = [cols.map(c => c[0])];
    const types = [...new Set(ppUI.nodes.map(n => n.type).filter(Boolean))].sort((a, b) => a.localeCompare(b));
    ppMx.byType.forEach(r => { if (!types.some(t => ppLow(t) === ppLow(r.type))) types.push(r.type); });
    types.forEach(t => {
        const saved = ppMx.byType.get(ppLow(t));
        const r = saved ? Object.assign({}, saved, { type: t }) : { type: t, req: {}, hours: {} };
        out.push(cols.map(c => c[1] === 'scope' ? 'Type' : cell(r, c)));
    });
    ppUI.nodes.forEach(n => {
        const saved = ppMx.byTag.get(n.id) || { req: {}, hours: {} };
        const r = Object.assign({}, saved, { tag: n.tag, type: n.type, desc: n.title, section: n.section, fed: n.fed });
        out.push(cols.map(c => c[1] === 'scope' ? 'Asset' : cell(r, c)));
    });
    return out;
}
function ppMxDownload() {
    const csv = ppMxRows().map(r => r.map(v => /[",\n\r]/.test(v) ? '"' + String(v).replace(/"/g, '""') + '"' : v).join(',')).join('\r\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }));
    a.download = (ppUI.key || 'project') + '-progression-matrix.csv';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
async function ppMxCopy() {
    const tsv = ppMxRows().map(r => r.map(v => String(v).replace(/[\t\r\n]+/g, ' ')).join('\t')).join('\n');
    try { await navigator.clipboard.writeText(tsv); ppMx.msg = 'Copied. In a new Google Sheet, click cell A1 and paste.'; }
    catch (e) { ppMx.msg = 'Copying was blocked by the browser. Use Download template instead.'; }
    ppOpenMatrix();
}

// ---------- Upload ----------

// CSV (quoted fields) or tab-separated rows pasted from a sheet.
function ppMxParse(text) {
    text = String(text || '').replace(/^﻿/, '');
    const tab = (text.split(/\r?\n/)[0] || '').includes('\t');
    const rows = [];
    let row = [], f = '', q = false;
    for (let i = 0; i < text.length; i++) {
        const c = text[i];
        if (q) {
            if (c === '"' && text[i + 1] === '"') { f += '"'; i++; }
            else if (c === '"') q = false;
            else f += c;
        } else if (c === '"' && f === '') q = true;
        else if (c === (tab ? '\t' : ',')) { row.push(f); f = ''; }
        else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(f); rows.push(row); row = []; f = ''; }
        else f += c;
    }
    if (f !== '' || row.length) { row.push(f); rows.push(row); }
    return rows.filter(r => r.some(v => String(v).trim() !== ''));
}

function ppMxCheck(text) {
    const grid = ppMxParse(text);
    const res = { rows: [], warn: [], err: '', types: 0, assets: 0 };
    if (grid.length < 2) { res.err = 'No rows found. Upload the template with its header row and at least one row filled in.'; return res; }
    const cols = ppMxCols();
    const byNorm = new Map(cols.map(c => [ppMxNorm(c[0]), c]));
    byNorm.set('fedfrom', cols.find(c => c[1] === 'fed'));
    const map = grid[0].map(h => byNorm.get(ppMxNorm(h)) || null);
    if (!map.some(c => c && c[1] === 'tag') || !map.some(c => c && c[1] === 'type')) { res.err = 'The header row needs at least "Asset tag" and "Type" columns, as in the template.'; return res; }
    const unknownCols = grid[0].filter((h, i) => String(h).trim() && !map[i]);
    if (unknownCols.length) res.warn.push(`Columns not in the template, left out: ${unknownCols.join(', ')}`);
    const types = new Map(ppUI.nodes.filter(n => n.type).map(n => [ppLow(n.type), n.type]));
    const seen = new Map();
    grid.slice(1).forEach((cells, i) => {
        const line = i + 2;
        const r = { req: {}, hours: {} };
        map.forEach((c, j) => {
            if (!c) return;
            const v = String(cells[j] == null ? '' : cells[j]).trim();
            if (c[1] === 'req') {
                if (!v) return;
                if (/^(y|yes|true|1|x|required)$/i.test(v)) r.req[c[2]] = true;
                else if (/^(n|no|false|0|n\/?a|not required)$/i.test(v)) r.req[c[2]] = false;
                else res.warn.push(`Row ${line}: "${c[0]}" is "${v}"; use Y or N. Left blank.`);
            } else if (c[1] === 'hours') {
                if (!v) return;
                const h = Number(v.replace(/\s*(h|hr|hrs|hours?)$/i, '').replace(',', '.'));
                if (isFinite(h) && h >= 0) r.hours[c[2]] = Math.round(h * 100) / 100;
                else res.warn.push(`Row ${line}: "${c[0]}" is "${v}"; use a number of hours. Left blank.`);
            } else if (c[1] !== 'scope' || v) r[c[1]] = v;
        });
        const scope = /^a/i.test(r.scope || '') ? 'asset' : (/^t/i.test(r.scope || '') ? 'type' : (r.tag ? 'asset' : (r.type ? 'type' : '')));
        if (!scope) return;
        const out = { scope, tag: scope === 'asset' ? ppKey(r.tag) : '', type: r.type || '', req: r.req, hours: r.hours };
        if (scope === 'asset') {
            if (!out.tag) { res.warn.push(`Row ${line}: an Asset row with no asset tag, left out.`); return; }
            const n = ppUI.byId && ppUI.byId.get(out.tag);
            if (!n) res.warn.push(`Row ${line}: ${out.tag} isn't on the Power Flow drawing. Kept; it applies if the drawing gets it.`);
            else {
                if (r.fed !== undefined && ppKey(r.fed) !== ppKey(n.fed)) res.warn.push(`Row ${line}: ${out.tag} fed from "${r.fed || 'nothing'}" here, but the drawing says "${n.fed || 'nothing'}". Feeding comes from Power Flow; change it there.`);
                out.type = n.type || out.type;
            }
        } else {
            if (!out.type) { res.warn.push(`Row ${line}: a Type row with no type, left out.`); return; }
            if (!types.has(ppLow(out.type))) res.warn.push(`Row ${line}: no drawing asset has the type "${out.type}". Kept for when one does.`);
            else out.type = types.get(ppLow(out.type));
        }
        const k = scope + '|' + (out.tag || ppLow(out.type));
        if (seen.has(k)) { res.warn.push(`Row ${line}: ${out.tag || out.type} is also on row ${seen.get(k)}; this row is used.`); res.rows = res.rows.filter(x => (x.scope + '|' + (x.tag || ppLow(x.type))) !== k); }
        seen.set(k, line);
        res.rows.push(out);
    });
    res.types = res.rows.filter(r => r.scope === 'type').length;
    res.assets = res.rows.filter(r => r.scope === 'asset').length;
    if (!res.rows.length) res.err = 'No Type or Asset rows found.';
    return res;
}

async function ppMxSave() {
    const c = ppMx.check;
    if (!c || c.err || ppMx.busy || window.userRole !== 'admin') return;
    ppMx.busy = true;
    ppOpenMatrix();
    try {
        const { data, error } = await _supabase.from('launchpad_powerflow_matrix')
            .insert({ project_key: ppUI.key, file_name: ppMx.name || 'Pasted rows', row_count: c.rows.length, rows: c.rows, note: (ppMx.note || '').trim().slice(0, 300) || null })
            .select('id, file_name, row_count, rows, imported_by, created_at');
        if (error) throw error;
        ppMatrixSet((data && data[0]) || null);
        ppMx.check = null; ppMx.text = ''; ppMx.name = ''; ppMx.note = '';
        ppMx.msg = `Matrix saved: ${c.types} type row${c.types === 1 ? '' : 's'}, ${c.assets} asset row${c.assets === 1 ? '' : 's'}.`;
        ppRender();
    } catch (e) {
        console.warn('Matrix could not be saved', e);
        ppMx.msg = 'The matrix could not be saved. Check your connection and try again.';
    } finally {
        ppMx.busy = false;
        ppOpenMatrix();
    }
}

// ---------- The panel ----------

function ppOpenMatrix() {
    const el = schedEnsureDrawer();
    if (typeof schedDrawerRowId !== 'undefined') schedDrawerRowId = null;
    el.classList.add('lp-drawer-center');
    const admin = window.userRole === 'admin';
    const imp = ppMx.imp;
    const c = ppMx.check;
    const current = imp ? `Uploaded ${ppEsc(new Date(imp.created_at).toLocaleString())} by ${ppEsc(imp.imported_by)} · ${imp.row_count} rows${imp.file_name ? ' · ' + ppEsc(imp.file_name) : ''}` : 'No matrix uploaded yet: every step is required and no hours are set.';
    const preview = c ? (c.err ? `<div class="banner" role="alert"><span>${ppEsc(c.err)}</span></div>` : `
        <div class="lp-drawer-sec"><span class="lbl">Check</span>
          <p style="margin: 4px 0;">${c.types} type row${c.types === 1 ? '' : 's'} and ${c.assets} asset row${c.assets === 1 ? '' : 's'} ready to save. Saving replaces the current matrix; the old one stays in the history.</p>
          ${c.warn.length ? `<ul class="pp-hist">${c.warn.slice(0, 40).map(w => `<li>${ppEsc(w)}</li>`).join('')}${c.warn.length > 40 ? `<li>and ${c.warn.length - 40} more</li>` : ''}</ul>` : '<p class="lp-muted" style="margin: 0;">No problems found.</p>'}
          <label class="lp-form-lab" for="ppmx-note" style="margin-top: 8px;">Note (optional)</label><input id="ppmx-note" class="input" maxlength="300" value="${ppEsc(ppMx.note)}">
          <div class="lp-drawer-actions"><button type="button" class="btn btn-primary" data-ppmx="save"${ppMx.busy ? ' disabled' : ''}>${ppMx.busy ? 'Saving…' : 'Save matrix'}</button><button type="button" class="btn btn-outline" data-ppmx="cancel">Cancel</button></div>
        </div>`) : '';
    el.innerHTML = `
      <div class="al-card lp-drawer-card pp-drawer">
        <div class="lp-drawer-top"><span class="lbl">Progression matrix</span><button type="button" class="icon-btn" aria-label="Close" data-ppmx="close">${SCHED_ICON_X}</button></div>
        <div class="detail-band"><h2>Phases, steps and hours</h2><p class="lp-muted" style="margin: 4px 0 0;">${current}</p></div>
        <div class="lp-drawer-sec">
          <ol class="pp-hist" style="font-size: 14px;">
            <li>Download the template, or copy it and paste it into cell A1 of a new Google Sheet. It lists every type and asset on the Power Flow drawing, filled in with the current matrix.</li>
            <li><strong>Type</strong> rows set the default for every asset of that type. <strong>Asset</strong> rows override it; leave a cell blank to keep the type's value.</li>
            <li>For each phase and step: <strong>required</strong> is Y or N (blank is required), <strong>hours</strong> is a number. N marks it N/A. A phase's hours are its own "hours" cell, or else the sum of its steps.</li>
            <li>N/A marked by hand in LaunchPad stays. "Applies" pressed after an upload undoes that upload's N for that asset.</li>
            <li>"Fed from" is from the drawing, for reference. Feeding is changed in Power Flow.</li>
            <li>${admin ? 'In Google Sheets, File > Download > Comma-separated values, then upload it here, or paste the rows.' : 'A project admin uploads the filled sheet.'}</li>
          </ol>
          <div class="lp-drawer-actions"><button type="button" class="btn btn-primary" data-ppmx="download">Download template (CSV)</button><button type="button" class="btn btn-outline" data-ppmx="copy">Copy for Google Sheets</button></div>
          ${ppMx.msg ? `<p role="status" style="margin: 8px 0 0;">${ppEsc(ppMx.msg)}</p>` : ''}
        </div>
        ${admin ? (ppUI.matrixMissing ? '<div class="lp-drawer-sec"><span class="lp-muted">Uploading needs the matrix table: an admin runs sync/power_flow_progress.sql in Supabase again (it is safe to re-run).</span></div>' : `
        <div class="lp-drawer-sec pp-opts"><span class="lbl">Upload the filled matrix</span>
          <input type="file" id="ppmx-file" accept=".csv,.tsv,.txt,text/csv,text/tab-separated-values">
          <label class="lp-form-lab" for="ppmx-paste">Or paste the rows, with the header row</label>
          <textarea id="ppmx-paste" class="input" rows="4">${ppEsc(ppMx.text)}</textarea>
          <div class="lp-drawer-actions"><button type="button" class="btn btn-outline" data-ppmx="check">Check pasted rows</button></div>
        </div>${preview}`) : ''}
      </div>`;
    el.hidden = false;
    el.onclick = e => {
        const b = e.target.closest('[data-ppmx]');
        if (!b || b.disabled) return;
        const act = b.dataset.ppmx;
        if (act === 'close') { ppMx.msg = ''; schedCloseDrawer(); return; }
        if (act === 'download') { ppMxDownload(); return; }
        if (act === 'copy') { ppMxCopy(); return; }
        if (act === 'check') { ppMx.text = el.querySelector('#ppmx-paste').value; ppMx.name = 'Pasted rows'; ppMx.check = ppMxCheck(ppMx.text); ppMx.msg = ''; ppOpenMatrix(); return; }
        if (act === 'cancel') { ppMx.check = null; ppOpenMatrix(); return; }
        if (act === 'save') ppMxSave();
    };
    const file = el.querySelector('#ppmx-file');
    if (file) file.onchange = async () => {
        const fl = file.files && file.files[0];
        if (!fl) return;
        ppMx.name = fl.name;
        ppMx.text = '';
        ppMx.check = ppMxCheck(await fl.text());
        ppMx.msg = '';
        ppOpenMatrix();
    };
    const note = el.querySelector('#ppmx-note');
    if (note) note.oninput = () => { ppMx.note = note.value; };
}
