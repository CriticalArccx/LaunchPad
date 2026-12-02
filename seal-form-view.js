// <seal-form-view> — the field-facing Tamper Seal request form.
//
// Used two ways:
//   1. Standalone: seal-form.html loads this module directly and the
//      element reads `?id=<project-uuid>` from the page URL itself — this
//      is the URL printed/shown as a QR code and scanned by field workers
//      with no LaunchPad login at all. This contract (param name `id`,
//      zero dependency on any other script) must keep working exactly as
//      before.
//   2. Embedded: index.html's "Seal Form Preview" tab dynamically imports
//      this module and mounts <seal-form-view project-uuid="..." embedded>
//      directly into the shell, passing the project uuid it already knows
//      and (as an optimization) its own already-authenticated Supabase
//      client instead of letting this element create a second one.
//
// Shadow DOM gives this element its own style/DOM scope so its markup and
// CSS (and the same for the Equipment Tracker / Bridge / Tamper Seals
// elements) can't collide with each other or with the shell, the way four
// separate iframed documents' globals never could either — but as one real
// custom element instead of four extra browsing contexts.

const SUPABASE_URL = 'https://rcnxetcomdrlxvlarqoc.supabase.co';
const SUPABASE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InJjbnhldGNvbWRybHh2bGFycW9jIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzY0NDIyMjksImV4cCI6MjA5MjAxODIyOX0.gP37sT5OrCOVRZXekMrBZHm5mtfnr6JrC2YGflWsDQU';

// Same sensible default as tamperseal.html's own makeDefaultWorkflow, used
// only if no config has ever been saved for this project yet. Pure — no
// instance state — so it stays a plain module function.
function getDefaultWorkflows() {
    return [{
        id: 'default', name: 'Default Workflow', active: true,
        statuses: [
            { id: 'intact', name: 'Intact', color: '#c8e6c9' },
            { id: 'break_requested', name: 'Break Requested (Pending Approval)', color: '#bbdefb' },
            { id: 'break_approved', name: 'Break Approved by CCM', color: '#e1bee7' },
            { id: 'broken_approved', name: 'Broken - CCM Approved', color: '#fff9c4' },
            { id: 'ready_for_reseal', name: 'Ready for Reseal', color: '#ffe0b2' },
            { id: 'replaced_approved', name: 'Replaced (Approved)', color: '#e0e0e0' },
            { id: 'non_approved_break', name: 'Non-Approved Break', color: '#ffcdd2' },
            { id: 'replaced_non_approved', name: 'Replaced (Non-Approved)', color: '#e0e0e0' }
        ],
        transitions: [
            { id: 't1', from: ['intact'], to: 'break_requested', formTrigger: 'break-request' },
            { id: 't2', from: ['break_approved'], to: 'broken_approved', formTrigger: 'break-seals' },
            { id: 't3', from: ['broken_approved'], to: 'ready_for_reseal', formTrigger: 'work-completed' }
        ]
    }];
}

const sectionConfig = {
    'break-request': { title: 'Break Request', subtitle: 'Request approval to break a seal' },
    'break-seals': { title: 'Break Seals', subtitle: 'Log an approved seal break' },
    'work-completed': { title: 'Work Completed', subtitle: 'Mark seals ready for reseal' }
};

// Builds a message that's honest about partial failures — pure, no
// instance state, stays a plain module function.
function buildResultMessage(result, successMessage) {
    const totalProblems = result.skipped.length + result.blocked.length;
    if (totalProblems === 0) return { title: 'Success', message: successMessage };

    const parts = [];
    if (result.skipped.length > 0) {
        parts.push(`No configured transition exists for their current status via this form: ${result.skipped.join(', ')}. Ask your site admin to check the Status Flow settings.`);
    }
    if (result.blocked.length > 0) {
        parts.push(`The database rejected the update for: ${result.blocked.join(', ')}. This usually means a permissions (RLS) policy is missing on this project's Assets table — ask your site admin to check that.`);
    }

    if (!result.anyUpdated) {
        return { title: 'Nothing Updated', message: parts.join(' ') };
    }
    return {
        title: 'Partially Completed',
        message: `${result.updatedCount} seal(s) updated successfully. ${parts.join(' ')}`
    };
}

const STYLE = `
<style>
    /* ArcLab redesign (ARC-532): the canvas Seal Form (sf-*). */
    :host { display: block; font-family: 'Roboto', sans-serif; background: #f3f2ee; color: #141718; }
    .header { padding: 20px 24px 0; max-width: 960px; margin: 0 auto; box-sizing: border-box; }
    .header h1 { margin: 0; font-size: 20px; font-weight: 600; line-height: 1.5; }
    .header p { margin: 2px 0 0; font-size: 14px; line-height: 1.5; color: #6a675f; }
    .container { max-width: 960px; margin: 0 auto; padding: 16px 24px 32px; box-sizing: border-box; display: flex; flex-direction: column; gap: 16px; }
    .card { background: #fff; border: 1px solid #d6d3cb; border-radius: 12px; padding: 20px; box-sizing: border-box; display: flex; flex-direction: column; gap: 16px; }
    .card p { color: #4e4c46; font-size: 14px; line-height: 1.5; margin: 0; }
    label { display: block; font-weight: 600; font-size: 14px; line-height: 1.5; margin: 0 0 6px; }
    input[type=text], input[type=email], input[type=date], textarea, select {
        width: 100%; min-height: 48px; padding: 0 12px; border: 1px solid #c9c6bd; border-radius: 6px; font: 430 16px/1.5 'Roboto', sans-serif; box-sizing: border-box; background: #fff; color: #141718;
    }
    textarea { min-height: 88px; padding: 10px 12px; resize: vertical; }
    input:focus, textarea:focus, select:focus { border-color: var(--lp-ink, #358537); outline: 2px solid #4ebd4f; outline-offset: 0; }
    button.submit-btn {
        min-height: 48px; padding: 0 24px; background: var(--lp-ds-action, #4ebd4f); color: #141718; border: 0; border-radius: 6px;
        font: 600 16px/1.5 'Roboto', sans-serif; cursor: pointer; align-self: flex-start;
    }
    button.submit-btn:hover { filter: brightness(.86); color: #fff; }
    button.submit-btn:disabled { opacity: .45; cursor: not-allowed; filter: none; color: #141718; }
    .success { display: flex; flex-direction: column; align-items: center; gap: 8px; text-align: center; padding: 16px 0 4px; }
    .success .icon { width: 56px; height: 56px; border-radius: 9999px; background: #e4f3e8; color: #22663b; display: inline-flex; align-items: center; justify-content: center; }
    .success .icon svg { width: 28px; height: 28px; }
    .error-box { background: #fbe9e5; color: #a8321f; padding: 10px 12px; border-radius: 6px; font-size: 13.5px; line-height: 1.5; }
    .loading { text-align: center; padding: 48px 20px; color: #6a675f; }
    .empty-note { color: #6a675f; text-align: center; padding: 10px 0; font-size: 14px; margin: 0; }
    .ccm-banner { display: flex; gap: 10px; align-items: flex-start; padding: 12px 14px; border-radius: 8px; background: #fdf1dc; border: 1px solid #f0cf8f; color: #6b4a07; font-size: 14px; line-height: 1.5; font-weight: 500; }
    .ccm-banner svg { flex: none; margin-top: 2px; }
    .form-explainer { padding: 12px 14px; border-radius: 8px; background: #eaf6ea; color: #1f5c33; font-size: 14px; line-height: 1.5; }

    .sf-actions { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(260px, 100%), 1fr)); gap: 12px; }
    .action-btn { display: flex; align-items: center; gap: 14px; text-align: left; min-height: 88px; padding: 16px; border: 1px solid #d6d3cb; border-left-width: 4px; border-radius: 10px; background: #fff; cursor: pointer; font: inherit; color: #141718; width: 100%; box-sizing: border-box; }
    .action-btn:hover { background: #f5faf5; }
    .action-btn:focus-visible { outline: 2px solid #4ebd4f; outline-offset: 2px; }
    .action-break-request { border-left-color: #d08a1a; }
    .action-break-seals { border-left-color: #c2412d; }
    .action-work-completed { border-left-color: #2f7a31; }
    .sf-aicon { width: 44px; height: 44px; flex: none; border-radius: 9999px; display: inline-flex; align-items: center; justify-content: center; background: #f3f2ee; }
    .action-break-request .sf-aicon { color: #a86b0c; background: #fdf1dc; }
    .action-break-seals .sf-aicon { color: #a8321f; background: #fbe9e5; }
    .action-work-completed .sf-aicon { color: #22663b; background: #e4f3e8; }
    .sf-at { flex: 1; display: flex; flex-direction: column; gap: 2px; font-size: 16px; font-weight: 600; }
    .action-btn .sub, .sf-at small { display: block; font-size: 13px; font-weight: 400; color: #6a675f; opacity: 1; margin: 0; }
    .sf-arrow { font-size: 22px; color: #6a675f; }
    .back-link { display: inline-block; align-self: flex-start; background: transparent; border: 0; padding: 4px 0; color: var(--lp-ink, #358537); font: 500 14px 'Roboto', sans-serif; cursor: pointer; text-decoration: none; }
    .back-link:hover { text-decoration: underline; }

    .multiselect-dropdown { position: relative; }
    .multiselect-toggle { display: flex; align-items: center; justify-content: space-between; gap: 8px; width: 100%; min-height: 48px; padding: 0 12px; border: 1px solid #c9c6bd; border-radius: 6px; background: #fff; font: 430 15px/1.4 'Roboto', sans-serif; color: #141718; cursor: pointer; text-align: left; box-sizing: border-box; }
    .multiselect-toggle:focus-visible { outline: 2px solid #4ebd4f; }
    .multiselect-panel { display: none; position: absolute; top: calc(100% + 4px); left: 0; right: 0; z-index: 20; flex-direction: column; gap: 8px; padding: 10px; border: 1px solid #d6d3cb; border-radius: 8px; background: #fff; box-shadow: 0 8px 20px rgba(20, 23, 24, .12); max-height: 300px; overflow-y: auto; }
    .multiselect-panel.open { display: flex; }
    .multiselect-search { width: 100%; min-height: 40px; padding: 0 10px; border: 1px solid #b2aea4; border-radius: 6px; font: 430 14px 'Roboto', sans-serif; box-sizing: border-box; position: sticky; top: 0; background: #fff; z-index: 2; margin: 0; }
    .multiselect-options { display: flex; flex-direction: column; border: 1px solid #e7e5df; border-radius: 6px; }
    .seal-check { display: flex; align-items: center; gap: 10px; padding: 9px 10px; border-bottom: 1px solid #e7e5df; font-size: 14px; font-weight: 430; cursor: pointer; margin: 0; min-height: 44px; box-sizing: border-box; }
    .seal-check:hover { background: #f3f2ee; }
    .seal-check:last-child { border-bottom: none; }
    .seal-check input { accent-color: var(--lp-ink, #358537); width: 17px; height: 17px; flex: none; min-height: 0; }
    .new-seal-box { display: flex; flex-direction: column; gap: 8px; padding: 12px; border: 1px dashed #d08a1a; border-radius: 8px; background: #fdf6ea; }
    .new-seal-box p { margin: 0; font-size: 13px; font-weight: 600; color: #8a5a0a; }
    .new-seal-box button { min-height: 44px; padding: 0 16px; background: #fff; color: #141718; border: 1px solid #b2aea4; border-radius: 6px; font: 600 14px 'Roboto', sans-serif; cursor: pointer; }
    @media (max-width: 640px) { .header { padding: 16px 16px 0; } .container { padding: 12px 16px 24px; } }
    /* Dark mode (product owner, 2026-12-01): :host(.dark). Inside LaunchPad
       it follows the app's Dark mode; the public page follows the device
       setting until the person picks with the button in the header. */
    :host(.dark) { background: #141718; color: #f3f2ee; color-scheme: dark; }
    :host(.dark) .header p, :host(.dark) .loading, :host(.dark) .empty-note, :host(.dark) .action-btn .sub, :host(.dark) .sf-at small, :host(.dark) .sf-arrow { color: #b2aea4; }
    :host(.dark) .card, :host(.dark) .action-btn, :host(.dark) .multiselect-panel { background: #1c1f21; border-color: #3a3f42; color: #f3f2ee; }
    :host(.dark) .card p { color: #d6d3cb; }
    :host(.dark) input[type=text], :host(.dark) input[type=email], :host(.dark) input[type=date], :host(.dark) textarea, :host(.dark) select,
    :host(.dark) .multiselect-toggle, :host(.dark) .multiselect-search, :host(.dark) .new-seal-box button { background: #24272a; color: #f3f2ee; border-color: #4a4f52; }
    :host(.dark) .action-btn:hover, :host(.dark) .seal-check:hover { background: #24272a; }
    :host(.dark) .sf-aicon { background: #24272a; }
    :host(.dark) .action-break-request .sf-aicon { color: #f0c46a; background: #3a2e14; }
    :host(.dark) .action-break-seals .sf-aicon { color: #f19a8a; background: #3d1d18; }
    :host(.dark) .action-work-completed .sf-aicon { color: #8fd6a2; background: #173222; }
    :host(.dark) .ccm-banner { background: #3a2e14; border-color: #6b5320; color: #f6dca0; }
    :host(.dark) .form-explainer { background: #173222; color: #bfe6c8; }
    :host(.dark) .error-box { background: #3d1d18; color: #f6b5a8; }
    :host(.dark) .success .icon { background: #173222; color: #8fd6a2; }
    :host(.dark) .new-seal-box { background: #2b2414; border-color: #b9821f; }
    :host(.dark) .new-seal-box p { color: #f0c46a; }
    :host(.dark) .back-link { color: #8fd6a2; }
    .sf-theme { position: absolute; top: 16px; right: 16px; min-height: 40px; padding: 0 14px; border: 1px solid #b2aea4; border-radius: 6px; background: transparent; color: inherit; font: 500 14px 'Roboto', sans-serif; cursor: pointer; }
    :host(.dark) .sf-theme { border-color: #6a675f; }
    :host([embedded]) .sf-theme { display: none; }
    :host { position: relative; }
    @media (max-width: 640px) { .sf-theme { top: 12px; right: 12px; } .header { padding-right: 120px; } }
</style>
`;

const MARKUP = `
<button type="button" class="sf-theme" id="sf-theme" aria-pressed="false">Dark mode</button>
<div class="header">
    <h1 id="form-title">Seal Form</h1>
    <p id="form-subtitle">Loading...</p>
</div>
<div class="container">
    <div class="ccm-banner" role="note"><svg width="18" height="18" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M8 2 1.5 13.5h13L8 2Z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><path d="M8 6.5v3M8 11.5h.01" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg><span>Contact the Chain of Custody Manager (CCM) before breaking any seal. Do not break a seal without an approved break request on file.</span></div>
    <div id="app-content" class="loading">Loading...</div>
</div>
`;

export class SealFormView extends HTMLElement {
    constructor() {
        super();
        this.attachShadow({ mode: 'open' });
        this._outsideClickHandler = this._handleOutsideClick.bind(this);

        this.PROJECT_ID = '';
        this.PROJECT_KEY = '';
        this.SITE_NAME = '';
        this.sectionFilterStatuses = { 'break-request': null, 'break-seals': null, 'work-completed': null };
        this.allSeals = [];
        this.scriptUrl = '';
        this.newlyCreatedSeals = [];
        this.workflows = [];
        this.globalStatusOrder = [];
    }

    connectedCallback() {
        if (this._mounted) return; // re-entrant connect (e.g. node moved) shouldn't re-init
        this._mounted = true;
        this._resolveParams();
        this.shadowRoot.innerHTML = STYLE + MARKUP;
        this._initTheme();
        this._initSupabase();
        document.addEventListener('click', this._outsideClickHandler);
        this.init();
    }

    // Embedded in LaunchPad: the app sets the .dark class (setChromeDark).
    // Public page: the saved choice on this device, else the device setting.
    _initTheme() {
        const btn = this.$('sf-theme');
        const apply = dark => { this.classList.toggle('dark', dark); if (btn) { btn.setAttribute('aria-pressed', String(dark)); btn.textContent = dark ? 'Light mode' : 'Dark mode'; } };
        if (this.hasAttribute('embedded')) {
            apply(document.body.classList.contains('dark-mode'));
            return;
        }
        let saved = null;
        try { saved = localStorage.getItem('launchpad_sealform_theme'); } catch (e) { /* storage blocked */ }
        const mq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
        apply(saved ? saved === 'dark' : !!(mq && mq.matches));
        if (mq && mq.addEventListener) mq.addEventListener('change', e => { let s = null; try { s = localStorage.getItem('launchpad_sealform_theme'); } catch (x) {} if (!s) apply(e.matches); });
        if (btn) btn.onclick = () => {
            const dark = !this.classList.contains('dark');
            apply(dark);
            try { localStorage.setItem('launchpad_sealform_theme', dark ? 'dark' : 'light'); } catch (e) { /* storage blocked */ }
            document.body.style.background = dark ? '#141718' : '';
        };
        document.body.style.background = this.classList.contains('dark') ? '#141718' : '';
    }

    disconnectedCallback() {
        document.removeEventListener('click', this._outsideClickHandler);
    }

    _resolveParams() {
        const qp = new URLSearchParams(window.location.search);
        this.PROJECT_ID = this.getAttribute('project-uuid') || qp.get('id') || '';
    }

    _initSupabase() {
        const injected = this.supabaseClient || window.launchpadSupabaseClient;
        this._supabase = injected || window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
    }

    // Shadow-scoped DOM helpers — replace the old document.getElementById /
    // document.querySelectorAll so lookups can't collide with the shell's
    // own ids or the other three views' shadow trees.
    $(id) { return this.shadowRoot.getElementById(id); }
    $$(sel) { return this.shadowRoot.querySelectorAll(sel); }

    // Called at the start of every submit*() handler and again on its
    // every failure path (never on success — showSuccess() replaces the
    // whole form, button included, so there's nothing left to re-enable)
    // — per request, the form stayed fully editable and the Submit button
    // stayed clickable for the entire multi-second chain of sequential
    // inserts/notifications each handler runs, which could be double-
    // submitted or edited mid-flight with nothing to show it was even
    // working. Locks every field and the submit button itself, swapping
    // the button's own label for "Submitting…" (restored from
    // data-original-label on the way back out) rather than a generic one,
    // so a project's three differently-worded buttons ("Submit Break
    // Request", "Log Seal Break", "Notify Ready for Reseal") still read
    // naturally while busy.
    setFormBusy(busy) {
        const btn = this.$$('.submit-btn')[0];
        if (btn) {
            if (busy) {
                if (!btn.dataset.originalLabel) btn.dataset.originalLabel = btn.textContent;
                btn.textContent = 'Submitting…';
            } else if (btn.dataset.originalLabel) {
                btn.textContent = btn.dataset.originalLabel;
            }
            btn.disabled = busy;
        }
        this.$$('.card input, .card select, .card textarea').forEach(el => { el.disabled = busy; });
    }

    // The CCM hears about Break Requests and Ready for Reseal in one email
    // a day (ARC-323): this adds a row to launchpad_seal_notifications, and
    // apps-script/SealDigest.gs sends the digest at the time set in Tamper
    // Seal Settings -> Notifications. The form used to call the project's
    // Apps Script (?action=notifyCCM) and wait many seconds for it before
    // showing the success screen. Best-effort, like the other logs: the
    // seal's own status change is what counts.
    async queueCcmNotification(event, fields) {
        try {
            const { error } = await this._supabase.from('launchpad_seal_notifications')
                .insert([{ project_key: this.PROJECT_KEY, event, ...fields }]);
            if (error) console.warn('CCM digest entry not saved (the submit itself was still saved):', error);
        } catch (e) { console.warn('CCM digest entry not saved (the submit itself was still saved):', e); }
    }

    // Best-effort log inserts. supabase-js reports a failed insert in
    // { error } rather than throwing, so both are checked.
    async logInsert(table, rows, what) {
        try {
            const { error } = await this._supabase.from(this.T(table)).insert(rows);
            if (error) console.warn(`${table} log insert failed (${what} itself was still saved):`, error);
        } catch (e) { console.warn(`${table} log insert failed (${what} itself was still saved):`, e); }
    }

    // A document-level click listener sees `event.target` retargeted to
    // this element itself (Shadow DOM retargeting), not the actual element
    // that was clicked inside the shadow tree — composedPath() is the
    // correct way to find the real originating element from outside.
    _handleOutsideClick(e) {
        const insideDropdown = e.composedPath().some(el => el.classList && el.classList.contains('multiselect-dropdown'));
        if (!insideDropdown) {
            this.$$('.multiselect-panel.open').forEach(p => p.classList.remove('open'));
        }
    }

    T(table) { return `${this.PROJECT_KEY}${table}`; }

    getActiveWorkflows() {
        const active = this.workflows.filter(w => w.active);
        return active.length > 0 ? active : (this.workflows[0] ? [this.workflows[0]] : []);
    }

    getActiveStatuses() {
        const seen = new Set();
        const result = [];
        this.getActiveWorkflows().forEach(w => {
            w.statuses.forEach(s => {
                const key = s.name.toLowerCase();
                if (!seen.has(key)) { seen.add(key); result.push(s); }
            });
        });
        if (this.globalStatusOrder.length === 0) return result;
        return result.slice().sort((a, b) => {
            const ai = this.globalStatusOrder.indexOf(a.name.toLowerCase());
            const bi = this.globalStatusOrder.indexOf(b.name.toLowerCase());
            if (ai === -1 && bi === -1) return 0;
            if (ai === -1) return 1;
            if (bi === -1) return -1;
            return ai - bi;
        });
    }

    // Resolves each transition's internal status ids to their actual
    // NAMES — a seal's current status is stored/matched by name, and a
    // status id is only meaningful within the one workflow it belongs to.
    getActiveTransitions() {
        const result = [];
        this.getActiveWorkflows().forEach(w => {
            w.transitions.forEach(t => {
                const toStatus = w.statuses.find(s => s.id === t.to);
                if (!toStatus) return;
                // "from" is normally an array (a trigger can require
                // any of several previous statuses) — this also handles
                // an older save where it was still a single value.
                const fromIds = Array.isArray(t.from) ? t.from : [t.from];
                fromIds.forEach(fromId => {
                    const fromStatus = w.statuses.find(s => s.id === fromId);
                    if (fromStatus) {
                        result.push({ fromName: fromStatus.name, toName: toStatus.name, formTrigger: t.formTrigger || '' });
                    }
                });
            });
        });
        return result;
    }

    // A seal with no status yet is treated as sitting at the workflow's
    // first defined status (its natural starting point).
    effectiveStatusName(seal) {
        const raw = (seal.status || '').trim();
        if (raw) return raw;
        const first = this.getActiveStatuses()[0];
        return first ? first.name : '';
    }

    isEligibleForSection(seal, section) {
        const current = this.effectiveStatusName(seal).toLowerCase();
        const allowList = this.sectionFilterStatuses[section];

        if (allowList === null || allowList === undefined) {
            // Never configured for this section — fall back to the
            // original behavior: a seal shows up only if there's an
            // active trigger away from its current status for this form.
            return this.getActiveTransitions().some(t => t.fromName.toLowerCase() === current && t.formTrigger === section);
        }

        // Configured: the admin's checklist in Setup Config is
        // authoritative for whether a seal appears at all — a status
        // can be checked there even without a matching trigger (that's
        // exactly what the "⚠ No matching trigger" warning next to it
        // is flagging). Someone can still select and submit that seal;
        // applyStatusTransitions() already reports "NOT MOVED — no
        // trigger matches" rather than silently failing or crashing.
        return allowList.includes(current);
    }

    getNextStatus(seal, section) {
        const current = this.effectiveStatusName(seal).toLowerCase();
        const match = this.getActiveTransitions().find(t => t.fromName.toLowerCase() === current && t.formTrigger === section);
        return match ? match.toName : null;
    }

    async init() {
        const content = this.$('app-content');

        if (!this.PROJECT_ID) {
            content.innerHTML = '<div class="card"><div class="error-box">This link is missing required information. Please contact your site admin.</div></div>';
            return;
        }

        this.$('form-subtitle').innerText = 'What would you like to do?';
        this.$('app-content').classList.remove('loading');

        try {
            const { data: project } = await this._supabase
                .from('launchpad_projects')
                .select('project_key, google_script_url, client_name')
                .eq('public_uuid', this.PROJECT_ID)
                .maybeSingle();

            if (!project) {
                content.innerHTML = '<div class="card"><div class="error-box">This link isn\'t valid. Please contact your site admin for a current QR code.</div></div>';
                return;
            }

            this.PROJECT_KEY = project.project_key;
            this.scriptUrl = project.google_script_url || '';
            this.SITE_NAME = project.project_key || project.client_name || '';
            // Only the standalone page (scanned via QR, no shell around it)
            // should get to rename the browser tab — inside index.html's
            // preview tab this would clobber the shell's own title.
            if (this.SITE_NAME && !this.hasAttribute('embedded')) document.title = `${this.SITE_NAME} seal forms`;
        } catch (e) {
            console.warn('Could not load project config:', e);
            content.innerHTML = '<div class="card"><div class="error-box">Could not load this project. Please contact your site admin.</div></div>';
            return;
        }

        this.workflows = getDefaultWorkflows();
        try {
            const { data: cfgRow } = await this._supabase
                .from('launchpad_tamperseal_config')
                .select('config')
                .eq('project_key', this.PROJECT_KEY)
                .maybeSingle();
            const data = cfgRow && cfgRow.config;
            if (data) {
                if (Array.isArray(data.workflows) && data.workflows.length > 0) {
                    this.workflows = data.workflows;
                    if (!this.workflows.some(w => w.active)) this.workflows[0].active = true;
                } else if (data.statusFlow && Array.isArray(data.statusFlow.statuses)) {
                    // Migrate an older single-workflow save into the
                    // current structure, same as tamperseal.html does.
                    this.workflows = [{
                        id: 'default', name: 'Default Workflow', active: true,
                        statuses: data.statusFlow.statuses,
                        transitions: data.statusFlow.transitions || []
                    }];
                }
                if (Array.isArray(data.globalStatusOrder)) this.globalStatusOrder = data.globalStatusOrder;
                // null stays null (unconfigured = no restriction) if the
                // saved config doesn't have this key yet or it's not an
                // array — see the matching comment in tamperseal.html's
                // SECTION_FILTER_META for why that default matters here.
                if (Array.isArray(data.breakRequestFilterStatuses)) this.sectionFilterStatuses['break-request'] = data.breakRequestFilterStatuses;
                if (Array.isArray(data.breakSealsFilterStatuses)) this.sectionFilterStatuses['break-seals'] = data.breakSealsFilterStatuses;
                if (Array.isArray(data.workCompletedFilterStatuses)) this.sectionFilterStatuses['work-completed'] = data.workCompletedFilterStatuses;
            }
        } catch (e) { console.warn('Could not load workflow config, using default:', e); }

        const { data: seals, error } = await this._supabase.from(this.T('Assets')).select('*');
        if (error) {
            content.innerHTML = '<div class="card"><div class="error-box">Could not load the seal log for this project. Please contact your site admin.</div></div>';
            return;
        }
        this.allSeals = seals || [];

        this.renderActionSelect();
        this.dispatchEvent(new CustomEvent('view-ready', { bubbles: true, composed: true }));
    }

    renderActionSelect() {
        this.$('form-title').innerText = this.SITE_NAME ? `${this.SITE_NAME} seal forms` : 'Seal Form';
        this.$('form-subtitle').innerText = 'What would you like to do?';
        this.$('app-content').classList.remove('loading');
        this.$('app-content').innerHTML = `
            <div class="sf-actions">
            <button class="action-btn action-break-request" onclick="this.getRootNode().host.selectSection('break-request')">
                <span class="sf-aicon" aria-hidden="true"><svg width="22" height="22" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="9" width="12" height="8" rx="1.5"/><path d="M7 9V6.5a3 3 0 0 1 6 0V9"/></svg></span><span class="sf-at">Break request<span class="sub">Request approval before breaking a seal</span></span><span class="sf-arrow" aria-hidden="true">›</span>
            </button>
            <button class="action-btn action-break-seals" onclick="this.getRootNode().host.selectSection('break-seals')">
                <span class="sf-aicon" aria-hidden="true"><svg width="22" height="22" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="5.5" cy="5.5" r="2.5"/><circle cx="5.5" cy="14.5" r="2.5"/><path d="M7.5 7 17 15M7.5 13 17 5"/></svg></span><span class="sf-at">Break seals<span class="sub">Log a seal you've broken after approval</span></span><span class="sf-arrow" aria-hidden="true">›</span>
            </button>
            <button class="action-btn action-work-completed" onclick="this.getRootNode().host.selectSection('work-completed')">
                <span class="sf-aicon" aria-hidden="true"><svg width="22" height="22" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="10" cy="10" r="7.5"/><path d="m6.8 10.2 2.2 2.2 4.2-4.6"/></svg></span><span class="sf-at">Work completed<span class="sub">Mark work done and ready for reseal</span></span><span class="sf-arrow" aria-hidden="true">›</span>
            </button>
            </div>
        `;
    }

    selectSection(section) {
        const cfg = sectionConfig[section];
        this.$('form-subtitle').innerText = `${cfg.title} — ${cfg.subtitle}`;

        const content = this.$('app-content');
        if (section === 'break-request') this.renderBreakRequestForm(content);
        else if (section === 'break-seals') this.renderBreakSealsForm(content);
        else if (section === 'work-completed') this.renderWorkCompletedForm(content);
    }

    backToActionSelect() {
        this.renderActionSelect();
    }

    // ===== Reusable asset -> seal dropdown picker =====
    // Both dropdowns are buttons that reveal a checklist panel underneath
    // when clicked (closed by clicking elsewhere) — multi-select via
    // checkboxes, presented as a compact dropdown rather than an
    // always-expanded list. Picking asset(s) narrows the seal panel to
    // only that section's eligible seals for those asset(s).
    renderAssetSealPickerHtml(section) {
        const uniqueAssetNames = [...new Set(this.allSeals.concat(this.newlyCreatedSeals).map(s => s.asset_name).filter(Boolean))].sort();

        return `
            <label>Asset(s)</label>
            <div class="multiselect-dropdown">
                <button type="button" class="multiselect-toggle" id="${section}-asset-toggle" onclick="this.getRootNode().host.toggleMultiselect(event, '${section}-asset-panel')">Select asset(s)... ▾</button>
                <div class="multiselect-panel" id="${section}-asset-panel">
                    <input type="text" class="multiselect-search" placeholder="Type to filter..." oninput="this.getRootNode().host.filterMultiselectOptions(this)" onclick="event.stopPropagation()">
                    <div class="multiselect-options">
                        ${uniqueAssetNames.length > 0 ? uniqueAssetNames.map(name => `
                            <label class="seal-check">
                                <input type="checkbox" name="${section}-asset" value="${name}" onchange="this.getRootNode().host.updateSealDropdown('${section}')">
                                ${name}
                            </label>
                        `).join('') : '<p class="empty-note">No assets with tamper seals found for this project.</p>'}
                    </div>
                </div>
            </div>

            <label>Seal(s)</label>
            <div class="multiselect-dropdown">
                <button type="button" class="multiselect-toggle" id="${section}-seal-toggle" onclick="this.getRootNode().host.toggleMultiselect(event, '${section}-seal-panel')">Select asset(s) first...</button>
                <div class="multiselect-panel" id="${section}-seal-panel">
                    <p class="empty-note">Select an asset above to see its seals.</p>
                </div>
            </div>
        `;
    }

    // Filters the checkbox labels within the same panel as the search
    // input, by simple case-insensitive substring match against each
    // label's text.
    filterMultiselectOptions(input) {
        const query = input.value.trim().toLowerCase();
        const panel = input.closest('.multiselect-panel');
        const options = panel.querySelectorAll('.multiselect-options .seal-check');
        options.forEach(el => {
            const text = el.textContent.toLowerCase();
            el.style.display = text.includes(query) ? 'flex' : 'none';
        });
    }

    toggleMultiselect(evt, panelId) {
        evt.stopPropagation();
        const panel = this.$(panelId);
        const isOpen = panel.classList.contains('open');
        this.$$('.multiselect-panel.open').forEach(p => p.classList.remove('open'));
        if (!isOpen) panel.classList.add('open');
    }

    updateSealDropdown(section) {
        const checkedAssets = Array.from(this.$$(`input[name="${section}-asset"]:checked`)).map(el => el.value);
        const panel = this.$(`${section}-seal-panel`);
        const assetToggle = this.$(`${section}-asset-toggle`);
        const sealToggle = this.$(`${section}-seal-toggle`);

        assetToggle.innerText = (checkedAssets.length > 0 ? `${checkedAssets.length} asset(s) selected` : 'Select asset(s)...') + ' ▾';

        if (checkedAssets.length === 0) {
            panel.innerHTML = '<p class="empty-note">Select an asset above to see its seals.</p>';
            sealToggle.innerText = 'Select asset(s) first... ▾';
            return;
        }

        const eligible = this.allSeals.concat(this.newlyCreatedSeals).filter(s =>
            checkedAssets.includes(s.asset_name) && this.isEligibleForSection(s, section)
        );

        let optionsHtml = eligible.map(s => `
            <label class="seal-check">
                <input type="checkbox" name="${section}-seal" value="${s.id}" onchange="this.getRootNode().host.updateSealToggleLabel('${section}')">
                ${s.seal_number}${s.sub_area ? ' — ' + s.sub_area : ''} — ${s.asset_name}
            </label>
        `).join('');

        if (eligible.length === 0) {
            optionsHtml = this.noEligibleSealsHtml(section, checkedAssets);
        }

        panel.innerHTML = `
            <input type="text" class="multiselect-search" placeholder="Type to filter..." oninput="this.getRootNode().host.filterMultiselectOptions(this)" onclick="event.stopPropagation()">
            <div class="multiselect-options">${optionsHtml}</div>
            <div id="${section}-new-seal-box-wrap"></div>
            <a class="back-link" style="margin-top:8px;" onclick="this.getRootNode().host.showNewSealBox('${section}')">+ This seal isn't listed / add a new one</a>
        `;
        sealToggle.innerText = 'Select seal(s)... ▾';
    }

    // Why no seal can be picked (ARC-551): which statuses this form lists,
    // and which statuses the chosen assets' seals are actually in, so a
    // project whose seals are all at another step (or at a status that isn't
    // in any workflow) isn't left guessing.
    noEligibleSealsHtml(section, checkedAssets) {
        const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
        const known = new Map();
        (this.workflows || []).forEach(w => (w.statuses || []).forEach(st => { if (st && st.name) known.set(st.name.toLowerCase(), st.name); }));
        const allow = this.sectionFilterStatuses[section];
        const wanted = Array.isArray(allow)
            ? allow.map(k => known.get(k) || k)
            : [...new Set(this.getActiveTransitions().filter(t => t.formTrigger === section).map(t => t.fromName))];
        const counts = {};
        this.allSeals.concat(this.newlyCreatedSeals).filter(x => checkedAssets.includes(x.asset_name)).forEach(x => {
            const n = this.effectiveStatusName(x) || '(no status)';
            counts[n] = (counts[n] || 0) + 1;
        });
        const have = Object.keys(counts).sort((a, b) => counts[b] - counts[a]);
        const unknown = have.filter(n => n !== '(no status)' && !known.has(n.toLowerCase()));
        const title = (sectionConfig[section] && sectionConfig[section].title) || 'this form';
        return `<div class="empty-note" style="text-align: left;">
            <p style="margin: 0 0 6px;"><strong>No seals on the selected asset(s) can be used on ${esc(title)}.</strong></p>
            <p style="margin: 0 0 6px;">${wanted.length ? `This form lists seals that are: <strong>${wanted.map(esc).join(', ')}</strong>.` : 'No status is set to show on this form yet.'}</p>
            ${have.length ? `<p style="margin: 0 0 6px;">The seals on the selected asset(s) are: ${have.map(n => `${esc(n)} (${counts[n]})`).join(', ')}.</p>` : ''}
            ${unknown.length ? `<p style="margin: 0 0 6px;">${unknown.map(n => `“${esc(n)}”`).join(', ')} ${unknown.length === 1 ? 'is not a status' : 'are not statuses'} in this project's seal workflows, so ${unknown.length === 1 ? 'it' : 'they'} can't move on from any form.</p>` : ''}
            <p style="margin: 0;">An admin can change which statuses each form lists, and the workflow steps, in the Tamper Seals settings.</p>
        </div>`;
    }

    updateSealToggleLabel(section) {
        const checked = this.$$(`input[name="${section}-seal"]:checked`).length;
        const toggle = this.$(`${section}-seal-toggle`);
        toggle.innerText = (checked > 0 ? `${checked} seal(s) selected` : 'Select seal(s)...') + ' ▾';
    }

    showNewSealBox(section) {
        const wrap = this.$(`${section}-new-seal-box-wrap`);
        wrap.innerHTML = `
            <div class="new-seal-box">
                <p>Add a seal that isn't in the log yet:</p>
                <input type="text" id="${section}-new-seal-number" placeholder="Seal Number">
                <input type="text" id="${section}-new-seal-asset" placeholder="Asset Name">
                <input type="text" id="${section}-new-seal-location" placeholder="Location">
                <input type="text" id="${section}-new-seal-subarea" placeholder="Sub Area (optional)">
                <button type="button" onclick="this.getRootNode().host.createNewSeal('${section}')">Add this seal</button>
            </div>
        `;
    }

    // A brand-new seal created from Break Seals or Work Completed needs
    // to start at a status that's actually eligible for THAT section's
    // trigger — otherwise it'd be created and then immediately absent
    // from the very list it was just added to. Break Request keeps
    // using the workflow's own starting status, since that's what a
    // genuinely new/never-logged seal should be.
    getStartingStatusForSection(section) {
        if (section !== 'break-request') {
            const match = this.getActiveTransitions().find(t => t.formTrigger === section);
            if (match) return match.fromName;
        }
        const first = this.getActiveStatuses()[0];
        return first ? first.name : 'Intact';
    }

    async createNewSeal(section) {
        const sealNumber = this.$(`${section}-new-seal-number`).value.trim();
        const assetName = this.$(`${section}-new-seal-asset`).value.trim();
        const location = this.$(`${section}-new-seal-location`).value.trim();
        const subArea = this.$(`${section}-new-seal-subarea`).value.trim();

        if (!sealNumber || !assetName) {
            alert('Please enter at least a seal number and an asset name.');
            return;
        }

        try {
            const { data, error } = await this._supabase.from(this.T('Assets')).insert([{
                asset_name: assetName,
                location: location,
                sub_area: subArea,
                seal_number: sealNumber,
                status: this.getStartingStatusForSection(section),
                inspection_date: new Date().toISOString().split('T')[0]
            }]).select();

            if (error || !data || data.length === 0) throw error || new Error('Insert failed');

            this.newlyCreatedSeals.push(data[0]);

            // Re-render the asset panel so the new asset appears, then
            // check it automatically and refresh the seal panel.
            const assetPanel = this.$(`${section}-asset-panel`);
            if (assetPanel && ![...assetPanel.querySelectorAll(`input[name="${section}-asset"]`)].some(el => el.value === assetName)) {
                assetPanel.insertAdjacentHTML('beforeend', `
                    <label class="seal-check">
                        <input type="checkbox" name="${section}-asset" value="${assetName}" checked onchange="this.getRootNode().host.updateSealDropdown('${section}')">
                        ${assetName}
                    </label>
                `);
            } else {
                const existingCheckbox = [...assetPanel.querySelectorAll(`input[name="${section}-asset"]`)].find(el => el.value === assetName);
                if (existingCheckbox) existingCheckbox.checked = true;
            }
            this.updateSealDropdown(section);

            // Check the newly-added seal once the panel re-renders.
            setTimeout(() => {
                const newCheckbox = this.shadowRoot.querySelector(`input[name="${section}-seal"][value="${data[0].id}"]`);
                if (newCheckbox) { newCheckbox.checked = true; this.updateSealToggleLabel(section); }
            }, 0);
        } catch (e) {
            alert('Could not add this seal: ' + e.message);
        }
    }

    // ===== Reusable Trade Partners company dropdown =====
    // ARC-238: from the shared dropdown options. This form is opened from a
    // QR code without signing in, so it asks by the project's public uuid
    // and gets back only company names.
    async fetchTradePartnersForProject() {
        return LPOptions.tradePartners(this._supabase, { publicUuid: this.PROJECT_ID, prefix: this.PROJECT_KEY });
    }

    async loadCompanyOptions(selectId) {
        const select = this.$(selectId);
        try {
            const companies = await this.fetchTradePartnersForProject();
            select.innerHTML = '<option value="">Select Company...</option>' +
                companies.map(c => `<option value="${c}">${c}</option>`).join('') +
                '<option value="__add_new__">+ Add New Company</option>';
        } catch (e) {
            select.innerHTML = '<option value="">Select Company...</option><option value="__add_new__">+ Add New Company</option>';
        }
    }

    handleCompanySelectChange(selectId, newInputId) {
        const select = this.$(selectId);
        const newInput = this.$(newInputId);
        if (select.value === '__add_new__') {
            newInput.style.display = 'block';
            newInput.focus();
        } else {
            newInput.style.display = 'none';
        }
    }

    getCompanyValue(selectId, newInputId) {
        const select = this.$(selectId);
        return select.value === '__add_new__' ? this.$(newInputId).value.trim() : select.value;
    }

    getCheckedSealIds(section) {
        return Array.from(this.$$(`input[name="${section}-seal"]:checked`)).map(el => Number(el.value));
    }

    // ===== Section 8.1: Break Request =====
    renderBreakRequestForm(content) {
        content.innerHTML = `
            <a class="back-link" onclick="this.getRootNode().host.backToActionSelect()">&larr; Back</a>
            <div class="form-explainer"><strong>Use this when:</strong> you need to break a seal for scheduled testing, an issue repair, a settings change, or any other authorized work — but haven't been approved yet. Submitting this notifies the CCM to review your request.</div>
            <div class="card">
                <p>Select the asset(s) and seal(s) you're requesting to break, and why.</p>
                ${this.renderAssetSealPickerHtml('break-request')}
                <label>Reason for request</label>
                <textarea id="reason" placeholder="e.g. Scheduled testing, issue repair, settings change..."></textarea>
                <label>Your name</label>
                <input type="text" id="reqName">
                <label>Your company</label>
                <select id="reqCompany" onchange="this.getRootNode().host.handleCompanySelectChange('reqCompany', 'reqCompanyNew')"><option value="">Loading companies...</option></select>
                <input type="text" id="reqCompanyNew" placeholder="Enter your company name" style="display:none; margin-top:8px;">
                <label>Your email</label>
                <input type="email" id="reqEmail">
                <button class="submit-btn" onclick="this.getRootNode().host.submitBreakRequest()">Submit break request</button>
                <div id="form-error"></div>
            </div>
        `;
        this.loadCompanyOptions('reqCompany');
    }

    // Different selected seals can legitimately have different current
    // statuses (as long as each one has SOME transition into this
    // section), so their next status has to be computed per-seal, not
    // assumed to be the same for the whole batch. Groups by resulting
    // status to keep this to one update call per distinct outcome.
    async applyStatusTransitions(checkedSealIds, section, extraFields) {
        const allKnown = this.allSeals.concat(this.newlyCreatedSeals);
        const groups = {};
        const skipped = [];
        const blocked = [];
        const moved = [];

        checkedSealIds.forEach(id => {
            const seal = allKnown.find(s => s.id === id);
            if (!seal) return;
            const nextStatus = this.getNextStatus(seal, section);
            if (!nextStatus) { skipped.push(seal.seal_number); return; }
            if (!groups[nextStatus]) groups[nextStatus] = [];
            groups[nextStatus].push({ id, sealNumber: seal.seal_number, fromStatus: this.effectiveStatusName(seal) });
        });

        let updatedCount = 0;
        // One update per target status, sent together rather than one
        // after another: they touch different seals, so order doesn't matter.
        // Chaining .select() is what makes each verifiable — a plain
        // .update() call doesn't error when RLS silently filters it down
        // to zero affected rows, it just "succeeds" having changed nothing.
        // Checking the returned rows is the only way to tell the difference
        // between an actual write and a write RLS quietly blocked.
        const groupList = Object.entries(groups);
        const responses = await Promise.all(groupList.map(([status, entries]) =>
            this._supabase.from(this.T('Assets'))
                .update({ status, ...extraFields })
                .in('id', entries.map(e => e.id))
                .select()));
        for (let g = 0; g < groupList.length; g++) {
            const [status, entries] = groupList[g];
            const { data: updatedRows, error } = responses[g];

            if (error) {
                console.error('Status update failed for seal(s):', entries.map(e => e.sealNumber).join(', '), error);
                blocked.push(...entries.map(e => `${e.sealNumber} (${error.message || error.code || 'unknown database error'})`));
            } else if (!updatedRows || updatedRows.length === 0) {
                console.error('Status update affected zero rows (no error returned — likely an RLS policy issue) for seal(s):', entries.map(e => e.sealNumber).join(', '));
                blocked.push(...entries.map(e => `${e.sealNumber} (write silently blocked, no rows changed)`));
            } else {
                updatedCount += updatedRows.length;
                entries.forEach(e => moved.push(`Seal #${e.sealNumber}: "${e.fromStatus}" → "${status}"`));
            }
        }

        if (skipped.length > 0) {
            console.warn('No matching transition found for seal(s), status left unchanged:', skipped.join(', '));
        }
        if (moved.length > 0) {
            console.log('Status transition(s) applied:', moved.join(' | '));
        }
        // No blocking alert here on purpose — the field user submitting
        // this form doesn't need a raw dump of LaunchPad's internal
        // status bookkeeping ("Seal #123: 'Intact' → 'Broken'") before
        // they can move on. The screen shown right after submitting
        // (via buildResultMessage()/showSuccess() in each of the three
        // submit*() methods below) already tells them plainly whether
        // it went through, using these same skipped/blocked results.

        return { anyUpdated: updatedCount > 0, updatedCount, skipped, blocked };
    }

    async submitBreakRequest() {
        const checkedSealIds = this.getCheckedSealIds('break-request');
        const reason = this.$('reason').value.trim();
        const name = this.$('reqName').value.trim();
        const company = this.getCompanyValue('reqCompany', 'reqCompanyNew');
        const email = this.$('reqEmail').value.trim();
        const errorEl = this.$('form-error');
        errorEl.innerHTML = '';

        if (checkedSealIds.length === 0 || !reason || !name || !company || !email) {
            errorEl.innerHTML = '<div class="error-box">Please select at least one seal and fill in all fields.</div>';
            return;
        }

        this.setFormBusy(true);
        try {
            const allKnown = this.allSeals.concat(this.newlyCreatedSeals);
            const selectedSeals = checkedSealIds.map(id => allKnown.find(s => s.id === id)).filter(Boolean);
            const sealNumbers = selectedSeals.map(s => s.seal_number).join(', ');
            const assetName = selectedSeals[0] ? selectedSeals[0].asset_name : '';
            const location = selectedSeals[0] ? selectedSeals[0].location : '';

            const transitionResult = await this.applyStatusTransitions(checkedSealIds, 'break-request', {});

            if (!transitionResult.anyUpdated) {
                const { message } = buildResultMessage(transitionResult, '');
                errorEl.innerHTML = `<div class="error-box">${message}</div>`;
                this.setFormBusy(false);
                return;
            }

            // The request log, the per-seal log and the CCM digest entry,
            // together. All best-effort; RequestedSeals may not exist for
            // every project.
            await Promise.all([
                this.queueCcmNotification('break_request', {
                    asset_name: assetName, location, seal_numbers: sealNumbers, reason,
                    requestor_name: name, requestor_company: company, requestor_email: email
                }),
                this.logInsert('BreakRequests', [{
                    asset_name: assetName, location: location,
                    requested_seal_numbers: sealNumbers,
                    reason, requestor_name: name, requestor_company: company, requestor_email: email,
                    ccm_decision: 'Pending'
                }], 'request'),
                this.logInsert('RequestedSeals', selectedSeals.map(s => ({
                    seal_number: s.seal_number,
                    asset_name: s.asset_name,
                    location: s.location,
                    reason,
                    requestor_name: name,
                    requestor_company: company,
                    requestor_email: email,
                    request_date: new Date().toISOString().split('T')[0]
                })), 'request')
            ]);

            const result = buildResultMessage(transitionResult, 'Your request is with the Chain of Custody Manager, who gets a summary of new requests each morning. You\'ll be notified by email once a decision has been made.');
            this.showSuccess((transitionResult.skipped.length + transitionResult.blocked.length) === 0 ? 'Break Request Submitted' : result.title, result.message);
        } catch (e) {
            errorEl.innerHTML = `<div class="error-box">Something went wrong: ${e.message}</div>`;
            this.setFormBusy(false);
        }
    }

    // ===== Section 8.2: Break Seals =====
    renderBreakSealsForm(content) {
        content.innerHTML = `
            <a class="back-link" onclick="this.getRootNode().host.backToActionSelect()">&larr; Back</a>
            <div class="form-explainer"><strong>Use this when:</strong> the CCM has already approved your Break Request and you're now physically removing the seal. This logs who broke it, when, and why.</div>
            <div class="card">
                <p><strong>Only break seals the CCM has approved.</strong> Breaking a seal without an approval on file is treated as an unauthorized breach and triggers mandatory LOTO and re-inspection.</p>
                ${this.renderAssetSealPickerHtml('break-seals')}
                <label>Email of the person removing the seal</label>
                <input type="email" id="removerEmail">
                <label>Company</label>
                <select id="removerCompany" onchange="this.getRootNode().host.handleCompanySelectChange('removerCompany', 'removerCompanyNew')"><option value="">Loading companies...</option></select>
                <input type="text" id="removerCompanyNew" placeholder="Enter your company name" style="display:none; margin-top:8px;">
                <label>Detailed break reason</label>
                <textarea id="breakReason"></textarea>
                <button class="submit-btn" onclick="this.getRootNode().host.submitBreakSeals()">Log seal break</button>
                <div id="form-error"></div>
            </div>
        `;
        this.loadCompanyOptions('removerCompany');
    }

    async submitBreakSeals() {
        const checkedSealIds = this.getCheckedSealIds('break-seals');
        const removerEmail = this.$('removerEmail').value.trim();
        const removerCompany = this.getCompanyValue('removerCompany', 'removerCompanyNew');
        const breakReason = this.$('breakReason').value.trim();
        const errorEl = this.$('form-error');
        errorEl.innerHTML = '';

        if (checkedSealIds.length === 0 || !removerEmail || !removerCompany || !breakReason) {
            errorEl.innerHTML = '<div class="error-box">Please select at least one seal and fill in all fields.</div>';
            return;
        }

        this.setFormBusy(true);
        try {
            const allKnown = this.allSeals.concat(this.newlyCreatedSeals);
            const selectedSeals = checkedSealIds.map(id => allKnown.find(s => s.id === id)).filter(Boolean);
            const breakDate = new Date().toISOString().split('T')[0];

            const transitionResult = await this.applyStatusTransitions(checkedSealIds, 'break-seals', {
                break_date: breakDate,
                responsible_party: `${removerEmail} (${removerCompany})`,
                break_reason: breakReason
            });

            if (!transitionResult.anyUpdated) {
                const { message } = buildResultMessage(transitionResult, '');
                errorEl.innerHTML = `<div class="error-box">${message}</div>`;
                this.setFormBusy(false);
                return;
            }

            await this.logInsert('BrokenSeals', selectedSeals.map(s => ({
                seal_number: s.seal_number,
                asset_name: s.asset_name,
                location: s.location,
                break_date: breakDate,
                remover_email: removerEmail,
                remover_company: removerCompany,
                break_reason: breakReason
            })), 'break');

            const result = buildResultMessage(transitionResult, 'The log has been updated. Use the Work Completed form once your work behind the seal is finished.');
            this.showSuccess((transitionResult.skipped.length + transitionResult.blocked.length) === 0 ? 'Seal Break Logged' : result.title, result.message);
        } catch (e) {
            errorEl.innerHTML = `<div class="error-box">Something went wrong: ${e.message}</div>`;
            this.setFormBusy(false);
        }
    }

    // ===== Section 8.3: Work Completed – Ready for Reseal =====
    renderWorkCompletedForm(content) {
        content.innerHTML = `
            <a class="back-link" onclick="this.getRootNode().host.backToActionSelect()">&larr; Back</a>
            <div class="form-explainer"><strong>Use this when:</strong> your work behind a broken seal is finished and the asset is ready to be re-sealed. This alerts the CxA/CCM to coordinate re-sealing with the GC.</div>
            <div class="card">
                <p>Let the CxA/CCM know these seals are ready to be replaced.</p>
                ${this.renderAssetSealPickerHtml('work-completed')}
                <button class="submit-btn" onclick="this.getRootNode().host.submitWorkCompleted()">Notify ready for reseal</button>
                <div id="form-error"></div>
            </div>
        `;
    }

    async submitWorkCompleted() {
        const checkedSealIds = this.getCheckedSealIds('work-completed');
        const errorEl = this.$('form-error');
        errorEl.innerHTML = '';

        if (checkedSealIds.length === 0) {
            errorEl.innerHTML = '<div class="error-box">Please select at least one seal.</div>';
            return;
        }

        this.setFormBusy(true);
        try {
            const allKnown = this.allSeals.concat(this.newlyCreatedSeals);
            const selectedSeals = checkedSealIds.map(id => allKnown.find(s => s.id === id)).filter(Boolean);
            const assetName = selectedSeals[0] ? selectedSeals[0].asset_name : '';

            const transitionResult = await this.applyStatusTransitions(checkedSealIds, 'work-completed', {});

            if (!transitionResult.anyUpdated) {
                const { message } = buildResultMessage(transitionResult, '');
                errorEl.innerHTML = `<div class="error-box">${message}</div>`;
                this.setFormBusy(false);
                return;
            }

            await this.queueCcmNotification('ready_for_reseal', {
                asset_name: assetName,
                location: selectedSeals[0] ? selectedSeals[0].location : '',
                seal_numbers: selectedSeals.map(s => s.seal_number).join(', ')
            });

            const result = buildResultMessage(transitionResult, 'The CxA/CCM will see this in their morning summary and coordinate re-sealing with the GC.');
            this.showSuccess((transitionResult.skipped.length + transitionResult.blocked.length) === 0 ? 'Marked Ready for Reseal' : result.title, result.message);
        } catch (e) {
            errorEl.innerHTML = `<div class="error-box">Something went wrong: ${e.message}</div>`;
            this.setFormBusy(false);
        }
    }

    showSuccess(title, message) {
        this.$('app-content').innerHTML = `
            <div class="card success">
                <div class="icon" aria-hidden="true"><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m4.5 10.5 3.5 3.5 7.5-8"/></svg></div>
                <h2 style="margin:10px 0 6px;">${title}</h2>
                <p>${message}</p>
            </div>
            <a class="back-link" onclick="this.getRootNode().host.renderActionSelect()">&larr; Start another request</a>
        `;
    }
}

customElements.define('seal-form-view', SealFormView);
