// What's free and what's Pro, in one place. The idea (owner, 2026-12-25): with the free version you
// can finish almost any job, by hand; Pro does it for you and brings the looks that sell. So nothing
// here limits length, exports or quality, and everything Pro can be tried in the preview and on one
// caption in Resolve (Test); only placing the captions asks for it. Your own presets and packs are
// never limited. Pure: no I/O.
(function (root, factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory(require('./builtins'), require('./whip'));
    else (root.CapCore = root.CapCore || {}).plan = factory(root.CapCore.builtins, root.CapCore.whip);
})(this, function (builtins, whip) {
    'use strict';

    // Every everyday look, and one Whip, so a free video already moves.
    const FREE_PRESETS = ['limpio', 'gancho-amarillo', 'caja-karaoke', 'foco', 'subrayado', 'subtitulo-clasico', 'nativo', 'renglon'];
    // The free Whip: Line's motion. Its size, place, font and colours are free to change.
    const FREE_WHIP = whip.settings(builtins.BUILTINS.find((p) => p.id === 'renglon').look.whip);
    const WHIP_FREE_KEYS = ['scale', 'x', 'y'];

    function isPro(preset) {
        return !!(preset && preset.builtin && !FREE_PRESETS.includes(preset.id));
    }

    // The Pro features a delivery with these settings uses, in the order to name them:
    //   preset   a Pro look, also once changed (made again by hand from a base style, it's free)
    //   whip     a Whip pattern or motion other than Line's
    //   hook     the first caption made into a hook by itself
    //   figures  every number painted by itself
    //   count    numbers that count up: all by themselves, or one set by hand (opts.counters)
    //   update   only the captions edited since the last delivery, instead of all of them again
    function needs(settings, opts) {
        const out = [];
        const look = settings.look || {};
        const style = (opts && opts.style) || settings.style || {};
        const own = builtins.BUILTINS.find((p) => p.id === settings.preset);
        if (isPro(own)) out.push('preset');
        else if (style.source === 'pack' && style.id === 'whip') {
            const w = whip.settings(look.whip);
            if (Object.keys(FREE_WHIP).some((k) => !WHIP_FREE_KEYS.includes(k) && w[k] !== FREE_WHIP[k])) out.push('whip');
        }
        if (!out.includes('preset')) {
            if (look.hook && look.hook.on) out.push('hook');
            if (settings.brush && settings.brush.figures) out.push('figures');
            if ((look.count && look.count.on) || (opts && opts.counters)) out.push('count');
        }
        if (opts && opts.update) out.push('update');
        return out;
    }

    return { FREE_PRESETS, isPro, needs };
});
