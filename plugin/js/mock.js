// Stand-in for the Resolve bridge when the panel is opened in a plain browser (development only).
// Inside Resolve, preload.js defines window.cap first and this file does nothing.
(function (root) {
    if (root.cap) return;
    const ok = (data) => Promise.resolve({ ok: true, data });
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    // A light Whip delivery: motion blur held back for export (resolve.js writeComps).
    const lightOf = (look) => !!(look && look.style === 'whip' && look.light && look.whip && look.whip.shutter > 0);
    // ?tour=en|es: the walkthrough (tour/) drives this panel. Its own saved state, demo speech in
    // that language, every bundled font "installed" and loaded as web fonts.
    const tour = (/[?&]tour=(en|es)\b/.exec(root.location ? root.location.search : '') || [])[1] || null;
    const prefix = tour ? 'cap-tour:' : 'cap-mock:';
    // ?plan=free|pro: the panel as each version shows it (none: as before licenses), with a made-up
    // Gumroad to activate it (below). ?missing=Anton:
    // without that font, to see the warning.
    const query = root.location ? new URLSearchParams(root.location.search) : new Map();
    const missing = query.get('missing') || '';
    const bundled = () => Object.entries(root.CapCore.builtins.fonts()).map(([family, styles]) => ({ family, styles })).filter((f) => f.family !== missing);
    if (root.document) {
        const link = root.document.createElement('link');
        link.rel = 'stylesheet';
        link.href = '../tour/fonts.css';
        root.document.head.appendChild(link);
    }
    const store = {
        get: (k, d) => {
            try {
                // Anything but an object or a list is dropped, as store.js does.
                const v = JSON.parse(localStorage.getItem(prefix + k));
                return v && typeof v === 'object' ? v : d;
            } catch (e) {
                return d;
            }
        },
        set: (k, v) => {
            try {
                localStorage.setItem(prefix + k, JSON.stringify(v));
            } catch (e) {
                // Preview only.
            }
        }
    };
    const context = {
        product: 'DaVinci Resolve Studio (mock)',
        version: '21.2.0.0006',
        project: { name: 'cap-o-matic test', id: 'mock-project' },
        timeline: {
            name: tour ? 'Interview' : 'Timeline 1', id: 'mock-timeline', fps: 30, dropFrame: false, start: 108000, end: 108932, width: 1080, height: 1920,
            markIn: null, markOut: null,
            video: [{ index: 1, name: 'Video 1', enabled: true, items: 1 }],
            audio: [{ index: 1, name: 'Dialogue', enabled: true, items: 1 }, { index: 2, name: 'Music', enabled: true, items: 1 }],
            subtitle: [{ index: 1, name: 'Subtitle 1', enabled: true, items: 3 }]
        }
    };
    async function fixtureWords() {
        if (tour) {
            const demo = await (await fetch(`../tour/words-${tour}.json`)).json();
            return { source: 'resolve', language: demo.language, words: demo.words };
        }
        const res = await fetch('../tests/fixtures/resolve-transcription-es.json');
        const data = await res.json();
        return { source: 'resolve', language: data.language, words: root.CapCore.transcript.fromResolve(data, 30) };
    }
    // The made-up Gumroad. The key's end says what it is: ...1 is good, ...2 is on all its computers,
    // ...3 was refunded, ...4 is a Studio one, anything else isn't a key; for example
    // AAAAAAAA-AAAAAAAA-AAAAAAAA-00000001. From the console: __mockOffline = true, no connection;
    // __mockDays = 40, that many days later; localStorage.removeItem('cap-mock:license') starts over.
    const now = () => Date.now() + (root.__mockDays || 0) * 86400000;
    const gumroad = async (key, count) => {
        await wait(700);
        if (root.__mockOffline) throw new Error('offline');
        const kind = (/0000000([1-4])$/.exec(key) || [])[1];
        if (!kind) return { status: 404, body: { success: false } };
        const sales = store.get('gumroad', {});
        const sale = sales[key] || { uses: kind === '2' ? 2 : 0, at: Date.now() };
        if (count) sale.uses++;
        store.set('gumroad', Object.assign(sales, { [key]: sale }));
        return { status: 200, body: { success: true, uses: sale.uses, purchase: { sale_timestamp: new Date(sale.at).toISOString(), refunded: kind === '3' || !!root.__mockRefund, variants: kind === '4' ? '(Studio)' : '' } } };
    };
    const license = query.get('plan') ? root.CapCore.license.create({
        ask: gumroad, now, ids: async () => ['browser'], save: (d) => store.set('license', d),
        load: () => store.get('license', query.get('plan') === 'pro' ? { key: 'AAAAAAAA-AAAAAAAA-AAAAAAAA-00000001', edition: 'personal', seats: 2, install: 'browser', sold: 0, until: null } : null)
    }) : null;
    const licensed = (promise) => promise.then((data) => ({ ok: true, data }), (e) => ({ ok: false, error: e.message, code: e.code, vars: e.vars }));
    root.cap = {
        isMock: true,
        context: () => wait(250).then(() => ({ ok: true, data: Object.assign({}, context, { project: context.project && Object.assign({}, context.project, { renderCache: root.__mockRenderCache || 'none' }) }) })),
        transcribe: async () => {
            await wait(tour ? 1400 : 2500);
            return { ok: true, data: await fixtureWords() };
        },
        existingTranscription: () => ok(null),
        readSubtitles: () => ok({
            source: 'subtitle', language: null,
            words: root.CapCore.transcript.fromCues([
                { start: 108011, end: 108126, text: 'No hay palabras para describir esta casa' },
                { start: 108126, end: 108196, text: 'un cuarto de manzana en Vicente López.' }
            ])
        }),
        // "Brand Caption Bold" is in the bin twice, as after importing the same template again.
        scanBin: () => wait(300).then(() => ({ ok: true, data: { found: true, items: [
            { name: 'Text+', id: 'a', key: 'Text+|00:00:05:00|1920x1080' },
            { name: 'Brand Caption Bold', id: 'b', key: 'Brand Caption Bold|00:00:05:00|1080x1920' },
            { name: 'Brand Caption Bold', id: 'c', key: 'Brand Caption Bold|00:00:05:00|1080x1920' }
        ] } })),
        settings: () => ok(store.get('settings', {
            language: tour || 'en', style: { source: 'pack', id: 'highlight' },
            rules: { maxWords: 4, maxChars: 28, lines: 1, sentenceBreak: true, pauseBreak: true, pauseSeconds: 0.4 }
        })),
        saveSettings: (s) => ok(store.set('settings', s)),
        fonts: () => ok(['Arial Regular', 'Georgia Regular'].concat(bundled().flatMap((f) => f.styles.map((x) => `${f.family} ${x}`)))),
        fontFamilies: () => ok(bundled().concat(tour ? [] : [
            { family: 'Arial', styles: ['Regular', 'Italic', 'Bold', 'Bold Italic', 'Black'] },
            { family: 'Georgia', styles: ['Regular', 'Italic', 'Bold', 'Bold Italic'] },
            { family: 'Segoe UI', styles: ['Light', 'Regular', 'Semibold', 'Bold', 'Black'] }
        ]).sort((a, b) => a.family.localeCompare(b.family))),
        fontsNoBlank: (faces) => ok(faces.filter(([family]) => ['Lilita One', 'Titan One'].includes(family))),
        presets: () => ok(store.get('presets', [])),
        savePresets: (list) => ok(store.set('presets', list)),
        exportPreset: (p) => {
            root.__mockPresetExport = root.CapCore.presets.stringify(p);
            return ok(`Documents\\${p.name}.json`);
        },
        exportPack: (list) => {
            root.__mockPackExport = root.CapCore.presets.stringify(root.CapCore.presets.makePack('My presets', list));
            return ok('Documents\\My presets.json');
        },
        // Imports whatever __mockPresetFile holds (text: a preset or a pack), or a sample preset.
        importPreset: () => {
            try {
                const text = root.__mockPresetFile || JSON.stringify({ kind: 'cap-o-matic/preset', version: 1, name: 'Sample import', style: { source: 'pack', id: 'ribbon' }, look: { size: 110, caseMode: 'upper' } });
                return ok(root.CapCore.presets.parseFile(text));
            } catch (e) {
                return Promise.resolve({ ok: false, error: 'That file is not a Cap-o-matic preset.', code: 'presetNotPreset' });
            }
        },
        // Other timelines of the project with saved data, for duplicated timelines (core/copies.js):
        // set `others` in the mock's storage to [{ id, name, audio, data }] to try the copy offer.
        timelineData: (p, t) => ok(t && t !== 'mock-timeline' ? ((store.get('others', []).find((o) => o.id === t) || {}).data || null) : store.get('timeline', null)),
        copySources: () => wait(200).then(() => ok({
            current: { id: 'mock-timeline', name: context.timeline.name, audio: ['1|108000|108932|interview.mov'] },
            others: store.get('others', []).map((o) => ({
                id: o.id, name: o.name, audio: o.audio, savedAt: o.savedAt || 0,
                words: o.data && o.data.transcript ? o.data.transcript.words.length : 0, captions: o.data && o.data.captions ? o.data.captions.length : 0
            }))
        })),
        saveTimelineData: (p, t, d) => ok(store.set('timeline', d)),
        // Pretends Resolve is playing: the playhead creeps forward from wherever it was set.
        playhead: () => {
            // __mockPaused = true from the console parks it (Deliver's preview follows a parked one).
            root.__mockPlayhead = (root.__mockPlayhead || 108000) + (root.__mockPaused ? 0 : 6);
            if (root.__mockPlayhead > context.timeline.end) root.__mockPlayhead = context.timeline.start;
            return ok(root.__mockPlayhead);
        },
        setPlayhead: (frame) => {
            root.__mockPlayhead = frame;
            return ok(true);
        },
        exportSrt: (text, name) => {
            root.__mockSrt = text;
            return ok(`Documents\\${name}.srt`);
        },
        // Our captions on V2, but for those __mockMoved puts elsewhere (placedTimes, below).
        captionTracks: () => {
            const moved = root.__mockMoved || {};
            const ours = { 2: 0 };
            for (let i = 0; i < (root.__mockPlaced || 0); i++) {
                const t = moved[`mock-${i}`] ? moved[`mock-${i}`].track : 2;
                ours[t] = (ours[t] || 0) + 1;
            }
            const top = Math.max(2, ...Object.keys(ours).map(Number));
            return ok(Array.from({ length: top }, (x, i) => ({ index: i + 1, name: i ? 'Cap-o-matic' : 'Video 1', ours: ours[i + 1] || 0, others: i ? 0 : 1 })));
        },
        deliver: async (opts) => {
            root.__mockCancel = false;
            const n = opts.clips.length;
            for (let i = 1; i <= n; i++) {
                if (root.__mockCancel) return { ok: true, data: { cancelled: true, track: 2 } };
                await wait(60);
                if (root.__mockProgress) root.__mockProgress({ done: i, total: n });
            }
            // One set per timeline: the captions there before are replaced (resolve.js deliver).
            const replaced = root.__mockPlaced || 0;
            root.__mockPlaced = n;
            root.__mockMoved = {};
            root.__mockLastDeliver = opts;
            // Light editing: these go out with the simple blur (resolve.js LIGHT_COMP).
            root.__mockLight = lightOf(opts.look) ? n : 0;
            const cache = opts.look && opts.look.style === 'whip' ? { renderCache: root.__mockRenderCache || 'none' } : {};
            return { ok: true, data: Object.assign({ placed: n, track: 2, ids: opts.clips.map((c, i) => `mock-${i}`), newTrack: opts.track === 'new', replaced }, cache) };
        },
        // Light editing: the delivered Whip captions with the simple blur. Set __mockPage to
        // 'deliver' from the console, and back to 'edit', to see it go off for an export and return.
        whipBlur: (on) => wait(150).then(() => {
            const n = on ? root.__mockLight || 0 : root.__mockLastDeliver && root.__mockLastDeliver.look.style === 'whip' ? root.__mockPlaced || 0 : 0;
            root.__mockLight = on ? 0 : n;
            return ok({ changed: n, failed: 0, cancelled: false });
        }),
        // __mockDialog: a window of Resolve's is open for that long (ms), and it doesn't answer.
        page: () => wait(root.__mockDialog || 0).then(() => ok({ page: root.__mockPage || 'edit', timeline: 'mock', light: !!root.__mockLight, mask: !!root.__mockGuide })),
        exportReady: (giveBack) => wait(300).then(() => {
            const n = root.__mockLight || 0;
            root.__mockLight = 0;
            if (n && giveBack) root.__mockBack = n;
            return ok({ changed: n, failed: 0, rendering: false });
        }),
        lightAgain: () => wait(root.__mockBack ? 300 : 5).then(() => {
            const n = root.__mockBack || 0;
            if (n) root.__mockLight = n;
            root.__mockBack = 0;
            return ok({ changed: n, failed: 0 });
        }),
        attention: () => ok(true),
        // The project's render cache (Whip captions cache with it on): starts off, as in the crash lab.
        renderCacheOn: () => wait(150).then(() => {
            root.__mockRenderCache = 'user';
            return { ok: true, data: 'user' };
        }),
        deliverTest: (opts) => wait(300).then(() => {
            root.__mockLastTest = opts;
            return { ok: true, data: { track: 2 } };
        }),
        // A Whip caption's words as Resolve reads them back (Text+ Centers), laid out as the comp
        // placed them and nudged right, as if dragged in the viewer, the first word a quarter bigger
        // (Word 1 Size) and the second coming in a quarter turn further round (Word 2 In): the last
        // test caption, or with none (or __mockAtDelivered set) the delivered caption under the playhead.
        whipPositions: () => wait(200).then(() => {
            const test = root.__mockLastTest;
            const sent = root.__mockLastDeliver;
            let c = test && test.caption;
            let L = test && test.look;
            let at = null;
            if (sent && sent.captions && (root.__mockAtDelivered || !c)) {
                const frame = root.__mockPlayhead || 0;
                const k = sent.clips.findIndex((x) => x.start <= frame && frame < x.end);
                at = k >= 0 ? k : 0;
                c = sent.captions[at];
                L = sent.look;
            }
            if (!c || !c.whip || !L || !L.whip) {
                return { ok: false, error: 'Put Resolve\'s playhead on a Whip caption (delivered, or a test one), then move its words in Resolve\'s viewer.', code: 'noWhipCaption' };
            }
            const Core = root.CapCore;
            const { width: W, height: H } = context.timeline;
            const words = c.words.map((w) => ({ text: Core.textfx.apply(w.text, L.caseMode, L.strip), emph: w.emph || null, at: w.at || null, scale: w.scale || null, dir: w.dir || null, noAccent: !!w.noAccent })).filter((w) => w.text);
            const placed = Core.whip.layout(words, { whip: L.whip, width: W, height: H, index: c.whip.index, measure: (w, i) => c.whip.metrics[i] });
            return { ok: true, data: {
                origins: placed.map((p) => {
                    const [x, y] = Core.whip.textPlus(p, W, H).center;
                    return [x + 0.03, y];
                }),
                texts: placed.map((p) => p.text),
                sizes: placed.map((p, k) => Core.whip.textPlus(p, W, H).size * (k ? 1 : 1.25)),
                angles: placed.map((p, k) => ({ in: k === 1 ? Core.whip.wrap(p.in + 90) : p.in, out: p.out })),
                ...(at === null ? {} : { track: 2, index: at, count: sent.captions.length })
            } };
        }),
        // A tiny dictionary: the demo speech plus the words a real check would offer.
        spellcheck: (texts, lang, userWords) => {
            const base = 'fuimos 25657\nalquilamos 577\nalquilaremos 162\nalquilarlos 90\nwatching 73700\ncaptions 1057';
            const dict = root.CapCore.spell.dictionary(base + '\n' + texts.map((x) => root.CapCore.spell.parts(x).core.toLowerCase() + ' 1000').filter((x) => !/fuiimos|alquilarmos|watchng/.test(x)).join('\n'));
            return ok(root.CapCore.spell.check(texts.map((text) => ({ text })), dict, { lang, userWords }));
        },
        undoDelivery: (opts) => wait(300).then(() => {
            root.__mockPlaced = 0;
            return ok({ removed: opts.ids.length, missing: 0, trackRemoved: !!opts.newTrack });
        }),
        // Removes the timeline's captions, on every track (Modify existing → Remove).
        removeCaptions: () => wait(300).then(() => {
            const n = root.__mockPlaced || 0;
            if (!n) return { ok: false, error: 'There are no Cap-o-matic captions on this timeline.', code: 'noCaptions' };
            root.__mockPlaced = 0;
            root.__mockLight = 0;
            root.__mockMoved = {};
            return ok({ removed: n, trackRemoved: false });
        }),
        // In place when the list still matches the placed captions (resolve.js modify), else replaced.
        modify: async (opts) => {
            const n = opts.captions.length;
            const sent = root.__mockLastDeliver;
            const same = sent && sent.clips.length === n && sent.clips.every((c, i) => c.start === opts.clips[i].start && c.end === opts.clips[i].end);
            for (let i = 1; i <= n; i++) {
                await wait(30);
                if (root.__mockProgress) root.__mockProgress({ done: i, total: n });
            }
            const cache = opts.look && opts.look.style === 'whip' ? { renderCache: root.__mockRenderCache || 'none' } : {};
            root.__mockLight = lightOf(opts.look) ? n : 0;
            if (same) return { ok: true, data: Object.assign({ updated: n }, cache) };
            const before = root.__mockPlaced || 0;
            root.__mockPlaced = n;
            root.__mockLastDeliver = opts;
            root.__mockMoved = {};
            return { ok: true, data: Object.assign({ updated: n, replaced: true, before, ids: opts.clips.map((c, i) => `mock-m${i}`), track: 2 }, cache) };
        },
        finishLeft: () => ok(root.__mockLeft || null),
        rememberTests: (ids) => ok((ids || []).length),
        // Where the delivered clips sit (resolve.js placedTimes): as placed, unless the console says
        // one was moved and stretched by hand, e.g. __mockMoved = { 'mock-3': { track: 3, start: 400, end: 460 } }.
        placedTimes: (ids) => {
            const sent = root.__mockLastDeliver;
            const moved = root.__mockMoved || {};
            return ok((ids || []).map((id, i) => moved[id] || (sent && sent.clips[i] ? { track: 2, start: sent.clips[i].start, end: sent.clips[i].end } : null)));
        },
        // Edit → Update: only the changed captions (resolve.js update); retimed ones get new ids.
        update: async (opts) => {
            const n = opts.changes.length;
            for (let i = 1; i <= n; i++) {
                await wait(60);
                if (root.__mockProgress) root.__mockProgress({ done: i, total: n });
            }
            const sent = opts.sent || [];
            const swapped = opts.changes.filter((c) => sent[c.index] && (sent[c.index].start !== c.clip.start || sent[c.index].end !== c.clip.end))
                .map((c) => [`mock-${c.index}`, `mock-u${c.index}-${Date.now()}`]);
            const moved = root.__mockMoved || {};
            const placed = opts.changes.map((c) => {
                const m = moved[(opts.ids || [])[c.index]];
                const retimed = swapped.some((x) => x[0] === `mock-${c.index}`);
                return [c.index, m && !retimed ? m : { track: m ? m.track : 2, start: c.clip.start, end: c.clip.end }];
            });
            const cache = opts.look && opts.look.style === 'whip' ? { renderCache: root.__mockRenderCache || 'none' } : {};
            return ok(Object.assign({ updated: n, swapped, placed, cancelled: false }, cache));
        },
        // A made-up room, in the timeline's shape.
        snapshot: () => wait(80).then(() => {
            root.__mockShots = (root.__mockShots || 0) + 1;
            const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 90 160" preserveAspectRatio="xMidYMid slice"><rect width="90" height="160" fill="#cbbfae"/><rect y="105" width="90" height="55" fill="#8a6a4c"/><rect x="12" y="25" width="38" height="50" fill="#e9f3f8"/><rect x="8" y="88" width="62" height="32" rx="5" fill="#5f7484"/></svg>';
            return ok({ url: 'data:image/svg+xml,' + encodeURIComponent(svg), captions: false });
        }),
        // __mockRender({ state: 'start', guide: true }) from the console shows the render warning.
        guide: (want) => {
            root.__mockGuide = !!want;
            return ok({ shown: !!want });
        },
        onRender: (cb) => {
            root.__mockRender = cb;
        },
        setOnTop: () => ok(true),
        cancel: () => {
            root.__mockCancel = true;
            return ok(true);
        },
        onProgress: (cb) => {
            root.__mockProgress = cb;
        },
        openLogs: () => ok(true),
        openGuide: () => ok(true),
        // The browser's own EyeDropper stands in for the panel's screen picker (src/picker.js).
        pickColor: async () => {
            if (!root.EyeDropper) return ok(null);
            try {
                return ok((await new root.EyeDropper().open()).sRGBHex.toUpperCase());
            } catch (e) {
                return ok(null);
            }
        },
        // The tour stages two real releases (0.2.30 installed, 0.2.31 offered, with its notes made short).
        appInfo: async () => ok(Object.assign({ version: tour ? '0.2.30' : '0.1.0', dataDir: '%APPDATA%\\Cap-o-matic' },
            license ? { license: await license.state(), mail: 'help@example.com' } : null)),
        licenseActivate: (key) => licensed(license.activate(key)),
        licenseCheck: (asked) => licensed(license.check(asked)),
        openPro: () => ok(true),
        // Updates as an installed copy sees them; 0.2.0 is "available".
        updateState: () => ok({ version: tour ? '0.2.30' : '0.1.0', installed: true, pending: root.__mockPending || null, uninstalling: false }),
        checkUpdate: () => wait(600).then(() => ok({ current: tour ? '0.2.30' : '0.1.0', latest: tour ? '0.2.31' : '0.2.0', newer: !root.__mockPending, date: tour ? '2026-12-26' : '2026-10-14',
            notes: tour
                ? { en: 'Whip captions keep a light blur while you edit and play smoothly. The video comes out with the full one.',
                    es: 'Los subtítulos Whip llevan un desenfoque liviano mientras editás y se reproducen fluidos. El video sale con el completo.' }
                : { en: '12 built-in presets with their fonts, updates from the panel.', es: '12 presets incluidos con sus fuentes, actualizaciones desde el panel.' } })),
        installUpdate: () => wait(1200).then(() => {
            root.__mockPending = '0.2.0';
            return ok({ version: '0.2.0', fonts: ['Anton Regular'] });
        }),
        uninstall: () => ok(true)
    };
})(this);
