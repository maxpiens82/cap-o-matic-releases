// Writes the Fusion composition (.comp text) for one caption. Recipe and input names are in
// docs/FUSION-NOTES.md: a Base Text+ with the whole caption, optional emphasis layers, and an
// Active Text+ that shows only the spoken word through stepped write-on keyframes. Whip is its
// own recipe: one Text+ per word, moved by Vector Results (buildWhip).
(function (root, factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory(require('./textfx'), require('./fonts'), require('./whip'), require('./count'));
    else (root.CapCore = root.CapCore || {}).comp = factory(root.CapCore.textfx, root.CapCore.fonts, root.CapCore.whip, root.CapCore.count);
})(this, function (textfx, fonts, whip, count) {
    'use strict';

    const STYLES = {
        highlight: {
            mode: 'karaoke',
            base: { fill: '#FFFFFF' },
            active: { fill: '#111111', box: { color: '#7CF29A', level: 2, extH: 0.04, extV: 0.03, round: 0.3 } }
        },
        pop: {
            mode: 'reveal',
            base: { fill: '#FFFFFF' },
            active: { fill: '#FFD93B', pop: true }
        },
        underline: {
            mode: 'karaoke',
            base: { fill: '#FFFFFF' },
            active: { fillOff: true, bar: { color: '#FF6B3D' } }
        },
        ribbon: {
            mode: 'karaoke',
            base: { fill: '#FFFFFF', box: { color: '#111111', level: 1, extH: 0.05, extV: 0.04, round: 0.12 } },
            active: { fill: '#FFB547' }
        },
        glow: {
            mode: 'karaoke',
            base: { fill: '#DDEBF7', glow: { color: '#6EBEFF', soft: 18, strength: 0.6 } },
            active: { fill: '#FFFFFF', glow: { color: '#8CD2FF', soft: 22, strength: 0.6 } }
        },
        // The whole line, dimmed; the spoken word lights up.
        spotlight: {
            mode: 'karaoke',
            base: { fill: '#FFFFFF', dim: 0.45 },
            active: { fill: '#FFFFFF' }
        },
        // The caption as it is, no word timing; a box behind it when the look asks for one.
        plain: {
            mode: 'plain',
            base: { fill: '#FFFFFF' }
        },
        // Letters appear as each word is spoken, at the word's own pace.
        typewriter: {
            mode: 'type',
            base: { fill: '#FFFFFF' }
        },
        // Every word whips into a place of its own and out again (core/whip.js, buildWhip).
        whip: {
            mode: 'whip',
            base: { fill: '#FFFFFF' }
        }
    };

    // A style with what a preset or Deliver sets on top of it:
    //   accent  the spoken word's color, or its box, bar or glow color
    //   box     { color, opacity 0–100 } of the line box (Ribbon, Plain)
    //   pop     false: Pop's words appear without growing
    //   dim     0–100, how visible Spotlight's other words are
    function tuned(look) {
        const s = JSON.parse(JSON.stringify(STYLES[look.style] || STYLES.highlight));
        const a = s.active;
        if (look.accent && a) {
            if (a.box) a.box.color = look.accent;
            else if (a.bar) a.bar.color = look.accent;
            else if (a.glow) {
                a.glow.color = look.accent;
                if (s.base.glow) s.base.glow.color = look.accent;
            } else a.fill = look.accent;
        }
        if (look.box && (s.base.box || s.mode === 'plain')) {
            const shape = s.base.box || { level: 1, extH: 0.05, extV: 0.04, round: 0.12 };
            s.base.box = Object.assign({}, shape, { color: look.box.color, alpha: look.box.opacity / 100 });
        }
        if (a && a.pop && look.pop === false) a.pop = false;
        if (look.dim != null && s.base.dim != null) s.base.dim = look.dim / 100;
        return s;
    }
    const DEFAULT_FONT = 'Montserrat';
    const DEFAULT_WEIGHT = 'ExtraBold';

    // ------------------------------------------------------------ Lua text helpers

    function lua(s) {
        return '"' + String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r?\n/g, '\\n') + '"';
    }

    function num(v) {
        return String(Math.round(Number(v) * 1e8) / 1e8);
    }

    // Write-on fractions. Text+ shows character i when start*N <= i < end*N, so a boundary placed
    // exactly on a character can round either way; a tenth of a character inside is unambiguous.
    const EDGE = 0.1;
    function startAt(chars, N) {
        return Math.max(0, (chars - EDGE) / N);
    }
    function endAt(chars, N) {
        return Math.min(1, Math.max(0, (chars - EDGE) / N));
    }

    function rgb(hex) {
        const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ''));
        const n = m ? parseInt(m[1], 16) : 0xffffff;
        return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => c / 255);
    }

    function input(v) {
        if (v && typeof v === 'object' && v.expr) return input(v.value).replace(/, \}$/, `, Expression = ${lua(v.expr)}, }`);
        if (v && typeof v === 'object' && v.mod) return `Input { SourceOp = ${lua(v.mod)}, Source = "StyledText", }`;
        if (v && typeof v === 'object' && v.op) return `Input { SourceOp = ${lua(v.op)}, Source = ${lua(v.src)}, }`;
        if (v && typeof v === 'object' && !Array.isArray(v)) return `Input { SourceOp = ${lua(v.spline)}, Source = "Value", }`;
        if (Array.isArray(v)) return `Input { Value = { ${v.map(num).join(', ')} }, }`;
        if (typeof v === 'string') return `Input { Value = ${lua(v)}, }`;
        return `Input { Value = ${num(v)}, }`;
    }

    function toolBlock(name, type, inputs) {
        const rows = Object.entries(inputs).filter(([, v]) => v !== undefined).map(([k, v]) => `\t\t\t\t${k} = ${input(v)}`).join(',\n');
        return `\t\t${name} = ${type} {\n\t\t\tInputs = {\n${rows}\n\t\t\t},\n\t\t},\n`;
    }

    function textTool(name, inputs) {
        return toolBlock(name, 'TextPlus', inputs);
    }

    // Drop shadow through Text+'s own shadow element (3), set the way a real Resolve export does it
    // (tests/fixtures/template-textplus.comp). Fusion's "Shadow" node rendered nothing. Distance and
    // softness are in pixels at 1080 wide, the angle in degrees, 0 = right, 90 = up. Measured on
    // renders: Offset3 counts in text sizes (1 = Size × frame width) on both axes, and SoftnessX/Y
    // already scale with the frame width (20 spreads ~23 px at 1080 wide, ~41 px at 1920).
    function shadowInputs(sh, textSize) {
        const rad = (sh.angle * Math.PI) / 180;
        const unit = 1080 * textSize;
        return Object.assign({
            Enabled3: 1,
            Offset3: [(sh.distance * Math.cos(rad)) / unit, (sh.distance * Math.sin(rad)) / unit],
            Softness3: 1,
            SoftnessX3: sh.softness,
            SoftnessY3: sh.softness,
            SoftnessOnFillColorToo3: 1
        }, color(3, sh.color, sh.opacity / 100));
    }

    // keys: [[frame, value]]; later keys at the same frame win; frames sorted ascending.
    function spline(name, keys, step) {
        const byFrame = new Map();
        for (const [f, v] of keys) byFrame.set(Math.max(0, Math.round(f)), v);
        const rows = [...byFrame.entries()].sort((a, b) => a[0] - b[0])
            .map(([f, v]) => `\t\t\t\t[${f}] = { ${num(v)}, Flags = { ${step ? 'StepIn' : 'Linear'} = true } }`).join(',\n');
        return `\t\t${name} = BezierSpline {\n\t\t\tNameSet = true,\n\t\t\tKeyFrames = {\n${rows}\n\t\t\t}\n\t\t},\n`;
    }

    // A Text+ text that changes from frame to frame. The keys are written as in Resolve's own Radar
    // template (Fusion Templates → Motion Graphics): each one's number is only its order, the text
    // rides in Value. keys: [[frame, text]], a key on every frame of a stretch that changes.
    function textSpline(name, keys) {
        const rows = keys.map(([f, s]) => `\t\t\t\t[${f}] = { ${f}, Flags = { Linear = true, LockedY = true }, Value = Text { Value = ${lua(s)} } }`).join(',\n');
        return `\t\t${name} = BezierSpline {\n\t\t\tNameSet = true,\n\t\t\tKeyFrames = {\n${rows}\n\t\t\t}\n\t\t},\n`;
    }

    // The same for character-level styling: keys [[frame, rows]], each held until the next. Stepped:
    // between linear keys Text+ mixes both frames' ranges (the line jumped 9 px, Resolve 21.2).
    function styleSpline(name, keys) {
        const rows = keys.map(([f, r]) => `\t\t\t\t[${f}] = { ${f}, Flags = { StepIn = true, LockedY = true }, Value = StyledText { Array = { ${r.join(', ')} }, Value = "" } }`).join(',\n');
        return `\t\t${name} = BezierSpline {\n\t\t\tNameSet = true,\n\t\t\tKeyFrames = {\n${rows}\n\t\t\t}\n\t\t},\n`;
    }

    // Text+ element colors are premultiplied: white at alpha 0.42 still renders white (render check
    // 2026-10-13, Spotlight over black), so a see-through color carries its alpha in RGB too.
    function color(n, hex, alpha) {
        const a = alpha == null ? 1 : alpha;
        const [r, g, b] = rgb(hex).map((c) => c * a);
        return { [`Red${n}`]: r, [`Green${n}`]: g, [`Blue${n}`]: b, [`Alpha${n}`]: a };
    }

    const box = (b) => Object.assign({ Enabled4: 1, Level4: b.level, ExtendHorizontal4: b.extH, ExtendVertical4: b.extV, Round4: b.round }, color(4, b.color, b.alpha));
    // A solid outline around each glyph: shading element 2 in its default outline shape, as in
    // Resolve's own "Gradient Outline" title, drawn outside the glyph only so the fill keeps its
    // full width. width is Text+'s Thickness, counted in text sizes like the shadow offset.
    const outlineInputs = (o) => Object.assign({ Enabled2: 1, Thickness2: o.width, OutsideOnly2: 1 }, color(2, o.color, 1));
    const bar = (b) => Object.assign({ Enabled4: 1, Level4: 2, ExtendHorizontal4: 0, ExtendVertical4: -0.42, Offset4: [0, -0.035] }, color(4, b.color));
    // The glow is a blurred copy behind the letters. PriorityBack 9 drew it on top of them (white
    // text under a pink glow turned into pink blobs, render check 2026-10-13); 0 puts it behind.
    const glow = (g) => Object.assign({ Enabled2: 1, ElementShape2: 0, Level2: 3, Softness2: 1, SoftnessX2: g.soft, SoftnessY2: g.soft, SoftnessGlow2: g.strength, PriorityBack2: 0 }, color(2, g.color, 0.9));

    // ------------------------------------------------------------ character-level styling

    // Emphasis is styled inside the Text+ through its StyledTextCLS modifier, written the way a
    // real Resolve export does it (tests/fixtures/template-cls-dropshadow.comp): entries
    // { property, first char, last char (inclusive), Value | String }, characters counted like
    // JavaScript string indexes. Unlike WordSizeX/Y, a CLS size reflows the line.
    const CLS = { font: 100, style: 109, size: 102, monospaced: 107, spacing: 1300, red: 2401 };
    const styleFor = fonts.styleFor;

    // opts: { size (the layer's Text+ size), colors (false: layout only), emphOf }
    function clsRows(words, opts) {
        const rows = [];
        for (const w of words) {
            const e = opts.emphOf(w);
            if (!e) continue;
            const span = `${w.s}, ${w.e - 1}`;
            if (e.size && e.size !== 1) rows.push(`{ ${CLS.size}, ${span}, Value = ${num(opts.size * e.size)} }`);
            if (e.font) rows.push(`{ ${CLS.font}, ${span}, String = ${lua(e.font)} }`, `{ ${CLS.style}, ${span}, String = ${lua(e.fontStyle || styleFor(e.font))} }`);
            if (opts.colors && e.color) rgb(e.color).forEach((v, c) => rows.push(`{ ${CLS.red + c}, ${span}, Value = ${num(v)} }`));
        }
        return rows;
    }

    function clsInput(rows, indent) {
        const t = '\t'.repeat(indent);
        const array = rows.map((r) => `${t}\t\t\t${r}`).join(',\n');
        return `${t}CharacterLevelStyling = Input {\n${t}\tValue = StyledText {\n${t}\t\tArray = {\n${array}${array ? '\n' : ''}` +
            `${t}\t\t},\n${t}\t\tValue = ""\n${t}\t},\n${t}},\n`;
    }

    // A number that counts (count.slot, at character `from`): its digits are as wide as each other,
    // so the words around it don't move. Force Monospaced on them alone does it, at the font's
    // average width, too much or too little in many: font (fonts.sfntDigits, when known) evens it out
    // with spacing, half on each side so the digits sit in the middle, and makes the blanks that hold
    // a mark as wide as one. spacing: the layer's own. before: how much bigger the number is than the
    // character before it (Text+ counts spacing in each letter's own size), 0 without one.
    function slotRows(s, from, font, spacing, before) {
        const put = (code, a, b, v) => `{ ${code}, ${from + a}, ${from + b}, Value = ${num(v)} }`;
        const rows = s.cells.map(([a, b]) => put(CLS.monospaced, a, b, 1));
        if (!font) return rows;
        const extra = new Map();
        const add = (i, v) => v && extra.set(i, (extra.get(i) || 0) + v);
        for (const [a, b] of s.cells) {
            add(a - 1, (font.digit / 2) * (a ? 1 : before));
            for (let i = a; i < b; i++) add(i, font.digit);
            add(b, font.digit / 2);
        }
        for (const i of s.gaps) add(i, font.marks[s.mark] || 0);
        const at = [...extra.keys()].sort((a, b) => a - b);
        at.forEach((i, k) => {
            if (k && at[k - 1] === i - 1 && extra.get(at[k - 1]) === extra.get(i)) return; // in the row before
            let j = i;
            while (extra.get(j + 1) === extra.get(i)) j++;
            rows.push(put(CLS.spacing, i, j, spacing + extra.get(i)));
        });
        return rows;
    }

    // Rows per frame, keyed only where they change: [[frame, rows]].
    function changes(frames, rowsAt) {
        const keys = [];
        for (const f of frames) {
            const rows = rowsAt(f);
            if (!keys.length || keys[keys.length - 1][1].join() !== rows.join()) keys.push([f, rows]);
        }
        return keys;
    }

    // A CLS modifier whose rows change over time (keys as changes() gives them).
    function clsOver(name, text, keys) {
        if (keys.length < 2) return clsTool(name, text, keys[0][1]);
        return `\t\t${name} = StyledTextCLS {\n\t\t\tInputs = {\n\t\t\t\tText = ${input(text)},\n\t\t\t\tCharacterLevelStyling = ${input({ op: `${name}Keys`, src: 'Value' })},\n\t\t\t},\n\t\t},\n` + styleSpline(`${name}Keys`, keys);
    }

    function clsTool(name, text, rows) {
        return `\t\t${name} = StyledTextCLS {\n\t\t\tInputs = {\n\t\t\t\tText = ${input(text)},\n${clsInput(rows, 4)}\t\t\t},\n\t\t},\n`;
    }

    // ------------------------------------------------------------ caption layout

    // Applies case/punctuation, drops words that end up empty, and lays the text out.
    // Returns { text, words: [{ text, s, e, f, fe, emph, at, scale, dir, noAccent, count }] } with s/e character offsets,
    // f/fe the word's start and end frames relative to the clip, `at` where a Whip word was dragged,
    // scale and dir a Whip word's size and whip directions given by hand, and noAccent a Whip accent
    // taken off it in Edit. count: a number that counts (core/count.js), text its final value.
    function prepare(caption, clipStart, look) {
        const kept = [];
        let lineBreak = null;
        caption.words.forEach((w, i) => {
            const written = textfx.apply(w.text, look.caseMode, look.strip);
            if (!written) return;
            const c = w.count ? count.resolve(written, w.count) : null;
            const t = c ? c.text : written;
            if (caption.lineBreak != null && i >= caption.lineBreak && lineBreak == null && kept.length) lineBreak = kept.length;
            kept.push({ text: t, f: Math.max(0, w.start - clipStart), fe: Math.max(0, w.end - clipStart), emph: w.emph || null, at: w.at || null, scale: w.scale || null, dir: w.dir || null, noAccent: !!w.noAccent, count: c });
        });
        const all = layText(kept.map((w) => w.text), lineBreak);
        kept.forEach((w, i) => Object.assign(w, all.at[i]));
        return { text: all.text, words: kept, lineBreak };
    }

    // The words as one text, and where each starts and ends in it.
    function layText(texts, lineBreak) {
        let text = '';
        const at = texts.map((s, i) => {
            if (i > 0) text += i === lineBreak ? '\n' : ' ';
            const from = text.length;
            text += s;
            return { s: from, e: text.length };
        });
        return { text, at };
    }

    // The counters of a caption made of whole-line text layers, or null without any: the text of
    // every frame that changes (keys), and the frames themselves with where each word sits then, so
    // the write-on keys and the styling follow it. steady: the line keeps its length, as it does
    // unless a number loses digits counting down. hidden: words show as they're spoken.
    function counters(words, lineBreak, opts) {
        const runs = [];
        words.forEach((w, i) => {
            if (!w.count) return;
            const [f0, f1] = count.span(w.count, w, opts);
            runs.push({ i, c: w.count, f0, f1 });
        });
        if (!runs.length) return null;
        // The line on a frame: its text, where each word sits, and each number's place (count.slot).
        const lay = (f) => {
            const slots = new Map(runs.map((r) => [r.i, count.slot(r.c, (f - r.f0) / (r.f1 - r.f0), opts.blank && opts.blank(words[r.i]))]));
            return Object.assign(layText(words.map((w, i) => (slots.has(i) ? slots.get(i).text : w.text)), lineBreak), { slots });
        };
        const frames = new Set([0]);
        for (const r of runs) for (let f = r.f0; f <= r.f1; f++) frames.add(f);
        const sorted = [...frames].sort((a, b) => a - b);
        const keys = sorted.map((f) => [f, lay(f).text]);
        return { runs, lay, frames: sorted, keys, steady: keys.every(([, s]) => s.length === keys[0][1].length) };
    }

    // A caption's counters as its comp runs them, for the preview: [{ i (kept word), c, f0, f1 }] in
    // clip frames.
    function countRuns(caption, clip, look) {
        const p = prepare(caption, clip.start, look);
        const mode = (STYLES[look.style] || STYLES.highlight).mode;
        if (mode === 'whip') {
            const times = whip.timing(p.words.map((w) => w.f), clip.end - clip.start, whip.settings(look.whip));
            return p.words.map((w, i) => {
                const [f0, f1] = w.count ? whipSpan(w, times[i], look.fps) : [];
                return { i, c: w.count, f0, f1 };
            }).filter((r) => r.c);
        }
        const k = counters(p.words, p.lineBreak, { fps: look.fps, end: clip.end - clip.start, hidden: mode !== 'karaoke' && mode !== 'plain' });
        return k ? k.runs : [];
    }

    // The last frame a caption's numbers are still counting on (0 without any).
    function countEnd(caption, clip, look) {
        return Math.max(0, ...countRuns(caption, clip, look).map((r) => r.f1));
    }

    // The font a word is drawn in: [family, style].
    function faceOf(look, e) {
        if (e && e.font) return [e.font, e.fontStyle || styleFor(e.font)];
        return [look.font || DEFAULT_FONT, look.fontStyle || (look.font ? styleFor(look.font) : DEFAULT_WEIGHT)];
    }

    // The fonts of the captions' numbers that count, whose digits build() needs (look.digits).
    function countFaces(captions, look) {
        const faces = new Map();
        for (const c of captions) for (const w of c.words) if (w.count) faces.set(faceOf(look, w.emph).join('|'), faceOf(look, w.emph));
        return [...faces.values()];
    }
    // Those whose box or underline breaks in two if the font has no no-break space (sfntDigits'
    // blank): it's drawn word by word, and the number gains digits with something glued after it.
    function splitFaces(captions, look) {
        const active = (STYLES[look.style] || STYLES.highlight).active || {};
        if (!(look.style === 'whip' ? look.whip && look.whip.bar : active.bar || (active.box && active.box.level === 2))) return [];
        const faces = new Map();
        for (const cap of captions) {
            if (!cap.words.some((w) => w.count)) continue;
            for (const { count: c, emph } of prepare(cap, 0, look).words) {
                if (c && c.suffix && count.run(c, 0).length < c.text.length) faces.set(faceOf(look, emph).join('|'), faceOf(look, emph));
            }
        }
        return [...faces.values()];
    }
    const digitsOf = (look, e) => (look.digits && look.digits[faceOf(look, e).join('|')]) || null;

    // ------------------------------------------------------------ starter styles

    // look: { style, width, height, size, x, y (0–100, from top-left), caseMode, strip,
    //         font, fontStyle, color (main text override), emphOverride: { color, size },
    //         accent, box, pop, dim (see tuned), outline: { on, color, width },
    //         fade: { on, in, out (frames), rest (%) }, tracking: { on, from (%), over (% of the caption) },
    //         whip (its settings), light (Whip: motion blur off while editing),
    //         digits: { 'Family|Style': fonts.sfntDigits } (of countFaces, for the numbers that count) }
    function build(caption, clip, look) {
        const style = tuned(look);
        if (style.mode === 'whip') return buildWhip(caption, clip, look);
        const duration = Math.max(1, clip.end - clip.start);
        const { text, words, lineBreak } = prepare(caption, clip.start, look);
        const N = Math.max(1, text.length);
        const first = words.length ? words[0] : null;
        const counting = counters(words, lineBreak, { fps: look.fps, end: duration, hidden: style.mode === 'reveal' || style.mode === 'type', blank: (w) => (digitsOf(look, w.emph) || {}).blank });
        const shownText = counting ? { op: 'CountText', src: 'Value' } : text;
        const at = (w, k) => (k === 0 ? 0 : w.f);
        const emphOf = (w) => (w.emph ? Object.assign({}, w.emph, look.emphOverride || {}) : null);

        const common = {
            GlobalOut: duration - 1,
            Width: look.width || 1920,
            Height: look.height || 1080,
            UseFrameFormatSettings: 1,
            StyledText: shownText,
            Font: look.font || DEFAULT_FONT,
            Style: look.fontStyle || (look.font ? styleFor(look.font) : DEFAULT_WEIGHT),
            Size: look.size || 0.075,
            Center: [(look.x == null ? 50 : look.x) / 100, 1 - (look.y == null ? 75 : look.y) / 100],
            VerticalJustificationNew: 3,
            HorizontalJustificationNew: 3
        };

        const tools = [];
        const extra = []; // splines and modifiers
        if (counting) extra.push(textSpline('CountText', counting.keys));
        // Stepped write-on keys, one per word: value(word's place, all the characters, its index).
        // While a number changes the line's length, they're worked out again every frame.
        const steps = (value) => {
            if (!counting || counting.steady) return words.map((w, k) => [at(w, k), value(w, N, k)]);
            const frames = [...new Set(words.map((w, k) => at(w, k)).concat(counting.frames))].sort((a, b) => a - b);
            return frames.map((f) => {
                let k = 0;
                while (k + 1 < words.length && words[k + 1].f <= f) k++;
                const now = counting.lay(f);
                return [f, value(now.at[k], Math.max(1, now.text.length), k)];
            });
        };
        const reveal = style.mode === 'reveal' && !!first;
        // The shadow goes on the layers that draw each glyph first: Base, and Active only in
        // reveal styles (Pop). Karaoke Active words sit exactly on top of Base, so a shadow there
        // would double up.
        const shadow = look.shadow ? shadowInputs(look.shadow, common.Size) : null;
        // The outline follows the same rule. It uses shading element 2, so a glowing layer keeps
        // its glow instead.
        const outline = look.outline && look.outline.on ? outlineInputs(look.outline) : null;

        // Emphasized words are styled in place. Every text layer gets the same font and size
        // ranges so they line up; colors go where the layer shows them.
        const emphasized = words.some((w) => emphOf(w));
        // Letters drifting apart (driftKeys): every layer's letter spacing (Text+ CharacterSpacing,
        // 1 = normal) from one spline, so the layers stay lined up. The panel measures how far each
        // caption may spread before its widest line leaves the frame (caption.driftMax).
        const tr = look.tracking && look.tracking.on ? look.tracking : null;
        const drift = tr && tr.speed > 0 ? driftKeys(tr, duration, look.fps || 30, caption.driftMax) : null;
        // A number that counts carries its own spacing, so it follows the drift frame by frame.
        const styleFrames = !counting ? null : drift ? Array.from({ length: duration }, (_, f) => f) : counting.frames;
        const styled = (name, inputs, colors) => {
            if (!emphasized && !counting) return inputs;
            const opts = { size: common.Size, colors, emphOf };
            extra.push(!counting ? clsTool(`${name}CLS`, text, clsRows(words, opts)) : clsOver(`${name}CLS`, shownText, changes(styleFrames, (f) => {
                const now = counting.lay(f);
                const rows = clsRows(words.map((w, i) => Object.assign({}, w, now.at[i])), opts);
                now.slots.forEach((s, i) => {
                    const e = emphOf(words[i]);
                    rows.push(...slotRows(s, now.at[i].s, digitsOf(look, e), drift ? between(drift, f) : 1, i && i !== lineBreak ? (e && e.size) || 1 : 0));
                });
                return rows;
            })));
            return Object.assign(inputs, { StyledText: { mod: `${name}CLS` } });
        };

        // A line-level box behind the whole caption, on its own layer with the text fill off.
        if (style.base.box) {
            const backing = Object.assign({}, common, { Enabled1: 0 }, box(style.base.box));
            if (reveal) {
                backing.End = { spline: 'BoxEnd' };
                extra.push(spline('BoxEnd', steps((p, n) => endAt(p.e, n)), true));
            }
            tools.push(['Backing', styled('Backing', backing, false)]);
        }

        // Base: the whole caption. Reveal styles show it up to the word being spoken; Spotlight
        // shows it dimmed; Typewriter types it out.
        const base = Object.assign({}, common, color(1, look.color || style.base.fill, style.base.dim), { Start: 0 });
        if (style.base.glow) Object.assign(base, glow(style.base.glow));
        else if (outline) Object.assign(base, outline);
        if (shadow) Object.assign(base, shadow);
        if (reveal) {
            base.End = { spline: 'BaseEnd' };
            extra.push(spline('BaseEnd', steps((p, n, k) => (k ? endAt(p.s, n) : 0)), true));
        } else if (style.mode === 'type' && first) {
            // Each word types from the end of the previous one (its space included) between its
            // start and end frames, then holds until the next word starts.
            base.End = { spline: 'BaseEnd' };
            const keys = [];
            // A number that counts comes in whole, so with one every frame is keyed.
            if (counting) {
                for (let f = 0; f < duration; f++) {
                    let k = 0;
                    while (k + 1 < words.length && words[k + 1].f <= f) k++;
                    const w = words[k];
                    const now = counting.lay(f);
                    const from = k ? now.at[k - 1].e : 0;
                    const u = w.count ? 1 : Math.min(1, (f - at(w, k)) / Math.max(1, w.fe - at(w, k)));
                    keys.push([f, endAt(from + (now.at[k].e - from) * u, Math.max(1, now.text.length))]);
                }
            } else words.forEach((w, k) => {
                const from = k === 0 ? 0 : words[k - 1].e;
                const f0 = at(w, k);
                keys.push([f0, endAt(from, N)], [Math.max(f0 + 1, w.fe), endAt(w.e, N)]);
            });
            extra.push(spline('BaseEnd', keys, false));
        } else {
            base.End = endAt(N, N);
        }
        tools.push(['Base', styled('Base', base, true)]);

        // Active: only the spoken word. In Pop it carries the emphasis colors too; karaoke styles
        // keep their own color for the spoken word. Plain and Typewriter have none.
        if (first && style.active) {
            const a = style.active;
            const active = Object.assign({}, common, { Start: { spline: 'ActiveStart' }, End: { spline: 'ActiveEnd' } });
            if (a.fillOff) active.Enabled1 = 0;
            else Object.assign(active, color(1, a.fill));
            if (a.box) Object.assign(active, box(a.box));
            if (a.bar) Object.assign(active, bar(a.bar));
            if (a.glow) Object.assign(active, glow(a.glow));
            else if (outline && reveal) Object.assign(active, outline);
            if (shadow && reveal) Object.assign(active, shadow);
            extra.push(spline('ActiveStart', steps((p, n) => startAt(p.s, n)), true));
            extra.push(spline('ActiveEnd', steps((p, n) => endAt(p.e, n)), true));
            if (a.pop) {
                // Each word pops in: 60% → 110% → 100% of its size, cut short by the next word, then
                // holds 100% to its last frame. The keys are linear: without that hold the size slid
                // from 100% back toward the next word's 60% across the whole word (long words shrank).
                const keys = [];
                words.forEach((w, k) => {
                    const f0 = at(w, k);
                    const limit = words[k + 1] ? words[k + 1].f - 1 : Infinity;
                    keys.push([f0, 0.6]);
                    if (f0 + 2 <= limit) keys.push([f0 + 2, 1.1]);
                    if (f0 + 5 <= limit) keys.push([f0 + 5, 1]);
                    if (Number.isFinite(limit) && limit > f0) keys.push([limit, 1]);
                });
                active.WordSizeX = { spline: 'ActiveSize' };
                active.WordSizeY = { spline: 'ActiveSize' };
                extra.push(spline('ActiveSize', keys, false));
            }
            tools.push(['Active', styled('Active', active, !!a.pop)]);
        }

        // The other text layers follow Base's font, so a font picked in Resolve's Inspector keeps
        // every layer lined up.
        for (const [name, inputs] of tools) {
            if (name === 'Base') continue;
            inputs.Font = { value: common.Font, expr: 'Base.Font' };
            inputs.Style = { value: common.Style, expr: 'Base.Style' };
        }

        if (drift) {
            extra.push(spline('Tracking', drift, false));
            for (const [, inputs] of tools) inputs.CharacterSpacing = { spline: 'Tracking' };
        }
        return assemble(tools, extra, duration, common.Center, fadeKeys(look.fade, duration));
    }

    // What the caption shows in Resolve's Edit-page Inspector (Title tab). Size and Position act on
    // a Transform after the merge, so boxes, emphasis and shadow scale and move with the text.
    const PUBLISHED = [
        ['Base', 'Font', { ControlGroup: 1 }], ['Base', 'Style', { ControlGroup: 1 }],
        ['Base', 'Red1', { Name: 'Text Color', ControlGroup: 2 }], ['Base', 'Green1', { ControlGroup: 2 }], ['Base', 'Blue1', { ControlGroup: 2 }],
        ['Place', 'Size', { Name: 'Size', Default: 1 }], ['Place', 'Center', { Name: 'Position' }]
    ];

    // The caption is one MacroOperator named "Template" in a comp tagged TEMPLATE_ID: only that pair
    // gets the Inspector controls (verified in Resolve 21.1: the tag or the name alone show nothing).
    // A macro is transparent in the file, so MediaOut1 links straight to the inner Transform.
    // The drift setting's start (%) as Text+ CharacterSpacing. Text+ moves each letter by
    // about 1.43 em per unit (render check 2026-10-15: at 0.8 the word spaces vanish and letters
    // overlap), so the setting is scaled down: 80 % → 0.95, about −0.07 em a letter; 50 % → 0.875.
    const TRACK_SCALE = 0.25;
    function trackingStart(from) {
        return 1 - (1 - Math.min(100, Math.max(0, from)) / 100) * TRACK_SCALE;
    }

    // Drift (owner, 2026-10-17): the letters keep spreading for the whole caption at the same speed in
    // every caption, whatever its length: `speed` % of the setting per second (on the same scale as
    // `from`), from `from` %. Straight for the first DRIFT_LINEAR seconds, then easing out to a stop at
    // the caption's end, so a long caption doesn't end up too wide. `max` (the caption's driftMax, the
    // most spacing its widest line takes inside the frame) stops it there and holds; a line with no
    // room at all keeps its starting spacing. Keys: [frame, CharacterSpacing].
    const DRIFT_LINEAR = 1.5;
    // The value of linear keys on a frame.
    function between(keys, f) {
        const i = keys.findIndex(([at]) => at >= f);
        if (i < 0) return keys[keys.length - 1][1];
        if (!i) return keys[0][1];
        const [f0, v0] = keys[i - 1], [f1, v1] = keys[i];
        return v0 + (v1 - v0) * (f - f0) / (f1 - f0);
    }
    function driftKeys(tr, duration, fps, max) {
        const last = Math.max(1, duration - 1);
        const start = trackingStart(tr.from);
        const v = (tr.speed / 100) * TRACK_SCALE / fps;
        const lin = Math.min(last, Math.round(DRIFT_LINEAR * fps));
        const keys = [[0, start], [lin, start + v * lin]];
        const tail = last - lin;
        if (tail > 0) for (const u of [0.25, 0.5, 0.75, 1]) keys.push([lin + u * tail, start + v * lin + v * tail * (u - u * u / 2)]);
        const top = max == null ? Infinity : Math.max(max, start);
        if (keys[keys.length - 1][1] <= top) return keys;
        const out = [keys[0]];
        for (let i = 1; i < keys.length; i++) {
            const [f0, v0] = keys[i - 1], [f1, v1] = keys[i];
            if (v1 <= top) {
                out.push(keys[i]);
                continue;
            }
            const at = v1 === v0 ? f0 : f0 + (f1 - f0) * (top - v0) / (v1 - v0);
            out.push([at, top], [last, top]);
            break;
        }
        return out;
    }

    // Fade in, hold at the rest opacity, fade out: Blend keys for the whole caption, or null when it
    // stays fully opaque. fade: { on, in, out (frames), rest (10–100 %) }.
    function fadeKeys(fade, duration) {
        if (!fade || !fade.on) return null;
        const last = Math.max(1, duration - 1);
        const rest = Math.min(100, Math.max(0, fade.rest == null ? 100 : fade.rest)) / 100;
        let fin = Math.max(0, Math.round(fade.in || 0));
        let fout = Math.max(0, Math.round(fade.out || 0));
        // Short captions: both fades share the length.
        if (fin + fout > last) {
            const k = last / (fin + fout);
            fin = Math.floor(fin * k);
            fout = Math.floor(fout * k);
        }
        if (!fin && !fout && rest >= 1) return null;
        const keys = fin ? [[0, 0], [fin, rest]] : [[0, rest]];
        if (fout) keys.push([last - fout, rest], [last, 0]);
        return keys;
    }

    // The frame Test and Live in viewer park Resolve's playhead on (counted from the clip's first
    // frame): the caption at its widest while it still shows in full. Without drift that's the last
    // word settled (Pop's grow takes 5 frames); with drift the letters spread to the very end, so as
    // late as possible. Either way never into the fade-out (owner, 2026-11-26: the playhead sat on
    // the clip's last frame, already faded away) nor before the fade-in ends. words: [{ start, end }]
    // in clip frames. counted: the frame its numbers
    // stop counting on (countEnd). Starter styles only: bin templates get no fade or drift; Whip has restFrame.
    function showFrame(words, length, look, counted) {
        const last = Math.max(0, length - 1);
        // fadeKeys: [0, 0] → [in, rest] with a fade-in, [last − out, rest] → [last, 0] with a fade-out.
        const keys = fadeKeys(look && look.fade, length) || [];
        const n = keys.length;
        const faded = n > 1 && keys[0][1] === 0 ? keys[1][0] : 0;
        const shown = n > 1 && keys[n - 1][1] === 0 ? keys[n - 2][0] : last;
        const drift = look && look.tracking && look.tracking.on && look.tracking.speed > 0;
        const w = words && words.length ? words[words.length - 1] : null;
        const settled = w ? Math.max(w.end - 1, w.start + 6, counted || 0) : 0;
        const want = drift ? shown : Math.min(settled, shown);
        return Math.round(Math.min(last, Math.max(0, faded, want)));
    }

    function assemble(tools, extra, duration, center, fade) {
        let body = tools.map(([name, inputs]) => textTool(name, inputs)).join('') + extra.join('');
        let last = tools[0][0];
        for (let i = 1; i < tools.length; i++) {
            const merge = `Merge${i}`;
            body += `\t\t${merge} = Merge {\n\t\t\tInputs = {\n\t\t\t\tBackground = Input { SourceOp = ${lua(last)}, Source = "Output", },\n` +
                `\t\t\t\tForeground = Input { SourceOp = ${lua(tools[i][0])}, Source = "Output", },\n\t\t\t},\n\t\t},\n`;
            last = merge;
        }
        // The fade: the whole caption merged over a clear frame, its Blend keyed.
        if (fade) {
            body += toolBlock('Clear', 'Background', { GlobalOut: duration - 1, UseFrameFormatSettings: 1, TopLeftAlpha: 0 }) +
                spline('FadeBlend', fade, false) +
                `\t\tFade = Merge {\n\t\t\tInputs = {\n\t\t\t\tBackground = Input { SourceOp = "Clear", Source = "Output", },\n` +
                `\t\t\t\tForeground = Input { SourceOp = ${lua(last)}, Source = "Output", },\n` +
                `\t\t\t\tBlend = Input { SourceOp = "FadeBlend", Source = "Value", },\n\t\t\t},\n\t\t},\n`;
            last = 'Fade';
        }
        return wrap(body + placeTool(last, center), PUBLISHED, duration);
    }

    // Pivot on the caption so Size grows it in place; Center 0.5 means "where Cap-o-matic put it".
    function placeTool(last, center) {
        return `\t\tPlace = Transform {\n\t\t\tInputs = {\n\t\t\t\tInput = Input { SourceOp = ${lua(last)}, Source = "Output", },\n` +
            `\t\t\t\tPivot = ${input(center)},\n\t\t\t},\n\t\t},\n`;
    }

    // The tools as the "Template" macro of a tagged comp, publishing `published` ([tool, input,
    // { Name, Default, ControlGroup }]) to the Inspector, rendered through Place.
    function wrap(body, list, duration) {
        const published = list.map(([op, src, extraKeys], i) => {
            const keys = Object.entries(extraKeys).map(([k, v]) => `${k} = ${typeof v === 'string' ? lua(v) : num(v)}, `).join('');
            return `\t\t\t\tInput${i + 1} = InstanceInput { SourceOp = ${lua(op)}, Source = ${lua(src)}, ${keys}},\n`;
        }).join('');
        const macro = `\t\tTemplate = MacroOperator {\n\t\t\tCtrlWZoom = false,\n\t\t\tNameSet = true,\n\t\t\tInputs = ordered() {\n${published}\t\t\t},\n` +
            `\t\t\tOutputs = {\n\t\t\t\tMainOutput1 = InstanceOutput { SourceOp = "Place", Source = "Output", },\n\t\t\t},\n` +
            `\t\t\tViewInfo = GroupInfo { Pos = { 0, 0 } },\n\t\t\tTools = ordered() {\n${body.replace(/^(?=.)/gm, '\t\t')}\t\t\t},\n\t\t},\n`;
        const out = `\t\tMediaOut1 = Saver {\n\t\t\tInputs = {\n\t\t\t\tIndex = Input { Value = "0", },\n\t\t\t\tInput = Input { SourceOp = "Place", Source = "Output", },\n\t\t\t},\n\t\t},\n`;
        return `Composition {\n\tCurrentTime = 0,\n\tRenderRange = { 0, ${duration - 1} },\n\tGlobalRange = { 0, ${duration - 1} },\n` +
            `\tCustomData = { TEMPLATE_ID = "Text+" },\n\tTools = ordered() {\n${macro}${out}\t},\n}\n`;
    }

    // ------------------------------------------------------------ whip

    // The Fusion names Whip needs that no export in the repo shows yet, in one place to correct
    // after the desk check (docs/STATUS.md, "Whip"; tools/whip_desk_check.py reads them from a
    // Vector Result built by hand). From shipped and shared .setting files (Blackmagic's Fall and
    // Bounce transition, SirEdric's TiltShift, FloatingPanels; research 2026-10-18):
    //   vector, vectorOut  the Vector Result modifier's ID ("Modify With > Vector") and its output
    //   chain              true: two per word, the out one's Origin linked to the in one's Position,
    //                      so both angles are plain numbers the Inspector can show (not seen in a
    //                      shared file yet); false: one per word, its Angle switched by a stepped key
    //   aspect             its Image Aspect: Position = Origin + Distance × (cos A, sin A × aspect)
    //                      in Fusion's 0–1 units, Distance in frame widths, so width / height keeps
    //                      a whip the same length in every direction
    //   smear              the blur for light editing, one pass along the whip after the Text+ (Length in
    //                      frame widths); its Blend turns it on
    //   blur               Text+ motion blur (Settings tab); rotate: Text+ 2D rotation (Layout, Angle Z)
    const FUSION = {
        vector: 'Vector', vectorOut: 'Position', chain: true, aspect: (w, h) => w / h,
        blur: { on: 'MotionBlur', quality: 'Quality', shutter: 'ShutterAngle', bias: 'CenterBias', spread: 'SampleSpread' },
        smear: { tool: 'DirectionalBlur', length: 'Length', angle: 'Angle', mix: 'Blend' },
        rotate: 'AngleZ'
    };
    // Samples on each side of the frame (Fusion's Quality); the shared whips use 6 to 16.
    const BLUR_QUALITY = 6;
    // Under this much of the frame's width a word gets no smear (1.5 px of 1920).
    const SMEAR_MIN = 1.5 / 1920;
    // Text+ moves each letter about 1.43 em per unit of CharacterSpacing (render check 2026-10-15).
    const SPACING_EM = 1.43;

    const mergeTool = (name, bg, fg, extra) => toolBlock(name, 'Merge', Object.assign({ Background: { op: bg, src: 'Output' }, Foreground: { op: fg, src: 'Output' } }, extra));

    // How far a word moved along `paths` (Vector Distances' keys, in frame widths) goes while the
    // shutter is open, frame by frame: its smear's length. 0 where it hardly moves.
    function smearKeys(paths, duration, shutter) {
        const tracks = paths.map((keys) => [...new Map(keys.map(([f, v]) => [Math.max(0, Math.round(f)), v]))].sort((a, b) => a[0] - b[0]));
        const at = (keys, f) => {
            const i = keys.findIndex(([k]) => k >= f);
            if (i < 0) return keys[keys.length - 1][1];
            if (!i) return keys[0][1];
            const [[f0, v0], [f1, v1]] = [keys[i - 1], keys[i]];
            return v0 + (v1 - v0) * (f - f0) / (f1 - f0);
        };
        const half = shutter / 720;
        const all = Array.from({ length: duration }, (_, f) => {
            const moved = tracks.reduce((sum, keys) => sum + (keys.length ? Math.abs(at(keys, f + half) - at(keys, f - half)) : 0), 0);
            return [f, moved < SMEAR_MIN ? 0 : moved];
        });
        return all.filter(([f, v]) => !f || f === duration - 1 || v !== all[f - 1][1] || v !== all[f + 1][1]);
    }

    // A Whip caption: every word its own Text+ (W1, W2, …) whose Center comes from Vector Results:
    // W<n>In (Origin = where the word rests, Angle = the side it comes from, Distance keyed from the
    // whole whip down to 0) and W<n>Out (Origin = W<n>In's result, Angle = the side it leaves
    // toward, Distance keyed from 0 up). Each word fades through its own Merge (Blend keyed) over a
    // clear frame and blurs with Text+'s own motion blur. Layout and keys come from core/whip.js,
    // as the panel's preview draws them; caption.whip carries the panel's measurements of each
    // word ({ index, metrics }; without them, rough ones).
    function buildWhip(caption, clip, look) {
        const s = whip.settings(look.whip);
        const W = look.width || 1920;
        const H = look.height || 1080;
        const duration = Math.max(1, clip.end - clip.start);
        const { words } = prepare(caption, clip.start, look);
        const font = look.font || DEFAULT_FONT;
        const fontStyle = look.fontStyle || (look.font ? styleFor(look.font) : DEFAULT_WEIGHT);
        const meta = caption.whip || {};
        const emphOf = (w) => (w.emph ? Object.assign({}, w.emph, look.emphOverride || {}) : null);
        const placed = whip.layout(words.map((w) => ({ text: w.text, emph: emphOf(w), at: w.at, scale: w.scale, dir: w.dir, noAccent: w.noAccent })), {
            whip: s, width: W, height: H, index: meta.index || 0,
            measure: (w, i) => (meta.metrics && meta.metrics[i]) || whip.estimate(w.text, (w.emph && w.emph.font) || font, s.spacing)
        });
        const keys = whip.animate(placed, words.map((w) => w.f), duration, s, look.fade && look.fade.on ? look.fade : null);
        const name = (i) => `W${i + 1}`;
        // A number that counts does it from the moment its word whips in until, at most, it leaves.
        // Alone in its Text+, it moves no other word.
        const counted = whipCounts(words, keys, look);
        // The first word in the caption's own font and colour leads; the others follow it, so the
        // Inspector's Font and Text Color change them all (emphasized words keep theirs).
        const lead = placed.findIndex((p) => !(p.emph && p.emph.font));
        const tint = placed.findIndex((p) => !(p.emph && p.emph.color));
        const outline = look.outline && look.outline.on ? outlineInputs(look.outline) : null;
        const b = FUSION.blur;
        const aspect = FUSION.aspect(W, H);

        let body = toolBlock('Clear', 'Background', { GlobalOut: duration - 1, UseFrameFormatSettings: 1, TopLeftAlpha: 0 });
        let last = 'Clear';
        placed.forEach((p, i) => {
            const n = name(i);
            const e = p.emph;
            const tp = whip.textPlus(p, W, H);
            const follow = (j, key, value) => (j < 0 || j === i ? value : { value, expr: `${name(j)}.${key}` });
            const own = !!(e && e.font);
            const inputs = {
                GlobalOut: duration - 1, Width: W, Height: H, UseFrameFormatSettings: 1, StyledText: counted[i] ? { mod: `${n}CLS` } : p.text,
                Font: own ? e.font : follow(lead, 'Font', font),
                Style: own ? e.fontStyle || styleFor(e.font) : follow(lead, 'Style', fontStyle),
                Size: tp.size,
                Center: { op: FUSION.chain ? `${n}Out` : `${n}Path`, src: FUSION.vectorOut },
                VerticalJustificationNew: 3, HorizontalJustificationNew: 3
            };
            for (const [k, v] of Object.entries(color(1, e && e.color ? e.color : look.color || '#FFFFFF'))) {
                inputs[k] = e && e.color ? v : k === 'Alpha1' ? v : follow(tint, k, v);
            }
            if (s.glow) Object.assign(inputs, glow({ color: s.glow, soft: 18, strength: 0.6 }));
            else if (outline) Object.assign(inputs, outline);
            if (look.shadow) Object.assign(inputs, shadowInputs(look.shadow, tp.size));
            // Element 4 is either the underline bar or a box behind the word.
            if (s.bar) Object.assign(inputs, bar({ color: s.bar }));
            else if (look.box) Object.assign(inputs, box({ level: 1, extH: 0.05, extV: 0.04, round: 0.12, color: look.box.color, alpha: look.box.opacity / 100 }));
            if (s.spacing) inputs.CharacterSpacing = 1 + s.spacing / 100 / SPACING_EM;
            if (p.tilt) inputs[FUSION.rotate] = p.tilt;
            // Motion blur on every word, set from W1's (published as Motion Blur and Shutter Angle).
            // It draws the word again for every sample, which is what a Whip caption costs to play. A
            // light caption (look.light, Deliver's "Light editing") goes out with it off and a smear in its
            // place, one pass over the word; the bridge names its comp LIGHT_COMP and turns one off
            // and the other on for export (`whipBlur`).
            const on = s.shutter > 0 && !look.light ? 1 : 0;
            const shutter = s.shutter || 180;
            Object.assign(inputs, {
                [b.on]: i ? { value: on, expr: `W1.${b.on}` } : on, [b.quality]: BLUR_QUALITY,
                [b.shutter]: i ? { value: shutter, expr: `W1.${b.shutter}` } : shutter, [b.bias]: 0, [b.spread]: 1
            });
            body += textTool(n, inputs);
            if (counted[i]) {
                const at = new Map(counted[i]);
                body += clsOver(`${n}CLS`, { op: `${n}Count`, src: 'Value' }, changes([...at.keys()], (f) => slotRows(at.get(f), 0, digitsOf(look, e), inputs.CharacterSpacing || 1, 0))) +
                    textSpline(`${n}Count`, counted[i].map(([f, x]) => [f, x.text]));
            }

            const d = p.dist / W;
            const dOut = (p.outDist != null ? p.outDist : p.dist) / W;
            const k = keys[i];
            const paths = [k.in.map(([f, v]) => [f, v * d]), k.out.map(([f, v]) => [f, v * dOut])];
            if (FUSION.chain) {
                body += toolBlock(`${n}In`, FUSION.vector, { Origin: tp.center, Distance: { spline: `${n}InDist` }, Angle: p.in, ImageAspect: aspect }) +
                    spline(`${n}InDist`, paths[0], false) +
                    toolBlock(`${n}Out`, FUSION.vector, { Origin: { op: `${n}In`, src: FUSION.vectorOut }, Distance: { spline: `${n}OutDist` }, Angle: p.out, ImageAspect: aspect }) +
                    spline(`${n}OutDist`, paths[1], false);
            } else {
                // One Vector Result: the angle steps from in to out while the word rests (Distance 0).
                // In a squeezed clip the in-whip finishes first and the out-whip follows it.
                const step = Math.max(k.timing.outAt, k.timing.inAt + k.timing.inLen);
                const shift = step - k.timing.outAt;
                body += toolBlock(`${n}Path`, FUSION.vector, { Origin: tp.center, Distance: { spline: `${n}Dist` }, Angle: { spline: `${n}Angle` }, ImageAspect: aspect }) +
                    spline(`${n}Dist`, k.in.filter(([f]) => f < step).map(([f, v]) => [f, v * d]).concat(k.out.map(([f, v]) => [f + shift, v * dOut])), false) +
                    spline(`${n}Angle`, [[0, p.in], [step, p.out]], true);
            }
            let word = n;
            if (s.shutter > 0) {
                // The smear lies along the In angle until the word sets out to leave, then along the Out
                // one, as the Inspector has them.
                const m = FUSION.smear;
                const rest = k.out.filter(([, v]) => !v).pop();
                const turn = rest ? Math.max(0, Math.round(rest[0])) : 0;
                const mix = look.light ? 1 : 0;
                word = `${n}Smear`;
                body += toolBlock(word, m.tool, {
                    Input: { op: n, src: 'Output' }, [m.length]: { spline: `${n}SmearLength` },
                    [m.angle]: { value: p.in, expr: FUSION.chain ? `iif(time < ${turn}, ${n}In.Angle, ${n}Out.Angle)` : `${n}Path.Angle` },
                    [m.mix]: i ? { value: mix, expr: `W1Smear.${m.mix}` } : mix
                }) + spline(`${n}SmearLength`, smearKeys(paths, duration, s.shutter), false);
            }
            body += spline(`${n}Fade`, k.opacity, false) + mergeTool(`Merge${i + 1}`, last, word, { Blend: { spline: `${n}Fade` } });
            last = `Merge${i + 1}`;
        });

        const published = [];
        if (lead >= 0) published.push([name(lead), 'Font', { ControlGroup: 1 }], [name(lead), 'Style', { ControlGroup: 1 }]);
        if (tint >= 0) published.push([name(tint), 'Red1', { Name: 'Text Color', ControlGroup: 2 }], [name(tint), 'Green1', { ControlGroup: 2 }], [name(tint), 'Blue1', { ControlGroup: 2 }]);
        published.push(['Place', 'Size', { Name: 'Size', Default: 1 }], ['Place', 'Center', { Name: 'Position' }]);
        if (placed.length) published.push(['W1', b.on, { Name: 'Motion Blur' }], ['W1', b.shutter, { Name: 'Shutter Angle' }]);
        // Each word's place (a point: a crosshair in the viewer, with the Edit page's Fusion
        // Overlay on), size and whip angles, each resetting to what Cap-o-matic gave it.
        placed.forEach((p, i) => {
            const n = name(i);
            const tp = whip.textPlus(p, W, H);
            published.push([FUSION.chain ? `${n}In` : `${n}Path`, 'Origin', { Name: `Word ${i + 1} Position`, DefaultX: tp.center[0], DefaultY: tp.center[1] }],
                [n, 'Size', { Name: `Word ${i + 1} Size`, Default: tp.size }]);
            if (FUSION.chain) published.push([`${n}In`, 'Angle', { Name: `Word ${i + 1} In`, Default: p.in }], [`${n}Out`, 'Angle', { Name: `Word ${i + 1} Out`, Default: p.out }]);
        });
        return wrap(body + placeTool(last, [s.x / 100, 1 - s.y / 100]), published, duration);
    }

    const whipSpan = (w, t, fps) => count.span(w.count, { f: Math.round(t.inAt) }, { fps, end: Math.round(t.outAt), hidden: true });
    // Each Whip word's keys, [[frame, count.slot]], or null for the words that don't count.
    function whipCounts(words, keys, look) {
        return words.map((w, i) => {
            if (!w.count) return null;
            const [f0, f1] = whipSpan(w, keys[i].timing, look.fps);
            const slot = (u) => count.slot(w.count, u, (digitsOf(look, w.emph) || {}).blank);
            const out = f0 > 0 ? [[0, slot(0)]] : [];
            // Half a frame early: the word's motion blur looks a little to both sides of the frame, and
            // with a key right on it drew the last number over the new one (seen in Resolve, 2026-12-25).
            for (let f = f0; f <= f1; f++) out.push([f ? f - 0.5 : 0, slot((f - f0) / (f1 - f0))]);
            return out;
        });
    }

    // The word positions in a Whip comp read back from Resolve (ExportFusionComp), where the editor
    // may have dragged them: each word's text and its Text+ Center at rest, in Fusion's units, after
    // the caption's own Position and Size (Place). Null when the comp isn't a Whip caption.
    function readWhip(text) {
        const blocks = toolBlocks(text);
        const own = (name) => {
            const bl = blocks.find((x) => x.name === name);
            return bl ? text.slice(bl.at, bl.end) : null;
        };
        const point = (src, key) => {
            const m = new RegExp(`\\n\\t*${key}\\s*=\\s*Input\\s*\\{\\s*Value\\s*=\\s*\\{\\s*(-?[\\d.e-]+),\\s*(-?[\\d.e-]+)\\s*\\}`).exec(src || '');
            return m ? [Number(m[1]), Number(m[2])] : null;
        };
        const number = (src, key, dflt) => {
            const m = new RegExp(`\\n\\t*${key}\\s*=\\s*Input\\s*\\{\\s*Value\\s*=\\s*(-?[\\d.e-]+)`).exec(src || '');
            return m ? Number(m[1]) : dflt;
        };
        const place = own('Place');
        const pivot = point(place, 'Pivot') || [0.5, 0.5];
        const center = point(place, 'Center') || [0.5, 0.5];
        const size = number(place, 'Size', 1);
        const words = [];
        for (let i = 1; own(`W${i}`); i++) {
            const t = /\n\t*StyledText\s*=\s*Input\s*\{\s*Value\s*=\s*"((?:[^"\\]|\\.)*)"/.exec(own(`W${i}`));
            // A number that counts: the last text it's keyed to, through its styling (Fusion names
            // the splines its own way once it saves the comp).
            const source = (name, key) => (new RegExp(`\\n\\t*${key}\\s*=\\s*Input\\s*\\{\\s*SourceOp\\s*=\\s*"([^"]+)"`).exec(own(name) || '') || [])[1];
            const last = (own(source(source(`W${i}`, 'StyledText'), 'Text')) || '').match(/Value\s*=\s*Text\s*\{\s*Value\s*=\s*"(?:[^"\\]|\\.)*"/g);
            const said = t ? t[1] : last ? /"((?:[^"\\]|\\.)*)"$/.exec(last[last.length - 1])[1] : null;
            const vector = own(`W${i}In`) || own(`W${i}Path`);
            if (said == null || !vector) return null;
            // Fusion leaves out an input at its default ({ 0.5, 0.5 }); a keyed one links a spline
            // instead, which isn't a place to keep (center null: left alone).
            const keyed = /\n\t*Origin\s*=\s*Input\s*\{\s*SourceOp/.test(vector);
            const origin = keyed ? null : point(vector, 'Origin') || [0.5, 0.5];
            // The Transform scales about its Pivot and moves the pivot by Center's offset from the middle.
            const at = origin && origin.map((v, k) => pivot[k] + (v - pivot[k]) * size + (center[k] - 0.5));
            // The word's own Text+ Size (Word N Size in the Inspector), before the caption's Size;
            // keyed: null, left alone. Fusion leaves out Text+'s default, 0.08.
            const tp = own(`W${i}`);
            const sizeKeyed = /\n\t*Size\s*=\s*Input\s*\{\s*SourceOp/.test(tp);
            // Word N In and Out: the in and out Vectors' Angle (chained ones only; a keyed or stepped
            // angle, or one Vector per word, is null). Fusion leaves out its default, 0.
            const angle = (src) => (!src || /\n\t*Angle\s*=\s*Input\s*\{\s*SourceOp/.test(src) ? null : number(src, 'Angle', 0));
            words.push({
                text: said.replace(/\\n/g, '\n').replace(/\\(.)/g, '$1'), center: at, size: sizeKeyed ? null : number(tp, 'Size', 0.08),
                in: angle(own(`W${i}In`)), out: angle(own(`W${i}Out`))
            });
        }
        return words.length ? words : null;
    }

    // ------------------------------------------------------------ bring-your-own templates

    // Tool headers ("Name = Type {"), at any depth so tools inside macros count too. A tool's
    // block runs until the next header at the same or a shallower indentation.
    const HEADER = /\n(\t*)([A-Za-z_]\w*|\["[^"]+"\])\s*=\s*([A-Z]\w*|ofx\.[\w.]+)\s*\{/g;
    const NOT_TOOLS = new Set(['Input', 'InstanceInput', 'InstanceOutput', 'OperatorInfo', 'FuID', 'Gradient', 'Polyline', 'StyledText', 'Text', 'Number']);

    function toolBlocks(text) {
        const heads = [];
        let m;
        HEADER.lastIndex = 0;
        while ((m = HEADER.exec(text))) {
            if (!NOT_TOOLS.has(m[3])) heads.push({ indent: m[1].length, name: m[2], type: m[3], at: m.index });
        }
        return heads.map((h, i) => {
            const next = heads.slice(i + 1).find((x) => x.indent <= h.indent);
            return Object.assign(h, { end: next ? next.at : text.length });
        });
    }

    function setInputIn(text, block, key, valueSrc) {
        const region = text.slice(block.at, block.end);
        const re = new RegExp(`(\\n\\t*${key}\\s*=\\s*)Input\\s*\\{[^{}]*(\\{[^{}]*\\}[^{}]*)?\\}`);
        let next;
        if (re.test(region)) next = region.replace(re, `$1${valueSrc}`);
        else next = region.replace(/Inputs\s*=\s*\{/, (m) => `${m}\n\t\t\t\t${key} = ${valueSrc},`);
        return text.slice(0, block.at) + next + text.slice(block.end);
    }

    // Like setInputIn, for an input nested any depth (the CLS styling table). src is the whole
    // "Key = Input { … }," text.
    function setDeepInputIn(text, block, key, src) {
        const region = text.slice(block.at, block.end);
        const m = new RegExp(`\\n\\t*${key}\\s*=\\s*Input\\s*\\{`).exec(region);
        let next;
        if (m) {
            let depth = 0;
            let i = m.index + m[0].length - 1;
            for (; i < region.length; i++) {
                const ch = region[i];
                if (ch === '"') {
                    for (i++; i < region.length && region[i] !== '"'; i++) if (region[i] === '\\') i++;
                } else if (ch === '{') depth++;
                else if (ch === '}' && --depth === 0) break;
            }
            const end = region[i + 1] === ',' ? i + 2 : i + 1;
            next = region.slice(0, m.index) + '\n' + src.replace(/\n$/, '') + region.slice(end);
        } else {
            next = region.replace(/Inputs\s*=\s*\{/, (x) => `${x}\n${src.replace(/\n$/, '')}`);
        }
        return text.slice(0, block.at) + next + text.slice(block.end);
    }

    // Text+ roles a bin template can name (docs/TEMPLATE-CONTRACT.md): the whole caption, the
    // caption revealed word by word, and the spoken word alone. Without any, the template's first
    // Text+ plays CapText.
    const ROLES = ['CapText', 'CapReveal', 'CapActive'];

    // Puts the caption into an exported template comp. Every role Text+ gets the text; emphasis
    // goes in through character-level styling (the node's own CLS modifier if its text has one —
    // its styling is replaced, being tied to the sample text — otherwise a new one); CapReveal and
    // CapActive get stepped write-on keys per word.
    function fromTemplate(templateText, caption, clip, look) {
        const { text, words } = prepare(caption, clip.start, look);
        const N = Math.max(1, text.length);
        const duration = Math.max(1, clip.end - clip.start);
        const emphOf = (w) => (w.emph ? Object.assign({}, w.emph, look.emphOverride || {}) : null);
        const at = (w, k) => (k === 0 ? 0 : w.f);
        let out = templateText;
        const texts = toolBlocks(out).filter((b) => b.type === 'TextPlus');
        let roles = ROLES.filter((role) => texts.some((b) => b.name === role)).map((role) => ({ role, name: role }));
        if (!roles.length) {
            if (!texts.length) throw new Error('This template has no Text+ to put the caption in.');
            roles = [{ role: 'CapText', name: texts[0].name }];
        }
        const find = (name) => toolBlocks(out).find((b) => b.name === name);
        // The layer that draws the glyphs first carries the shadow and the emphasis colors;
        // CapActive sits on top of it and keeps the template's own color for the spoken word.
        const ground = roles.find((r) => r.role !== 'CapActive') || roles[0];
        const splines = [];

        for (const r of roles) {
            const own = out.slice(find(r.name).at, find(r.name).end);
            // Emphasis sizes and the shadow offset count in the Text+ size; a kept template size
            // is read back (0.08 is Text+'s default).
            const keptSize = /\n\t*Size\s*=\s*Input\s*\{\s*Value\s*=\s*([\d.]+)/.exec(own);
            const textSize = look.keepTemplate ? (keptSize ? Number(keptSize[1]) : 0.08) : look.size || 0.075;
            const rows = clsRows(words, { size: textSize, colors: r.role !== 'CapActive' || roles.length === 1, emphOf });
            const linked = /StyledText\s*=\s*Input\s*\{\s*SourceOp\s*=\s*"([^"]+)"/.exec(own);
            const mod = linked && find(linked[1]);
            if (mod) {
                out = setInputIn(out, mod, 'Text', input(text));
                if (mod.type === 'StyledTextCLS') out = setDeepInputIn(out, find(mod.name), 'CharacterLevelStyling', clsInput(rows, 4));
            } else if (rows.length) {
                const modName = `${r.role}CLS`;
                const block = find(r.name);
                out = out.slice(0, block.at) + '\n' + clsTool(modName, text, rows).replace(/\n$/, '') + out.slice(block.at);
                out = setInputIn(out, find(r.name), 'StyledText', input({ mod: modName }));
            } else {
                out = setInputIn(out, find(r.name), 'StyledText', input(text));
            }
            if (!look.keepTemplate) {
                out = setInputIn(out, find(r.name), 'Size', input(look.size || 0.075));
                out = setInputIn(out, find(r.name), 'Center', input([(look.x == null ? 50 : look.x) / 100, 1 - (look.y == null ? 75 : look.y) / 100]));
            }
            // The shadow replaces that Text+'s own shadow element, if the template had one.
            if (look.shadow && r === ground) {
                for (const [k, v] of Object.entries(shadowInputs(look.shadow, textSize))) out = setInputIn(out, find(r.name), k, input(v));
            }
            if (r.role === 'CapReveal' && words.length) {
                // Each word appears when it's spoken and stays.
                splines.push(spline(`${r.name}End`, words.map((w, k) => [at(w, k), endAt(w.e, N)]), true));
                out = setInputIn(out, find(r.name), 'Start', input(0));
                out = setInputIn(out, find(r.name), 'End', input({ spline: `${r.name}End` }));
            }
            if (r.role === 'CapActive' && words.length) {
                splines.push(spline(`${r.name}Start`, words.map((w, k) => [at(w, k), startAt(w.s, N)]), true));
                splines.push(spline(`${r.name}End`, words.map((w, k) => [at(w, k), endAt(w.e, N)]), true));
                out = setInputIn(out, find(r.name), 'Start', input({ spline: `${r.name}Start` }));
                out = setInputIn(out, find(r.name), 'End', input({ spline: `${r.name}End` }));
            }
        }
        if (splines.length) {
            const first = find(roles[0].name);
            out = out.slice(0, first.at) + '\n' + splines.join('').replace(/\n$/, '') + out.slice(first.at);
        }
        out = out.replace(/RenderRange\s*=\s*\{[^}]*\}/, `RenderRange = { 0, ${duration - 1} }`)
            .replace(/GlobalRange\s*=\s*\{[^}]*\}/, `GlobalRange = { 0, ${duration - 1} }`);
        return out;
    }

    // ------------------------------------------------------------ viewer guide

    // The safe-zone mask for 9:16 timelines, drawn in Fusion: coloured zones and labels where the
    // short-form apps put their buttons and text, held for the whole clip and merged at `opacity`
    // over a transparent frame. No image file: a Loader in a comp makes Resolve add the file to the
    // Media Pool every time, so the mask used to leave copies behind. The panel's preview draws the
    // same zones (maskSvg).
    // opts: { width, height, duration, opacity (0–1), net (MASK_NETS) }
    // Layout in pixels at 1080×1920 (left, top, right, bottom), scaled to the timeline's width.
    //
    // What each app covers, one mask per app (owner, 2026-12-25: one for all of them wasn't accurate):
    // safe is the box it leaves clear, less the button column, a corner at the bottom right: [left, top]
    // of it. Posts first, then ads, which cover more (a button, a longer text).
    // Posts: measured on the owner's phone (2:1, three-button bar, 2026-12-25). It shows the video's whole
    // width and cuts some height; the figures hold whether it cuts both ends or only the bottom one. The
    // sides are the ads' (a taller phone may crop there).
    //   instagram     the name row at the bottom (one line of text under it), the buttons from the heart
    //   youtube       the search suggestion over the name, which not every Short has (without it, 1520)
    //   both          what's safe on the two
    // Ads: the box each app publishes.
    //   instagramAds  Meta's diagram for Reels, Stories and Facebook: 14 % top, 35 % bottom, 6 % sides, and
    //                 a corner of 21 × 40 % (facebook.com/business/help/980593475366490, read 2026-12-25)
    //   youtubeAds    Google's overlay for vertical video, measured (youtubesafezoneoverlay_vertical_final.png,
    //                 support.google.com/google-ads/answer/13547298, 2026-12-25)
    //   tiktokAds     its in-feed template as others measured it (adkit.so, yosefk.me, October 2026): TikTok
    //                 only publishes files to download. Not checked against them.
    //   allAds        what's safe on the three
    const MASK_NETS = {
        instagram: { name: 'INSTAGRAM', safe: [65, 180, 1015, 1530], column: [950, 630] },
        youtube: { name: 'YOUTUBE SHORTS', safe: [48, 200, 1032, 1400], column: [920, 800] },
        both: { name: 'INSTAGRAM + YOUTUBE', safe: [65, 200, 1015, 1400], column: [920, 630] },
        instagramAds: { name: 'INSTAGRAM + FACEBOOK ADS', safe: [65, 269, 1015, 1248], column: [853, 1152] },
        youtubeAds: { name: 'YOUTUBE ADS', safe: [48, 288, 888, 1248], column: null },
        tiktokAds: { name: 'TIKTOK ADS', safe: [120, 240, 960, 1260], column: [780, 840] },
        allAds: { name: 'ALL ADS', safe: [120, 288, 888, 1248], column: [780, 840] }
    };
    const maskNet = (net) => (Object.prototype.hasOwnProperty.call(MASK_NETS, net) ? net : 'both');
    // Where the subtitle zone starts, over the bottom edge the app leaves clear.
    const subtitlesTop = (bottom) => Math.min(1069, bottom - 248);
    // Colours (docs/BRAND.md section 11, 2026-10-16): blocked areas in the brand's ink, secondary text in
    // Night blue, the centre of attention in paper, the subtitle zone in Cap-o-matic's HUD orange.
    // `opacity` is each zone's share of the mask's own: the blocked areas full (ink at the mask's 70 %
    // darkens the video clearly; at 40 % it vanished on footage, owner 2026-10-16), the others 0.55,
    // about 40 % in the viewer, so the shot shows through them. Labels are drawn at the full mask opacity.
    // The coloured ones are ours, not the apps': inside the safe box and even about the middle, where
    // captions sit, so as wide as its narrower side.
    function maskZones(net) {
        const { safe: [l, t, r, b], column } = MASK_NETS[maskNet(net)];
        const half = (right) => Math.min(540 - l, right - 540);
        const wide = half(r);
        const low = half(column ? column[0] : r);
        const blocked = [[0, 0, 1080, t], [0, t, l, b], [r, t, 1080, b], [0, b, 1080, 1920]];
        if (column) blocked.push([column[0], column[1], r, b]);
        return blocked.map((box) => ({ box, color: '#18181B', opacity: 1 })).concat([
            { box: [540 - wide, 304, 540 + wide, 404], color: '#9DB4E0', opacity: 0.55 },
            { box: [270, 424, 810, 964], color: '#F4F4F5', opacity: 0.55, round: true },
            { box: [540 - low, subtitlesTop(b), 540 + low, b], color: '#FF8A1F', opacity: 0.55 }
        ]);
    }
    function maskLabels(net) {
        const { name, safe: [, t, , b] } = MASK_NETS[maskNet(net)];
        return [
            { text: 'BLOCKED', at: [540, t / 2], color: '#A1A1AA' },
            { text: 'SECONDARY TEXT', at: [540, 354], color: '#2B3E6B' },
            { text: 'CENTER OF\nATTENTION', at: [540, 694], color: '#52525B' },
            { text: 'SUBTITLES', at: [540, (subtitlesTop(b) + b) / 2], color: '#18181B' },
            { text: `BLOCKED\n${name}`, at: [540, (b + 1920) / 2], color: '#A1A1AA' }
        ];
    }
    // The panel preview's mask: the labels are Montserrat Medium at the comp's Text+ size (Montserrat's
    // line is about 1.22 em). The panel shows the whole at the mask's opacity (css .pv-guide).
    const MASK_TEXT = 0.075;
    function maskSvg(net) {
        const f = (n) => String(+n.toFixed(2));
        const line = 0.8 * MASK_TEXT * 1080;
        const zones = maskZones(net).map((z) => {
            const [x0, y0, x1, y1] = z.box;
            const paint = `fill="${z.color}"${z.opacity < 1 ? ` opacity="${z.opacity}"` : ''}/>`;
            return z.round
                ? `<ellipse cx="${f((x0 + x1) / 2)}" cy="${f((y0 + y1) / 2)}" rx="${f((x1 - x0) / 2)}" ry="${f((y1 - y0) / 2)}" ${paint}`
                : `<rect x="${f(x0)}" y="${f(y0)}" width="${f(x1 - x0)}" height="${f(y1 - y0)}" ${paint}`;
        });
        const labels = maskLabels(net).map((l) => {
            const rows = l.text.split('\n');
            const top = l.at[1] - ((rows.length - 1) * line) / 2;
            return `<text fill="${l.color}">${rows.map((row, i) => `<tspan x="${l.at[0]}" y="${f(top + i * line)}">${row}</tspan>`).join('')}</text>`;
        });
        return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1080 1920" width="1080" height="1920">' + zones.join('') +
            `<g font-family="Montserrat, sans-serif" font-weight="500" font-size="${f(line / 1.22)}" text-anchor="middle" dominant-baseline="central">${labels.join('')}</g></svg>`;
    }

    function guide(opts) {
        const last = Math.max(1, opts.duration) - 1;
        const W = opts.width;
        const H = opts.height;
        const k = W / 1080;
        const tools = [];
        const merge = (name, bg, fg, extra) => `\t\t${name} = Merge {\n\t\t\tInputs = {\n` +
            `\t\t\t\tBackground = Input { SourceOp = ${lua(bg)}, Source = "Output", },\n` +
            `\t\t\t\tForeground = Input { SourceOp = ${lua(fg)}, Source = "Output", },\n` +
            Object.entries(extra || {}).map(([key, v]) => `\t\t\t\t${key} = ${input(v)},\n`).join('') +
            `\t\t\t},\n\t\t},\n`;
        tools.push(toolBlock('Frame', 'Background', {
            GlobalOut: last, Width: W, Height: H, UseFrameFormatSettings: 0,
            TopLeftRed: 0, TopLeftGreen: 0, TopLeftBlue: 0, TopLeftAlpha: 0
        }));
        let prev = 'Frame';
        maskZones(opts.net).forEach((z, i) => {
            const [x0, y0, x1, y1] = z.box.map((v) => v * k);
            const w = Math.round(x1 - x0);
            const h = Math.round(y1 - y0);
            const [r, g, b] = rgb(z.color);
            const zone = `Zone${i + 1}`;
            const inputs = { GlobalOut: last, Width: w, Height: h, UseFrameFormatSettings: 0, TopLeftRed: r, TopLeftGreen: g, TopLeftBlue: b, TopLeftAlpha: 1 };
            if (z.round) {
                tools.push(toolBlock(`${zone}Shape`, 'EllipseMask', { MaskWidth: w, MaskHeight: h, PixelAspect: [1, 1], UseFrameFormatSettings: 0, Width: 1, Height: 1, Center: [0.5, 0.5] }));
                tools.push(toolBlock(zone, 'Background', inputs).replace(/\n\t\t\t\},\n\t\t\},\n$/, `,\n\t\t\t\tEffectMask = Input { SourceOp = "${zone}Shape", Source = "Mask", }\n\t\t\t},\n\t\t},\n`));
            } else {
                tools.push(toolBlock(zone, 'Background', inputs));
            }
            // Merge centres are fractions of the frame, y up.
            const place = { Center: [(x0 + x1) / 2 / W, 1 - (y0 + y1) / 2 / H] };
            if (z.opacity < 1) place.Blend = z.opacity;
            tools.push(merge(`Place${i + 1}`, prev, zone, place));
            prev = `Place${i + 1}`;
        });
        maskLabels(opts.net).forEach((l, i) => {
            const [r, g, b] = rgb(l.color);
            const label = `Label${i + 1}`;
            tools.push(textTool(label, {
                GlobalOut: last, Width: W, Height: H, UseFrameFormatSettings: 0, StyledText: l.text.replace(/\\n/g, '\n'),
                Font: 'Montserrat', Style: 'Medium', Size: MASK_TEXT, Center: [l.at[0] * k / W, 1 - (l.at[1] * k) / H],
                Red1: r, Green1: g, Blue1: b
            }));
            tools.push(merge(`Write${i + 1}`, prev, label));
            prev = `Write${i + 1}`;
        });
        // The whole mask at its opacity, over a clear frame.
        tools.push(toolBlock('Clear', 'Background', { GlobalOut: last, Width: W, Height: H, UseFrameFormatSettings: 0, TopLeftAlpha: 0 }));
        tools.push(merge('Mask', 'Clear', prev, { Blend: opts.opacity == null ? 0.7 : opts.opacity }));
        tools.push(`\t\tMediaOut1 = Saver {\n\t\t\tInputs = {\n\t\t\t\tIndex = Input { Value = "0", },\n\t\t\t\tInput = Input { SourceOp = "Mask", Source = "Output", },\n\t\t\t},\n\t\t},\n`);
        return `Composition {\n\tCurrentTime = 0,\n\tRenderRange = { 0, ${last} },\n\tGlobalRange = { 0, ${last} },\n\tTools = {\n${tools.join('')}\t},\n}\n`;
    }

    return { STYLES, FUSION, build, fromTemplate, prepare, countRuns, countEnd, countFaces, splitFaces, readWhip, guide, lua, fadeKeys, showFrame, trackingStart, driftKeys, MASK_NETS, maskNet, maskZones, maskLabels, maskSvg };
});
