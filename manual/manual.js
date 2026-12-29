// The manual's page: search, the contents following the reading, the other language on the same
// section, and Save as PDF. Without it the page still reads whole.
(function () {
    'use strict';
    const $ = (s) => document.querySelector(s);
    const all = (s, el) => [...(el || document).querySelectorAll(s)];
    const plain = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^\p{L}\p{N}%°]+/gu, ' ').trim();

    // ---- contents ----
    const links = new Map(all('.toc a').map((a) => [a.getAttribute('href').slice(1), a]));
    const heads = all('main h2, main h3');
    function follow() {
        const line = 110;
        let at = null;
        for (const h of heads) {
            if (h.getBoundingClientRect().top > line) break;
            at = h;
        }
        const chapter = at && at.closest('section').querySelector('h2');
        for (const [id, a] of links) {
            const on = !!at && (id === at.id || id === chapter.id);
            a.classList.toggle('on', on);
            if (on && id === chapter.id) a.setAttribute('aria-current', 'true');
            else a.removeAttribute('aria-current');
        }
        all('.toc > details > ol > li').forEach((li) => li.classList.toggle('open', !!chapter && li.firstElementChild === links.get(chapter.id)));
        // The contents scroll on their own when they don't fit: keep the place in view.
        const nav = $('.toc');
        const here = at && links.get(at.id);
        if (here && nav.scrollHeight > nav.clientHeight) {
            const top = here.getBoundingClientRect().top - nav.getBoundingClientRect().top;
            if (top < 40 || top > nav.clientHeight - 60) nav.scrollTop += top - nav.clientHeight / 2;
        }
        const other = $('.lang');
        other.href = other.href.split('#')[0] + (at ? `#${at.id}` : '');
    }
    let waiting = false;
    addEventListener('scroll', () => {
        if (waiting) return;
        waiting = true;
        requestAnimationFrame(() => {
            waiting = false;
            follow();
        });
    }, { passive: true });
    follow();
    const contents = $('.toc details');
    const narrow = matchMedia('(max-width: 940px)');
    const fold = () => { contents.open = !narrow.matches; };
    narrow.addEventListener('change', fold);
    fold();
    contents.addEventListener('click', (e) => { if (narrow.matches && e.target.closest('a')) contents.open = false; });

    // ---- search ----
    // What can be found: sections, controls, messages, movements and paragraphs.
    const index = all('main h2, main h3, main .ctl, main .msg, main .moves li, main .patterns li, main .masks li, main section > p, main .note p, main section > ul > li, main section > ol > li, main tbody tr').map((el) => {
        const head = /^H[23]$/.test(el.tagName);
        const name = head ? el : el.querySelector('dt, q, b, td');
        const chapter = el.closest('section').querySelector('h2');
        let h = el;
        while (h && !/^H[23]$/.test(h.tagName)) h = h.previousElementSibling || h.parentElement;
        const own = (n) => [...n.childNodes].filter((c) => !(c.classList && (c.classList.contains('num') || c.classList.contains('meta')))).map((c) => c.textContent).join('').trim();
        const title = head ? own(el) : name && el.matches('.ctl, .msg, .moves li, .patterns li, .masks li, tr') ? own(name) : el.textContent.trim();
        return { el, head, title, where: head && h === chapter ? '' : own(head ? chapter : h || chapter), t: plain(title), all: plain(el.textContent) };
    });
    const q = $('#q');
    const hits = $('#hits');
    let shown = [];
    let on = 0;

    function find(text) {
        const words = plain(text).split(' ').filter(Boolean);
        if (!words.length) return [];
        // A pasted message has the reader's own numbers and names in it: most of its words are enough.
        const need = words.length > 5 ? Math.ceil(words.length * 0.6) : words.length;
        return index.map((x) => {
            const has = words.filter((w) => x.all.includes(w)).length;
            if (has < need) return null;
            const inTitle = words.filter((w) => x.t.includes(w)).length;
            const starts = x.t.startsWith(words[0]) ? 2 : 0;
            return { x, score: has * 2 + inTitle * 3 + starts + (x.head ? 2 : 0) - Math.min(3, x.t.length / 90) };
        }).filter(Boolean).sort((a, b) => b.score - a.score).slice(0, 9).map((r) => r.x);
    }
    function mark(i) {
        on = (i + shown.length) % shown.length;
        all('a', hits).forEach((a, k) => a.classList.toggle('on', k === on));
        const a = hits.children[on];
        if (a) a.scrollIntoView({ block: 'nearest' });
    }
    function show() {
        shown = find(q.value);
        hits.textContent = '';
        hits.hidden = !q.value.trim();
        for (const x of shown) {
            const a = document.createElement('a');
            a.href = '#';
            a.append(x.title.length > 120 ? `${x.title.slice(0, 117)}…` : x.title);
            if (x.where) a.append(Object.assign(document.createElement('small'), { textContent: x.where }));
            a.addEventListener('click', (e) => {
                e.preventDefault();
                go(x);
            });
            hits.append(a);
        }
        if (shown.length) mark(0);
        else hits.append(Object.assign(document.createElement('p'), { textContent: hits.dataset.none }));
    }
    function go(x) {
        hits.hidden = true;
        q.blur();
        if (x.head) location.hash = x.el.id;
        x.el.scrollIntoView({ block: x.head ? 'start' : 'center' });
        x.el.classList.remove('flash');
        void x.el.offsetWidth;
        x.el.classList.add('flash');
    }
    q.addEventListener('input', show);
    q.addEventListener('focus', () => { if (q.value.trim()) show(); });
    q.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowDown' && shown.length) mark(on + 1);
        else if (e.key === 'ArrowUp' && shown.length) mark(on - 1);
        else if (e.key === 'Enter' && shown[on]) go(shown[on]);
        else if (e.key === 'Escape') {
            q.value = '';
            hits.hidden = true;
            q.blur();
        } else return;
        e.preventDefault();
    });
    addEventListener('keydown', (e) => {
        if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey || document.activeElement === q) return;
        e.preventDefault();
        q.focus();
    });
    document.addEventListener('click', (e) => { if (!e.target.closest('.search')) hits.hidden = true; });

    // ---- paper ----
    $('#print').addEventListener('click', () => print());
    addEventListener('beforeprint', () => { contents.open = true; });
    addEventListener('afterprint', fold);
})();
