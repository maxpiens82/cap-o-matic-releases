// Caption edits. Every function takes the caption list and returns a new one (the input is never
// mutated), so the panel can keep earlier lists for undo. Unchanged edits return the same list.
(function (root, factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory(require('./phrases'), require('./count'));
    else (root.CapCore = root.CapCore || {}).edit = factory(root.CapCore.phrases, root.CapCore.count);
})(this, function (phrases, count) {
    'use strict';

    function replaceAt(caps, ci, ...items) {
        return caps.slice(0, ci).concat(items, caps.slice(ci + 1));
    }

    function lineBreakFor(words, rules) {
        return rules && rules.lines === 2 ? phrases.bestLineBreak(words, rules.maxChars, rules.maxWords) : null;
    }

    // Splits caption ci so word wi starts a new caption. Pruned words go with the half they were
    // spoken in.
    function split(caps, ci, wi) {
        const c = caps[ci];
        if (!c || wi <= 0 || wi >= c.words.length) return caps;
        const lb = c.lineBreak;
        const at = c.words[wi].start;
        const a = Object.assign({}, c, { words: c.words.slice(0, wi), lineBreak: lb != null && lb < wi ? lb : null, nudgeEnd: 0 });
        const b = Object.assign({}, c, { words: c.words.slice(wi), lineBreak: lb != null && lb > wi ? lb - wi : null, nudgeStart: 0 });
        if (c.pruned) {
            a.pruned = c.pruned.filter((w) => w.start < at);
            b.pruned = c.pruned.filter((w) => w.start >= at);
        }
        return replaceAt(caps, ci, a, b);
    }

    // Joins caption ci with the one after it.
    function merge(caps, ci, rules) {
        const a = caps[ci];
        const b = caps[ci + 1];
        if (!a || !b) return caps;
        const words = inOrder(a.words.concat(b.words));
        const joined = { words, lineBreak: lineBreakFor(words, rules), nudgeStart: a.nudgeStart || 0, nudgeEnd: b.nudgeEnd || 0 };
        const pruned = (a.pruned || []).concat(b.pruned || []);
        if (pruned.length) joined.pruned = pruned;
        return caps.slice(0, ci).concat([joined], caps.slice(ci + 2));
    }

    // ------------------------------------------------------------ pruning
    // A pruned word leaves its caption's words (so nothing that shows or delivers captions sees it)
    // for the caption's `pruned` list, sorted by start, where it can be kept again. regroup then
    // builds the captions afresh from the words that are left.

    const byStart = (a, b) => a.start - b.start;

    // A caption's kept and pruned words in spoken order: [{ word, kept, index }] (index into words
    // or pruned).
    function prunedView(c) {
        return c.words.map((word, index) => ({ word, kept: true, index }))
            .concat((c.pruned || []).map((word, index) => ({ word, kept: false, index })))
            .sort((x, y) => byStart(x.word, y.word));
    }

    function prunedCount(caps) {
        return caps.reduce((n, c) => n + (c.pruned ? c.pruned.length : 0), 0);
    }

    // Prunes word wi of caption ci. When it was the caption's last kept word, the caption goes and
    // its pruned words join the caption before it (or after it, for the first).
    function prune(caps, ci, wi, rules) {
        const c = caps[ci];
        const w = c && c.words[wi];
        if (!w) return caps;
        const pruned = (c.pruned || []).concat([w]).sort(byStart);
        const words = c.words.filter((x, k) => k !== wi);
        if (words.length) {
            const lineBreak = c.lineBreak == null ? null : lineBreakFor(words, rules);
            return replaceAt(caps, ci, Object.assign({}, c, { words, pruned, lineBreak }));
        }
        const to = ci > 0 ? ci - 1 : ci + 1;
        const host = caps[to];
        if (!host) return caps;
        const moved = Object.assign({}, host, { pruned: (host.pruned || []).concat(pruned).sort(byStart) });
        const out = caps.slice();
        out[to] = moved;
        out.splice(ci, 1);
        return out;
    }

    // Keeps pruned word pi of caption ci again, back among its caption's words in spoken order.
    function unprune(caps, ci, pi, rules) {
        const c = caps[ci];
        const w = c && c.pruned && c.pruned[pi];
        if (!w) return caps;
        const words = c.words.concat([w]).sort(byStart);
        const pruned = c.pruned.filter((x, k) => k !== pi);
        const next = Object.assign({}, c, { words, lineBreak: c.lineBreak == null ? null : lineBreakFor(words, rules) });
        if (pruned.length) next.pruned = pruned;
        else delete next.pruned;
        return replaceAt(caps, ci, next);
    }

    // Every pruned word kept again, in place.
    function unpruneAll(caps, rules) {
        if (!prunedCount(caps)) return caps;
        return caps.map((c) => {
            if (!c.pruned || !c.pruned.length) return c;
            const words = c.words.concat(c.pruned).sort(byStart);
            const next = Object.assign({}, c, { words, lineBreak: c.lineBreak == null ? null : lineBreakFor(words, rules) });
            delete next.pruned;
            return next;
        });
    }

    // The captions built afresh by the phrase rules from the words that are kept, which keep their
    // spelling and emphasis (groups, line breaks and nudges are the rules' again). A pruned word
    // counts as speech, so the time it took isn't read as a pause, and a sentence it ends still
    // ends there; it stays with the caption it was spoken in or after.
    function regroup(caps, rules, fps) {
        // The closing call to action stays as it is, last.
        const ctas = caps.filter((c) => c.cta);
        if (ctas.length) return regroup(caps.filter((c) => !c.cta), rules, fps).concat(ctas);
        // Every word in spoken order, a word Resolve stretched cut back (phrases.trimStretched; kept
        // and pruned together, so a pruned word between two kept ones isn't taken for a gap).
        const all = [];
        for (const c of caps) {
            for (const w of c.words) all.push({ w, kept: true });
            for (const w of c.pruned || []) all.push({ w, kept: false });
        }
        all.sort((a, b) => byStart(a.w, b.w));
        const trimmed = inOrder(phrases.trimStretched(all.map((x) => x.w), fps));
        const kept = [];
        const pruned = [];
        all.forEach((x, i) => (x.kept ? kept : pruned).push(trimmed[i]));
        if (!kept.length) return caps;
        // Each kept word's end stretched over the pruned words spoken before the next kept one.
        let p = 0;
        const proxies = kept.map((w, i) => {
            const nextStart = i + 1 < kept.length ? kept[i + 1].start : Infinity;
            let end = w.end;
            let sentenceEnd = false;
            while (p < pruned.length && pruned[p].start < nextStart) {
                if (pruned[p].start >= w.start) {
                    end = Math.max(end, pruned[p].end);
                    sentenceEnd = sentenceEnd || phrases.SENTENCE_END.test(pruned[p].text);
                }
                p++;
            }
            return { text: w.text, start: w.start, end, sentenceEnd };
        });
        let n = 0;
        const out = phrases.build(proxies, rules, fps).map((g) => {
            const words = kept.slice(n, n + g.words.length);
            n += g.words.length;
            return { words, lineBreak: g.lineBreak, nudgeStart: 0, nudgeEnd: 0 };
        });
        // Pruned words: with the last caption that starts at or before them (else the first).
        let k = 0;
        for (const w of pruned) {
            while (k + 1 < out.length && out[k + 1].words[0].start <= w.start) k++;
            (out[k].pruned = out[k].pruned || []).push(w);
        }
        return out;
    }

    const norm = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

    // Longest common subsequence of word texts: pairs [oldIndex, newIndex] that stay the same word.
    function anchors(oldWords, newTexts) {
        const a = oldWords.map((w) => norm(w.text));
        const b = newTexts.map(norm);
        const dp = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
        for (let i = a.length - 1; i >= 0; i--) {
            for (let j = b.length - 1; j >= 0; j--) {
                dp[i][j] = a[i] && a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
            }
        }
        const pairs = [];
        let i = 0;
        let j = 0;
        while (i < a.length && j < b.length) {
            if (a[i] && a[i] === b[j]) {
                pairs.push([i, j]);
                i++;
                j++;
            } else if (dp[i + 1][j] >= dp[i][j + 1]) i++;
            else j++;
        }
        return pairs;
    }

    // Frames a word needs to be seen coming in. Words typed where there's less room than that share
    // the time of the word before them (testers, 2026-12-25: five words typed between two said one
    // right after the other took a frame each, the last ones after the next word).
    const ROOM = 3;

    // Words never start before the one they follow.
    function inOrder(words) {
        const out = words.slice();
        for (let k = 1; k < out.length; k++) {
            const start = out[k - 1].start;
            if (out[k].start < start) out[k] = Object.assign({}, out[k], { start, end: Math.max(out[k].end, start + 1) });
        }
        return out;
    }

    // Retyped caption text. Words that survive keep their timing and emphasis; new or changed
    // words share the time between their surviving neighbours by length. Empty text deletes it.
    function setText(caps, ci, text, rules) {
        const c = caps[ci];
        if (!c) return caps;
        const texts = String(text).trim().split(/\s+/).filter(Boolean);
        if (!texts.length) return caps.slice(0, ci).concat(caps.slice(ci + 1));
        if (texts.join(' ') === c.words.map((w) => w.text).join(' ')) return caps;

        const old = c.words;
        const pairs = anchors(old, texts);
        const out = new Array(texts.length);
        for (const [i, j] of pairs) out[j] = Object.assign({}, old[i], { text: texts[j] });

        // Fill each run of unmatched new words between anchors.
        const bounds = [[-1, -1]].concat(pairs, [[old.length, texts.length]]);
        for (let k = 0; k < bounds.length - 1; k++) {
            const [oi, nj] = bounds[k];
            const [oi2, nj2] = bounds[k + 1];
            const run = texts.slice(nj + 1, nj2);
            if (!run.length) continue;
            let from = oi >= 0 ? old[oi].end : old[0].start;
            let to = oi2 < old.length ? old[oi2].start : old[old.length - 1].end;
            const replaced = old.slice(oi + 1, oi2);
            if (to - from < run.length * ROOM) {
                // No room: the word before gives its time up to share it, or the first one after.
                const total = run.reduce((n, t) => n + t.length + 1, 0);
                if (oi >= 0) {
                    const w = out[nj];
                    const own = w.text.length + 1;
                    from = Math.min(from, Math.max(w.start + 1, w.start + Math.round((to - w.start) * (own / (own + total)))));
                    out[nj] = Object.assign({}, w, { end: from });
                } else if (oi2 < old.length) {
                    const w = out[nj2];
                    const own = w.text.length + 1;
                    to = Math.max(to, Math.min(w.end - 1, from + Math.round((w.end - from) * (total / (own + total)))));
                    out[nj2] = Object.assign({}, w, { start: to });
                }
            }
            const span = Math.max(to - from, run.length);
            const total = run.reduce((n, t) => n + t.length + 1, 0);
            let acc = 0;
            run.forEach((t, r) => {
                const start = from + Math.round((acc / total) * span);
                acc += t.length + 1;
                const end = Math.max(start + 1, from + Math.round((acc / total) * span));
                const emph = replaced.length === run.length ? replaced[r].emph || null : null;
                out[nj + 1 + r] = { text: t, start, end, emph };
            });
        }
        const lineBreak = texts.length === old.length ? c.lineBreak : lineBreakFor(out, rules);
        return replaceAt(caps, ci, Object.assign({}, c, { words: inOrder(out), lineBreak }));
    }

    function sameEmph(a, b) {
        return !!a && !!b && a.color === b.color && a.size === b.size && (a.font || '') === (b.font || '');
    }

    // Spell check marks on a word: fixedFrom (the text before an automatic fix) and spell (choices
    // for a close call). Replacing a word keeps its timing and emphasis and drops the marks. Several
    // words typed for one (the transcription ran two together) share its time by length, the way
    // setText fills retyped words; a line break after the word moves with it.
    function replaceWord(caps, ci, wi, text) {
        const c = caps[ci];
        const w = c && c.words[wi];
        const texts = String(text || '').trim().split(/\s+/).filter(Boolean);
        if (!w || !texts.length) return caps;
        const span = Math.max(w.end - w.start, texts.length);
        const total = texts.reduce((n, t) => n + t.length + 1, 0);
        let acc = 0;
        const pieces = texts.map((t) => {
            const start = w.start + Math.round((acc / total) * span);
            acc += t.length + 1;
            const next = Object.assign({}, w, { text: t, start, end: Math.max(start + 1, w.start + Math.round((acc / total) * span)) });
            delete next.fixedFrom;
            delete next.spell;
            return next;
        });
        const words = inOrder(c.words.slice(0, wi).concat(pieces, c.words.slice(wi + 1)));
        const lineBreak = c.lineBreak != null && c.lineBreak > wi ? c.lineBreak + pieces.length - 1 : c.lineBreak;
        return replaceAt(caps, ci, Object.assign({}, c, { words, lineBreak }));
    }

    // Keeps the word as it is and drops its marks.
    function clearSpell(caps, ci, wi) {
        const c = caps[ci];
        const w = c && c.words[wi];
        if (!w || (w.fixedFrom == null && !w.spell)) return caps;
        const next = Object.assign({}, w);
        delete next.fixedFrom;
        delete next.spell;
        return replaceAt(caps, ci, Object.assign({}, c, { words: c.words.map((x, k) => (k === wi ? next : x)) }));
    }

    // Applies spell.check results (one per word, in caption order): fixes go in, close calls get
    // their choices. Returns { caps, fixed, unsure }.
    function applySpell(caps, results) {
        let n = 0;
        let fixed = 0;
        let unsure = 0;
        const out = caps.map((c) => Object.assign({}, c, {
            words: c.words.map((w) => {
                const r = results[n++];
                if (!r) return w;
                if (r.fix) {
                    fixed++;
                    return Object.assign({}, w, { text: r.fix.to, fixedFrom: r.fix.from });
                }
                unsure++;
                return Object.assign({}, w, { spell: r.unsure.choices });
            })
        }));
        return { caps: out, fixed, unsure };
    }

    // Paints word wi with the brush, or clears it when it already has exactly that look.
    function paint(caps, ci, wi, brush) {
        const c = caps[ci];
        if (!c || !c.words[wi]) return caps;
        const w = c.words[wi];
        const emph = sameEmph(w.emph, brush) ? null : Object.assign({}, brush);
        if (emph) delete emph.figures; // a brush setting, not part of the word's look
        const words = c.words.map((x, k) => (k === wi ? Object.assign({}, x, { emph }) : x));
        return replaceAt(caps, ci, Object.assign({}, c, { words }));
    }

    // Words painted with the old brush take the new one's look (a preset brings its own brush: a
    // yellow word would be lost on Magazine's cream card). Words painted any other way stay.
    function rebrush(caps, was, now) {
        if (!was || !now || !now.color || sameEmph(was, now)) return caps;
        let changed = false;
        const emph = { color: now.color, size: now.size || 1, font: now.font || '', fontStyle: now.fontStyle || '' };
        const out = caps.map((c) => {
            if (!c.words.some((w) => w.emph && sameEmph(w.emph, was))) return c;
            changed = true;
            return Object.assign({}, c, { words: c.words.map((w) => (w.emph && sameEmph(w.emph, was) ? Object.assign({}, w, { emph: Object.assign({}, emph) }) : w)) });
        });
        return changed ? out : caps;
    }

    // A Whip style can colour a word by itself (Hierarchy's accent, whip.accentIndex). noAccent on
    // the word takes that colour off; it stays when the word is painted and unpainted later.
    function setNoAccent(caps, ci, wi, on) {
        const c = caps[ci];
        if (!c || !c.words[wi] || !!c.words[wi].noAccent === !!on) return caps;
        const words = c.words.map((x, k) => {
            if (k !== wi) return x;
            const w = Object.assign({}, x);
            if (on) w.noAccent = true; else delete w.noAccent;
            return w;
        });
        return replaceAt(caps, ci, Object.assign({}, c, { words }));
    }

    // ------------------------------------------------------------ figures ("Dato")
    // Numbers are the hero of a real-estate reel ("Over 2 Acres", research 2026-11-28): a word with a
    // digit is a figure, and so are the currency just before it ("USD 250.000", "$ 90") and up to two
    // magnitude or unit words just after it ("250 mil dólares", "120 m²", "3 ambientes").
    const plain = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9$%²]/g, '');
    const CURRENCY = new Set(['usd', 'us$', 'u$s', 'uss', '$', 'ars', 'eur', 'euros', 'dolares', 'pesos']);
    const UNITS = new Set(['mil', 'millon', 'millones', 'k', 'm', 'm2', 'm²', 'mts', 'mt', 'metros', 'metro', 'cuadrados', 'ha', 'hectareas', 'acres', 'acre',
        'ambientes', 'ambiente', 'dormitorios', 'dormitorio', 'habitaciones', 'habitacion', 'banos', 'bano', 'cuartos', 'cocheras', 'cochera', 'pisos', 'piso',
        'anos', 'dolares', 'usd', 'pesos', 'euros', '%', 'porciento', 'sqft', 'ft', 'feet', 'square', 'bedrooms', 'bedroom', 'beds', 'bed', 'bathrooms', 'baths',
        'bath', 'million', 'thousand', 'dollars', 'years', 'percent', 'minutos', 'cuadras']);
    const hasDigit = (s) => /\d/.test(String(s || ''));

    // Flags, one per word of the list, for the words that are part of a figure.
    function figureFlags(words) {
        const flags = words.map((w) => hasDigit(w.text));
        words.forEach((w, i) => {
            if (!hasDigit(w.text)) return;
            if (i > 0 && CURRENCY.has(plain(words[i - 1].text))) flags[i - 1] = true;
            for (let k = i + 1; k <= i + 2 && k < words.length; k++) {
                if (hasDigit(words[k].text) || !UNITS.has(plain(words[k].text))) break;
                flags[k] = true;
            }
        });
        return flags;
    }

    // Which words count up by themselves with "Animate every number" on (core/count.js): those with
    // an amount. A bare year (1900–2099 with no currency or unit) isn't one.
    function countFlags(words) {
        const figures = figureFlags(words);
        return words.map((w, i) => {
            const n = count.parse(w.text);
            if (!n) return false;
            const bare = !/[$€£%]/.test(w.text) && !(i > 0 && figures[i - 1] && !hasDigit(words[i - 1].text)) && !(figures[i + 1] && !hasDigit(words[i + 1].text));
            return !(bare && !n.grouped && !n.decimals && n.value >= 1900 && n.value <= 2099);
        });
    }

    // A word's own counter settings and, when given, its text, kept as one word (a prefix may hold a
    // no-break space). set: { count: { from } | false (never) | null (as the setting says), text }
    function setCount(caps, ci, wi, set) {
        const c = caps[ci];
        if (!c || !c.words[wi]) return caps;
        const w = Object.assign({}, c.words[wi]);
        if (set.text && set.text !== w.text) {
            w.text = set.text;
            delete w.fixedFrom;
            delete w.spell;
        }
        if ('count' in set) {
            if (set.count == null) delete w.count;
            else w.count = set.count;
        }
        return replaceAt(caps, ci, Object.assign({}, c, { words: c.words.map((x, k) => (k === wi ? w : x)) }));
    }

    // Paints every figure with the brush (its colour, size and font), leaving words already painted
    // as they are. Unchanged: the same list.
    function paintFigures(caps, brush) {
        if (!brush || !brush.color) return caps;
        let changed = false;
        const out = caps.map((c) => {
            const flags = figureFlags(c.words);
            if (!flags.some((f, k) => f && !c.words[k].emph)) return c;
            changed = true;
            const emph = { color: brush.color, size: brush.size || 1, font: brush.font || '', fontStyle: brush.fontStyle || '' };
            return Object.assign({}, c, { words: c.words.map((w, k) => (flags[k] && !w.emph ? Object.assign({}, w, { emph: Object.assign({}, emph) }) : w)) });
        });
        return changed ? out : caps;
    }

    // ------------------------------------------------------------ the hook ("Gancho")
    // The first caption is the hook that keeps the viewer (research 2026-11-28): bigger, its key
    // word (the longest) in colour and, if set, another font. hook: { on, size, color, font,
    // fontStyle }. Painted words keep their colour and font and grow too. Not stored: Deliver, Test,
    // Live and the preview apply it to the first caption as they go.
    function hookCaption(caption, hook) {
        if (!caption || !hook || !hook.on || !caption.words.length) return caption;
        const size = Math.min(2.5, Math.max(1, Number(hook.size) || 1));
        let key = 0;
        caption.words.forEach((w, i) => {
            if ([...String(w.text)].length > [...String(caption.words[key].text)].length) key = i;
        });
        return Object.assign({}, caption, {
            words: caption.words.map((w, i) => {
                const e = Object.assign({}, w.emph || {});
                e.size = (e.size || 1) * size;
                if (i === key) {
                    if (!e.color && hook.color) e.color = hook.color;
                    if (!e.font && hook.font) {
                        e.font = hook.font;
                        e.fontStyle = hook.fontStyle || '';
                    }
                }
                return Object.assign({}, w, { emph: e });
            })
        });
    }

    // ------------------------------------------------------------ the closing call to action
    // An on-screen ask beat a spoken one in the research (2026-11-28): a caption of the editor's own
    // text after the last one ("Escribime CASA por DM"), marked `cta` so the transcript and the
    // regrouping leave it alone. Its words share its time by length; its longest word is painted
    // with the brush. Again: the text replaced; empty text: removed. opts: { fps, brush, seconds }.
    function setCta(caps, text, opts) {
        const o = opts || {};
        const rest = caps.filter((c) => !c.cta);
        const parts = String(text || '').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
        if (!parts.length) return rest.length === caps.length ? caps : rest;
        const fps = o.fps || 30;
        const last = rest.length ? rest[rest.length - 1] : null;
        const start = last ? phrases.end(last) + Math.round(fps / 5) : 0;
        const span = Math.max(Math.round((o.seconds || 2.5) * fps), parts.length * Math.round(fps / 3));
        const total = parts.reduce((n, t) => n + t.length + 1, 0);
        let acc = 0;
        const words = parts.map((t) => {
            const s = start + Math.round((acc / total) * span);
            acc += t.length + 1;
            return { text: t, start: s, end: Math.max(s + 1, start + Math.round((acc / total) * span)) };
        });
        const b = o.brush;
        if (b && b.color) {
            const key = words.reduce((k, w, i) => ([...w.text].length > [...words[k].text].length ? i : k), 0);
            words[key].emph = { color: b.color, size: b.size || 1, font: b.font || '', fontStyle: b.fontStyle || '' };
        }
        // Longer than a line of the phrase rules allows: two lines, split where they come out closest
        // (crash lab 2026-11-28: "Escribime CASA por DM" ran off the frame on one line).
        const r = o.rules || {};
        const maxChars = r.maxChars || 20;
        const maxWords = r.maxWords || 4;
        let lineBreak = phrases.bestLineBreak(words, maxChars, maxWords);
        const len = (ws) => ws.reduce((n, w) => n + w.text.length, 0) + Math.max(0, ws.length - 1);
        if (lineBreak == null && words.length > 1 && (len(words) > maxChars || words.length > maxWords)) {
            lineBreak = 1;
            for (let k = 2; k < words.length; k++) {
                if (Math.abs(len(words.slice(0, k)) - len(words.slice(k))) < Math.abs(len(words.slice(0, lineBreak)) - len(words.slice(lineBreak)))) lineBreak = k;
            }
        }
        return rest.concat([{ words, lineBreak, nudgeStart: 0, nudgeEnd: 0, cta: true }]);
    }

    // Words the transcription missed (owner, 2026-12-04: Resolve skipped speech and stretched the
    // next word over it), typed into the gap after caption ci. They start two frames after it and
    // share by length as much of the gap as they can take to say (phrases.maxWordFrames each), two
    // frames clear of the next caption; the phrase rules group them into one caption or more.
    // A gap too short for them, or no caption after ci: unchanged.
    function insertAfter(caps, ci, text, opts) {
        const o = opts || {};
        const fps = o.fps || 30;
        const a = caps[ci];
        const b = caps[ci + 1];
        const parts = String(text || '').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
        if (!a || !b || !parts.length) return caps;
        const from = phrases.end(a) + 2;
        const room = phrases.start(b) - 2 - from;
        if (room < parts.length) return caps;
        const span = Math.min(room, parts.reduce((n, t) => n + phrases.maxWordFrames(t, fps), 0));
        const total = parts.reduce((n, t) => n + t.length + 1, 0);
        let acc = 0;
        const words = parts.map((t) => {
            const s = from + Math.round((acc / total) * span);
            acc += t.length + 1;
            return { text: t, start: s, end: Math.max(s + 1, from + Math.round((acc / total) * span)), emph: null };
        });
        return caps.slice(0, ci + 1).concat(phrases.build(words, o.rules, fps), caps.slice(ci + 1));
    }

    // Moves the line break to sit before word k; the same k again (or null) removes it.
    function setLineBreak(caps, ci, k) {
        const c = caps[ci];
        if (!c) return caps;
        const next = k == null || k === c.lineBreak || k <= 0 || k >= c.words.length ? null : k;
        if (next === c.lineBreak) return caps;
        return replaceAt(caps, ci, Object.assign({}, c, { lineBreak: next }));
    }

    // Moves a caption's start or end by delta frames, never overlapping its neighbours and
    // never shorter than one frame.
    function nudge(caps, ci, edge, delta) {
        const c = caps[ci];
        if (!c || !delta) return caps;
        const prevEnd = ci > 0 ? phrases.end(caps[ci - 1]) : -Infinity;
        const nextStart = ci < caps.length - 1 ? phrases.start(caps[ci + 1]) : Infinity;
        const s = phrases.start(c);
        const e = phrases.end(c);
        if (edge === 'start') {
            const target = Math.min(Math.max(s + delta, prevEnd), e - 1);
            if (target === s) return caps;
            return replaceAt(caps, ci, Object.assign({}, c, { nudgeStart: target - c.words[0].start }));
        }
        const target = Math.max(Math.min(e + delta, nextStart), s + 1);
        if (target === e) return caps;
        return replaceAt(caps, ci, Object.assign({}, c, { nudgeEnd: target - c.words[c.words.length - 1].end }));
    }

    function resetNudge(caps, ci) {
        const c = caps[ci];
        if (!c || (!c.nudgeStart && !c.nudgeEnd)) return caps;
        return replaceAt(caps, ci, Object.assign({}, c, { nudgeStart: 0, nudgeEnd: 0 }));
    }

    // The transcript with the captions' words (kept and pruned) in place of what it had over the time
    // the captions cover: the words as fixed in Edit, so captions built from it again (other phrase
    // rules) keep the fixes (owner, 2026-11-28). Spelling marks and emphasis stay with the captions;
    // a word keeps the speaker of the transcript word that started there. Words outside the
    // captions' time (another In/Out range) stay as they were. Unchanged: the same list.
    function toTranscript(words, caps) {
        const fixed = [];
        // The closing call to action is the editor's text, not speech.
        for (const c of caps) if (!c.cta) fixed.push(...c.words, ...(c.pruned || []));
        if (!fixed.length || !Array.isArray(words)) return words;
        fixed.sort(byStart);
        const from = fixed[0].start;
        const to = Math.max(...fixed.map((w) => w.end));
        const speaker = new Map(words.map((w) => [w.start, w.speaker || null]));
        const inside = words.filter((w) => w.start >= from && w.start < to);
        const same = inside.length === fixed.length && inside.every((w, k) => w.text === fixed[k].text && w.start === fixed[k].start && w.end === fixed[k].end);
        if (same) return words;
        return words.filter((w) => w.start < from || w.start >= to)
            .concat(fixed.map((w) => ({ text: w.text, start: w.start, end: w.end, speaker: speaker.get(w.start) || null })))
            .sort(byStart);
    }

    // Index of the caption showing at frame, or -1.
    function captionAt(caps, frame) {
        let lo = 0;
        let hi = caps.length - 1;
        while (lo <= hi) {
            const mid = (lo + hi) >> 1;
            if (frame < phrases.start(caps[mid])) hi = mid - 1;
            else if (frame >= phrases.end(caps[mid])) lo = mid + 1;
            else return mid;
        }
        return -1;
    }

    return {
        split, merge, setText, paint, setNoAccent, setLineBreak, nudge, resetNudge, captionAt, sameEmph, rebrush, replaceWord, clearSpell, applySpell,
        prunedView, prunedCount, prune, unprune, unpruneAll, regroup, toTranscript, figureFlags, countFlags, setCount, paintFigures, hookCaption, setCta, insertAfter
    };
});
