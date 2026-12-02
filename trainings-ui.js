// Trainings and the "?" help panel (ArcLab redesign, ARC-532).
//
// One list of Scribe trainings for every project (sync/trainings.sql,
// launchpad_trainings). Each training has a screen (and optional section), an
// audience and an order. The help panel on every screen shows that screen's
// description and the trainings the viewer may see, and plays a Scribe in
// place; it can be docked to the side to follow along. The Trainings page is
// the library; LaunchPad platform owners add, edit, re-order, archive and
// restore there. Every change inserts a new version (append-only).
//
// If the table can't be read, the help panel shows the ARC-480 guides from
// TR_FALLBACK below.

const TR_SCREENS = [
    ['signin', 'Sign-in', []], ['picker', 'Project picker', []], ['nav', 'Every screen (navigation)', []], ['schedule', 'Schedule', []],
    ['dashboard', 'Dashboard', []], ['bridge', 'The Bridge', []], ['equipment', 'Equipment Tracker', []], ['seals', 'Tamper Seals', []],
    ['sealform', 'Seal Form', [['break-request', 'Break Request'], ['break-seals', 'Break Seals'], ['work-completed', 'Work Completed']]],
    ['feedback', 'Feedback', [['page', 'Feedback page'], ['send', 'Send window']]], ['powerflow', 'Power Flow', []],
    ['attributes', 'Asset Attributes', []],
    ['settings', 'Settings', [['schedule-rules', 'Schedule · open item rules'], ['phase-rules', 'Equipment · phase rules'], ['appearance', 'Appearance'],
        ['project-access', 'Project access'], ['dashboard', 'Dashboard'], ['bridge', 'The Bridge'], ['seals', 'Tamper Seal Log'], ['sealform', 'Tamper Seal Forms'],
        ['attributes', 'Asset Attributes'], ['feedback', 'Feedback']]],
    ['library', 'Trainings', []]
];
const TR_AUD = [
    ['everyone', 'Everyone (incl. signed out)', 'Shown on the sign-in screen too.'],
    ['signed_in', 'All signed-in users', 'Anyone on any project, including trade partners.'],
    ['ca_staff', 'Critical Arc staff', 'People signed in with a Critical Arc email.'],
    ['editors_admins', 'Editors and admins', "Editors and admins of the project they're in."],
    ['admins', 'Admins only', "Admins of the project they're in."]
];
const TR_AUD_LABEL = Object.fromEntries(TR_AUD.map(a => [a[0], a[1]]));
const TR_SCREEN_LABEL = Object.fromEntries(TR_SCREENS.map(s => [s[0], s[1]]));
const TR_SECTION_LABEL = {}; TR_SCREENS.forEach(s => s[2].forEach(x => { TR_SECTION_LABEL[s[0] + ':' + x[0]] = x[1]; }));
// What each screen's help says (the canvas help text).
const TR_HELP = {
    schedule: ['Schedule', 'The centralized source of truth for quality control and commissioning (QCx) activities.', ['Individual or Bulk Add', 'Result Tracking', 'Live Readiness Status'], 'Activity', ['Time', 'Area', 'Trade Partners', 'Associated Info']],
    equipment: ['Equipment Status Tracker', 'An integrated, linear overview of checklists, tests, and issues, organized by commissioning level.', ['Linked to Source Data', 'Custom Exports', 'Dynamically Configurable'], 'Asset', ['Checklists', 'Tests', 'Issues']],
    bridge: ['The Bridge', 'Pull plan scheduler: the lines each milestone needs, with predecessors, successors and the critical path.', ['Pull Planning', 'Critical Path', 'Milestone View'], 'Line', ['Predecessors', 'Successors', 'Dates', 'Milestone']],
    seals: ['Tamper Seals', 'The asset tamper seal log: every seal applied, broken and re-inspected, by area and asset.', ['Area → Asset Breakdown', 'Duplicate Checks', 'Re-inspection Due'], 'Seal', ['Seal number', 'Asset', 'Area', 'Status']],
    sealform: ['Tamper Seal Forms', 'Request approval to break a seal, log an approved break, or mark work completed and ready for reseal.', ['Break Request', 'Break Seals', 'Work Completed'], 'Submission', ['Asset(s)', 'Seal(s)', 'Company', 'Reason']],
    dashboard: ['KPI Dashboard', 'Turns commissioning data into an executive-readable progress picture.', ['CxAlloy (verified)', 'LaunchPad (planned)', 'Planned vs. Actual'], 'Filter', ['Discipline', 'Trade Partner', 'Status', 'Building Phase']],
    feedback: ['Feedback', 'Report bugs, ideas and questions about LaunchPad, tied to a Cx phase, asset and module.', ['Captured on Sign-in', 'Tied to Assets'], 'Entry', ['Cx phase', 'System/asset', 'Category', 'Impact']],
    powerflow: ['Power Flow', 'Drawing assets by source path, each marked with its commissioning level.', ['Source Paths', 'Level Colouring'], 'Asset', ['Source', 'Level', 'Matchup']],
    attributes: ['Asset Attributes', 'Attributes recorded for each asset on this project.', [], 'Asset', []],
    settings: ['Settings', 'Rules for the Schedule and the Equipment Status Tracker, built as if/then trees.', ['If / then rules', 'Checklist types', 'Live preview'], 'Rule', ['Activity', 'Condition', 'Checks', 'Outcome']],
    library: ['Trainings', 'Every Scribe training in LaunchPad, in one list for every project. LaunchPad admins add and order them; each person sees the ones meant for them.', ['One list for every project', 'Audience rules', 'Version history'], 'Training', ['Screen', 'Section', 'Audience', 'Order']],
    signin: ['LaunchPad', 'Sign in with your email and PIN. New to a project? Request access from the project picker; an admin approves it.', ['Email + PIN Sign-in', 'Request Access', 'Admin Approval'], 'Request', ['Project', 'Company', 'Role']],
    picker: ['LaunchPad', 'Pick a project to open, or request access to a new one with its access code.', ['Request Access', 'Admin Approval'], 'Request', ['Project', 'Company', 'Role']]
};
// The ARC-480 guides (sync/trainings_guides.sql), shown if the table can't be read.
const TR_FALLBACK = [
    ['Create your account and PIN', 'How_To_Register_And_Verify_Your_LaunchPad_Account__Gd_7W2vkSXaj_b9xMnbuuw', 'signin', null, 'everyone', 1],
    ['Reset a forgotten PIN', 'How_to_Reset_Your_LaunchPad_PIN__P0QRzUKaTh6NpiovtJub6A', 'signin', null, 'everyone', 2],
    ['Pick a project and request access', 'Requesting_Access_To_a_new_LaunchPad_Project__mjQesHSsSQOJ1v8gtuFdlA', 'picker', null, 'everyone', 1],
    ['How to navigate LaunchPad', 'General_LaunchPad_Navigation___og-1EuxTq-BJXm3qYIFsQ', 'nav', null, 'signed_in', 1],
    ['Schedule tour: views and buttons', 'Navigating_Launchpad_Schedule_ViewsButtons__D7BwZdnwRUGOUQpxiErMQw', 'schedule', null, 'signed_in', 1],
    ['Add activities to the Schedule', 'Adding_Activities_in_LaunchPad__DZ3tQ7ohSu6D4-QXUFaD4Q', 'schedule', null, 'signed_in', 2],
    ['Work with Schedule items and export', 'Navigating_Launchpad_Schedule_Export__ig0Df0IATsGKV6y2-dg9gA', 'schedule', null, 'signed_in', 3],
    ['Getting around the Dashboard', 'Navigating_LaunchPad_Dashboard__pCJc4WykRWaSBpRY_FdS4g', 'dashboard', null, 'signed_in', 1],
    ['Work with and export the Dashboard', 'How_to_Export_LaunchPad_Dashboard_Information__k2odemcmTuy2hSGMj7NKQA', 'dashboard', null, 'signed_in', 2],
    ['Getting around The Bridge', 'Navigating_LaunchPad_Bridge_Module__vqEyhyPFSMqooAob_my_Lw', 'bridge', null, 'signed_in', 1],
    ['Work with and export The Bridge', 'Exporting_Launchpad_Bridge_Data__tgbqX2jeQ8-vweFA5oCEIA', 'bridge', null, 'signed_in', 2],
    ['Getting around the Equipment Status Tracker', 'How_to_Navigate_LaunchPad_Equipment_Status_Tracker_Module__a8W8AtKdQbebEovA65GqcQ', 'equipment', null, 'signed_in', 1],
    ['Filter and export the Equipment Status Tracker', 'How_to_Generate_a_Report_for_the_LaunchPad_Equipment_Status_Tracker_Module__zrPSmtQJTYuvJNG8j7YIIg', 'equipment', null, 'signed_in', 2],
    ['Getting around the Tamper Seal Log', 'How_to_Navigate_LaunchPad_Tamper_Seal_Log__fZNSxORJTNqy7jBCvakb6w', 'seals', null, 'signed_in', 1],
    ['Work with, approve and export the Tamper Seal Log', 'How_to_Export_LaunchPad_Tamper_Seal_Log__B6Kg_Zy2T12jdjVEvROHbw', 'seals', null, 'signed_in', 2],
    ['Request approval to break a seal', 'How_To_Submit_A_Seal_Break_Request___mI_1pGaQJ20Xi50-N14AA', 'sealform', 'break-request', 'signed_in', 1],
    ['Log a seal you have broken', 'How_To_Log_Broken_Asset_Seals__qfIhI773SMSVYkN3tVf78A', 'sealform', 'break-seals', 'signed_in', 1],
    ['Mark work complete and ready for reseal', 'How_To_Notify_For_Asset_Resealing_In_Launchpad__1qg6X7_zRwGuKjsM4Fv1mA', 'sealform', 'work-completed', 'signed_in', 1],
    ['Getting around Feedback', 'Navigating_the_Launchpad_Feedback_Module__RfNHSUB7RwmlPNwCVzhPlg', 'feedback', 'page', 'signed_in', 1],
    ['Send feedback', 'How_to_Submit_Feedback_for_LaunchPad__2wxi3HUJTzqw39o7ZUpNow', 'feedback', 'send', 'signed_in', 1]
].map((r, i) => ({ id: -(i + 1), title: r[0], scribe_url: 'https://scribehow.com/shared/' + r[1], screen_key: r[2], section_key: r[3], audience: r[4], sort_order: r[5], status: 'active', supersedes_id: null, created_by: 'system', created_at: null }));

// Trainings planned in Jira that have no Scribe yet (epics ARC-480, ARC-509,
// ARC-516). Platform owners see them on the Trainings page under "Planned
// trainings", each with an Add Scribe button that fills in the add form. A
// planned training drops off the list once a current training has the same
// title on the same screen. When a Jira item is finished, nothing here needs
// to change; remove its line in a later clean-up.
const TR_PLANNED = [
    ['ARC-484', 'ARC-480', 'Accept an invite to LaunchPad', 'signin', null, 'everyone'],
    ['ARC-508', 'ARC-480', 'Update equipment in the Equipment Status Tracker', 'equipment', null, 'signed_in'],
    ['ARC-497', 'ARC-480', 'Asset Attributes', 'attributes', null, 'signed_in'],
    ['ARC-505', 'ARC-480', 'Navigation Menu and project access (members, invites, requests)', 'settings', 'project-access', 'admins'],
    ['ARC-515', 'ARC-509', 'How LaunchPad admins manage trainings', 'library', null, 'ca_staff'],
    ['ARC-517', 'ARC-516', 'Add activities to The Bridge', 'bridge', null, 'ca_staff'],
    ['ARC-518', 'ARC-516', 'Link dependencies between activities in The Bridge', 'bridge', null, 'ca_staff'],
    ['ARC-519', 'ARC-516', 'Create milestones in The Bridge', 'bridge', null, 'ca_staff'],
    ['ARC-520', 'ARC-516', 'Add tamper seals to the Tamper Seal Log', 'seals', null, 'ca_staff'],
    ['ARC-521', 'ARC-516', 'Schedule settings: how to use them and what they change', 'settings', 'schedule-rules', 'ca_staff'],
    ['ARC-522', 'ARC-516', 'Equipment Status Tracker settings: how to use them and what they change', 'settings', 'phase-rules', 'ca_staff'],
    ['ARC-523', 'ARC-516', 'Dashboard settings: how to use them and what they change', 'settings', 'dashboard', 'ca_staff'],
    ['ARC-524', 'ARC-516', 'The Bridge settings: how to use them and what they change', 'settings', 'bridge', 'ca_staff'],
    ['ARC-525', 'ARC-516', 'Tamper Seal Log settings: how to use them and what they change', 'settings', 'seals', 'ca_staff'],
    ['ARC-526', 'ARC-516', 'Tamper Seal Forms settings: how to use them and what they change', 'settings', 'sealform', 'ca_staff'],
    ['ARC-527', 'ARC-516', 'Asset Attributes settings: how to use them and what they change', 'settings', 'attributes', 'ca_staff'],
    ['ARC-528', 'ARC-516', 'Feedback settings: how to use them and what they change', 'settings', 'feedback', 'ca_staff'],
    ['ARC-529', 'ARC-516', 'Critical Arc staff FAQ for LaunchPad processes', 'nav', null, 'ca_staff']
].map(r => ({ key: r[0], epic: r[1], title: r[2], screen_key: r[3], section_key: r[4], audience: r[5] }));
const TR_EPIC_LABEL = { 'ARC-480': 'LaunchPad user guides', 'ARC-509': 'Trainings module', 'ARC-516': 'Critical Arc staff' };
const trNorm = t => String(t || '').trim().toLowerCase().replace(/\s+/g, ' ');
function trPlannedOpen() {
    const have = new Set(trCurrent().filter(r => r.status === 'active').map(r => r.screen_key + '|' + trNorm(r.title)));
    return TR_PLANNED.filter(p => !have.has(p.screen_key + '|' + trNorm(p.title)));
}

const trUI = {
    rows: [], loaded: false, loading: null, tableOk: true, owner: false, ownerFor: null,
    help: { on: false, docked: false, guide: null, w: 460 },
    q: '', screen: '', aud: '', showArch: false, closed: {}, panel: null, form: null, saving: false, saved: '', planOpen: true
};
const trEsc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Scribe links come in several forms: /shared/<slug>, /o/<team>/viewer/<slug>,
// /viewer/<slug>, /embed/<slug>, /embed-preview/<slug>, or a whole <iframe>.
// All carry the same <slug>; the share and embed links are built from it.
const trSlug = u => { const m = String(u || '').match(/scribehow\.com\/(?:[^"'\s?#]*\/)?(?:shared|viewer|embed|embed-preview)\/([^/"'\s?#]+)/i); return m ? m[1] : ''; };
const trShare = u => { const k = trSlug(u); return k ? 'https://scribehow.com/shared/' + k : String(u || '').trim(); };
const trEmbed = u => { const k = trSlug(u); return k ? 'https://scribehow.com/embed-preview/' + k + '?as=slides&size=flexible' : String(u || ''); };
const trClient = () => window.launchpadSupabaseClient || (typeof _supabase !== 'undefined' ? _supabase : null);
const trEmail = () => String(window.__currentUserEmail || '').toLowerCase();
const TR_ICON = '<svg width="18" height="18" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M2 7.5 10 4l8 3.5-8 3.5-8-3.5Z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M5.5 9.2v3.6c1.2 1.1 2.8 1.7 4.5 1.7s3.3-.6 4.5-1.7V9.2M18 7.5v4.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>';
const TR_PLAY = '<svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M5 3.5v9l7.5-4.5L5 3.5Z"/></svg>';

// ---------- Data ----------
function trLoad(force) {
    if (trUI.loading && !force) return trUI.loading;
    trUI.loading = (async () => {
        const sb = trClient();
        if (!sb) { trUI.rows = TR_FALLBACK; trUI.tableOk = false; trUI.loaded = true; return; }
        const { data, error } = await sb.from('launchpad_trainings').select('*').order('id', { ascending: true });
        if (error) { trUI.rows = TR_FALLBACK; trUI.tableOk = false; }
        else { trUI.rows = data || []; trUI.tableOk = true; }
        trUI.loaded = true;
        await trCheckOwner();
    })().catch(e => { console.warn('Trainings could not be loaded', e); trUI.rows = TR_FALLBACK; trUI.tableOk = false; trUI.loaded = true; });
    return trUI.loading;
}
async function trCheckOwner() {
    const email = trEmail();
    if (!email) { trUI.owner = false; trUI.ownerFor = null; return; }
    if (trUI.ownerFor === email) return;
    trUI.ownerFor = email;
    try { const { data, error } = await trClient().rpc('lp_is_platform_owner'); trUI.owner = !error && data === true; }
    catch (e) { trUI.owner = false; }
}
// Current versions: rows nothing supersedes.
function trCurrent() {
    const sup = new Set(trUI.rows.filter(r => r.supersedes_id).map(r => r.supersedes_id));
    return trUI.rows.filter(r => !sup.has(r.id));
}
function trChain(row) {
    const byId = new Map(trUI.rows.map(r => [r.id, r]));
    const out = [row]; let x = row; const seen = new Set([row.id]);
    while (x.supersedes_id && byId.has(x.supersedes_id) && !seen.has(x.supersedes_id)) { x = byId.get(x.supersedes_id); seen.add(x.id); out.push(x); }
    return out;
}
function trSees(aud) {
    if (trUI.owner) return true;
    const signedIn = !!trEmail();
    const role = window.userRole;
    if (aud === 'everyone') return true;
    if (aud === 'signed_in') return signedIn;
    if (aud === 'ca_staff') return signedIn && /@criticalarccx\.com$/.test(trEmail());
    if (aud === 'editors_admins') return role === 'editor' || role === 'admin';
    if (aud === 'admins') return role === 'admin';
    return false;
}
function trViewerText() {
    if (!trEmail()) return 'Showing what signed-out visitors see.';
    const parts = [];
    if (trUI.owner) parts.push('LaunchPad admin');
    if (/@criticalarccx\.com$/.test(trEmail())) parts.push('Critical Arc staff');
    if (window.userRole) parts.push('project ' + window.userRole);
    const name = (typeof lpDisplayName === 'function' ? lpDisplayName(trEmail()) : trEmail()) || trEmail();
    return `Showing what ${name} can see${parts.length ? ': ' + parts.join(', ') : ''}.`;
}

// ---------- Help panel ----------
function trScreenKey() {
    const shown = id => { const el = document.getElementById(id); return el && el.offsetParent !== null; };
    if (shown('auth-prompt')) return 'signin';
    const pp = document.querySelector('.lp-pp'); if (pp && pp.offsetParent !== null) return 'picker';
    const v = window.__currentView || 'schedule';
    return { tamperseals: 'seals', trainings: 'library' }[v] || v;
}
function trHelpGuides(screen) {
    return trCurrent().filter(r => r.status === 'active' && (r.screen_key === screen || (r.screen_key === 'nav' && screen !== 'signin' && screen !== 'picker')) && trSees(r.audience))
        .sort((a, b) => (a.screen_key === 'nav') - (b.screen_key === 'nav') || String(a.section_key || '').localeCompare(String(b.section_key || '')) || a.sort_order - b.sort_order);
}
async function lpHelpOpen() {
    trUI.help.on = true;
    trUI.help.guide = null;
    trUI.help.screen = trScreenKey();
    trRenderHelp();
    await trLoad();
    trRenderHelp();
}
function lpHelpClose() {
    trUI.help.on = false;
    trUI.help.guide = null;
    document.body.classList.remove('hw-docked');
    trRenderHelp();
}
function trRenderHelp() {
    let root = document.getElementById('hw-root');
    if (!root) { root = document.createElement('div'); root.id = 'hw-root'; document.body.appendChild(root); }
    const h = trUI.help;
    if (!h.on) { root.innerHTML = ''; return; }
    const H = TR_HELP[h.screen] || TR_HELP.schedule;
    const guides = trUI.loaded ? trHelpGuides(h.screen) : [];
    const gd = h.guide != null ? guides[h.guide] : null;
    const w = Math.max(360, Math.min(760, h.w));
    document.body.classList.toggle('hw-docked', h.docked);
    document.body.style.setProperty('--hw-w', w + 'px');
    const meta = r => 'Scribe · ' + (r.section_key ? (TR_SECTION_LABEL[r.screen_key + ':' + r.section_key] || r.section_key) + ' · ' : '') + (r.screen_key === 'nav' ? 'Every screen · ' : '') + (TR_AUD_LABEL[r.audience] || r.audience);
    root.innerHTML = `
      <div class="${h.docked ? 'hw-back-clear' : 'hw-back-dim'}" data-hw="close"></div>
      <section class="hw-panel ${h.docked ? 'hw-dock' : 'hw-modal'}" role="dialog" aria-modal="${!h.docked}" aria-labelledby="hw-title"${h.docked ? ` style="width: ${w}px;"` : ''}>
        ${h.docked ? '<div class="hw-resize" title="Drag to resize" data-hw="resize"></div>' : ''}
        <header class="hw-head">
          <span class="hw-mark">${TR_ICON}</span>
          <h2 id="hw-title">${trEsc(H[0])} Help &amp; Training</h2>
          <button type="button" class="hw-ghost" data-hw="dock" title="${h.docked ? 'Return to the centred window' : 'Dock to the side so you can use LaunchPad while following along'}">${h.docked ? 'Undock' : 'Dock'}</button>
          <button type="button" class="hw-x" aria-label="Close help" data-hw="close">×</button>
        </header>
        <div class="hw-body">
          ${gd ? `
            <button type="button" class="hw-back" data-hw="back">← Back to overview</button>
            <div class="hw-gtitle">${trEsc(gd.title)}</div>
            <div class="hw-frame-live"><iframe src="${trEsc(trEmbed(gd.scribe_url))}" title="${trEsc(gd.title)}" allow="fullscreen" loading="lazy"></iframe></div>
            <p class="hw-note">Tip: dock this panel to the side so you can follow along while you use LaunchPad.</p>`
        : `
            <p class="hw-desc">${trEsc(H[1])}</p>
            ${H[2].length ? `<div class="hw-chips">${H[2].map(c => `<span class="hw-chip">${trEsc(c)}</span>`).join('')}</div>` : ''}
            ${H[4].length ? `<div class="hw-lab">Tracked per ${trEsc(H[3])}</div><div class="hw-chips">${H[4].map(c => `<span class="hw-chip soft">${trEsc(c)}</span>`).join('')}</div>` : ''}
            <div class="hw-lab">Trainings</div>
            ${!trUI.loaded ? '<div class="hw-empty">Loading trainings…</div>' : guides.length ? guides.map((r, i) => `
              <button type="button" class="hw-guide" data-hw="guide" data-i="${i}"><span class="hw-play">${TR_PLAY}</span><span class="hw-gt">${trEsc(r.title)}<small>${trEsc(meta(r))}</small></span><span class="hw-arrow" aria-hidden="true">›</span></button>`).join('')
            : '<div class="hw-empty">No trainings yet.</div>'}
            <div class="hw-foot"><span>${trEsc(trViewerText())}</span>${trEmail() ? '<a href="#" data-hw="library">Training library' + (trUI.owner ? ' &amp; manage' : '') + ' →</a>' : ''}</div>`}
        </div>
      </section>`;
    const panel = root.querySelector('.hw-panel');
    root.onclick = e => {
        const a = e.target.closest('[data-hw]'); if (!a) return;
        const k = a.dataset.hw;
        if (k === 'close') lpHelpClose();
        else if (k === 'dock') { h.docked = !h.docked; trRenderHelp(); }
        else if (k === 'back') { h.guide = null; trRenderHelp(); }
        else if (k === 'guide') { h.guide = Number(a.dataset.i); trRenderHelp(); }
        else if (k === 'library') { e.preventDefault(); lpHelpClose(); lpOpenTrainings(); }
    };
    const rz = root.querySelector('[data-hw="resize"]');
    if (rz) rz.onmousedown = ev => {
        ev.preventDefault();
        const mv = m => { h.w = Math.round(window.innerWidth - m.clientX); const p = root.querySelector('.hw-panel'); const ww = Math.max(360, Math.min(760, h.w)); if (p) p.style.width = ww + 'px'; document.body.style.setProperty('--hw-w', ww + 'px'); };
        const up = () => { window.removeEventListener('mousemove', mv); window.removeEventListener('mouseup', up); };
        window.addEventListener('mousemove', mv); window.addEventListener('mouseup', up);
    };
    if (!h.docked && panel && !panel.contains(document.activeElement)) { const f = panel.querySelector('.hw-back, .hw-guide, .hw-x'); if (f) f.focus(); }
}
document.addEventListener('keydown', e => { if (e.key === 'Escape' && trUI.help.on) lpHelpClose(); });

function trEnsureHelpButton() {
    if (document.getElementById('hw-wrap')) return;
    const wrap = document.createElement('div');
    wrap.id = 'hw-wrap';
    wrap.className = 'hw-wrap';
    wrap.innerHTML = '<button type="button" class="hw-btn" aria-label="Help and training" onclick="lpHelpOpen()"><svg width="22" height="22" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M7.5 7.5a2.5 2.5 0 1 1 3.6 2.24c-.66.33-1.1.98-1.1 1.71V12" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/><circle cx="10" cy="15" r="1.1" fill="currentColor"/></svg></button><span class="hw-tip">Help</span>';
    document.body.appendChild(wrap);
}

// ---------- Trainings page (library) ----------
function lpOpenTrainings() {
    let view = document.getElementById('trainings-view');
    if (!view) {
        const anchor = document.getElementById('feedback-view');
        view = document.createElement('div');
        view.id = 'trainings-view';
        view.style.display = 'none';
        view.innerHTML = '<div id="tr-ds" class="lp-ds eq-ds tr-ds"></div>';
        if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(view, anchor); else (document.getElementById('app-body') || document.body).appendChild(view);
    }
    const btn = document.createElement('button');
    btn.innerHTML = `<span class="nav-icon">${TR_ICON}</span>`;
    switchMainView('trainings', btn);
}
if (typeof PAGE_BANDS === 'object') PAGE_BANDS.trainings = { title: 'Trainings', desc: 'Every Scribe training in LaunchPad, for every project. LaunchPad admins add and order them; each person sees the ones meant for them.' };
if (typeof switchMainView === 'function') {
    const _trSwitch = switchMainView;
    switchMainView = function (viewType, btn) {
        const tv = document.getElementById('trainings-view');
        if (tv) tv.style.display = 'none';
        _trSwitch(viewType, btn);
        if (viewType === 'trainings' && tv) {
            tv.style.display = 'block';
            trRenderLib();
            trLoad(true).then(trRenderLib);
        }
    };
}
if (typeof schedBandActions === 'function') {
    const _trBand = schedBandActions;
    schedBandActions = function (viewType) {
        _trBand(viewType);
        if (viewType !== 'trainings') return;
        const box = document.getElementById('page-band-actions');
        if (box) box.innerHTML = trUI.owner && trUI.tableOk ? '<button type="button" class="btn btn-primary" onclick="trOpenForm()"><svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M8 3v10M3 8h10" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>Add training</button>' : '';
    };
}

function trRenderLib() {
    const box = document.getElementById('tr-ds');
    if (!box) return;
    if (typeof schedBandActions === 'function' && window.__currentView === 'trainings') schedBandActions('trainings');
    if (!trUI.loaded) { box.innerHTML = '<div class="lp-empty">Loading trainings…</div>'; return; }
    const canEdit = trUI.owner && trUI.tableOk;
    const cur = trCurrent();
    const archCount = cur.filter(r => r.status === 'archived').length;
    const q = trUI.q.trim().toLowerCase();
    const vis = cur.filter(r => (canEdit || trSees(r.audience)) && (trUI.showArch || r.status === 'active') &&
        (!trUI.screen || r.screen_key === trUI.screen) && (!trUI.aud || r.audience === trUI.aud) &&
        (!q || (r.title + ' ' + (TR_SCREEN_LABEL[r.screen_key] || '')).toLowerCase().includes(q)));
    const order = Object.fromEntries(TR_SCREENS.map((s, i) => [s[0], i]));
    const keys = [...new Set(vis.map(r => r.screen_key))].sort((a, b) => (order[a] ?? 99) - (order[b] ?? 99));
    const groups = keys.map(k => {
        const list = vis.filter(r => r.screen_key === k);
        const secs = [...new Set(list.map(r => r.section_key || ''))].sort();
        const open = !trUI.closed[k];
        return `<section class="al-card tr-grp">
          <button type="button" class="tr-grp-head" aria-expanded="${open}" data-tr="toggle" data-k="${trEsc(k)}"><span class="caret${open ? ' open' : ''}">›</span><span class="tr-grp-t">${trEsc(TR_SCREEN_LABEL[k] || k)}</span><span class="lp-muted">${list.length} training${list.length === 1 ? '' : 's'}</span></button>
          ${open ? secs.map(sec => {
            const rows = list.filter(r => (r.section_key || '') === sec).sort((a, b) => a.sort_order - b.sort_order || a.id - b.id);
            return `${sec ? `<div class="tr-sec">${trEsc(TR_SECTION_LABEL[k + ':' + sec] || sec)}</div>` : ''}${rows.map((r, i) => `
              <div class="tr-row${r.status === 'archived' ? ' is-arch' : ''}">
                ${canEdit ? `<span class="tr-mv"><button type="button" class="tr-ib" aria-label="Move ${trEsc(r.title)} up" data-tr="up" data-id="${r.id}"${i === 0 ? ' disabled' : ''}>▲</button><button type="button" class="tr-ib" aria-label="Move ${trEsc(r.title)} down" data-tr="down" data-id="${r.id}"${i === rows.length - 1 ? ' disabled' : ''}>▼</button></span>` : ''}
                <span class="tr-ord">${i + 1}</span>
                <span class="tr-tt"><span class="tr-tt-t">${trEsc(r.title)}</span><span class="lp-muted">${trEsc(r.created_at ? `Updated ${schedFmtDate(new Date(r.created_at))}${r.created_by && r.created_by !== 'system' ? ' by ' + (typeof lpDisplayName === 'function' ? lpDisplayName(r.created_by) : r.created_by) : ''}` : 'Built-in list (the trainings table could not be read)')}</span></span>
                <span class="tr-aud tr-aud-${trEsc(r.audience)}">${trEsc(TR_AUD_LABEL[r.audience] || r.audience)}</span>
                ${r.status === 'archived' ? '<span class="tr-arch">Archived</span>' : ''}
                <span class="tr-acts">
                  <button type="button" class="btn btn-outline tr-sm" data-tr="preview" data-id="${r.id}">Preview</button>
                  ${canEdit ? `<button type="button" class="btn btn-outline tr-sm" data-tr="edit" data-id="${r.id}">Edit</button>
                  <button type="button" class="btn btn-outline tr-sm" data-tr="history" data-id="${r.id}">History (${trChain(r).length})</button>
                  <button type="button" class="btn btn-outline tr-sm" data-tr="arch" data-id="${r.id}">${r.status === 'archived' ? 'Restore' : 'Archive'}</button>` : ''}
                </span>
              </div>`).join('')}`;
          }).join('') : ''}
        </section>`;
    }).join('');
    const planned = canEdit ? trPlannedOpen().filter(p => (!trUI.screen || p.screen_key === trUI.screen) && (!trUI.aud || p.audience === trUI.aud) &&
        (!q || (p.title + ' ' + p.key + ' ' + (TR_SCREEN_LABEL[p.screen_key] || '')).toLowerCase().includes(q))) : [];
    const planHtml = planned.length ? `<section class="al-card tr-grp tr-plan">
          <button type="button" class="tr-grp-head" aria-expanded="${trUI.planOpen}" data-tr="plantoggle"><span class="caret${trUI.planOpen ? ' open' : ''}">›</span><span class="tr-grp-t">Planned trainings</span><span class="lp-muted">${planned.length} still to record · only LaunchPad admins see this list</span></button>
          ${trUI.planOpen ? planned.map(p => `
            <div class="tr-row">
              <span class="tr-key">${trEsc(p.key)}</span>
              <span class="tr-tt"><span class="tr-tt-t">${trEsc(p.title)}</span><span class="lp-muted">${trEsc(TR_SCREEN_LABEL[p.screen_key] || p.screen_key)}${p.section_key ? ' · ' + trEsc(TR_SECTION_LABEL[p.screen_key + ':' + p.section_key] || p.section_key) : ''} · ${trEsc(TR_EPIC_LABEL[p.epic] || p.epic)} (${trEsc(p.epic)})</span></span>
              <span class="tr-aud tr-aud-${trEsc(p.audience)}">${trEsc(TR_AUD_LABEL[p.audience] || p.audience)}</span>
              <span class="tr-plan-tag">No Scribe yet</span>
              <span class="tr-acts"><button type="button" class="btn btn-outline tr-sm" data-tr="plan" data-key="${trEsc(p.key)}">Add Scribe</button></span>
            </div>`).join('') : ''}
        </section>` : '';
    box.innerHTML = `
      ${!trUI.tableOk ? `<div class="banner" role="note"><span>${trUI.owner || window.userRole === 'admin' ? 'Trainings need a one-time database setup: run sync/trainings.sql in Supabase. Until then this list shows the built-in LaunchPad guides.' : 'This is the built-in list of LaunchPad guides.'}</span></div>` : ''}
      ${trUI.saved ? `<span class="tr-saved" role="status">${trEsc(trUI.saved)}</span>` : ''}
      <div class="filter-dock"><div class="lp-tb-row">
        <div style="flex: 1 1 220px; max-width: 360px;"><label for="tr-q" class="lp-sr">Search trainings</label><input id="tr-q" class="input" type="search" placeholder="Search trainings" value="${trEsc(trUI.q)}"></div>
        <label class="lp-sr" for="tr-screen">Screen</label><select id="tr-screen" class="input" style="width: auto; min-width: 180px;"><option value="">All screens</option>${TR_SCREENS.map(s => `<option value="${s[0]}"${trUI.screen === s[0] ? ' selected' : ''}>${trEsc(s[1])}</option>`).join('')}</select>
        <label class="lp-sr" for="tr-aud">Audience</label><select id="tr-aud" class="input" style="width: auto; min-width: 180px;"><option value="">All audiences</option>${TR_AUD.map(a => `<option value="${a[0]}"${trUI.aud === a[0] ? ' selected' : ''}>${trEsc(a[1])}</option>`).join('')}</select>
        ${canEdit ? `<button type="button" class="btn btn-outline toggle${trUI.showArch ? ' on' : ''}" aria-pressed="${trUI.showArch}" data-tr="showarch">Show archived (${archCount})</button>` : ''}
        <span class="lp-muted lp-count">${vis.length} training${vis.length === 1 ? '' : 's'}</span>
      </div></div>
      ${groups || `<div class="lp-empty">No trainings match.${canEdit ? ' Use "Add training" to add one.' : ''}</div>`}
      ${planHtml}`;
    box.onclick = e => {
        const a = e.target.closest('[data-tr]'); if (!a) return;
        const id = Number(a.dataset.id);
        const row = trUI.rows.find(r => r.id === id);
        switch (a.dataset.tr) {
            case 'toggle': trUI.closed[a.dataset.k] = !trUI.closed[a.dataset.k]; trRenderLib(); break;
            case 'showarch': trUI.showArch = !trUI.showArch; trRenderLib(); break;
            case 'plantoggle': trUI.planOpen = !trUI.planOpen; trRenderLib(); break;
            case 'plan': { const p = TR_PLANNED.find(x => x.key === a.dataset.key); if (p) trOpenForm(null, p); break; }
            case 'preview': trOpenPreview(row); break;
            case 'edit': trOpenForm(row); break;
            case 'history': trOpenHistory(row); break;
            case 'arch': trSaveVersion(row, { status: row.status === 'archived' ? 'active' : 'archived' }, row.status === 'archived' ? 'Restored' : 'Archived'); break;
            case 'up': case 'down': trMove(row, a.dataset.tr === 'up' ? -1 : 1); break;
        }
    };
    const qi = box.querySelector('#tr-q');
    if (qi) qi.oninput = () => { trUI.q = qi.value; clearTimeout(trUI._t); trUI._t = setTimeout(() => { trRenderLib(); const n = document.getElementById('tr-q'); if (n) { n.focus(); n.setSelectionRange(n.value.length, n.value.length); } }, 250); };
    const sc = box.querySelector('#tr-screen'); if (sc) sc.onchange = () => { trUI.screen = sc.value; trRenderLib(); };
    const au = box.querySelector('#tr-aud'); if (au) au.onchange = () => { trUI.aud = au.value; trRenderLib(); };
}

function trDrawer(title, body) {
    const el = schedEnsureDrawer();
    schedDrawerRowId = null;
    el.innerHTML = `<div class="al-card lp-drawer-card"><div class="lp-drawer-top"><span class="lbl">${trEsc(title)}</span><button type="button" class="icon-btn" aria-label="Close" onclick="schedCloseDrawer()">${SCHED_ICON_X}</button></div>${body}</div>`;
    el.hidden = false;
    el.scrollTop = 0;
    return el;
}
function trOpenPreview(r) {
    if (!r) return;
    trDrawer('Preview', `<h2 class="tr-h2">${trEsc(r.title)}</h2>
      <div class="hw-frame-live tr-frame"><iframe src="${trEsc(trEmbed(r.scribe_url))}" title="${trEsc(r.title)}" allow="fullscreen" loading="lazy"></iframe></div>
      <p class="lp-muted" style="margin: 0;">${trEsc(TR_SCREEN_LABEL[r.screen_key] || r.screen_key)}${r.section_key ? ' · ' + trEsc(TR_SECTION_LABEL[r.screen_key + ':' + r.section_key] || r.section_key) : ''} · ${trEsc(TR_AUD_LABEL[r.audience] || r.audience)}</p>`);
}
function trOpenHistory(r) {
    if (!r) return;
    const chain = trChain(r);
    trDrawer('History', `<p class="lp-muted" style="margin: 0;">Every saved version of this training, newest first. Nothing is ever deleted.</p>
      ${chain.map((v, i) => `<div class="tr-ver${i === 0 ? ' cur' : ''}"><span class="tr-vt">${i === 0 ? 'Current' : 'Version ' + (chain.length - i)}${v.status === 'archived' ? ' · archived' : ''}</span><span class="tr-tt-t">${trEsc(v.title)}</span>
        <span class="lp-muted">${v.created_at ? trEsc(schedFmtDate(new Date(v.created_at))) : ''}${v.created_by ? ' · ' + trEsc(v.created_by) : ''} · ${trEsc(TR_SCREEN_LABEL[v.screen_key] || v.screen_key)} · ${trEsc(TR_AUD_LABEL[v.audience] || v.audience)} · order ${v.sort_order}</span><code>${trEsc(v.scribe_url)}</code></div>`).join('')}`);
}
function trOpenForm(r, plan) {
    if (!trUI.owner || !trUI.tableOk) return;
    const src = r || plan || null;
    const f = trUI.form = { row: r || null, url: r ? r.scribe_url : '', title: src ? src.title : '', screen: src ? src.screen_key : 'schedule', section: src ? (src.section_key || '') : '', aud: src ? src.audience : 'signed_in', err: '' };
    const secs = (TR_SCREENS.find(s => s[0] === f.screen) || [, , []])[2];
    const el = trDrawer(r ? 'Edit training' : 'Add training', `
      ${r ? `<div class="tr-note">Saving creates a new version that replaces “${trEsc(r.title)}”. The old version stays in History.</div>` : ''}
      ${plan ? `<div class="tr-note">Planned in ${trEsc(plan.key)}. Paste the Scribe link posted on that item; screen, section and audience are filled in from the plan.</div>` : ''}
      <form id="tr-form" class="lp-form" novalidate>
        <label class="lp-field"><span class="lbl">Scribe link *</span><input name="url" class="input" type="url" placeholder="https://scribehow.com/shared/…" value="${trEsc(f.url)}"><span class="lp-help">Paste the Scribe share, viewer or embed link (or the whole embed code). It's saved as the share link.</span></label>
        <label class="lp-field"><span class="lbl">Title *</span><input name="title" class="input" type="text" maxlength="160" value="${trEsc(f.title)}"></label>
        <label class="lp-field"><span class="lbl">Screen *</span><select name="screen" class="input">${TR_SCREENS.map(s => `<option value="${s[0]}"${f.screen === s[0] ? ' selected' : ''}>${trEsc(s[1])}</option>`).join('')}</select></label>
        <label class="lp-field" id="tr-sec-wrap"${secs.length ? '' : ' hidden'}><span class="lbl">Section</span><select name="section" class="input"><option value="">Whole screen</option>${secs.map(x => `<option value="${x[0]}"${f.section === x[0] ? ' selected' : ''}>${trEsc(x[1])}</option>`).join('')}</select></label>
        <fieldset class="lp-field tr-aud-set"><legend class="lbl">Audience *</legend>${TR_AUD.map(a => `<label class="tr-radio"><input type="radio" name="aud" value="${a[0]}"${f.aud === a[0] ? ' checked' : ''}><span><b>${trEsc(a[1])}</b><small>${trEsc(a[2])}</small></span></label>`).join('')}</fieldset>
        <p class="fb-err" id="tr-err" role="alert" hidden></p>
        <div class="lp-drawer-actions"><button type="submit" class="btn btn-primary" id="tr-save">${r ? 'Save new version' : 'Add training'}</button><button type="button" class="btn btn-secondary" onclick="schedCloseDrawer()">Cancel</button></div>
      </form>`);
    const form = el.querySelector('#tr-form');
    form.screen.onchange = () => {
        const s = (TR_SCREENS.find(x => x[0] === form.screen.value) || [, , []])[2];
        const wrap = document.getElementById('tr-sec-wrap');
        wrap.hidden = !s.length;
        form.section.innerHTML = '<option value="">Whole screen</option>' + s.map(x => `<option value="${x[0]}">${trEsc(x[1])}</option>`).join('');
    };
    form.onsubmit = e => {
        e.preventDefault();
        const err = m => { const p = document.getElementById('tr-err'); p.textContent = m; p.hidden = false; };
        const url = trShare(form.url.value.trim());
        const title = form.title.value.trim();
        if (!/^https:\/\/([a-z0-9-]+\.)?scribehow\.com\//i.test(url)) return err('Paste a Scribe link that starts with https://scribehow.com/.');
        if (!title) return err('Give the training a title.');
        const screen = form.screen.value;
        const vals = { title, scribe_url: url, screen_key: screen, section_key: form.section.value || null, audience: form.aud.value };
        if (r) trSaveVersion(r, vals, 'Saved');
        else {
            const same = trCurrent().filter(x => x.screen_key === screen && (x.section_key || '') === (vals.section_key || ''));
            trInsert([Object.assign(vals, { sort_order: same.reduce((m, x) => Math.max(m, x.sort_order), 0) + 1, status: 'active', supersedes_id: null })], 'Added');
        }
    };
    form.url.focus();
}
function trSaveVersion(r, changes, msg) {
    const next = Object.assign({ title: r.title, scribe_url: r.scribe_url, screen_key: r.screen_key, section_key: r.section_key, audience: r.audience, sort_order: r.sort_order, status: r.status }, changes, { supersedes_id: r.id });
    return trInsert([next], msg);
}
function trMove(r, dir) {
    const list = trCurrent().filter(x => x.screen_key === r.screen_key && (x.section_key || '') === (r.section_key || '') && (trUI.showArch || x.status === 'active'))
        .sort((a, b) => a.sort_order - b.sort_order || a.id - b.id);
    const i = list.findIndex(x => x.id === r.id); const j = i + dir;
    if (i < 0 || j < 0 || j >= list.length) return;
    // Re-number the group in its new order; only rows whose number changes get a new version.
    const swapped = list.slice(); [swapped[i], swapped[j]] = [swapped[j], swapped[i]];
    const rows = swapped.map((x, k) => [x, k + 1]).filter(([x, n]) => x.sort_order !== n)
        .map(([x, n]) => ({ title: x.title, scribe_url: x.scribe_url, screen_key: x.screen_key, section_key: x.section_key, audience: x.audience, sort_order: n, status: x.status, supersedes_id: x.id }));
    trInsert(rows, 'Order saved');
}
async function trInsert(rows, msg) {
    if (trUI.saving || !rows.length) return;
    trUI.saving = true;
    try {
        const me = trEmail();
        const { error } = await trClient().from('launchpad_trainings').insert(rows.map(r => Object.assign({}, r, { created_by: me })));
        if (error) {
            console.error('Trainings: save failed', error);
            const p = document.getElementById('tr-err');
            const m = /row-level security/i.test(error.message) ? 'Only LaunchPad admins can change trainings.' : /duplicate key|supersedes_once/i.test(error.message) ? 'Someone else changed this training first. Reload and try again.' : 'Could not save: ' + error.message;
            if (p) { p.textContent = m; p.hidden = false; } else alert(m);
            return;
        }
        schedCloseDrawer();
        trUI.saved = msg + ' · ' + new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
        await trLoad(true);
        trRenderLib();
    } finally {
        trUI.saving = false;
    }
}

// The old per-module help buttons give way to the one help button.
window.addEventListener('load', () => { trEnsureHelpButton(); });
if (document.readyState !== 'loading') trEnsureHelpButton();
