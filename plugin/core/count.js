// Numbers that count up to their value ("$0" → "$185,000"): reading a number in a word, writing it
// the way the panel's language does, and the text it shows on every frame. Pure: no I/O.
//
// A counter's options, on the caption's word (word.count) as the comp and the preview take them:
//   from      the value it starts at (0)
//   lang      'es' writes 185.000,50 and 'en' 185,000.50 (owner, 2026-12-25: the panel's language
//             decides, whatever the transcription wrote)
//   zeros     true: as many digits as the final number from the start (000.000), so the line keeps
//             its width; false: the digits grow (0, 57, 1.240 …)
//   secs, easeIn, easeOut
(function (root, factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory();
    else (root.CapCore = root.CapCore || {}).count = factory();
})(this, function () {
    'use strict';

    const DEFAULTS = { on: false, secs: 1, easeIn: false, easeOut: true, zeros: true };
    const SEPARATORS = { es: { group: '.', decimal: ',' }, en: { group: ',', decimal: '.' } };
    const separators = (lang) => SEPARATORS[lang] || SEPARATORS.en;
    // More digits than this is a phone or an ID, not an amount.
    const MAX_DIGITS = 12;

    // The number in a word: { prefix, suffix, value, decimals, grouped } or null when there isn't one
    // to count (24/7, 9:30, 007, a phone number). Reads both ways of writing: the last of two
    // different marks is the decimal one; a lone mark before exactly three digits groups thousands.
    // Four digits written without a mark keep it that way (years, 1500): grouped false.
    function parse(text) {
        const m = /^(\D*)(\d(?:[\d.,]*\d)?)(\D*)$/.exec(String(text == null ? '' : text));
        if (!m) return null;
        const body = m[2];
        const marks = body.replace(/\d/g, '');
        let decimal = '';
        if (marks) {
            const last = marks[marks.length - 1];
            const same = marks.split('').every((c) => c === last);
            if (!same) {
                // 1.234,56: the last mark once, the other one before it.
                if (marks.indexOf(last) !== marks.length - 1 || new Set(marks.slice(0, -1)).size > 1) return null;
                decimal = last;
            } else if (marks.length === 1 && !/^[1-9]\d{0,2}[.,]\d{3}$/.test(body)) decimal = last;
        }
        const [whole, frac] = decimal ? [body.slice(0, body.lastIndexOf(decimal)), body.slice(body.lastIndexOf(decimal) + 1)] : [body, ''];
        const grouped = /[.,]/.test(whole);
        if (grouped && !/^\d{1,3}(?:[.,]\d{3})+$/.test(whole)) return null; // 1.2.3, a date
        const digits = whole.replace(/\D/g, '');
        if (digits.length + frac.length > MAX_DIGITS || (digits.length > 1 && digits[0] === '0')) return null;
        return { prefix: m[1], suffix: m[3], value: Number(`${digits}.${frac || 0}`), decimals: frac.length, grouped: grouped || digits.length > 4 };
    }

    // A value in a language's writing. width: pad the whole part with zeros to that many digits.
    function format(value, opts) {
        const o = opts || {};
        const mark = separators(o.lang);
        const [whole, frac] = Math.abs(value).toFixed(o.decimals || 0).split('.');
        let s = whole.padStart(o.width || 0, '0');
        if (o.grouped) s = s.replace(/\B(?=(\d{3})+$)/g, mark.group);
        return s + (frac ? mark.decimal + frac : '');
    }

    // A word's text and options as a counter: what run() and frames() take, with the final `text`.
    // Null when the word holds no number, or starts where it ends.
    function resolve(text, opts) {
        const n = opts && parse(text);
        if (!n) return null;
        const o = Object.assign({}, DEFAULTS, opts);
        const from = Number.isFinite(o.from) && o.from >= 0 ? o.from : 0;
        if (from === n.value) return null;
        const c = Object.assign({}, n, { from, to: n.value, lang: o.lang, zeros: !!o.zeros, secs: o.secs, easeIn: !!o.easeIn, easeOut: !!o.easeOut });
        c.width = format(c.to, { decimals: c.decimals }).replace(/\D.*/, '').length;
        c.text = c.prefix + format(c.to, { lang: c.lang, decimals: c.decimals, grouped: c.grouped }) + c.suffix;
        return c;
    }

    function ease(u, easeIn, easeOut) {
        const x = Math.max(0, Math.min(1, u));
        if (easeIn && easeOut) return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(2 - 2 * x, 3) / 2;
        if (easeIn) return x * x * x;
        if (easeOut) return 1 - Math.pow(1 - x, 3);
        return x;
    }

    // What the counter shows u of the way through (0–1).
    function run(c, u) {
        if (!(u < 1)) return c.text; // NaN too: a run without a frame to spare
        const v = c.from + (c.to - c.from) * ease(u, c.easeIn, c.easeOut);
        return c.prefix + format(v, { lang: c.lang, decimals: c.decimals, grouped: c.grouped, width: c.zeros ? c.width : 0 }) + c.suffix;
    }

    // The same, in a place as wide as the final number, so what comes before and after stays put
    // (owner, 2026-12-25): { text, cells, gaps, mark }. The digits and group marks still to come are
    // held with BLANKs before the suffix. cells: the [first, last] characters to draw as wide as each
    // other (digits, and the blanks that hold one). gaps: the characters that hold a mark. They go
    // before the held digits: a line's last letter takes no spacing, so it's always a cell's.
    // BLANK is a no-break space: with plain ones Text+ took what's after for another word, and a box
    // or an underline broke in two (Resolve 21.2). blank: another one, for a font without it.
    const BLANK = '\u00a0';
    function slot(c, u, blank) {
        const shown = run(c, u);
        const inner = (s) => s.slice(c.prefix.length, s.length - c.suffix.length);
        const digits = (s) => s.replace(/\D/g, '').length;
        const body = inner(shown);
        const whole = inner(c.text);
        const pad = Math.max(0, whole.length - body.length);
        const held = Math.min(pad, Math.max(0, digits(whole) - digits(body)));
        const even = [...body].map((ch) => /\d/.test(ch)).concat(Array.from({ length: pad }, (_, i) => i >= pad - held));
        const cells = [];
        const gaps = [];
        even.forEach((on, i) => {
            const at = c.prefix.length + i;
            const last = cells[cells.length - 1];
            if (on && last && last[1] === at - 1) last[1] = at;
            else if (on) cells.push([at, at]);
            else if (i >= body.length) gaps.push(at);
        });
        return { text: c.prefix + body + (blank || BLANK).repeat(pad) + c.suffix, cells, gaps, mark: separators(c.lang).group };
    }

    // When a counter runs, in clip frames: [first, last]. It lasts `secs`.
    //   hidden  the word only shows once it's spoken (Pop, Typewriter, Whip): it starts then
    //   else    the line is there from the start: it ends as the number is said, starting before
    // Without the room it runs on after the word, and it's always done HOLD before `end` (the clip's
    // end, or the frame the word leaves on), so the final number can be read; on a clip too short for
    // that, at least its last frame shows it.
    const HOLD = 0.25;
    function span(c, word, opts) {
        const fps = opts.fps || 30;
        const len = Math.max(1, Math.round(c.secs * fps));
        const start = opts.hidden ? word.f : Math.max(0, word.fe - len);
        const limit = Math.min(opts.end - 1, Math.max(start + 1, opts.end - Math.round(HOLD * fps)));
        return [start, Math.max(start, Math.min(start + len, limit))];
    }

    return { DEFAULTS, separators, parse, format, BLANK, resolve, ease, run, slot, span };
});
