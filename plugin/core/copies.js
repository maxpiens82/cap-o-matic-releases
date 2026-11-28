// Timelines duplicated in Resolve get a new id, so Cap-o-matic (which keeps a transcript and its
// captions per timeline id) sees a copy as empty. These pick, among the project's other timelines
// with saved data, the ones a timeline was likely copied from, and what to bring over.
(function (root, factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory();
    else (root.CapCore = root.CapCore || {}).copies = factory();
})(this, function () {
    'use strict';

    // "reel copy 2" from "reel copy" (or "reel"), "Entrevista v2" from "Entrevista": the copy's name
    // is the original's plus more after a space, dash, dot or underscore. Case doesn't matter.
    function isCopyName(copy, original) {
        const a = String(copy || '').trim().toLowerCase();
        const b = String(original || '').trim().toLowerCase();
        return !!b && a.length > b.length && a.startsWith(b) && /^[\s_.\-–(]/.test(a.slice(b.length));
    }

    // Same audio: the same clips on the same tracks at the same frames, so word timing carries over
    // as it is. audio: the bridge's list of "track|start|end|name" strings.
    function sameAudio(a, b) {
        if (!Array.isArray(a) || !Array.isArray(b) || !a.length || a.length !== b.length) return false;
        const x = a.slice().sort();
        const y = b.slice().sort();
        return x.every((v, i) => v === y[i]);
    }

    // current: { id, name, audio }; others: [{ id, name, audio, words, captions, savedAt }].
    // Returns the others (never current) with { sameAudio, named }, likeliest original first: same
    // audio, then the closest name (the longest original name, "reel copy" before "reel"), then the
    // last saved.
    function rank(current, others) {
        return (others || [])
            .filter((o) => o && o.id !== current.id)
            .map((o) => Object.assign({}, o, { sameAudio: sameAudio(current.audio, o.audio), named: isCopyName(current.name, o.name) }))
            .sort((p, q) => (q.sameAudio - p.sameAudio)
                || ((q.named ? q.name.length : 0) - (p.named ? p.name.length : 0))
                || ((q.savedAt || 0) - (p.savedAt || 0)));
    }

    // The one to offer on opening an empty timeline: the top one if its audio matches or its name
    // says it's the original; else none.
    function likelyOriginal(ranked) {
        const top = ranked && ranked[0];
        return top && (top.sameAudio || top.named) ? top : null;
    }

    // What a copy takes from the original's saved data: the transcript (with the fixes made in Edit),
    // the captions, the rules they were built with and the timeline's look (0.2.19). Not the delivery
    // track or the record of the last delivery: those are clips on the other timeline.
    const KEYS = ['transcript', 'captions', 'edited', 'rules', 'builtAt', 'look'];
    function carryOver(data, from) {
        const out = {};
        for (const k of KEYS) if (data && data[k] !== undefined) out[k] = JSON.parse(JSON.stringify(data[k]));
        if (!Array.isArray(out.captions)) out.captions = [];
        out.copiedFrom = { id: from.id, name: from.name, at: new Date().toISOString() };
        return out;
    }

    return { isCopyName, sameAudio, rank, likelyOriginal, carryOver };
});
