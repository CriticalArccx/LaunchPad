// New projects and copying settings between projects (ARC-307).
//
// Shown only to the platform owner (launchpad_platform_owners, checked by
// lp_is_platform_owner()). The database functions in sync/new_project.sql do
// the work and check the owner again themselves, so hiding the buttons is
// only for tidiness, not security.
//
//   "+ Add new project"   in the project picker and the Switch Project
//                         popover. Asks, step by step, for everything a
//                         site needs (docs/specs/ARC-728-new-project-requirements.md,
//                         ARC-728), creates it in one step
//                         (lp_create_project), then lists what's left.
//   "Setup checklist"     in the Switch Project popover, for the project
//                         that's open: what's done, ticked off as it's done
//                         (lp_save_setup_checklist).
//   "Copy settings from another project"   in Settings, for the project
//                         that's open (lp_copy_project_settings).
(function () {
    'use strict';

    const PARTS = [
        ['schedule', 'Schedule columns, status colours, working days, blackout dates, refresh times', true],
        ['navigation', 'Navigation menu (which modules are shown)', true],
        ['equivalent_activities', 'Equivalent activity statuses', true],
        ['tamper_seals', 'Tamper seal settings', true],
        ['equipment_tracker', 'Equipment tracker settings', true],
        ['dropdowns', 'Dropdown lists', true]
    ];
    const LISTS = [
        ['Times', 'Times', true], ['Activities', 'Activities', true], ['Results', 'Results', true],
        ['Trade_Partners', 'Trade Partners', true], ['Places', 'Places', false],
        ['Assets', 'Assets', false], ['Zone', 'Zones', false]
    ];

    const C = {
        text: 'var(--neutrals-lightmode-light-mode-Textprimary, #141718)',
        muted: 'var(--neutrals-lightmode-light-mode-Textsecondary, #6a675f)',
        border: 'var(--neutrals-lightmode-light-mode-Border, #d6d3cb)',
        strong: 'var(--neutrals-lightmode-light-mode-Borderstrong, #b2aea4)',
        page: 'var(--neutrals-lightmode-light-mode-Page, #f3f2ee)',
        action: 'var(--lp-action, #2f7a31)'
    };
    const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const input = 'width:100%; box-sizing:border-box; padding:9px 10px; border:1px solid ' + C.strong + '; border-radius:6px; font-size:14px;';
    const label = 'display:block; font-size:12px; font-weight:600; color:' + C.text + '; margin-bottom:10px;';

    // Asked once per page (per client); any failure, including the SQL not
    // being installed yet, means "not the owner".
    const ownerChecks = new WeakMap();
    function isOwner(sb) {
        if (!ownerChecks.has(sb)) {
            ownerChecks.set(sb, (async () => {
                try {
                    const { data, error } = await sb.rpc('lp_is_platform_owner');
                    return !error && data === true;
                } catch (e) { return false; }
            })());
        }
        return ownerChecks.get(sb);
    }

    function friendly(error) {
        const msg = (error && error.message) || String(error || 'Unknown error');
        if ((error && (error.code === 'PGRST202' || error.code === '42883')) || /Could not find the function/i.test(msg)) {
            return 'Project setup isn\'t installed yet. Run sync/new_project.sql in Supabase.';
        }
        return msg;
    }

    async function loadProjects(sb) {
        const { data, error } = await sb.rpc('lp_owner_projects');
        if (error) throw new Error(friendly(error));
        return data || [];
    }

    function modal(title) {
        const back = document.createElement('div');
        back.style.cssText = 'position:fixed; inset:0; background:rgba(0,0,0,0.45); z-index:20000; display:flex; align-items:flex-start; justify-content:center; overflow-y:auto; padding:24px 16px; box-sizing:border-box;';
        back.innerHTML = `
            <div role="dialog" aria-modal="true" aria-label="${esc(title)}" style="background:white; color:${C.text}; border-radius:12px; width:100%; max-width:640px; box-shadow:0 10px 30px rgba(0,0,0,0.25); text-align:left;">
                <div style="display:flex; justify-content:space-between; align-items:center; padding:16px 20px; border-bottom:1px solid ${C.border};">
                    <h2 style="margin:0; font-size:18px;">${esc(title)}</h2>
                    <button data-close style="background:none; border:none; font-size:24px; line-height:1; cursor:pointer; color:${C.muted};" aria-label="Close">&times;</button>
                </div>
                <div data-body style="padding:16px 20px 20px;"></div>
            </div>`;
        document.body.appendChild(back);
        const close = () => back.remove();
        back.querySelector('[data-close]').onclick = close;
        back.addEventListener('click', e => { if (e.target === back) close(); });
        return { el: back, body: back.querySelector('[data-body]'), close };
    }

    function projectOptions(projects, selected) {
        return projects.map(p => `<option value="${esc(p.project_key)}" ${p.project_key === selected ? 'selected' : ''}>${esc(p.project_name || p.project_key)} (${esc(p.project_key)}) · ${esc(p.client_name || '')}</option>`).join('');
    }

    function partsHtml(prefix) {
        return `
            <div style="display:grid; gap:6px; font-size:13px;">
                ${PARTS.map(([v, l, on]) => `<label style="display:flex; gap:8px; align-items:flex-start; cursor:pointer;"><input type="checkbox" data-part="${v}" ${on ? 'checked' : ''} style="margin-top:2px;"> ${esc(l)}</label>`).join('')}
            </div>
            <div data-lists style="margin:8px 0 0 24px; display:flex; flex-wrap:wrap; gap:6px 14px; font-size:13px;">
                ${LISTS.map(([v, l, on]) => `<label style="cursor:pointer;"><input type="checkbox" data-list="${v}" ${on ? 'checked' : ''}> ${esc(l)}</label>`).join('')}
            </div>
            <p style="font-size:12px; color:${C.muted}; margin:8px 0 0;">Dropdown options are only added, never removed. Places, Assets and Zones are usually project-specific, so they start unticked.</p>`;
    }

    function readParts(root) {
        const parts = [...root.querySelectorAll('[data-part]:checked')].map(c => c.dataset.part);
        const lists = [...root.querySelectorAll('[data-list]:checked')].map(c => c.dataset.list);
        return { parts, lists: parts.includes('dropdowns') ? lists : [] };
    }

    function wireLists(root) {
        const dd = root.querySelector('[data-part="dropdowns"]');
        const box = root.querySelector('[data-lists]');
        const sync = () => { box.style.opacity = dd.checked ? '1' : '.45'; box.querySelectorAll('input').forEach(i => { i.disabled = !dd.checked; }); };
        dd.onchange = sync; sync();
    }

    // Suggested key from the project name: its capital letters and digits,
    // or the first letters, made unique against the existing keys.
    function suggestKey(name, taken) {
        const words = String(name).replace(/[^A-Za-z0-9 ]/g, ' ').trim().split(/\s+/).filter(Boolean);
        let base = words.length > 1 ? words.map(w => w[0]).join('') : (words[0] || '').slice(0, 4);
        base = base.toUpperCase().replace(/^[^A-Z]+/, '').slice(0, 8);
        if (base.length < 2) base = (base + 'PRJ').slice(0, 3);
        let key = base, n = 2;
        const set = new Set(taken.map(k => k.toLowerCase()));
        while (set.has(key.toLowerCase())) key = base + (n++);
        return key;
    }

    // What a site needs (ARC-728), as docs/specs/ARC-728-new-project-requirements.md
    // lists it: [id, group, what, required, the step that asks it (0: only
    // on the checklist afterwards)]. The ids are the setup_checklist keys.
    const CHECKS = [
        ['sheet.checklists', 'Google Sheet', 'Checklists tab, with checklist_id, number, name, asset_name, type_name, template_name and status', true, 2],
        ['sheet.settings', 'Google Sheet', 'Settings (or Setup Page) tab, with the status lists (Checklist Open Statuses, Issue Open Statuses, Gating Issues, ...)', true, 2],
        ['sheet.equipment', 'Google Sheet', 'Equipment tab, with name, area, equipment_id and type', true, 2],
        ['sheet.issues', 'Google Sheet', 'Issues tab, with issue_id, name, asset_name, priority and status', true, 2],
        ['sheet.tests', 'Google Sheet', 'Tests tab, with test_id, name, asset_name and status (Level 4)', false, 2],
        ['sheet.projects', 'Google Sheet', 'Projects and Attributes tabs (Dashboard title, Asset Attributes)', false, 2],
        ['sheet.matrix', 'Google Sheet', 'Asset Matrix tab, only if the Equipment Tracker should cover just the listed assets', false, 2],
        ['sheet.shared', 'Google Sheet', 'Sheet shared as Editor with the engine\'s owner account', true, 2],
        ['script.copied', 'Apps Script', 'Site script copied from another site, with this site\'s CxAlloy project ID and API keys', true, 3],
        ['script.triggers', 'Apps Script', 'CxAlloy fetch trigger turned on', true, 3],
        ['script.deployed', 'Apps Script', 'Deployed as a web app: Execute as Me, Who has access: Anyone', true, 3],
        ['script.sitereader', 'Apps Script', 'SiteReader.gs added, with lpEngineServe_ as the first line of doGet, and redeployed (for the engine)', true, 3],
        ['script.digest', 'Apps Script', 'SealDigest.gs set up (daily CCM seal email)', false, 3],
        ['script.calendar', 'Apps Script', 'CalendarSync.gs set up and the calendar shared (Schedule in Google Calendar)', false, 3],
        ['engine.row', 'Central engine', 'Row added to the Engine Sheet\'s Sites tab, Mode shadow', true, 0],
        ['engine.compare', 'Central engine', 'A shadow run\'s Compare result checked', true, 0],
        ['engine.live', 'Central engine', 'Mode live; generateChecklistMatrix() removed from the site\'s fetch and its trigger; redeployed', true, 0],
        ['engine.sources', 'Central engine', 'Settings: Schedule and Equipment Status Tracker status source set to Engine', true, 0],
        ['lp.policies', 'LaunchPad', 'sync/editor_policies.sql run again in Supabase', true, 0],
        ['lp.dropdowns', 'LaunchPad', 'Dropdown lists filled: Times, Activities, Results, Trade Partners (and Places, Zones if used)', true, 0],
        ['lp.equiv', 'LaunchPad', 'Equivalent activity statuses: which Activities are Level 2, 3 and 4', true, 0],
        ['lp.types', 'LaunchPad', 'Phase rules > Checklist types and status lists', true, 0],
        ['lp.rules', 'LaunchPad', 'Open item rules (Schedule) and phase rules (Equipment Tracker)', true, 0],
        ['lp.refresh', 'LaunchPad', 'Status refresh times and time zone', false, 0],
        ['lp.firstsync', 'LaunchPad', 'First sync seen: Equipment Tracker and Dashboard show data', true, 0],
        ['lp.access', 'LaunchPad', 'Access code shared with the team', true, 0]
    ];
    // The side menu's modules and their defaults (index.html appConfig).
    const MODULES = [
        ['schedule', 'Schedule', true], ['equipment', 'Equipment Status Tracker', true], ['attributes', 'Asset Attributes', true],
        ['dashboard', 'Dashboard', true], ['bridge', 'The Bridge', true], ['tamperSeals', 'Tamper Seals', true],
        ['sealForm', 'Seal Form', false], ['feedback', 'Feedback', false], ['powerFlow', 'Power Flow', false]
    ];
    const STEPS = ['Project', 'Google Sheet and CxAlloy', 'Apps Script', 'Copy from another project', 'Modules and dropdowns', 'Admins', 'Review'];
    const btn2 = 'background:white; border:1px solid ' + C.border + '; border-radius:6px; padding:10px 16px; cursor:pointer; font-size:14px;';
    const btn1 = 'background:' + C.action + '; color:white; border:none; border-radius:6px; padding:10px 18px; cursor:pointer; font-weight:bold; font-size:14px;';
    const help = t => `<span style="display:block; font-weight:400; color:${C.muted}; margin-top:3px;">${t}</span>`;

    // A Sheet link or a bare ID, as the Engine Sheet's Sites tab takes it.
    function sheetIdFrom(v) {
        const s = String(v || '').trim();
        const m = s.match(/\/spreadsheets\/d\/([A-Za-z0-9_-]{20,})/) || s.match(/^([A-Za-z0-9_-]{20,})$/);
        return m ? m[1] : '';
    }

    // The Engine Sheet's Sites row (Engine.gs SITES_HEADERS): Site key,
    // Sheet ID, Mode, Notes, Last run, Last result, CxAlloy project ID,
    // CxAlloy instance. Tab-separated, so it pastes into one row.
    function engineRow(key, sheetId, cxId, inst) {
        return [key, sheetId || '', 'shadow', '', '', '', cxId || '', inst || 'google'].join('\t');
    }

    function checkItems(ids, ticked, group) {
        return CHECKS.filter(c => ids.includes(c[0]) && (!group || c[1] === group)).map(([id, , what, req]) => `
            <label style="display:flex; gap:8px; align-items:flex-start; font-size:13px; cursor:pointer; margin:0 0 6px;">
                <input type="checkbox" data-check="${id}" ${ticked[id] ? 'checked' : ''} style="margin-top:2px;">
                <span>${esc(what)}${req ? '' : ` <span style="color:${C.muted};">(optional)</span>`}</span>
            </label>`).join('');
    }

    // Read-only: asks the site's script for its asset list, as the dropdown
    // sync does, and says what came back.
    async function checkScript(url) {
        const ctl = new AbortController();
        const t = setTimeout(() => ctl.abort(), 45000);
        try {
            const r = await fetch(url + (url.includes('?') ? '&' : '?') + 'action=getAssetList', { signal: ctl.signal });
            const text = await r.text();
            let j = null;
            try { j = JSON.parse(text); } catch (e) { /* not JSON */ }
            if (!j) return { ok: false, msg: 'The script answered, but not with data. Check it is deployed with access for Anyone, and the URL ends in /exec.' };
            if (j.error) return { ok: false, msg: 'The script answered with an error: ' + j.error };
            const rows = Array.isArray(j.rows) ? j.rows.length : 0;
            return rows ? { ok: true, msg: `It answered with ${rows} assets${j.has_place ? ', with places' : ''}.` }
                : { ok: false, msg: 'It answered, but with no assets. Check the Equipment tab and that the CxAlloy fetch has run.' };
        } catch (e) {
            return { ok: false, msg: e.name === 'AbortError' ? 'No answer in 45 seconds.' : 'It could not be reached. Check the URL and that the web app allows Anyone.' };
        } finally { clearTimeout(t); }
    }

    async function openCreate(sb, opts) {
        opts = opts || {};
        const m = modal('Add new project');
        m.body.innerHTML = `<p style="color:${C.muted}; font-size:14px;">Loading projects...</p>`;
        let projects;
        try { projects = await loadProjects(sb); } catch (e) {
            m.body.innerHTML = `<p style="color:#b3261e; font-size:14px;">${esc(e.message)}</p>`;
            return;
        }
        if (!projects.length) { m.body.innerHTML = `<p style="font-size:14px;">There's no existing project to copy the tables from.</p>`; return; }
        const me = String(opts.email || '').toLowerCase();
        const fromDefault = opts.currentProjectKey && projects.some(p => p.project_key === opts.currentProjectKey) ? opts.currentProjectKey : projects[0].project_key;
        const clients = [...new Set(projects.map(p => p.client_name).filter(Boolean))].sort();
        const today = new Date();
        const monday = new Date(today); monday.setDate(today.getDate() + ((8 - today.getDay()) % 7 || 7));
        const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        const asked = n => CHECKS.filter(c => c[4] === n).map(c => c[0]);
        const step = (n, html) => `<section data-step="${n}" ${n ? 'hidden' : ''}>${html}</section>`;

        m.body.innerHTML = `
            <form data-form novalidate>
                <div style="margin:0 0 14px;">
                    <div data-step-label style="font-size:12px; color:${C.muted}; margin-bottom:6px;"></div>
                    <div style="height:4px; background:${C.page}; border-radius:2px; overflow:hidden;"><div data-bar style="height:100%; width:0; background:${C.action}; transition:width .2s;"></div></div>
                </div>
                ${step(0, `
                <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(220px, 1fr)); gap:0 14px;">
                    <label style="${label}">Project name *<input name="project_name" required style="${input}" placeholder="e.g. Building C Fit-out"></label>
                    <label style="${label}">Client *<input name="client_name" required list="lp-np-clients" style="${input}"><datalist id="lp-np-clients">${clients.map(c => `<option value="${esc(c)}">`).join('')}</datalist></label>
                    <label style="${label}">Project key *<input name="project_key" required maxlength="16" style="${input} text-transform:none;" placeholder="e.g. BLDC">
                        <span data-key-note style="display:block; font-weight:400; color:${C.muted}; margin-top:3px;">Also the start of the project's table names and the engine's Site key. Letters and digits, can't be changed later.</span></label>
                    <label style="${label}">Start date *<input name="start_date" type="date" required value="${iso(monday)}" style="${input}"></label>
                    <label style="${label}">Duration (weeks) *<input name="duration_weeks" type="number" min="1" max="520" required value="12" style="${input}"></label>
                    <label style="${label}">Theme colour<input name="theme_color" type="color" value="#1b5e20" style="${input} height:40px; padding:3px;"></label>
                </div>
                <label style="${label}">Logo URL<input name="logo_url" type="url" style="${input}" placeholder="Optional"></label>`)}
                ${step(1, `
                <label style="${label}">Google Sheet link<input name="sheet" style="${input}" placeholder="https://docs.google.com/spreadsheets/d/.../edit">
                    <span data-sheet-note style="display:block; font-weight:400; color:${C.muted}; margin-top:3px;">The site's Sheet that its Apps Script fills from CxAlloy. You can add it later.</span></label>
                <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(220px, 1fr)); gap:0 14px;">
                    <label style="${label}">CxAlloy project ID<input name="cxalloy_project_id" inputmode="numeric" style="${input}" placeholder="e.g. 49639">${help('The number in the project\'s CxAlloy address.')}</label>
                    <label style="${label}">CxAlloy instance<select name="cxalloy_instance" style="${input}"><option value="google">google (google.cxalloy.com)</option><option value="tq">tq (tq.cxalloy.com)</option></select></label>
                </div>
                <h3 style="font-size:14px; margin:6px 0 8px;">Does the Sheet have these yet?</h3>
                <p style="font-size:12px; color:${C.muted}; margin:0 0 8px;">Tick what's done. Anything left stays on the project's setup checklist.</p>
                ${checkItems(asked(2), {})}`)}
                ${step(2, `
                <label style="${label}">Google Apps Script web app URL<input name="google_script_url" type="url" style="${input}" placeholder="https://script.google.com/macros/s/.../exec">
                    ${help('From the site\'s Apps Script: Deploy > Manage deployments. The sync jobs start using it within 30 minutes, so check it first. You can leave it blank and add it later.')}</label>
                <div style="display:flex; gap:10px; align-items:center; flex-wrap:wrap; margin:-4px 0 12px;">
                    <button type="button" data-check-script style="${btn2} padding:7px 12px; font-size:13px;">Check the script</button>
                    <span data-script-result role="status" style="font-size:13px;"></span>
                </div>
                <h3 style="font-size:14px; margin:6px 0 8px;">Is the script set up?</h3>
                ${checkItems(asked(3), {})}`)}
                ${step(3, `
                <label style="${label}">Tables shaped like *<select name="structure_from" style="${input}">${projectOptions(projects, fromDefault)}</select>
                    <span data-tables-note style="display:block; font-weight:400; color:${C.muted}; margin-top:3px;"></span></label>
                <label style="${label}">Settings from<select name="settings_from" style="${input}">${projectOptions(projects, fromDefault)}</select></label>
                <div data-parts style="background:${C.page}; border:1px solid ${C.border}; border-radius:8px; padding:10px 12px;">${partsHtml()}</div>`)}
                ${step(4, `
                <h3 style="font-size:14px; margin:0 0 8px;">Modules shown</h3>
                <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(190px, 1fr)); gap:4px 14px; font-size:13px;">
                    ${MODULES.map(([k, l, on]) => `<label style="display:flex; gap:8px; cursor:pointer;"><input type="checkbox" data-module="${k}" ${on ? 'checked' : ''}> ${esc(l)}</label>`).join('')}
                </div>
                <p style="font-size:12px; color:${C.muted}; margin:6px 0 14px;">These replace any copied navigation settings. Admins can change them later in Settings > Modules.</p>
                <h3 style="font-size:14px; margin:0 0 8px;">Dropdown lists</h3>
                <label style="display:flex; gap:8px; font-size:13px; cursor:pointer; margin-bottom:6px;"><input type="radio" name="dropdown_source" value="shared" checked> The shared dropdown table (recommended)</label>
                <label style="display:flex; gap:8px; font-size:13px; cursor:pointer;"><input type="radio" name="dropdown_source" value="legacy"> The project's own table</label>
                <p style="font-size:12px; color:${C.muted}; margin:6px 0 0;">Times, Activities, Results and Trade Partners need filling before the Schedule can be used: copy them in the previous step or add them in Settings. Assets come from the Sheet by themselves once the Apps Script answers.</p>`)}
                ${step(5, `
                <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(220px, 1fr)); gap:0 14px;">
                    <label style="${label}">Admin email *<input name="admin_email" type="email" required value="${esc(me)}" style="${input}"></label>
                    <label style="${label}">Company<input name="company" value="CriticalArc" style="${input}"></label>
                </div>
                <label style="${label}">Other admins<input name="admins" style="${input}" placeholder="Emails, separated by commas">
                    ${help('You\'re added as an admin too. Everyone else joins with the project\'s access code.')}</label>`)}
                ${step(6, `<div data-review style="font-size:13px;"></div>`)}

                <p data-error role="alert" style="display:none; color:#b3261e; font-size:13px; font-weight:600; margin:10px 0 0;"></p>
                <div style="display:flex; justify-content:space-between; gap:10px; margin-top:16px; flex-wrap:wrap;">
                    <button type="button" data-cancel style="${btn2}">Cancel</button>
                    <div style="display:flex; gap:10px;">
                        <button type="button" data-back style="${btn2}">Back</button>
                        <button type="submit" data-submit style="${btn1}">Next</button>
                    </div>
                </div>
            </form>`;

        const form = m.body.querySelector('[data-form]');
        const f = n => form.elements[n];
        const taken = projects.map(p => p.project_key).concat(projects.map(p => p.table_prefix || ''));
        let keyTouched = false;
        f('project_key').oninput = () => { keyTouched = true; checkKey(); };
        f('project_name').oninput = () => { if (!keyTouched) { f('project_key').value = suggestKey(f('project_name').value, taken); checkKey(); } };
        const keyNote = form.querySelector('[data-key-note]');
        const keyHelp = keyNote.textContent;
        function checkKey() {
            const k = f('project_key').value.trim();
            let msg = '';
            if (k && !/^[A-Za-z][A-Za-z0-9]{1,15}$/.test(k)) msg = '2 to 16 letters or digits, starting with a letter.';
            else if (k && taken.some(t => t.toLowerCase() === k.toLowerCase())) msg = `${k} is already used by another project.`;
            keyNote.textContent = msg || keyHelp;
            keyNote.style.color = msg ? '#b3261e' : '';
            return !msg;
        }
        const sheetNote = form.querySelector('[data-sheet-note]');
        const sheetHelp = sheetNote.textContent;
        function checkSheet() {
            const v = f('sheet').value.trim();
            const bad = v && !sheetIdFrom(v);
            sheetNote.textContent = bad ? 'That doesn\'t look like a Google Sheet link.' : sheetHelp;
            sheetNote.style.color = bad ? '#b3261e' : '';
            return !bad;
        }
        f('sheet').oninput = checkSheet;
        const tablesNote = form.querySelector('[data-tables-note]');
        const showTables = () => {
            const p = projects.find(x => x.project_key === f('structure_from').value);
            tablesNote.textContent = p ? `Creates ${p.tables.length} empty tables: ${p.tables.join(', ')}. No rows are copied. Pick a project that has had every sync/*.sql run.` : '';
        };
        f('structure_from').onchange = showTables;
        showTables();
        wireLists(form.querySelector('[data-parts]'));
        form.querySelector('[data-cancel]').onclick = m.close;

        const scriptResult = form.querySelector('[data-script-result]');
        form.querySelector('[data-check-script]').onclick = async e => {
            const url = f('google_script_url').value.trim();
            if (!/^https:\/\/script\.google(usercontent)?\.com\//.test(url)) { scriptResult.textContent = 'Enter the script\'s web app URL first.'; scriptResult.style.color = '#b3261e'; return; }
            const b = e.currentTarget;
            b.disabled = true; scriptResult.style.color = C.muted; scriptResult.textContent = 'Asking the script for its asset list...';
            const r = await checkScript(url);
            b.disabled = false;
            scriptResult.textContent = r.msg;
            scriptResult.style.color = r.ok ? C.action : '#b3261e';
        };

        const err = form.querySelector('[data-error]');
        const fail = (msg, el) => { err.textContent = msg; err.style.display = 'block'; if (el) el.focus(); return false; };
        form.addEventListener('input', () => { err.style.display = 'none'; });
        // Each step's own required fields.
        const valid = n => {
            err.style.display = 'none';
            if (n === 0) {
                const missing = ['project_name', 'client_name', 'project_key', 'start_date', 'duration_weeks'].filter(k => !String(f(k).value).trim());
                if (missing.length) return fail('Fill in the fields marked *.', f(missing[0]));
                if (!checkKey()) return fail('Fix the project key.', f('project_key'));
                if (!(parseInt(f('duration_weeks').value, 10) >= 1)) return fail('The duration must be at least 1 week.', f('duration_weeks'));
            }
            if (n === 1) {
                if (!checkSheet()) return fail('Fix the Sheet link, or leave it blank.', f('sheet'));
                if (f('cxalloy_project_id').value.trim() && !/^\d+$/.test(f('cxalloy_project_id').value.trim())) return fail('The CxAlloy project ID is a number.', f('cxalloy_project_id'));
            }
            if (n === 2) {
                const u = f('google_script_url').value.trim();
                if (u && !/^https:\/\/script\.google(usercontent)?\.com\/.+/.test(u)) return fail('That isn\'t an Apps Script web app URL. Leave it blank to add it later.', f('google_script_url'));
            }
            if (n === 5 && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(f('admin_email').value.trim())) return fail('Enter the admin\'s email.', f('admin_email'));
            return true;
        };

        const ticked = () => Object.fromEntries([...form.querySelectorAll('[data-check]')].map(c => [c.dataset.check, c.checked]));
        function gather() {
            const { parts, lists } = readParts(form);
            const at = new Date().toISOString();
            const checklist = {};
            Object.entries(ticked()).forEach(([id, on]) => { if (on) checklist[id] = { done: true, by: me, at }; });
            return {
                project_key: f('project_key').value.trim(),
                project_name: f('project_name').value.trim(),
                client_name: f('client_name').value.trim(),
                start_date: f('start_date').value,
                duration_weeks: parseInt(f('duration_weeks').value, 10),
                theme_color: f('theme_color').value,
                logo_url: f('logo_url').value.trim(),
                sheet_id: sheetIdFrom(f('sheet').value),
                cxalloy_project_id: f('cxalloy_project_id').value.trim(),
                cxalloy_instance: f('cxalloy_instance').value,
                google_script_url: f('google_script_url').value.trim(),
                structure_from: f('structure_from').value,
                settings_from: f('settings_from').value,
                copy_parts: parts,
                copy_lists: lists,
                modules: Object.fromEntries([...form.querySelectorAll('[data-module]')].map(c => [c.dataset.module, c.checked])),
                dropdown_source: (form.querySelector('[name="dropdown_source"]:checked') || {}).value || 'shared',
                admin_email: f('admin_email').value.trim().toLowerCase(),
                company: f('company').value.trim(),
                admins: f('admins').value.split(/[,;\s]+/).map(s => s.trim().toLowerCase()).filter(Boolean),
                setup_checklist: checklist
            };
        }
        function review() {
            const b = gather();
            const row = (k, v) => `<tr><th style="text-align:left; font-weight:600; padding:4px 12px 4px 0; vertical-align:top; white-space:nowrap;">${esc(k)}</th><td style="padding:4px 0;">${v}</td></tr>`;
            const none = `<span style="color:${C.muted};">Not yet</span>`;
            const open = CHECKS.filter(c => c[3] && !b.setup_checklist[c[0]]);
            form.querySelector('[data-review]').innerHTML = `
                <table style="border-collapse:collapse; width:100%;">
                    ${row('Project', `${esc(b.project_name)} (${esc(b.project_key)}) · ${esc(b.client_name)}`)}
                    ${row('Dates', `${esc(b.start_date)}, ${b.duration_weeks} weeks`)}
                    ${row('Google Sheet', b.sheet_id ? esc(b.sheet_id) : none)}
                    ${row('CxAlloy', b.cxalloy_project_id ? `${esc(b.cxalloy_project_id)} on ${esc(b.cxalloy_instance)}` : none)}
                    ${row('Apps Script', b.google_script_url ? 'URL entered' : none)}
                    ${row('Tables like', esc(b.structure_from))}
                    ${row('Settings', b.copy_parts.length ? `${b.copy_parts.map(p => p.replace(/_/g, ' ')).join(', ')} from ${esc(b.settings_from)}` : 'None copied')}
                    ${row('Modules', esc(MODULES.filter(x => b.modules[x[0]]).map(x => x[1]).join(', ') || 'None'))}
                    ${row('Dropdowns', b.dropdown_source === 'shared' ? 'Shared table' : 'Project\'s own table')}
                    ${row('Admins', esc([b.admin_email].concat(b.admins).join(', ')))}
                </table>
                <p style="margin:12px 0 4px; font-weight:600;">Still to do after creating (${open.length})</p>
                <ul style="margin:0; padding-left:18px; color:${C.muted};">${open.map(c => `<li>${esc(c[1])}: ${esc(c[2])}</li>`).join('')}</ul>`;
        }

        let cur = 0;
        const show = n => {
            cur = n;
            form.querySelectorAll('[data-step]').forEach(s => { s.hidden = Number(s.dataset.step) !== n; });
            form.querySelector('[data-step-label]').textContent = `Step ${n + 1} of ${STEPS.length}: ${STEPS[n]}`;
            form.querySelector('[data-bar]').style.width = `${Math.round((n + 1) / STEPS.length * 100)}%`;
            form.querySelector('[data-back]').style.visibility = n ? 'visible' : 'hidden';
            form.querySelector('[data-submit]').textContent = n === STEPS.length - 1 ? 'Create project' : 'Next';
            if (n === STEPS.length - 1) review();
            const first = form.querySelector(`[data-step="${n}"] input:not([type=hidden]), [data-step="${n}"] select`);
            if (first) first.focus();
        };
        form.querySelector('[data-back]').onclick = () => { err.style.display = 'none'; show(Math.max(0, cur - 1)); };

        form.onsubmit = async e => {
            e.preventDefault();
            if (!valid(cur)) return;
            if (cur < STEPS.length - 1) { show(cur + 1); return; }
            for (let n = 0; n < STEPS.length - 1; n++) if (!valid(n)) { show(n); valid(n); return; }
            const body = gather();
            if (!confirm(`Create project ${body.project_key} (${body.project_name})?\n\nThis creates its tables in the live database.`)) return;
            const btn = form.querySelector('[data-submit]');
            btn.disabled = true; btn.textContent = 'Creating...';
            try {
                const { data, error } = await sb.rpc('lp_create_project', { p: body });
                if (error) throw new Error(friendly(error));
                showCreated(m, data, body);
            } catch (ex) {
                console.warn('Create project failed:', ex.message || ex);
                err.textContent = ex.message || 'Creating the project failed. Nothing was created.';
                err.style.display = 'block';
                btn.disabled = false; btn.textContent = 'Create project';
            }
        };
        show(0);
    }

    // The checklist's open items, grouped, and the Engine Sheet row.
    function remainingHtml(key, info, done) {
        const open = CHECKS.filter(c => !(done[c[0]] && done[c[0]].done));
        const groups = [...new Set(open.map(c => c[1]))];
        const row = engineRow(key, info.sheet_id, info.cxalloy_project_id, info.cxalloy_instance);
        return `
            ${groups.map(g => `<p style="font-size:13px; font-weight:600; margin:10px 0 4px;">${esc(g)}</p><ul style="font-size:13px; padding-left:18px; margin:0;">${open.filter(c => c[1] === g).map(c => `<li>${esc(c[2])}${c[3] ? '' : ` <span style="color:${C.muted};">(optional)</span>`}</li>`).join('')}</ul>`).join('')}
            <p style="font-size:13px; font-weight:600; margin:12px 0 4px;">Engine Sheet, Sites tab row</p>
            <div style="display:flex; gap:8px; align-items:center;">
                <code data-engine-row style="flex:1; min-width:0; overflow-x:auto; white-space:pre; background:${C.page}; border:1px solid ${C.border}; border-radius:6px; padding:7px 9px; font-size:12px;">${esc(row.replace(/\t/g, ' | '))}</code>
                <button type="button" data-copy-row style="${btn2} padding:7px 12px; font-size:13px;">Copy row</button>
            </div>
            <p style="font-size:12px; color:${C.muted}; margin:4px 0 0;">${info.sheet_id && info.cxalloy_project_id ? 'Paste it into the first empty row; it fills Site key, Sheet ID, Mode, and the CxAlloy columns.' : 'Add the Sheet ID and CxAlloy project ID to the row before pasting.'}</p>`;
    }
    function wireCopyRow(root, key, info) {
        const b = root.querySelector('[data-copy-row]');
        if (!b) return;
        b.onclick = async () => {
            try { await navigator.clipboard.writeText(engineRow(key, info.sheet_id, info.cxalloy_project_id, info.cxalloy_instance)); b.textContent = 'Copied'; }
            catch (e) { b.textContent = 'Copy failed'; }
        };
    }

    function showCreated(m, result, body) {
        const settings = (result.settings || []).map(s => `<li>${esc(s.part.replace(/_/g, ' '))}: ${esc(s.result)}</li>`).join('');
        // An older lp_create_project ignores the modules and setup details.
        const old = !(result.settings || []).some(s => s.part === 'modules');
        m.body.innerHTML = `
            <p style="font-size:15px; margin-top:0;"><b>${esc(body.project_name)}</b> (${esc(result.project_key)}) is ready.</p>
            <div style="background:${C.page}; border:1px solid ${C.border}; border-radius:8px; padding:12px; margin-bottom:12px;">
                <div style="font-size:12px; color:${C.muted};">Access code to share with the team</div>
                <div style="font-size:26px; font-weight:700; letter-spacing:4px;">${esc(result.access_code)}</div>
            </div>
            <ul style="font-size:13px; padding-left:18px; margin:0 0 12px;">
                <li>${(result.tables || []).length} tables created</li>
                <li>Admins: ${esc((result.admins || []).join(', '))}</li>
                ${settings}
            </ul>
            ${old ? `<p role="alert" style="font-size:13px; color:#b3261e;">The modules, Sheet, CxAlloy details and checklist weren't saved: run the latest sync/new_project.sql in Supabase, then set them in Settings.</p>` : ''}
            <h3 style="font-size:14px; margin:14px 0 4px;">Still to do</h3>
            <p style="font-size:12px; color:${C.muted}; margin:0;">Kept with the project: open it again from Switch project > Setup checklist.</p>
            ${remainingHtml(result.project_key, body, body.setup_checklist || {})}
            <div style="display:flex; justify-content:flex-end; gap:10px; flex-wrap:wrap; margin-top:16px;">
                <button data-done style="${btn2}">Close</button>
                <button data-open style="${btn1}">Open project</button>
            </div>`;
        wireCopyRow(m.body, result.project_key, body);
        m.body.querySelector('[data-done]').onclick = () => { m.close(); location.reload(); };
        m.body.querySelector('[data-open]').onclick = () => {
            sessionStorage.setItem('launchpad_skip_picker_once', result.project_key);
            location.reload();
        };
    }

    // The open project's setup checklist (ARC-728), for the platform owner.
    async function openChecklist(sb, key) {
        const m = modal('Setup checklist');
        m.body.innerHTML = `<p style="color:${C.muted}; font-size:14px;">Loading...</p>`;
        const { data: p, error } = await sb.from('launchpad_projects')
            .select('project_key, project_name, google_script_url, sheet_id, cxalloy_project_id, cxalloy_instance, setup_checklist')
            .eq('project_key', key).maybeSingle();
        if (error || !p) {
            const missing = error && (error.code === '42703' || /column .* does not exist/i.test(error.message || ''));
            m.body.innerHTML = `<p style="color:#b3261e; font-size:14px;">${missing ? 'The setup checklist isn\'t installed yet. Run the latest sync/new_project.sql in Supabase.' : esc((error && error.message) || 'The project could not be loaded.')}</p>`;
            return;
        }
        const state = p.setup_checklist || {};
        const done = Object.fromEntries(Object.entries(state).map(([k, v]) => [k, !!(v && v.done)]));
        const groups = [...new Set(CHECKS.map(c => c[1]))];
        const n = CHECKS.filter(c => c[3]).length, d = CHECKS.filter(c => c[3] && done[c[0]]).length;
        const when = v => v && v.at ? ` <span style="color:${C.muted}; font-size:12px;">${esc((v.by || '').split('@')[0])}, ${esc(new Date(v.at).toLocaleDateString())}</span>` : '';
        m.body.innerHTML = `
            <p style="font-size:14px; margin-top:0;"><b>${esc(p.project_name || key)}</b> (${esc(key)}): ${d} of ${n} required items done.</p>
            <p style="font-size:12px; color:${C.muted}; margin:0 0 6px;">Sheet: ${p.sheet_id ? esc(p.sheet_id) : 'not set'} · CxAlloy: ${p.cxalloy_project_id ? `${esc(p.cxalloy_project_id)} on ${esc(p.cxalloy_instance || 'google')}` : 'not set'} · Apps Script: ${p.google_script_url ? 'set' : 'not set'}</p>
            <div data-list>
                ${groups.map(g => `<p style="font-size:13px; font-weight:600; margin:12px 0 6px;">${esc(g)}</p>` + CHECKS.filter(c => c[1] === g).map(([id, , what, req]) => `
                    <label style="display:flex; gap:8px; align-items:flex-start; font-size:13px; cursor:pointer; margin:0 0 6px;">
                        <input type="checkbox" data-check="${id}" ${done[id] ? 'checked' : ''} style="margin-top:2px;">
                        <span>${esc(what)}${req ? '' : ` <span style="color:${C.muted};">(optional)</span>`}${when(state[id])}</span>
                    </label>`).join('')).join('')}
            </div>
            <p style="font-size:13px; font-weight:600; margin:12px 0 4px;">Engine Sheet, Sites tab row</p>
            <div style="display:flex; gap:8px; align-items:center;">
                <code style="flex:1; min-width:0; overflow-x:auto; white-space:pre; background:${C.page}; border:1px solid ${C.border}; border-radius:6px; padding:7px 9px; font-size:12px;">${esc(engineRow(key, p.sheet_id, p.cxalloy_project_id, p.cxalloy_instance).replace(/\t/g, ' | '))}</code>
                <button type="button" data-copy-row style="${btn2} padding:7px 12px; font-size:13px;">Copy row</button>
            </div>
            <p data-error role="alert" style="display:none; color:#b3261e; font-size:13px; font-weight:600;"></p>
            <div style="display:flex; justify-content:flex-end; gap:10px; flex-wrap:wrap; margin-top:16px;">
                <button data-cancel style="${btn2}">Close</button>
                <button data-save style="${btn1}">Save</button>
            </div>`;
        wireCopyRow(m.body, key, p);
        m.body.querySelector('[data-cancel]').onclick = m.close;
        m.body.querySelector('[data-save]').onclick = async e => {
            const b = e.currentTarget, err = m.body.querySelector('[data-error]');
            const changed = {};
            m.body.querySelectorAll('[data-check]').forEach(c => { if (c.checked !== !!done[c.dataset.check]) changed[c.dataset.check] = c.checked; });
            if (!Object.keys(changed).length) { m.close(); return; }
            b.disabled = true; b.textContent = 'Saving...';
            const { error: saveErr } = await sb.rpc('lp_save_setup_checklist', { p_key: key, p_items: changed });
            if (saveErr) {
                console.warn('Saving the setup checklist failed:', saveErr.message || saveErr);
                err.textContent = friendly(saveErr); err.style.display = 'block';
                b.disabled = false; b.textContent = 'Save';
                return;
            }
            m.close();
        };
    }

    async function openCopySettings(sb, currentKey) {
        const m = modal('Copy settings from another project');
        m.body.innerHTML = `<p style="color:${C.muted}; font-size:14px;">Loading projects...</p>`;
        let projects;
        try { projects = (await loadProjects(sb)).filter(p => p.project_key !== currentKey); } catch (e) {
            m.body.innerHTML = `<p style="color:#b3261e; font-size:14px;">${esc(e.message)}</p>`;
            return;
        }
        if (!projects.length) { m.body.innerHTML = '<p style="font-size:14px;">There are no other projects to copy from.</p>'; return; }
        m.body.innerHTML = `
            <label style="${label}">Copy from<select data-from style="${input}">${projectOptions(projects)}</select></label>
            <div data-parts style="background:${C.page}; border:1px solid ${C.border}; border-radius:8px; padding:10px 12px;">${partsHtml()}</div>
            <p style="font-size:12px; color:${C.muted};">The ticked settings replace this project's (${esc(currentKey)}) current ones, the same as saving them here. The page reloads afterwards.</p>
            <p data-error role="alert" style="display:none; color:#b3261e; font-size:13px; font-weight:600;"></p>
            <div style="display:flex; justify-content:flex-end; gap:10px; flex-wrap:wrap;">
                <button data-cancel style="background:white; border:1px solid ${C.border}; border-radius:6px; padding:10px 16px; cursor:pointer; font-size:14px;">Cancel</button>
                <button data-go style="background:${C.action}; color:white; border:none; border-radius:6px; padding:10px 18px; cursor:pointer; font-weight:bold; font-size:14px;">Copy settings</button>
            </div>`;
        wireLists(m.body.querySelector('[data-parts]'));
        m.body.querySelector('[data-cancel]').onclick = m.close;
        m.body.querySelector('[data-go]').onclick = async e => {
            const btn = e.currentTarget;
            const err = m.body.querySelector('[data-error]');
            const from = m.body.querySelector('[data-from]').value;
            const { parts, lists } = readParts(m.body);
            if (!parts.length) { err.textContent = 'Tick at least one setting to copy.'; err.style.display = 'block'; return; }
            if (!confirm(`Copy ${parts.length} setting group(s) from ${from} into ${currentKey}?`)) return;
            btn.disabled = true; btn.textContent = 'Copying...';
            try {
                const { data, error } = await sb.rpc('lp_copy_project_settings', { p_from: from, p_to: currentKey, p_parts: parts, p_lists: lists });
                if (error) throw new Error(friendly(error));
                alert('Copied:\n' + (data || []).map(s => `• ${s.part.replace(/_/g, ' ')}: ${s.result}`).join('\n'));
                location.reload();
            } catch (ex) {
                console.warn('Copy settings failed:', ex.message || ex);
                err.textContent = ex.message || 'Copying failed. Nothing was changed.';
                err.style.display = 'block';
                btn.disabled = false; btn.textContent = 'Copy settings';
            }
        };
    }

    // Owner-only entry points. Each fills its slot only for the owner.
    async function mountPicker(sb, slot, email) {
        if (!slot || !(await isOwner(sb))) return;
        slot.innerHTML = `<button type="button" style="width:100%; margin-bottom:14px; padding:11px; border:1px dashed ${C.action}; border-radius:10px; background:white; color:${C.action}; font-weight:700; font-size:14px; cursor:pointer;">+ Add new project</button>`;
        slot.querySelector('button').onclick = () => openCreate(sb, { email });
    }

    async function mountPopover(sb, slot, email, currentProjectKey) {
        if (!slot || !(await isOwner(sb))) return;
        const b = 'width:100%; margin-top:6px; text-align:left; background:white; border-radius:7px; padding:8px 10px; font-size:13px; font-weight:600; color:' + C.action + '; cursor:pointer;';
        slot.innerHTML = `<button type="button" data-new style="${b} border:1px dashed ${C.action};">+ Add new project</button>`
            + (currentProjectKey ? `<button type="button" data-checklist style="${b} border:1px solid ${C.border};">Setup checklist for ${esc(currentProjectKey)}</button>` : '');
        const go = fn => e => {
            e.stopPropagation();
            const pop = document.getElementById('switch-project-popover');
            if (pop) pop.remove();
            fn();
        };
        slot.querySelector('[data-new]').onclick = go(() => openCreate(sb, { email, currentProjectKey }));
        const cl = slot.querySelector('[data-checklist]');
        if (cl) cl.onclick = go(() => openChecklist(sb, currentProjectKey));
    }

    async function mountSettings(sb, slot, currentKey) {
        if (!slot || !(await isOwner(sb))) return;
        slot.style.display = '';
        slot.innerHTML = `
            <h2 style="color:${C.text}; margin:0;">Copy Settings</h2>
            <p style="font-size:12px; color:${C.muted}; margin:0 0 12px;">Copy schedule, navigation, seal, tracker and dropdown settings from another project into this one. Only you can see this.</p>
            <button type="button" style="background:white; border:1px solid ${C.action}; color:${C.action}; border-radius:6px; padding:9px 14px; cursor:pointer; font-weight:600; font-size:14px;">Copy settings from another project...</button>`;
        slot.querySelector('button').onclick = () => openCopySettings(sb, currentKey);
    }

    window.LPProjectSetup = { isOwner, openCreate, openCopySettings, openChecklist, mountPicker, mountPopover, mountSettings, suggestKey, sheetIdFrom, engineRow, CHECKS };
})();
