// Groups words into captions using the phrase rules.
// Caption: { words: [{ text, start, end, emph: null | { color, size, font } }], lineBreak: index of the first word on line 2 | null,
//            nudgeStart, nudgeEnd } — timing comes from the words; nudges are frame offsets.
(function (root, factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory();
    else (root.CapCore = root.CapCore || {}).phrases = factory();
})(this, function () {
    'use strict';

    // perLine: maxWords counts per line (0.2.3 on); rules without it are older (presets.migrateRules).
    const DEFAULT_RULES = { maxWords: 4, maxChars: 28, lines: 1, sentenceBreak: true, pauseBreak: true, pauseSeconds: 0.4, perLine: true };
    const SENTENCE_END = /[.!?…]["'»”’)]*$/;

    function textLength(words) {
        return words.reduce((n, w, i) => n + w.text.length + (i ? 1 : 0), 0);
    }

    // Best line break for a two-line caption: both lines within maxChars and maxWords (both are
    // per line), as balanced as possible, ties going to a longer first line. Null when it fits on
    // one line or can't split.
    function bestLineBreak(words, maxChars, maxWords) {
        const perLine = maxWords || Infinity;
        if (words.length < 2 || (textLength(words) <= maxChars && words.length <= perLine)) return null;
        let best = null;
        let bestScore = Infinity;
        for (let k = 1; k < words.length; k++) {
            const a = textLength(words.slice(0, k));
            const b = textLength(words.slice(k));
            if (a > maxChars || b > maxChars || k > perLine || words.length - k > perLine) continue;
            const score = Math.abs(a - b) + (b > a ? 0.5 : 0);
            if (score < bestScore) {
                bestScore = score;
                best = k;
            }
        }
        return best;
    }

    // Max words and max characters are per line: a two-line caption holds up to twice as many.
    function fits(words, rules) {
        if (textLength(words) <= rules.maxChars && words.length <= rules.maxWords) return true;
        return rules.lines === 2 && bestLineBreak(words, rules.maxChars, rules.maxWords) !== null;
    }

    // The longest a word can plausibly take to say, in frames: a second, or more for a long word.
    function maxWordFrames(text, fps) {
        const letters = String(text).replace(/[^\p{L}\p{N}]/gu, '').length;
        return Math.round(Number(fps) * Math.max(1, 0.6 + 0.12 * letters));
    }

    // Resolve's transcription sometimes stretches a word over speech it didn't catch or a silence
    // (owner, 2026-12-04: "¿Por" from 22:27 to 28:16, said only at 27:12, alone on screen for five
    // seconds). A word longer than it can take to say is cut back to that length on the side away
    // from its neighbours: the side with the bigger gap (before the first word, after the last),
    // its end on a tie. The time freed becomes a gap, so the pause rule starts a new caption there.
    // Run on transcript words before build (the panel's Build, edit.regroup), not inside it: build
    // also gets regroup's stand-ins, whose ends cover pruned words on purpose.
    function trimStretched(words, fps) {
        return words.map((w, i) => {
            const most = maxWordFrames(w.text, fps);
            if (w.end - w.start <= most) return w;
            const before = i ? w.start - words[i - 1].end : Infinity;
            const after = i < words.length - 1 ? words[i + 1].start - w.end : Infinity;
            return before > after ? Object.assign({}, w, { start: w.end - most }) : Object.assign({}, w, { end: w.start + most });
        });
    }

    // words: [{ text, start, end, sentenceEnd? }]; sentenceEnd marks a sentence that ends after the
    // word though its text doesn't show it (a pruned word after it ended it: edit.regroup).
    function build(words, rulesIn, fps) {
        const rules = Object.assign({}, DEFAULT_RULES, rulesIn);
        const pauseFrames = rules.pauseBreak ? Math.round(rules.pauseSeconds * Number(fps)) : Infinity;
        const groups = [];
        let cur = [];
        for (const w of words) {
            if (cur.length) {
                const prev = cur[cur.length - 1];
                const breakHere =
                    (rules.sentenceBreak && (SENTENCE_END.test(prev.text) || prev.sentenceEnd)) ||
                    w.start - prev.end > pauseFrames ||
                    !fits(cur.concat(w), rules);
                if (breakHere) {
                    groups.push(cur);
                    cur = [];
                }
            }
            cur.push(w);
        }
        if (cur.length) groups.push(cur);
        return groups.map((g) => ({
            words: g.map((w) => ({ text: w.text, start: w.start, end: w.end, emph: null })),
            lineBreak: rules.lines === 2 ? bestLineBreak(g, rules.maxChars, rules.maxWords) : null,
            nudgeStart: 0,
            nudgeEnd: 0
        }));
    }

    function start(caption) {
        return caption.words[0].start + (caption.nudgeStart || 0);
    }

    function end(caption) {
        return caption.words[caption.words.length - 1].end + (caption.nudgeEnd || 0);
    }

    function lines(caption) {
        const t = caption.words.map((w) => w.text);
        if (caption.lineBreak == null) return [t.join(' ')];
        return [t.slice(0, caption.lineBreak).join(' '), t.slice(caption.lineBreak).join(' ')];
    }

    function text(caption) {
        return lines(caption).join('\n');
    }

    return { DEFAULT_RULES, SENTENCE_END, build, trimStretched, maxWordFrames, bestLineBreak, start, end, lines, text, textLength };
});
