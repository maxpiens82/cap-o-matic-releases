// Final on-screen timing for delivery: fills short gaps, enforces a minimum duration, and never
// lets a caption run into the next one.
(function (root, factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory(require('./phrases'));
    else (root.CapCore = root.CapCore || {}).timing = factory(root.CapCore.phrases);
})(this, function (phrases) {
    'use strict';

    // opts: { fillGaps, maxGap (frames), minFrames, tail }. tail: frames a caption keeps after its
    // last word when the next caption leaves room (a number, or caption → number; Whip's out-whips).
    // Returns [{ start, end }] in timeline frames.
    function finalize(captions, opts) {
        const o = opts || {};
        const out = captions.map((c) => ({ start: phrases.start(c), end: phrases.end(c) }));
        for (let i = 0; i < out.length; i++) {
            const cur = out[i];
            const next = out[i + 1];
            const limit = next ? next.start : Infinity;
            const tail = typeof o.tail === 'function' ? o.tail(captions[i]) : o.tail;
            if (tail > 0) cur.end = Math.max(cur.end, Math.min(cur.end + tail, limit));
            if (o.fillGaps && next) {
                const gap = next.start - cur.end;
                if (gap > 0 && gap <= (o.maxGap || 0)) cur.end = next.start;
            }
            if (o.minFrames && cur.end - cur.start < o.minFrames) {
                cur.end = Math.min(cur.start + o.minFrames, limit);
                // Still short (the next caption starts right after it): start earlier, into the gap
                // before it and, if need be, the previous caption's tail, which keeps its own minimum.
                // Starting early is safe for the words: their timing counts from the clip's start.
                if (cur.end - cur.start < o.minFrames) {
                    const prev = out[i - 1];
                    const floor = prev ? Math.min(prev.end, prev.start + o.minFrames) : 0;
                    cur.start = Math.max(floor, cur.end - o.minFrames);
                    if (prev && prev.end > cur.start) prev.end = cur.start;
                }
            }
            if (cur.end > limit) cur.end = limit;
            if (cur.end <= cur.start) cur.end = cur.start + 1;
        }
        // Words Resolve's transcription piles onto one frame (owner's "drone cervante", 2026-12-02:
        // twenty words on frames 109407–109408) leave captions that share a start. The one-frame
        // minimum above walks them forward a frame each, past the start of the caption after them.
        // Clips must never overlap: Resolve cuts the earlier clips under a later one, and reading
        // them back fails ("GetStart: Unable to find proxy object"). A clip starts where the
        // previous one ends; its words keep their frames (they count from the clip's start).
        for (let i = 1; i < out.length; i++) {
            const prev = out[i - 1];
            const cur = out[i];
            if (cur.start < prev.end) cur.start = prev.end;
            if (cur.end <= cur.start) cur.end = cur.start + 1;
        }
        return out;
    }

    // The caption to test with: the worst case for fitting on screen. Longest word when every
    // caption is a single word, otherwise the longest caption text.
    function worstCase(captions) {
        if (!captions.length) return -1;
        const singleWords = captions.every((c) => c.words.length === 1);
        let best = 0;
        let bestLen = -1;
        captions.forEach((c, i) => {
            const len = singleWords ? c.words[0].text.length : Math.max(...phrases.lines(c).map((l) => l.length));
            if (len > bestLen) {
                bestLen = len;
                best = i;
            }
        });
        return best;
    }

    // A caption's words for the clip it sits in now, the clip it was timed for being `sent` (both
    // { start, end } in timeline frames). Owner, 2026-12-04: a caption too short for fast speech is
    // moved to another track and stretched or trimmed by hand; Update refits it, with no blank hold
    // and no cut exit.
    // - As long as sent: the clip was only slid, and the words go with it.
    // - Longer or shorter: the words stay on their speech times (the animation is built for the new
    //   length), except that words the clip now ends too soon for are drawn in proportionally, so
    //   each still comes in REFIT_ROOM frames before the end. Words before a trimmed start come in
    //   at its first frame (the comp counts from the clip's start).
    function refit(caption, clip, sent) {
        const len = clip.end - clip.start;
        const move = (w, start) => Object.assign({}, w, { start, end: Math.min(clip.end, start + Math.max(1, w.end - w.start)) });
        if (!sent || sent.end - sent.start === len) {
            const shift = sent ? clip.start - sent.start : 0;
            return shift ? Object.assign({}, caption, { words: caption.words.map((w) => Object.assign({}, w, { start: w.start + shift, end: w.end + shift })) }) : caption;
        }
        const rel = caption.words.map((w) => Math.max(0, w.start - clip.start));
        const last = Math.max(...rel);
        const limit = Math.max(0, len - 1 - REFIT_ROOM);
        const k = last > limit ? limit / last : 1;
        return Object.assign({}, caption, { words: caption.words.map((w, i) => move(w, clip.start + Math.round(rel[i] * k))) });
    }
    // Frames a refitted word keeps between coming in and the clip's end.
    const REFIT_ROOM = 6;

    return { finalize, worstCase, refit };
});
