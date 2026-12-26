// The Pro license (docs/LICENSING.md): a Gumroad key, checked with Gumroad when it's pasted and until
// the refund window is over, then never again. Pure: src/license.js brings the network, the disk and
// the machine's id, and the browser's stand-in (js/mock.js) a made-up Gumroad.
(function (root, factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory();
    else (root.CapCore = root.CapCore || {}).license = factory();
})(this, function () {
    'use strict';

    // The product on Gumroad. With no id there are no licenses and everything is unlocked: filling this
    // in turns the free / Pro split on (plan.js).
    const PRODUCT = {
        id: '',
        page: '', // where it's bought
        mail: '' // where an editor writes to free a computer
    };

    // Computers per key. Gumroad's answer names the version bought; anything but Studio is Personal.
    const SEATS = { personal: 2, studio: 10 };

    const DAY = 24 * 60 * 60 * 1000;
    // From the purchase: how long it can be refunded, and the days after it to find a connection for
    // the check that makes the license permanent.
    const REFUND_DAYS = 35;
    const MARGIN_DAYS = 7;

    const TEXT = {
        licenseInvalid: "Gumroad doesn't know that key. Copy it whole from your receipt.",
        licenseRefunded: 'That purchase was refunded, so its key no longer works.',
        licenseSeats: 'That key is already on {n} computers, all it covers. Write to us and we free one.',
        licenseNetwork: "Couldn't reach Gumroad to check the key. Check the internet connection and try again.",
        licenseStore: "The license couldn't be saved on this computer. Check the disk has room and try again.",
        licensePro: 'This delivery uses Pro features, and Pro is off on this computer.'
    };

    function fail(code, vars) {
        const text = TEXT[code].replace(/\{(\w+)\}/g, (m, k) => (vars && k in vars ? vars[k] : m));
        return Object.assign(new Error(text), { code, vars: vars || null });
    }

    // The key in what was pasted: four groups of eight, with whatever came around it left out.
    function cleanKey(text) {
        const s = String(text || '').toUpperCase();
        const m = /[0-9A-F]{8}(?:-[0-9A-F]{8}){3}/.exec(s);
        return m ? m[0] : s.replace(/\s+/g, '');
    }

    // Gumroad's answer (HTTP status, parsed body): { uses, sold, edition, seats }, or { error }. Only a
    // clear "no such key" counts as one: a hotel's sign-in page or a server that's down is no answer.
    // The body also holds the buyer's e-mail: nothing but these fields leaves this function.
    function read(status, body) {
        if (!body || typeof body !== 'object') return { error: 'licenseNetwork' };
        if (body.success === false && status === 404) return { error: 'licenseInvalid' };
        const p = body.purchase;
        if (body.success !== true || !p || typeof p !== 'object') return { error: 'licenseNetwork' };
        if (p.refunded || p.chargebacked || (p.disputed && !p.dispute_won)) return { error: 'licenseRefunded' };
        const edition = /studio/i.test(String(p.variants || '')) ? 'studio' : 'personal';
        const sold = Date.parse(p.sale_timestamp || p.created_at || '');
        return {
            uses: Math.max(0, Number(body.uses) || 0),
            sold: Number.isFinite(sold) ? sold : null,
            edition,
            seats: SEATS[edition] * Math.max(1, Math.floor(Number(p.quantity)) || 1)
        };
    }

    // The end of a license bought at `sold`, checked and found good at `now`: null once permanent.
    function until(sold, now) {
        return now >= sold + REFUND_DAYS * DAY ? null : sold + (REFUND_DAYS + MARGIN_DAYS) * DAY;
    }

    // What a saved license gives this machine (`ids`: its names, see src/license.js):
    //   free          none, a broken one, or another machine's
    //   pro           good, and nothing to do
    //   pro-renew     good; its refund window is over, and the next check makes it permanent
    //   pro-connect   never checked since the window ended: free until it is
    function status(license, ids, now) {
        const L = license;
        if (!L || typeof L.key !== 'string' || !L.key || !ids.includes(L.install)) return 'free';
        if (L.until === null) return 'pro';
        if (typeof L.until !== 'number' || !Number.isFinite(L.until)) return 'free';
        if (now >= L.until) return 'pro-connect';
        return now >= L.until - MARGIN_DAYS * DAY ? 'pro-renew' : 'pro';
    }

    const planOf = (state) => (state === 'pro' || state === 'pro-renew' ? 'pro' : 'free');

    // The license of this machine. io: ask(key, count) → { status, body } (throws with no connection),
    // load() → the saved object, save(object), ids() → this machine's names, the first for new
    // licenses, now() → ms.
    function create(io) {
        // One thing at a time: the check at the start and a key being pasted would step on each other.
        let last = Promise.resolve();
        const inTurn = (fn) => {
            const run = last.then(fn);
            last = run.catch(() => {});
            return run;
        };

        async function ask(key, count) {
            let res;
            try {
                res = await io.ask(key, count);
            } catch (e) {
                throw fail('licenseNetwork');
            }
            const a = read(res.status, res.body);
            if (a.error) throw fail(a.error);
            return a;
        }

        function save(data) {
            try {
                io.save(data);
            } catch (e) {
                throw fail('licenseStore');
            }
        }

        // What the panel shows; never the whole key.
        async function describe() {
            const L = io.load();
            const state = status(L, await io.ids(), io.now());
            if (state === 'free') return { state, plan: 'free' };
            return { state, plan: planOf(state), edition: L.edition, seats: L.seats, sold: L.sold, until: L.until, key: L.key.slice(-4) };
        }

        async function activate(text) {
            const key = cleanKey(text);
            if (!key) throw fail('licenseInvalid');
            const ids = await io.ids();
            const had = io.load() || {};
            const mine = had.key === key && ids.includes(had.install);
            const a = await ask(key, false);
            // Counted before on this machine: its license is here, or an earlier try got no answer
            // and the count has gone up since.
            const note = had.counting;
            const counted = mine || !!(note && note.key === key && ids.includes(note.install) && a.uses > note.uses);
            if (!counted) {
                if (a.uses >= a.seats) throw fail('licenseSeats', { n: a.seats });
                save(Object.assign({}, had, { counting: { key, install: ids[0], uses: a.uses } }));
                await ask(key, true);
            }
            const now = io.now();
            const sold = a.sold === null ? now : a.sold;
            save({ key, edition: a.edition, seats: a.seats, install: mine ? had.install : ids[0], sold, until: until(sold, now), checked: now });
            return describe();
        }

        // Asks again while the license isn't permanent, once a day; `asked` by the editor, now. It never
        // counts. Only a clear no takes the license away, and `lost` says which; without an answer
        // everything stays as it was.
        async function check(asked) {
            const L = io.load();
            const now = io.now();
            const state = status(L, await io.ids(), now);
            const recent = state === 'pro' && L.checked <= now && now - L.checked < DAY;
            if (state === 'free' || L.until === null || (recent && !asked)) return describe();
            let a;
            try {
                a = await ask(L.key, false);
            } catch (e) {
                if (e.code !== 'licenseInvalid' && e.code !== 'licenseRefunded') {
                    if (asked) throw e;
                    return describe();
                }
                // This machine stays counted at Gumroad: if the key comes back (a dispute won), it doesn't
                // take a second place.
                save({ counting: { key: L.key, install: L.install, uses: -1 } });
                return Object.assign(await describe(), { lost: e.code });
            }
            save(Object.assign({}, L, { edition: a.edition, seats: a.seats, until: until(L.sold, now), checked: now }));
            return describe();
        }

        return {
            state: () => inTurn(describe),
            activate: (text) => inTurn(() => activate(text)),
            check: (asked) => inTurn(() => check(!!asked))
        };
    }

    return { PRODUCT, SEATS, DAY, REFUND_DAYS, MARGIN_DAYS, TEXT, fail, cleanKey, read, until, status, planOf, create };
});
