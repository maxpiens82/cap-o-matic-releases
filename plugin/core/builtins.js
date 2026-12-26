// The built-in presets: the caption looks shipped with Cap-o-matic, read-only in the panel (apply or
// duplicate). Redone 2026-12-25 (owner: "si va a ser nuestro fuerte para la venta, tienen que ser
// realmente atractivos y diferentes"): five families by what they're for, and no two presets share a
// font. Every font is OFL and bundled by the installer (installer/fonts). Pure data.
(function (root, factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory();
    else (root.CapCore = root.CapCore || {}).builtins = factory();
})(this, function () {
    'use strict';

    // The families, in the order the gallery shows them (names in i18n.js, "group.<id>").
    const GROUPS = ['everyday', 'bold', 'elegant', 'fun', 'whip'];

    // maxWords and maxChars are per line (since 0.2.3; before, maxWords counted the whole caption).
    const rules = (maxWords, maxChars, lines) => ({ maxWords, maxChars, lines, sentenceBreak: true, pauseBreak: true, pauseSeconds: 0.4, perLine: true });
    const shadow = (opacity, distance, softness, angle = 270) => ({ on: opacity > 0, color: '#000000', opacity: opacity || 60, distance, angle, softness });
    // A hard shadow in a colour, down to the right: the sticker and poster looks.
    const block = (color, distance) => ({ on: true, color, opacity: 100, distance, angle: 315, softness: 0 });
    // The emphasis brush. font: the painted word's own [family, style], to contrast with the caption's.
    // figures: paint the numbers with it when captions are built (edit.paintFigures).
    const brush = (color, size, { font, figures } = {}) => Object.assign({ color, size, font: font ? font[0] : '', fontStyle: font ? font[1] : '' }, figures ? { figures: true } : {});
    const SERIF_ITALIC = ['Instrument Serif', 'Italic'];
    const outline = (width, color = '#000000') => ({ on: true, color, width });
    const NO_SHADOW = shadow(0, 6, 8);
    // Motion (comp.js fadeKeys, trackingStart), each to suit its look. Fades in frames, rest opacity
    // in %. The Whip looks use the same fade, per word, resting fully opaque.
    const fade = (fin, fout, rest) => ({ on: true, in: fin, out: fout, rest: rest || 100 });
    // Letters drifting apart at `speed` % a second, starting that much tight (comp.js driftKeys).
    const track = (speed) => ({ on: true, from: 100 - speed, speed });
    // Whip: every mark stripped, and the motion (whip.js settings): in [frames, overshoot %],
    // out [frames, stagger], the pattern's own angles, a half-open shutter (180°).
    const ALL_MARKS = { '.': true, ',': true, '!': true, '?': true, '"': true, '—': true, ':': true, ';': true };
    const whip = (pattern, distance, [inFrames, overshoot], [outFrames, stagger], extra) => Object.assign({
        pattern, inMode: 'pattern', inAngle: 0, outMode: 'pattern', outAngle: 0, distance, outDistance: null, inFrames, outFrames, overshoot, stagger,
        shutter: 180, scale: 100, x: 50, y: 50, spacing: 0, glow: '', bar: '', accent: ''
    }, extra);

    // id: stable key; name: Spanish (also the name a copy or a pack gets), en: English; after: what
    // it's modelled on (for the docs, not shown); sample: the words on its gallery card, "/" a new
    // line and *the spoken word* (painted: the word the preset paints, with its brush).
    // Sizes come from measuring each font (Text+ rule: line = 0.8 x Size x width, fonts.LINE_PER_SIZE)
    // on real transcripts cut by the preset's own rules: the widest line stays within 86 % of a 9:16
    // frame. maxChars is lowered where a wide font needs it.
    const LIST = [
        // ---------------------------------------------------------------- everyday
        { id: 'limpio', group: 'everyday', name: 'Limpio', en: 'Clean', after: 'the 2026 default: white, heavy outline',
            sample: { es: 'SIMPLE Y/DIRECTO', en: 'CLEAN AND/SIMPLE' },
            style: 'pop', rules: rules(3, 15, 1), brush: brush('#FFD93B', 1.15),
            look: { font: 'Montserrat', fontStyle: 'ExtraBold', size: 128, y: 64, caseMode: 'upper', accent: '#FFFFFF', pop: false, outline: outline(0.09), shadow: shadow(55, 5, 10) } },
        { id: 'gancho-amarillo', group: 'everyday', name: 'Gancho amarillo', en: 'Yellow Hook', after: 'yellow spoken word on a black outline',
            sample: { es: 'ESTO ES/*CLAVE*', en: 'THIS IS/*KEY*' },
            style: 'pop', rules: rules(3, 15, 1), brush: brush('#7CF29A', 1.15),
            look: { font: 'Kanit', fontStyle: 'Black', size: 166, y: 64, caseMode: 'upper', accent: '#FFD93B', pop: true, outline: outline(0.08), shadow: shadow(60, 5, 10), fade: fade(3, 3) } },
        { id: 'caja-karaoke', group: 'everyday', name: 'Caja karaoke', en: 'Karaoke Box', after: 'the bold highlight',
            sample: { es: 'cada palabra/*cuenta*', en: 'every word/*counts*' },
            style: 'highlight', rules: rules(3, 17, 1), brush: brush('#FFD93B', 1.15),
            look: { font: 'Outfit', fontStyle: 'ExtraBold', size: 141, y: 64, caseMode: 'as', accent: '#7CF29A', shadow: shadow(60, 4, 12) } },
        { id: 'foco', group: 'everyday', name: 'Foco', en: 'Focus', after: 'karaoke fill',
            sample: { es: 'mira *esta*/parte', en: 'look at/*this* part' },
            style: 'spotlight', rules: rules(3, 18, 2), brush: brush('#FFD93B', 1.15),
            look: { font: 'Poppins', fontStyle: 'Bold', size: 130, y: 64, caseMode: 'as', accent: '#FFFFFF', dim: 42, shadow: shadow(70, 4, 14), fade: fade(5, 5) } },
        { id: 'subrayado', group: 'everyday', name: 'Subrayado', en: 'Underlined', after: 'a coral bar following the voice',
            sample: { es: 'sin perder/el *hilo*', en: 'follow/the *thread*' },
            style: 'underline', rules: rules(3, 17, 2), brush: brush('#FF8A6B', 1.1),
            look: { font: 'Be Vietnam Pro', fontStyle: 'ExtraBold', size: 126, y: 65, caseMode: 'as', accent: '#FF6B3D', shadow: shadow(65, 4, 14), fade: fade(3, 3) } },
        { id: 'subtitulo-clasico', group: 'everyday', name: 'Subtítulo clásico', en: 'Classic Subtitle', after: "TikTok's classic caption box",
            sample: { es: 'Se lee siempre,/en cualquier fondo', en: 'Always readable,/on any footage' },
            style: 'plain', rules: rules(4, 26, 2), brush: brush('#FFD93B', 1.1),
            look: { font: 'Inter', fontStyle: 'SemiBold', size: 95, y: 70, caseMode: 'as', box: { color: '#000000', opacity: 62 }, shadow: NO_SHADOW } },
        { id: 'nativo', group: 'everyday', name: 'Nativo', en: 'Native', after: "TikTok's own captions",
            sample: { es: 'como si fuera/de la app', en: 'like it was made/in the app' },
            style: 'plain', rules: rules(3, 22, 2), brush: brush('#FFD93B', 1.15),
            look: { font: 'TikTok Sans', fontStyle: 'SemiBold', size: 115, y: 68, caseMode: 'as', outline: outline(0.045), shadow: shadow(50, 3, 6) } },

        // ---------------------------------------------------------------- bold
        { id: 'negocios', group: 'bold', name: 'Negocios', en: 'Business', after: 'Alex Hormozi',
            sample: { es: 'VENDE MÁS/*HOY*', en: 'SELL MORE/*TODAY*' },
            style: 'pop', rules: rules(2, 15, 2), brush: brush('#FFD93B', 1.15),
            look: { font: 'Anton', fontStyle: 'Regular', size: 198, y: 62, caseMode: 'upper', accent: '#2EE86B', pop: true, outline: outline(0.07), shadow: shadow(60, 4, 12), fade: fade(3, 3) } },
        { id: 'dato', group: 'bold', name: 'Dato', en: 'Big Number', after: '"Over 2 Acres": white captions, every figure big in yellow (m², rooms, price)',
            sample: { es: 'TIENE/*120 M²*', en: 'ONLY/*$185K*' }, painted: true,
            style: 'pop', rules: rules(3, 15, 1), brush: brush('#FFC629', 1.3, { figures: true }),
            look: { font: 'Rubik', fontStyle: 'Black', size: 119, y: 64, caseMode: 'upper', accent: '#FFFFFF', pop: false, outline: outline(0.1, '#0B2447'), shadow: shadow(50, 6, 12), fade: fade(3, 3),
                count: { on: true, secs: 0.8, easeIn: false, easeOut: true, zeros: true } } },
        { id: 'ultimo-momento', group: 'bold', name: 'Último momento', en: 'Breaking News', after: 'a news lower third: condensed capitals on a red strip',
            sample: { es: 'ESTO/*CAMBIA TODO*', en: 'THIS CHANGES/*EVERYTHING*' },
            style: 'ribbon', rules: rules(4, 21, 1), brush: brush('#FFE14D', 1),
            look: { font: 'Oswald', fontStyle: 'Bold', size: 142, y: 70, caseMode: 'upper', color: '#FFFFFF', accent: '#FFE14D', box: { color: '#C8102E', opacity: 100 }, shadow: NO_SHADOW, fade: fade(3, 3) } },
        { id: 'una-palabra', group: 'bold', name: 'Una palabra', en: 'One Word', after: 'MrBeast, one word at a time',
            sample: { es: '*¡BOOM!*', en: '*BOOM!*' },
            style: 'pop', rules: rules(1, 16, 1), brush: brush('#FF4D3D', 1.1),
            look: { font: 'Bangers', fontStyle: 'Regular', size: 187, y: 52, caseMode: 'upper', accent: '#FFE14D', pop: true, outline: outline(0.1), shadow: block('#000000', 8), fade: fade(2, 2) } },
        { id: 'turbo', group: 'bold', name: 'Turbo', en: 'Turbo', after: 'racing liveries: slanted capitals, red on a hard shadow',
            sample: { es: 'A TODA/*VELOCIDAD*', en: 'FULL/*SPEED*' },
            style: 'pop', rules: rules(3, 16, 1), brush: brush('#FFE14D', 1.15),
            look: { font: 'Racing Sans One', fontStyle: 'Regular', size: 148, y: 63, caseMode: 'upper', accent: '#FF3B30', pop: true, outline: outline(0.05), shadow: block('#000000', 7), fade: fade(2, 2), tracking: track(16) } },
        { id: 'bloque-de-marca', group: 'bold', name: 'Bloque de marca', en: 'Brand Block', after: 'brand color blocks',
            sample: { es: 'TU COLOR,/TU MARCA', en: 'YOUR COLOR,/YOUR BRAND' },
            style: 'plain', rules: rules(4, 17, 1), brush: brush('#D7263D', 1),
            look: { font: 'Archivo Black', fontStyle: 'Regular', size: 89, y: 74, caseMode: 'upper', color: '#111111', box: { color: '#FFD93B', opacity: 100 }, shadow: NO_SHADOW, fade: fade(4, 4) } },
        // "Hey SARAH / I have a problem": the first caption is the hook, bigger, its key word pink in
        // an italic serif against the heavy sans (edit.hookCaption).
        { id: 'gancho', group: 'bold', name: 'Primera frase', en: 'Opening Line', after: 'a big first caption, its key word pink in an italic serif; the rest clean white',
            sample: { es: 'Tengo un/*problema*', en: 'I have a/*problem*' }, painted: true,
            style: 'pop', rules: rules(3, 17, 1), brush: brush('#FF5DA2', 1.15, { font: ['Playfair Display', 'Black Italic'] }),
            look: { font: 'Bricolage Grotesque', fontStyle: 'ExtraBold', size: 126, y: 62, caseMode: 'as', accent: '#FFFFFF', pop: false, shadow: shadow(70, 4, 16),
                fade: fade(3, 3), hook: { on: true, size: 1.5, color: '#FF5DA2', font: 'Playfair Display', fontStyle: 'Black Italic' } } },

        // ---------------------------------------------------------------- elegant
        { id: 'revista', group: 'elegant', name: 'Revista', en: 'Magazine', after: 'Linen: italic serif on a cream card, terracotta spoken word, upright figures',
            sample: { es: 'luz natural/*todo el día*', en: 'soft light/*all day long*' },
            style: 'ribbon', rules: rules(4, 22, 1), brush: brush('#8A3B12', 1.1, { font: ['DM Serif Display', 'Regular'], figures: true }),
            look: { font: 'DM Serif Display', fontStyle: 'Italic', size: 124, y: 70, caseMode: 'lower', color: '#2A211B', accent: '#B5562B', box: { color: '#F3EBDD', opacity: 94 }, shadow: NO_SHADOW, fade: fade(5, 5) } },
        { id: 'lujo', group: 'elegant', name: 'Lujo', en: 'Luxury', after: 'jewellery and high-end property ads: engraved capitals, the spoken word in gold',
            sample: { es: 'VISTA/*AL RÍO*', en: 'OCEAN/*VIEW*' },
            style: 'pop', rules: rules(3, 18, 2), brush: brush('#E6C27A', 1.1),
            look: { font: 'Marcellus', fontStyle: 'Regular', size: 118, y: 66, caseMode: 'upper', color: '#FFFFFF', accent: '#E6C27A', pop: false, shadow: shadow(75, 3, 18), fade: fade(8, 8), tracking: track(10) } },
        { id: 'portada', group: 'elegant', name: 'Portada', en: 'Cover Story', after: 'fashion covers: a heavy italic with hairlines',
            sample: { es: 'El detalle/que *enamora*', en: 'The detail/you will *love*' },
            style: 'spotlight', rules: rules(3, 17, 2), brush: brush('#FFC9B5', 1.15),
            look: { font: 'Playfair Display', fontStyle: 'Black Italic', size: 148, y: 65, caseMode: 'as', accent: '#FFC9B5', dim: 78, shadow: shadow(70, 3, 18), fade: fade(6, 6) } },
        { id: 'sereno', group: 'elegant', name: 'Sereno', en: 'Calm', after: 'Iman Gadzhi, dim to white',
            sample: { es: 'despacio,/*respira*', en: 'slow down,/*breathe*' },
            style: 'spotlight', rules: rules(3, 20, 2), brush: brush('#FFFFFF', 1.2, { font: SERIF_ITALIC }),
            look: { font: 'Tenor Sans', fontStyle: 'Regular', size: 110, y: 66, caseMode: 'lower', strip: { '.': true, ',': true }, accent: '#FFFFFF', dim: 50, shadow: shadow(70, 3, 18), fade: fade(8, 8, 94), tracking: track(12) } },

        // ---------------------------------------------------------------- fun
        { id: 'neon', group: 'fun', name: 'Neón', en: 'Neon', after: 'a bar sign: glowing script',
            sample: { es: 'Esta *noche*', en: 'Open *late*' },
            style: 'glow', rules: rules(3, 17, 1), brush: brush('#7DF9FF', 1.1),
            look: { font: 'Pacifico', fontStyle: 'Regular', size: 196, y: 62, caseMode: 'as', color: '#FFF0F8', accent: '#FF3EA5', shadow: NO_SHADOW, fade: fade(6, 6) } },
        { id: 'retro', group: 'fun', name: 'Retro', en: 'Seventies', after: 'seventies record sleeves: fat italics on a burnt-orange shadow',
            sample: { es: 'Como los/*de antes*', en: 'Just like/*back then*' },
            style: 'pop', rules: rules(3, 16, 1), brush: brush('#FF8A3D', 1.15),
            look: { font: 'Shrikhand', fontStyle: 'Regular', size: 162, y: 63, caseMode: 'as', color: '#FFF1D6', accent: '#FFB72B', pop: true, shadow: block('#B93A16', 9), fade: fade(3, 3) } },
        { id: 'chicle', group: 'fun', name: 'Chicle', en: 'Bubblegum', after: 'sticker lettering: fat round letters, a pink edge',
            sample: { es: '¡Qué *rico*!', en: 'So *yummy*!' },
            style: 'pop', rules: rules(3, 15, 1), brush: brush('#8CF5FF', 1.15),
            look: { font: 'Titan One', fontStyle: 'Regular', size: 130, y: 63, caseMode: 'as', color: '#FFFFFF', accent: '#FFE14D', pop: true, outline: outline(0.11, '#FF3E94'), shadow: block('#7A1F8F', 8), fade: fade(2, 3) } },
        { id: 'cuaderno', group: 'fun', name: 'Cuaderno', en: 'Notebook', after: 'handwritten notes gone over with a marker',
            sample: { es: 'para no/*olvidarse*', en: 'note to/*self*' },
            style: 'highlight', rules: rules(4, 20, 1), brush: brush('#FFE45C', 1.15),
            look: { font: 'Caveat Brush', fontStyle: 'Regular', size: 173, y: 65, caseMode: 'as', accent: '#FFE45C', shadow: shadow(70, 4, 12), fade: fade(3, 3) } },
        { id: 'arcade', group: 'fun', name: 'Arcade', en: 'Arcade', after: 'eight-bit game text, typed in',
            sample: { es: 'NIVEL/COMPLETO', en: 'LEVEL/COMPLETE' },
            style: 'typewriter', rules: rules(2, 13, 2), brush: brush('#FFE14D', 1),
            look: { font: 'Press Start 2P', fontStyle: 'Regular', size: 66, y: 65, caseMode: 'upper', color: '#7CFF6B', shadow: block('#0B3D1E', 7) } },
        { id: 'maquina-de-escribir', group: 'fun', name: 'Máquina de escribir', en: 'Typed Out', after: 'typewriter captions',
            sample: { es: 'Había una/vez...', en: 'Once upon/a time...' },
            style: 'typewriter', rules: rules(3, 18, 2), brush: brush('#FF6B5E', 1),
            look: { font: 'Courier Prime', fontStyle: 'Bold', size: 109, y: 66, caseMode: 'as', color: '#FBF6E9', strip: {}, shadow: shadow(80, 4, 12), fade: fade(0, 4) } },

        // ---------------------------------------------------------------- whip: one or two per pattern
        // No size or position of their own: the pattern sizes and places every word (whip.js), so
        // maxChars only caps the line; maxWords is what the pattern holds (whip.PATTERNS; a longer
        // caption would fall back to two lines). Shown the everyday one first.
        { id: 'renglon', group: 'whip', name: 'Renglón', en: 'Line', after: 'Whip study 11: the everyday one, a caption line flicking up into place',
            sample: { es: 'TODO EL *RITMO*', en: 'KEEP THE *PACE*' },
            style: 'whip', rules: rules(6, 50, 1), brush: brush('#FFD93B', 1),
            look: { font: 'Barlow Condensed', fontStyle: 'ExtraBold Italic', caseMode: 'upper', strip: ALL_MARKS, shadow: shadow(65, 5, 14), fade: fade(3, 3), whip: whip('line', 22, [6, 4], [5, 1], { scale: 125 }) } },
        // Stacked, measured frame by frame from a reel the owner sent (2026-11-10): Montserrat
        // ExtraBold about 12 % tight, a soft shadow, no outline; each row slides 12 % of the width
        // out of the block's middle on an exponential ease-out (13 frames at 30 fps, most of it in
        // the first 6) with no overshoot and no motion blur, the words fading in over 6 frames; the
        // rows leave together, away from each other, fading over 9.
        { id: 'apilado', group: 'whip', name: 'Apilado', en: 'Stacked', after: 'a real-estate reel: a left-aligned block in the upper third, smooth slides, no bounce',
            sample: { es: 'TU PRÓXIMA *CASA*', en: 'YOUR NEXT *HOME*' },
            style: 'whip', rules: rules(4, 20, 1), brush: brush('#FF9A3D', 1),
            look: { font: 'Sora', fontStyle: 'ExtraBold', caseMode: 'upper', strip: ALL_MARKS, shadow: shadow(60, 4, 20), fade: fade(6, 9), whip: whip('stack', 12, [13, 0], [10, 0], { shutter: 0, spacing: -10 }) } },
        // From the caption trends in real-estate reels (design/research/real-estate-captions,
        // 2026-11-28): the size hierarchy of the "viral realtor captions".
        { id: 'jerarquia', group: 'whip', name: 'Jerarquía', en: 'Hierarchy', after: 'viral realtor captions: small linking words, big key words, one in color; numbers painted',
            sample: { es: 'el secreto de los *clientes*', en: 'how to get more *clients*' },
            style: 'whip', rules: rules(5, 28, 1), brush: brush('#FFD93B', 1, { figures: true }),
            look: { font: 'Plus Jakarta Sans', fontStyle: 'ExtraBold', caseMode: 'as', strip: ALL_MARKS, shadow: shadow(60, 4, 18), fade: fade(4, 6),
                whip: whip('tiers', 10, [8, 0], [6, 1], { shutter: 90, spacing: -8, accent: '#FFD93B' }) } },
        { id: 'gala', group: 'whip', name: 'Gala', en: 'Gala', after: 'Hierarchy dressed up: a sharp serif, slow slides, the key word in gold',
            sample: { es: 'una noche de *estreno*', en: 'a night to *remember*' },
            style: 'whip', rules: rules(5, 28, 1), brush: brush('#E6C27A', 1),
            look: { font: 'Gloock', fontStyle: 'Regular', caseMode: 'as', strip: ALL_MARKS, shadow: shadow(70, 4, 22), fade: fade(8, 9),
                whip: whip('tiers', 7, [14, 0], [10, 1], { shutter: 0, spacing: -3, accent: '#E6C27A' }) } },
        { id: 'impacto', group: 'whip', name: 'Impacto', en: 'Impact', after: 'Whip study 4: a poster block slammed in from alternating sides',
            sample: { es: 'NADIE TE *CUENTA*', en: 'NOBODY *TELLS* YOU' },
            style: 'whip', rules: rules(3, 50, 1), brush: brush('#FF4D3D', 1),
            look: { font: 'Bebas Neue', fontStyle: 'Regular', caseMode: 'upper', strip: ALL_MARKS, shadow: shadow(45, 13, 0, 315), fade: fade(2, 4), whip: whip('impact', 85, [5, 10], [6, 0]) } },
        { id: 'constelacion', group: 'whip', name: 'Constelación', en: 'Constellation', after: 'Whip study 1: big words around the head, flying in at the speaker',
            sample: { es: 'IDEAS QUE *VUELAN*', en: 'IDEAS THAT *FLY*' },
            style: 'whip', rules: rules(5, 50, 1), brush: brush('#B9A2FF', 1.15),
            look: { font: 'Passion One', fontStyle: 'Bold', caseMode: 'upper', strip: ALL_MARKS, shadow: shadow(60, 6, 22), fade: fade(3, 4), whip: whip('constellation', 70, [7, 6], [6, 1]) } },
        { id: 'reticula', group: 'whip', name: 'Retícula', en: 'Grid', after: 'Whip study 2: boxed words in a grid above the head, run straight through',
            sample: { es: 'DATOS EN *ORDEN*', en: 'DATA IN *ORDER*' },
            style: 'whip', rules: rules(6, 50, 1), brush: brush('#3DE1FF', 1),
            look: { font: 'Chakra Petch', fontStyle: 'Bold', caseMode: 'upper', strip: ALL_MARKS, color: '#EAF7FF', box: { color: '#0C1C28', opacity: 92 }, shadow: NO_SHADOW, fade: fade(2, 3), whip: whip('grid', 100, [6, 0], [5, 1]) } },
        { id: 'escalera', group: 'whip', name: 'Escalera', en: 'Staircase', after: 'Whip study 3: steps down across the chest, in and out along the stair',
            sample: { es: 'paso a *paso*', en: 'step by *step*' },
            style: 'whip', rules: rules(4, 50, 1), brush: brush('#FF7AC6', 1.1),
            look: { font: 'Fredoka', fontStyle: 'Bold', caseMode: 'lower', strip: ALL_MARKS, outline: outline(0.07, '#3B1C71'), shadow: NO_SHADOW, fade: fade(3, 3), whip: whip('stairs', 55, [8, 8], [6, 2]) } },
        { id: 'prensa', group: 'whip', name: 'Prensa', en: 'Press', after: 'Whip study 5: two rows meeting in the middle, then shearing apart',
            sample: { es: 'el futuro ya *llegó*', en: 'the future is *here*' },
            style: 'whip', rules: rules(4, 50, 1), brush: brush('#C6FF3D', 1),
            look: { font: 'Unbounded', fontStyle: 'Black', caseMode: 'lower', strip: ALL_MARKS, shadow: shadow(55, 5, 16), fade: fade(3, 3), whip: whip('press', 55, [7, 5], [6, 1], { spacing: -3 }) } },
        { id: 'halo', group: 'whip', name: 'Halo', en: 'Halo', after: 'Whip study 6: an arc over the head swept clockwise, the calm one',
            sample: { es: 'CASI UN *SUEÑO*', en: 'LIKE A *DREAM*' },
            style: 'whip', rules: rules(3, 50, 1), brush: brush('#9FD0FF', 1),
            look: { font: 'Quicksand', fontStyle: 'Bold', caseMode: 'upper', strip: ALL_MARKS, shadow: NO_SHADOW, fade: fade(5, 6), whip: whip('halo', 45, [10, 0], [8, 2], { spacing: 8, glow: '#6FB7FF' }) } },
        { id: 'zigzag', group: 'whip', name: 'Zigzag', en: 'Zigzag', after: 'Whip study 7: left and right of the face in turn, each from its own side',
            sample: { es: 'VA Y *VIENE*', en: 'BACK AND *FORTH*' },
            style: 'whip', rules: rules(5, 50, 1), brush: brush('#5EF2A0', 1.1),
            look: { font: 'Londrina Solid', fontStyle: 'Black', caseMode: 'upper', strip: ALL_MARKS, outline: outline(0.05), shadow: NO_SHADOW, fade: fade(2, 4), whip: whip('zigzag', 60, [6, 7], [6, 1]) } },
        { id: 'embudo', group: 'whip', name: 'Embudo', en: 'Funnel', after: 'Whip study 8: an upside-down pyramid above the head, converging on its tip',
            sample: { es: 'TODO LLEVA *AQUÍ*', en: 'IT ALL LEADS *HERE*' },
            style: 'whip', rules: rules(6, 50, 1), brush: brush('#FF8A1F', 1),
            look: { font: 'Alfa Slab One', fontStyle: 'Regular', caseMode: 'upper', strip: ALL_MARKS, shadow: shadow(60, 6, 14), fade: fade(3, 3), whip: whip('funnel', 60, [7, 5], [6, 1]) } },
        { id: 'mosaico', group: 'whip', name: 'Mosaico', en: 'Collage', after: 'Whip study 9: a loud collage of tilted words, an angle per word',
            sample: { es: 'PURO *CAOS* LINDO', en: 'PURE *HAPPY* CHAOS' },
            style: 'whip', rules: rules(5, 50, 1), brush: brush('#FFE14D', 1.1),
            look: { font: 'Lilita One', fontStyle: 'Regular', caseMode: 'upper', strip: ALL_MARKS, outline: outline(0.07), shadow: block('#FF3E94', 10), fade: fade(2, 3), whip: whip('collage', 75, [6, 12], [5, 1]) } },
        { id: 'marco', group: 'whip', name: 'Marco', en: 'Frame', after: 'Whip study 10: underlined words in the corners of the safe area, framing the speaker',
            sample: { es: 'DETRÁS DE *ESCENA*', en: 'BEHIND THE *SCENES*' },
            style: 'whip', rules: rules(4, 50, 1), brush: brush('#FF8A1F', 1),
            look: { font: 'Space Mono', fontStyle: 'Bold', caseMode: 'upper', strip: ALL_MARKS, color: '#F4F4F5', shadow: shadow(50, 4, 12), fade: fade(3, 3), whip: whip('frame', 50, [6, 0], [6, 0], { bar: '#FF8A1F' }) } },
        { id: 'golpe', group: 'whip', name: 'Golpe', en: 'Punch', after: 'Whip study 12: one huge word at a time, punching straight through',
            sample: { es: '*¡AHORA!*', en: '*NOW!*' },
            style: 'whip', rules: rules(1, 50, 1), brush: brush('#FF4D3D', 1),
            look: { font: 'Bowlby One', fontStyle: 'Regular', caseMode: 'upper', strip: ALL_MARKS, outline: outline(0.03), shadow: NO_SHADOW, fade: fade(2, 2), whip: whip('punch', 80, [5, 12], [4, 0]) } }
    ];

    // As presets: the same shape a saved or imported preset has, plus builtin/id and what the
    // gallery shows (group, sample).
    const BUILTINS = LIST.map((b) => ({
        kind: 'cap-o-matic/preset', version: 1, builtin: true, id: b.id, name: b.name, names: { es: b.name, en: b.en },
        group: b.group, sample: b.sample, painted: !!b.painted,
        style: { source: 'pack', id: b.style }, rules: b.rules, brush: b.brush,
        look: Object.assign({ x: 50, color: '', strip: {} }, b.look)
    }));

    // Every font the built-ins draw with, family → styles (for the installer and the font check): the
    // caption's, the brush's and the hook's.
    function fonts() {
        const out = {};
        const add = (family, style) => {
            if (family) (out[family] = out[family] || new Set()).add(style);
        };
        for (const p of BUILTINS) {
            add(p.look.font, p.look.fontStyle);
            add(p.brush.font, p.brush.fontStyle);
            if (p.look.hook) add(p.look.hook.font, p.look.hook.fontStyle);
        }
        return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, [...v]]));
    }

    // A preset's name in the panel's language: built-ins have one per language, others keep theirs.
    function nameOf(preset, lang) {
        return (preset && preset.names && preset.names[lang === 'es' ? 'es' : 'en']) || (preset ? preset.name : '');
    }

    // The words on a preset's card: lines of { text, on } (on: the spoken or painted word), or null
    // for a preset without a sample of its own (yours).
    function sampleOf(preset, lang) {
        const s = preset && preset.sample && preset.sample[lang === 'es' ? 'es' : 'en'];
        if (!s) return null;
        let on = false;
        return s.split('/').map((line) => line.split(' ').map((raw) => {
            const starts = raw.startsWith('*');
            const ends = /\*[^\p{L}\p{N}]*$/u.test(raw) && raw.length > 1;
            if (starts) on = true;
            const word = { text: raw.replace(/\*/g, ''), on };
            if (ends) on = false;
            return word;
        }));
    }

    return { BUILTINS, GROUPS, fonts, nameOf, sampleOf };
});
