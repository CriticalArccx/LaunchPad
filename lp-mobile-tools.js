// Phone tools box (ARC-837). On phones the page band shows only the
// module's name and a "Search & filters" button; the module's search,
// filters, view switch, stats and band buttons (Export, Add...) sit in a box
// that button opens. Closed by default and again on every module switch, so
// the content gets the screen. What is hidden when closed is set in
// css/launchpad-mobile.css (body:not(.lp-m-tools-open) ...).
(function () {
    const mq = window.matchMedia ? window.matchMedia('(max-width: 768px)') : null;
    const isPhone = () => !!(mq && mq.matches);
    // The parts of a module that go in the box.
    const TOOL_SEL = '#sched-top, #sched-dock, .filter-dock, .stats-grid, .lp-dist, .br-modes';

    function activeView() {
        return Array.from(document.querySelectorAll('#app-body > [id$="-view"]')).find(v => v.offsetParent !== null) || null;
    }

    function ensureButton() {
        const band = document.getElementById('page-band');
        if (!band) return null;
        let btn = document.getElementById('lp-m-tools');
        if (btn) return btn;
        btn = document.createElement('button');
        btn.type = 'button';
        btn.id = 'lp-m-tools';
        btn.className = 'lp-m-tools';
        btn.setAttribute('aria-expanded', 'false');
        btn.innerHTML = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M2.5 3.5h11l-4.2 5v4l-2.6 1.2V8.5l-4.2-5Z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>'
            + '<span>Search &amp; filters</span><span class="lp-m-tools-dot" hidden title="A search or filter is on"></span>'
            + '<svg class="lp-m-tools-chev" width="14" height="14" viewBox="0 0 12 12" fill="none" aria-hidden="true"><path d="M3 4.5 6 7.5l3-3" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
        btn.addEventListener('click', () => setOpen(!document.body.classList.contains('lp-m-tools-open')));
        const actions = document.getElementById('page-band-actions');
        band.insertBefore(btn, actions || null);
        return btn;
    }

    function setOpen(open) {
        document.body.classList.toggle('lp-m-tools-open', !!open);
        const btn = document.getElementById('lp-m-tools');
        if (btn) btn.setAttribute('aria-expanded', open ? 'true' : 'false');
        if (open) { const v = activeView(); if (v) v.scrollTop = 0; }
    }

    // Show the button only where the module has tools, and mark it when a
    // search or filter is on, since the box hides that.
    let pending = false;
    function refresh() {
        pending = false;
        const btn = ensureButton();
        if (!btn) return;
        const v = activeView();
        const tools = v ? Array.from(v.querySelectorAll(TOOL_SEL)) : [];
        btn.hidden = !tools.length;
        const on = tools.some(t => Array.from(t.querySelectorAll('input[type="search"], input.input:not([type]), #app-search-input')).some(i => i.value && i.value.trim())
            || Array.from(t.querySelectorAll('.fbadge')).some(b => b.textContent.trim() && b.textContent.trim() !== '0'));
        const dot = btn.querySelector('.lp-m-tools-dot');
        if (dot) dot.hidden = !on;
    }
    function soon() { if (!pending) { pending = true; requestAnimationFrame(refresh); } }

    if (typeof updatePageBand === 'function') {
        const base = updatePageBand;
        updatePageBand = function (viewType, navBtn) {
            base(viewType, navBtn);
            setOpen(false);
            soon();
        };
    }
    window.addEventListener('load', () => {
        ensureButton();
        refresh();
        const body = document.getElementById('app-body');
        if (body && window.MutationObserver) new MutationObserver(soon).observe(body, { childList: true, subtree: true });
        document.addEventListener('input', soon, true);
        if (mq && mq.addEventListener) mq.addEventListener('change', () => { if (!isPhone()) setOpen(false); soon(); });
    });
})();
