// Cap-o-matic panel. Renders look A and drives the Style and Transcribe steps.
(function () {
    'use strict';

    const { h, icon } = window.dom;
    const { t } = window.i18n;
    const Core = window.CapCore;
    const api = window.cap;

    const STEPS = ['style', 'transcribe', 'edit', 'deliver'];
    const EMPTY_DATA = () => ({ transcript: null, captions: [] });

    const S = {
        screen: 'style',
        connected: null,
        error: null,
        ctx: null,
        key: null,
        settings: null,
        appInfo: { version: '', dataDir: '' },
        data: EMPTY_DATA(),
        existing: null,
        source: 'audio',
        audioTracks: null,
        subTrack: 1,
        busy: null,
        bin: null,
        binLoading: false,
        filter: 'all',
        query: '',
        message: null,
        editMode: 'group',
        sel: -1,
        playIdx: -1,
        hist: { past: [], future: [] },
        confirmRebuild: false,
        deliverMode: 'create',
        pvIdx: null,
        tracks: undefined,
        families: undefined,
        modStyle: null,
        progress: null,
        guideArmed: false,
        renderWarn: false
    };

    const $ = (id) => document.getElementById(id);

    // Errors with a code show their translated message ("err.<code>"), others the English text.
    async function call(name, ...args) {
        const res = await api[name](...args);
        if (!res || !res.ok) {
            const key = res && res.code ? `err.${res.code}` : null;
            // Resolve has another timeline open: the panel goes to it (init's timer).
            if (res && (res.code === 'otherTimeline' || res.code === 'timelineChanged')) S.stale = true;
            // The license ended with the panel open: from here on it shows the free version.
            if (res && res.code === 'licensePro') setTimeout(() => checkLicense(false), 0);
            throw Object.assign(new Error(key && window.i18n.has(key) ? t(key, res.vars || undefined) : res ? res.error : t('err.noAnswer')), { vars: (res && res.vars) || null });
        }
        return res.data;
    }

    // The timeline the panel is working on: what changes Resolve carries it, so it's refused if
    // another one is open by then (resolve.js timeline).
    const timelineId = () => (S.key ? S.key.split('|')[1] : null);

    function flash(text, err) {
        S.message = text ? { text, err: !!err } : null;
        renderFooter();
    }

    function timeline() {
        return S.ctx && S.ctx.timeline;
    }

    function fps() {
        return timeline() ? timeline().fps : 30;
    }

    function tc(frame) {
        return Core.timecode.fromFrames(frame, fps(), timeline() && timeline().dropFrame);
    }

    function duration(frames) {
        const s = Math.max(0, Math.round(frames / fps()));
        return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    }

    // ------------------------------------------------------------ persistence

    // The settings are global (the last look used, what a new timeline starts with), and each
    // timeline keeps its own look too (owner, 2026-11-28): every save stores the look in the
    // timeline's data, never while that data is still loading (it would land on the wrong one).
    function saveSettings() {
        call('saveSettings', S.settings).catch((e) => flash(e.message, true));
        if (S.key && !S.loadingData) {
            S.data.look = JSON.parse(lookSnapshot());
            saveDataSoon();
        }
    }

    // A timeline's own look ({ look, style, rules, brush, preset }, from lookSnapshot), applied
    // when it opens. The safe-zone mask stays the panel's.
    function applyTimelineLook(snap) {
        if (!snap || !snap.look || !snap.style) return;
        const L = look();
        const guide = L.guide;
        for (const k of Object.keys(L)) delete L[k];
        Object.assign(L, JSON.parse(JSON.stringify(snap.look)), guide === undefined ? {} : { guide });
        Object.assign(S.settings, JSON.parse(JSON.stringify({ style: snap.style, rules: snap.rules || S.settings.rules, brush: snap.brush || S.settings.brush })));
        if (snap.preset) S.settings.preset = snap.preset;
        else delete S.settings.preset;
        call('saveSettings', S.settings).catch((e) => flash(e.message, true));
    }

    function saveData() {
        if (!S.key) return;
        const [pid, tid] = S.key.split('|');
        call('saveTimelineData', pid, tid, S.data).catch((e) => flash(e.message, true));
    }

    // What saveDataSoon still holds, now: before S.data becomes another timeline's, and on closing.
    function saveDataNow() {
        if (saveTimer) saveData();
        clearTimeout(saveTimer);
        saveTimer = null;
    }

    // ------------------------------------------------------------ duplicated timelines
    // Resolve gives a duplicated timeline a new id, and Cap-o-matic keeps its data per id, so a copy
    // opens empty (owner, 2026-11-28: the spelling fixes stayed with the original). The project's
    // other timelines with saved data are ranked (core/copies.js): the likeliest original is offered
    // on every screen, and Transcribe → Another timeline lists them all.

    // offer: also pick the one to offer (on opening the timeline only, so a dismissed offer stays away).
    async function loadCopySources(offerIt) {
        if (!api.copySources || !S.key) return;
        const key = S.key;
        const [pid, tid] = key.split('|');
        let list = [];
        let offer = null;
        try {
            const res = await call('copySources', pid, tid);
            if (res && res.current) {
                list = Core.copies.rank(res.current, res.others);
                offer = Core.copies.likelyOriginal(list);
            }
        } catch (e) {
            // Resolve busy or gone: the list just stays empty; Another timeline can ask again.
        }
        if (S.key !== key) return;
        S.copySources = list;
        if (offerIt) S.copyOffer = !S.data.transcript && !S.data.captions.length ? offer : null;
        render();
    }

    // Takes the transcript, captions and rules saved for another timeline of the project. Replacing
    // this timeline's own takes a second click.
    async function copyFrom(src) {
        if (!S.key || !src) return;
        if ((S.data.transcript || S.data.captions.length) && S.confirmCopy !== src.id) {
            S.confirmCopy = src.id;
            flash(t('cp.replaceWarn', { name: src.name }), true);
            renderScreen();
            return;
        }
        S.confirmCopy = null;
        const [pid] = S.key.split('|');
        try {
            const data = Core.copies.clean(await call('timelineData', pid, src.id));
            if (!data) throw new Error(t('cp.gone', { name: src.name }));
            S.data = Object.assign(EMPTY_DATA(), Core.copies.carryOver(data, src));
            // Its look too; an original saved before 0.2.19 has none, so this one keeps its own.
            if (S.data.look) applyTimelineLook(S.data.look);
            else S.data.look = JSON.parse(lookSnapshot());
            lookHist.past = [];
            lookHist.future = [];
            S.hist = { past: [], future: [] };
            S.sel = -1;
            S.playIdx = -1;
            S.pvIdx = null;
            S.existing = null;
            S.copyOffer = null;
            saveData();
            go(S.data.captions.length ? 'edit' : 'transcribe');
            flash(t('cp.done', { name: src.name, n: S.data.captions.length }));
        } catch (e) {
            flash(e.message, true);
        }
    }

    // "Looks like a copy of …": shown at the top of every working screen until used or dismissed.
    function copyOfferNote() {
        const o = S.copyOffer;
        if (!o || S.data.transcript || S.data.captions.length || S.screen === 'settings') return null;
        return h('div', { class: 'copy-offer' }, note([
            h('span', null, t(o.sameAudio ? 'cp.offer' : 'cp.offerMoved', { name: o.name, words: o.words, captions: o.captions })), ' ',
            h('button', { type: 'button', class: 'btn small primary', onclick: () => copyFrom(o) }, t('cp.use')), ' ',
            h('button', { type: 'button', class: 'linklike', onclick: () => {
                S.copyOffer = null;
                renderScreen();
            } }, t('cp.dismiss'))
        ]));
    }

    // Transcribe → Another timeline: every timeline of the project with saved data, likeliest first.
    function viewCopySource() {
        if (S.copySources === undefined) {
            S.copySources = null;
            setTimeout(() => loadCopySources(false), 0);
        }
        if (!Array.isArray(S.copySources)) return h('div', { class: 'pad' }, h('div', { class: 'busy' }, h('span', { class: 'spinner' })));
        if (!S.copySources.length) return note(t('cp.none'));
        const when = (ms) => (ms ? new Date(ms).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' }) : '');
        return h('div', null,
            h('div', { class: 'copy-list' }, S.copySources.map((o) => h('div', { class: 'copy-row' },
                h('div', { class: 'copy-info' },
                    h('strong', null, o.name),
                    h('span', { class: 'meta' }, t('cp.meta', { words: o.words, captions: o.captions, when: when(o.savedAt) })),
                    h('span', { class: 'meta' + (o.sameAudio ? ' ok' : '') }, t(o.sameAudio ? 'cp.sameAudio' : 'cp.otherAudio'))),
                h('button', { type: 'button', class: 'btn small' + (S.confirmCopy === o.id ? ' primary' : ''), onclick: () => copyFrom(o) },
                    S.confirmCopy === o.id ? t('cp.useConfirm') : t('cp.use'))))),
            transcriptSummary());
    }

    async function loadTimelineData() {
        S.data = EMPTY_DATA();
        S.existing = null;
        S.audioTracks = null;
        S.hist = { past: [], future: [] };
        S.sel = -1;
        S.playIdx = -1;
        S.tracks = undefined;
        S.pvIdx = null;
        S.modStyle = null;
        S.copySources = undefined;
        S.copyOffer = null;
        S.confirmCopy = null;
        // Look undo and Live in viewer belong to the timeline that was open.
        lookHist.past = [];
        lookHist.future = [];
        S.live = false;
        if (!S.key) return;
        const key = S.key;
        const [pid, tid] = key.split('|');
        S.loadingData = true;
        try {
            const saved = Core.copies.clean(await call('timelineData', pid, tid));
            if (S.key !== key) return; // another timeline by now, loading its own
            if (saved) S.data = Object.assign(EMPTY_DATA(), saved);
            // Its test captions, known again after a restart (resolve.js rememberTests).
            if (Array.isArray(S.data.testIds) && S.data.testIds.length) call('rememberTests', S.data.testIds).catch(() => {});
        } catch (e) {
            flash(e.message, true);
        } finally {
            if (S.key === key) S.loadingData = false;
        }
        // A delivery here that never ended (the panel closed, or Resolve went down, halfway): undone now.
        if (S.key === key) finishLeft(key);
        // Its own look, if it has one; else it keeps the last one used, saved with it on the next change.
        if (S.data.look) applyTimelineLook(S.data.look);
        else S.data.look = JSON.parse(lookSnapshot());
        // Nothing saved here: maybe a duplicated timeline (a new id in Resolve). Look for its original.
        if (!S.data.transcript && !S.data.captions.length) setTimeout(() => loadCopySources(true), 0);
        if (!S.data.transcript) {
            try {
                const existing = await call('existingTranscription', tid);
                if (S.key === key) S.existing = existing;
            } catch (e) {
                if (S.key === key) S.existing = null;
            }
        }
    }

    async function finishLeft(key) {
        try {
            const res = await call('finishLeft', key.split('|')[1]);
            if (!res || S.key !== key) return;
            followSwaps(res.swapped);
            flash(t('de.recovered', res), true);
            loadTracks();
        } catch (e) {
            if (S.key === key && !S.stale) flash(e.message, true);
        }
    }

    // quiet: the window got focus. Nothing changed in Resolve, nothing is drawn again: the redraw
    // came while the click that focused the window was still held, replaced the field under it,
    // and dragging to select letters selected the whole panel instead (owner, 2026-12-02, Edit →
    // Spelling). A change is drawn once the mouse button is up.
    async function refresh(quiet) {
        // While something is under way its result belongs to the timeline shown: afterwards, then.
        if (S.busy) {
            S.stale = true;
            return;
        }
        S.stale = false;
        const was = quiet && S.connected === true ? JSON.stringify(S.ctx) : null;
        if (!quiet) {
            S.connected = null;
            renderHeader();
        }
        try {
            const ctx = await call('context');
            if (S.busy) { // started meanwhile
                S.stale = true;
                return;
            }
            S.ctx = ctx;
            S.connected = true;
            S.error = null;
            if (S.ctx.project && typeof S.ctx.project.renderCache === 'string') S.cacheOff = S.ctx.project.renderCache === 'none';
            const tl = S.ctx.timeline;
            const key = tl && S.ctx.project ? `${S.ctx.project.id}|${tl.id}` : null;
            if (key !== S.key) {
                saveDataNow();
                S.key = key;
                S.bin = null;
                await loadTimelineData();
            }
        } catch (e) {
            S.connected = false;
            S.error = e.message;
        }
        if (was == null || !S.connected || JSON.stringify(S.ctx) !== was) afterPointer(render);
        // Follows timeline switches and keeps the guide as long as the timeline.
        syncGuide(false);
    }

    // Runs fn now, or once the mouse button held down on the panel is released (after that
    // click's own handlers), so a redraw never pulls the element out from under a click or drag.
    let pointerHeld = false;
    let afterRelease = null;
    document.addEventListener('pointerdown', () => (pointerHeld = true), true);
    for (const type of ['pointerup', 'pointercancel']) {
        document.addEventListener(type, () => {
            pointerHeld = false;
            const fn = afterRelease;
            afterRelease = null;
            if (fn) setTimeout(fn, 0);
        }, true);
    }
    function afterPointer(fn) {
        if (pointerHeld) afterRelease = fn;
        else fn();
    }

    // ------------------------------------------------------------ small widgets

    // options: [value, text, disabled, title] (the last two optional).
    function seg(options, value, onPick, label) {
        return h('div', { class: 'seg', role: 'group', 'aria-label': label || null },
            options.map(([v, text, disabled, title]) => h('button', {
                type: 'button',
                class: v === value ? 'on' : '',
                'aria-pressed': String(v === value),
                disabled: !!disabled,
                title: title || null,
                onclick: () => onPick(v)
            }, text)));
    }

    // options: [value, text] pairs, or { group, options } for a labelled group of them.
    function select(id, options, value, onChange) {
        const opt = ([v, text]) => h('option', { value: String(v) }, text);
        const el = h('select', { id, class: 'field', onchange: (e) => onChange(e.target.value) },
            options.map((o) => (Array.isArray(o) ? opt(o) : h('optgroup', { label: o.group }, o.options.map(opt)))));
        el.value = String(value);
        return el;
    }

    function slider(id, label, min, max, step, value, onInput, onCommit) {
        const out = h('span', { class: 'val' }, String(value));
        const input = h('input', {
            id, type: 'range', min: String(min), max: String(max), step: String(step), value: String(value),
            oninput: (e) => {
                out.textContent = e.target.value;
                onInput(Number(e.target.value));
            },
            onchange: () => {
                lookDragging = false;
                if (onCommit) onCommit();
            }
        });
        return h('div', { class: 'row slider' }, h('label', { class: 'lbl', for: id }, label), input, out);
    }

    // An angle on a compass, as Fusion counts them: 0° right, 90° up. Drag the needle round (Shift
    // snaps to 15°) or use the arrow keys (1°, Shift 15°); like a slider, onInput follows and
    // onCommit runs on release. inward: the arrow points at the centre (where a word comes from)
    // rather than out to the rim (where it goes).
    function angleDial(id, label, value, onInput, onCommit, inward) {
        const NS = 'http://www.w3.org/2000/svg';
        const svg = (tag, attrs) => {
            const el = document.createElementNS(NS, tag);
            for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
            return el;
        };
        const ticks = [0, 90, 180, 270].map((a) => {
            const c = Math.cos((a * Math.PI) / 180);
            const s = Math.sin((a * Math.PI) / 180);
            return svg('line', { class: 'tick', x1: 24 + 17 * c, y1: 24 - 17 * s, x2: 24 + 20 * c, y2: 24 - 20 * s });
        });
        const needle = svg('line', { class: 'needle', x1: 24, y1: 24, x2: 24, y2: 24 });
        const head = svg('path', { class: 'head', d: '' });
        const pic = svg('svg', { viewBox: '0 0 48 48', 'aria-hidden': 'true' });
        pic.append(svg('circle', { class: 'ring', cx: 24, cy: 24, r: 20 }), ...ticks, needle, head, svg('circle', { class: 'hub', cx: 24, cy: 24, r: 2.2 }));
        const out = h('span', { class: 'val' }, `${value}°`);
        let v = value;
        const draw = () => {
            const r = (v * Math.PI) / 180;
            const c = Math.cos(r);
            const s = Math.sin(r);
            const rim = [24 + 18 * c, 24 - 18 * s];
            const tip = inward ? [24 + 5 * c, 24 - 5 * s] : rim;
            const d = inward ? -1 : 1;
            needle.setAttribute('x1', inward ? rim[0] : 24);
            needle.setAttribute('y1', inward ? rim[1] : 24);
            needle.setAttribute('x2', tip[0]);
            needle.setAttribute('y2', tip[1]);
            // The arrowhead: back along the needle, spread either side of it.
            const back = [tip[0] - 6 * d * c, tip[1] + 6 * d * s];
            head.setAttribute('d', `M${tip[0]} ${tip[1]}L${back[0] - 3.5 * s} ${back[1] - 3.5 * c}L${back[0] + 3.5 * s} ${back[1] + 3.5 * c}Z`);
            out.textContent = `${v}°`;
            dial.setAttribute('aria-valuenow', String(v));
            dial.setAttribute('aria-valuetext', `${v}°`);
        };
        const set = (next) => {
            const a = ((Math.round(next) % 360) + 360) % 360;
            if (a === v) return;
            v = a;
            draw();
            onInput(v);
        };
        const angleAt = (e) => {
            const b = pic.getBoundingClientRect();
            const a = (Math.atan2(b.top + b.height / 2 - e.clientY, e.clientX - b.left - b.width / 2) * 180) / Math.PI;
            return e.shiftKey ? Math.round(a / 15) * 15 : a;
        };
        let held = false;
        const release = () => {
            if (!held) return;
            held = false;
            dial.classList.remove('held');
            lookDragging = false;
            if (onCommit) onCommit();
        };
        const dial = h('div', {
            id, class: 'dial', role: 'slider', tabindex: '0', title: t('whip.dialTitle'), 'aria-label': label,
            'aria-valuemin': '0', 'aria-valuemax': '359',
            onpointerdown: (e) => {
                if (e.button !== 0) return;
                e.preventDefault();
                dial.focus();
                dial.setPointerCapture(e.pointerId);
                held = true;
                dial.classList.add('held');
                set(angleAt(e));
            },
            onpointermove: (e) => {
                if (held) set(angleAt(e));
            },
            onpointerup: release,
            onpointercancel: release,
            onkeydown: (e) => {
                const step = e.shiftKey ? 15 : 1;
                const by = { ArrowRight: step, ArrowUp: step, ArrowLeft: -step, ArrowDown: -step, PageUp: 15, PageDown: -15 }[e.key];
                if (by == null) return;
                e.preventDefault();
                set(e.shiftKey ? Math.round((v + by) / 15) * 15 : v + by);
                lookDragging = false;
                if (onCommit) onCommit();
            }
        }, pic);
        draw();
        return h('div', { class: 'row slider' }, h('span', { class: 'lbl' }, label), h('div', { class: 'dial-cell' }, dial), out);
    }

    function checkbox(id, label, checked, onChange, extra) {
        return h('div', { class: 'check' },
            h('input', { id, type: 'checkbox', checked: !!checked, onchange: (e) => onChange(e.target.checked) }),
            h('label', { for: id }, label),
            extra || null);
    }

    // A heading; `explain` adds its tip (below).
    function section(text, explain) {
        return h('h2', { class: 'section' }, text, explain ? tip(explain) : null);
    }

    // An explanation that shows only when the pointer rests on its small "i" (owner, 2026-12-04:
    // the panel's room is for its settings, explanations go in pop-ups). The system tooltip: it waits
    // for the pointer to rest, and is never cut off by the panel's edges or scrolling.
    function tip(text) {
        return h('span', { class: 'tip', role: 'note', 'aria-label': text, title: text }, 'i');
    }

    function note(content, kind) {
        return h('div', { class: 'note' + (kind ? ' ' + kind : '') }, content);
    }

    // ------------------------------------------------------------ header, rail, footer

    function renderHeader() {
        const tl = timeline();
        $('tlInfo').textContent = tl ? `${tl.name} · ${Number(tl.fps.toFixed(3))} fps` : '';
        $('tlInfo').title = $('tlInfo').textContent; // the full name when it's cut short
        $('connDot').className = 'dot' + (S.connected === true ? ' ok' : S.connected === false ? ' bad' : '');
        // Connected is the normal state, so it's just the green dot; problems get words.
        $('connText').textContent = S.connected === true ? '' : S.connected === false ? t('conn.bad') : t('conn.loading');
        $('connBtn').title = S.connected === false ? `${S.error || t('conn.bad')} · ${t('conn.reload')}` : `${t('conn.ok')} · ${t('conn.reload')}`;
        $('connBtn').setAttribute('aria-label', $('connBtn').title);
        const onTop = S.settings.onTop !== false;
        const pin = $('pinBtn');
        pin.className = 'pin' + (onTop ? ' on' : '');
        pin.title = onTop ? t('pin.on') : t('pin.off');
        pin.setAttribute('aria-label', pin.title);
        pin.setAttribute('aria-pressed', String(onTop));
        if (!pin.firstChild) pin.appendChild(icon('pin', 16));
        renderHeaderToggles();
        // A newer version (found when the panel opened, or by Check for updates), until it's installed.
        const u = S.upd || {};
        const newer = u.state === 'checked' && u.info && u.info.newer ? u.info.latest : null;
        const upd = $('updBtn');
        upd.hidden = !newer;
        if (newer) {
            upd.textContent = t('up.pill', { v: newer });
            upd.title = t('up.pillTitle', { v: newer });
            upd.onclick = () => {
                go('settings');
                const block = $('updAvail');
                if (block) block.scrollIntoView({ block: 'center' });
            };
        }
    }

    // Light editing and the render cache, beside the pin (owner, 2026-12-04: always in sight, without
    // taking the settings' room). Both are about Whip, so they show with Whip as the style (or light
    // editing while it's on); the cache only once the project's setting is known.
    function renderHeaderToggles() {
        const busy = !!S.busy || !S.connected;
        const light = $('lightBtn');
        const on = lightEditing();
        light.hidden = !(S.settings.lightEdit === true || isWhip());
        light.className = 'pin' + (on ? ' on' : '');
        light.title = on ? t('hd.lightOn') : t('hd.lightOff');
        light.setAttribute('aria-label', light.title);
        light.setAttribute('aria-pressed', String(on));
        light.disabled = busy;
        light.onclick = () => (on ? makeFinal() : lightOn());
        if (!light.firstChild) light.appendChild(icon('feather', 16));
        // Off by default (owner, 2026-12-04); on, Whip captions are set to cache, which also needs
        // the project's render cache on (amber until it is).
        const cache = $('cacheBtn');
        const want = S.settings.whipCache === true;
        cache.hidden = !isWhip();
        cache.className = 'pin cache' + (!want ? '' : S.cacheOff ? ' off' : ' ok');
        cache.title = !want ? t('hd.cacheOff') : S.cacheOff ? t('hd.cacheNone') : t('hd.cacheOn');
        cache.setAttribute('aria-label', cache.title);
        cache.setAttribute('aria-pressed', String(want));
        cache.disabled = busy;
        cache.onclick = () => {
            if (want && !S.cacheOff) {
                S.settings.whipCache = false;
                saveSettings();
                renderScreen();
                return;
            }
            S.settings.whipCache = true;
            saveSettings();
            if (S.cacheOff) renderCacheOn();
            else renderScreen();
        };
        if (!cache.firstChild) cache.appendChild(icon('cache', 16));
    }

    // Light editing is on unless turned off (owner, 2026-12-04: on by default).
    function lightEditing() {
        return S.settings.lightEdit !== false;
    }

    function renderRail() {
        const item = (key) => h('button', {
            type: 'button',
            class: 'nav' + (S.screen === key ? ' on' : ''),
            'aria-current': S.screen === key ? 'page' : null,
            onclick: () => go(key)
        }, icon(key), h('span', null, t('nav.' + key)));
        $('rail').setAttribute('aria-label', t('nav.steps'));
        $('rail').replaceChildren(...STEPS.map(item), h('div', { class: 'spacer' }), item('settings'));
    }

    function primary(text, onclick, disabled) {
        return h('button', { type: 'button', class: 'btn primary', disabled: !!disabled, onclick }, text);
    }

    function renderFooter() {
        let msg = '';
        let actions = [];
        const caps = S.data.captions.length;
        // Light Whip captions the panel couldn't make final on Resolve's Deliver page (watchPage), or that
        // went out in a render. Or a dialog of Resolve's is up, with those or the safe-zone mask there.
        if (S.lightAsk && !S.progress) {
            const { dialog, light, mask } = S.lightAsk;
            const ask = t(dialog ? (mask ? (light ? 'de.bothDialog' : 'de.maskDialog') : 'de.lightDialog') : S.lightAsk.rendered ? 'de.lightRender' : 'de.lightAsk', { n: S.lightAsk.n });
            $('footer').replaceChildren(h('div', { class: 'bar' },
                h('span', { class: 'msg err', title: ask }, ask),
                h('button', { type: 'button', class: 'btn ghost', onclick: () => { S.lightAsk = null; renderFooter(); } }, t('de.lightLater')),
                primary(t(!mask ? (dialog ? 'de.finalShort' : 'de.makeFinal') : light ? 'de.bothOff' : 'de.maskOff'), mask ? () => maskOff(light) : makeFinal, !!S.busy)));
            return;
        }
        if (S.screen === 'style') {
            msg = t('style.selected', { name: currentStyleName() });
            actions = [primary(`${t('ed.next')}: ${t('nav.transcribe')}`, () => go('transcribe'))];
        } else if (S.screen === 'transcribe') {
            const words = rangeWords();
            msg = words.length ? `${t('tr.words', { n: words.length })} · ${t('tr.captions', { n: buildCaptions(words).length })}` : t('tr.needWords');
            actions = [primary(S.confirmRebuild ? t('tr.replace') : t('tr.build'), buildNow, !words.length || !!S.busy)];
        } else if (S.screen === 'edit') {
            msg = t('tr.captions', { n: caps });
            actions = [
                h('button', { type: 'button', class: 'btn ghost', disabled: !caps, title: t('ed.exportTitle'), onclick: exportSrt }, t('ed.export')),
                primary(t('ed.next'), () => go('deliver'), !caps)
            ];
        } else if (S.screen === 'deliver') {
            const f = deliverFooter(caps);
            if (f.msg == null) {
                $('footer').replaceChildren(h('div', { class: 'bar' }, f.actions));
                return;
            }
            msg = f.msg;
            actions = f.actions;
        } else {
            msg = t('se.saved');
        }
        if (S.message) msg = S.message.text;
        $('footer').replaceChildren(h('div', { class: 'bar' },
            h('span', { class: 'msg' + (S.message && S.message.err ? ' err' : ''), title: msg }, msg),
            actions));
    }

    function go(screen) {
        S.screen = screen;
        S.message = null;
        S.confirmRebuild = false;
        if (screen === 'deliver') {
            S.tracks = undefined;
            S.pvPlay = undefined; // the preview opens on the caption at the playhead (followPlayhead)
        }
        render();
        // Edit's Update shows while the track the captions were placed on still holds them.
        if (screen === 'edit' && S.data.delivered && S.connected) loadTracks();
        $('screen').scrollTop = 0;
        if (screen === 'deliver' && !S.guideArmed) {
            S.guideArmed = true;
            syncGuide(true);
        }
    }

    function render() {
        renderHeader();
        renderRail();
        renderScreen();
        renderFooter();
    }

    function renderScreen() {
        const views = { style: viewStyle, transcribe: viewTranscribe, edit: viewEdit, deliver: viewDeliver, settings: viewSettings };
        pvTimers.forEach(clearInterval);
        pvTimers = [];
        renderHeaderToggles(); // they follow the style, busy and light editing
        const screen = $('screen');
        const top = screen.scrollTop;
        const offer = copyOfferNote();
        const typing = typingIn(screen);
        screen.replaceChildren(...(offer ? [offer] : []), views[S.screen]());
        screen.scrollTop = top;
        screen.classList.toggle('scrolled', screen.scrollTop > 0);
        if (typing) typing.restore(screen);
    }

    // The text field being typed in (by id, or class and data-i: Spelling's caption fields), so a
    // redraw puts the caret, the selected letters and what was typed back in its new copy.
    function typingIn(screen) {
        const el = document.activeElement;
        if (!el || !screen.contains(el) || !/^(INPUT|TEXTAREA)$/.test(el.tagName)) return null;
        if (el.tagName === 'INPUT' && !/^(text|search)$/.test(el.type)) return null;
        const sel = el.id ? `#${CSS.escape(el.id)}` : el.dataset.i != null && el.classList.length ? `${el.tagName.toLowerCase()}.${[...el.classList].map(CSS.escape).join('.')}[data-i="${el.dataset.i}"]` : null;
        if (!sel) return null;
        const { value, selectionStart, selectionEnd, selectionDirection } = el;
        return {
            restore(root) {
                const twin = root.querySelector(sel);
                if (!twin || twin === el) return;
                twin.value = value;
                twin.focus({ preventScroll: true });
                twin.setSelectionRange(selectionStart, selectionEnd, selectionDirection || 'none');
            }
        };
    }

    // ------------------------------------------------------------ Style

    // A preset's name as shown: built-ins in the panel's language.
    function presetName(p) {
        return Core.builtins.nameOf(p, S.settings.language);
    }

    // How a base style moves, in the panel's language ("Highlight" is a name for us).
    function animName(id) {
        return t('anim.' + id);
    }

    // The key S.settings.preset keeps: a built-in's id, or "mine:" and the name of one of yours.
    function presetKey(p) {
        return p.builtin ? p.id : 'mine:' + p.name;
    }

    function currentPreset() {
        const key = S.settings.preset;
        if (!key) return null;
        return Core.builtins.BUILTINS.find((p) => p.id === key) || presetList().find((p) => presetKey(p) === key) || null;
    }

    function currentStyleName() {
        const st = S.settings.style;
        if (st.source === 'bin') return st.name || '—';
        const found = window.STARTER_STYLES.find((s) => s.id === st.id);
        const preset = currentPreset();
        if (preset) return presetName(preset);
        // Whip without a preset: which of its patterns.
        if (found && found.whip) return `${animName('whip')} · ${t('whip.' + Core.whip.settings(look().whip).pattern)}`;
        return found ? animName(found.id) : '—';
    }

    function setStyle(style) {
        S.settings.style = style;
        delete S.settings.preset;
        saveSettings();
        renderScreen();
        renderFooter();
    }

    function viewStyle() {
        const st = S.settings.style;
        const source = S.styleSource || st.source;
        return h('div', null,
            h('div', { class: 'section-row' },
                section(t('style.title')),
                seg([['pack', t('style.pack')], ['bin', t('style.bin')]], source, (v) => {
                    S.styleSource = v;
                    renderScreen();
                })),
            source === 'pack' ? viewGallery() : viewBin());
    }

    // Every preset in one place: yours first, then the built-in ones by family (builtins.GROUPS).
    function viewGallery() {
        ensureFamilies();
        const mine = presetList();
        const lists = h('div', null);
        const fill = () => {
            const q = S.query.trim().toLowerCase();
            const named = (p) => !q || presetName(p).toLowerCase().includes(q);
            const shown = (id) => S.filter === 'all' || S.filter === id;
            const out = [];
            if (shown('mine') && (mine.length || S.filter === 'mine')) {
                const list = mine.filter(named);
                out.push(h('p', { class: 'sub-head' }, t('se.yourPresets')),
                    list.length ? h('div', { class: 'tiles' }, list.map(ownTile)) : h('p', { class: 'hint' }, t(q ? 'style.none' : 'se.noPresets')));
                if (!q) out.push(presetTools(mine));
            }
            for (const g of Core.builtins.GROUPS) {
                const list = shown(g) ? Core.builtins.BUILTINS.filter((p) => p.group === g && named(p)) : [];
                if (list.length) out.push(h('p', { class: 'sub-head' }, t('group.' + g), h('span', { class: 'sub-note' }, t('group.' + g + '.note'))), h('div', { class: 'tiles' }, list.map(presetTile)));
            }
            lists.replaceChildren(...(out.length ? out : [h('p', { class: 'hint' }, t('style.none'))]));
            requestAnimationFrame(() => fitTiles(lists));
        };
        const chips = h('div', { class: 'chips' }, ['all', 'mine', ...Core.builtins.GROUPS].map((f) => h('button', {
            type: 'button',
            class: 'chip' + (S.filter === f ? ' on' : ''),
            'aria-pressed': String(S.filter === f),
            onclick: () => {
                S.filter = f;
                renderScreen();
            }
        }, t('group.' + f))));
        fill();
        return h('div', null,
            h('div', { class: 'pad stack', style: 'padding-bottom:4px' },
                h('label', { class: 'search' }, icon('search', 14),
                    h('input', {
                        id: 'styleSearch', type: 'search', value: S.query, placeholder: t('style.search'), 'aria-label': t('style.search'),
                        oninput: (e) => {
                            S.query = e.target.value;
                            fill();
                        }
                    })),
                chips),
            lists);
    }

    // The words of a card, as big as its stage holds them (Whip's stills fit themselves).
    function fitTiles(root) {
        for (const el of root.querySelectorAll('.tile')) if (el.fitSample) el.fitSample();
    }

    // Behind a card's words, a blurred shot: every preset its own light, the same each time.
    function stageOf(p) {
        let n = 0;
        for (const ch of p.id || p.name) n = (n * 31 + ch.codePointAt(0)) % 360;
        return `background:radial-gradient(90% 120% at 25% 15%, hsl(${n} 26% 40%), transparent 70%), radial-gradient(80% 110% at 85% 90%, hsl(${(n + 50) % 360} 30% 27%), transparent 72%), hsl(${(n + 20) % 360} 24% 17%);`;
    }

    // The sample line in a case mode, for presets without words of their own: "MIRA ESTA PARTE",
    // "mira esta parte" or "Mira esta parte".
    function sampleWords(caseMode) {
        const words = t('style.sample').split('|').map((w) => w.toLocaleLowerCase());
        if (caseMode === 'upper') return words.map((w) => w.toLocaleUpperCase());
        if (caseMode !== 'lower') words[0] = words[0].charAt(0).toLocaleUpperCase() + words[0].slice(1);
        return words;
    }

    // A card's lines of { text, on }: the preset's sample, or the standard one cut to its rules.
    function sampleLines(p, caseMode) {
        const own = Core.builtins.sampleOf(p, S.settings.language);
        if (own) return own;
        const all = sampleWords(caseMode);
        if (p.rules && p.rules.maxWords === 1) return [[{ text: all[1], on: true }]];
        return [[{ text: all[0], on: false }, { text: all[1], on: true }], [{ text: all[2], on: false }]];
    }

    // A preset as a gallery card, painted like the Deliver preview: its font, colours, outline, box
    // and shadow on its base style, with words that suit it. Choosing it applies the whole preset.
    function presetTile(p) {
        const st = p.style && p.style.source === 'pack' ? window.STARTER_STYLES.find((x) => x.id === p.style.id) : null;
        const L = Object.assign({}, DEFAULT_LOOK, p.look);
        const font = L.font || 'Montserrat';
        const has = !st || installed(font);
        const on = S.settings.preset === presetKey(p);
        const card = (stage, attrs) => h('button', Object.assign({
            type: 'button', class: 'tile' + (on ? ' on' : ''), 'aria-pressed': String(on), 'data-preset': presetKey(p),
            title: has ? `${presetName(p)} · ${font}` : t('de.fontNotInstalled', { font }),
            onclick: () => applyPreset(p)
        }, attrs),
        h('span', { class: 'stage', style: stageOf(p) }, stage),
        h('span', { class: 'tile-meta' }, h('span', { class: 'n' }, presetName(p)),
            Core.plan.isPro(p) ? proMark() : null,
            h('span', { class: 't' + (has ? '' : ' missing') }, !has ? t('de.fontNotInstalled', { font }) : st ? animName(st.id) : t('style.binShort'))));
        if (!st) return card(h('span', { class: 'stage-name' }, (p.style && p.style.name) || presetName(p)));

        const lines = sampleLines(p, L.caseMode);
        const words = lines.flat();
        const b = p.brush || {};
        if (st.whip) {
            const emph = b.color ? { color: b.color, size: b.size || 1, font: b.font || '', fontStyle: b.fontStyle || '' } : null;
            const still = whipStill(L, words.map((w) => ({ text: w.text, emph: w.on ? emph : null })));
            return cardMotion(card(still), still.play, still.pause);
        }
        const fStyle = L.font ? fontStyleFor(L.font, L.fontStyle) : 'ExtraBold';
        const lineNow = () => lineOf(font, fStyle);
        // The word the preset paints by itself: the hook's look, or the brush's.
        const painted = !p.painted ? null : L.hook && L.hook.on ? L.hook : b;
        const paintedCss = () => {
            if (!painted) return '';
            const s = painted.font ? painted.fontStyle || fontStyleFor(painted.font) : fStyle;
            const size = Math.min(1.3, painted.size || 1) * (painted.font ? lineNow() / lineOf(painted.font, s) : 1);
            return `color:${painted.color};font-size:${size.toFixed(3)}em;` + (painted.font ? fontDecl(painted.font, s) : '');
        };
        const spans = words.map((w) => h('span', null, w.text));
        let k = 0;
        const inner = h('span', null, ...lines.map((l, i) => [i ? h('br') : null, l.map(() => spans[k++])]));
        // Data's number counts on its card too.
        const cardCount = words.map((w) => (L.count && L.count.on ? Core.count.resolve(w.text, Object.assign({}, L.count, { lang: S.settings.language })) : null));
        let px = 20;
        let now = -1;
        // now < 0: the still, its marked words as the spoken ones. Else the words come one by one, as
        // the Deliver preview plays them. Shadows are scaled with the text.
        const paint = (a) => {
            now = a;
            const line = lineNow();
            const P = lookPaint(L, st, false, (px * line) / (Core.fonts.LINE_PER_SIZE * (L.size / 1000) * 1080), line, a < 0);
            inner.style.cssText = P.line + `font-size:${px.toFixed(2)}px;`;
            spans.forEach((sp, i) => {
                const active = a < 0 ? words[i].on && !painted : i === a;
                sp.style.cssText = P.shade(P.word(i, a < 0 ? (active ? i : -1) : a) + fontDecl(font, fStyle) + (painted && words[i].on ? paintedCss() : ''), active);
                if (cardCount[i]) {
                    const own = painted && words[i].on && painted.font ? [painted.font, painted.fontStyle || fontStyleFor(painted.font)] : [font, fStyle];
                    if (active && a >= 0) playCount(sp, cardCount[i], 700, digitsOf(...own));
                    else if (a < 0) {
                        sp.countRun = null;
                        sp.textContent = words[i].text;
                    }
                }
            });
        };
        paint(-1);
        const btn = card(inner);
        btn.fitSample = () => {
            const stage = inner.parentElement;
            const box = inner.getBoundingClientRect();
            if (!stage || !box.width || !box.height) return;
            const next = Math.max(9, Math.min(38, px * Math.min((stage.clientWidth - 22) / box.width, (stage.clientHeight * 0.74) / box.height)));
            if (Math.abs(next - px) < 0.2) return;
            px = next;
            paint(now);
        };
        // A font still loading measures as another one: fit again once it's in.
        const wait = fontsPending([canvasFont({ family: font, style: fStyle }, 100)]);
        if (wait) wait.then(() => requestAnimationFrame(() => { paint(now); btn.fitSample(); }));
        return wordCycle(btn, words.length, paint);
    }

    // One of your presets: its card, with export and delete.
    function ownTile(p) {
        const list = presetList();
        return h('div', { class: 'own-tile' }, presetTile(p), h('div', { class: 'own-actions' },
            h('button', {
                type: 'button', class: 'icon-btn', title: t('se.export'), 'aria-label': `${t('se.export')}: ${p.name}`,
                onclick: async () => {
                    try {
                        const saved = await call('exportPreset', p);
                        if (saved) flash(t('ed.exported', { path: saved }));
                    } catch (e) {
                        flash(e.message, true);
                    }
                }
            }, icon('download', 14)),
            S.confirmDelete === p.name
                ? h('button', {
                    type: 'button', class: 'btn small danger', onclick: () => {
                        S.confirmDelete = null;
                        savePresetList(list.filter((x) => x !== p));
                        renderScreen();
                    }
                }, t('se.deleteConfirm'))
                : h('button', {
                    type: 'button', class: 'icon-btn', title: t('se.delete'), 'aria-label': `${t('se.delete')}: ${p.name}`,
                    onclick: () => {
                        S.confirmDelete = p.name;
                        renderScreen();
                    }
                }, icon('trash', 14))));
    }

    async function scanBin() {
        S.binLoading = true;
        renderScreen();
        try {
            S.bin = await call('scanBin');
        } catch (e) {
            S.bin = null;
            flash(e.message, true);
        }
        S.binLoading = false;
        renderScreen();
    }

    // Bin templates for the lists. Copies of one template (same name, length and resolution) show
    // once with a count, unless Settings turns that off; ids keeps every copy.
    function binTemplates() {
        const items = (S.bin && S.bin.items) || [];
        const groups = new Map();
        for (const i of items) {
            const key = S.settings.dedupeTemplates === false ? i.id : i.key || i.id;
            const g = groups.get(key);
            if (g) g.ids.push(i.id);
            else groups.set(key, Object.assign({}, i, { ids: [i.id] }));
        }
        return [...groups.values()];
    }

    function viewBin() {
        if (!S.bin && !S.binLoading && S.connected) setTimeout(scanBin, 0);
        const st = S.settings.style;
        const head = h('div', { class: 'list-item', style: 'cursor:default' },
            h('span', { style: 'flex:1' }, S.bin && S.bin.found ? t('style.binFound', { name: 'Cap-o-matic', count: binTemplates().length }) : 'Cap-o-matic', tip(t('style.binHelp'))),
            h('button', { type: 'button', class: 'icon-btn', 'aria-label': t('style.rescan'), title: t('style.rescan'), onclick: scanBin }, icon('refresh', 15)));
        let body;
        if (S.binLoading || !S.bin) body = h('div', { class: 'busy pad' }, h('span', { class: 'spinner' }));
        else if (!S.bin.found) body = note(t('style.binMissing', { name: 'Cap-o-matic' }));
        else if (!S.bin.items.length) body = note(t('style.binEmpty', { name: 'Cap-o-matic' }));
        else {
            const list = binTemplates();
            const byId = list.some((g) => g.ids.includes(st.id));
            body = h('div', { class: 'stack' }, list.map((g) => {
                const on = st.source === 'bin' && (byId ? g.ids.includes(st.id) : st.name === g.name);
                return h('button', {
                    type: 'button', class: 'list-item' + (on ? ' on' : ''), 'aria-pressed': String(on),
                    onclick: () => setStyle({ source: 'bin', name: g.name, id: g.id })
                }, h('span', { class: 'radio' }), h('span', { style: 'flex:1' }, g.name),
                g.ids.length > 1 ? h('span', { class: 'hint', title: t('style.copies', { n: g.ids.length }) }, '×' + g.ids.length) : null);
            }));
        }
        return h('div', { class: 'pad stack' }, head, body);
    }

    // ------------------------------------------------------------ Transcribe

    function words() {
        return (S.data.transcript && S.data.transcript.words) || [];
    }

    function rangeWords() {
        const tl = timeline();
        if (!tl) return words();
        return Core.transcript.inRange(words(), tl.markIn, tl.markOut);
    }

    function buildCaptions(list) {
        return Core.phrases.build(Core.phrases.trimStretched(list, fps()), S.settings.rules, fps());
    }

    function selectedTracks() {
        const tl = timeline();
        if (!S.audioTracks) S.audioTracks = new Set((tl ? tl.audio : []).map((a) => a.index));
        return S.audioTracks;
    }

    function setTranscript(tr) {
        S.data.transcript = Object.assign({}, tr, { at: new Date().toISOString() });
        S.existing = null;
        saveData();
        render();
    }

    async function doTranscribe() {
        const tracks = [...selectedTracks()].sort((a, b) => a - b);
        S.busy = { since: Date.now() };
        S.message = null;
        render();
        const timer = setInterval(() => {
            const el = $('busyText');
            if (el) el.textContent = t('tr.busy', { s: Math.round((Date.now() - S.busy.since) / 1000) });
        }, 1000);
        try {
            setTranscript(await call('transcribe', { audioTracks: tracks, timelineId: timelineId() }));
        } catch (e) {
            flash(e.message, true);
        } finally {
            clearInterval(timer);
            S.busy = null;
            render();
        }
    }

    async function readSubtitleTrack() {
        S.busy = { since: Date.now() };
        render();
        try {
            setTranscript(await call('readSubtitles', S.subTrack, timelineId()));
        } catch (e) {
            flash(e.message, true);
        } finally {
            S.busy = null;
            render();
        }
    }

    function loadSrt(file) {
        const tl = timeline();
        if (!file || !tl) return;
        const reader = new FileReader();
        reader.onload = () => {
            const cues = Core.srt.parse(String(reader.result), tl.fps, tl.start);
            if (!cues.length) {
                flash(t('tr.srtEmpty', { file: file.name }), true);
                return;
            }
            setTranscript({ source: 'srt', language: null, file: file.name, words: Core.transcript.fromCues(cues) });
        };
        reader.readAsText(file);
    }

    function transcriptSummary() {
        const tr = S.data.transcript;
        if (!tr) return null;
        const when = tr.at ? new Date(tr.at).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' }) : '';
        const from = tr.source === 'srt' ? tr.file : tr.source === 'subtitle' ? t('tr.track') : (tr.language || '').toUpperCase();
        return note([icon('check', 14), ' ', t('tr.done', { words: tr.words.length, lang: from || '—', when })], 'ok');
    }

    function viewTranscribe() {
        const tl = timeline();
        if (!tl) return h('div', { class: 'empty' }, h('strong', null, S.connected === false ? t('conn.bad') : ''), t('err.noTimeline'));
        const parts = [
            section(t('tr.source')),
            h('div', { class: 'pad' }, seg([['audio', t('tr.audio'), false, t('tr.engineNote')], ['track', t('tr.trackTab'), false, t('tr.estimated')], ['srt', t('tr.srt'), false, t('tr.estimated')], ['copy', t('tr.copy'), false, t('cp.hint')]], S.source, (v) => {
                S.source = v;
                if (v === 'copy') S.copySources = undefined; // read again: other timelines may have changed
                renderScreen();
            }, t('tr.source')))
        ];

        if (S.source === 'audio') parts.push(viewAudioSource(tl));
        else if (S.source === 'track') parts.push(viewTrackSource(tl));
        else if (S.source === 'copy') parts.push(viewCopySource());
        else parts.push(viewSrtSource());

        parts.push(viewRules());
        return h('div', null, parts);
    }

    function viewAudioSource(tl) {
        const chosen = selectedTracks();
        const tracks = tl.audio.length
            ? h('div', { class: 'check-list' }, tl.audio.map((a) => h('label', null,
                h('input', {
                    type: 'checkbox', checked: chosen.has(a.index), disabled: !!S.busy,
                    onchange: (e) => {
                        if (e.target.checked) chosen.add(a.index);
                        else chosen.delete(a.index);
                        renderScreen();
                    }
                }),
                h('span', null, `A${a.index} · ${a.name}`),
                h('span', { class: 'meta' }, a.items ? '' : t('tr.trackEmpty')))))
            : h('span', { class: 'lbl' }, t('tr.noAudio'));
        const range = tl.markIn != null && tl.markOut != null
            ? t('tr.rangeMarks', { a: tc(tl.markIn), b: tc(tl.markOut) })
            : t('tr.rangeAll', { dur: duration(tl.end - tl.start) });

        let action;
        if (S.busy) {
            action = h('div', null,
                h('div', { class: 'busy' }, h('span', { class: 'spinner' }), h('span', { id: 'busyText' }, t('tr.busy', { s: 0 })), tip(t('tr.busyHint'))));
        } else {
            action = h('button', { type: 'button', class: 'btn block', disabled: !chosen.size, onclick: doTranscribe },
                S.data.transcript ? t('tr.again') : t('tr.go'));
        }

        return h('div', null,
            h('div', { class: 'row top-align', style: 'margin-top:8px' }, h('span', { class: 'lbl', style: 'padding-top:1px' }, t('tr.tracks')), tracks),
            h('div', { class: 'row' }, h('span', { class: 'lbl' }, t('tr.range')), h('span', null, range)),
            S.existing && !S.data.transcript ? note([
                t('tr.useExisting', { words: S.existing.words.length }), ' ',
                h('button', { type: 'button', class: 'linklike', onclick: () => setTranscript(S.existing) }, t('tr.useIt'))
            ]) : null,
            h('div', { class: 'pad', style: 'margin-top:10px' }, action),
            transcriptSummary());
    }

    function viewTrackSource(tl) {
        if (!tl.subtitle.length) return note(t('tr.noSubs'));
        return h('div', null,
            h('div', { class: 'row', style: 'margin-top:8px' },
                h('label', { class: 'lbl', for: 'subTrack' }, t('tr.subTrack')),
                select('subTrack', tl.subtitle.map((s) => [s.index, `ST${s.index} · ${s.name} · ${t('tr.cues', { n: s.items })}`]), S.subTrack, (v) => {
                    S.subTrack = Number(v);
                })),
            h('div', { class: 'pad', style: 'margin-top:10px' },
                S.busy ? h('div', { class: 'busy' }, h('span', { class: 'spinner' })) : h('button', { type: 'button', class: 'btn block', onclick: readSubtitleTrack }, t('tr.readTrack'))),
            transcriptSummary());
    }

    function viewSrtSource() {
        const input = h('input', { type: 'file', accept: '.srt', hidden: true, onchange: (e) => loadSrt(e.target.files[0]) });
        const zone = h('div', {
            class: 'dropzone',
            ondragover: (e) => {
                e.preventDefault();
                zone.classList.add('over');
            },
            ondragleave: () => zone.classList.remove('over'),
            ondrop: (e) => {
                e.preventDefault();
                zone.classList.remove('over');
                loadSrt(e.dataTransfer.files[0]);
            }
        }, icon('upload', 22), h('span', null, t('tr.drop')),
        h('button', { type: 'button', class: 'btn small', onclick: () => input.click() }, t('tr.browse')), input);
        return h('div', { style: 'margin-top:10px' }, zone, transcriptSummary());
    }

    function viewRules() {
        const r = S.settings.rules;
        const preview = h('div', { class: 'preview' });
        const fillPreview = () => {
            const list = rangeWords();
            if (!list.length) {
                preview.hidden = true;
                return;
            }
            preview.hidden = false;
            const caps = buildCaptions(list);
            preview.replaceChildren(
                h('div', { class: 'head' }, h('span', null, t('tr.preview').toUpperCase()), h('span', null, t('tr.captions', { n: caps.length }).toUpperCase())),
                ...caps.slice(0, 6).map((c, i) => h('div', { class: 'item' },
                    h('span', { class: 'num' }, String(i + 1)), h('span', null, Core.phrases.text(c)))));
            renderFooter();
        };
        const change = (key, value) => {
            r[key] = value;
            fillPreview();
        };
        fillPreview();
        const pauseInput = h('input', {
            type: 'number', class: 'field small', min: '0.1', max: '3', step: '0.1', value: String(r.pauseSeconds),
            'aria-label': t('tr.pause'), disabled: !r.pauseBreak,
            oninput: (e) => change('pauseSeconds', Math.max(0.1, Number(e.target.value) || 0.4)),
            onchange: saveSettings
        });
        return h('div', null,
            section(t('tr.rules')),
            slider('maxWords', t('tr.maxWords'), 1, 8, 1, r.maxWords, (v) => change('maxWords', v), saveSettings),
            slider('maxChars', t('tr.maxChars'), 6, 50, 1, r.maxChars, (v) => change('maxChars', v), saveSettings),
            h('div', { class: 'row' }, h('span', { class: 'lbl' }, t('tr.lines')), seg([[1, '1'], [2, '2']], r.lines, (v) => {
                r.lines = v;
                saveSettings();
                renderScreen();
            }, t('tr.lines'))),
            checkbox('sentence', t('tr.sentence'), r.sentenceBreak, (v) => {
                change('sentenceBreak', v);
                saveSettings();
            }),
            checkbox('pause', t('tr.pause'), r.pauseBreak, (v) => {
                change('pauseBreak', v);
                pauseInput.disabled = !v;
                saveSettings();
            }, [pauseInput, h('span', null, t('tr.seconds'))]),
            preview);
    }

    function buildNow() {
        const list = rangeWords();
        if (!list.length) return;
        if (S.data.edited && S.data.captions.length && !S.confirmRebuild) {
            S.confirmRebuild = true;
            flash(t('tr.replaceWarn'), true);
            return;
        }
        S.confirmRebuild = false;
        S.data.edited = false;
        S.hist = { past: [], future: [] };
        S.sel = -1;
        S.playIdx = -1;
        S.data.captions = buildCaptions(list);
        // "Dato": the brush paints every figure (price, m², rooms) as the captions are built.
        if (brush().figures) S.data.captions = Core.edit.paintFigures(S.data.captions, brush());
        S.data.rules = Object.assign({}, S.settings.rules);
        S.data.builtAt = new Date().toISOString();
        saveData();
        go('edit');
        spellPass();
    }

    // ------------------------------------------------------------ spell check

    // After captions are built: clear misspellings fixed, close calls marked for review in Edit.
    // Spanish and English (the bundled word lists); the transcript's language, else the panel's.
    async function spellPass() {
        if (!api.spellcheck || S.settings.spellCheck === false || !S.data.captions.length) return;
        const lang = ((S.data.transcript && S.data.transcript.language) || S.settings.language || '').slice(0, 2);
        if (!['es', 'en'].includes(lang)) return;
        const checked = S.data.captions;
        let res;
        try {
            res = await call('spellcheck', S.data.captions.flatMap((c) => c.words.map((w) => w.text)), lang, S.settings.userWords || []);
        } catch (e) {
            return;
        }
        // The answer goes by position: not for captions edited meanwhile, or another timeline's.
        if (!res || S.data.captions !== checked) return;
        const out = Core.edit.applySpell(S.data.captions, res);
        if (!out.fixed && !out.unsure) return;
        S.data.captions = out.caps;
        syncTranscript();
        S.spellIdx = 0;
        saveData();
        if (S.screen === 'edit') renderScreen();
        flash(t('sp.summary', { fixed: out.fixed, unsure: out.unsure }));
    }

    function spellItems() {
        const items = [];
        S.data.captions.forEach((c, ci) => c.words.forEach((w, wi) => {
            if (w.spell || w.fixedFrom != null) items.push({ ci, wi, w });
        }));
        return items;
    }

    // Adds a word to your own dictionary: it's never flagged again, here or in later checks.
    function addToDictionary(word) {
        const core = Core.spell.parts(word).core;
        const key = core.toLocaleLowerCase();
        const list = S.settings.userWords || (S.settings.userWords = []);
        if (!list.includes(key)) list.push(key);
        saveSettings();
        const caps = S.data.captions.map((c) => Object.assign({}, c, {
            words: c.words.map((w) => {
                if (!w.spell || Core.spell.parts(w.text).core.toLocaleLowerCase() !== key) return w;
                const next = Object.assign({}, w);
                delete next.spell;
                return next;
            })
        }));
        commit(caps);
    }

    // The review bar in Edit: one marked word at a time, with what can be done about it.
    function spellBar() {
        const items = spellItems();
        if (!items.length) return null;
        const unsure = items.filter((x) => x.w.spell).length;
        S.spellIdx = Math.min(Math.max(0, S.spellIdx || 0), items.length - 1);
        const it = items[S.spellIdx];
        const E = Core.edit;
        const go = (d) => {
            S.spellIdx = (S.spellIdx + d + items.length) % items.length;
            renderScreen();
        };
        // None of the choices is right: type it. Two words for one split its time (edit.replaceWord).
        const typed = h('input', {
            class: 'field sp-typed', type: 'text', placeholder: t('sp.typeHint'), 'aria-label': t('sp.type'),
            onkeydown: (e) => {
                if (e.key === 'Enter') {
                    e.preventDefault();
                    useTyped();
                }
            }
        });
        const useTyped = () => {
            if (typed.value.trim()) commit(E.replaceWord(S.data.captions, it.ci, it.wi, typed.value));
        };
        const typeRow = h('div', { class: 'sp-type' },
            h('span', { class: 'lbl' }, t('sp.type')), typed,
            h('button', { type: 'button', class: 'btn small', onclick: useTyped }, t('sp.use')));
        const body = it.w.spell
            ? [h('p', { class: 'sp-q' }, t('sp.unsure', { word: it.w.text })),
                h('div', { class: 'sp-choices' },
                    it.w.spell.map((c) => h('button', { type: 'button', class: 'btn small primary', onclick: () => commit(E.replaceWord(S.data.captions, it.ci, it.wi, c)) }, c)),
                    h('button', { type: 'button', class: 'btn small', onclick: () => commit(E.clearSpell(S.data.captions, it.ci, it.wi)) }, t('sp.keep', { word: it.w.text })),
                    h('button', { type: 'button', class: 'linklike', onclick: () => addToDictionary(it.w.text) }, t('sp.add'))),
                typeRow]
            : [h('p', { class: 'sp-q' }, t('sp.fixed', { from: it.w.fixedFrom, to: it.w.text })),
                h('div', { class: 'sp-choices' },
                    h('button', { type: 'button', class: 'btn small', onclick: () => commit(E.clearSpell(S.data.captions, it.ci, it.wi)) }, t('sp.ok')),
                    h('button', { type: 'button', class: 'btn small', onclick: () => commit(E.replaceWord(S.data.captions, it.ci, it.wi, it.w.fixedFrom)) }, t('sp.revert', { from: it.w.fixedFrom }))),
                typeRow];
        // Bring the word into view once drawn.
        setTimeout(() => {
            const row = document.querySelector(`#capList .cap[data-i="${it.ci}"]`);
            if (row) row.scrollIntoView({ block: 'nearest' });
        }, 0);
        return h('div', { class: 'spell-bar' },
            h('div', { class: 'sp-head' },
                h('span', null, t('sp.title', { unsure, fixed: items.length - unsure })),
                h('div', { class: 'stepper' },
                    h('button', { type: 'button', class: 'icon-btn', 'aria-label': t('de.prev'), onclick: () => go(-1) }, '‹'),
                    h('span', { class: 'mono' }, `${S.spellIdx + 1} / ${items.length}`),
                    h('button', { type: 'button', class: 'icon-btn', 'aria-label': t('de.next'), onclick: () => go(1) }, '›'))),
            body);
    }

    // ------------------------------------------------------------ Edit

    const EMPH_COLORS = ['#FFD93B', '#7CF29A', '#FF6B3D', '#6FB7FF', '#FFFFFF'];

    function brush() {
        if (!S.settings.brush) S.settings.brush = { color: '#FFD93B', size: 1.15, font: '' };
        return S.settings.brush;
    }

    // Every caption change goes through here: it records undo history and saves.
    function commit(next, quiet) {
        if (next === S.data.captions) return;
        S.hist.past.push(S.data.captions);
        if (S.hist.past.length > 200) S.hist.past.shift();
        S.hist.future = [];
        applyCaptions(next, quiet);
    }

    // Words fixed in Edit (spelling, retyped, split) go back into the transcript, so captions built
    // again from it, with other phrase rules, keep them (edit.toTranscript).
    function syncTranscript() {
        const tr = S.data.transcript;
        if (!tr || !Array.isArray(tr.words)) return;
        const words = Core.edit.toTranscript(tr.words, S.data.captions);
        if (words !== tr.words) S.data.transcript = Object.assign({}, tr, { words, fixed: true });
    }

    // The phrase rules a captions list was grouped by, for the lists a preset regrouped: undoing
    // brings its rules back too, so the next preset knows whether to regroup.
    const groupedBy = new WeakMap();

    function applyCaptions(next, quiet) {
        S.data.captions = next;
        if (groupedBy.has(next)) S.data.rules = groupedBy.get(next);
        syncTranscript();
        S.data.edited = true;
        if (S.sel >= next.length) S.sel = next.length - 1;
        saveDataSoon();
        if (!quiet) renderScreen();
        else refreshUpdate();
        renderFooter();
    }

    function undo() {
        if (!S.hist.past.length) return;
        S.hist.future.push(S.data.captions);
        applyCaptions(S.hist.past.pop());
    }

    function redo() {
        if (!S.hist.future.length) return;
        S.hist.past.push(S.data.captions);
        applyCaptions(S.hist.future.pop());
    }

    let saveTimer = null;
    function saveDataSoon() {
        clearTimeout(saveTimer);
        saveTimer = setTimeout(saveDataNow, 400);
    }

    function selectCaption(i) {
        S.sel = i;
        renderScreen();
        call('setPlayhead', Core.phrases.start(S.data.captions[i])).catch((e) => flash(e.message, true));
    }

    function wordClick(ev, ci, wi) {
        const E = Core.edit;
        const caps = S.data.captions;
        // A word the Whip style colours by itself: the first click takes that colour off; after that
        // the brush paints it as any other word (noAccent stays, so unpainting leaves it plain).
        if (S.editMode === 'emph' && autoAccent(caps[ci], wi)) commit(E.setNoAccent(caps, ci, wi, true));
        else if (S.editMode === 'emph') commit(E.paint(caps, ci, wi, brush()));
        // Line break mode (or Shift+click in Group): line 2 starts at this word; again for one line.
        else if (S.editMode === 'break' || ev.shiftKey) commit(E.setLineBreak(caps, ci, wi));
        else commit(E.split(caps, ci, wi));
    }

    function commitText(ci, input) {
        const before = S.data.captions;
        const next = Core.edit.setText(before, ci, input.value, S.settings.rules);
        commit(next, next.length === before.length);
        return next.length === before.length;
    }

    // The colour the Whip style gives word wi of caption c by itself (Hierarchy's accent), or null:
    // not when the word is painted or its accent was taken off.
    function autoAccent(c, wi) {
        if (!c || !c.words[wi] || c.words[wi].emph || c.words[wi].noAccent || !isWhip()) return null;
        const L = look();
        const placed = whipWords(c, L);
        const k = Core.whip.accentIndex(placed.map((w) => w.text), L.whip);
        return k >= 0 && placed[k].index === wi ? Core.whip.settings(L.whip).accent : null;
    }

    function wordChip(w, ci, wi) {
        const auto = S.editMode === 'emph' ? autoAccent(S.data.captions[ci], wi) : null;
        const e = w.emph || (auto ? { color: auto } : null);
        if (S.editMode === 'count') return countChip(w, ci, wi);
        const style = e
            ? `color:${e.color};border-color:${e.color}99;background:${e.color}1f;font-weight:600;font-size:${Math.round(13 * (e.size || 1))}px;` +
              (e.font ? `font-family:'${e.font}',var(--sans);` : '')
            : null;
        const items = (w.spell || w.fixedFrom != null) ? spellItems() : null;
        const current = items && items[S.spellIdx || 0];
        const cls = 'word' + (w.spell ? ' sp-unsure' : '') + (w.fixedFrom != null ? ' sp-fixed' : '') + (current && current.ci === ci && current.wi === wi ? ' sp-on' : '');
        const title = w.spell ? t('sp.markUnsure', { choices: w.spell.join(', ') }) : w.fixedFrom != null ? t('sp.markFixed', { from: w.fixedFrom }) : auto ? t('ed.accentAuto') : null;
        return h('button', { type: 'button', class: cls, style, title, onclick: (ev) => wordClick(ev, ci, wi) }, w.text);
    }

    // Prune: every word the caption was spoken with, in order; a click prunes a kept word or keeps
    // a pruned one again (struck through, dimmed).
    function pruneBody(c, i) {
        const E = Core.edit;
        const rules = S.settings.rules;
        return h('div', { class: 'line' }, E.prunedView(c).map(({ word, kept, index }) => h('button', {
            type: 'button', class: 'word' + (kept ? '' : ' pruned'), title: kept ? t('ed.pruneWord') : t('ed.keepWord'),
            'aria-pressed': String(!kept),
            onclick: () => commit(kept ? E.prune(S.data.captions, i, index, rules) : E.unprune(S.data.captions, i, index, rules))
        }, word.text)));
    }

    function prunePanel(caps) {
        const E = Core.edit;
        const n = E.prunedCount(caps);
        return h('div', { class: 'brush' },
            h('div', { class: 'prune-actions' },
                h('button', { type: 'button', class: 'btn small primary', onclick: () => commit(E.regroup(S.data.captions, S.settings.rules, fps())) }, t('ed.regroup')),
                h('span', { class: 'lbl' }, t('ed.prunedCount', { n })),
                n ? h('button', { type: 'button', class: 'linklike', onclick: () => commit(E.unpruneAll(S.data.captions, S.settings.rules)) }, t('ed.keepAll')) : null));
    }

    function captionBody(c, i) {
        if (S.editMode === 'prune') return pruneBody(c, i);
        if (S.editMode === 'spell') {
            const input = h('input', {
                class: 'field spell', value: c.words.map((w) => w.text).join(' '), 'data-i': String(i),
                'aria-label': t('ed.textOf', { n: i + 1 }),
                onkeydown: (e) => {
                    if (e.key === 'Enter') {
                        e.preventDefault();
                        const kept = commitText(i, input);
                        const nextIndex = kept ? i + 1 : i;
                        const target = document.querySelector(`.spell[data-i="${nextIndex}"]`);
                        if (target) target.focus();
                    } else if (e.key === 'Escape') {
                        input.value = c.words.map((w) => w.text).join(' ');
                        input.blur();
                    }
                },
                onblur: () => commitText(i, input)
            });
            return input;
        }
        const chips = c.words.map((w, k) => wordChip(w, i, k));
        if (c.lineBreak == null) return h('div', { class: 'line' }, chips);
        return h('div', null,
            h('div', { class: 'line' }, chips.slice(0, c.lineBreak), h('span', { class: 'lb-mark', title: t('ed.lineBreak') }, '↵')),
            h('div', { class: 'line' }, chips.slice(c.lineBreak)));
    }

    // A caption's Start and End. Owner, 2026-12-04: a frame a click is a pain over four seconds. So:
    // a click moves a frame, Shift+click a second; held down, it keeps going, faster the longer
    // it's held (shown as it goes, one undo step when let go); and each edge can jump to Resolve's
    // playhead. edit.nudge keeps it clear of the neighbours either way.
    function nudgeBar(c, i) {
        const E = Core.edit;
        const P = Core.phrases;
        const shown = { start: h('span', { class: 'tcv' }, tc(P.start(c))), end: h('span', { class: 'tcv' }, tc(P.end(c))) };
        const step = (edge, dir, label) => {
            let total = 0;
            let timer = null;
            const preview = () => {
                const next = E.nudge(S.data.captions, i, edge, total);
                shown[edge].textContent = tc(edge === 'start' ? P.start(next[i]) : P.end(next[i]));
            };
            const stop = () => {
                window.removeEventListener('pointerup', stop);
                window.removeEventListener('pointercancel', stop);
                clearTimeout(timer);
                timer = null;
                if (total) commit(E.nudge(S.data.captions, i, edge, total));
                total = 0;
            };
            return h('button', {
                type: 'button', class: 'icon-btn step', 'aria-label': label, title: `${label} · ${t('ed.stepMore')}`,
                onpointerdown: (e) => {
                    if (e.button !== 0) return;
                    const big = e.shiftKey ? Math.round(fps()) : 1;
                    const t0 = performance.now();
                    total = dir * big;
                    preview();
                    window.addEventListener('pointerup', stop);
                    window.addEventListener('pointercancel', stop);
                    // Held: after a moment, 1 frame a tick, then 3, then 8 (about 4 s of 30 fps a second).
                    const tick = () => {
                        const held = performance.now() - t0;
                        total += dir * big * (held > 2500 ? 8 : held > 1200 ? 3 : 1);
                        preview();
                        timer = setTimeout(tick, 50);
                    };
                    timer = setTimeout(tick, 350);
                },
                // Keyboard (Enter or Space on the button): one step.
                onclick: (e) => {
                    if (e.detail === 0) commit(E.nudge(S.data.captions, i, edge, dir));
                }
            }, dir < 0 ? '−' : '+');
        };
        const toPlayhead = (edge) => h('button', {
            type: 'button', class: 'icon-btn step', 'aria-label': t(edge === 'start' ? 'ed.startHere' : 'ed.endHere'), title: t(edge === 'start' ? 'ed.startHere' : 'ed.endHere'),
            disabled: !S.connected,
            onclick: async () => {
                try {
                    const frame = await call('playhead');
                    const cur = S.data.captions[i];
                    const at = edge === 'start' ? P.start(cur) : P.end(cur);
                    const next = E.nudge(S.data.captions, i, edge, frame - at);
                    if (next !== S.data.captions) commit(next);
                } catch (e) {
                    flash(e.message, true);
                }
            }
        }, icon('playhead', 14));
        const nudged = c.nudgeStart || c.nudgeEnd;
        return h('div', { class: 'nudge' },
            h('span', { class: 'lbl' }, t('ed.start')),
            step('start', -1, t('ed.earlier')), shown.start, step('start', 1, t('ed.later')), toPlayhead('start'),
            h('span', { class: 'lbl', style: 'margin-left:6px' }, t('ed.end')),
            step('end', -1, t('ed.earlier')), shown.end, step('end', 1, t('ed.later')), toPlayhead('end'),
            nudged ? h('button', { type: 'button', class: 'linklike', style: 'margin-left:6px', onclick: () => commit(E.resetNudge(S.data.captions, i)) }, t('ed.reset')) : null);
    }

    function captionRow(c, i, count) {
        const start = Core.phrases.start(c);
        const end = Core.phrases.end(c);
        return h('div', { class: 'cap' + (i === S.sel ? ' sel' : '') + (i === S.playIdx ? ' play' : ''), 'data-i': String(i) },
            h('button', { type: 'button', class: 'tc', title: t('ed.jump'), onclick: () => selectCaption(i) },
                h('span', null, tc(start)), h('span', null, `${((end - start) / fps()).toFixed(1)} s`)),
            captionBody(c, i),
            S.editMode === 'group' && i < count - 1
                ? h('button', { type: 'button', class: 'icon-btn', 'aria-label': t('ed.merge'), title: t('ed.merge'), onclick: () => commit(Core.edit.merge(S.data.captions, i, S.settings.rules)) },
                    icon('merge', 14))
                : h('span'),
            i === S.sel ? nudgeBar(c, i) : null);
    }

    function brushPanel() {
        ensureFamilies();
        const b = brush();
        const set = (patch) => {
            Object.assign(b, patch);
            saveSettings();
            renderScreen();
        };
        // The same swatches as Deliver's colours, with the screen picker: the colour input's own
        // eyedropper only reaches the panel's window (owner, 2026-11-28: the brush still had only that).
        return h('div', { class: 'brush' },
            h('div', { class: 'row', style: 'padding:0' }, h('span', { class: 'lbl' }, t('ed.color')),
                colorSwatches(EMPH_COLORS, b.color, (c) => set({ color: c }), t('ed.color'))),
            h('div', { class: 'row', style: 'padding:0' }, h('span', { class: 'lbl' }, t('ed.size')),
                seg([[1, '100%'], [1.15, '115%'], [1.3, '130%']], b.size, (v) => set({ size: v }), t('ed.size'))),
            h('div', { class: 'row', style: 'padding:0' }, h('label', { class: 'lbl', for: 'brushFont' }, t('ed.font')),
                select('brushFont', fontChoices(b.font, t('ed.sameFont')), b.font || '', (v) => set({ font: v, fontStyle: v ? fontStyleFor(v) : '' }))),
            // "Dato": numbers with their currency and units (edit.paintFigures), now or on every build.
            h('div', { class: 'prune-actions' },
                h('button', { type: 'button', class: 'btn small', title: t('ed.figuresTitle'), onclick: () => {
                    const next = Core.edit.paintFigures(S.data.captions, b);
                    if (next === S.data.captions) flash(t('ed.figuresNone'));
                    else commit(next);
                } }, t('ed.figures')),
                checkbox('brushFigures', t('ed.figuresAuto'), !!b.figures, (v) => set({ figures: v }), proTag())));
    }

    // Numbers: a click on one makes it count and opens its settings; the other words stay quiet.
    function countChip(w, ci, wi) {
        const n = Core.count.parse(w.text);
        const on = n && countingWords(S.data.captions[ci])[wi];
        const sel = S.countSel && S.countSel.ci === ci && S.countSel.wi === wi;
        return h('button', {
            type: 'button', class: 'word' + (n ? ' num' : ' dim') + (on ? ' counts' : '') + (sel ? ' sp-on' : ''), disabled: !n, 'aria-pressed': n ? String(!!on) : null,
            onclick: () => {
                S.countSel = { ci, wi };
                if (on || w.count === false) renderScreen();
                else commit(Core.edit.setCount(S.data.captions, ci, wi, { count: { from: 0 } }));
            }
        }, w.text);
    }

    // Edit → Numbers: the number picked (whether it counts, from, to, before and after), or how they
    // all count. The text is the number's: changing To, Before or After rewrites the word.
    function countPanel() {
        const at = S.countSel;
        const c = at && S.data.captions[at.ci];
        const w = c && c.words[at.wi];
        const n = w && Core.count.parse(w.text);
        if (!n) return h('div', { class: 'brush' }, countOptions(look()));
        const lang = S.settings.language;
        const on = countingWords(c)[at.wi];
        const show = (v, d) => Core.count.format(v, { lang, decimals: d, grouped: n.grouped || v >= 10000 });
        const set = (patch) => commit(Core.edit.setCount(S.data.captions, at.ci, at.wi, patch));
        const from = (w.count && w.count.from) || 0;
        const field = (id, label, value, onchange, wide) => h('label', { class: 'num-field' + (wide ? ' wide' : '') }, h('span', { class: 'lbl' }, label),
            h('input', { id, class: 'field', type: 'text', value, disabled: !on, onchange: (e) => onchange(e.target.value), onkeydown: (e) => {
                if (e.key === 'Enter') e.target.blur();
            } }));
        const rewrite = (patch) => {
            const x = Object.assign({ prefix: n.prefix, suffix: n.suffix, value: n.value, decimals: n.decimals, grouped: n.grouped }, patch);
            // A space next to the number holds the word together (a no-break space).
            const keep = (s) => s.replace(/ /g, '\u00a0');
            set({ text: keep(x.prefix) + Core.count.format(x.value, { lang, decimals: Math.min(2, x.decimals), grouped: x.grouped }) + keep(x.suffix), count: w.count || { from } });
        };
        const number = (s, then) => {
            const v = Core.count.parse(s.trim());
            if (v && !v.prefix && !v.suffix) then(v);
            else {
                flash(t('num.notNumber', { text: s }), true);
                renderScreen();
            }
        };
        // Before and After hold no digits: they'd become part of the number.
        const plain = (s) => s.replace(/\d/g, '').slice(0, 20);
        return h('div', { class: 'brush' },
            h('div', { class: 'num-head' },
                checkbox('numOn', t('num.this', { text: w.text }), on, (v) => set({ count: v ? { from } : look().count.on ? false : null }), proTag()),
                h('button', { type: 'button', class: 'linklike', onclick: () => {
                    S.countSel = null;
                    renderScreen();
                } }, t('num.back'))),
            h('div', { class: 'num-fields' },
                field('numPrefix', t('num.prefix'), n.prefix.replace(/\u00a0/g, ' '), (s) => rewrite({ prefix: plain(s) })),
                field('numFrom', t('num.from'), show(from, String(from).includes('.') ? n.decimals : 0), (s) => number(s, (v) => set({ count: { from: v.value } })), true),
                field('numTo', t('num.to'), show(n.value, n.decimals), (s) => number(s, (v) => rewrite({ value: v.value, decimals: v.decimals, grouped: v.grouped || (n.grouped && v.value >= 1000) })), true),
                field('numSuffix', t('num.suffix'), n.suffix.replace(/\u00a0/g, ' '), (s) => rewrite({ suffix: plain(s) }))),
            splitNote());
    }

    // The closing call to action (edit.setCta): the editor's text as a last caption; again to change
    // it, empty to take it away.
    function ctaRow() {
        const cur = S.data.captions.find((c) => c.cta);
        const apply = () => commit(Core.edit.setCta(S.data.captions, input.value, { fps: fps(), brush: brush(), rules: S.settings.rules }));
        const input = h('input', {
            class: 'field', type: 'text', placeholder: t('ed.ctaHint'), 'aria-label': t('ed.cta'),
            value: cur ? cur.words.map((w) => w.text).join(' ') : '',
            onkeydown: (e) => {
                if (e.key === 'Enter') {
                    e.preventDefault();
                    apply();
                }
            }
        });
        return h('div', { class: 'sp-type', style: 'margin:0 14px 8px' },
            h('span', { class: 'lbl' }, t('ed.cta')), input,
            h('button', { type: 'button', class: 'btn small', title: t('ed.ctaTitle'), onclick: apply }, cur ? t('ed.ctaUpdate') : t('ed.ctaAdd')));
    }

    function viewEdit() {
        const caps = S.data.captions;
        if (!caps.length) return h('div', { class: 'empty' }, h('strong', null, t('ed.empty')), t('ed.emptyHint'));
        const mode = S.editMode;
        let panel;
        if (mode === 'emph') panel = brushPanel();
        else if (mode === 'count') panel = countPanel();
        else if (mode === 'spell') {
            // Words fixed, split or joined change the counts: the phrase rules group them again.
            panel = h('div', { class: 'brush' },
                h('div', { class: 'prune-actions' },
                    h('button', { type: 'button', class: 'btn small primary', title: t('ed.regroupAllTitle'), onclick: () => commit(Core.edit.regroup(S.data.captions, S.settings.rules, fps())) }, t('ed.regroupAll'))));
        }
        else if (mode === 'break') panel = null;
        else if (mode === 'prune') panel = prunePanel(caps);
        else {
            panel = ctaRow();
        }
        // How the mode works: on the heading's tip, not taking room above the list.
        const how = { prune: t('ed.hintPrune'), spell: t('ed.hintSpell'), emph: t('ed.hintEmph'), count: t('num.hint'), break: t('ed.hintBreakMode') }[mode]
            || t('ed.hintGroup') + (S.settings.rules.lines === 2 || caps.some((c) => c.lineBreak != null) ? ' ' + t('ed.hintBreak') : '');
        // Everything above the captions stays put (every mode); only the caption list scrolls.
        const top = h('div', { class: 'ed-sticky' },
            h('div', { class: 'section-row' }, section(t('ed.title', { n: caps.length }), how),
                h('div', { class: 'tools' }, h('span', { id: 'edUpdate', class: 'slot' }, updateButton()),
                    h('button', { type: 'button', class: 'icon-btn', 'aria-label': t('ed.undo'), title: t('ed.undo'), disabled: !S.hist.past.length, onclick: undo }, icon('undo', 15)),
                    h('button', { type: 'button', class: 'icon-btn', 'aria-label': t('ed.redo'), title: t('ed.redo'), disabled: !S.hist.future.length, onclick: redo }, icon('redo', 15)))),
            h('div', { class: 'pad modes', style: 'margin-bottom:10px' }, seg([['group', t('ed.group')], ['prune', t('ed.prune')], ['spell', t('ed.spell')], ['emph', t('ed.emph')], ['count', t('num.tab')], ['break', t('ed.breakMode')]], mode, (v) => {
                S.editMode = v;
                renderScreen();
            }, t('ed.mode'))),
            panel,
            spellBar());
        // Rows scrolled into view (playhead, spelling review) stop below the pinned part.
        queueMicrotask(() => {
            if (top.isConnected) $('screen').style.setProperty('--ed-sticky-h', `${top.offsetHeight + 6}px`);
        });
        return h('div', null, top,
            h('div', { class: 'caps', id: 'capList' }, caps.map((c, i) => [captionRow(c, i, caps.length), mode === 'group' ? gapRow(i) : null])));
    }

    // Between two captions with time between them (Group): words the transcription missed can be
    // typed in there (edit.insertAfter). A thin "+ 4.6 s" line; clicked, a field.
    function gapRow(i) {
        const caps = S.data.captions;
        const next = caps[i + 1];
        if (!next || caps[i].cta || next.cta) return null;
        const gap = Core.phrases.start(next) - Core.phrases.end(caps[i]);
        if (gap < Math.round(fps() * 0.7)) return null;
        const secs = (gap / fps()).toFixed(1);
        if (S.gapAt !== i) {
            return h('button', { type: 'button', class: 'gap', title: t('ed.gapTitle'), onclick: () => {
                S.gapAt = i;
                renderScreen();
            } }, t('ed.gap', { s: secs }));
        }
        const close = () => {
            S.gapAt = null;
            renderScreen();
        };
        const apply = () => {
            const out = Core.edit.insertAfter(caps, i, input.value, { rules: S.settings.rules, fps: fps() });
            S.gapAt = null;
            if (out === caps) {
                if (input.value.trim()) flash(t('ed.gapNoRoom'), true);
                renderScreen();
            } else commit(out);
        };
        const input = h('input', {
            class: 'field', type: 'text', placeholder: t('ed.gapPlaceholder'), 'aria-label': t('ed.gapTitle'),
            onkeydown: (e) => {
                if (e.key === 'Enter') {
                    e.preventDefault();
                    apply();
                } else if (e.key === 'Escape') close();
            }
        });
        queueMicrotask(() => input.focus());
        return h('div', { class: 'gap open sp-type' }, input,
            h('button', { type: 'button', class: 'btn small', onclick: apply }, t('ed.gapAdd')),
            h('button', { type: 'button', class: 'icon-btn', 'aria-label': t('ed.gapCancel'), title: t('ed.gapCancel'), onclick: close }, '×'));
    }

    // Follows Resolve's playhead while the Edit screen is open: the caption on screen gets marked.
    let polling = false;
    async function pollPlayhead() {
        if ((S.screen !== 'edit' && S.screen !== 'deliver') || document.hidden || S.busy || polling || !S.data.captions.length || !S.connected) return;
        polling = true;
        try {
            const frame = await call('playhead');
            const placed = placedAt(frame);
            const idx = placed === null ? Core.edit.captionAt(S.data.captions, frame) : placed;
            // Deliver follows a playhead parked on a caption, not one playing through them.
            const parked = frame === S.lastFrame;
            S.lastFrame = frame;
            if (S.screen === 'deliver') {
                if (parked) followPlayhead(idx);
            } else if (idx !== S.playIdx) {
                S.playIdx = idx;
                document.querySelectorAll('#capList .cap.play').forEach((el) => el.classList.remove('play'));
                const row = idx >= 0 ? document.querySelector(`#capList .cap[data-i="${idx}"]`) : null;
                if (row) {
                    row.classList.add('play');
                    const typing = document.activeElement && document.activeElement.tagName === 'INPUT';
                    if (!typing) row.scrollIntoView({ block: 'nearest' });
                }
            }
        } catch (e) {
            // The next poll tries again; connection problems show in the header.
        } finally {
            polling = false;
        }
    }

    // The delivered caption whose clip is under the frame (the highest track's, as Resolve shows
    // it), -1 for none, or null while where they sit isn't known (placedNow).
    function placedAt(frame) {
        const times = placedNow();
        if (!times) return null;
        let best = -1;
        times.forEach((p, i) => {
            if (p && p.start <= frame && frame < p.end && (best < 0 || p.track > times[best].track)) best = i;
        });
        return best;
    }

    // Where the delivered clips sit, read again every few seconds on Edit and Deliver, so a caption
    // stretched or moved in Resolve shows as one to update without clicking the panel first (owner,
    // 2026-12-04: no Update button after stretching one; the panel only looked on focus). Spaced
    // out to at least three times as long as a reading takes, for long timelines.
    let placedPolling = false;
    let placedNext = 0;
    async function pollPlaced() {
        if ((S.screen !== 'edit' && S.screen !== 'deliver') || document.hidden || S.busy || placedPolling || !S.connected || !S.data.delivered || Date.now() < placedNext) return;
        placedPolling = true;
        const began = Date.now();
        const before = JSON.stringify(S.placed && S.placed.times);
        const tracks = placedTracks();
        try {
            if (await loadPlaced()) afterPointer(() => (S.screen === 'edit' || S.screen === 'deliver') && renderScreen());
            else if (JSON.stringify(S.placed && S.placed.times) !== before) refreshUpdate();
            // A caption moved to another track: Deliver's count of the timeline's captions follows.
            if (S.screen === 'deliver' && placedTracks() !== tracks) loadTracks();
        } finally {
            placedPolling = false;
            placedNext = Date.now() + Math.max(2000, 3 * (Date.now() - began));
        }
    }

    // Deliver's preview follows Resolve's playhead (owner, 2026-12-04: the words are placed where you
    // see them on the timeline, so the caption to fix is the one you're parked on). Only when the
    // playhead reaches another caption: ‹ › and Longest keep their pick while it stays put.
    function followPlayhead(idx) {
        if (idx === S.pvPlay) return;
        S.pvPlay = idx;
        if (idx < 0 || idx === S.pvIdx) return;
        // Not while a setting is being typed or picked: the redraw would take the field away.
        const el = document.activeElement;
        if (el && /^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName) && el.type !== 'checkbox') {
            S.pvPlay = undefined; // tried again on the next poll
            return;
        }
        S.pvIdx = idx;
        afterPointer(() => S.screen === 'deliver' && renderScreen());
    }

    async function exportSrt() {
        const tl = timeline();
        if (!tl) return;
        try {
            const saved = await call('exportSrt', Core.srt.write(S.data.captions, tl.fps, tl.start), tl.name);
            if (saved) flash(t('ed.exported', { path: saved }));
        } catch (e) {
            flash(e.message, true);
        }
    }

    // ------------------------------------------------------------ Deliver, Settings

    // ------------------------------------------------------------ Deliver

    // The fonts the panel recommends, listed first when installed.
    const FAVORITE_FONTS = Object.keys(Core.fonts.FONT_STYLES);

    // The installed families with their styles (main reads the font files). undefined: not asked
    // yet; null: unavailable, so the lists fall back to the favourites.
    function ensureFamilies() {
        if (S.families !== undefined || !api.fontFamilies) return;
        S.families = null;
        call('fontFamilies').then((list) => {
            S.families = Array.isArray(list) && list.length ? list : null;
            if (S.families) {
                renderScreen();
                renderFooter();
            }
        }, () => {});
    }

    function stylesOf(family) {
        const f = family && Array.isArray(S.families) ? S.families.find((x) => x.family === family) : null;
        return f ? f.styles : null;
    }

    // The style Text+ gets with a font: the one chosen, if the family has it, else its caption style.
    function fontStyleFor(family, chosen) {
        const styles = stylesOf(family);
        if (chosen && (!styles || styles.includes(chosen))) return chosen;
        return Core.fonts.styleFor(family, styles);
    }

    const installed = (family) => !Array.isArray(S.families) || S.families.some((f) => f.family === family);

    // A message about one font or several ("…Many" key), the names joined the language's way.
    function fontsMessage(key, list, vars) {
        return t(list.length > 1 ? `${key}Many` : key, Object.assign({ fonts: window.i18n.list(list) }, vars));
    }

    // Font list: only fonts on this computer, the favourites first, then every other installed
    // family. A saved font that isn't installed stays listed, marked, so the setting is visible.
    function fontChoices(current, defaultLabel) {
        if (!Array.isArray(S.families)) return [['', defaultLabel]].concat(FAVORITE_FONTS.map((f) => [f, f]));
        const names = S.families.map((f) => f.family);
        const out = [['', defaultLabel]];
        if (current && !names.includes(current)) out.push([current, t('de.fontNotInstalled', { font: current })]);
        const favs = FAVORITE_FONTS.filter((f) => names.includes(f));
        const others = names.filter((f) => !FAVORITE_FONTS.includes(f));
        if (favs.length) out.push({ group: t('de.fontFavorites'), options: favs.map((f) => [f, f]) });
        if (others.length) out.push({ group: t('de.fontOthers'), options: others.map((f) => [f, f]) });
        return out;
    }
    const TEXT_COLORS = ['', '#FFFFFF', '#FFD93B', '#7CF29A', '#6FB7FF', '#FF6B3D'];
    const CLIP_COLORS = ['', 'Orange', 'Apricot', 'Yellow', 'Lime', 'Teal', 'Blue', 'Purple', 'Pink'];
    const SHADOW_COLORS = ['#000000', '#1B1B1D', '#3A2A1E', '#0B1F3A'];
    const DEFAULT_LOOK = {
        // y 64 centres the caption in the guide's SUBTITLES area.
        size: 75, x: 50, y: 64, font: '', color: '', caseMode: 'as', strip: { '.': true, ',': true },
        fillGaps: true, maxGap: 12, minFrames: 15, clipColor: 'Orange', keepTemplate: true, guide: true,
        emphOn: false, emphColor: '#FFD93B', emphSize: 1.15,
        // Style settings (comp.js tuned): '' / null keep the style's own.
        accent: '', box: null, pop: true, dim: 45, outline: { on: false, color: '#000000', width: 0.08 },
        // Drop shadow through Text+'s shadow element. Distance and softness in pixels at 1080 wide.
        shadow: { on: true, color: '#000000', opacity: 60, distance: 6, angle: 315, softness: 8 },
        // Motion (starter styles): fade in/out in frames to a rest opacity (%); letters drifting
        // apart at `speed`% a second from `from`% (comp.js driftKeys; 12, the owner's pick, 2026-10-17),
        // starting that much tight so they pass normal spacing about a second in.
        fade: { on: false, in: 4, out: 4, rest: 100 },
        tracking: { on: false, from: 88, speed: 12 },
        // The hook (edit.hookCaption): the first caption bigger, its key word in colour or another font.
        hook: { on: false, size: 1.35, color: '#FFD93B', font: '', fontStyle: '' },
        // Numbers that count up (core/count.js): every one of them when on, else those set in Edit.
        count: Object.assign({}, Core.count.DEFAULTS),
        // Whip (core/whip.js): its pattern, which way the words whip, how far and fast, motion
        // blur, the pattern's size and place, letter spacing, glow and underline.
        whip: Object.assign({}, Core.whip.DEFAULTS)
    };
    let pvTimers = [];

    // Always the same object, so code holding it across an await keeps writing to the live settings.
    function look() {
        const L = S.settings.look || (S.settings.look = {});
        delete L.track; // older versions kept the Deliver track here; it's per timeline now
        for (const [k, v] of Object.entries(DEFAULT_LOOK)) {
            if (!(k in L)) L[k] = JSON.parse(JSON.stringify(v));
        }
        // Tracking before 0.2.8 opened up over part of the caption (from, over); it drifts now.
        if (L.tracking && L.tracking.speed == null) L.tracking = Object.assign({}, DEFAULT_LOOK.tracking, { on: !!L.tracking.on });
        // Looks saved before a Whip setting existed, and presets that set only some of them.
        if (!L.whip || typeof L.whip !== 'object') L.whip = Object.assign({}, Core.whip.DEFAULTS);
        for (const [k, v] of Object.entries(Core.whip.DEFAULTS)) {
            if (!(k in L.whip)) L.whip[k] = v;
        }
        return L;
    }

    function styleRef() {
        return S.deliverMode === 'modify' && S.modStyle ? S.modStyle : S.settings.style;
    }

    // The style Deliver works with is Whip (its own preview, settings and per-word payload).
    function isWhip() {
        const ref = styleRef();
        return ref.source === 'pack' && ref.id === 'whip';
    }

    function compLook() {
        const L = look();
        const ref = styleRef();
        const whip = isWhip();
        return {
            style: ref.source === 'pack' ? ref.id : null,
            size: L.size / 1000, x: L.x, y: L.y, caseMode: L.caseMode, strip: L.strip,
            font: L.font || undefined, fontStyle: L.font ? fontStyleFor(L.font, L.fontStyle) : undefined,
            color: L.color || undefined, keepTemplate: L.keepTemplate,
            shadow: L.shadow.on ? Object.assign({}, L.shadow) : null,
            accent: L.accent || undefined, box: L.box || undefined, pop: L.pop, dim: L.dim,
            outline: L.outline && L.outline.on ? Object.assign({}, L.outline) : undefined,
            fade: L.fade.on ? Object.assign({}, L.fade) : undefined,
            // Whip's words don't track; its fade is per word.
            tracking: L.tracking.on && !whip ? Object.assign({}, L.tracking) : undefined, fps: fps(),
            emphOverride: S.deliverMode === 'modify' && L.emphOn ? { color: L.emphColor, size: L.emphSize } : undefined,
            whip: whip ? Core.whip.settings(L.whip) : undefined,
            light: whip && lightEditing() ? true : undefined,
            // Whip captions set to cache only when asked (the header's cache icon).
            cache: whip && S.settings.whipCache === true ? true : undefined
        };
    }

    // Drift's limit (comp.js driftKeys): the most letter spacing each caption's widest line takes and
    // stays inside 94 % of the frame, measured with the caption's font and size the way the preview
    // sizes it. Text+ moves each letter about 1.43 em per unit of spacing (render check, 2026-10-15).
    const DRIFT_ROOM = 0.94;
    let measureCtx = null;
    function withDrift(captions) {
        const L = look();
        if (!(L.tracking.on && L.tracking.speed > 0) || styleRef().source !== 'pack' || isWhip()) return captions;
        const family = L.font || 'Montserrat';
        const style = L.font ? fontStyleFor(L.font, L.fontStyle) : 'ExtraBold';
        const em = (Core.fonts.LINE_PER_SIZE * L.size / 1000) / lineOf(family, style);   // font size, in frame widths
        const ctx = measureCtx || (measureCtx = document.createElement('canvas').getContext('2d'));
        ctx.font = `${Core.fonts.isItalic(style) ? 'italic ' : ''}${Core.fonts.cssWeight(style)} 100px '${family}', sans-serif`;
        return captions.map((c) => {
            let max = Infinity;
            for (const line of Core.phrases.lines(c)) {
                const text = Core.textfx.apply(line, L.caseMode, L.strip);
                if (text) max = Math.min(max, 1 + (DRIFT_ROOM - (ctx.measureText(text).width / 100) * em) / (1.43 * em * text.length));
            }
            return Number.isFinite(max) ? Object.assign({}, c, { driftMax: +max.toFixed(4) }) : c;
        });
    }

    // Whip's clips run on after the last word, while there's room, for the words to whip out.
    function finalClips() {
        const L = look();
        const tail = isWhip() ? (c) => Core.whip.tail(c.words.length, L.whip, c.words.length ? c.words[c.words.length - 1].end - c.words[c.words.length - 1].start : 0) : undefined;
        return Core.timing.finalize(S.data.captions, { fillGaps: L.fillGaps, maxGap: L.maxGap, minFrames: L.minFrames, tail });
    }

    // The Deliver track belongs to the timeline (saved with its captions): a track number means
    // nothing on another timeline. One that's gone from this timeline falls back to a new track.
    function deliverTrack() {
        const tr = S.data.track;
        if (!Number.isInteger(tr)) return 'new';
        return S.tracks && !S.tracks.some((x) => x.index === tr) ? 'new' : tr;
    }

    // A test made a new track: Deliver's track becomes it right away. The track list from Resolve
    // (loadTracks) can take seconds on a long timeline, and until it shows the new track
    // deliverTrack() answers "new" again. Live in viewer retries every 0.4 s while an update is
    // out, so the retry went out first, made another track, and so on (2026-11-28: V3 to V13).
    function useMadeTrack(index) {
        S.data.track = index;
        saveData();
        if (Array.isArray(S.tracks) && !S.tracks.some((x) => x.index === index)) {
            S.tracks = S.tracks.concat({ index, name: 'Cap-o-matic', ours: 0, others: 0 }).sort((a, b) => a.index - b.index);
        }
        loadTracks();
    }

    // Tracks the bridge removed (empty ones the panel made, resolve.js tidyTracks): the track numbers
    // the panel keeps follow. Call before taking the result's own track numbers (already renumbered).
    function renumber(res) {
        const gone = res && res.tidied;
        if (!Array.isArray(gone) || !gone.length) return;
        const shift = (t) => (!Number.isInteger(t) ? t : gone.includes(t) ? null : t - gone.filter((i) => i < t).length);
        S.data.track = shift(S.data.track);
        const d = S.data.delivered;
        // A delivery whose track went: found again by id (loadPlaced).
        if (d && Number.isInteger(d.track)) d.track = shift(d.track) || d.track;
    }

    // After a test caption: its id kept with the timeline, the track numbers following any removed.
    function tested(res) {
        renumber(res);
        if (Array.isArray(res.testIds)) {
            S.data.testIds = res.testIds;
            saveDataSoon();
        }
    }

    function setDeliverTrack(tr) {
        S.data.track = tr;
        saveData();
        renderScreen();
        renderFooter();
    }

    // Deliver's own undo. Resolve doesn't record changes made through its scripting API, so its
    // Ctrl+Z can't take back a look; the panel keeps the history (Ctrl+Z / Ctrl+Y on Deliver, and
    // the buttons by Look). A step is everything a look is made of, as JSON; Live in viewer follows.
    // Whip words moved (dragged in the preview, taken from Resolve) are steps too, kept as
    // { captions, when }: the captions list to go back to, if the list is still `when`.
    const lookHist = { past: [], future: [] };
    let lookDragging = false;

    function lookSnapshot() {
        const L = Object.assign({}, look());
        delete L.guide;
        return JSON.stringify({ look: L, style: S.settings.style, rules: S.settings.rules, brush: S.settings.brush, preset: S.settings.preset || null });
    }

    function markLook() {
        const snap = lookSnapshot();
        if (lookHist.past[lookHist.past.length - 1] === snap) return;
        lookHist.past.push(snap);
        if (lookHist.past.length > 100) lookHist.past.shift();
        lookHist.future = [];
    }

    function restoreLook(snap) {
        const d = JSON.parse(snap);
        const L = look();
        const guide = L.guide;
        for (const k of Object.keys(L)) delete L[k];
        Object.assign(L, d.look, { guide });
        Object.assign(S.settings, { style: d.style, rules: d.rules, brush: d.brush });
        if (d.preset) S.settings.preset = d.preset;
        else delete S.settings.preset;
        saveSettings();
        renderScreen();
        renderFooter();
    }

    // Takes one step from `from` and records its opposite in `to`. A words step whose captions
    // were changed since (in Edit, or a new build) is dropped: going back would undo that too.
    function lookStep(from, to) {
        while (from.length) {
            const step = from.pop();
            if (typeof step === 'string') {
                to.push(lookSnapshot());
                restoreLook(step);
                return;
            }
            // A preset that regrouped the captions: the look and the captions go back together (the look
            // alone if the captions were changed since).
            if (step.look) {
                const swap = step.when === S.data.captions;
                to.push(swap ? { look: lookSnapshot(), captions: S.data.captions, when: step.captions } : lookSnapshot());
                if (swap) {
                    S.data.captions = step.captions;
                    if (groupedBy.has(step.captions)) S.data.rules = groupedBy.get(step.captions);
                    S.pvIdx = null;
                    saveData();
                }
                restoreLook(step.look);
                return;
            }
            if (step.when !== S.data.captions) continue;
            to.push({ captions: S.data.captions, when: step.captions });
            S.data.captions = step.captions;
            saveData();
            renderScreen();
            renderFooter();
            return;
        }
    }

    function lookUndo() {
        lookStep(lookHist.past, lookHist.future);
    }

    function lookRedo() {
        lookStep(lookHist.future, lookHist.past);
    }

    // noUndo: not a look change to take back (the safe-zone mask is in Resolve's viewer too).
    function setLook(patch, noUndo) {
        if (!noUndo) markLook();
        Object.assign(look(), patch);
        saveSettings();
        renderScreen();
        renderFooter();
    }

    // While a slider is dragged: update the value and swap just the preview (saved on release).
    function livePreview(patch) {
        if (!lookDragging) {
            markLook();
            lookDragging = true;
        }
        Object.assign(look(), patch);
        const old = document.querySelector('.pv-wrap');
        if (old) {
            clearInterval(old.pvTimer);
            old.replaceWith(previewFrame());
        }
        // Sliders don't redraw the screen; Live in viewer follows once the drag pauses.
        scheduleLive();
    }

    // The preview's background: the stand-in person, or the frame at Resolve's playhead, taken with the
    // camera beside the preview. One still per timeline, until the panel closes; never followed live.
    // The image element itself is kept and moves into each new preview: a slider redraws that on
    // every step, and a new element would decode the photo again each time.
    const shots = new Map();
    const backdrop = () => (shots.has(S.key)
        ? shots.get(S.key)
        : h('img', { class: 'pv-figure', src: 'assets/silhouette.svg', alt: '' }));

    async function takeShot(btn) {
        const key = S.key;
        btn.disabled = true;
        try {
            // Tracks with nothing but captions on them; one shared with other clips stays on.
            const hide = (Array.isArray(S.tracks) ? S.tracks : []).filter((x) => !x.others).map((x) => ({ index: x.index, name: x.name }));
            const res = await call('snapshot', hide);
            const img = h('img', { class: 'pv-shot', src: res.url, alt: '' });
            await img.decode().catch(() => {});
            shots.set(key, img);
            flash(res.captions ? t('de.shotCaptions') : null);
        } catch (e) {
            flash(e.message, true);
        }
        if (S.screen === 'deliver') renderScreen();
    }

    function shotTools() {
        return h('div', { class: 'pv-shot-tools' },
            h('button', { type: 'button', id: 'takeShot', class: 'icon-btn', disabled: !!S.busy || !S.connected, title: t('de.shot'), 'aria-label': t('de.shot'), onclick: (e) => takeShot(e.currentTarget) }, icon('camera', 16)),
            shots.has(S.key) ? h('button', { type: 'button', id: 'dropShot', class: 'icon-btn', title: t('de.shotOff'), 'aria-label': t('de.shotOff'), onclick: () => {
                shots.delete(S.key);
                renderScreen();
            } }, '×') : null);
    }

    // The app whose safe zones the mask shows, a panel preference like the mask itself.
    const maskNet = () => Core.comp.maskNet(S.settings.maskNet);
    const maskImage = () => h('img', { class: 'pv-guide', src: 'data:image/svg+xml,' + encodeURIComponent(Core.comp.maskSvg(maskNet())), alt: '' });

    // Resolve's viewer shows the guide too while Guide is ticked, from the first visit to Deliver
    // until the panel closes (9:16 timelines only). Before that, a guide left behind is taken off.
    // `announce` marks the user's own change: unticking then clears every timeline, not just this one.
    async function syncGuide(announce) {
        if (!api.guide || !S.connected || !timeline()) return;
        const want = S.guideArmed && !!look().guide;
        try {
            const res = await call('guide', want, !!announce, maskNet());
            if (announce && want && res.reason === 'aspect') flash(t('de.guideAspect'));
            else if (announce && want && res.reason === 'empty') flash(t('de.guideEmpty'));
        } catch (e) {
            if (want) flash(e.message, true);
        }
    }

    async function loadTracks() {
        S.tracksError = null;
        try {
            S.tracks = await call('captionTracks');
        } catch (e) {
            S.tracks = null;
            S.tracksError = e.message;
        }
        await loadPlaced();
        if (S.screen === 'deliver' || S.screen === 'edit') {
            renderScreen();
            renderFooter();
        }
    }

    // A font as Resolve will draw it: the family in the style Text+ gets.
    function fontDecl(family, style) {
        return `font-family:'${family}',sans-serif;font-weight:${Core.fonts.cssWeight(style)};font-style:${Core.fonts.isItalic(style) ? 'italic' : 'normal'};`;
    }

    // A font's line height (ascent + descent) in ems, from the browser's own metrics of it.
    const lineCache = new Map();
    function lineOf(family, style) {
        const w = Core.fonts.cssWeight(style);
        const i = Core.fonts.isItalic(style) ? 'italic ' : '';
        const key = `${family}|${i}${w}`;
        if (!lineCache.has(key)) {
            const ctx = document.createElement('canvas').getContext('2d');
            ctx.font = `${i}${w} 100px '${family}', sans-serif`;
            const m = ctx.measureText('Hg');
            lineCache.set(key, (m.fontBoundingBoxAscent + m.fontBoundingBoxDescent) / 100 || 1.2);
        }
        return lineCache.get(key);
    }

    // How wide a font's digits and group marks are, in ems, and its widest digit (max): a number
    // that counts draws them all that wide, as the comp does (comp.js slotRows).
    const digitCache = new Map();
    function digitsOf(family, style) {
        const font = canvasFont({ family, style }, 100);
        if (!digitCache.has(font)) {
            const ctx = document.createElement('canvas').getContext('2d');
            ctx.font = font;
            const adv = {};
            for (const ch of '0123456789.,') adv[ch] = ctx.measureText(ch).width / 100;
            digitCache.set(font, { adv, max: Math.max(...[...'0123456789'].map((d) => adv[d])) });
        }
        return digitCache.get(font);
    }

    // A counter u of the way through (Core.count.slot), one character at a time: [{ ch, left, wide,
    // hidden }], left and wide in ems. Hidden ones hold the place of what's still to come.
    function slotCells(c, u, D) {
        const s = Core.count.slot(c, u);
        const at = new Set(s.cells.flatMap(([a, b]) => Array.from({ length: b - a + 1 }, (_, i) => a + i)));
        const gaps = new Set(s.gaps);
        return [...s.text].map((ch, i) => {
            if (gaps.has(i)) return { ch: s.mark, hidden: true };
            if (!at.has(i)) return { ch };
            const held = ch === Core.count.BLANK;
            const shown = held ? '0' : ch;
            const spare = D.max - D.adv[shown];
            return { ch: shown, hidden: held, left: spare / 2, wide: spare };
        });
    }

    // The same in an element of a preview.
    function drawCount(el, c, u, D) {
        el.replaceChildren(...slotCells(c, u, D).map((x) => h('span', {
            style: (x.wide ? `padding:0 ${(x.wide / 2).toFixed(4)}em;` : '') + (x.hidden ? 'visibility:hidden;' : '')
        }, x.ch)));
    }

    // How a look paints a starter style's words and line, as comp.js draws them (tuned): shadow,
    // accent, Spotlight's dim, Pop without growing, outline, line box. k: preview pixels per pixel
    // at 1080 wide; baseLine: the caption font's line height in ems. Shared by the Deliver preview
    // and the preset tiles (still: no pop, nothing hidden). word(k, active) gives a word's CSS
    // before shade(); fonts are the caller's.
    function lookPaint(L, st, bin, k, baseLine, still) {
        const baseCss = st ? st.base : 'font-family:Montserrat,"Segoe UI",sans-serif;font-weight:800;color:#fff;display:inline-block;';
        const actCss = st ? st.act : baseCss;
        // Text+'s shadow element, approximated with a CSS text-shadow at preview scale. Boxes cast
        // none, and a box behind the spoken word covers the shadow of the word underneath.
        const sh = L.shadow;
        let drop = '';
        if (sh && sh.on) {
            const rad = (sh.angle * Math.PI) / 180;
            const [r, g, b] = [1, 3, 5].map((i) => parseInt(sh.color.slice(i, i + 2), 16));
            drop = `${(Math.cos(rad) * sh.distance * k).toFixed(1)}px ${(-Math.sin(rad) * sh.distance * k).toFixed(1)}px ${(sh.softness * k).toFixed(1)}px rgba(${r},${g},${b},${sh.opacity / 100})`;
        }
        const shade = (css, isActive) => {
            if (!drop || (isActive && /background:/.test(css))) return css;
            const own = /text-shadow:([^;]+);/.exec(css);
            return css + `text-shadow:${own ? own[1] + ',' : ''}${drop};`;
        };
        // Accent where the style shows the spoken word; an outline converted from Text+ Thickness
        // (counted in text sizes; CSS strokes straddle the edge, so twice as wide).
        const id = st ? st.id : null;
        const accentCss = (isActive) => {
            const a = L.accent;
            if (!a || !id) return '';
            if (id === 'highlight') return isActive ? `background:${a};` : '';
            if (id === 'underline') return isActive ? `text-decoration-color:${a};` : '';
            if (id === 'glow') return `text-shadow:0 0 ${isActive ? '.5em' : '.4em'} ${a}${isActive ? `,0 0 1em ${a}` : ''};`;
            return isActive && !['plain', 'typewriter'].includes(id) ? `color:${a};` : '';
        };
        const rgba = (hex, alpha) => `rgba(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(',')},${alpha})`;
        const o = L.outline;
        const strokeCss = !bin && o && o.on && id !== 'glow'
            ? `-webkit-text-stroke:${((2 * o.width * baseLine) / Core.fonts.LINE_PER_SIZE).toFixed(3)}em ${o.color};paint-order:stroke fill;` : '';
        const hideLater = !still && (id === 'pop' || id === 'typewriter');
        const word = (n, active) => {
            let css = (n === active ? actCss : baseCss) + accentCss(n === active) + strokeCss;
            // Plain and Typewriter draw no spoken word, so the text colour reaches every word.
            if (L.color && !bin && (n !== active || id === 'plain' || id === 'typewriter')) css += `color:${L.color};`;
            if (id === 'spotlight' && n !== active) css += `color:${rgba(L.color || '#FFFFFF', L.dim / 100)};`;
            if (id === 'pop' && (L.pop === false || still)) css += 'animation:none;';
            if (hideLater && n > active) css += 'visibility:hidden;';
            return css;
        };
        // A line box (Ribbon's, or Plain's when it has one) sits behind each line, like Text+'s.
        const boxed = L.box && (id === 'ribbon' || id === 'plain');
        const line = boxed
            ? `display:inline;background:${rgba(L.box.color, L.box.opacity / 100)};padding:.16em .4em;border-radius:.1em;line-height:1.5;-webkit-box-decoration-break:clone;box-decoration-break:clone;`
            : 'display:inline-block;' + (st && st.line ? st.line : '');
        return { word, shade, line };
    }

    // Fade and tracking on the preview caption, looping with its words (ms): the fades in the
    // timeline's frames, the rest opacity held between them, and the letters drifting apart at their
    // speed from `from`% (comp.js driftKeys: Text+ spacing 1 − (1 − from) × 0.25, which moves each
    // letter about 1.43em per unit; the preview drifts in a straight line, without the limit).
    function motionPreview(el, L, ms) {
        if (!el.animate) return;
        const f = L.fade;
        if (f && f.on) {
            const frame = 1000 / fps();
            let fin = f.in * frame;
            let fout = f.out * frame;
            if (fin + fout > ms) {
                const k = ms / (fin + fout);
                fin *= k;
                fout *= k;
            }
            const rest = f.rest / 100;
            el.animate([
                { opacity: fin ? 0 : rest, offset: 0 }, { opacity: rest, offset: fin / ms },
                { opacity: rest, offset: 1 - fout / ms }, { opacity: fout ? 0 : rest, offset: 1 }
            ], { duration: ms, iterations: Infinity });
        }
        const tr = L.tracking;
        if (tr && tr.on && tr.speed > 0) {
            const em = (pct) => `${((pct / 100 - 1) * 0.25 * 1.43).toFixed(4)}em`;
            el.animate([{ letterSpacing: em(tr.from) }, { letterSpacing: em(tr.from + tr.speed * ms / 1000) }], { duration: ms, iterations: Infinity });
        }
    }

    // ------------------------------------------------------------ Whip

    const rgbaOf = (hex, alpha) => `rgba(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(',')},${alpha})`;
    const round4 = (v) => Math.round(v * 10000) / 10000;

    // The font a Whip word is drawn in: its emphasis font, else the caption's, else the style's.
    function whipFont(w, L) {
        const e = w.emph;
        if (e && e.font) return { family: e.font, style: e.fontStyle || fontStyleFor(e.font) };
        if (L.font) return { family: L.font, style: fontStyleFor(L.font, L.fontStyle) };
        return { family: 'Montserrat', style: 'ExtraBold' };
    }

    // A canvas font: `px` pixels of the family, in the weight and slant of its Text+ style.
    function canvasFont(f, px) {
        return `${Core.fonts.isItalic(f.style) ? 'italic ' : ''}${Core.fonts.cssWeight(f.style)} ${px}px '${f.family}', sans-serif`;
    }

    // Fonts load as they're first used, and what's measured before then is the fallback font: a
    // drawing waits for its fonts (fontsPending), and the measures go whenever fonts arrive.
    const whipMeasures = new Map();
    const fontLoads = new Map();
    if (document.fonts && document.fonts.addEventListener) document.fonts.addEventListener('loadingdone', () => whipMeasures.clear());

    // A promise for those of the fonts (canvas font strings) still to load, or null: each loads
    // once, and one that fails isn't waited for again.
    function fontsPending(specs) {
        if (!document.fonts || !document.fonts.load) return null;
        const waits = [];
        for (const spec of new Set(specs)) {
            let load = fontLoads.get(spec);
            if (load === true) continue;
            if (!load) {
                let ready = true;
                try {
                    ready = document.fonts.check(spec);
                } catch (e) {
                    // Not something the browser can look up: nothing to wait for.
                }
                if (ready) continue;
                load = document.fonts.load(spec).catch(() => null).then(() => {
                    fontLoads.set(spec, true);
                    whipMeasures.clear();
                    lineCache.clear();
                    digitCache.clear();
                });
                fontLoads.set(spec, load);
            }
            waits.push(load);
        }
        return waits.length ? Promise.all(waits) : null;
    }

    // A word's metrics per pixel of font size, as Core.whip.layout takes them, in the font Text+
    // draws it in with Whip's letter spacing: ink width and left overhang, ink above and below the
    // baseline, the font's own line above and below it.
    let whipCtx = null;
    function whipMetrics(w, L) {
        const f = whipFont(w, L);
        const spacing = Core.whip.settings(L.whip).spacing;
        const font = canvasFont(f, 100);
        // A number that counts is measured with its digits as wide as the widest: the comp makes them
        // so (comp.js slotRows).
        const text = w.count ? w.text.replace(/\d/g, '0') : w.text;
        const D = w.count ? digitsOf(f.family, f.style) : null;
        const more = D ? (D.max - D.adv[0]) * text.replace(/[^0]/g, '').length : 0;
        const key = `${font}|${spacing}|${text}`;
        let m = whipMeasures.get(key);
        if (!m) {
            if (!whipCtx) whipCtx = document.createElement('canvas').getContext('2d');
            const g = whipCtx;
            g.font = font;
            if ('letterSpacing' in g) g.letterSpacing = `${spacing}px`; // % of an em, at 100 px
            const r = g.measureText(text);
            const left = r.actualBoundingBoxLeft || 0;
            m = {
                w1: Math.max(0.05, (left + (r.actualBoundingBoxRight || r.width)) / 100 + more), l1: left / 100,
                asc1: r.actualBoundingBoxAscent / 100, desc1: r.actualBoundingBoxDescent / 100,
                fasc1: (r.fontBoundingBoxAscent || r.actualBoundingBoxAscent * 1.25) / 100, fdesc1: (r.fontBoundingBoxDescent || 25) / 100
            };
            if (!Object.values(m).every(isFinite)) m = Core.whip.estimate(text, f.family);
            whipMeasures.set(key, m);
        }
        return m;
    }

    // A caption's words as Whip places them: case and punctuation applied and empty ones dropped
    // (as comp.js prepare does), each with its start, its index in the caption and where it was
    // moved to (at). In Modify, Recolor emphasized words applies.
    function whipWords(c, L) {
        const over = S.deliverMode === 'modify' && L.emphOn ? { color: L.emphColor, size: L.emphSize } : null;
        const out = [];
        (c ? c.words : []).forEach((w, index) => {
            const text = shownText(w, L);
            if (text) out.push({ text, emph: w.emph ? Object.assign({}, w.emph, over) : null, at: w.at || null, scale: w.scale || null, dir: w.dir || null, noAccent: !!w.noAccent, count: !!w.count, start: w.start, index });
        });
        return out;
    }

    // A word as it's drawn: case and punctuation applied, and a number that counts written the
    // panel's way (its final value).
    function shownText(w, L) {
        const text = Core.textfx.apply(w.text, L.caseMode, L.strip);
        const c = text && w.count ? Core.count.resolve(text, w.count) : null;
        return c ? c.text : text;
    }

    function whipLayout(words, index, L, W, H) {
        return Core.whip.layout(words, { whip: L.whip, width: W, height: H, index, measure: (w) => whipMetrics(w, L) });
    }

    // A caption as Deliver sends it with Whip: with its index (some patterns change from caption to
    // caption) and the metrics of its kept words, so the comp places them where the preview does.
    // Every caption Deliver, Modify, Test and Live send goes through here, so the hook (the first
    // caption) is applied here too, before Whip measures its words.
    function whipCaption(c, index) {
        c = counted(hooked(c, index));
        if (!isWhip()) return c;
        const L = look();
        return Object.assign({}, c, { whip: { index, metrics: whipWords(c, L).map((w) => whipMetrics(w, L)) } });
    }

    // A placed word drawn once, finished as the comp finishes it: box, glow, drop shadow, underline,
    // outline and fill, at k canvas pixels per frame pixel (W: the frame's width, which outline and
    // shadow sizes count in). Its ink centre is at (ox, oy). As in the comp, a glow takes the
    // outline's place and an underline the box's (one Text+ shading element each).
    function whipSprite(p, L, W, k) {
        const w = Core.whip.settings(L.whip);
        const px = p.px;
        const unit = W / 1080; // shadow distance and softness: pixels at 1080 wide
        const o = L.outline && L.outline.on && !w.glow ? L.outline : null;
        // Text+ Thickness counts in text sizes; a canvas stroke straddles the edge, so twice as wide.
        const stroke = o ? 2 * o.width * Core.whip.textPlus(p, W, W).size * W : 0;
        const sh = L.shadow && L.shadow.on ? L.shadow : null;
        const reach = Math.max(stroke, w.glow ? 0.5 * px : 0, sh ? (sh.distance + 2 * sh.softness) * unit : 0) + 0.45 * px + 2;
        const hw = p.width / 2 + reach;
        const hh = Math.max(p.fasc, p.fdesc, p.asc, p.desc) + reach;
        const c = document.createElement('canvas');
        c.width = Math.max(1, Math.ceil(2 * hw * k));
        c.height = Math.max(1, Math.ceil(2 * hh * k));
        const g = c.getContext('2d');
        g.setTransform(k, 0, 0, k, hw * k, hh * k);
        const x = -p.width / 2 + p.l;
        const base = (p.asc - p.desc) / 2;
        g.font = canvasFont(whipFont(p, L), px);
        if ('letterSpacing' in g) g.letterSpacing = `${(w.spacing / 100) * px}px`;
        g.textBaseline = 'alphabetic';
        g.textAlign = 'left';
        g.lineJoin = 'round';
        // The word, or a counting number's characters each in its place.
        const write = (stroke) => {
            const put = (text, at) => (stroke ? g.strokeText(text, at, base) : g.fillText(text, at, base));
            if (!p.cells) return put(p.text, x);
            let at = x;
            for (const c of p.cells) {
                if (!c.hidden) put(c.ch, at + (c.left || 0) * px);
                at += g.measureText(c.ch).width + (c.wide || 0) * px;
            }
        };
        // A box behind the word, over the font's line like Text+'s; it casts no shadow.
        if (L.box && !w.bar) {
            const bw = p.width / 2 + 0.15 * px;
            const top = base - p.fasc - 0.05 * px;
            const bh = p.fasc + p.fdesc + 0.1 * px;
            g.fillStyle = rgbaOf(L.box.color, L.box.opacity / 100);
            g.beginPath();
            if (g.roundRect) g.roundRect(-bw, top, 2 * bw, bh, 0.1 * px);
            else g.rect(-bw, top, 2 * bw, bh);
            g.fill();
        }
        if (w.glow) {
            g.save();
            g.shadowColor = rgbaOf(w.glow, 0.9);
            g.shadowBlur = 0.3 * px * k;
            g.fillStyle = w.glow;
            write();
            write();
            g.restore();
        }
        // Canvas shadows ignore the transform, so their offsets and blur are in canvas pixels.
        if (sh) {
            const a = (sh.angle * Math.PI) / 180;
            g.save();
            g.shadowColor = rgbaOf(sh.color, sh.opacity / 100);
            g.shadowBlur = sh.softness * unit * k;
            g.shadowOffsetX = Math.cos(a) * sh.distance * unit * k;
            g.shadowOffsetY = -Math.sin(a) * sh.distance * unit * k;
            g.fillStyle = g.strokeStyle = g.shadowColor;
            if (stroke) {
                g.lineWidth = stroke;
                write(true);
            }
            write();
            g.restore();
        }
        if (w.bar) {
            g.fillStyle = w.bar;
            g.fillRect(-p.width / 2, base + 0.2 * px, p.width, 0.08 * px);
        }
        if (stroke) {
            g.lineWidth = stroke;
            g.strokeStyle = o.color;
            write(true);
        }
        g.fillStyle = (p.emph && p.emph.color) || L.color || '#FFFFFF';
        write();
        return { c, ox: hw * k, oy: hh * k };
    }

    // A sprite with its ink centre at canvas pixel (x, y), tilted (degrees, counter-clockwise).
    function blit(g, spr, x, y, tilt, alpha) {
        const r = (-(tilt || 0) * Math.PI) / 180;
        const cos = Math.cos(r);
        const sin = Math.sin(r);
        g.globalAlpha = Math.max(0, Math.min(1, alpha));
        g.setTransform(cos, sin, -sin, cos, x, y);
        g.drawImage(spr.c, -spr.ox, -spr.oy);
    }

    // A still of Whip words at rest for a gallery card, each with a short streak back the way it
    // whipped in. Laid out by the look's pattern on a 9:16 frame and fitted into the card's stage,
    // which is wider than the frame: the words are drawn closer together vertically as long as no
    // two touch. words: [{ text, emph }]. Drawn once on screen, again when its fonts arrive.
    // canvas.play() / canvas.pause() run its words' whips in a loop (cardMotion) and back to the still.
    function whipStill(L, words) {
        const canvas = h('canvas', { class: 'whip-still', 'aria-hidden': 'true' });
        const W = Core.whip.DESIGN.width;
        const H = Core.whip.DESIGN.height;
        const PAD = 8;
        let scene = null; // what draw() worked out, for the loop
        const draw = () => {
            const cw = canvas.clientWidth;
            const ch = canvas.clientHeight;
            if (!canvas.isConnected || !cw || !ch) return;
            const dpr = Math.min(2, window.devicePixelRatio || 1);
            canvas.width = Math.round(cw * dpr);
            canvas.height = Math.round(ch * dpr);
            const placed = whipLayout(words, 0, L, W, H);
            if (!placed.length) return;
            const boxes = placed.map((p) => [p.cx - p.width / 2, p.cy - (p.asc + p.desc) / 2, p.cx + p.width / 2, p.cy + (p.asc + p.desc) / 2]);
            const mid = (Math.min(...boxes.map((b) => b[1])) + Math.max(...boxes.map((b) => b[3]))) / 2;
            const gap = (0.12 * placed.reduce((a, p) => a + p.px, 0)) / placed.length;
            // No word bigger than the other cards' (Punch's one word would fill the stage).
            const most = 46 / Math.max(...placed.map((p) => p.px));
            let fit = null;
            for (const q of [1, 0.85, 0.7, 0.55, 0.4]) {
                const bs = boxes.map(([x0, y0, x1, y1]) => {
                    const c = mid + ((y0 + y1) / 2 - mid) * q;
                    return [x0, c - (y1 - y0) / 2, x1, c + (y1 - y0) / 2];
                });
                const touch = bs.some((a, i) => bs.some((b, j) => j > i && a[0] < b[2] && b[0] < a[2] && a[1] - gap < b[3] && b[1] - gap < a[3]));
                if (q < 1 && touch) break;
                const x0 = Math.min(...bs.map((b) => b[0]));
                const x1 = Math.max(...bs.map((b) => b[2]));
                const y0 = Math.min(...bs.map((b) => b[1]));
                const y1 = Math.max(...bs.map((b) => b[3]));
                const s = Math.min(most, (cw - 2 * PAD) / (x1 - x0), (ch - 2 * PAD) / (y1 - y0));
                if (!fit || s > fit.s) fit = { s, q, x: (x0 + x1) / 2, y: (y0 + y1) / 2 };
            }
            const g = canvas.getContext('2d');
            const k = fit.s * dpr;
            const sprites = placed.map((p) => whipSprite(p, L, W, k));
            // Frame pixels to card pixels, rows drawn closer as above.
            const at = (x, y) => [(cw / 2 + (x - fit.x) * fit.s) * dpr, (ch / 2 + (mid + (y - mid) * fit.q - fit.y) * fit.s) * dpr];
            scene = { g, placed, sprites, at };
            if (timer) return; // playing: the loop draws
            placed.forEach((p, i) => {
                const [x, y] = at(p.cx, p.cy);
                const dx = Math.cos((p.in * Math.PI) / 180) * p.px * fit.s * dpr;
                const dy = -Math.sin((p.in * Math.PI) / 180) * p.px * fit.s * dpr;
                // A trail only where the look whips with motion blur; smooth slides (Stacked, Gala) have none.
                if (Core.whip.settings(L.whip).shutter > 90) [0.05, 0.1, 0.18].forEach((alpha, j) => blit(g, sprites[i], x + dx * 0.16 * (3 - j), y + dy * 0.16 * (3 - j), p.tilt, alpha));
                blit(g, sprites[i], x, y, p.tilt, 1);
            });
        };
        requestAnimationFrame(draw);
        const wait = fontsPending(words.map((w) => canvasFont(whipFont(w, L), 100)));
        if (wait) wait.then(() => requestAnimationFrame(draw));

        // The loop: the words spoken 7 frames apart, resting, whipping out, a short gap, again; at
        // 30 fps and drawn only when the frame changes, with a 4-sample blur (enough at this size).
        let timer = null;
        let keys = null;
        let len = 0;
        const frame = (f) => {
            const { g, placed, sprites, at } = scene;
            g.setTransform(1, 0, 0, 1, 0, 0);
            g.globalAlpha = 1;
            g.clearRect(0, 0, canvas.width, canvas.height);
            const shutter = Core.whip.settings(L.whip).shutter / 360;
            placed.forEach((p, i) => {
                const now = Core.whip.wordAt(p, f, keys[i]);
                if (!now) return;
                const n = shutter && now.moving ? 4 : 1;
                for (let j = 0; j < n; j++) {
                    const q = n === 1 ? now : Core.whip.wordAt(p, f + (j / (n - 1) - 0.5) * shutter, keys[i]);
                    if (q) blit(g, sprites[i], ...at(q.x, q.y), p.tilt, q.opacity / n);
                }
            });
        };
        canvas.play = () => {
            if (timer || !scene) return;
            const starts = scene.placed.map((p, i) => i * 7);
            len = starts[starts.length - 1] + Core.whip.tail(starts.length, L.whip, 0) + 24;
            keys = Core.whip.animate(scene.placed, starts, len, L.whip, L.fade && L.fade.on ? L.fade : null);
            const t0 = performance.now();
            let last = -1;
            const tick = (now) => {
                if (!timer) return;
                if (!canvas.isConnected) {
                    timer = null;
                    return;
                }
                const f = Math.floor(((now - t0) / 1000) * 30) % (len + 8);
                if (f !== last) frame((last = f));
                timer = requestAnimationFrame(tick);
            };
            timer = requestAnimationFrame(tick);
        };
        canvas.pause = () => {
            if (!timer) return;
            cancelAnimationFrame(timer);
            timer = null;
            draw();
        };
        return canvas;
    }

    // Gallery cards move while the pointer (or keyboard focus) is on them, and the chosen one keeps
    // playing while the panel has focus. Stills otherwise, and always with reduced motion: nothing
    // runs while you work in Resolve. start/stop: the card's own animation.
    const cards = new Set();
    const reducedMotion = () => !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    function cardMotion(btn, start, stop) {
        const card = { btn, start, stop, over: false, running: false };
        card.sync = () => {
            const want = btn.isConnected && !reducedMotion() && !document.hidden &&
                (card.over || (btn.classList.contains('on') && document.hasFocus()));
            if (want !== card.running) {
                card.running = want;
                if (want) start();
                else stop();
            }
        };
        const set = (over) => () => {
            card.over = over;
            card.sync();
        };
        btn.addEventListener('pointerenter', set(true));
        btn.addEventListener('pointerleave', set(false));
        btn.addEventListener('focus', set(true));
        btn.addEventListener('blur', set(false));
        syncCards();
        cards.add(card);
        requestAnimationFrame(card.sync);
        return btn;
    }
    function syncCards() {
        for (const c of cards) {
            if (c.btn.isConnected) c.sync();
            else {
                if (c.running) c.stop();
                cards.delete(c);
            }
        }
    }
    window.addEventListener('focus', syncCards);
    window.addEventListener('blur', syncCards);
    document.addEventListener('visibilitychange', syncCards);

    // A classic card's motion: the spoken word moves along the sample line (Pop pops it), as the
    // Deliver preview does. paint(active) repaints the words; -1 puts the still back.
    function wordCycle(btn, n, paint) {
        let timer = null;
        let active = 0;
        return cardMotion(btn, () => {
            active = 0;
            paint(active);
            timer = setInterval(() => paint((active = (active + 1) % n)), 450);
        }, () => {
            clearInterval(timer);
            timer = null;
            paint(-1);
        });
    }

    // Whip's preview clock: frames count from t0, kept outside the preview so that a redraw (every
    // slider step) plays on instead of starting the caption over. Another caption starts it again.
    const whipClock = { t0: 0, idx: null, hoverK: -1 };
    const BLUR_SAMPLES = 9;
    const WHIP_GAP = 12; // empty frames between loops

    // Whip's preview: the caption shown, its words whipping in and out on a canvas over the
    // stand-in speaker in their real timing, looped, with the motion blur the comp gives them.
    // Drag a word to give it a place of its own (word.at), turn the wheel over it for a size of its
    // own (word.scale), aim it (word.dir: right-click for two dials, or the arrow keys over it, Shift
    // for the way out), double-click it to put it back; the loop holds on the frame where every word
    // is in while the pointer is over the preview. With reduced motion, that frame only.
    function whipPreview(W, H, fw, fh, portrait, L) {
        const i = S.pvIdx;
        const c = counted(hooked(S.data.captions[i], i));
        const clip = finalClips()[i] || { start: 0, end: 1 };
        const words = whipWords(c, L);
        const placed = whipLayout(words, i, L, W, H);
        const starts = words.map((w) => Math.max(0, w.start - clip.start));
        const len = Math.max(1, clip.end - clip.start);
        let keys = Core.whip.animate(placed, starts, len, L.whip, L.fade.on ? L.fade : null);
        const runs = c ? Core.comp.countRuns(c, clip, compLook()) : [];
        const rest = Math.max(Core.whip.restFrame(starts, len, L.whip), ...runs.map((r) => r.f1));
        const shutter = Core.whip.settings(L.whip).shutter / 360;
        const still = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
        const rate = fps();
        if (whipClock.idx !== i) {
            whipClock.idx = i;
            whipClock.t0 = performance.now();
        }
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const K = (fw / W) * dpr; // canvas pixels per frame pixel
        const canvas = h('canvas', { class: 'pv-canvas', width: String(Math.round(fw * dpr)), height: String(Math.round(fh * dpr)), role: 'img', 'aria-label': t('whip.dragHint') });
        const ctx = canvas.getContext('2d');
        const sprites = [];
        const counting = new Map(); // the sprites of each text a number shows
        const sprite = (k, f) => {
            const r = f == null ? null : runs.find((x) => x.i === k);
            if (!r) return sprites[k] || (sprites[k] = whipSprite(placed[k], L, W, K));
            const u = (Math.floor(f) - r.f0) / (r.f1 - r.f0);
            const key = `${k} ${Core.count.run(r.c, u)}`;
            if (!counting.has(key)) {
                const p = placed[k];
                const face = whipFont(p, L);
                counting.set(key, whipSprite(Object.assign({}, p, { cells: slotCells(r.c, u, digitsOf(face.family, face.style)) }), L, W, K));
            }
            return counting.get(key);
        };
        let layer = null;
        const draw = (f) => {
            ctx.setTransform(1, 0, 0, 1, 0, 0);
            ctx.globalAlpha = 1;
            ctx.clearRect(0, 0, canvas.width, canvas.height);
            let acc = null;
            placed.forEach((p, k) => {
                const now = Core.whip.wordAt(p, f, keys[k]);
                if (!now) return;
                if (!shutter || !now.moving) {
                    blit(ctx, sprite(k, f), now.x * K, now.y * K, p.tilt, now.opacity);
                    return;
                }
                if (!acc) {
                    if (!layer) {
                        layer = document.createElement('canvas');
                        layer.width = canvas.width;
                        layer.height = canvas.height;
                    }
                    acc = layer.getContext('2d');
                    acc.setTransform(1, 0, 0, 1, 0, 0);
                    acc.globalAlpha = 1;
                    acc.globalCompositeOperation = 'source-over';
                    acc.clearRect(0, 0, layer.width, layer.height);
                    acc.globalCompositeOperation = 'lighter';
                }
                // Box-filter motion blur: the average of the word's places while the shutter is open.
                for (let j = 0; j < BLUR_SAMPLES; j++) {
                    const q = Core.whip.wordAt(p, f + (j / (BLUR_SAMPLES - 1) - 0.5) * shutter, keys[k]);
                    if (q) blit(acc, sprite(k, f), q.x * K, q.y * K, p.tilt, q.opacity / BLUR_SAMPLES);
                }
            });
            if (acc) {
                acc.globalCompositeOperation = 'source-over';
                ctx.setTransform(1, 0, 0, 1, 0, 0);
                ctx.globalAlpha = 1;
                ctx.drawImage(layer, 0, 0);
            }
            drawAim();
        };
        // The word being aimed shows its way in (solid, into the word) and out (dashed, away from
        // it): two short arrows, only while it's aimed.
        const showing = () => (S.whipAim && S.whipAim.ci === i ? words.findIndex((w) => w.index === S.whipAim.wi) : aimFlash && performance.now() < aimFlash.until ? aimFlash.k : -1);
        const drawAim = () => {
            const k = showing();
            if (k < 0 || !placed[k]) return;
            const p = placed[k];
            const reach = Math.max(60, W * 0.08);
            // From the edge of the word's box in that direction, a little out.
            const edge = (u) => Math.min(Math.abs(u[0]) > 1e-6 ? p.width / 2 / Math.abs(u[0]) : Infinity, Math.abs(u[1]) > 1e-6 ? (p.asc + p.desc) / 2 / Math.abs(u[1]) : Infinity) + 8;
            const arrow = (deg, from, to, dashed, color) => {
                const u = [Math.cos((deg * Math.PI) / 180), -Math.sin((deg * Math.PI) / 180)];
                const r = edge(u);
                from += r;
                to += r;
                const a = [(p.cx + u[0] * from) * K, (p.cy + u[1] * from) * K];
                const b = [(p.cx + u[0] * to) * K, (p.cy + u[1] * to) * K];
                const d = [b[0] - a[0], b[1] - a[1]];
                const n = Math.hypot(d[0], d[1]) || 1;
                const e = [d[0] / n, d[1] / n];
                const hs = 7 * dpr;
                ctx.setTransform(1, 0, 0, 1, 0, 0);
                ctx.globalAlpha = 1;
                ctx.strokeStyle = color;
                ctx.fillStyle = color;
                ctx.lineWidth = 2 * dpr;
                ctx.setLineDash(dashed ? [5 * dpr, 4 * dpr] : []);
                ctx.beginPath();
                ctx.moveTo(a[0], a[1]);
                ctx.lineTo(b[0], b[1]);
                ctx.stroke();
                ctx.setLineDash([]);
                ctx.beginPath();
                ctx.moveTo(b[0], b[1]);
                ctx.lineTo(b[0] - e[0] * hs - e[1] * hs * 0.6, b[1] - e[1] * hs + e[0] * hs * 0.6);
                ctx.lineTo(b[0] - e[0] * hs + e[1] * hs * 0.6, b[1] - e[1] * hs - e[0] * hs * 0.6);
                ctx.closePath();
                ctx.fill();
            };
            arrow(p.in, reach, 0, false, '#FF8A1F');
            arrow(p.out, 0, reach, true, '#FFFFFF');
        };

        // Dragging: a word is picked by its box at rest (tilt aside), 6 screen pixels of slack.
        let drag = null;
        let sizing = null; // { k, scale, timer } while the wheel sizes a word
        let last = null;
        const slack = (6 * W) / fw;
        const toFrame = (e) => {
            const b = canvas.getBoundingClientRect();
            return [((e.clientX - b.left) * W) / b.width, ((e.clientY - b.top) * H) / b.height];
        };
        const hit = (x, y) => {
            for (let k = placed.length - 1; k >= 0; k--) {
                const p = placed[k];
                if (Math.abs(x - p.cx) <= p.width / 2 + slack && Math.abs(y - p.cy) <= (p.asc + p.desc) / 2 + slack) return k;
            }
            return -1;
        };

        // Aiming a word: its directions change in place (the layout's in/out for it, the keys again),
        // and are kept once let go, one step of undo. dir: { in, out }, null keys left to the style.
        let aimFlash = null; // { k, until }: arrows shown a moment after the keys aim a word
        let aimTimer = null;
        const aimLive = (k, dir) => {
            const fresh = whipLayout(words.map((w, j) => (j === k ? Object.assign({}, w, { dir }) : w)), i, L, W, H)[k];
            placed[k].in = fresh.in;
            placed[k].out = fresh.out;
            keys = Core.whip.animate(placed, starts, len, L.whip, L.fade.on ? L.fade : null);
            last = null;
        };
        const aimKeep = (k, dir) => {
            const d = Core.whip.wordDir({ dir });
            const clean = d.in == null && d.out == null ? null : Object.assign(d.in == null ? {} : { in: d.in }, d.out == null ? {} : { out: d.out });
            const wi = words[k].index;
            commitPlaces(withPlaces((ci, j) => (ci === i && j === wi ? { dir: clean } : undefined)));
        };
        // The arrow keys over a word: where it comes in from (Shift: where it goes out), the keys held
        // together making the diagonals. Kept a moment after the last key, as one step.
        let hoverK = -1;
        const held = new Set();
        const ARROWS = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };
        let keyDir = null;
        const listen = (on) => {
            const how = on ? 'addEventListener' : 'removeEventListener';
            document[how]('keydown', onKey);
            document[how]('keyup', onKey);
        };
        const onKey = (e) => {
            // A preview drawn again leaves its listeners to the new one.
            if (!canvas.isConnected) return listen(false);
            if (!(e.key in ARROWS) || hoverK < 0 || drag || sizing) return;
            if (e.target && e.target.closest && e.target.closest('input, textarea, select, [contenteditable], .dial')) return;
            e.preventDefault();
            if (e.type === 'keyup') {
                held.delete(e.key);
                return;
            }
            held.add(e.key);
            const v = [...held].reduce((a, key) => [a[0] + ARROWS[key][0], a[1] + ARROWS[key][1]], [0, 0]);
            if (!v[0] && !v[1]) return;
            const deg = Math.round(((Math.atan2(v[1], v[0]) * 180) / Math.PI + 360) % 360);
            const k = hoverK;
            if (!keyDir || keyDir.k !== k) keyDir = { k, dir: Object.assign({}, Core.whip.wordDir(words[k])) };
            keyDir.dir[e.shiftKey ? 'out' : 'in'] = deg;
            aimLive(k, keyDir.dir);
            aimFlash = { k, until: performance.now() + 1400 };
            clearTimeout(aimTimer);
            aimTimer = setTimeout(() => {
                const d = keyDir;
                keyDir = null;
                if (d) aimKeep(d.k, d.dir);
            }, 600);
        };
        canvas.addEventListener('pointerenter', () => listen(true));
        canvas.addEventListener('pointerleave', () => {
            hoverK = whipClock.hoverK = -1;
            held.clear();
            listen(false);
        });
        // Right-click a word: its two dials under the preview (S.whipAim), until closed.
        canvas.addEventListener('contextmenu', (e) => {
            const [x, y] = toFrame(e);
            const k = hit(x, y);
            if (k < 0) return;
            e.preventDefault();
            S.whipAim = { ci: i, wi: words[k].index };
            const old = canvas.closest('.pv-wrap');
            if (old) old.replaceWith(previewFrame());
        });
        canvas.addEventListener('pointerdown', (e) => {
            if (e.button !== 0) return;
            const [x, y] = toFrame(e);
            const k = hit(x, y);
            if (k < 0) return;
            e.preventDefault();
            canvas.setPointerCapture(e.pointerId);
            const p = placed[k];
            drag = { k, dx: x - p.cx, dy: y - p.cy, x0: p.cx, y0: p.cy, moved: false };
            canvas.classList.add('dragging');
            draw(rest);
        });
        // Redraws only the canvas while dragging: the rest of the screen stays as it is until the drop.
        canvas.addEventListener('pointermove', (e) => {
            const [x, y] = toFrame(e);
            if (!drag) {
                hoverK = whipClock.hoverK = hit(x, y);
                canvas.classList.toggle('over', hoverK >= 0);
                return;
            }
            const p = placed[drag.k];
            p.cx = Math.min(W, Math.max(0, x - drag.dx));
            p.cy = Math.min(H, Math.max(0, y - drag.dy));
            drag.moved = drag.moved || Math.hypot(p.cx - drag.x0, p.cy - drag.y0) > 1;
            draw(rest);
        });
        const drop = (keep) => {
            if (!drag) return;
            const d = drag;
            const p = placed[d.k];
            drag = null;
            canvas.classList.remove('dragging');
            if (keep && d.moved) {
                const at = { x: round4(p.cx / W), y: round4(p.cy / H) };
                commitPlaces(withPlaces((ci, wi) => (ci === i && wi === words[d.k].index ? { at } : undefined)));
                return;
            }
            p.cx = d.x0;
            p.cy = d.y0;
            last = null;
            if (still) draw(rest);
        };
        canvas.addEventListener('pointerup', () => drop(true));
        canvas.addEventListener('pointercancel', () => drop(false));

        // The wheel over a word sizes it: only that word is drawn again while it turns (its sprite and
        // box scaled in place), and the size is kept once the wheel rests, as one step of undo.
        canvas.addEventListener('wheel', (e) => {
            if (drag) return;
            const [x, y] = toFrame(e);
            const k = sizing ? sizing.k : hit(x, y);
            if (k < 0) return;
            e.preventDefault();
            if (!sizing) sizing = { k, scale: Core.whip.wordScale(words[k]), timer: null };
            const from = sizing.scale;
            const to = Math.round(Math.min(Core.whip.SCALE_MAX, Math.max(Core.whip.SCALE_MIN, from * Math.pow(1.08, -Math.sign(e.deltaY)))) * 100) / 100;
            if (to !== from) {
                const p = placed[k];
                const r = to / from;
                for (const f of ['px', 'width', 'l', 'asc', 'desc', 'fasc', 'fdesc']) p[f] *= r;
                sizing.scale = to;
                sprites[k] = null;
                draw(rest);
            }
            clearTimeout(sizing.timer);
            sizing.timer = setTimeout(() => {
                const d = sizing;
                sizing = null;
                const wi = words[d.k].index;
                commitPlaces(withPlaces((ci, j) => (ci === i && j === wi ? { scale: d.scale === 1 ? null : d.scale } : undefined)));
            }, 450);
        }, { passive: false });
        // Double-click: the word back where, how big and which way its pattern has it.
        canvas.addEventListener('dblclick', (e) => {
            const [x, y] = toFrame(e);
            const k = hit(x, y);
            if (k < 0 || drag || sizing) return;
            const wi = words[k].index;
            commitPlaces(withPlaces((ci, j) => (ci === i && j === wi ? { at: null, scale: null, dir: null } : undefined)));
        });

        // The aimed word's dials: where it comes in from and where it goes out, live in the preview,
        // kept on release; "From the pattern" gives both back to the style.
        function aimPanel() {
            if (S.whipAim && S.whipAim.ci !== i) S.whipAim = null;
            const k = S.whipAim ? words.findIndex((w) => w.index === S.whipAim.wi) : -1;
            if (k < 0) return null;
            const deg = (a) => ((Math.round(a) % 360) + 360) % 360;
            const dir = Object.assign({}, Core.whip.wordDir(words[k]));
            const close = () => {
                S.whipAim = null;
                const old = wrap.isConnected ? wrap : document.querySelector('.pv-wrap');
                if (old) old.replaceWith(previewFrame());
            };
            const dialFor = (key, id, label, inward) => angleDial(id, label, deg(placed[k][key]), (v) => {
                dir[key] = v;
                aimLive(k, dir);
            }, () => aimKeep(k, dir), inward);
            return h('div', { class: 'pv-aim' },
                h('div', { class: 'row' }, h('span', { class: 'lbl' }, t('whip.aimWord', { w: words[k].text })),
                    h('button', { type: 'button', class: 'linklike', title: t('whip.aimResetTitle'), onclick: () => aimKeep(k, null) }, t('whip.aimReset')),
                    h('button', { type: 'button', class: 'linklike', onclick: close }, t('whip.aimClose'))),
                dialFor('in', 'whAimIn', t('whip.aimIn'), true),
                dialFor('out', 'whAimOut', t('whip.aimOut'), false));
        }

        // The loop runs while the canvas is on screen: it isn't yet when built, and stops once replaced.
        let seen = false;
        let waits = 0;
        const tick = (now) => {
            if (!canvas.isConnected) {
                if (!seen && ++waits < 30) requestAnimationFrame(tick);
                return;
            }
            if (!seen && canvas.matches(':hover')) {
                // Drawn again under a still pointer (after a drop, a size, an aim): no pointerenter.
                hoverK = whipClock.hoverK != null ? whipClock.hoverK : -1;
                listen(true);
            }
            seen = true;
            if (!drag && !sizing) {
                // With the pointer over the preview the loop holds where every word is in, so a word
                // can be picked where it rests; it plays on from the clock once the pointer leaves.
                // :hover rather than enter/leave events: a preview drawn again under a still pointer
                // (after a drop or a size) holds too.
                const f = still || canvas.matches(':hover') ? rest : Math.floor(((Math.max(0, now - whipClock.t0) / 1000) * rate) % (len + WHIP_GAP));
                if (aimFlash && now >= aimFlash.until) {
                    aimFlash = null;
                    last = null;
                }
                if (f !== last) {
                    last = f;
                    draw(f);
                }
            }
            if (!still) requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);

        const guide = portrait && L.guide ? maskImage() : null;
        // How to handle the words: the preview's own tooltip, when the pointer rests on it.
        const frame = h('div', { class: 'pv-frame', style: `width:${fw}px;height:${fh}px`, title: words.length ? t('whip.dragHint') : null },
            backdrop(), guide, canvas);
        const wrap = h('div', { class: 'pv-wrap' }, frame, shotTools(), aimPanel());
        // Measured in a fallback font until its own arrives: then laid out again.
        const wait = fontsPending(words.map((w) => canvasFont(whipFont(w, L), 100)));
        if (wait) {
            wait.then(() => {
                if (wrap.isConnected && !drag) wrap.replaceWith(previewFrame());
            });
        }
        return wrap;
    }

    // A new captions list with `at` and `scale` changed on some words, copied on write so the list
    // before stays whole for undo. patch(ci, wi, word) → { at, scale } to set (null clears one,
    // a missing key leaves it), or undefined to leave the word. The same list when nothing changes.
    function withPlaces(patch) {
        let any = false;
        const next = S.data.captions.map((c, ci) => {
            let changed = false;
            const words = c.words.map((w, wi) => {
                const p = patch(ci, wi, w);
                if (!p) return w;
                const nw = Object.assign({}, w);
                let diff = false;
                for (const [k, v] of Object.entries(p)) {
                    if (v === undefined) continue;
                    if (v === null) {
                        if (k in nw) {
                            delete nw[k];
                            diff = true;
                        }
                    } else if (JSON.stringify(nw[k]) !== JSON.stringify(v)) {
                        nw[k] = v;
                        diff = true;
                    }
                }
                if (!diff) return w;
                changed = true;
                return nw;
            });
            if (!changed) return c;
            any = true;
            return Object.assign({}, c, { words });
        });
        return any ? next : S.data.captions;
    }

    // Whip words moved by hand: saved with the captions, one step of Deliver's undo (lookHist), and
    // Live in viewer shows them in Resolve.
    function commitPlaces(next) {
        if (next === S.data.captions) return;
        lookHist.past.push({ captions: S.data.captions, when: next });
        if (lookHist.past.length > 100) lookHist.past.shift();
        lookHist.future = [];
        S.data.captions = next;
        S.data.edited = true;
        saveData();
        renderScreen();
        renderFooter();
        scheduleLive();
    }

    // Words moved in Resolve's viewer: reads the Text+ Centers of the Whip caption at Resolve's
    // playhead (a delivered one, or the test one) and keeps every word that moved as a place of its
    // own. A delivered caption is matched by its place among the timeline's captions, like Modify
    // existing; the test caption is the one shown here.
    async function whipFromResolve() {
        const tl = timeline();
        if (!tl || !S.data.captions[S.pvIdx]) return;
        const before = S.data.captions;
        try {
            const got = (await call('whipPositions', { ids: deliveredIds(), timelineId: timelineId() })) || {};
            if (S.data.captions !== before) return; // the captions changed meanwhile
            const delivered = Number.isInteger(got.index);
            if (delivered && (got.count !== before.length || got.index < 0)) {
                flash(t('err.countMismatch', { have: got.count, want: before.length }), true);
                return;
            }
            const i = delivered ? got.index : S.pvIdx;
            const c = before[i];
            const L = look();
            const words = whipWords(c, L);
            const texts = Array.isArray(got.texts) ? got.texts : [];
            const origins = Array.isArray(got.origins) ? got.origins : [];
            if (texts.length !== words.length || texts.some((x, k) => x !== words[k].text)) {
                flash(delivered ? t('whip.notDelivered', { n: i + 1, track: got.track }) : t('whip.notThis', { n: i + 1 }), true);
                return;
            }
            // The preview shows the caption the positions are for.
            if (S.pvIdx !== i) {
                S.pvIdx = i;
                renderScreen();
            }
            // A word whose position was keyed in Resolve comes back null and is left alone.
            if (origins.length !== words.length || !origins.every((o) => o === null || (Array.isArray(o) && isFinite(o[0]) && isFinite(o[1])))) {
                flash(t('err.positionsRead'), true);
                return;
            }
            const W = tl.width;
            const H = tl.height;
            const placed = whipLayout(words, i, L, W, H);
            // The words at the pattern's size and directions: Word N Size over theirs is the size
            // given by hand, a Word N In/Out other than theirs a direction of the word's own.
            const base = whipLayout(words.map((w) => Object.assign({}, w, { scale: null, dir: null })), i, L, W, H);
            const sizes = Array.isArray(got.sizes) ? got.sizes : [];
            const angles = Array.isArray(got.angles) ? got.angles : [];
            const deg = (a) => ((Math.round(a) % 360) + 360) % 360;
            const turned = (a, b) => Math.abs(((a - b + 540) % 360) - 180) >= 0.5;
            const moved = new Map();
            origins.forEach((o, k) => {
                const patch = {};
                let scale = Core.whip.wordScale(words[k]);
                const size = Number(sizes[k]);
                if (sizes[k] != null && isFinite(size) && size > 0) {
                    const r = Math.round(Core.whip.wordScale({ scale: size / Core.whip.textPlus(base[k], W, H).size }) * 100) / 100;
                    if (Math.abs(r - scale) >= 0.01) {
                        patch.scale = r === 1 ? null : r;
                        scale = r;
                    }
                }
                if (o) {
                    // Text+ grows about its Center: the ink's centre for the size it has now.
                    const b = base[k];
                    const at = Core.whip.fromTextPlus(o, Object.assign({}, b, { asc: b.asc * scale, desc: b.desc * scale, fasc: b.fasc * scale, fdesc: b.fdesc * scale }), W, H);
                    // Words left where the comp put them stay with the pattern.
                    if (Math.abs(at.x - placed[k].cx / W) > 0.0015 || Math.abs(at.y - placed[k].cy / H) > 0.0015) patch.at = { x: round4(at.x), y: round4(at.y) };
                }
                const ang = angles[k] || {};
                const dir = Object.assign({}, Core.whip.wordDir(words[k]));
                let aimed = false;
                for (const key of ['in', 'out']) {
                    const a = ang[key];
                    if (a == null || !isFinite(a) || !turned(a, placed[k][key])) continue;
                    aimed = true;
                    if (turned(a, base[k][key])) dir[key] = deg(a);
                    else delete dir[key];
                }
                if (aimed) patch.dir = dir.in == null && dir.out == null ? null : Object.assign(dir.in == null ? {} : { in: dir.in }, dir.out == null ? {} : { out: dir.out });
                if (Object.keys(patch).length) moved.set(words[k].index, patch);
            });
            if (!moved.size) {
                flash(t('whip.takenNone'));
                return;
            }
            commitPlaces(withPlaces((ci, wi) => (ci === i && moved.has(wi) ? moved.get(wi) : undefined)));
            flash(t(moved.size === 1 ? 'whip.takenOne' : 'whip.taken', { n: moved.size, c: i + 1 }));
        } catch (e) {
            flash(e.message, true);
        }
    }

    // Every moved word, in every caption, back in its pattern.
    function whipResetPlaces() {
        commitPlaces(withPlaces((ci, wi, w) => (w.at || w.scale || w.dir ? { at: null, scale: null, dir: null } : undefined)));
        flash(t('whip.resetDone'));
    }

    // Counts in an element of a preview, once, in real time; a newer run on it takes over.
    function playCount(el, c, ms, D) {
        const token = (el.countRun = {});
        const t0 = performance.now();
        const step = () => {
            if (el.countRun !== token) return;
            const u = Math.min(1, (performance.now() - t0) / Math.max(1, ms));
            drawCount(el, c, u, D);
            if (u < 1 && (el.isConnected || performance.now() - t0 < 400)) requestAnimationFrame(step);
        };
        step();
    }

    // The preview: the caption as it will sit in the frame, cycling through its words.
    function previewFrame() {
        const tl = timeline();
        const W = tl ? tl.width : 1920;
        const H = tl ? tl.height : 1080;
        const portrait = H > W;
        const fw = portrait ? 176 : 340;
        const fh = Math.round((fw * H) / W);
        const L = look();
        const ref = styleRef();
        const st = ref.source === 'pack' ? window.STARTER_STYLES.find((s) => s.id === ref.id) : null;
        if (st && st.whip) return whipPreview(W, H, fw, fh, portrait, L);
        // A bin template keeps its own font and colour; with "keep size and position" its own size too,
        // which the preview can't know, so the overflow check would measure the wrong thing.
        const bin = ref.source === 'bin';
        const kept = bin && L.keepTemplate;
        const own = L.font && !bin;
        const ownStyle = own ? fontStyleFor(L.font, L.fontStyle) : null;
        const fontCss = own ? fontDecl(L.font, ownStyle) : '';
        // Sized like Text+: by the font's line height, so fonts with tall metrics come out smaller.
        const baseLine = own ? lineOf(L.font, ownStyle) : lineOf('Montserrat', 'ExtraBold');
        const capPx = (Core.fonts.LINE_PER_SIZE * (L.size / 1000) * fw) / baseLine;
        const c = counted(hooked(S.data.captions[S.pvIdx], S.pvIdx));
        const words = [];
        let lineBreak = null;
        (c ? c.words : []).forEach((w, i) => {
            const text = shownText(w, L);
            if (!text) return;
            if (c.lineBreak != null && i >= c.lineBreak && lineBreak == null && words.length) lineBreak = words.length;
            words.push({ text, emph: w.emph });
        });
        const paintLook = lookPaint(L, st, bin, fw / 1080, baseLine);
        const shade = paintLook.shade;
        const spans = words.map((w) => h('span', { class: 'pv-word' }, w.text));
        const paint = (active) => spans.forEach((sp, k) => {
            const w = words[k];
            const e = w.emph ? Object.assign({}, w.emph, S.deliverMode === 'modify' && L.emphOn ? { color: L.emphColor, size: L.emphSize } : {}) : null;
            let css = paintLook.word(k, active) + fontCss;
            if (e) {
                const eStyle = e.font ? e.fontStyle || fontStyleFor(e.font) : null;
                const size = (e.size || 1) * (e.font ? baseLine / lineOf(e.font, eStyle) : 1);
                css += `color:${k === active && st && st.id === 'highlight' ? '#111' : e.color};font-size:${size.toFixed(3)}em;` + (e.font ? fontDecl(e.font, eStyle) : '');
            }
            sp.style.cssText = shade(css, k === active) + 'margin:0 .12em;';
        });
        // Numbers count as their word is spoken; the word waits for its number to be read.
        const STEP = 550;
        const clip = c ? finalClips()[S.pvIdx] : null;
        const runs = clip && st ? Core.comp.countRuns(c, clip, compLook()) : [];
        const runMs = (r) => ((r.f1 - r.f0) / fps()) * 1000;
        const steps = spans.map((sp, k) => {
            const r = runs.find((x) => x.i === k);
            return r ? Math.max(1, Math.ceil((runMs(r) + (k === spans.length - 1 ? 900 : 300)) / STEP)) : 1;
        });
        const digitsFor = (k) => {
            const e = words[k].emph;
            if (e && e.font) return digitsOf(e.font, e.fontStyle || fontStyleFor(e.font));
            return own ? digitsOf(L.font, ownStyle) : digitsOf('Montserrat', 'ExtraBold');
        };
        let active = 0;
        let left = 0;
        const enter = () => {
            left = steps[active];
            if (active === 0) for (const r of runs) drawCount(spans[r.i], r.c, 0, digitsFor(r.i));
            paint(active);
            const r = runs.find((x) => x.i === active);
            if (r) playCount(spans[r.i], r.c, runMs(r), digitsFor(r.i));
        };
        if (spans.length) enter();
        let timer = null;
        if (spans.length > 1 || runs.length) {
            timer = setInterval(() => {
                if (--left > 0) return;
                active = (active + 1) % spans.length;
                enter();
            }, STEP);
            pvTimers.push(timer);
        }
        const content = [];
        spans.forEach((sp, k) => {
            if (k === lineBreak) content.push(h('br'));
            content.push(sp);
        });
        const cap = h('div', {
            class: 'pv-cap',
            style: `left:${L.x}%;top:${L.y}%;font-size:${capPx.toFixed(1)}px;`
        }, h('span', { style: paintLook.line }, content));
        if (st) motionPreview(cap.firstChild, L, Math.max(1200, steps.reduce((a, n) => a + n * STEP, 0)));
        const guide = portrait && L.guide ? maskImage() : null;
        const warn = h('div', { class: 'pv-warn', role: 'alert', hidden: true }, t('de.overflow'));
        // Notes about what the preview shows: its tooltip. Emphasized words keep their own colour,
        // so a caption made only of them won't change; a template is approximated.
        const allEmph = words.length && words.every((w) => w.emph);
        const about = [styleRef().source === 'bin' ? t('de.binPreview') : null, L.color && !bin && allEmph ? t('de.emphKeepsColor') : null].filter(Boolean).join('\n');
        const frame = h('div', { class: 'pv-frame', style: `width:${fw}px;height:${fh}px`, title: about || null },
            backdrop(), guide, cap, warn);
        // Once laid out, flag a caption that runs past the frame edges.
        setTimeout(() => {
            if (!frame.isConnected || kept) return;
            const f = frame.getBoundingClientRect();
            const c = cap.getBoundingClientRect();
            const over = c.left < f.left - 1 || c.right > f.right + 1;
            warn.hidden = !over;
            frame.classList.toggle('over', over);
        }, 30);
        const wrap = h('div', { class: 'pv-wrap' }, frame, shotTools());
        wrap.pvTimer = timer;
        return wrap;
    }

    // The track list once loaded; until then a spinner, or why it failed and a retry.
    function trackSlot(make) {
        if (S.tracks) return make();
        if (!S.tracksError) return h('span', { class: 'spinner' });
        return h('div', { class: 'track-err', title: S.tracksError },
            h('span', null, t('de.tracksFailed')),
            h('button', { type: 'button', class: 'linklike', onclick: () => {
                S.tracksError = null;
                renderScreen();
                loadTracks();
            } }, t('de.tracksRetry')));
    }

    // Whose safe zones the mask shows.
    function maskPick() {
        const nets = (ads) => Object.keys(Core.comp.MASK_NETS).filter((k) => /Ads$/.test(k) === ads).map((k) => [k, t('net.' + k)]);
        const el = select('maskNet', [{ group: t('net.posts'), options: nets(false) }, { group: t('net.ads'), options: nets(true) }], maskNet(), (v) => {
            S.settings.maskNet = v;
            saveSettings();
            renderScreen();
            syncGuide(true);
        });
        el.title = t('net.' + maskNet() + 'Hint');
        el.setAttribute('aria-label', t('de.guideNet'));
        return el;
    }

    // Deliver's two modes: New captions ('create') and Modify existing ('modify').
    function setDeliverMode(v) {
        S.deliverMode = v;
        S.message = null;
        renderScreen();
        renderFooter();
    }

    // Where new captions can go.
    function trackOptions() {
        return [['new', t('de.newTrack')]].concat((S.tracks || []).map((tr) => [tr.index, `V${tr.index} · ${tr.name}${tr.ours ? ' · ' + t('de.ours', { n: tr.ours }) : ''}`]));
    }

    // The timeline's captions: one set, on whichever tracks they sit (owner, 2026-12-04: "lo que
    // hay de clips es lo que hay de subtítulos"; resolve.js captionSet). { n, tracks: "V4, V5" }
    // from the track list, or null while it isn't known.
    function captionsHere() {
        if (!Array.isArray(S.tracks)) return null;
        const list = S.tracks.filter((x) => x.ours > 0);
        return { n: list.reduce((a, x) => a + x.ours, 0), tracks: list.map((x) => `V${x.index}`).join(', ') };
    }

    // The delivered clips' ids (caption order), while they're this timeline's.
    function deliveredIds() {
        const d = S.data.delivered;
        if (!d || !Array.isArray(d.ids) || !d.ids.length) return null;
        return d.timelineId && S.key && S.key.split('|')[1] !== d.timelineId ? null : d.ids;
    }

    // A Deliver section heading with a reset button that puts just that section's settings back
    // to DEFAULT_LOOK (one undo step); greyed out while they already are. sub: { key, keys } puts
    // back some keys inside one nested setting too (Whip's, split between Look and Whip).
    const LOOK_KEYS = ['keepTemplate', 'font', 'fontStyle', 'color', 'accent', 'size', 'x', 'y', 'caseMode', 'strip'];
    function resetSection(title, keys, sub) {
        const L = look();
        // Back to the preset chosen, or to the plain look without one.
        const cur = currentPreset();
        const from = cur && cur.look ? JSON.parse(JSON.stringify(cur.look)) : {};
        const base = Object.assign({}, DEFAULT_LOOK, from, from.whip ? { whip: Object.assign({}, Core.whip.DEFAULTS, from.whip) } : null);
        const defaults = Object.fromEntries(keys.map((k) => [k, k in base ? JSON.parse(JSON.stringify(base[k])) : '']));
        if (sub) {
            const D = base[sub.key];
            defaults[sub.key] = Object.assign({}, L[sub.key], Object.fromEntries(sub.keys.map((k) => [k, D[k]])));
        }
        return h('div', { class: 'section-row' }, section(title),
            // A reset arrow like the one on Resolve's Inspector sections.
            h('button', { type: 'button', class: 'icon-btn reset', title: t('de.resetTitle', { section: title }), 'aria-label': t('de.resetTitle', { section: title }), onclick: () => setLook(defaults) }, icon('reset', 16)));
    }

    // The look in two steps (2026-12-25; it was up to 18 sliders at once): what most videos change
    // first, everything else under Advanced, open or closed as it was left. more: the screen's own
    // advanced settings.
    function lookControls(more) {
        const L = look();
        const ref = styleRef();
        const cur = currentPreset();
        const pack = ref.source === 'pack';
        const accent = pack && !['plain', 'typewriter', 'whip'].includes(ref.id);
        const open = !!S.settings.advanced;
        // What a bin template takes from here: text, emphasis, shadow, and size/position unless kept.
        const bin = ref.source === 'bin';
        const kept = bin && L.keepTemplate;
        // Whip's Size and Position size and place its whole pattern (look.whip), so they reset there.
        const whip = isWhip();
        const whipLive = (key) => (v) => livePreview({ whip: Object.assign({}, look().whip, { [key]: v }) });
        return [
            whip ? resetSection(t('de.look'), LOOK_KEYS.filter((k) => !['size', 'x', 'y'].includes(k)), { key: 'whip', keys: ['scale', 'x', 'y'] })
                : resetSection(t('de.look'), LOOK_KEYS),
            h('div', { class: 'row' }, h('span', { class: 'lbl' }, t('de.preset')),
                h('div', { class: 'preset-row' }, h('strong', { title: currentStyleName() }, cur ? presetName(cur) : '—'),
                    h('button', { type: 'button', class: 'btn small', onclick: () => go('style') }, t('de.presetChange')),
                    h('button', { type: 'button', class: 'btn small', 'aria-expanded': String(!!S.savingPreset), title: t('se.presetsHint'), onclick: () => {
                        S.savingPreset = !S.savingPreset;
                        S.presetName = null;
                        renderScreen();
                    } }, t('de.presetSave')))),
            S.savingPreset ? savePresetRow() : null,
            bin ? checkbox('keepTpl', t('de.keepTemplate'), L.keepTemplate, (v) => setLook({ keepTemplate: v }), tip(t(kept ? 'de.fromTemplateKept' : 'de.fromTemplate'))) : null,
            bin ? null : h('div', { class: 'row' }, h('label', { class: 'lbl', for: 'lkFont' }, t('ed.font')),
                select('lkFont', fontChoices(L.font, t('de.styleDefault')), L.font, (v) => setLook({ font: v, fontStyle: '' }))),
            !bin && L.font && (stylesOf(L.font) || []).length > 1
                ? h('div', { class: 'row' }, h('label', { class: 'lbl', for: 'lkFontStyle' }, t('de.fontStyle')),
                    select('lkFontStyle', stylesOf(L.font).map((s) => [s, s]), fontStyleFor(L.font, L.fontStyle), (v) => setLook({ fontStyle: v })))
                : null,
            splitNote(),
            bin ? null : h('div', { class: 'row' }, h('span', { class: 'lbl' }, t('de.textColor')),
                colorSwatches(TEXT_COLORS, L.color, (col) => setLook({ color: col }), t('de.textColor'), true)),
            accent ? h('div', { class: 'row' }, h('span', { class: 'lbl' }, t('de.accent')),
                colorSwatches(ACCENT_COLORS, L.accent, (col) => setLook({ accent: col }), t('de.accent'), true)) : null,
            whip ? patternRow(L) : null,
            kept ? null : whip ? [
                slider('lkSize', t('ed.size'), 30, 200, 1, L.whip.scale, whipLive('scale'), saveSettings),
                slider('lkY', t('de.posY'), 0, 100, 1, L.whip.y, whipLive('y'), saveSettings)
            ] : [
                slider('lkSize', t('ed.size'), 30, 200, 1, L.size, (v) => livePreview({ size: v }), saveSettings),
                slider('lkY', t('de.posY'), 0, 100, 1, L.y, (v) => livePreview({ y: v }), saveSettings)
            ],
            h('div', { class: 'row' }, h('span', { class: 'lbl' }, t('de.case')),
                seg([['as', t('de.caseAs')], ['upper', t('de.caseUpper')], ['lower', t('de.caseLower')]], L.caseMode, (v) => setLook({ caseMode: v }), t('de.case'))),
            h('div', { class: 'pad', style: 'margin-top:12px' }, h('button', {
                type: 'button', class: 'btn block more', 'aria-expanded': String(open), onclick: () => {
                    S.settings.advanced = !open;
                    saveSettings();
                    renderScreen();
                }
            }, t(open ? 'de.lessSettings' : 'de.moreSettings'))),
            open ? [
            // How it moves: the base style under the preset (Modify existing picks it above).
            pack && S.deliverMode !== 'modify' ? h('div', { class: 'row', style: 'margin-top:10px' }, h('label', { class: 'lbl', for: 'lkAnim' }, t('de.anim')),
                select('lkAnim', window.STARTER_STYLES.map((s) => [s.id, animName(s.id)]), ref.id, setAnimation)) : null,
            kept ? null : whip ? slider('lkX', t('de.posX'), 0, 100, 1, L.whip.x, whipLive('x'), saveSettings)
                : slider('lkX', t('de.posX'), 0, 100, 1, L.x, (v) => livePreview({ x: v }), saveSettings),
            h('div', { class: 'row top-align' }, h('span', { class: 'lbl', style: 'padding-top:6px' }, t('de.strip')),
                h('div', { class: 'chips', role: 'group', 'aria-label': t('de.strip') }, stripChips(L))),
            styleSettings(L, ref),
            resetSection(t('de.shadow'), ['shadow']),
            checkbox('shadowOn', t('de.shadowOn'), L.shadow.on, (v) => setLook({ shadow: Object.assign({}, L.shadow, { on: v }) })),
            L.shadow.on ? [
                h('div', { class: 'row' }, h('span', { class: 'lbl' }, t('ed.color')),
                    colorSwatches(SHADOW_COLORS, L.shadow.color, (col) => setLook({ shadow: Object.assign({}, L.shadow, { color: col }) }), t('de.shadowColor'), false)),
                slider('shOpacity', t('de.opacity'), 0, 100, 1, L.shadow.opacity, (v) => livePreview({ shadow: Object.assign(L.shadow, { opacity: v }) }), saveSettings),
                slider('shDistance', t('de.distance'), 0, 40, 1, L.shadow.distance, (v) => livePreview({ shadow: Object.assign(L.shadow, { distance: v }) }), saveSettings),
                slider('shAngle', t('de.angle'), 0, 359, 1, L.shadow.angle, (v) => livePreview({ shadow: Object.assign(L.shadow, { angle: v }) }), saveSettings),
                slider('shSoftness', t('de.softness'), 0, 40, 1, L.shadow.softness, (v) => livePreview({ shadow: Object.assign(L.shadow, { softness: v }) }), saveSettings)
            ] : null,
            motionSettings(L, ref),
            hookSettings(L),
            countSettings(L, ref),
            more || null
            ] : null
        ];
    }

    // Another movement under the same look: the preset stays the one chosen.
    function setAnimation(id) {
        markLook();
        S.settings.style = { source: 'pack', id };
        saveSettings();
        renderScreen();
        renderFooter();
    }

    // Whip's pattern, and a word on it when the captions hold more words than it takes.
    function patternRow(L) {
        const w = L.whip;
        const pattern = Core.whip.PATTERNS[w.pattern] || Core.whip.PATTERNS[Core.whip.DEFAULTS.pattern];
        const r = S.settings.rules;
        return [
            h('div', { class: 'row' }, h('label', { class: 'lbl', for: 'whPattern' }, t('whip.pattern')),
                select('whPattern', Core.whip.PATTERN_IDS.map((id) => [id, t('whip.' + id)]), w.pattern, (v) => setLook({ whip: Object.assign({}, look().whip, { pattern: v }) }))),
            r.maxWords * (r.lines || 1) > pattern.maxWords ? h('p', { class: 'hint', style: 'margin:2px 14px 6px' }, t('whip.patternHint', { n: pattern.maxWords })) : null
        ];
    }

    // The first caption as the hook (edit.hookCaption), with any style, bin templates included.
    const HOOK_COLORS = ['#FFD93B', '#FF3EA5', '#2EE86B', '#6FB7FF', '#FFFFFF'];
    function hookSettings(L) {
        const k = L.hook;
        const set = (patch) => setLook({ hook: Object.assign({}, k, patch) });
        return [
            resetSection(t('de.hook'), ['hook']),
            checkbox('hookOn', t('de.hookOn'), k.on, (v) => set({ on: v }), [tip(t('de.hookHint')), proTag()]),
            k.on ? [
                slider('hookSize', t('de.hookSize'), 100, 200, 5, Math.round(k.size * 100), (v) => livePreview({ hook: Object.assign(k, { size: v / 100 }) }), saveSettings, '%'),
                h('div', { class: 'row' }, h('span', { class: 'lbl' }, t('de.hookColor')),
                    colorSwatches(HOOK_COLORS, k.color, (col) => set({ color: col }), t('de.hookColor'), false)),
                h('div', { class: 'row' }, h('label', { class: 'lbl', for: 'hookFont' }, t('de.hookFont')),
                    select('hookFont', fontChoices(k.font, t('ed.sameFont')), k.font || '', (v) => set({ font: v, fontStyle: v ? fontStyleFor(v) : '' })))
            ] : null
        ];
    }

    // The caption as Deliver, Test, Live and the preview show it: the first one is the hook when on.
    function hooked(c, index) {
        const k = look().hook;
        if (index !== 0 || !k || !k.on || !c) return c;
        return Core.edit.hookCaption(c, Object.assign({}, k, { size: Math.min(k.size, hookRoom(c)) }));
    }

    // The caption with its counters as the comp and the preview take them: every amount with
    // "Animate every number" on, and those set one by one in Edit. A bin template has none.
    function counted(c) {
        if (!c) return c;
        const k = look().count;
        const pack = styleRef().source === 'pack';
        if (!c.words.some((w) => w.count != null) && !(pack && k.on)) return c;
        const flags = countingWords(c);
        return Object.assign({}, c, { words: c.words.map((w, i) => {
            const next = Object.assign({}, w);
            delete next.count;
            if (pack && flags[i]) next.count = { from: (w.count && w.count.from) || 0, lang: S.settings.language, secs: k.secs, easeIn: k.easeIn, easeOut: k.easeOut, zeros: k.zeros };
            return next;
        }) });
    }

    // Which words of a caption count: false on a word turns it off, settings of its own turn it on.
    function countingWords(c) {
        const auto = look().count.on ? Core.edit.countFlags(c.words) : [];
        return c.words.map((w, i) => (w.count === false ? false : w.count ? !!Core.count.parse(w.text) : !!auto[i]));
    }

    const ownCounters = () => S.data.captions.some((c) => c.words.some((w) => w.count));
    const hasCounters = () => look().count.on || ownCounters();

    // A font without a no-break space breaks a growing number's box or underline in two
    // (comp.splitFaces), which the preview can't show: a warning, with the way out. main reads each
    // font once: 'family|style' → true without it, false with it, null while asking.
    const noBlank = new Map();
    function splitNote() {
        if (look().count.zeros || styleRef().source !== 'pack' || !api.fontsNoBlank || !hasCounters()) return null;
        const faces = Core.comp.splitFaces(S.data.captions.map((c, i) => counted(hooked(c, i))), compLook());
        const ask = faces.filter((f) => !noBlank.has(f.join('|')));
        if (ask.length) {
            ask.forEach((f) => noBlank.set(f.join('|'), null));
            call('fontsNoBlank', ask).then((list) => {
                const without = new Set(list.map((f) => f.join('|')));
                ask.forEach((f) => noBlank.set(f.join('|'), without.has(f.join('|'))));
                if (without.size) renderScreen();
            }, () => {});
        }
        const bad = [...new Set(faces.filter((f) => noBlank.get(f.join('|'))).map(([family]) => family))];
        if (!bad.length) return null;
        return note([t('num.split', { fonts: window.i18n.list(bad) }), ' ',
            h('button', { type: 'button', class: 'linklike', onclick: () => setLook({ count: Object.assign({}, look().count, { zeros: true }) }) }, t('num.splitFix'))], 'err');
    }

    // How the numbers count, in Deliver and in Edit's Numbers.
    function countOptions(L) {
        const k = L.count;
        const set = (patch) => setLook({ count: Object.assign({}, k, patch) });
        const from = (zeros) => Core.count.run(Core.count.resolve('185000', { lang: S.settings.language, zeros }), 0);
        return [
            checkbox('countOn', t('num.all'), k.on, (v) => set({ on: v }), [tip(t('num.allHint')), proTag()]),
            hasCounters() ? [
                slider('countSecs', t('num.secs'), 0.2, 3, 0.1, k.secs, (v) => livePreview({ count: Object.assign(k, { secs: v }) }), saveSettings),
                checkbox('countIn', t('num.easeIn'), k.easeIn, (v) => set({ easeIn: v })),
                checkbox('countOut', t('num.easeOut'), k.easeOut, (v) => set({ easeOut: v })),
                checkbox('countZeros', t('num.zeros', { zeros: from(true) }), k.zeros, (v) => set({ zeros: v }), tip(t('num.zerosHint', { zeros: from(true) }))),
                splitNote()
            ] : null
        ];
    }

    function countSettings(L, ref) {
        return ref.source === 'pack' ? [resetSection(t('num.title'), ['count']), countOptions(L)] : null;
    }

    // How much the hook may grow the caption and still fit 86 % of the frame (the room the built-ins
    // are sized for; crash lab 2026-11-28: a 4-word caption at 150 % ran off both sides). Measured
    // like the drift; Whip and bin templates size themselves, so they get the whole hook.
    const HOOK_ROOM = 0.86;
    function hookRoom(c) {
        const L = look();
        if (styleRef().source !== 'pack' || isWhip()) return Infinity;
        const family = L.font || 'Montserrat';
        const style = L.font ? fontStyleFor(L.font, L.fontStyle) : 'ExtraBold';
        const em = (Core.fonts.LINE_PER_SIZE * L.size / 1000) / lineOf(family, style);
        const ctx = measureCtx || (measureCtx = document.createElement('canvas').getContext('2d'));
        ctx.font = `${Core.fonts.isItalic(style) ? 'italic ' : ''}${Core.fonts.cssWeight(style)} 100px '${family}', sans-serif`;
        let widest = 0;
        for (const line of Core.phrases.lines(c)) {
            const text = Core.textfx.apply(line, L.caseMode, L.strip);
            if (text) widest = Math.max(widest, (ctx.measureText(text).width / 100) * em);
        }
        return widest > 0 ? Math.max(1, HOOK_ROOM / widest) : Infinity;
    }

    // Fade and tracking, built into the starter styles' comps (a bin template keeps its own motion).
    // Whip fades each word on its own and has no tracking.
    function motionSettings(L, ref) {
        if (ref.source !== 'pack') return null;
        const f = L.fade;
        const tr = L.tracking;
        const whip = ref.id === 'whip';
        return [
            resetSection(t('de.motion'), whip ? ['fade'] : ['fade', 'tracking']),
            checkbox('fadeOn', t('de.fadeOn'), f.on, (v) => setLook({ fade: Object.assign({}, f, { on: v }) }), whip ? tip(t('whip.fadeHint')) : null),
            f.on ? [
                slider('lkFadeIn', t('de.fadeIn'), 0, 30, 1, f.in, (v) => livePreview({ fade: Object.assign(f, { in: v }) }), saveSettings),
                slider('lkFadeOut', t('de.fadeOut'), 0, 30, 1, f.out, (v) => livePreview({ fade: Object.assign(f, { out: v }) }), saveSettings),
                slider('lkRest', t('de.rest'), 10, 100, 1, f.rest, (v) => livePreview({ fade: Object.assign(f, { rest: v }) }), saveSettings)
            ] : null,
            whip ? null : checkbox('trackOn', t('de.trackOn'), tr.on, (v) => setLook({ tracking: Object.assign({}, tr, { on: v }) })),
            // One speed: the drift starts that much tight, so it passes normal spacing about a second in.
            tr.on && !whip ? slider('lkTrackSpeed', t('de.trackSpeed'), 1, 25, 1, tr.speed, (v) => livePreview({ tracking: Object.assign(tr, { speed: v, from: 100 - v }) }), saveSettings) : null
        ];
    }

    // Five, like the text colours, so the row fits on one line with the custom colour and the pipette.
    const ACCENT_COLORS = ['', '#FFFFFF', '#FFD93B', '#2EE86B', '#FF3EA5', '#6FB7FF'];
    const OUTLINE_COLORS = ['#000000', '#1B1B1D', '#FFFFFF', '#FFD93B'];
    const BOX_COLORS = ['#000000', '#1B1B1D', '#FFFFFF', '#FFD93B', '#FF6B3D'];

    // The starter style's own settings, only those the chosen style uses. A bin template keeps
    // its own design, so it gets none.
    // Whip's emphasis colour comes from the brush, so it has no accent; its box is per word.
    function styleSettings(L, ref) {
        if (ref.source !== 'pack') return null;
        const id = ref.id;
        const boxOn = id === 'plain' || id === 'whip';
        const box = id === 'ribbon' || boxOn;
        const o = L.outline;
        const setBox = (patch) => setLook({ box: Object.assign({ color: id === 'ribbon' ? '#111111' : '#000000', opacity: 100 }, L.box || {}, patch) });
        return [
            id === 'whip' ? whipSettings(L) : null,
            resetSection(t('de.styleSettings'), ['box', 'pop', 'dim', 'outline']),
            id === 'pop' ? checkbox('popOn', t('de.popOn'), L.pop !== false, (v) => setLook({ pop: v })) : null,
            id === 'spotlight' ? slider('lkDim', t('de.dim'), 0, 100, 1, L.dim, (v) => livePreview({ dim: v }), saveSettings) : null,
            boxOn ? checkbox('boxOn', t('de.boxOn'), !!L.box, (v) => setLook({ box: v ? { color: '#000000', opacity: 62 } : null })) : null,
            box && (L.box || id === 'ribbon') ? [
                h('div', { class: 'row' }, h('span', { class: 'lbl' }, t('de.boxColor')),
                    colorSwatches(BOX_COLORS, L.box ? L.box.color : '#111111', (col) => setBox({ color: col }), t('de.boxColor'), false)),
                slider('lkBoxOpacity', t('de.boxOpacity'), 0, 100, 1, L.box ? L.box.opacity : 100, (v) => {
                    L.box = Object.assign({ color: '#111111' }, L.box || {}, { opacity: v });
                    livePreview({});
                }, saveSettings)
            ] : null,
            checkbox('outlineOn', t('de.outlineOn'), o.on, (v) => setLook({ outline: Object.assign({}, o, { on: v }) })),
            o.on ? [
                h('div', { class: 'row' }, h('span', { class: 'lbl' }, t('ed.color')),
                    colorSwatches(OUTLINE_COLORS, o.color, (col) => setLook({ outline: Object.assign({}, o, { color: col }) }), t('de.outlineOn'), false)),
                // Thickness in hundredths of the text size (Text+ Thickness × 100).
                slider('lkOutline', t('de.outlineWidth'), 1, 20, 1, Math.round(o.width * 100), (v) => livePreview({ outline: Object.assign(o, { width: v / 100 }) }), saveSettings)
            ] : null
        ];
    }

    const GLOW_COLORS = ['', '#6FB7FF', '#FF3EA5', '#FFD93B', '#2EE86B', '#FFFFFF'];
    const BAR_COLORS = ['', '#FF8A1F', '#FFD93B', '#2EE86B', '#FF3EA5', '#FFFFFF'];
    // Whip's own section resets these; its size and position belong to Look.
    const WHIP_KEYS = Object.keys(Core.whip.DEFAULTS).filter((k) => !['scale', 'x', 'y'].includes(k));

    // The pictures on Whip's Comes in / Goes out buttons: dots are words where they rest, arrows their
    // whips, a dashed line the way a word came in. Named by the button's title on hover.
    function whipIcon(kind, name) {
        const NS = 'http://www.w3.org/2000/svg';
        const svg = (tag, attrs) => {
            const el = document.createElementNS(NS, tag);
            for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
            return el;
        };
        const arrow = (x1, y1, x2, y2) => {
            const len = Math.hypot(x2 - x1, y2 - y1);
            const dx = (x2 - x1) / len;
            const dy = (y2 - y1) / len;
            const back = (s) => `${x2 - 3.6 * dx + s * 2.6 * dy},${y2 - 3.6 * dy - s * 2.6 * dx}`;
            return [svg('line', { x1, y1, x2, y2 }), svg('polyline', { points: `${back(1)} ${x2},${y2} ${back(-1)}` })];
        };
        const came = (x1, y1, x2, y2) => svg('line', { class: 'came', x1, y1, x2, y2 });
        const word = (cx, cy) => svg('circle', { class: 'word', cx, cy, r: 2.2 });
        const parts = {
            inPattern: [...arrow(3, 8, 12, 8), ...arrow(28, 2, 19.5, 5.8), ...arrow(27, 15, 19.3, 10.6), word(16, 8)],
            inFixed: [...arrow(4, 4.5, 20.5, 4.5), ...arrow(4, 11.5, 20.5, 11.5), word(25, 4.5), word(25, 11.5)],
            outPattern: [...arrow(12, 8, 3, 8), ...arrow(19.5, 5.8, 28, 2), ...arrow(19.3, 10.6, 27, 15), word(16, 8)],
            outFixed: [...arrow(11.5, 4.5, 28, 4.5), ...arrow(11.5, 11.5, 28, 11.5), word(7, 4.5), word(7, 11.5)],
            back: [came(3, 5, 19, 5), ...arrow(19, 11, 4, 11), word(24, 8)],
            through: [came(2, 8, 12, 8), ...arrow(20, 8, 30, 8), word(16, 8)]
        }[kind];
        const pic = svg('svg', { class: 'whip-icon', viewBox: '0 0 32 16', role: 'img', 'aria-label': name });
        pic.append(...parts);
        return pic;
    }

    // Whip: where the words go, which way they whip in and out, how far and fast, the motion blur,
    // letter spacing, glow and underline; and words moved by hand (the preview, Resolve's viewer).
    function whipSettings(L) {
        const w = L.whip;
        const set = (patch) => setLook({ whip: Object.assign({}, look().whip, patch) });
        const live = (key) => (v) => livePreview({ whip: Object.assign({}, look().whip, { [key]: v }) });
        const moved = S.data.captions.some((c) => c.words.some((x) => x.at || x.scale || x.dir));
        // [value, icon, name, what it does]: the name and what it does show on hover.
        const mode = ([v, icon, name, what]) => [v, whipIcon(icon, name), false, `${name}: ${what}`];
        return [
            resetSection(t('whip.title'), [], { key: 'whip', keys: WHIP_KEYS }),
            h('div', { class: 'row' }, h('span', { class: 'lbl' }, t('whip.in')),
                seg([['pattern', 'inPattern', t('whip.byPattern'), t('whip.byPatternTitle')], ['fixed', 'inFixed', t('whip.fixed'), t('whip.fixedTitle')]].map(mode),
                    w.inMode, (v) => set({ inMode: v }), t('whip.in'))),
            w.inMode === 'fixed' ? angleDial('whInAngle', t('whip.inAngle'), Math.round(w.inAngle), live('inAngle'), saveSettings, true) : null,
            h('div', { class: 'row' }, h('span', { class: 'lbl' }, t('whip.out')),
                seg([['pattern', 'outPattern', t('whip.byPattern'), t('whip.byPatternOutTitle')], ['fixed', 'outFixed', t('whip.fixed'), t('whip.fixedOutTitle')],
                    ['back', 'back', t('whip.back'), t('whip.backTitle')], ['through', 'through', t('whip.through'), t('whip.throughTitle')]].map(mode),
                w.outMode, (v) => set({ outMode: v }), t('whip.out'))),
            w.outMode === 'fixed' ? angleDial('whOutAngle', t('whip.outAngle'), Math.round(w.outAngle), live('outAngle'), saveSettings) : null,
            slider('whDistance', t('whip.distance'), 0, 150, 1, w.distance, live('distance'), saveSettings),
            // Unset, 3 times the distance (whip.outDistance); moved, a value of its own.
            slider('whOutDistance', t('whip.outDistance'), 0, Core.whip.OUT_MAX, 1, Math.round(Core.whip.outDistance(Core.whip.settings(w))), live('outDistance'), saveSettings),
            slider('whInFrames', t('whip.inFrames'), 1, 20, 1, w.inFrames, live('inFrames'), saveSettings),
            slider('whOutFrames', t('whip.outFrames'), 1, 20, 1, w.outFrames, live('outFrames'), saveSettings),
            slider('whOvershoot', t('whip.overshoot'), 0, 30, 1, w.overshoot, live('overshoot'), saveSettings),
            slider('whStagger', t('whip.stagger'), 0, 6, 1, w.stagger, live('stagger'), saveSettings),
            slider('whShutter', t('whip.shutter'), 0, 360, 1, w.shutter, live('shutter'), saveSettings),
            slider('whSpacing', t('whip.spacing'), -15, 30, 1, w.spacing, live('spacing'), saveSettings),
            h('div', { class: 'row' }, h('span', { class: 'lbl' }, t('whip.glow')),
                colorSwatches(GLOW_COLORS, w.glow, (col) => set({ glow: col }), t('whip.glow'), true, t('whip.none'))),
            h('div', { class: 'row' }, h('span', { class: 'lbl' }, t('whip.bar')),
                colorSwatches(BAR_COLORS, w.bar, (col) => set({ bar: col }), t('whip.bar'), true, t('whip.none'))),
            // Only Hierarchy marks an accent word (its longest key word).
            w.pattern === 'tiers' ? h('div', { class: 'row' }, h('span', { class: 'lbl' }, t('whip.accent')),
                colorSwatches(BAR_COLORS, w.accent, (col) => set({ accent: col }), t('whip.accent'), true, t('whip.none'))) : null,
            api.whipPositions ? [
                h('div', { class: 'pad stack', style: 'margin-top:8px' },
                    h('button', { type: 'button', class: 'btn block', disabled: !!S.busy || !S.connected, title: t('whip.fromResolveTitle') + '\n\n' + t('whip.moveHint'), onclick: whipFromResolve }, t('whip.fromResolve')),
                    moved ? h('button', { type: 'button', class: 'btn block', onclick: whipResetPlaces }, t('whip.resetMoved')) : null)
            ] : moved ? h('div', { class: 'pad', style: 'margin-top:8px' },
                h('button', { type: 'button', class: 'btn block', onclick: whipResetPlaces }, t('whip.resetMoved'))) : null
        ];
    }

    // Preset swatches plus a custom colour picker. withDefault adds a "style default" swatch (''),
    // named noneLabel instead where '' means no colour at all (Whip's glow and underline).
    function colorSwatches(colors, value, onPick, label, withDefault, noneLabel) {
        const list = withDefault ? colors : colors.filter(Boolean);
        const custom = value && !list.includes(value);
        const empty = noneLabel || t('de.styleDefault');
        return h('div', { class: 'swatches', role: 'group', 'aria-label': label },
            list.map((col) => h('button', {
                type: 'button', class: 'swatch' + (value === col ? ' on' : '') + (col ? '' : ' none'),
                style: col ? `background:${col}` : null, title: col || empty, 'aria-label': col || empty,
                'aria-pressed': String(value === col), onclick: () => onPick(col)
            })),
            h('input', {
                type: 'color', class: 'swatch-custom' + (custom ? ' on' : ''), value: /^#[0-9a-f]{6}$/i.test(value || '') ? value.toLowerCase() : '#ffffff',
                title: t('ed.customColor'), 'aria-label': t('ed.customColor'), onchange: (e) => onPick(e.target.value.toUpperCase())
            }),
            // Anywhere on screen (Resolve's viewer included): the colour input's eyedropper only
            // reaches the panel's own window.
            api.pickColor ? h('button', {
                type: 'button', class: 'swatch-pick', title: t('ed.pickScreen'), 'aria-label': t('ed.pickScreen'),
                onclick: async () => {
                    try {
                        const color = await call('pickColor', t('ed.pickHint'));
                        if (color) onPick(color);
                    } catch (e) {
                        flash(e.message, true);
                    }
                }
            }, icon('pipette', 15)) : null);
    }

    // Punctuation toggles, with "All" switching every mark on (or off when all are on).
    function stripChips(L) {
        const keys = Core.textfx.MARKS.map((m) => m.key);
        const all = keys.every((k) => L.strip[k]);
        const allChip = h('button', {
            type: 'button', class: 'chip' + (all ? ' on' : ''), 'aria-pressed': String(all), title: t('de.stripAllTitle'),
            onclick: () => setLook({ strip: Object.fromEntries(keys.map((k) => [k, !all])) })
        }, t('de.stripAll'));
        return [allChip].concat(Core.textfx.MARKS.map((m) => h('button', {
            type: 'button', class: 'chip punct' + (L.strip[m.key] ? ' on' : ''), 'aria-pressed': String(!!L.strip[m.key]),
            title: t('de.stripOne', { m: m.label }),
            onclick: () => setLook({ strip: Object.assign({}, L.strip, { [m.key]: !L.strip[m.key] }) })
        }, m.label)));
    }

    function viewDeliver() {
        ensureFamilies();
        const caps = S.data.captions;
        if (!caps.length) return h('div', { class: 'empty' }, h('strong', null, t('ed.empty')), t('ed.emptyHint'));
        if (S.tracks === undefined) {
            S.tracks = null;
            S.tracksError = null;
            setTimeout(loadTracks, 0);
        }
        if (S.pvIdx == null || S.pvIdx >= caps.length) S.pvIdx = Core.timing.worstCase(caps);
        const L = look();
        const modify = S.deliverMode === 'modify';
        const tl = timeline();
        const portrait = tl && tl.height > tl.width;

        // The preview keeps its place in the page (slot); once scrolled past, it moves into a band
        // stuck to the top of the screen, smaller, so it stays in sight while you change settings.
        const head = [
            h('div', { class: 'pad', style: 'margin:14px 0 10px' }, seg([['create', t('de.create')], ['modify', t('de.modify')]], S.deliverMode, setDeliverMode, t('de.mode'))),
            // The preview section stays at the top while the settings scroll underneath it.
            h('div', { class: 'pv-sticky' }, h('div', { class: 'pv-tools' },
                portrait
                    ? h('div', { class: 'pv-zone-pick' },
                        h('label', { title: t('de.guideTitle') },
                            h('input', { type: 'checkbox', checked: !!L.guide, onchange: (e) => {
                                if (!e.target.checked) S.renderWarn = false;
                                setLook({ guide: e.target.checked }, true);
                                syncGuide(true);
                            } }), t(L.guide ? 'de.guideShort' : 'de.guide')),
                        L.guide ? maskPick() : null)
                    : h('span'),
                h('div', { class: 'stepper' },
                    h('button', { type: 'button', class: 'icon-btn', 'aria-label': t('de.prev'), onclick: () => { S.pvIdx = Math.max(0, S.pvIdx - 1); renderScreen(); } }, '‹'),
                    h('span', { class: 'mono' }, `${S.pvIdx + 1} / ${caps.length}`),
                    h('button', { type: 'button', class: 'icon-btn', 'aria-label': t('de.next'), onclick: () => { S.pvIdx = Math.min(caps.length - 1, S.pvIdx + 1); renderScreen(); } }, '›'),
                    h('button', { type: 'button', class: 'linklike', style: 'margin-left:6px', onclick: () => { S.pvIdx = Core.timing.worstCase(caps); renderScreen(); } }, t('de.longest')))),
            S.renderWarn && L.guide ? note(t('de.guideRender'), 'err') : null,
            previewFrame(),
            // Words moved here (or taken from Resolve), or other Edit changes: only those captions.
            h('div', { id: 'edUpdate', class: 'pad', style: 'margin-top:8px' }, updateButton(true)),
            // Test and Live belong with the preview: what you see here, in Resolve's viewer.
            modify ? null : h('div', { class: 'pv-try' },
                h('button', { type: 'button', class: 'btn small', disabled: !!S.busy, onclick: testCaption, title: t('de.testTitle') }, t('de.test')),
                h('div', { title: t('de.liveTitle') }, checkbox('liveView', t('de.live'), !!S.live, (v) => toggleLive(v))))),
            proNote()
        ];

        if (modify) {
            if (!S.bin && !S.binLoading && S.connected) setTimeout(scanBin, 0);
            const here = captionsHere();
            if (here && !here.n) return h('div', null, head, note(t('de.noneToModify')));
            const styles = window.STARTER_STYLES.map((s) => [`pack:${s.id}`, animName(s.id)])
                .concat(binTemplates().map((b) => [`bin:${b.id}`, `${b.name} (${t('style.binShort')})`]));
            const ref = styleRef();
            return h('div', null, head,
                section(t('de.target'), t('de.modifyHint')),
                // No track to choose: the captions are the timeline's, wherever they sit.
                h('div', { class: 'row' }, h('span', { class: 'lbl' }, t('de.captions')),
                    trackSlot(() => h('span', null, t('de.onTimeline', { n: here.n, tracks: here.tracks })))),
                removeRow(),
                h('div', { class: 'row' }, h('label', { class: 'lbl', for: 'modStyle' }, t('de.style')),
                    select('modStyle', styles, ref.source === 'pack' ? `pack:${ref.id}` : `bin:${ref.id}`, (v) => {
                        const [src, id] = v.split(':');
                        const item = src === 'bin' ? binTemplates().find((b) => b.id === id) : null;
                        S.modStyle = src === 'pack' ? { source: 'pack', id } : { source: 'bin', id, name: item ? item.name : '' };
                        renderScreen();
                    })),
                lookControls(),
                resetSection(t('ed.emph'), ['emphOn', 'emphColor', 'emphSize']),
                checkbox('emphOn', t('de.recolor'), L.emphOn, (v) => setLook({ emphOn: v })),
                L.emphOn ? h('div', { class: 'row' }, h('span', { class: 'lbl' }, t('ed.color')),
                    h('div', { class: 'swatches' }, EMPH_COLORS.map((col) => h('button', {
                        type: 'button', class: 'swatch' + (L.emphColor === col ? ' on' : ''), style: `background:${col}`,
                        'aria-label': col, 'aria-pressed': String(L.emphColor === col), onclick: () => setLook({ emphColor: col })
                    })))) : null,
                L.emphOn ? h('div', { class: 'row' }, h('span', { class: 'lbl' }, t('ed.size')),
                    seg([[1, '100%'], [1.15, '115%'], [1.3, '130%']], L.emphSize, (v) => setLook({ emphSize: v }), t('ed.size'))) : null);
        }

        scheduleLive();
        return h('div', null, head,
            lastDeliveryRow(),
            lookControls([
            section(t('de.placement')),
            h('div', { class: 'row' }, h('label', { class: 'lbl', for: 'track' }, t('de.track')),
                trackSlot(() => select('track', trackOptions(), deliverTrack(), (v) => setDeliverTrack(v === 'new' ? 'new' : Number(v))))),
            resetSection(t('de.timing'), ['fillGaps', 'maxGap', 'minFrames']),
            checkbox('fillGaps', t('de.fillGaps'), L.fillGaps, (v) => setLook({ fillGaps: v }), [
                h('input', { type: 'number', class: 'field small', min: '0', max: '120', value: String(L.maxGap), 'aria-label': t('de.fillGapsFrames'), onchange: (e) => setLook({ maxGap: Math.max(0, Number(e.target.value) || 0) }) }),
                h('span', null, t('de.frames'))]),
            h('div', { class: 'check' }, h('label', { for: 'minFrames' }, t('de.minDur')),
                h('input', { id: 'minFrames', type: 'number', class: 'field small', min: '1', max: '120', value: String(L.minFrames), onchange: (e) => setLook({ minFrames: Math.max(1, Number(e.target.value) || 1) }) }),
                h('span', null, t('de.frames'))),
            resetSection(t('de.finish'), ['clipColor']),
            h('div', { class: 'row' }, h('label', { class: 'lbl', for: 'clipColor' }, t('de.clipColor')),
                select('clipColor', CLIP_COLORS.map((c) => [c, c ? t('color.' + c) : t('de.noColor')]), L.clipColor, (v) => setLook({ clipColor: v })))
            ]));
    }

    function startProgress(total) {
        S.busy = { since: Date.now() };
        S.progress = { done: 0, total };
        S.message = null;
        renderScreen();
        renderFooter();
    }

    function endProgress() {
        S.busy = null;
        S.progress = null;
        renderScreen();
        renderFooter();
    }

    // Captions to send, and nothing else under way: the button clicked may be the last timeline's,
    // still on screen while this one's data loads.
    const ready = () => !S.busy && !S.loadingData && S.data.captions.length > 0;

    // Captions Resolve placed again before it stopped or failed (resolve.js job): new clips in the
    // place of those we knew, which Update and Undo find by id.
    function followSwaps(swapped) {
        if (!Array.isArray(swapped) || !swapped.length) return;
        const to = new Map(swapped);
        const follow = (ids) => ids.map((id) => to.get(id) || id);
        const d = S.data.delivered;
        if (d && Array.isArray(d.ids)) d.ids = follow(d.ids);
        if (Array.isArray(S.data.testIds)) S.data.testIds = follow(S.data.testIds);
        saveData();
    }

    // Warns once about caption fonts this computer doesn't have; a second click goes ahead.
    async function fontsOk() {
        if (S.settings.fontCheck === false || !api.fonts) return true;
        const need = Core.fonts.needed(S.data.captions, { starter: styleRef().source === 'pack', font: look().font });
        let missing;
        if (Array.isArray(S.families)) {
            // Exact family names, as Fusion lists them.
            missing = need.filter((f) => !installed(f));
        } else {
            // Families not read: registry display names ("Montserrat ExtraBold") are close enough.
            try {
                missing = Core.fonts.missing(need, await call('fonts'));
            } catch (e) {
                return true;
            }
        }
        const key = missing.join('|');
        if (!missing.length || S.fontsWarned === key) return true;
        S.fontsWarned = key;
        flash(fontsMessage('de.fontMissing', missing), true);
        return false;
    }

    // Resolve 21.2 shows the Inspector controls of a comp imported in this session (every caption
    // Deliver and Modify write) only once the project is closed and opened again (crash lab,
    // 2026-12-03; 21.1 showed them at once). Said after each delivery, from 21.2 on.
    function inspectorNote() {
        const m = /^(\d+)\.(\d+)/.exec(String((S.ctx && S.ctx.version) || ''));
        return m && (+m[1] > 21 || (+m[1] === 21 && +m[2] >= 2)) ? ' ' + t('de.reopenInspector') : '';
    }

    async function deliverNow() {
        if (!ready() || !(await fontsOk()) || !ready()) return;
        const L = look();
        const clips = finalClips();
        startProgress(clips.length);
        try {
            const res = await call('deliver', {
                captions: withDrift(S.data.captions).map(whipCaption), clips, look: compLook(), styleRef: S.settings.style, track: deliverTrack(), clipColor: L.clipColor || null, ids: deliveredIds(), timelineId: timelineId(), pro: proUses()
            });
            if (res.cancelled) {
                followSwaps(res.swapped);
                flash(t('de.cancelled'));
            } else {
                renumber(res);
                if (Array.isArray(res.testIds)) S.data.testIds = res.testIds;
                S.data.track = res.track;
                // What Undo last delivery takes back: exactly these clips (Resolve's undo can't).
                // clips: the times they went out at, so Modify existing can tell Edit's retiming
                // from clips moved by hand in Resolve (resolve.js modify).
                S.data.delivered = {
                    track: res.track, count: res.placed, at: new Date().toISOString(), style: S.settings.style,
                    ids: res.ids || [], newTrack: !!res.newTrack, replaced: res.replaced || 0, timelineId: S.key ? S.key.split('|')[1] : null, clips,
                    lens: lengths(clips), ...placedSigs(clips)
                };
                S.undoAsk = false;
                saveData();
                noteRenderCache(res);
                if (res.left) flash(t('de.leftOver', { n: res.left }), true);
                else flash(t('de.done', { n: res.placed, track: res.track }) + inspectorNote());
            }
        } catch (e) {
            followSwaps(e.vars && e.vars.swapped);
            flash(e.message, true);
        } finally {
            endProgress();
            loadTracks();
        }
    }

    // Whip captions are set to cache in the background, which needs the project's render cache on.
    // The header shows whether it is (the project's setting, read with the context, and what
    // Deliver and Modify report); while it's off, a click turns it on (User).
    function noteRenderCache(res) {
        if (!res || res.cancelled || !('renderCache' in res)) return;
        S.cacheOff = res.renderCache === 'none';
    }

    async function renderCacheOn() {
        try {
            const mode = await call('renderCacheOn');
            S.cacheOff = mode === 'none';
            flash(S.cacheOff ? t('de.cacheStillOff') : t('de.cacheTurnedOn'), S.cacheOff);
        } catch (e) {
            flash(e.message, true);
        }
        renderScreen();
    }

    // Light editing (owner, 2026-12-03): Whip captions play lighter while you edit, their motion
    // blur off (about 3× faster to render: crash lab, FUSION-NOTES), and get it back before export.
    // While it's on, every Whip caption the panel writes goes out light (compLook `light`); turning
    // it on also lightens the timeline's Whip captions already there, turning it off ("Make final")
    // gives them their blur back. For an export it goes off and on by itself (watchPage), and a render
    // that takes light captions along anyway brings a warning (main.js lightWarning).
    async function lightOn() {
        S.settings.lightEdit = true;
        saveSettings();
        S.lightAsk = null;
        // Resolve wouldn't switch any (blurSwitch): captions made light now couldn't be made final.
        if ((await switchBlur(false)) === null) {
            S.settings.lightEdit = false;
            saveSettings();
            renderScreen();
        }
    }

    async function makeFinal() {
        S.lightAsk = null;
        if (await switchBlur(true)) {
            S.settings.lightEdit = false;
            saveSettings();
            renderScreen();
        }
    }

    // From the note while a dialog of Resolve's is up: the safe-zone mask off, as unticking it, and with light
    // captions there too, those final. It waits for Resolve to close the dialog.
    async function maskOff(light) {
        S.lightAsk = null;
        S.renderWarn = false;
        setLook({ guide: false }, true);
        try {
            await call('guide', false, true, maskNet());
            if (!light) flash(t('de.maskGone'));
        } catch (e) {
            flash(e.message, true);
            return;
        }
        if (light) await makeFinal();
    }

    // Turns the timeline's Whip captions' motion blur on (final) or off (light). True if all went,
    // false if some didn't (or the panel was busy), null if Resolve refused.
    async function switchBlur(on) {
        if (S.busy) return false;
        let ok = false;
        await whileBusy(async () => {
            try {
                const res = await call('whipBlur', on, timelineId());
                ok = !res.failed && !res.cancelled;
                const text = t(on ? 'de.madeFinal' : 'de.lightDone', { n: res.changed });
                flash(res.failed ? `${text} ${t('de.blurFailed', { n: res.failed })}` : text, !!res.failed);
            } catch (e) {
                flash(e.message, true);
                ok = null;
            }
        });
        return ok;
    }

    // The panel's buttons off while fn works on the timeline.
    async function whileBusy(fn) {
        S.busy = { since: Date.now() };
        S.message = null;
        renderScreen();
        renderFooter();
        try {
            return await fn();
        } finally {
            S.busy = null;
            renderScreen();
            renderFooter();
        }
    }

    // Light editing off by itself for an export (owner, 2026-12-26). Once a second, which page Resolve
    // shows, and which timeline: on the Deliver page, the light captions of that timeline and of those
    // in the render queue get their motion blur back, light editing on or off; off that page, a
    // timeline the panel made final so goes light again (resolve.js exportReady, lightAgain). Looked at again
    // after anything the panel does to the timeline (S.busy). Resolve gives no page while it renders:
    // then nothing is touched. With a dialog of its own up it doesn't answer at all until it closes. That may
    // be Quick Export, which nothing here can get ahead of: with light captions or the safe-zone mask on the
    // timeline, a note says so meanwhile.
    let lastPage = null;
    let pageBusy = false;
    let here = {}; // what the timeline open has that shouldn't be in an export: { light, mask }
    async function watchPage() {
        if (pageBusy || !api.page) return;
        if (!S.connected || S.busy) {
            lastPage = null;
            return;
        }
        pageBusy = true;
        const silent = setTimeout(() => {
            if (!(here.light || here.mask) || S.busy || S.lightAsk) return;
            S.lightAsk = { dialog: true, light: here.light, mask: here.mask };
            renderFooter();
        }, 2000);
        try {
            const { page, timeline, light, mask } = await call('page');
            here = { light, mask };
            clearTimeout(silent);
            if (S.lightAsk && S.lightAsk.dialog) {
                S.lightAsk = null;
                renderFooter();
            }
            const now = `${page} ${timeline}`;
            if (!page || !timeline || now === lastPage || S.busy) return;
            if (page === 'deliver') {
                const res = await quietSwitch(() => call('exportReady', lightEditing()));
                if (res.rendering) return;
                S.lightAsk = res.failed ? { n: res.failed } : null;
                if (res.failed && api.attention) api.attention();
                if (res.changed) flash(t(lightEditing() ? 'de.autoFinal' : 'de.madeFinal', { n: res.changed }));
                else renderFooter();
            } else if (lightEditing()) {
                const res = await quietSwitch(() => call('lightAgain', timeline));
                if (res.rendering) return;
                if (res.changed) flash(t('de.lightDone', { n: res.changed }));
            }
            lastPage = now;
        } catch (e) {
            // The next tick tries again; connection problems show in the header.
        } finally {
            clearTimeout(silent);
            pageBusy = false;
        }
    }

    // The buttons go off only if it takes a moment: most times there's nothing to switch.
    async function quietSwitch(fn) {
        const work = fn();
        const quick = await Promise.race([work.then(() => true, () => true), new Promise((r) => setTimeout(r, 250))]);
        return quick || S.busy ? work : whileBusy(() => work);
    }

    // The last delivery on this timeline, with Undo (asks first, in place).
    function lastDeliveryRow() {
        const d = S.data.delivered;
        if (!d || !d.ids || !d.ids.length) return null;
        let time = '';
        try {
            time = new Date(d.at).toLocaleTimeString(S.settings.language === 'es' ? 'es' : 'en', { hour: '2-digit', minute: '2-digit' });
        } catch (e) {
            // no time then
        }
        if (!S.undoAsk) {
            return h('div', { class: 'row' },
                h('span', { class: 'lbl', style: 'flex:1;width:auto' }, t('de.lastDelivery', { n: d.ids.length, track: d.track, time })),
                h('button', { type: 'button', class: 'btn small', title: t('de.undoDeliveryTitle'), disabled: !!S.busy, onclick: () => {
                    S.undoAsk = true;
                    renderScreen();
                } }, t('de.undoDelivery')));
        }
        return h('div', { class: 'pad stack', style: 'margin-bottom:8px' },
            note(t('de.undoAsk', { n: d.ids.length, track: d.track }) + (d.replaced ? ' ' + t('de.undoReplaced', { n: d.replaced }) : '')),
            h('div', { style: 'display:flex;gap:8px' },
                h('button', { type: 'button', class: 'btn danger', disabled: !!S.busy, onclick: undoDelivery }, t('de.undoYes')),
                h('button', { type: 'button', class: 'btn', onclick: () => {
                    S.undoAsk = false;
                    renderScreen();
                } }, t('de.cancel'))));
    }

    async function undoDelivery() {
        const d = S.data.delivered;
        S.undoAsk = false;
        S.busy = { since: Date.now() };
        renderFooter();
        try {
            const res = await call('undoDelivery', { track: d.track, ids: d.ids, newTrack: d.newTrack, timelineId: d.timelineId });
            delete S.data.delivered;
            renumber(res);
            saveData();
            flash(t(res.trackRemoved ? 'de.undoneTrack' : 'de.undone', { n: res.removed, track: d.track }));
        } catch (e) {
            // Gone already (deleted by hand): nothing left to take back.
            if (e.message === t('err.undoGone')) {
                delete S.data.delivered;
                saveData();
            }
            flash(e.message, true);
        } finally {
            S.busy = null;
            renderScreen();
            renderFooter();
            loadTracks();
        }
    }

    // Deliver's Apply on Modify existing, and Edit's Update when the list no longer matches the
    // timeline's captions clip for clip. Those are found on whichever tracks they sit (by the
    // delivered ids where known): no track to choose.
    async function modifyNow() {
        if (!ready() || !(await fontsOk()) || !ready()) return;
        startProgress(S.data.captions.length);
        const ids = deliveredIds();
        const d = ids ? S.data.delivered : null;
        const clips = finalClips();
        try {
            const res = await call('modify', {
                captions: withDrift(S.data.captions).map(whipCaption), clips, look: compLook(), styleRef: styleRef(),
                sent: d ? d.clips || null : null, ids, clipColor: look().clipColor || null, timelineId: timelineId(), pro: proUses()
            });
            noteRenderCache(res);
            renumber(res);
            if (!res.cancelled) {
                // What the list now matches on the track (and, replaced, which clips Undo takes back).
                if (res.replaced) {
                    S.data.delivered = {
                        track: res.track, count: res.updated, at: new Date().toISOString(), style: S.settings.style,
                        ids: res.ids || [], newTrack: !!res.newTrack, replaced: res.before || 0, timelineId: S.key ? S.key.split('|')[1] : null, clips,
                        lens: lengths(clips), ...placedSigs(clips)
                    };
                } else if (d) {
                    // Each caption is now built for its clip as it sits (stretched by hand or not).
                    Object.assign(d, { clips, lens: lengths(Array.isArray(res.placed) ? res.placed : clips) }, placedSigs(clips));
                    // Whip captions placed afresh where they were (resolve.js freshClips): new ids.
                    if (Array.isArray(res.ids)) d.ids = res.ids;
                }
                saveData();
            } else followSwaps(res.swapped);
            if (res.left) flash(t('de.leftOver', { n: res.left }), true);
            else flash(res.cancelled ? t(res.kept ? 'de.cancelled' : 'de.cancelledModify')
                : (res.replaced ? t('de.replacedModify', { n: res.updated, was: res.before, track: res.track }) : t('de.updated', { n: res.updated })) + inspectorNote());
        } catch (e) {
            followSwaps(e.vars && e.vars.swapped);
            flash(e.message, true);
        } finally {
            endProgress();
            // Replaced captions change the counts, and the timeline may have changed under the panel
            // (a track deleted, captions removed by hand): the screen and the button follow it.
            loadTracks();
        }
    }

    // ------------------------------------------------------------ Edit → Update

    // What each caption was placed with, short (FNV-1a): its words and clip, and the look as a whole.
    // Edit's Update compares them with the list now to find the captions changed since.
    function sig(text) {
        let x = 0x811c9dc5;
        for (let i = 0; i < text.length; i++) x = Math.imul(x ^ text.charCodeAt(i), 0x01000193);
        return (x >>> 0).toString(36);
    }

    function lookSig() {
        // Light editing is switched on the timeline as a whole (switchBlur), not a change to send.
        return sig(JSON.stringify([styleRef(), Object.assign({}, compLook(), { light: undefined, cache: undefined }), look().hook || null, hasCounters() ? [look().count, S.settings.language] : null]));
    }

    function placedSigs(clips) {
        return { lookSig: lookSig(), sigs: S.data.captions.map((c, i) => sig(JSON.stringify([c, clips[i]]))) };
    }

    // The captions to update, wherever they sit: { idx } (those that changed), { all } (another
    // count, or another look: Modify existing does it), or null.
    function editChanges() {
        const d = S.data.delivered;
        if (!d || !Array.isArray(d.sigs) || !S.data.captions.length) return null;
        if (d.timelineId && S.key && S.key.split('|')[1] !== d.timelineId) return null;
        // Still on the timeline: by id where that's known (on any track), else by the track list.
        const where = placedTimesNow();
        const here = captionsHere();
        if (where ? !where.some(Boolean) : here && !here.n) return null;
        const now = placedSigs(finalClips());
        if (now.sigs.length !== d.sigs.length || now.lookSig !== d.lookSig) return { all: true };
        const idx = [];
        const placed = where && where.length === S.data.captions.length ? where : null;
        const lens = builtLens(d);
        now.sigs.forEach((s, i) => {
            // Also a clip stretched or trimmed by hand since its caption was built (timing.refit).
            const p = placed && placed[i];
            if (s !== d.sigs[i] || (p && lens[i] != null && p.end - p.start !== lens[i])) idx.push(i);
        });
        return idx.length ? { idx } : null;
    }

    function lengths(clips) {
        return clips.map((c) => (c ? c.end - c.start : null));
    }

    // The length each delivered caption's animation was built for (deliveries before 0.2.27: its clip).
    function builtLens(d) {
        return Array.isArray(d.lens) ? d.lens : lengths(d.clips || []);
    }

    // Where the delivered clips sit in Resolve now ({ track, start, end } or null, by caption), read
    // by id on any track: a caption moved up a track and stretched by hand is still found.
    // True when that made them another track's (delivered.track follows them).
    async function loadPlaced() {
        const d = S.data.delivered;
        if (!d || !Array.isArray(d.ids) || !d.ids.length || !S.connected || (d.timelineId && S.key && S.key.split('|')[1] !== d.timelineId)) {
            S.placed = null;
            return false;
        }
        try {
            S.placed = { ids: d.ids.join('|'), times: await call('placedTimes', d.ids) };
        } catch (e) {
            S.placed = null;
            return false;
        }
        // The captions' track is where most of them are now: deleting a track below renumbers it
        // (owner, 2026-12-04: delivered to V5, his captions then on V2 and one stretched on V3, and
        // no Update button, the panel still looking on V5).
        const count = new Map();
        for (const p of S.placed.times) if (p) count.set(p.track, (count.get(p.track) || 0) + 1);
        let track = d.track;
        for (const [k, n] of count) if (n > (count.get(track) || 0)) track = k;
        if (track === d.track) return false;
        d.track = track;
        saveData();
        return true;
    }

    // The tracks the delivered clips are on now, "2,4" (to see one moved to another).
    function placedTracks() {
        const times = placedTimesNow();
        return times ? [...new Set(times.filter(Boolean).map((p) => p.track))].sort((a, b) => a - b).join(',') : '';
    }

    // S.placed's times while they're for the delivered clips.
    function placedTimesNow() {
        const d = S.data.delivered;
        const p = S.placed;
        return d && p && Array.isArray(d.ids) && p.ids === d.ids.join('|') ? p.times : null;
    }

    // The same while the list still has as many captions (one time per caption).
    function placedNow() {
        const times = placedTimesNow();
        return times && times.length === S.data.captions.length ? times : null;
    }

    // The button beside Undo/Redo, while there's something to update.
    // block: Deliver's, under the preview, saying what it does.
    function updateButton(block) {
        const ch = editChanges();
        if (!ch) return null;
        const n = ch.all ? S.data.captions.length : ch.idx.length;
        if (block) {
            return h('button', {
                type: 'button', class: 'btn block primary', disabled: !!S.busy || !S.connected,
                title: ch.all ? t('ed.updateAllTitle') : t('ed.updateTitle', { n }),
                onclick: updateNow
            }, ch.all ? t('de.updateAll') : [t('de.updateSome', { n }), proMark()]);
        }
        return h('button', {
            type: 'button', class: 'btn small primary', disabled: !!S.busy || !S.connected,
            title: ch.all ? t('ed.updateAllTitle') : t('ed.updateTitle', { n }),
            onclick: updateNow
        }, ch.all ? t('ed.updateAll') : [t('ed.update', { n }), proMark()]);
    }

    // Spelling changes don't redraw the screen (the field keeps its focus): the button alone follows.
    function refreshUpdate() {
        const slot = $('edUpdate');
        if (slot) slot.replaceChildren(...[updateButton(S.screen === 'deliver')].filter(Boolean));
    }

    async function updateNow() {
        const ch = editChanges();
        if (!ch) return;
        const needs = proNeeds({ update: !ch.all });
        if (needs.length) {
            flash(needs[0] === 'update' ? t('pro.updateNote') : t('pro.needs', { what: proNames(needs) }), true);
            return;
        }
        if (ch.all) return modifyNow();
        const was = S.data;
        if (!(await fontsOk()) || !ready() || S.data !== was) return;
        const d = S.data.delivered;
        const clips = finalClips();
        const caps = withDrift(S.data.captions);
        const changes = ch.idx.map((i) => ({ index: i, caption: whipCaption(caps[i], i), clip: clips[i] }));
        startProgress(changes.length);
        let fallback = false;
        try {
            const res = await call('update', { changes, sent: d.clips || null, ids: d.ids || null, look: compLook(), styleRef: styleRef(), clipColor: look().clipColor || null, timelineId: timelineId(), pro: proUses({ update: true }) });
            if (res.fallback) fallback = true;
            else {
                noteRenderCache(res);
                renumber(res);
                // Retimed captions are new clips: Undo last delivery takes those back now.
                for (const [was, now] of res.swapped || []) {
                    const k = (d.ids || []).indexOf(was);
                    if (k >= 0) d.ids[k] = now;
                }
                // What each updated caption is built for now: its clip as it sits, or Edit's new time.
                const lens = builtLens(d).slice();
                for (const [i, p] of res.placed || []) lens[i] = p.end - p.start;
                d.lens = lens;
                // Stopped: the captions left keep the times they went out at, and still show as changed.
                if (!res.cancelled) Object.assign(d, { clips }, placedSigs(clips));
                saveData();
                flash((res.cancelled ? t('de.cancelledModify') : t('ed.updated', { n: res.updated })) + inspectorNote());
            }
        } catch (e) {
            followSwaps(e.vars && e.vars.swapped);
            flash(e.message, true);
        } finally {
            endProgress();
            if (!fallback) loadTracks();
        }
        // The timeline's captions no longer match the list clip for clip (clips deleted or added in
        // Resolve, or something in the way of a retimed caption): the whole list goes, as Modify
        // existing does.
        if (fallback) await modifyNow();
    }

    // Modify existing → Remove: the timeline's captions off, on every track (asks first, in place).
    function removeRow() {
        const here = captionsHere();
        if (!here || !here.n) return null;
        if (!S.removeAsk) {
            return h('div', { class: 'row' }, h('span', { class: 'lbl' }),
                h('button', { type: 'button', class: 'btn small', title: t('de.removeTitle'), disabled: !!S.busy, onclick: () => {
                    S.removeAsk = true;
                    renderScreen();
                } }, t('de.remove', { n: here.n })));
        }
        return h('div', { class: 'pad stack', style: 'margin-bottom:8px' },
            note(t('de.removeAsk', { n: here.n, tracks: here.tracks })),
            h('div', { style: 'display:flex;gap:8px' },
                h('button', { type: 'button', class: 'btn danger', disabled: !!S.busy, onclick: removeNow }, t('de.removeYes')),
                h('button', { type: 'button', class: 'btn', onclick: () => {
                    S.removeAsk = false;
                    renderScreen();
                } }, t('de.cancel'))));
    }

    async function removeNow() {
        S.removeAsk = false;
        S.busy = { since: Date.now() };
        renderFooter();
        try {
            const res = await call('removeCaptions', { ids: deliveredIds(), timelineId: timelineId() });
            // Undo last delivery has nothing left to take back.
            delete S.data.delivered;
            renumber(res);
            saveData();
            flash(t(res.trackRemoved ? 'de.removedTrack' : 'de.removed', { n: res.removed }));
        } catch (e) {
            flash(e.message, true);
        } finally {
            S.busy = null;
            renderScreen();
            renderFooter();
            loadTracks();
        }
    }

    function deliverFooter(caps) {
        if (S.progress) {
            const { done, total } = S.progress;
            const pct = total ? Math.round((done / total) * 100) : 0;
            return {
                msg: null,
                actions: [
                    h('div', { class: 'progress', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': String(total), 'aria-valuenow': String(done) },
                        h('div', { class: 'track' }, h('div', { class: 'fill', style: `width:${pct}%` })),
                        h('span', null, t('de.placing', { done, total }))),
                    h('button', { type: 'button', class: 'btn ghost', onclick: () => call('cancel') }, t('de.cancel'))
                ]
            };
        }
        if (S.deliverMode === 'modify') {
            // With no captions on the timeline (a copied timeline, captions deleted) the way on is
            // New captions, not a dead Apply.
            const here = captionsHere();
            if (here && !here.n) {
                return { msg: '', actions: [primary(t('de.toCreate'), () => setDeliverMode('create'), !!S.busy)] };
            }
            if (proNeeds().length) return { msg: t('pro.needs', { what: proNames(proNeeds()) }), actions: [primary(t('pro.see'), () => go('settings'))] };
            return {
                msg: here ? t('de.onTimeline', { n: here.n, tracks: here.tracks }) : '',
                actions: [primary(t('de.apply', { n: caps }), () => modifyNow(), !caps || !here || !!S.busy)]
            };
        }
        if (proNeeds().length) return { msg: t('pro.needs', { what: proNames(proNeeds()) }), actions: [primary(t('pro.see'), () => go('settings'))] };
        const track = deliverTrack();
        // One set of captions per timeline: new ones take the place of those there (resolve.js deliver).
        const here = captionsHere();
        return {
            msg: here && here.n ? t('de.replacesSet', { n: here.n }) : t('tr.captions', { n: caps }),
            actions: [primary(track === 'new' ? t('de.addNew', { n: caps }) : t('de.addTo', { n: caps, track }), deliverNow, !caps || !!S.busy)]
        };
    }

    async function testCaption() {
        if (!ready() || !(await fontsOk()) || !ready() || !S.data.captions[S.pvIdx]) return;
        const track = deliverTrack();
        const i = S.pvIdx;
        S.busy = { since: Date.now() };
        renderFooter();
        try {
            const res = await call('deliverTest', { caption: whipCaption(withDrift([S.data.captions[i]])[0], i), clip: finalClips()[i], look: compLook(), styleRef: S.settings.style, track, timelineId: timelineId() });
            tested(res);
            if (track === 'new') useMadeTrack(res.track);
            else loadTracks();
            flash(t('de.tested', { n: i + 1, track: res.track }));
        } catch (e) {
            flash(e.message, true);
        } finally {
            S.busy = null;
            renderScreen();
            renderFooter();
        }
    }

    // Live in viewer: the caption at Resolve's playhead follows the look. Every Deliver redraw asks
    // for an update; it goes out 0.4 s after the last one, only if something it shows changed
    // (liveKey), and never two at once. Off whenever the panel opens.
    let liveTimer = null;
    let liveBusy = false;
    let liveKey = null;

    async function toggleLive(on) {
        if (on && !(await fontsOk())) {
            renderScreen();
            return;
        }
        S.live = on;
        liveKey = null;
        if (on) {
            flash(t('de.liveOn'));
            scheduleLive(0);
        } else {
            clearTimeout(liveTimer);
            flash(t('de.liveOff'));
        }
    }

    function scheduleLive(delay) {
        if (!S.live) return;
        clearTimeout(liveTimer);
        liveTimer = setTimeout(runLive, delay == null ? 400 : delay);
    }

    async function runLive() {
        if (!S.live || S.screen !== 'deliver' || S.deliverMode === 'modify' || !S.data.captions.length || !S.connected) return;
        if (liveBusy || S.busy) {
            scheduleLive();
            return;
        }
        const i = Math.min(S.pvIdx || 0, S.data.captions.length - 1);
        const track = deliverTrack();
        const opts = { caption: whipCaption(withDrift([S.data.captions[i]])[0], i), clip: finalClips()[i], look: compLook(), styleRef: S.settings.style, track, timelineId: timelineId() };
        const key = JSON.stringify(opts);
        if (key === liveKey) return;
        liveBusy = true;
        try {
            const res = await call('deliverTest', opts);
            if (timelineId() !== opts.timelineId) return; // the panel went to another timeline
            liveKey = key;
            tested(res);
            if (track === 'new' || res.tidied) {
                // Later updates go to the track it made (or the same one, renumbered), not a new one each time.
                useMadeTrack(res.track);
                liveKey = null;
            }
        } catch (e) {
            // Something Resolve won't do (clips at the playhead, a template gone): stop, and say why.
            S.live = false;
            flash(e.message, true);
            if (S.screen === 'deliver') renderScreen();
        } finally {
            liveBusy = false;
        }
    }

    // ------------------------------------------------------------ Settings, presets

    function presetList() {
        if (S.presets === undefined) {
            S.presets = null;
            setTimeout(async () => {
                try {
                    S.presets = await call('presets');
                    // Your saved presets from before 0.2.3: same one-time conversion as the settings.
                    const migrated = S.presets.map((p) => {
                        const rules = Core.presets.migrateRules(p.rules);
                        return rules === p.rules ? p : Object.assign({}, p, { rules });
                    });
                    if (migrated.some((p, i) => p !== S.presets[i])) savePresetList(migrated);
                } catch (e) {
                    S.presets = [];
                    flash(e.message, true);
                }
                if (S.screen === 'style' || S.screen === 'deliver') renderScreen();
            }, 0);
        }
        return S.presets || [];
    }

    function savePresetList(list) {
        S.presets = list;
        call('savePresets', list).catch((e) => flash(e.message, true));
    }

    // Applied in place, so code holding the look object keeps writing to the live settings.
    // A preset's fonts that aren't on this computer fall back to the style default (caption font)
    // or the caption's own font (brush), with a warning; a style the family lacks goes back to auto.
    async function applyPreset(p) {
        markLook();
        ensureFamilies();
        if (S.families === null && api.fontFamilies) {
            try {
                S.families = (await call('fontFamilies')) || null;
            } catch (e) {
                S.families = null;
            }
        }
        const next = Core.presets.apply(S.settings, p);
        const wasBrush = Object.assign({}, brush());
        const dropped = [];
        for (const part of [next.look, next.brush, next.look.hook]) {
            if (!part || !part.font) continue;
            if (!installed(part.font)) {
                dropped.push(part.font);
                part.font = '';
                part.fontStyle = '';
            } else if (part.fontStyle && stylesOf(part.font) && !stylesOf(part.font).includes(part.fontStyle)) {
                part.fontStyle = '';
            }
        }
        const L = look();
        for (const k of Object.keys(L)) delete L[k];
        Object.assign(L, next.look);
        Object.assign(S.settings, { style: next.style, rules: next.rules, brush: next.brush });
        // The preset the Style screen shows as chosen; picking a template clears it.
        S.settings.preset = presetKey(p);
        const regrouped = fitCaptions(wasBrush);
        saveSettings();
        renderScreen();
        flash(dropped.length ? fontsMessage('se.appliedNoFonts', [...new Set(dropped)], { name: presetName(p) })
            : regrouped ? t('se.appliedRegrouped', { name: presetName(p), n: S.data.captions.length }) : t('se.applied', { name: presetName(p) }), dropped.length > 0);
    }

    // The captions already made follow the preset just applied: grouped again by its phrase rules
    // when those change (one word at a time, two lines…; corrections, emphasis and pruned words
    // stay), with the words painted by the old brush in the new one. One undo step, in Edit and in
    // Deliver. Before, four-word captions met a one-word preset's size and ran off the frame.
    // Returns whether they were grouped again.
    function fitCaptions(wasBrush) {
        const was = S.data.captions;
        if (!was.length) return false;
        const E = Core.edit;
        const rules = S.settings.rules;
        const key = (r) => JSON.stringify(['maxWords', 'maxChars', 'lines', 'sentenceBreak', 'pauseBreak', 'pauseSeconds'].map((k) => (r || {})[k]));
        const regrouped = key(S.data.rules) !== key(rules);
        let caps = regrouped ? E.regroup(was, rules, fps()) : was;
        caps = E.rebrush(caps, wasBrush, brush());
        if (brush().figures) caps = E.paintFigures(caps, brush());
        if (caps === was) return false;
        const last = lookHist.past.length - 1;
        if (typeof lookHist.past[last] === 'string') lookHist.past[last] = { look: lookHist.past[last], captions: was, when: caps };
        groupedBy.set(was, S.data.rules);
        groupedBy.set(caps, Object.assign({}, rules));
        const edited = S.data.edited;
        if (regrouped) {
            S.sel = -1;
            S.playIdx = -1;
            S.pvIdx = null;
        }
        commit(caps);
        S.data.edited = edited; // grouping isn't an edit of the user's to warn about
        return regrouped;
    }

    // Saves everything as it is now as a preset of yours (Deliver's Look). A name you have replaces it.
    function savePresetRow() {
        const list = presetList();
        const cur = currentPreset();
        const exists = (name) => list.some((p) => p.name.toLocaleLowerCase() === name.toLocaleLowerCase());
        const nameInput = h('input', {
            id: 'presetName', type: 'text', class: 'field', maxlength: '60', value: S.presetName != null ? S.presetName : cur && !cur.builtin ? cur.name : '',
            placeholder: t('se.presetName'), 'aria-label': t('se.presetName'),
            oninput: (e) => {
                S.presetName = e.target.value;
                update();
            },
            onkeydown: (e) => {
                if (e.key === 'Enter' && !saveBtn.disabled) save();
            }
        });
        const saveBtn = h('button', { type: 'button', class: 'btn small primary', onclick: () => save() });
        const update = () => {
            const name = Core.presets.cleanName(nameInput.value);
            saveBtn.disabled = !name;
            saveBtn.textContent = name && exists(name) ? t('se.presetReplace') : t('se.presetSave');
        };
        const save = () => {
            const name = Core.presets.cleanName(nameInput.value);
            if (!name) return;
            // Your own looks are never limited; a Pro one kept under your name would just be that look.
            if (proNeeds().includes('preset')) {
                flash(t('pro.saveLook', { name: presetName(cur) }), true);
                return;
            }
            savePresetList(Core.presets.upsert(list, Core.presets.capture(S.settings, name)));
            S.presetName = null;
            S.savingPreset = false;
            S.settings.preset = 'mine:' + name;
            saveSettings();
            renderScreen();
            flash(t('se.presetSaved', { name }));
        };
        update();
        return h('div', { class: 'save-row' }, nameInput, saveBtn);
    }

    // Import a preset or a pack, export yours as one file.
    function presetTools(list) {
        return h('div', { class: 'pad', style: 'margin-top:10px;display:flex;flex-wrap:wrap;gap:8px' },
            h('button', {
                type: 'button', class: 'btn small', onclick: async () => {
                    try {
                        const got = await call('importPreset');
                        if (!got) return;
                        if (got.pack) {
                            // A pack: its presets go in together; a newer edition replaces the old one's.
                            savePresetList(Core.presets.addPack(list, got.presets));
                            renderScreen();
                            flash(t('se.importedPack', { n: got.presets.length, pack: got.pack.name }) + (got.skipped ? ' ' + t('se.packSkipped', { n: got.skipped }) : ''));
                            return;
                        }
                        const p = got.presets[0];
                        const named = Object.assign({}, p, { name: Core.presets.freeName(list, p.name) });
                        savePresetList(Core.presets.upsert(list, named));
                        renderScreen();
                        flash(t('se.imported', { name: named.name }));
                    } catch (e) {
                        flash(e.message, true);
                    }
                }
            }, icon('upload', 14), ' ', t('se.import')),
            h('button', {
                type: 'button', class: 'btn small', disabled: !list.length, title: t('se.exportPackTitle'), onclick: async () => {
                    try {
                        const saved = await call('exportPack', list);
                        if (saved) flash(t('ed.exported', { path: saved }));
                    } catch (e) {
                        flash(e.message, true);
                    }
                }
            }, icon('download', 14), ' ', t('se.exportPack')));
    }

    // ------------------------------------------------------------ free and Pro (core/plan.js)

    // 'pro' until licenses exist (docs/LICENSING.md): the bridge then sends this machine's.
    function plan() {
        const L = S.appInfo && S.appInfo.license;
        return L && L.plan === 'free' ? 'free' : 'pro';
    }

    // In the free version: a mark on what's Pro, and one that also takes you to it.
    function proMark() {
        return plan() === 'free' ? h('span', { class: 'pro-tag' }, 'PRO') : null;
    }

    function proTag() {
        return plan() === 'free' ? h('button', { type: 'button', class: 'pro-tag', title: t('pro.unlock'), 'aria-label': t('pro.unlock'), onclick: () => go('settings') }, 'PRO') : null;
    }

    // The Pro features the captions as set up now use, in either version.
    function proUses(opts) {
        return Core.plan.needs(S.settings, Object.assign({ style: styleRef(), counters: styleRef().source === 'pack' && ownCounters() }, opts));
    }

    // The same in the free version, where they ask for Pro; else none.
    function proNeeds(opts) {
        return plan() === 'free' ? proUses(opts) : [];
    }

    // "Business and Hook are Pro": what of this setup needs it.
    function proNames(needs) {
        const cur = currentPreset();
        return needs.map((n) => (n === 'preset' && cur ? presetName(cur) : t('pro.' + n))).join(' + ');
    }

    // On Deliver, before anything is placed: what's Pro here, and that trying it is free.
    function proNote() {
        const needs = proNeeds();
        return needs.length ? note([proMark(), ' ', t('pro.note', { what: proNames(needs) }), ' ', h('button', { type: 'button', class: 'linklike', onclick: () => go('settings') }, t('pro.see'))]) : null;
    }

    // What the bridge says of the license now. S.lic: { busy, key, error, seats }, the key being pasted.
    function setLicense(license) {
        S.appInfo.license = license;
        S.lic = null;
        render();
        if (license.lost) flash(t('pro.off', { why: t('err.' + license.lost) }), true);
    }

    async function activateLicense(key) {
        S.lic = { busy: true, key };
        renderScreen();
        try {
            setLicense(await call('licenseActivate', key));
            flash(t('pro.done'));
        } catch (e) {
            S.lic = { key, error: e.message, seats: !!(e.vars && e.vars.n) };
            if (S.screen === 'settings') renderScreen();
        }
    }

    // While it isn't permanent the license is looked at again, by itself or `asked`.
    async function checkLicense(asked) {
        const had = S.appInfo.license;
        if (asked) {
            S.lic = { busy: true };
            renderScreen();
        }
        try {
            const now = await call('licenseCheck', asked);
            // By itself, the screen is redrawn only for a change: a key may be half pasted.
            if (asked || now.lost || now.state !== had.state) setLicense(now);
            else S.appInfo.license = now;
        } catch (e) {
            if (!asked) return;
            S.lic = { error: e.message };
            if (S.screen === 'settings') renderScreen();
        }
    }

    // Settings: which version this is, and the key that makes it Pro.
    function viewPlan() {
        const L = S.appInfo.license;
        if (!L) return null;
        const s = S.lic || {};
        const box = (title, ...rest) => h('div', { id: 'planBox' }, section(title), rest);
        const busy = () => h('div', { class: 'pad' }, h('div', { class: 'busy' }, h('span', { class: 'spinner' }), h('span', null, t('pro.checking'))));
        const open = (what) => call('openPro', what).catch((e) => flash(e.message, true));
        const error = s.error ? note(s.error, 'err') : null;
        const about = L.state === 'free' ? null
            : h('p', { class: 'hint', id: 'licInfo' }, t('pro.license', { edition: t('pro.' + L.edition), n: L.seats, key: L.key }), L.until === null ? null : tip(t('pro.privacy')));
        if (L.state === 'pro-connect') {
            return box(t('pro.proTitle'), note(t('pro.connectText')), about, error,
                s.busy ? busy() : h('div', { class: 'pad', style: 'margin-top:8px' }, h('button', { type: 'button', class: 'btn primary', onclick: () => checkLicense(true) }, t('pro.check'))));
        }
        if (L.plan === 'pro') return box(t('pro.proTitle'), h('p', { class: 'hint' }, t('pro.proText')), about);
        const btn = h('button', { type: 'button', class: 'btn primary', id: 'licGo', disabled: !(s.key || '').trim(), onclick: () => activateLicense(input.value) }, t('pro.activate'));
        const input = h('input', {
            class: 'field', id: 'licKey', value: s.key || '', placeholder: t('pro.keyPaste'), 'aria-label': t('pro.key'), autocomplete: 'off', spellcheck: 'false',
            oninput: () => {
                S.lic = { key: input.value };
                btn.disabled = !input.value.trim();
            },
            onkeydown: (e) => {
                if (e.key === 'Enter' && !btn.disabled) activateLicense(input.value);
            }
        });
        return box(t('pro.freeTitle'), h('p', { class: 'hint' }, t('pro.freeText', { n: Core.builtins.BUILTINS.length })),
            s.busy ? busy() : h('div', { class: 'pad lic-row' }, input, btn, tip(t('pro.privacy'))),
            error,
            h('div', { class: 'pad', style: 'margin-top:8px;display:flex;gap:8px' },
                h('button', { type: 'button', class: 'btn', onclick: () => open('page') }, t('pro.buy')),
                s.seats ? h('button', { type: 'button', class: 'btn', onclick: () => open('mail') }, t('pro.write', { mail: S.appInfo.mail })) : null));
    }

    // Updates: check GitHub for a newer release, install it next to this version (it runs the
    // next time the panel opens), uninstall. S.upd: { state, info, done, error, ask }.
    async function loadUpdateState() {
        if (!api.updateState) return;
        try {
            S.updState = await call('updateState');
        } catch (e) {
            S.updState = null;
        }
        if (S.screen === 'settings') renderScreen();
    }

    async function checkForUpdate(quiet) {
        S.upd = Object.assign({}, S.upd, { state: 'checking', error: null });
        if (!quiet) renderScreen();
        try {
            const info = await call('checkUpdate');
            S.upd = { state: 'checked', info };
            if (quiet && info.newer) flash(t('up.availableFlash', { v: info.latest }));
        } catch (e) {
            S.upd = { state: 'checked', error: quiet ? null : e.message };
        }
        renderHeader();
        if (S.screen === 'settings') renderScreen();
    }

    async function installUpdate() {
        S.upd = Object.assign({}, S.upd, { state: 'installing', error: null });
        renderScreen();
        try {
            S.upd = { state: 'done', done: await call('installUpdate') };
            await loadUpdateState();
        } catch (e) {
            S.upd = Object.assign({}, S.upd, { state: 'checked', error: e.message });
        }
        renderHeader();
        renderScreen();
    }

    function viewUpdates() {
        if (S.updState === undefined) {
            S.updState = null;
            setTimeout(loadUpdateState, 0);
        }
        const st = S.updState;
        const u = S.upd || {};
        const installed = !!(st && st.installed);
        const lang = S.settings.language === 'es' ? 'es' : 'en';
        const busy = u.state === 'checking' || u.state === 'installing';
        const out = [section(t('up.title')),
            h('p', { class: 'hint', style: 'margin:0 14px 8px' }, t('up.version', { v: (st && st.version) || S.appInfo.version || '' }))];
        if (st && !installed) out.push(h('p', { class: 'hint', style: 'margin:0 14px 8px' }, t('up.dev')));
        const pending = u.state === 'done' ? u.done.version : st && st.pending;
        if (pending) out.push(note(t('up.ready', { v: pending })));
        if (u.state === 'done' && u.done.fonts && u.done.fonts.length) out.push(note(t('up.fonts', { fonts: window.i18n.list(u.done.fonts) })));
        if (u.error) out.push(note(u.error, 'err'));
        if (u.state === 'checked' && u.info) {
            if (u.info.newer) {
                const notes = u.info.notes ? u.info.notes[lang] || u.info.notes.en : '';
                out.push(h('div', { class: 'pad stack', id: 'updAvail' },
                    h('strong', null, t('up.available', { v: u.info.latest })),
                    notes ? h('p', { class: 'hint', style: 'margin:0' }, notes) : null,
                    h('button', { type: 'button', class: 'btn primary block', disabled: !installed, onclick: installUpdate }, t('up.install', { v: u.info.latest }))));
            } else if (!pending) {
                out.push(h('p', { class: 'hint', style: 'margin:0 14px 8px' }, t('up.latest')));
            }
        }
        out.push(h('div', { class: 'pad' }, busy
            ? h('div', { class: 'busy' }, h('span', { class: 'spinner' }), h('span', null, u.state === 'installing' ? t('up.installing') : t('up.check')))
            : h('button', { type: 'button', class: 'btn', onclick: () => checkForUpdate(false) }, t('up.check'))));
        out.push(checkbox('updAuto', t('up.auto'), S.settings.updateCheck !== false, (v) => {
            S.settings.updateCheck = v;
            saveSettings();
        }, tip(t('up.autoHint'))));
        if (installed) {
            out.push(h('div', { class: 'pad', style: 'margin-top:6px' }, u.ask
                ? h('div', { class: 'stack' },
                    note(t('up.uninstallAsk')),
                    h('div', { style: 'display:flex;gap:8px' },
                        h('button', { type: 'button', class: 'btn danger', onclick: async () => {
                            try {
                                await call('uninstall');
                                S.upd = Object.assign({}, u, { ask: false });
                                flash(t('up.uninstalling'));
                            } catch (e) {
                                S.upd = Object.assign({}, u, { ask: false, error: e.message });
                                renderScreen();
                            }
                        } }, t('up.uninstallYes')),
                        h('button', { type: 'button', class: 'btn', onclick: () => {
                            S.upd = Object.assign({}, u, { ask: false });
                            renderScreen();
                        } }, t('de.cancel'))))
                : h('button', { type: 'button', class: 'btn', onclick: () => {
                    S.upd = Object.assign({}, u, { ask: true });
                    renderScreen();
                } }, t('up.uninstall'))));
        }
        return out;
    }

    function viewSettings() {
        return h('div', null,
            viewPlan(),
            section(t('se.panel')),
            h('div', { class: 'row' }, h('span', { class: 'lbl' }, t('se.language')),
                seg([['en', 'English'], ['es', 'Español']], S.settings.language === 'es' ? 'es' : 'en', (v) => {
                    S.settings.language = v;
                    window.i18n.setLanguage(v);
                    saveSettings();
                    render();
                }, t('se.language'))),
            checkbox('fontCheck', t('se.fontCheck'), S.settings.fontCheck !== false, (v) => {
                S.settings.fontCheck = v;
                saveSettings();
            }),
            checkbox('dedupe', t('se.dedupe'), S.settings.dedupeTemplates !== false, (v) => {
                S.settings.dedupeTemplates = v;
                saveSettings();
            }),
            checkbox('spellCheck', t('se.spellCheck'), S.settings.spellCheck !== false, (v) => {
                S.settings.spellCheck = v;
                saveSettings();
            }),
            section(t('se.guide'), t('se.guideHint')),
            h('div', { class: 'pad' }, h('button', { type: 'button', class: 'btn', onclick: () => call('openGuide').catch((e) => flash(e.message, true)) }, t('se.guide'))),
            section(t('se.data')),
            h('div', { class: 'pad' }, h('code', { style: 'font-family:var(--mono);font-size:11.5px;color:#c4c4cc;word-break:break-all' }, S.appInfo.dataDir || '')),
            h('div', { class: 'pad', style: 'margin-top:10px' }, h('button', { type: 'button', class: 'btn', onclick: () => call('openLogs') }, t('se.logs'))),
            viewUpdates(),
            section(t('se.aboutTitle')),
            h('p', { class: 'hint', style: 'margin:0 14px' }, t('se.about', { v: S.appInfo.version })));
    }

    // ------------------------------------------------------------ start

    async function init() {
        try {
            S.settings = await call('settings');
        } catch (e) {
            S.settings = { language: 'en', style: { source: 'pack', id: 'highlight' }, rules: Object.assign({}, Core.phrases.DEFAULT_RULES) };
        }
        window.i18n.setLanguage(S.settings.language);
        // The first time the panel opens it starts on a finished look, not a bare style.
        if (!S.settings.look && !S.settings.preset) {
            const first = Core.builtins.BUILTINS.find((p) => p.id === 'caja-karaoke');
            S.settings = Object.assign(Core.presets.apply(S.settings, first), { preset: first.id });
            saveSettings();
        }
        // Saved phrase rules from before 0.2.3: max words becomes per line (presets.migrateRules).
        const rules = Core.presets.migrateRules(S.settings.rules);
        if (rules && rules !== S.settings.rules) {
            S.settings.rules = rules;
            saveSettings();
        }
        try {
            S.appInfo = await call('appInfo');
        } catch (e) {
            // Optional.
        }
        // A license still in its refund window is checked again (core/license.js says when).
        const lic = S.appInfo.license;
        if (lic && lic.state !== 'free' && lic.until !== null) setTimeout(() => checkLicense(false), 4000);
        // On unless turned off in Settings → Updates (owner, 2026-11-28: it was opt-in until 0.2.16).
        if (S.settings.updateCheck !== false && api.checkUpdate) setTimeout(() => checkForUpdate(true), 3000);
        // If Windows still draws its own title bar (overlay unsupported), don't repeat logo and name.
        const wco = navigator.windowControlsOverlay;
        if (!api.isMock && !(wco && wco.visible)) document.body.classList.add('native-titlebar');
        $('connBtn').addEventListener('click', () => refresh(false));
        // Deliver's sticky preview gets its shadow once settings scroll under it.
        $('screen').addEventListener('scroll', () => $('screen').classList.toggle('scrolled', $('screen').scrollTop > 0), { passive: true });
        $('pinBtn').addEventListener('click', () => {
            S.settings.onTop = S.settings.onTop === false;
            saveSettings();
            if (api.setOnTop) call('setOnTop', S.settings.onTop).catch(() => {});
            renderHeader();
        });
        window.addEventListener('focus', () => {
            refresh(true);
            // Back from Resolve, where a caption may have been stretched or trimmed by hand.
            if (S.screen === 'edit' || S.screen === 'deliver') {
                const tracks = placedTracks();
                loadPlaced().then((moved) => {
                    // One moved to another track: on Deliver the track list follows (its count of the
                    // timeline's captions).
                    if (S.screen === 'deliver' && placedTracks() !== tracks) loadTracks();
                    else if (moved) afterPointer(renderScreen);
                    else refreshUpdate();
                });
            }
        });
        document.addEventListener('keydown', (e) => {
            if (!e.ctrlKey || (S.screen !== 'edit' && S.screen !== 'deliver')) return;
            const tg = e.target;
            const typing = /^(SELECT|TEXTAREA)$/.test(tg.tagName) || (tg.tagName === 'INPUT' && !/^(range|checkbox|radio|button|color)$/.test(tg.type));
            if (typing) return;
            const key = e.key.toLowerCase();
            const deliver = S.screen === 'deliver';
            if (key === 'z' && !e.shiftKey) (deliver ? lookUndo : undo)();
            else if (key === 'y' || (key === 'z' && e.shiftKey)) (deliver ? lookRedo : redo)();
            else return;
            e.preventDefault();
        });
        setInterval(pollPlayhead, 300);
        setInterval(pollPlaced, 500);
        setInterval(watchPage, 1000);
        // Another timeline opened while the panel was busy with this one.
        setInterval(() => {
            if (S.stale && !S.busy) refresh(true);
        }, 400);
        window.addEventListener('beforeunload', saveDataNow);
        if (api.onRender) {
            api.onRender((p) => {
                if (p.state === 'light') {
                    S.lightAsk = { n: p.light, rendered: true };
                    renderFooter();
                }
                if (p.state !== 'start') return;
                if (p.guide) {
                    S.renderWarn = true;
                    if (S.screen === 'deliver') renderScreen();
                }
                if (p.guide) flash(t('de.guideRenderShort'), true);
            });
        }
        if (api.onProgress) {
            api.onProgress((p) => {
                if (!S.progress) return;
                S.progress = p;
                renderFooter();
            });
        }
        render();
        await refresh(false);
    }

    init();
})();
