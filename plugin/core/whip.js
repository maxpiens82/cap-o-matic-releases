// The Whip base style: every word of a caption whips into a place of its own along one angle,
// holds while it's spoken, and whips out along another (docs/FUSION-NOTES.md, "Whip"). Twelve
// patterns place the words; this module lays them out and times the whips for the comp (comp.js)
// and the panel's preview alike, so both move the same. Patterns are drawn on a 1080 × 1920 frame
// around the panel's stand-in speaker and scaled into the timeline's frame. The studies they come
// from: design/styles/whip.html. Pure.
(function (root, factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory(require('./fonts'));
    else (root.CapCore = root.CapCore || {}).whip = factory(root.CapCore.fonts);
})(this, function (fonts) {
    'use strict';

    const DW = 1080;
    const DH = 1920;
    // The stand-in speaker's head centre (the preview figure, its head top at 27 % of the frame).
    const HEAD = { x: 540, y: 637 };

    const rad = (d) => (d * Math.PI) / 180;
    const deg = (r) => (r * 180) / Math.PI;
    // Fusion's angle (0° right, 90° up) of the vector from `from` to (x, y), with y down.
    const angleFrom = (from, x, y) => deg(Math.atan2(from.y - y, x - from.x));
    // Any angle as (−180, 180].
    const wrap = (a) => 180 - ((((180 - a) % 360) + 360) % 360);
    const pickSpots = (spots, order, k) => order[k - 1].map((i) => spots[i]);

    // Lays a few words out on centred rows, all words of a row at one size: the widest that fits
    // `width` (design pixels), up to `maxPx`. gap: the space between words, in ems.
    function rows(list, ys, width, maxPx, gap, dirs) {
        const slots = [];
        list.forEach((row, r) => {
            const sum = row.reduce((a, w) => a + w.w1, 0) + gap * (row.length - 1);
            const px = Math.min(maxPx, width / sum);
            let x = 510 - (sum * px) / 2;
            for (const w of row) {
                slots.push(Object.assign({ x: x + (w.w1 * px) / 2, y: ys[r], align: 'center', px }, dirs(r, x + (w.w1 * px) / 2, ys[r])));
                x += (w.w1 + gap) * px;
            }
        });
        return slots;
    }

    // ------------------------------------------------------------ patterns
    // layout(words, captionIndex) returns one slot per word, in design pixels (1080 × 1920, y down):
    //   x, y        where the word rests: y is its visual centre, x its centre or (align) left/right edge
    //   maxW, maxPx the word is sized to fit: min(maxPx, maxW / its width), unless px is given
    //   in, out     the pattern's own whip angles (degrees, 0° right, 90° up): in is the side the
    //               word comes from, out the side it leaves toward
    //   tilt        degrees, counter-clockwise
    //   lead        the word whose in-whip this one rides (its row's first), if not its own
    // Words carry their metrics per pixel of font size (w1 width, asc1/desc1 ink) and chars, their
    // letter count. Every pattern
    // keeps clear of the 9:16 safe-zone mask: 208 < y < 1480, and x < 913 below y 662.

    const PATTERNS = {
        // Big words in open spots around the head, flying straight in at the speaker, spinning off.
        constellation: {
            maxWords: 5,
            layout(ws) {
                const spots = [
                    { x: 290, y: 300, maxW: 480, maxPx: 200 }, { x: 800, y: 420, maxW: 420, maxPx: 160 },
                    { x: 175, y: 820, maxW: 290, maxPx: 140 }, { x: 520, y: 1150, maxW: 740, maxPx: 230 },
                    { x: 360, y: 1390, maxW: 540, maxPx: 150 }
                ];
                return pickSpots(spots, [[3], [0, 3], [0, 1, 3], [0, 1, 2, 3], [0, 1, 2, 3, 4]], ws.length).map((s) => {
                    const a = angleFrom(HEAD, s.x, s.y);
                    return Object.assign({ align: 'center', in: a, out: a + 90 }, s);
                });
            }
        },
        // A 3 × 2 grid of boxed words above the head, filled from a shallow angle and run through.
        grid: {
            maxWords: 6,
            layout(ws) {
                const k = ws.length;
                const counts = k <= 3 ? [k] : k === 4 ? [2, 2] : [3, k - 3];
                const ys = counts.length === 1 ? [362] : [296, 430];
                const slots = [];
                counts.forEach((m, r) => {
                    for (let j = 0; j < m; j++) slots.push({ x: 540 + (j - (m - 1) / 2) * 335, y: ys[r], align: 'center', maxW: 250, maxPx: 78, in: 12, out: 192 });
                });
                return slots;
            }
        },
        // Steps down to the right across the chest, in and out along the stair.
        stairs: {
            maxWords: 4,
            layout(ws) {
                const k = ws.length;
                const a = angleFrom({ x: 0, y: 0 }, 135, 128);
                return ws.map((w, i) => {
                    const x = 80 + i * 135;
                    return { x, y: 1430 - (k - 1 - i) * 128, align: 'left', maxW: 905 - x, maxPx: 118, in: a + 180, out: a };
                });
            }
        },
        // A poster block: each word stretched to the block's width, slammed in from alternating
        // sides, blown outward from the block's centre.
        impact: {
            maxWords: 3,
            layout(ws) {
                const BW = 780, TOP = 1000, BOTTOM = 1470, GAP = 22;
                let px = ws.map((w) => Math.min(340, BW / w.w1));
                let hs = ws.map((w, i) => (w.asc1 + w.desc1) * px[i]);
                const total = hs.reduce((a, b) => a + b, 0) + GAP * (ws.length - 1);
                const k = Math.min(1, (BOTTOM - TOP) / total);
                px = px.map((p) => p * k);
                hs = hs.map((h) => h * k);
                const top = BOTTOM - total * k;
                const cy = (top + BOTTOM) / 2;
                let y = top;
                return ws.map((w, i) => {
                    const c = y + hs[i] / 2;
                    y += hs[i] + GAP * k;
                    return { x: 510, y: c, align: 'center', px: px[i], in: i % 2 ? 0 : 180, out: deg(Math.atan2(cy - c, (i % 2 ? 1 : -1) * 200)) };
                });
            }
        },
        // Two rows meeting in the middle: the top row drops in, the bottom row rises; they shear apart.
        press: {
            maxWords: 5,
            layout(ws) {
                const split = Math.ceil(ws.length / 2);
                const list = ws.length === 1 ? [ws] : [ws.slice(0, split), ws.slice(split)];
                const ys = list.length === 1 ? [1250] : [1172, 1334];
                return rows(list, ys, 800, 140, 0.28, (r) => (r === 0 ? { in: 90, out: 180 } : { in: 270, out: 0 }));
            }
        },
        // An arc over the head, swept clockwise, drifting outward.
        halo: {
            maxWords: 3,
            layout(ws) {
                const k = ws.length, R = 350;
                const angles = [[90], [125, 55], [150, 90, 30]][k - 1];
                const maxW = [600, 380, 330][k - 1];
                return angles.map((a) => ({ x: HEAD.x + R * Math.cos(rad(a)), y: HEAD.y - R * Math.sin(rad(a)), align: 'center', maxW, maxPx: 96, in: a + 90, out: a }));
            }
        },
        // Left and right of the face in turn, each word from its own side, falling away outward.
        zigzag: {
            maxWords: 5,
            layout(ws) {
                const ys = [300, 405, 510, 615, 745];
                return ws.map((w, i) => (i % 2
                    ? { x: 680, y: ys[i], align: 'left', maxW: 360, maxPx: 110, in: 0, out: 305 }
                    : { x: 400, y: ys[i], align: 'right', maxW: 360, maxPx: 110, in: 180, out: 235 }));
            }
        },
        // An upside-down pyramid above the head: words converge on its tip and split to the sides.
        funnel: {
            maxWords: 6,
            layout(ws) {
                const counts = [[1], [2], [2, 1], [3, 1], [3, 2], [3, 2, 1]][ws.length - 1];
                const widths = { 3: 960, 2: 660, 1: 380 }, GAP = 0.3, TIP = { x: 540, y: 600 };
                const slots = [];
                let at = 0;
                counts.forEach((m, r) => {
                    const row = ws.slice(at, at + m);
                    at += m;
                    const sum = row.reduce((a, w) => a + w.w1, 0) + GAP * (m - 1);
                    const px = Math.min(r === 2 ? 90 : 96, widths[m] / sum);
                    let x = 540 - (sum * px) / 2;
                    for (const w of row) {
                        const cx = x + (w.w1 * px) / 2, y = 265 + r * 105;
                        slots.push({ x: cx, y, align: 'center', px, in: angleFrom(TIP, cx, y), out: cx < 500 ? 180 : cx > 580 ? 0 : 90 });
                        x += (w.w1 + GAP) * px;
                    }
                });
                return slots;
            }
        },
        // A loud collage: three scattered templates in turn, tilted words, an angle per word.
        collage: {
            maxWords: 5,
            layout(ws, gi) {
                const T = [
                    [[280, 330, 460, 190, -6], [790, 470, 400, 130, 5], [200, 860, 300, 110, -4], [520, 1180, 740, 220, 3], [330, 1400, 500, 120, -3]],
                    [[760, 320, 470, 170, 4], [230, 500, 340, 140, -7], [180, 860, 300, 110, 6], [480, 1140, 760, 240, -3], [640, 1400, 480, 130, 5]],
                    [[540, 290, 800, 150, -2], [870, 520, 300, 110, -5], [180, 760, 300, 120, 6], [440, 1170, 720, 210, 4], [720, 1400, 360, 130, -6]]
                ][gi % 3].map(([x, y, maxW, maxPx, tilt]) => ({ x, y, maxW, maxPx, tilt }));
                return pickSpots(T, [[3], [0, 3], [0, 1, 3], [0, 1, 2, 3], [0, 1, 2, 3, 4]], ws.length).map((s, i) => {
                    const a = (gi * 97 + i * 137 + 23) % 360;
                    return Object.assign({ align: 'center', in: a, out: a + 145 }, s);
                });
            }
        },
        // The corners of the safe area, framing the speaker: in from the corner, out to the side.
        frame: {
            maxWords: 4,
            layout(ws) {
                const spots = [
                    { x: 60, y: 285, align: 'left', maxW: 460, in: 135, out: 180 }, { x: 1020, y: 285, align: 'right', maxW: 460, in: 45, out: 0 },
                    { x: 60, y: 1415, align: 'left', maxW: 420, in: 225, out: 180 }, { x: 905, y: 1415, align: 'right', maxW: 420, in: 315, out: 0 }
                ];
                return pickSpots(spots, [[0], [0, 3], [0, 1, 3], [0, 1, 2, 3]], ws.length).map((s) => Object.assign({ maxPx: 96 }, s));
            }
        },
        // The everyday one: one or two centred lines in the subtitle zone, a short flick up into place.
        // Also takes any caption longer than its own pattern holds.
        line: {
            maxWords: 6,
            layout(ws) {
                const n = ws.length;
                const split = n <= 3 ? n : Math.ceil(n / 2);
                const list = split === n ? [ws] : [ws.slice(0, split), ws.slice(split)];
                const ys = list.length === 1 ? [1240] : [1180, 1300];
                return rows(list, ys, 800, 100, 0.3, () => ({ in: 290, out: 110 }));
            }
        },
        // One huge word at a time over the chest, each a fifth of a turn on from the last, punching through.
        punch: {
            maxWords: 1,
            // One word at a time: a short rest before it punches out (the study's).
            hold: 2,
            layout(ws, gi) {
                const a = (gi * 72 + 200) % 360;
                return ws.map(() => ({ x: 510, y: 1190, align: 'center', maxW: 800, maxPx: 300, in: a, out: a + 180 }));
            }
        },
        // A left-aligned block of one or two rows in the upper third, as in a real-estate reel the
        // owner sent (2026-11-10): a row's first word slides it out of the block's middle (the top
        // row up, the bottom one down) and the words after it ride that slide, or, once it has
        // landed, only fade in where they rest; the rows leave away from each other. Short words
        // (two letters or fewer) are drawn smaller, on the row's baseline. The rows split where their
        // widths come out closest (a tie goes to the longer top row, as in the reel); a row wider
        // than the block shrinks to fit it.
        stack: {
            maxWords: 4,
            // Half a second at 30 fps with the whole block in before the rows leave, room allowing
            // (the owner, 2026-11-10: the words should stay a bit longer).
            hold: 15,
            layout(ws) {
                const LEFT = 160, TOP = 550, BW = 740, MAX_PX = 152, GAP = 0.1, LEAD = 0.2, SMALL = 0.77;
                const small = (w) => (w.chars <= 2 ? SMALL : 1);
                const width = (row) => row.reduce((a, w) => a + w.w1 * small(w), 0) + GAP * (row.length - 1);
                let counts = [ws.length];
                if (ws.length > 1) {
                    let best = Infinity;
                    for (let k = ws.length - 1; k >= 1; k--) {
                        const worst = Math.max(width(ws.slice(0, k)), width(ws.slice(k)));
                        if (worst < best - 1e-9) {
                            best = worst;
                            counts = [k, ws.length - k];
                        }
                    }
                }
                const slots = [];
                let at = 0;
                let top = TOP;
                counts.forEach((m, r) => {
                    const row = ws.slice(at, at + m);
                    const px = Math.min(MAX_PX, BW / width(row));
                    const base = top + Math.max(...row.map((w) => w.asc1 * small(w))) * px;
                    const dir = counts.length === 1 || r === 0 ? { in: 270, out: 90 } : { in: 90, out: 270 };
                    let x = LEFT;
                    row.forEach((w, j) => {
                        const wp = px * small(w);
                        slots.push(Object.assign({ x, y: base - ((w.asc1 - w.desc1) * wp) / 2, align: 'left', px: wp, lead: at }, dir));
                        x += w.w1 * wp + GAP * px;
                    });
                    top = base + Math.max(...row.map((w) => w.desc1 * small(w))) * px + LEAD * px;
                    at += m;
                });
                return slots;
            }
        },
        // Size hierarchy, the "viral realtor captions" look (research 2026-11-28,
        // design/research/real-estate-captions): every key word on its own big row, the small words
        // between them ("de la", "our", "and") together on small rows, all centred in a block in the
        // upper middle. The longest key word is the accent (whip setting `accent`). Big rows rise into
        // place, small ones drop in; each row rides its first word.
        tiers: {
            maxWords: 5,
            hold: 12,
            layout(ws) {
                const CX = 510, BW = 760, CY = 640, TOP_MIN = 240, MAX_H = 760, KEY_PX = 200, SMALL_PX = 66, GAP = 0.1;
                const small = tiersSmall(ws);
                const rowsOf = [];
                ws.forEach((w, i) => {
                    const last = rowsOf[rowsOf.length - 1];
                    if (small[i] && last && last.small) last.idx.push(i);
                    else rowsOf.push({ small: small[i], idx: [i] });
                });
                const width = (row) => row.idx.reduce((a, i) => a + ws[i].w1, 0) + GAP * (row.idx.length - 1);
                rowsOf.forEach((row) => {
                    row.px = Math.min(row.small ? SMALL_PX : KEY_PX, BW / width(row));
                    row.asc = Math.max(...row.idx.map((i) => ws[i].asc1)) * row.px;
                    row.desc = Math.max(...row.idx.map((i) => ws[i].desc1)) * row.px;
                });
                const lead = (row) => (row.small ? 0.06 : 0.12) * row.px;
                let height = rowsOf.reduce((a, r, k) => a + r.asc + r.desc + (k ? lead(r) : 0), 0);
                // Too tall (five key words): everything shrinks together.
                const k = height > MAX_H ? MAX_H / height : 1;
                if (k < 1) {
                    rowsOf.forEach((r) => {
                        r.px *= k;
                        r.asc *= k;
                        r.desc *= k;
                    });
                    height *= k;
                }
                const accent = tiersAccent(ws, small);
                const slots = new Array(ws.length);
                let top = Math.max(TOP_MIN, CY - height / 2);
                rowsOf.forEach((row, r) => {
                    if (r) top += lead(row);
                    const base = top + row.asc;
                    const dir = row.small ? { in: 90, out: 270 } : { in: 270, out: 90 };
                    let x = CX - (width(row) * row.px) / 2;
                    row.idx.forEach((i) => {
                        const w = ws[i];
                        slots[i] = Object.assign({ x, y: base - ((w.asc1 - w.desc1) * row.px) / 2, align: 'left', px: row.px, lead: row.idx[0], accent: i === accent }, dir);
                        x += (w.w1 + GAP) * row.px;
                    });
                    top = base + row.desc;
                });
                return slots;
            }
        }
    };
    const PATTERN_IDS = Object.keys(PATTERNS);

    // Words that link the key ones, drawn small by Hierarchy: articles, prepositions, pronouns and the
    // like in Spanish and English, and any other word of two letters or fewer. Never a number.
    const CONNECTORS = new Set(('de del la las el los lo un una unos unas y e o u ni a al en con por para que se su sus mi mis tu tus le les nos me te ' +
        'es son muy más mas tan como pero sin sobre este esta esto ese esa eso estos estas hay fue era ya si no ' +
        'the a an and or of to in on at for with by from our your my his her its their is are was be it this that so but as we you i me us get got just').split(' '));
    function isConnector(text, chars) {
        const t = String(text || '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
        if (!t || /\d/.test(t)) return false;
        return CONNECTORS.has(t) || (chars || t.length) <= 2;
    }

    // Hierarchy's small words; all small ("de la que"): the longest one carries the caption.
    function tiersSmall(ws) {
        const small = ws.map((w) => isConnector(w.text, w.chars));
        if (small.every(Boolean)) small[ws.reduce((b, w, i) => (w.chars > ws[b].chars ? i : b), 0)] = false;
        return small;
    }

    // Hierarchy's accent: the longest key word.
    function tiersAccent(ws, small) {
        let accent = -1;
        ws.forEach((w, i) => {
            if (!small[i] && (accent < 0 || w.chars > ws[accent].chars)) accent = i;
        });
        return accent;
    }

    // Which of a caption's placed words (texts with case and punctuation applied, empty ones
    // dropped, as layout() gets them) the style paints in its accent colour, or -1. Edit shows it
    // painted, so it can be taken off like any emphasis (owner, 2026-12-02: the yellow word of
    // Jerarquía couldn't be removed). Only text decides it, never the font.
    function accentIndex(texts, whip) {
        const s = settings(whip);
        if (s.pattern !== 'tiers' || !s.accent || !texts.length || texts.length > PATTERNS.tiers.maxWords) return -1;
        const ws = texts.map((t) => ({ text: String(t), chars: [...String(t)].length }));
        return tiersAccent(ws, tiersSmall(ws));
    }

    // ------------------------------------------------------------ settings

    // look.whip. Angles in degrees (0° right, 90° up); frames at the timeline's rate.
    //   pattern            where the words go (PATTERN_IDS)
    //   inMode, inAngle    'pattern': the pattern's own angles; 'fixed': inAngle for every word
    //   outMode, outAngle  'pattern', 'fixed' (outAngle), 'back' (out the way it came in) or
    //                      'through' (on through, opposite the way it came)
    //   distance           how far a word whips, % of the frame width (of a 9:16 frame, scaled
    //                      with the pattern)
    //   outDistance        how far it whips out, the same way; null = OUT_TIMES × distance (owner,
    //                      2026-12-04: out-whips as far as the in ones barely moved, "they just switch off")
    //   inFrames, outFrames, overshoot (% past its place before it settles), stagger (frames
    //                      between the words' out-whips)
    //   shutter            motion blur, Text+'s shutter angle in degrees; 0 = none
    //   scale, x, y        the whole pattern's size (%) and centre (% of the frame from top left)
    //   spacing            extra letter spacing, % of an em (down to −15: tighter)
    //   glow, bar          a glow behind the words, an underline bar: colours, '' = none
    //   accent             the colour of a pattern's accent word (Hierarchy's longest key word), '' = none
    const DEFAULTS = {
        pattern: 'line', inMode: 'pattern', inAngle: 290, outMode: 'pattern', outAngle: 110,
        distance: 22, outDistance: null, inFrames: 6, outFrames: 5, overshoot: 4, stagger: 1, shutter: 180,
        scale: 100, x: 50, y: 50, spacing: 0, glow: '', bar: '', accent: ''
    };
    // The out-whip's distance unless set: the in lands close, the out throws the word well away.
    const OUT_TIMES = 3;
    const OUT_MAX = 400;
    // How far the words whip out (settings, filled in), % of the frame width.
    function outDistance(s) {
        return s.outDistance == null ? Math.min(OUT_MAX, OUT_TIMES * s.distance) : s.outDistance;
    }
    const IN_MODES = ['pattern', 'fixed'];
    const OUT_MODES = ['pattern', 'fixed', 'back', 'through'];

    const isHex = (v) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
    const num = (v, lo, hi, dflt) => (typeof v === 'number' && isFinite(v) ? Math.min(hi, Math.max(lo, v)) : dflt);

    // look.whip with every key present and in range.
    function settings(w) {
        const s = w && typeof w === 'object' ? w : {};
        const D = DEFAULTS;
        const distance = num(s.distance, 0, 200, D.distance);
        return {
            pattern: PATTERN_IDS.includes(s.pattern) ? s.pattern : D.pattern,
            inMode: IN_MODES.includes(s.inMode) ? s.inMode : D.inMode,
            inAngle: num(s.inAngle, 0, 359, D.inAngle),
            outMode: OUT_MODES.includes(s.outMode) ? s.outMode : D.outMode,
            outAngle: num(s.outAngle, 0, 359, D.outAngle),
            distance,
            outDistance: s.outDistance == null ? null : num(s.outDistance, 0, OUT_MAX, null),
            inFrames: Math.round(num(s.inFrames, 1, 30, D.inFrames)),
            outFrames: Math.round(num(s.outFrames, 1, 30, D.outFrames)),
            overshoot: num(s.overshoot, 0, 50, D.overshoot),
            stagger: Math.round(num(s.stagger, 0, 10, D.stagger)),
            shutter: num(s.shutter, 0, 360, D.shutter),
            scale: num(s.scale, 30, 200, D.scale),
            x: num(s.x, 0, 100, D.x),
            y: num(s.y, 0, 100, D.y),
            spacing: num(s.spacing, -15, 50, D.spacing),
            glow: isHex(s.glow) ? s.glow : '',
            bar: isHex(s.bar) ? s.bar : '',
            accent: isHex(s.accent) ? s.accent : ''
        };
    }

    // ------------------------------------------------------------ layout

    // Rough metrics for when no font can be measured (tests; the comp of a caption the panel didn't
    // lay out): an average advance per character by family, plus Whip's letter spacing (% of an
    // em) between the letters, caps 0.72 em, the line 1.22 em.
    const ADVANCE = { Anton: 0.46, 'Bebas Neue': 0.4, Bangers: 0.5, 'Space Mono': 0.6, 'Archivo Black': 0.7, Montserrat: 0.68, Poppins: 0.64, Inter: 0.62, 'TikTok Sans': 0.58 };
    function estimate(text, family, spacing) {
        const a = ADVANCE[family] || 0.62;
        const n = Math.max(1, [...String(text)].length);
        const w1 = Math.max(0.05, a * n + ((spacing || 0) / 100) * (n - 1));
        return { w1, l1: 0, asc1: 0.72, desc1: 0.02, fasc1: 0.95, fdesc1: 0.27 };
    }

    // A word's size by hand, kept within reason; 1 when it has none.
    const SCALE_MIN = 0.25;
    const SCALE_MAX = 4;
    function wordScale(w) {
        const k = Number(w && w.scale);
        return isFinite(k) && k > 0 ? Math.min(SCALE_MAX, Math.max(SCALE_MIN, k)) : 1;
    }

    // A word's whip directions given by hand: { in, out } in degrees (0–359, as the settings'
    // angles), either one missing when the style decides it.
    function wordDir(w) {
        const d = w && w.dir;
        const angle = (v) => (typeof v === 'number' && isFinite(v) ? ((Math.round(v) % 360) + 360) % 360 : null);
        return { in: d ? angle(d.in) : null, out: d ? angle(d.out) : null };
    }

    // Where each word of a caption goes. words: [{ text, emph, at, scale, dir, noAccent }] as placed
    // (case and punctuation applied); `at` ({ x, y }, fractions of the frame from top left) is a place
    // the editor dragged the word to, `scale` a size given by hand (1 = as laid out) and `dir` its own
    // whip directions (wordDir). opts: { whip (look.whip), width, height (the timeline's frame),
    // index (the caption's, for patterns that change from caption to caption), measure(word, i) →
    // the word's metrics per pixel of font size: w1 (width), l1 (left overhang), asc1/desc1 (ink
    // above/below the baseline), fasc1/fdesc1 (the font's line above/below it) }.
    // Returns per word, in the frame's pixels (y down): text, emph, px (font size), width, cx, cy
    // (the ink's centre), asc, desc, fasc, fdesc, in, out (angles, (−180, 180]), tilt, dist (pixels),
    // lead (the index of the word whose in-whip it rides: its own, or its row's first word's).
    function layout(words, opts) {
        if (!words.length) return [];
        const s = settings(opts.whip);
        const W = opts.width || DW;
        const H = opts.height || DH;
        const fit = (Math.min(W / DW, H / DH) * s.scale) / 100;
        const ms = words.map((w, i) => Object.assign({ chars: [...String(w.text)].length, text: String(w.text) }, opts.measure ? opts.measure(w, i) : estimate(w.text, '', s.spacing)));
        let pattern = PATTERNS[s.pattern];
        // More words than the pattern holds (the phrase rules allow longer captions): two lines.
        if (ms.length > pattern.maxWords) pattern = PATTERNS.line;
        const slots = pattern.layout(ms, opts.index || 0);
        return words.map((w, i) => {
            const m = ms[i];
            const sl = slots[i];
            // Emphasis grows a word up to its slot's width; rows and blocks are already fitted to
            // theirs, so their words keep the row's size (as in the studies).
            const grow = w.emph && w.emph.size ? w.emph.size : 1;
            const pxD = sl.px != null ? sl.px : Math.min(sl.maxPx * grow, sl.maxW / m.w1);
            const wD = m.w1 * pxD;
            const cxD = sl.align === 'left' ? sl.x + wD / 2 : sl.align === 'right' ? sl.x - wD / 2 : sl.x;
            // A size the editor gave the word by hand (`scale`, 1 = as laid out), about its centre.
            const px = pxD * fit * wordScale(w);
            let cx = (W * s.x) / 100 + (cxD - DW / 2) * fit;
            let cy = (H * s.y) / 100 + (sl.y - DH / 2) * fit;
            if (w.at && isFinite(w.at.x) && isFinite(w.at.y)) {
                cx = w.at.x * W;
                cy = w.at.y * H;
            }
            // A direction given to the word by hand (`dir`: in, out) wins over the style's; out 'back'
            // and 'through' follow the word's own in.
            const own = wordDir(w);
            const into = own.in != null ? own.in : s.inMode === 'fixed' ? s.inAngle : sl.in;
            const out = own.out != null ? own.out : { fixed: s.outAngle, back: into, through: into + 180 }[s.outMode];
            // A pattern's accent word takes the accent colour, unless painted with the brush or the
            // accent was taken off it in Edit (noAccent).
            const emph = w.emph || (sl.accent && s.accent && !w.noAccent ? { color: s.accent } : null);
            return {
                text: w.text, emph, px, width: m.w1 * px, l: m.l1 * px, cx, cy,
                asc: m.asc1 * px, desc: m.desc1 * px, fasc: m.fasc1 * px, fdesc: m.fdesc1 * px,
                in: wrap(into), out: wrap(out == null ? sl.out : out), tilt: sl.tilt || 0,
                dist: (s.distance / 100) * DW * fit, outDist: (outDistance(s) / 100) * DW * fit, lead: sl.lead != null && sl.lead < i ? sl.lead : i
            };
        });
    }

    // A placed word as Text+ draws it: Size from the font's line (Text+ makes the line
    // fonts.LINE_PER_SIZE × Size × frame width) and Center in Fusion's units (0–1, y up), on the
    // middle of the font's line box, where a centred Text+ puts it, rather than the ink's.
    function textPlus(p, width, height) {
        const lineMid = p.cy + (p.asc - p.desc) / 2 - (p.fasc - p.fdesc) / 2;
        return { size: (p.fasc + p.fdesc) / (fonts.LINE_PER_SIZE * width), center: [p.cx / width, 1 - lineMid / height] };
    }

    // The other way: a word's Text+ Center (as read back from Resolve, where it was dragged) as the
    // `at` layout() takes, the ink's centre in fractions of the frame from top left.
    function fromTextPlus(center, p, width, height) {
        const lineMid = (1 - center[1]) * height;
        return { x: center[0], y: (lineMid - (p.asc - p.desc) / 2 + (p.fasc - p.fdesc) / 2) / height };
    }

    // ------------------------------------------------------------ timing

    // Share of the distance covered after u (0–1) of the in-whip: a fast exponential snap, or,
    // with overshoot, past the place by `over` (0–1) at 62 % of the whip and settling back.
    function inProgress(u, over) {
        const snap = (x) => (1 - Math.pow(2, -7 * x)) / (1 - Math.pow(2, -7));
        if (!over) return snap(u);
        if (u < 0.62) return (1 + over) * snap(u / 0.62);
        const v = (u - 0.62) / 0.38;
        return 1 + over - over * v * v * (3 - 2 * v);
    }

    // The frames of each word's whips, counted from the clip's first frame. starts: each word's
    // first frame there (words come in at least STEP frames apart). The out-whips take the clip's last frames, first word first, `stagger`
    // apart, the last one gone on the clip's last frame. When the clip ends too soon after the last
    // word lands (fast speech, the next caption straight after) the words leave together in one
    // quick whip, as long as there's room for, never under 3 frames (owner, 2026-12-04: shortened
    // and bunched 2-frame exits looked messy). Returns [{ inAt, inLen, outAt, outLen }].
    function timing(starts, clipLength, whip) {
        const s = settings(whip);
        const n = starts.length;
        const end = Math.max(1, Math.round(clipLength)) - 1;
        const inLen = s.inFrames;
        let outLen = s.outFrames;
        let st = s.stagger;
        // One word after another: a word the transcript starts on (or just after) the one before
        // comes in STEP frames after it, never later than the clip's last frame unless it already was.
        const ins = [];
        starts.forEach((f, i) => {
            const own = Math.max(0, Math.round(f));
            ins.push(i ? Math.max(own, Math.min(ins[i - 1] + STEP, end)) : own);
        });
        const landed = Math.max(...ins.map((f) => f + inLen));
        const room = end - landed;
        if (outLen + st * (n - 1) > room) {
            st = 0;
            outLen = Math.max(Math.min(MIN_OUT, outLen), Math.min(outLen, room));
            // A word starting in the clip's last frames still comes in before they all go.
            outLen = Math.min(outLen, Math.max(1, end - Math.max(...ins)));
        }
        outLen = Math.max(1, Math.min(outLen, end));
        const base = end - outLen - st * (n - 1);
        // A word that starts in the clip's last frames still shows before it goes.
        // outFull: the exit's length unsqueezed; a squeezed one runs only its first outLen frames.
        const outFull = Math.max(outLen, s.outFrames);
        return ins.map((inAt, i) => ({ inAt, inLen, outAt: Math.max(0, base + st * i, Math.min(inAt, end - outLen)), outLen, outFull }));
    }
    // The fewest frames between two words coming in.
    const STEP = 3;
    // The shortest exit a squeezed caption gets.
    const MIN_OUT = 3;

    // A frame where every word has landed and none has left yet (Test and Live in viewer park
    // Resolve's playhead there), counted from the clip's first frame.
    function restFrame(starts, clipLength, whip) {
        if (!starts.length) return 0;
        const times = timing(starts, clipLength, whip);
        const landed = Math.max(...times.map((t) => t.inAt + t.inLen));
        const leaving = Math.min(...times.map((t) => t.outAt));
        return Math.max(0, Math.min(landed + 2, leaving));
    }

    // Frames a clip needs after its last word for the out-whips, plus a few to rest on: what
    // Deliver adds to a caption's clip when the next caption leaves room (timing.finalize tail).
    // lastLength: the last word's frames; a word shorter than its in-whip lands after it ends.
    function tail(wordCount, whip, lastLength) {
        const s = settings(whip);
        const hold = PATTERNS[s.pattern].hold == null ? 6 : PATTERNS[s.pattern].hold;
        return Math.max(0, s.inFrames - (lastLength || 0)) + s.outFrames + s.stagger * Math.max(0, wordCount - 1) + hold;
    }

    // Distance keys for one word as shares of its whip distance, one key a frame (linear between,
    // so the comp and the preview agree to the sub-frame motion blur samples).
    // In: the whole distance down to 0, overshooting past it when asked; out: 0 up to the whole
    // distance, speeding up, but gently enough (power 1.5, not 2) to be seen moving from its first
    // frame: squared, an 8-frame out-whip had gone a quarter of the way at half time.
    function inKeys(t, whip) {
        const over = settings(whip).overshoot / 100;
        const keys = [];
        for (let k = 0; k <= t.inLen; k++) keys.push([t.inAt + k, 1 - inProgress(k / t.inLen, over)]);
        return keys;
    }
    // A squeezed exit (outLen short of outFull) keeps the whip's own speed: the word goes only the
    // first, slow part of the way, and fades out over it (opacityKeys). Owner, 2026-12-04: the whole
    // way in 3 frames was "a fast, abrupt end; horrendous".
    function outKeys(t) {
        const full = Math.max(t.outLen, t.outFull || 0);
        const keys = [];
        for (let k = 0; k <= t.outLen; k++) keys.push([t.outAt + k, Math.round(Math.pow(k / full, 1.5) * 1e8) / 1e8]);
        return keys;
    }

    // Opacity keys for one word: fades in from its first frame to the rest opacity and out to
    // nothing as its out-whip ends. fade: look.fade ({ on, in, out, rest }); off: on and off cleanly.
    // group: { end, landed } for the whole caption (animate): the fade-out is the look's whole
    // length, never shortened to the word's time on screen, and it never starts before every word
    // has landed. Owner, 2026-12-02: each word faded over its own time on screen, so the first ones
    // faded while the last were still coming in, too soon to be read.
    // The fade-out is the fade-in's curve backwards, down to nothing as the word's own out-whip ends
    // (owner, 2026-12-04). Timed to the caption's end instead, a word with staggered out-whips was
    // cut off part way through it.
    function opacityKeys(t, fade, group) {
        const on = fade && fade.on;
        const rest = on ? Math.min(100, Math.max(0, fade.rest == null ? 100 : fade.rest)) / 100 : 1;
        const end = t.outAt + t.outLen;
        // Starts too late to show at all (on or after the clip's last frame): never seen.
        if (end <= t.inAt) return [[0, 0]];
        let fin = on ? Math.max(0, Math.round(fade.in || 0)) : 0;
        let fout = on ? Math.max(0, Math.round(fade.out || 0)) : 0;
        if (!group) {
            const span = Math.max(1, end - t.inAt);
            if (fin + fout > span) {
                const k = span / (fin + fout);
                fin = Math.floor(fin * k);
                fout = Math.floor(fout * k);
            }
        }
        if (fout) {
            fout = Math.min(fout, end);
            if (group && group.landed != null) fout = Math.max(1, Math.min(fout, end - group.landed));
        }
        // A squeezed exit (timing: outFull) fades over all of it, fade on or off, even while the last
        // word is still landing (the exit itself overlaps it then): the word never just stops being there.
        if (group && t.outFull > t.outLen) fout = Math.max(fout, Math.min(t.outLen, end));
        const from = end - fout;
        // A word that comes in late fades in faster, to be fully there before it goes.
        if (group && fout) fin = Math.min(fin, Math.max(0, from - t.inAt));
        const rise = (x) => (fin ? rest * Math.min(1, Math.max(0, (x - t.inAt) / fin)) : x >= t.inAt ? rest : 0);
        const fall = (x) => (x >= end ? 0 : fout ? rest * Math.min(1, Math.max(0, (end - x) / fout)) : rest);
        const at = (x) => Math.round(Math.min(rise(x), fall(x)) * 1e8) / 1e8;
        // Where the value turns: the fade-in, the fade-out (or the word's end, without one), and
        // where a late word's fade-in meets its fade-out.
        const frames = fin ? [t.inAt, t.inAt + fin] : [Math.max(0, t.inAt - 1), t.inAt];
        if (fout) frames.push(from, end);
        else frames.push(end - 1, end);
        if (fin && fout && t.inAt + fin > from) frames.push(Math.round((t.inAt * fout + end * fin) / (fin + fout)));
        const keys = [];
        for (const x of [...new Set(frames.filter((f) => f >= 0 && f <= end))].sort((a, b) => a - b)) keys.push([x, at(x)]);
        return keys;
    }

    // A key list's value at frame t (linear between keys, held beyond them).
    function keysAt(keys, t) {
        if (t <= keys[0][0]) return keys[0][1];
        for (let i = 1; i < keys.length; i++) {
            const [f1, v1] = keys[i];
            if (t <= f1) {
                const [f0, v0] = keys[i - 1];
                return f1 === f0 ? v1 : v0 + ((v1 - v0) * (t - f0)) / (f1 - f0);
            }
        }
        return keys[keys.length - 1][1];
    }

    // Where a placed word is at frame t of its clip (fractional for motion-blur samples), and how
    // opaque; null when it isn't on screen. The two whips add up, like the comp's two chained
    // Vector Results.
    function wordAt(p, t, keys) {
        if (t < keys.timing.inAt || t >= keys.timing.outAt + keys.timing.outLen) return null;
        const din = keysAt(keys.in, t) * p.dist;
        const dout = t > keys.timing.outAt ? keysAt(keys.out, t) * (p.outDist != null ? p.outDist : p.dist) : 0;
        return {
            x: p.cx + din * Math.cos(rad(p.in)) + dout * Math.cos(rad(p.out)),
            y: p.cy - din * Math.sin(rad(p.in)) - dout * Math.sin(rad(p.out)),
            opacity: keysAt(keys.opacity, t),
            moving: din !== 0 || dout !== 0
        };
    }

    // Everything a caption's words do in its clip: placed words plus their keys. A word with a lead
    // rides its lead's in-whip: it shows from its own start, wherever the slide has got to by then.
    // starts: frames from the clip's start; fade: look.fade.
    function animate(placed, starts, clipLength, whip, fade) {
        const times = timing(starts, clipLength, whip);
        const shown = times.filter((t) => t.outAt + t.outLen > t.inAt);
        const group = shown.length
            ? { end: Math.max(...shown.map((t) => t.outAt + t.outLen)), landed: Math.max(...shown.map((t) => t.inAt + t.inLen)) }
            : null;
        return placed.map((p, i) => ({
            timing: times[i], in: inKeys(times[p.lead != null && p.lead < i ? p.lead : i], whip), out: outKeys(times[i]), opacity: opacityKeys(times[i], fade, group)
        }));
    }

    return {
        DESIGN: { width: DW, height: DH, head: HEAD }, PATTERNS, PATTERN_IDS, DEFAULTS, IN_MODES, OUT_MODES, OUT_MAX,
        settings, outDistance, estimate, layout, wordScale, SCALE_MIN, SCALE_MAX, wordDir, accentIndex, textPlus, fromTextPlus, inProgress, timing, restFrame, tail, inKeys, outKeys, opacityKeys, keysAt, wordAt, animate, wrap
    };
});
