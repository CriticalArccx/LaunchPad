// Power Flow Progression: CxA staffing (ARC-840).
//
// From the matrix (pfprogress-matrix.js): each step's hours × CxA people is
// its CxA hours; Setting rows give the CxAs available by date, the hours
// per CxA per day and each phase's target ("L2 done by"). Steps done or N/A
// count nothing. Working days are Monday to Friday.
//
// The work is taken in phase order across the project: all CxA work left in
// L1, then L2, and so on, so "through L3" is everything left in L1 to L3.
//   Forecast  with the CxAs available, the day the work through each phase
//             is finished, against its target.
//   Needed    (slippage) how many CxAs it takes to finish the work through
//             each phase by its target, against the average available up
//             to then. The most needed is the headcount to hold every
//             target.
// Nothing here is saved except the staffing settings, which an admin edits
// as a new matrix (insert-only, launchpad_powerflow_matrix).

const ppStaffUI = { mode: 'forecast', draft: null, busy: false, msg: '' };
const PP_DAY = 86400000;
const ppIso = d => new Date(d).toISOString().slice(0, 10);
const ppToday = () => { const d = new Date(); return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()); };
const ppIsWork = t => { const w = new Date(t).getUTCDay(); return w !== 0 && w !== 6; };
const ppFmtD = iso => iso ? new Date(iso + 'T00:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : '';

// CxAs available on a day: the newest range starting on or before it.
function ppAvailOn(t) {
    const list = (ppMx.settings && ppMx.settings.available) || [];
    let v = 0;
    list.slice().sort((a, b) => a.from.localeCompare(b.from)).forEach(a => { if (Date.parse(a.from + 'T00:00:00Z') <= t) v = a.value; });
    return v;
}
const ppHpd = () => (ppMx.settings && ppMx.settings.hpd) || 8;
function ppWorkDays(fromT, toT) { let n = 0; for (let t = fromT; t <= toT; t += PP_DAY) if (ppIsWork(t)) n++; return n; }

function ppStaffModel() {
    const nodes = ppUI.nodes || [];
    const left = PP_PHASES.map(p => nodes.reduce((s, n) => s + ppPhaseLeft(n, p.k, true), 0));
    const total = left.reduce((a, b) => a + b, 0);
    const today = ppToday();
    const hpd = ppHpd();
    const st = ppMx.settings || { available: [], target: {} };
    let cum = 0;
    const rows = PP_PHASES.map((p, i) => {
        cum += left[i];
        const target = st.target[p.k] || '';
        const tT = target ? Date.parse(target + 'T00:00:00Z') : null;
        // Forecast: walk the working days until the capacity covers the work.
        let finish = '', never = false;
        if (cum <= 0) finish = 'done';
        else {
            let cap = 0, t = today;
            for (let k = 0; k < 365 * 5; k++, t += PP_DAY) {
                if (!ppIsWork(t)) continue;
                cap += ppAvailOn(t) * hpd;
                if (cap >= cum - 1e-9) { finish = ppIso(t); break; }
            }
            if (!finish) never = true;
        }
        let slip = null;
        if (finish && finish !== 'done' && tT != null) {
            const fT = Date.parse(finish + 'T00:00:00Z');
            slip = fT > tT ? ppWorkDays(tT + PP_DAY, fT) : -ppWorkDays(fT + PP_DAY, tT);
        }
        // Needed: people to cover the work through this phase by its target.
        let days = null, need = null, avgAvail = null, passed = false;
        if (tT != null) {
            days = tT >= today ? ppWorkDays(today, tT) : 0;
            if (days > 0) {
                need = cum > 0 ? Math.ceil(cum / (days * hpd) - 1e-9) : 0;
                let sum = 0; for (let t = today; t <= tT; t += PP_DAY) if (ppIsWork(t)) sum += ppAvailOn(t);
                avgAvail = Math.round(sum / days * 10) / 10;
            } else passed = cum > 0;
        }
        return { phase: p.k, label: p.label, left: left[i], cum, target, finish, never, slip, days, need, avgAvail, passed };
    });
    const peak = rows.reduce((m, r) => (r.need != null && r.need > m ? r.need : m), 0);
    return { rows, total, hpd, peak, today, hasRanges: !!(st.available && st.available.length), hasTargets: rows.some(r => r.target) };
}

const ppH = h => (Math.round(h * 10) / 10).toLocaleString();
function ppStaffHtml() {
    if (!ppMx.imp && !ppStaffUI.draft) return '';
    const m = ppStaffModel();
    const admin = window.userRole === 'admin';
    const st = ppMx.settings || { available: [] };
    const now = ppAvailOn(m.today);
    const next = (st.available || []).filter(a => Date.parse(a.from + 'T00:00:00Z') > m.today).sort((a, b) => a.from.localeCompare(b.from));
    const avail = m.hasRanges ? `${now} CxA${now === 1 ? '' : 's'} available today${next.length ? ' · ' + next.slice(0, 3).map(a => `${a.value} from ${ppFmtD(a.from)}`).join(' · ') : ''}` : 'CxAs available not set';
    const seg = `<div class="seg" role="group" aria-label="Staffing view">${[['forecast', 'Forecast'], ['needed', 'Needed (slippage)']].map(o => `<button type="button" class="seg-btn${ppStaffUI.mode === o[0] ? ' on' : ''}" aria-pressed="${ppStaffUI.mode === o[0]}" data-ppstaffmode="${o[0]}">${o[1]}</button>`).join('')}</div>`;
    let body;
    if (!m.total) body = '<p class="lp-muted" style="margin: 0;">No CxA hours left. Fill in hours and "CxA people" for the CxA phases and steps in the matrix template.</p>';
    else if (ppStaffUI.mode === 'forecast') {
        body = `<table class="eq-table pp-staff-t"><thead><tr><th>Through</th><th class="num">CxA hours left</th><th>Target</th><th>Forecast finish</th><th>Status</th></tr></thead><tbody>${m.rows.map(r => {
            const status = r.finish === 'done' ? ppBadge('closed', 'Done') : r.never ? ppBadge('inProgress', 'No CxAs to finish it') : !r.target ? '<span class="lp-muted">No target</span>' : r.slip > 0 ? ppBadge('inProgress', `${r.slip} working day${r.slip === 1 ? '' : 's'} late`) : ppBadge('success', 'On track');
            return `<tr><td><strong>${r.phase}</strong></td><td class="num">${ppH(r.cum)}<span class="pp-sub">${ppH(r.left)} in ${r.phase}</span></td><td>${r.target ? ppFmtD(r.target) : '—'}</td><td>${r.finish === 'done' ? '—' : r.never ? 'Not with the CxAs set' : ppFmtD(r.finish)}</td><td>${status}</td></tr>`;
        }).join('')}</tbody></table>`;
    } else {
        body = (m.hasTargets ? '' : '<p class="lp-muted" style="margin: 0 0 6px;">Set each phase\'s "done by" target to see how many CxAs are needed.</p>') + `<table class="eq-table pp-staff-t"><thead><tr><th>Through</th><th class="num">CxA hours left</th><th>Target</th><th class="num">Working days left</th><th class="num">CxAs needed</th><th class="num">Available (avg)</th><th>Gap</th></tr></thead><tbody>${m.rows.map(r => {
            const gap = r.passed ? ppBadge('inProgress', 'Target passed') : r.need == null ? '<span class="lp-muted">—</span>' : (r.need > (r.avgAvail || 0) ? ppBadge('inProgress', `Short ${Math.round((r.need - (r.avgAvail || 0)) * 10) / 10}`) : ppBadge('success', 'Covered'));
            return `<tr><td><strong>${r.phase}</strong></td><td class="num">${ppH(r.cum)}</td><td>${r.target ? ppFmtD(r.target) : '—'}</td><td class="num">${r.days == null ? '—' : r.days}</td><td class="num"><strong>${r.need == null ? '—' : r.need}</strong></td><td class="num">${r.avgAvail == null ? '—' : r.avgAvail}</td><td>${gap}</td></tr>`;
        }).join('')}</tbody></table>${m.peak ? `<p style="margin: 6px 0 0;"><strong>${m.peak} CxA${m.peak === 1 ? '' : 's'}</strong> needed to hold every target (${now} available today).</p>` : ''}`;
    }
    return `<section class="al-card pp-staff" aria-label="CxA staffing">
      <div class="pp-staff-h"><h3>CxA staffing</h3>${seg}${admin ? '<button type="button" class="btn btn-outline pp-staff-edit" data-ppstaffedit="1">Edit staffing</button>' : ''}</div>
      <p class="lp-muted pp-staff-s">${ppEsc(avail)} · ${m.hpd} h per CxA per day · Mon–Fri · ${ppH(m.total)} CxA hours left</p>
      <div class="pp-staff-b">${body}</div>
      <p class="lp-muted pp-staff-f">Work is taken in phase order across the project, so "through L3" is all the CxA work left in L1 to L3. CxA hours are each step's hours × its CxA people, from the matrix; steps done or N/A count nothing.</p>
    </section>`;
}

// ---------- Edit staffing (admins): saves a new matrix with the settings ----------

function ppOpenStaffing() {
    if (window.userRole !== 'admin') return;
    const st = ppMx.settings || { available: [], hpd: null, target: {} };
    if (!ppStaffUI.draft) ppStaffUI.draft = { available: st.available.map(a => Object.assign({}, a)), hpd: st.hpd || 8, target: Object.assign({}, st.target) };
    const d = ppStaffUI.draft;
    if (!d.available.length) d.available.push({ from: ppIso(ppToday()), value: '' });
    const el = schedEnsureDrawer();
    if (typeof schedDrawerRowId !== 'undefined') schedDrawerRowId = null;
    el.innerHTML = `
      <div class="al-card lp-drawer-card pp-drawer">
        <div class="lp-drawer-top"><span class="lbl">CxA staffing</span><button type="button" class="icon-btn" aria-label="Close" data-ppst="close">${SCHED_ICON_X}</button></div>
        <div class="detail-band"><h2>Available CxAs and targets</h2><p class="lp-muted" style="margin: 4px 0 0;">Saved as a new matrix with the same Type and Asset rows. The same settings are the Setting rows in the matrix template.</p></div>
        ${ppMx.imp ? '' : '<div class="lp-drawer-sec"><span class="lp-muted">No matrix yet: CxA hours come from the matrix template\'s hours and CxA people, so upload it too.</span></div>'}
        <div class="lp-drawer-sec pp-opts"><span class="lbl">CxAs available</span>
          ${d.available.map((a, i) => `<div class="pp-strow"><label>From <input class="input" type="date" data-ppfrom="${i}" value="${ppEsc(a.from)}"></label><label><input class="input" type="number" min="0" step="1" data-ppval="${i}" value="${ppEsc(a.value)}" style="width: 90px;"> CxAs</label><button type="button" class="btn btn-ghost" data-ppst="rm" data-i="${i}" aria-label="Remove this row">Remove</button></div>`).join('')}
          <div><button type="button" class="btn btn-outline" data-ppst="add">Add a change</button></div>
          <label class="lp-form-lab" for="ppst-hpd">Hours per CxA per day</label><input id="ppst-hpd" class="input" type="number" min="1" max="24" step="0.5" value="${ppEsc(d.hpd)}" style="width: 120px;">
        </div>
        <div class="lp-drawer-sec pp-opts"><span class="lbl">Targets</span>
          ${PP_PHASES.map(p => `<label class="pp-strow">${p.k} done by <input class="input" type="date" data-pptarget="${p.k}" value="${ppEsc(d.target[p.k] || '')}"></label>`).join('')}
        </div>
        ${ppStaffUI.msg ? `<p role="status" style="margin: 0 0 8px;">${ppEsc(ppStaffUI.msg)}</p>` : ''}
        <div class="lp-drawer-actions"><button type="button" class="btn btn-primary" data-ppst="save"${ppStaffUI.busy || ppUI.matrixMissing ? ' disabled' : ''}>${ppStaffUI.busy ? 'Saving…' : 'Save staffing'}</button><button type="button" class="btn btn-outline" data-ppst="close">Cancel</button></div>
        ${ppUI.matrixMissing ? '<p class="lp-muted">Saving needs the matrix table: an admin runs sync/power_flow_progress.sql in Supabase again.</p>' : ''}
      </div>`;
    el.hidden = false;
    const read = () => {
        el.querySelectorAll('[data-ppfrom]').forEach(i => { d.available[+i.dataset.ppfrom].from = i.value; });
        el.querySelectorAll('[data-ppval]').forEach(i => { d.available[+i.dataset.ppval].value = i.value; });
        el.querySelectorAll('[data-pptarget]').forEach(i => { d.target[i.dataset.pptarget] = i.value; });
        d.hpd = el.querySelector('#ppst-hpd').value;
    };
    el.onclick = e => {
        const b = e.target.closest('[data-ppst]');
        if (!b || b.disabled) return;
        const act = b.dataset.ppst;
        if (act === 'close') { ppStaffUI.draft = null; ppStaffUI.msg = ''; schedCloseDrawer(); return; }
        read();
        if (act === 'add') { d.available.push({ from: '', value: '' }); ppOpenStaffing(); return; }
        if (act === 'rm') { d.available.splice(+b.dataset.i, 1); ppOpenStaffing(); return; }
        if (act === 'save') ppStaffSave();
    };
}

async function ppStaffSave() {
    const d = ppStaffUI.draft;
    const rows = [];
    const bad = [];
    d.available.forEach(a => {
        if (!a.from && a.value === '') return;
        const v = Number(a.value);
        if (!a.from || !isFinite(v) || v < 0 || a.value === '') bad.push('Each CxAs available row needs a From date and a number.');
        else rows.push({ scope: 'setting', key: 'available', value: v, from: a.from });
    });
    const hpd = Number(d.hpd);
    if (!isFinite(hpd) || hpd <= 0 || hpd > 24) bad.push('Hours per CxA per day must be between 1 and 24.');
    else rows.push({ scope: 'setting', key: 'hpd', value: hpd });
    PP_PHASES.forEach(p => { if (d.target[p.k]) rows.push({ scope: 'setting', key: 'target_' + p.k, value: d.target[p.k] }); });
    if (bad.length) { ppStaffUI.msg = [...new Set(bad)].join(' '); ppOpenStaffing(); return; }
    const keep = ((ppMx.imp && ppMx.imp.rows) || []).filter(r => r.scope !== 'setting');
    const all = keep.concat(rows);
    ppStaffUI.busy = true; ppStaffUI.msg = '';
    ppOpenStaffing();
    try {
        const { data, error } = await _supabase.from('launchpad_powerflow_matrix')
            .insert({ project_key: ppUI.key, file_name: 'Staffing edited in LaunchPad', row_count: all.length, rows: all, note: null })
            .select('id, file_name, row_count, rows, imported_by, created_at');
        if (error) throw error;
        ppMatrixSet((data && data[0]) || null);
        ppStaffUI.draft = null;
        ppStaffUI.busy = false;
        schedCloseDrawer();
        ppRender();
        return;
    } catch (e) {
        console.warn('Staffing could not be saved', e);
        ppStaffUI.msg = 'Staffing could not be saved. Check your connection and try again.';
    }
    ppStaffUI.busy = false;
    ppOpenStaffing();
}
