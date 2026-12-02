'use strict';
/**
 * PEREA PERFORMANCE - ESSENTIALS, FLEX FUEL and DENSITY ALTITUD in one app, one tab each, in FLEX FUEL's
 * look (the logo as the background, no boxes, big arcs, everything symmetric). Opens on ESSENTIALS.
 *
 *   ESSENTIALS    engine oil, coolant, gearbox oil, IAT in deg F: green ready, amber near the max, red
 *                 too hot (or cold, with the warm-up estimate) - as jorge_essentials
 *   ETANOL        ethanol % (MHD flex fuel sensor, read as perea_mhd_flex does) and gallons in the tank
 *   CALCULADORA   gallons of ethanol to add to reach the target (ethanol only)
 *   DENSITY       density altitude in metres (green under the limit, amber over) and how much air the
 *                 engine gets; outside temp, pressure, IAT, humidity under them
 *   TIEMPOS       a 1/4 mile run here, and the same run in sea-level air (SAE J1349, softened for the turbo)
 *   AJUSTES       one page, three groups: ESSENTIALS ranges, ETANOL, DENSITY
 *
 * Each group of sensors asks the car only while one of its own tabs shows.
 */
const mgu = require('./kit/mgu');
const { withAlpha } = require('./kit/canvas');
const G = require('./kit/gauges');
const Car = require('./kit/car');
const EssSensors = require('./ess_sensors').Sensors;
const DaSensors = require('./da_sensors').Sensors;
const FfSensors = require('./ff_sensors').Sensors;
const LOGO = require('./logo');
const Health = require('./health');
const CH = require('./channels');
const Dyno = require('./dyno');

const W = 1600, H = 520;
const BG = '#030507', WHITE = '#ffffff', DIM = '#8fa0b8', FAINT = '#5d6a7e', TRACK = '#141c28';
const BLUE = '#4d9bff', BLUE0 = '#3a7bd5', BLUE1 = '#7fd4ff', ORANGE = '#ff6a2a', ORANGE0 = '#e04a10', ORANGE1 = '#ff8a3a';
const GREEN = '#2fd27a', AMBER = '#ffb020', RED = '#ff3b3b', COLD = '#3d9bff';
const KMH_PER_MPH = 1.609344;
const L_PER_GAL = 3.78541, SCALE_M = 4000;
// the look: 'termo' (a slim upright bar per value, the number beside it, the logo faint) or 'arco' (FLEX FUEL's arcs)
const LOOK = 'panel';      // 'panel' (race dash boxes, Jorge's pick 2026-11-22), 'arco', 'termo'
const LOGO_ALPHA = LOOK === 'termo' ? 0.12 : 0.30;
const NUMF = 'rnum', LABF = 'rlab', EDGE = '#26303d', PANEL = '#0b0f15', HEAD_H = 40;
const F = (c) => (G.isNum(c) ? c * 9 / 5 + 32 : null);

const TABS = ['ESSENTIALS', 'ETANOL', 'CALCULADORA', 'DENSITY', 'TIEMPOS', 'DYNO', 'AJUSTES'];
const P_ESS = 0, P_ETH = 1, P_CALC = 2, P_DA = 3, P_TIME = 4, P_DYNO = 5, P_SET = 6;
const HP_W = 745.7, LBFT_NM = 0.73756;

/* ---------- ESSENTIALS ---------- */
const READY = 'READY TO FUCK', TIRED = 'ESTOY CANSADO JEFE', NEAR = 'CERCA DEL LIMITE';
const TYPICAL = { oil: { drive: 7, idle: 2.7 }, coolant: { drive: 12.6, idle: 5.4 }, gb: { drive: 5.4, idle: 1.4 } };
const VALUES = [
    { key: 'oil', label: 'ACEITE MOTOR', min: 'oilMin', max: 'oilMax', cold: true },
    { key: 'coolant', label: 'REFRIGERANTE', min: 'coolMin', max: 'coolMax', cold: true },
    { key: 'gb', label: 'ACEITE CAJA', min: 'gbMin', max: 'gbMax', cold: true },
    { key: 'iat', label: 'IAT', min: 'iatMin', max: 'iatMax', cold: false },
];

/* ---------- DENSITY: air from pressure (kPa), temperature (deg C), humidity (%) ---------- */
function air(kpa, tc, rh) {
    if (!G.isNum(kpa) || !G.isNum(tc)) return null;
    const p = kpa * 10, tk = tc + 273.15;
    const es = 6.1078 * Math.pow(10, 7.5 * tc / (tc + 237.3));
    const pv = es * G.clamp(rh, 0, 100) / 100, pd = p - pv;
    const rho = pd * 100 / (287.058 * tk) + pv * 100 / (461.495 * tk);
    const ratio = rho / 1.225;
    return { ratio, da: 44330.8 * (1 - Math.pow(ratio, 0.234969)), cf: 1.18 * (990 / pd) * Math.sqrt((tc + 273) / 298) - 0.18 };
}
/** a mixed toward b by t (0..1), as '#rrggbb'. */
function mixHex(a, b, t) {
    const v = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
    const x = v(a), y = v(b);
    return '#' + x.map((c, i) => ('0' + Math.round(c + (y[i] - c) * t).toString(16)).slice(-2)).join('');
}
const thousands = (n) => { const s = String(Math.abs(Math.round(n))).replace(/\B(?=(\d{3})+(?!\d))/g, ','); return n < 0 ? '-' + s : s; };

mgu.run({
    async start(ctx) {
        const { ui, settings, log } = ctx;
        const car = new Car(ctx, ['rpm', 'speed', 'accel', 'temps', 'gear']);
        let page = P_ESS, ctxTheme = null;
        const shown = (pages) => () => ui.isVisible('MAIN') && pages.indexOf(page) >= 0;
        const ess = new EssSensors(ctx, log, shown([P_ESS])).start();
        const da = new DaSensors(ctx, log, shown([P_DA, P_TIME, P_DYNO])).start();     // DYNO keeps the air of each pull
        const ff = new FfSensors(ctx, log).start();
        const num = (k) => Number(settings.get(k));
        const health = Health.start(log, () => TABS[page]);
        const dyno = Dyno.start({ car, settings, dataDir: ctx.dataDir, log, air: () => readings(car.data()) });
        // iDrive 7 (1920 x 720): the kit draws the page 1.16 x there against 1.42 x on iDrive 8, so the words
        // (not the big figures, which already fill their boxes) and the bars they sit in are a fifth bigger
        const ID7 = !ui.id8, Z = ID7 ? 1.2 : 1;
        const HEAD = Math.round(HEAD_H * Z), CHEAD = Math.round(32 * Z);
        function bigWords(cv) {
            const up = (size) => (size <= 34 ? size * Z : size);
            return new Proxy(cv, {
                get(o, k) {
                    if (k === 'text') return (s, x, y, size, ...r) => o.text(s, x, y, up(size), ...r);
                    if (k === 'textWidth') return (s, size, ...r) => o.textWidth(s, up(size), ...r);
                    const v = o[k];
                    return typeof v === 'function' ? v.bind(o) : v;
                },
                set(o, k, v) { o[k] = v; return true; },
            });
        }

        /* ---------- ESSENTIALS boxes: how many (gN) and which value in each (g1..g8, channels.js) ---------- */
        const TEMP_DEF = {};
        VALUES.forEach((v) => { TEMP_DEF[v.key] = v; });
        function slots() {
            const n = G.clamp(Math.round(num('gN')) || 4, 1, 8), out = [];
            for (let i = 1; i <= n; i++) out.push(CH.BY_ID[settings.get('g' + i)] || CH.BY_ID[CH.DEFAULT_SLOTS[i - 1]]);
            return out;
        }
        ess.wanted = () => {
            const s = slots(), extra = [];
            const add = (c) => { if (c && extra.indexOf(c) < 0) extra.push(c); };
            s.forEach((c) => {
                if (c.src === 'dme') add(c);
                if (c.src === 'calc') c.of.forEach((id) => add(CH.BY_ID[id]));
                if (c.alt) add(ALT[c.id]);
            });
            if (extra.some((c) => c.gauge)) add(CH.BARO);
            return { iat: s.some((c) => c.id === 'iat'), gb: s.some((c) => c.id === 'gb'), extra };
        };
        // a value the flex fuel reads may also come straight from the engine unit (c.alt): read that too, used when the other has none
        const ALT = {};
        CH.CHANNELS.forEach((c) => { if (c.alt) ALT[c.id] = { id: c.id + '_dme', every: 1000, cands: c.alt }; });
        const usesFf = () => slots().some((c) => c.src === 'ff');
        /** A picked value in the unit shown, or null. */
        function chValue(c, d, tv) {
            if (d.demo) {
                const t = Date.now() / 1000, w = (a, b, p) => a + (b - a) * (0.5 + 0.5 * Math.sin(t / p));
                const demo = { boost: w(2, 22, 5), boostTarget: w(4, 23, 5), eth: 38, ethActive: 38, fuel: 6.0, rail: w(1200, 4400, 6),
                    lambda: w(0.8, 1.0, 4), stft: w(-4, 4, 3), ltft: 1.6, rpm: w(900, 6800, 5), load: w(20, 160, 5), loadReq: w(25, 165, 5),
                    timing: w(2, 14, 4), throttle: w(5, 100, 5), pedal: w(0, 100, 5), maf: w(8, 320, 5), gear: 3, speed: w(40, 180, 9),
                    amb: 66, batt: 14.2, boostMani: w(1, 20, 5), boostDev: w(-1.5, 1.5, 3), lambdaTarget: w(0.8, 1.0, 4), timing2: w(2, 14, 4.2),
                    timing3: w(2, 14, 4.4), timing4: w(2, 14, 4.6), torque: w(80, 620, 5), throttleReq: w(5, 100, 5), cat: F(w(28, 55, 9)),
                    egt: F(w(450, 900, 8)), oilP: w(25, 75, 5) };
                if (c.temp) return tv[c.id];
                return demo[c.id];
            }
            if (c.temp) return tv[c.id];
            let v = null;
            if (c.src === 'car') v = d[c.key];
            else if (c.src === 'da') v = da[c.key]();
            else if (c.src === 'ff') {
                v = c.key === 'litres' ? ff.litres() : ff.ethPart(c.key);
                if (!G.isNum(v) && c.alt) v = ess.extra(c.id + '_dme');
            } else if (c.src === 'calc') {
                const a = chValue(CH.BY_ID[c.of[0]], d, tv), b = chValue(CH.BY_ID[c.of[1]], d, tv);
                return G.isNum(a) && G.isNum(b) ? a - b : null;
            }
            else if (c.src === 'dme') {
                v = ess.extra(c.id);
                if (G.isNum(v) && c.gauge) { const b = ess.extra('baro'); v = (v - (G.isNum(b) ? b : 101.3)) * CH.PSI_PER_KPA; }
            }
            if (!G.isNum(v)) return null;
            return c.conv ? c.conv(v) : v;
        }
        function chText(c, v) {
            if (!G.isNum(v)) return '--';
            if (c.id === 'gear') return v < 0 ? 'R' : v === 0 ? 'N' : String(Math.round(v));
            const s = v.toFixed(c.dec);
            return c.dec === 0 && Math.abs(v) >= 1000 ? thousands(Math.round(v)) : s;
        }

        /* ---------- the logo in the background ---------- */
        function watermark(cv, top, bottom) {
            const h = Math.min(370, bottom - top - 20), k = h / LOGO.h, w = LOGO.w * k;
            const L = G.layer('pp-logo|' + Math.round(h), Math.ceil(w), Math.ceil(h), (c) => {
                LOGO.shapes.forEach((s) => {
                    const pts = [];
                    for (let i = 0; i < s.p.length; i += 2) pts.push([s.p[i] * k, s.p[i + 1] * k]);
                    c.fill(pts, s.hole ? BG : withAlpha(s.c, LOGO_ALPHA));
                });
            }, cv.textScale);
            cv.blit(L, (W - w) / 2, (top + bottom - h) / 2);
        }

        /* ---------- shared drawing ---------- */
        function title(cv, cx, y, s, col, size) { cv.text(s, cx, y + 44, size || 26, col || DIM, { font: 'bold', align: 'center', spacing: 4 }); }
        function value(cv, cx, base, s, size, col, unit, usize) {
            const font = /^[0-9.,:%-]*$/.test(s) ? 'num' : 'bold';
            const nw = cv.textWidth(s, size, { font }), uw = unit ? cv.textWidth(unit, usize, { font: 'bold' }) + 8 : 0;
            const x = cx - (nw + uw) / 2;
            cv.text(s, x, base, size, col, { font });
            if (unit) cv.text(unit, x + nw + 8, base, usize, DIM, { font: 'bold' });
        }
        function pair(cv, cx, y, items, gap) {
            gap = gap || 230;
            const x0 = cx - gap / 2 * (items.length - 1);
            items.forEach((it, i) => {
                const x = x0 + i * gap;
                cv.text(it[0], x, y, 17, FAINT, { font: 'bold', align: 'center', spacing: 2 });
                value(cv, x, y + 50, it[1], 46, it[2], it[3], 18);
            });
        }
        /** A footer line: label in grey, figure in colour, centred on cx. */
        function foot(cv, cx, y, label, fig, col) {
            const lw = cv.textWidth(label + ' ', 22, { font: 'bold', spacing: 1 }), fw = cv.textWidth(fig, 22, { font: 'bold', spacing: 1 });
            const fx = cx - (lw + fw) / 2;
            cv.text(label + ' ', fx, y, 22, DIM, { font: 'bold', spacing: 1 });
            cv.text(fig, fx + lw, y, 22, col || BLUE, { font: 'bold', spacing: 1 });
        }
        /**
         * The big arc of FLEX FUEL: o = { cx, top, h, label, frac, big, bigCol, unit, unitCol, c0, c1, ends, foot: [label, fig, col], marks }
         */
        /**
         * The thermometer: a slim upright bar at the slot's left, filled from the bottom; beside it, at the bottom,
         * the label, the number (o.tUnit after it) and the footer. o.w is the slot's width (centred on o.cx).
         */
        function thermo(cv, o) {
            const w = o.w || 760, x0 = o.cx - w / 2 + (w > 500 ? 70 : 20), bw = w > 500 ? 26 : 22;
            const y0 = o.top + 40, y1 = o.top + o.h - 30, bh = y1 - y0;
            cv.roundRect(x0, y0, bw, bh, bw / 2, withAlpha(TRACK, 0.95));
            if (G.isNum(o.frac) && o.frac > 0.005) {
                const fh = Math.max(bw, bh * G.clamp(o.frac, 0, 1));
                cv.roundRect(x0, y1 - fh, bw, fh, bw / 2, o.c1);
            }
            (o.marks || []).forEach((f) => cv.fillRect(x0 - 8, y1 - bh * G.clamp(f, 0, 1) - 1.5, bw + 16, 3, withAlpha(WHITE, 0.75)));
            const tx = x0 + bw + (w > 500 ? 50 : 30), big = w > 500 ? 190 : 110;
            const nb = y1 - 48;
            cv.text(o.label, tx, nb - big * 0.78 - 22, w > 500 ? 26 : 20, DIM, { font: 'bold', spacing: 4 });
            const font = /^[0-9.,:%-]*$/.test(o.big) ? 'num' : 'bold', size = big * (o.bigScale || 1);
            const nw = cv.text(o.big, tx, nb, size, o.bigCol || WHITE, { font });
            const u = o.tUnit != null ? o.tUnit : o.bigUnit;
            if (u) cv.text(u, tx + nw + 8, nb, w > 500 ? 40 : 26, DIM, { font: 'bold' });
            if (o.foot) {
                const lw = o.foot[0] ? cv.text(o.foot[0] + ' ', tx, y1, 20, DIM, { font: 'bold', spacing: 1.5 }) : 0;
                cv.text(o.foot[1], tx + lw, y1, 20, o.foot[2] || BLUE, { font: 'bold', spacing: 1.5 });
            }
        }
        function gauge(cv, o) {
            if (LOOK === 'termo') return thermo(cv, o);
            const r1 = o.r || G.clamp((o.h - 170) / 1.5, 150, 215), r0 = r1 * 0.8, z = r1 / 150;
            const cx = o.cx, cy = o.top + 66 + r1;
            title(cv, cx, o.top, o.label);
            cv.arc(cx, cy, r0, r1, -120, 120, withAlpha(TRACK, 0.9));
            if (G.isNum(o.frac) && o.frac > 0.005) cv.arc(cx, cy, r0, r1, -120, -120 + 240 * G.clamp(o.frac, 0, 1), o.c0, { ramp: [o.c0, o.c1], rampFrom: -120, rampTo: 120 });
            (o.marks || []).forEach((f) => { const a = -120 + 240 * G.clamp(f, 0, 1); cv.arc(cx, cy, r0 - 6, r1 + 6, a - 0.8, a + 0.8, withAlpha(WHITE, 0.7)); });
            value(cv, cx, cy + 55 * z, o.big, 112 * z * (o.bigScale || 1), o.bigCol || WHITE, o.bigUnit, 34 * z);
            if (o.unit) cv.text(o.unit, cx, cy - 62 * z, 20 * Math.min(z, 1.3), o.unitCol || o.c1, { font: 'bold', align: 'center', spacing: 5 });
            if (o.ends) {
                const ex = r1 * 0.866 - 15, ey = cy + r1 * 0.5 + 34;
                cv.text(o.ends[0], cx - ex, ey, 19, FAINT, { font: 'bold', align: 'center' });
                cv.text(o.ends[1], cx + ex, ey, 19, FAINT, { font: 'bold', align: 'center' });
            }
            if (o.foot) foot(cv, cx, o.top + o.h - 26, o.foot[0], o.foot[1], o.foot[2]);
        }
        function nudge(key, by, lo, hi, dec) {
            settings.set(key, Number(G.clamp((num(key) || 0) + by, lo, hi).toFixed(dec)));
            return render();
        }
        function stepList(key, dir) {
            const it = settings.item(key), steps = (it && it.steps) || [];
            const cur = settings.get(key);
            let i = steps.indexOf(cur);
            if (i < 0) i = steps.findIndex((x) => x >= cur);
            const n = steps[G.clamp(i + dir, 0, steps.length - 1)];
            if (n !== undefined) settings.set(key, n);
            return render();
        }
        const halves = () => { const gap = 20, w = (W - 32 - gap) / 2; return { w, l: 16 + w / 2, r: 16 + w + gap + w / 2 }; };

        /* ================= ESSENTIALS ================= */
        function essValues(d) {
            if (d.demo) {
                const t = Date.now() / 1000;
                return { oil: F(d.oil), coolant: F(d.coolant), gb: F(G.isNum(d.oil) ? d.oil - 14 : null), iat: F(32 + 8 * Math.sin(t / 7)) };
            }
            return { oil: F(d.oil), coolant: F(d.coolant), gb: F(ess.gearbox()), iat: F(ess.iat()) };
        }
        const mono = () => { const h = process.hrtime(); return h[0] * 1000 + h[1] / 1e6; };
        const hist = { oil: [], coolant: [], gb: [] };
        let lastHist = 0;
        function track(v) {
            const m = mono();
            if (m - lastHist < 5000) return;
            lastHist = m;
            Object.keys(hist).forEach((k) => {
                if (G.isNum(v[k])) hist[k].push([m, v[k]]);
                while (hist[k].length > 240) hist[k].shift();
            });
        }
        car.onSample(() => {}, () => { Object.keys(hist).forEach((k) => { hist[k].length = 0; }); });
        function measured(key) {
            const h = hist[key], last = h.length ? h[h.length - 1][0] : 0;
            const pts = h.filter((p) => last - p[0] < 180000);
            if (pts.length < 4) return { rate: null, span: 0 };
            const n = pts.length, mx = pts.reduce((a, p) => a + p[0], 0) / n, my = pts.reduce((a, p) => a + p[1], 0) / n;
            let nu = 0, de = 0;
            pts.forEach((p) => { nu += (p[0] - mx) * (p[1] - my); de += (p[0] - mx) * (p[0] - mx); });
            return { rate: de ? nu / de * 60000 : null, span: pts[n - 1][0] - pts[0][0] };
        }
        function eta(key, temp, target, d) {
            if (G.isNum(d.rpm) && d.rpm < 300) return { state: 'off' };
            const m = measured(key), typ = TYPICAL[key][G.isNum(d.speed) && d.speed > 10 ? 'drive' : 'idle'];
            const w = G.clamp(m.span / 120000, 0, 1), rate = G.isNum(m.rate) ? w * m.rate + (1 - w) * typ : typ;
            if (w > 0.8 && rate < 0.25) return { state: 'stalled' };
            return { state: 'warming', min: (target - temp) / Math.max(0.25, rate) };
        }
        function judge(def, v, d) {
            const lo = num(def.min), hi = Math.max(num(def.max), lo + 1), pct = Number(settings.get('warnPct')) || 10;
            const span = hi - lo, barLo = Math.min(lo - span * 0.6, 40), barHi = hi + span * 0.15;
            const at = (x) => G.clamp((x - barLo) / (barHi - barLo), 0, 1);
            const base = { marks: [at(lo), at(hi)], lo, hi, barLo, barHi, warn: hi - span * pct / 100 };
            if (!G.isNum(v)) return Object.assign(base, { col: DIM, text: 'SIN DATO', fill: 0 });
            const fill = at(v);
            if (v > hi) return Object.assign(base, { col: RED, text: TIRED, fill, alert: true });
            if (v >= hi - span * pct / 100) return Object.assign(base, { col: AMBER, text: NEAR, fill });
            if (v < lo && def.cold) {
                const e = eta(def.key, v, lo, d);
                const text = e.state === 'off' ? 'FRIO  MOTOR APAGADO' : e.state === 'stalled' ? 'FRIO  NO CALIENTA'
                    : 'FRIO  LISTO EN ' + (e.min > 60 ? '+60' : Math.max(1, Math.round(e.min))) + ' MIN';
                return Object.assign(base, { col: COLD, text, fill });     // cold: blue, not red (red is hot)
            }
            return Object.assign(base, { col: GREEN, text: READY, fill });
        }
        function renderEss(cv, top, bottom, d) {
            const v = essValues(d), h = bottom - top, w = (W - 32) / 4, now = Date.now();
            track(v);
            VALUES.forEach((def, i) => {
                const j = judge(def, v[def.key], d), cx = 16 + w * i + w / 2;
                const s = G.isNum(v[def.key]) ? String(Math.round(G.smooth(def.key, v[def.key]))) : '--';
                const col = j.alert ? withAlpha(RED, 0.75 + 0.25 * Math.sin(now / 200)) : j.col;
                gauge(cv, { cx, top, h, w, r: 150, label: def.label, frac: j.fill, big: s, bigCol: col, unit: '°F', unitCol: DIM, tUnit: '°F',
                    c0: withAlpha(j.col, 0.55), c1: j.col, marks: j.marks, foot: LOOK === 'termo' ? ['', j.text, j.col] : null });
                if (LOOK === 'termo') return;
                let ts = 22;
                while (ts > 14 && cv.textWidth(j.text, ts, { font: 'bold', spacing: 1.5 }) > w - 20) ts -= 1;
                cv.text(j.text, cx, top + h - 26, ts, j.col, { font: 'bold', align: 'center', spacing: 1.5 });
            });
        }

        /* ================= ETANOL / CALCULADORA ================= */
        function tankNow(d) {
            if (d.demo) return { eth: 38, gal: 6.0 };
            const l = ff.litres(), gal = l !== null ? l / L_PER_GAL : null, e = ff.ethanol();
            if (G.isNum(e)) return { eth: e, gal };
            return { eth: num('ethManual'), gal, manual: true };
        }
        const gal = (g) => (G.isNum(g) ? g.toFixed(1) : '--');
        const eNum = (e) => (G.isNum(e) ? 'E' + Math.round(e) : '--');
        function renderEth(cv, top, bottom, n) {
            const hv = halves(), h = bottom - top, tank = num('tank') || 15.6;
            gauge(cv, { cx: hv.l - 40, top, h, w: hv.w, tUnit: n.manual ? 'MANUAL' : '', label: 'ETANOL', frac: G.isNum(n.eth) ? n.eth / 100 : null, big: eNum(n.eth),
                unit: n.manual ? 'MANUAL' : '', c0: BLUE0, c1: BLUE1 });
            gauge(cv, { cx: hv.r + 40, top, h, w: hv.w, tUnit: 'gal', label: 'GASOLINA', frac: G.isNum(n.gal) ? n.gal / tank : null, big: gal(n.gal),
                unit: 'GALONES', c0: ORANGE0, c1: ORANGE1 });
        }
        function mix(n) {
            const T = num('target'), P = num('purity'), tank = num('tank') || 15.6;
            if (!G.isNum(n.eth) || !G.isNum(n.gal)) return null;
            const C = n.eth, Gal = n.gal, space = Math.max(0, tank - Gal);
            if (T <= C) return { add: 0, end: C, total: Gal, space };
            const add = P > T ? Gal * (T - C) / (P - T) : Infinity;
            if (add <= space) return { add, end: T, total: Gal + add, space };
            return { add, end: (Gal * C + space * P) / tank, total: tank, space, over: true };
        }
        function renderCalc(cv, top, n) {
            const hv = halves(), P = num('purity'), T = num('target'), b = 70, by = top + 150;
            title(cv, hv.l, top, 'OBJETIVO');
            G.button(cv, ctxTheme, hv.l - 250, by - b / 2, b, b, '-', () => nudge('target', -1, 0, Math.max(1, P - 1), 0), { key: 'target-' });
            G.button(cv, ctxTheme, hv.l + 250 - b, by - b / 2, b, b, '+', () => nudge('target', 1, 0, Math.max(1, P - 1), 0), { key: 'target+' });
            value(cv, hv.l, by + 45, 'E' + Math.round(T), 120, WHITE);
            pair(cv, hv.l, top + 290, [['AHORA', eNum(n.eth), BLUE], ['EN EL TANQUE', gal(n.gal), WHITE, 'gal']]);
            const m = mix(n), over = m && m.over;
            title(cv, hv.r, top, over ? 'NO CABE' : 'AGREGAR ETANOL', over ? RED : ORANGE);
            value(cv, hv.r, by + 45, m ? (isFinite(m.add) ? m.add.toFixed(1) : '--') : '--', 120, over ? RED : BLUE, 'gal', 30);
            if (!m) { pair(cv, hv.r, top + 290, [['QUEDAS EN', '--', GREEN], ['TANQUE TOTAL', '--', WHITE, 'gal']]); return; }
            pair(cv, hv.r, top + 290, over
                ? [['LLENO QUEDAS EN', eNum(m.end), GREEN], ['ESPACIO', gal(m.space), WHITE, 'gal']]
                : [['QUEDAS EN', eNum(m.end), GREEN], ['TANQUE TOTAL', gal(m.total), WHITE, 'gal']]);
        }

        /* ================= DENSITY / TIEMPOS ================= */
        function readings(d) {
            if (d.demo) {
                const t = Date.now() / 1000, amb = 18 + 1.5 * Math.sin(t / 20);
                return { kpa: 75.0 + 0.1 * Math.sin(t / 30), amb, iat: amb + 20 + 3 * Math.sin(t / 7) };
            }
            return { kpa: da.baro(), amb: da.ambient(), iat: da.iat() };
        }
        function renderDa(cv, top, bottom, r) {
            const hv = halves(), h = bottom - top, limit = num('daLimit'), rh = num('humidity');
            const a = air(r.kpa, r.amb, rh), dam = a ? G.smooth('da', a.da) : null;
            const col = a ? (a.da < limit ? GREEN : AMBER) : DIM;
            gauge(cv, { cx: hv.l - 40, top, h, w: hv.w, tUnit: 'm', label: 'DENSITY ALTITUDE', frac: a ? dam / SCALE_M : null,
                big: a ? thousands(Math.round(dam / 10) * 10) : '--', bigCol: col, bigScale: 0.85, unit: 'METROS', unitCol: col,
                c0: withAlpha(col, 0.55), c1: col, marks: [limit / SCALE_M],
                foot: ['AMBIENTE', (G.isNum(r.amb) ? Math.round(F(r.amb)) + '°F' : '--') + '    PRESION ' + (G.isNum(r.kpa) ? (r.kpa * 0.2953).toFixed(2) + ' inHg' : '--'), WHITE] });
            const ratio = a ? a.ratio * 100 : null;
            gauge(cv, { cx: hv.r + 40, top, h, w: hv.w, label: 'AIRE PARA EL MOTOR', frac: G.isNum(ratio) ? ratio / 100 : null,
                big: G.isNum(ratio) ? String(Math.round(ratio)) : '--', bigUnit: G.isNum(ratio) ? '%' : '', unit: 'VS NIVEL MAR', c0: BLUE0, c1: BLUE1,
                foot: ['IAT', (G.isNum(r.iat) ? Math.round(F(r.iat)) + '°F' : '--') + '    HUMEDAD ' + rh + '%', WHITE] });
        }
        function renderTimes(cv, top, r) {
            const hv = halves(), et = num('et'), trap = num('trap'), b = 70, by = top + 150;
            const a = air(r.kpa, r.amb, num('humidity')), k = (num('turbo') || 0) / 100;
            title(cv, hv.l, top, 'TU PASADA AQUI');
            G.button(cv, ctxTheme, hv.l - 250, by - b / 2, b, b, '-', () => nudge('et', -0.01, 6, 25, 2), { key: 'et-' });
            G.button(cv, ctxTheme, hv.l + 250 - b, by - b / 2, b, b, '+', () => nudge('et', 0.01, 6, 25, 2), { key: 'et+' });
            value(cv, hv.l, by + 45, et.toFixed(2), 120, WHITE, 's', 30);
            const ty = top + 300, f = a ? Math.pow(Math.max(0.5, a.cf), k / 3) : null;
            cv.text('TRAP', hv.l, ty - 50, 17, FAINT, { font: 'bold', align: 'center', spacing: 2 });
            // the trap is kept in mph; shown (and stepped by one) in km/h or mph, as AJUSTES says
            const kmh = settings.get('trapUnit') !== 'mph', tk = kmh ? KMH_PER_MPH : 1, tu = kmh ? 'km/h' : 'mph';
            G.button(cv, ctxTheme, hv.l - 160, ty - 30, 60, 60, '-', () => nudge('trap', -1 / tk, 40, 250, 3), { key: 'trap-' });
            G.button(cv, ctxTheme, hv.l + 100, ty - 30, 60, 60, '+', () => nudge('trap', 1 / tk, 40, 250, 3), { key: 'trap+' });
            value(cv, hv.l, ty + 18, String(Math.round(trap * tk)), 56, WHITE, tu, 18);
            // the right half mirrors the left: same places, the run in sea-level air
            title(cv, hv.r, top, 'A NIVEL DEL MAR', GREEN);
            value(cv, hv.r, by + 45, f ? (et / f).toFixed(2) : '--', 120, GREEN, f ? 's' : '', 30);
            cv.text('TRAP', hv.r, ty - 50, 17, FAINT, { font: 'bold', align: 'center', spacing: 2 });
            value(cv, hv.r, ty + 18, f ? String(Math.round(trap * f * tk)) : '--', 56, GREEN, f ? tu : '', 18);
        }

        /* ================= AJUSTES: three groups ================= */
        const GROUPS = ['ESSENTIALS', 'ETANOL', 'DENSITY', 'DYNO'];
        let group = 0;
        const ITEMS = [
            VALUES.map((v) => ({ label: v.label, keys: [v.min, v.max], unit: '°F', list: true })),
            [
                { label: 'PUREZA DEL ETANOL', key: 'purity', unit: '%', by: 1, lo: 50, hi: 100, dec: 0, fmt: (x) => String(Math.round(x)) },
                { label: 'TAMANO DEL TANQUE', key: 'tank', unit: 'gal', by: 0.1, lo: 8, hi: 30, dec: 1, fmt: (x) => Number(x).toFixed(1) },
                { label: 'ETANOL MANUAL', key: 'ethManual', unit: '', by: 1, lo: 0, hi: 100, dec: 0, fmt: (x) => 'E' + Math.round(x), why: true },
            ],
            [
                { label: 'HUMEDAD', key: 'humidity', unit: '%', list: true, fmt: (x) => String(x) },
                { label: 'EFECTO TURBO', key: 'turbo', unit: '%', list: true, fmt: (x) => String(x) },
                { label: 'DA VERDE HASTA', key: 'daLimit', unit: 'm', by: 50, lo: 0, hi: 5000, dec: 0, fmt: (x) => thousands(x) },
                { label: 'TRAP SPEED EN', key: 'trapUnit', unit: '', fmt: (x) => (x === 'mph' ? 'MPH' : 'KM/H'),
                    go: () => { settings.set('trapUnit', settings.get('trapUnit') === 'mph' ? 'kmh' : 'mph'); return render(); } },
            ],
            [
                { label: 'PESO CON PILOTO Y GASOLINA', key: 'dynoKg', unit: 'kg', by: 10, lo: 1000, hi: 3000, dec: 0, fmt: (x) => thousands(x) },
                { label: 'PERDIDA DE TRANSMISION', key: 'dynoLoss', unit: '%', by: 1, lo: 0, hi: 30, dec: 0, fmt: (x) => String(Math.round(x)) },
            ],
        ];
        function renderSet(cv, top, bottom) {
            const h = bottom - top;
            // the group switch: three words across the top, the chosen one white and underlined
            const gw = 260, gx0 = W / 2 - gw * 1.5;
            GROUPS.forEach((g, i) => {
                const cx = gx0 + gw * i + gw / 2, on = i === group;
                G.button(cv, ctxTheme, cx - gw / 2 + 10, top + 4, gw - 20, 50, g, () => { group = i; return render(); }, { key: 'grp' + i, primary: on });
            });
            const items = ITEMS[group], n = items.length, w = (W - 32) / n, y0 = top + 70;
            items.forEach((s, i) => {
                const cx = 16 + w * i + w / 2, b = 70;
                cv.text(s.label, cx, y0 + 30, 22, WHITE, { font: 'bold', align: 'center', spacing: 3 });
                if (s.keys) {               // a range: MIN and MAX, one under the other
                    s.keys.forEach((key, k) => {
                        const y = y0 + 80 + k * 160;
                        cv.text(k ? 'MAX' : 'MIN', cx, y + 6, 16, FAINT, { font: 'bold', align: 'center', spacing: 2 });
                        value(cv, cx, y + 80, String(settings.get(key)), 72, WHITE, s.unit, 22);
                        G.button(cv, ctxTheme, cx - 170, y + 20, b, b, '-', () => stepList(key, -1), { key: key + '-' });
                        G.button(cv, ctxTheme, cx + 100, y + 20, b, b, '+', () => stepList(key, 1), { key: key + '+' });
                    });
                    return;
                }
                value(cv, cx, y0 + 200, s.fmt(settings.get(s.key)), 110, WHITE, s.unit, 30);
                if (s.why) cv.text(ff.ethWhy(), cx, y0 + 250, 16, FAINT, { font: 'bold', align: 'center' });
                const go = (dir) => (s.go ? s.go(dir) : s.list ? stepList(s.key, dir) : nudge(s.key, dir * s.by, s.lo, s.hi, s.dec));
                G.button(cv, ctxTheme, cx - 110 - b / 2, top + h - b - 20, b, b, '-', () => go(-1), { key: s.key + '-' });
                G.button(cv, ctxTheme, cx + 110 - b / 2, top + h - b - 20, b, b, '+', () => go(1), { key: s.key + '+' });
            });
        }

        /* ================= the race dash look: one box per value ================= */
        const LOGO_BAND = Math.round(54 * Z);           // a strip under the boxes, Jorge's logo centred in it on every tab
        function cornerLogo(cv, bottom, note) {
            const h = LOGO_BAND - 10, k = h / LOGO.h, w = LOGO.w * k;
            const L = G.layer('pp-corner|' + h, Math.ceil(w), Math.ceil(h), (c) => {
                LOGO.shapes.forEach((s) => {
                    const pts = [];
                    for (let i = 0; i < s.p.length; i += 2) pts.push([s.p[i] * k, s.p[i + 1] * k]);
                    c.fill(pts, s.hole ? BG : s.c);
                });
            }, cv.textScale);
            const y = bottom - h;
            const lx = (W - w) / 2, ry = y + h * 0.55, gap = 24;    // centred, a thin rule either side
            if (note) cv.text(note, 16, ry + 7, 17, FAINT, { font: LABF, spacing: 1 });
            else cv.fillRect(16, ry, lx - gap - 16, 2, EDGE);
            cv.fillRect(lx + w + gap, ry, W - 16 - (lx + w + gap), 2, EDGE);
            cv.blit(L, lx, y);
        }
        /** A box with a coloured header bar (black words on it); returns the body's top. */
        function panel(cv, x, y, w, h, label, hcol, tight) {
            cv.roundRect(x, y, w, h, 6, PANEL);
            cv.strokeRoundRect(x, y, w, h, 6, 2.5, EDGE);
            cv.roundRect(x + 1.5, y + 1.5, w - 3, HEAD, 4, hcol);
            let ls = 25;
            const sp = tight ? 1 : 4;          // channel names (their own case, e.g. 'Oil temp'): no wide spacing
            while (ls > 16 && cv.textWidth(label, ls, { font: LABF, spacing: sp }) > w - 36) ls--;
            cv.text(label, x + 18, y + HEAD - 11, ls, '#000000', { font: LABF, spacing: sp });
            return y + HEAD;
        }
        /** The big figure (Saira) and its unit (Barlow), centred on cx as one. */
        function figure(cv, cx, base, s, size, col, unit, usize) {
            const nw = cv.textWidth(s, size, { font: NUMF }), uw = unit ? cv.textWidth(unit, usize, { font: LABF }) + 10 : 0;
            const x = cx - (nw + uw) / 2;
            cv.text(s, x, base, size, col || WHITE, { font: NUMF });
            if (unit) cv.text(unit, x + nw + 10, base, usize, DIM, { font: LABF });
        }
        /** A figure as big as fits the width, at most max. */
        function fitSize(cv, s, max, width, unit, usize) {
            const w100 = cv.textWidth(s, 100, { font: NUMF }) / 100, uw = unit ? cv.textWidth(unit, usize, { font: LABF }) + 10 : 0;
            return Math.min(max, (width - uw) / Math.max(0.01, w100));
        }
        /** A bar of n segments; colourAt(f) for a lit one at f (0..1 along the bar), dark past frac. */
        function segBar(cv, x, y, w, h, n, frac, colourAt) {
            const gap = 4, sw = (w - gap * (n - 1)) / n;
            for (let i = 0; i < n; i++) {
                const f = (i + 0.5) / n, on = G.isNum(frac) && f <= frac;
                cv.roundRect(x + i * (sw + gap), y, sw, h, 2, on ? colourAt(f) : '#161d27');
            }
        }
        /** The line at the bottom of a box: [label, figure, colour] left, middle, right. */
        function row3(cv, x, y, w, items) {
            const at = [['left', x + 18], ['center', x + w / 2], ['right', x + w - 18]];
            items.forEach((it, i) => {
                if (!it) return;
                const lab = it[0] ? it[0] + (it[1] ? ' ' : '') : '', fig = it[1] || '';
                const lw = cv.textWidth(lab, 21, { font: LABF, spacing: 1.5 }), fw = cv.textWidth(fig, 21, { font: LABF, spacing: 1.5 });
                let sx = at[i][1];
                if (at[i][0] === 'center') sx -= (lw + fw) / 2; else if (at[i][0] === 'right') sx -= lw + fw;
                if (lab) cv.text(lab, sx, y, 21, DIM, { font: LABF, spacing: 1.5 });
                if (fig) cv.text(fig, sx + lw, y, 21, it[2] || WHITE, { font: LABF, spacing: 1.5 });
            });
        }
        const boxes = (n, top, bottom) => {
            const gap = 14, w = (W - 32 - gap * (n - 1)) / n;
            return Array.from({ length: n }, (_, i) => ({ x: 16 + i * (w + gap), y: top + 2, w, h: bottom - top - 4 }));
        };
        /** A value box: header, big figure in the middle, segment bar, bottom line. */
        function valueBox(cv, b, o) {
            const body = panel(cv, b.x, b.y, b.w, b.h, o.label, o.hcol, o.tight);
            const barY = b.y + b.h - 78, mid = (body + barY - (o.status ? 40 : 0)) / 2;
            const size = fitSize(cv, o.big, o.max || 150, b.w - 50, o.unit, o.usize || 34);
            figure(cv, b.x + b.w / 2, mid + size * 0.36, o.big, size, o.col || WHITE, o.unit, o.usize || 34);
            if (o.status) {
                let ss = 26;
                while (ss > 16 && cv.textWidth(o.status[0], ss, { font: LABF, spacing: 2 }) > b.w - 36) ss -= 1;
                cv.text(o.status[0], b.x + b.w / 2, barY - 22, ss, o.status[1], { font: LABF, align: 'center', spacing: 2 });
            }
            segBar(cv, b.x + 18, barY, b.w - 36, 30, o.segs || 24, o.frac, o.segCol);
            row3(cv, b.x, b.y + b.h - 18, b.w, o.row || []);
        }

        /** A smaller box for 5 to 8 values: the status beside the name, a thin bar, MIN / MAX only for the temperatures. */
        function compactBox(cv, b, o) {
            const HH = CHEAD;
            cv.roundRect(b.x, b.y, b.w, b.h, 6, PANEL);
            cv.strokeRoundRect(b.x, b.y, b.w, b.h, 6, 2.5, EDGE);
            cv.roundRect(b.x + 1.5, b.y + 1.5, b.w - 3, HH, 4, o.hcol);
            let ls = 22;
            while (ls > 14 && cv.textWidth(o.label, ls, { font: LABF, spacing: 1 }) > b.w - 28) ls--;
            cv.text(o.label, b.x + 14, b.y + HH - 9, ls, '#000000', { font: LABF, spacing: 1 });
            const barY = b.y + b.h - 50, body = b.y + HH, mid = (body + barY) / 2;
            const size = fitSize(cv, o.big, 92, b.w - 40, o.unit, 26);
            figure(cv, b.x + b.w / 2, mid + size * 0.36, o.big, size, WHITE, o.unit, 26);
            segBar(cv, b.x + 14, barY, b.w - 28, 16, 20, o.frac, o.segCol);
            if (o.lo != null) {
                cv.text('MIN ' + o.lo, b.x + 14, b.y + b.h - 11, 17, DIM, { font: LABF, spacing: 1.5 });
                cv.text('MAX ' + o.hi, b.x + b.w - 14, b.y + b.h - 11, 17, DIM, { font: LABF, align: 'right', spacing: 1.5 });
                if (o.status) {                    // between MIN and MAX, in the state's colour
                    const room = b.w - 28 - cv.textWidth('MIN ' + o.lo, 17, { font: LABF, spacing: 1.5 }) - cv.textWidth('MAX ' + o.hi, 17, { font: LABF, spacing: 1.5 }) - 24;
                    let ss = 17;
                    while (ss > 11 && cv.textWidth(o.status, ss, { font: LABF, spacing: 1 }) > room) ss--;
                    cv.text(o.status, b.x + b.w / 2, b.y + b.h - 11, ss, o.scol, { font: LABF, align: 'center', spacing: 1 });
                }
            }
        }
        /** n boxes: one row up to 4, two rows (the second centred) from 5. */
        function grid(n, top, bottom) {
            if (n <= 4) return boxes(n, top, bottom);
            const per = Math.ceil(n / 2), gap = 14, rh = (bottom - top - gap) / 2, w = (W - 32 - gap * (per - 1)) / per, out = [];
            for (let i = 0; i < n; i++) {
                const r = i < per ? 0 : 1, c = r ? i - per : i, inRow = r ? n - per : per;
                const x0 = 16 + ((per - inRow) * (w + gap)) / 2;
                out.push({ x: x0 + c * (w + gap), y: top + 2 + r * (rh + gap), w, h: rh - 4 });
            }
            return out;
        }
        function pEss(cv, top, bottom, d) {
            const tv = essValues(d), now = Date.now(), list = slots(), small = list.length > 4;
            track(tv);
            grid(list.length, top, bottom).forEach((b, i) => {
                const c = list[i], v = chValue(c, d, tv);
                let o;
                if (c.temp) {
                    const def = TEMP_DEF[c.id], j = judge(def, v, d);
                    const blink = j.alert && Math.sin(now / 180) < 0;
                    const zone = (f) => {
                        const t = j.barLo + (j.barHi - j.barLo) * f;
                        return t > j.hi ? RED : t >= j.warn ? AMBER : t < j.lo && def.cold ? COLD : GREEN;
                    };
                    o = { label: c.name, hcol: blink ? '#5a1010' : j.col, big: G.isNum(v) ? String(Math.round(G.smooth(c.id, v))) : '--', unit: c.unit,
                        frac: j.fill, segCol: zone, status: j.text, scol: j.col, lo: j.lo, hi: j.hi };
                } else {
                    const sc = c.id === 'fuel' ? [0, num('tank') || 15.6] : c.scale;
                    const sv = G.isNum(v) && c.id !== 'gear' ? G.smooth(c.id, v) : v;
                    o = { label: c.name, hcol: G.isNum(v) ? GREEN : DIM, big: chText(c, sv), unit: c.unit,
                        frac: G.isNum(v) ? G.clamp((v - sc[0]) / (sc[1] - sc[0]), 0, 1) : null, segCol: () => GREEN };
                }
                if (small) return compactBox(cv, b, o);
                valueBox(cv, b, { tight: true, label: o.label, hcol: o.hcol, big: o.big, unit: o.unit, max: 150, frac: o.frac, segCol: o.segCol, segs: 20,
                    status: [o.status || '', o.scol || GREEN], row: o.lo != null ? [['MIN', String(o.lo)], null, ['MAX', String(o.hi)]] : [] });
            });
        }
        function pEth(cv, top, bottom, n) {
            const [a, b] = boxes(2, top, bottom), tank = num('tank') || 15.6;
            const alcohol = G.isNum(n.eth) && G.isNum(n.gal) ? (n.gal * n.eth / 100).toFixed(1) + ' gal' : '--';
            valueBox(cv, a, { label: 'ETANOL', hcol: BLUE1, big: eNum(n.eth), max: 210, frac: G.isNum(n.eth) ? n.eth / 100 : null,
                segCol: () => BLUE1, segs: 40, row: [['E0'], n.manual ? ['', 'MANUAL', AMBER] : ['', 'SENSOR MHD', BLUE1], ['E100']] });
            valueBox(cv, b, { label: 'GASOLINA', hcol: ORANGE1, big: gal(n.gal), unit: 'gal', usize: 44, max: 210,
                frac: G.isNum(n.gal) ? n.gal / tank : null, segCol: () => ORANGE1, segs: 40,
                row: [['VACIO'], ['ALCOHOL ADENTRO', alcohol, BLUE1], ['LLENO']] });
        }
        function pCalc(cv, top, bottom, n) {
            const [a, b] = boxes(2, top, bottom), P = num('purity'), T = num('target'), bs = 80;
            let body = panel(cv, a.x, a.y, a.w, a.h, 'OBJETIVO', '#c9d3e0');
            const mid = (body + a.y + a.h - 50) / 2;
            G.button(cv, ctxTheme, a.x + 30, mid - bs / 2, bs, bs, '-', () => nudge('target', -1, 0, Math.max(1, P - 1), 0), { key: 'target-' });
            G.button(cv, ctxTheme, a.x + a.w - 30 - bs, mid - bs / 2, bs, bs, '+', () => nudge('target', 1, 0, Math.max(1, P - 1), 0), { key: 'target+' });
            figure(cv, a.x + a.w / 2, mid + 150 * 0.36, 'E' + Math.round(T), 150, WHITE);
            row3(cv, a.x, a.y + a.h - 18, a.w, [['AHORA', eNum(n.eth), BLUE1], null, ['EN EL TANQUE', gal(n.gal) + ' gal']]);
            const m = mix(n), over = m && m.over;
            body = panel(cv, b.x, b.y, b.w, b.h, over ? 'NO CABE' : 'AGREGAR ETANOL', over ? RED : ORANGE1);
            const s = m ? (isFinite(m.add) ? m.add.toFixed(1) : '--') : '--';
            figure(cv, b.x + b.w / 2, mid + 170 * 0.36, s, 170, over ? RED : WHITE, 'gal', 44);
            row3(cv, b.x, b.y + b.h - 18, b.w, !m ? [['QUEDAS EN', '--'], null, ['TANQUE TOTAL', '--']] : over
                ? [['LLENO QUEDAS EN', eNum(m.end), GREEN], null, ['ESPACIO', gal(m.space) + ' gal']]
                : [['QUEDAS EN', eNum(m.end), GREEN], null, ['TANQUE TOTAL', gal(m.total) + ' gal']]);
        }
        function pDa(cv, top, bottom, r) {
            const [a, b] = boxes(2, top, bottom), limit = num('daLimit'), rh = num('humidity');
            const ar = air(r.kpa, r.amb, rh), dam = ar ? G.smooth('da', ar.da) : null;
            const col = ar ? (ar.da < limit ? GREEN : AMBER) : DIM;
            valueBox(cv, a, { label: 'DENSITY ALTITUDE', hcol: col, big: ar ? thousands(Math.round(dam / 10) * 10) : '--', unit: 'm', usize: 44, max: 190,
                frac: ar ? dam / SCALE_M : null, segs: 40, segCol: (f) => (f * SCALE_M <= limit ? GREEN : AMBER),
                row: [['AMBIENTE', G.isNum(r.amb) ? Math.round(F(r.amb)) + '°F' : '--'], ['VERDE HASTA', thousands(limit) + ' m', GREEN],
                    ['PRESION', G.isNum(r.kpa) ? (r.kpa * 0.2953).toFixed(2) + ' inHg' : '--']] });
            const ratio = ar ? ar.ratio * 100 : null;
            valueBox(cv, b, { label: 'AIRE PARA EL MOTOR', hcol: BLUE1, big: G.isNum(ratio) ? String(Math.round(ratio)) : '--', unit: '%', usize: 44, max: 190,
                frac: G.isNum(ratio) ? ratio / 100 : null, segs: 40, segCol: () => BLUE1,
                row: [['IAT', G.isNum(r.iat) ? Math.round(F(r.iat)) + '°F' : '--'], ['', 'VS NIVEL DEL MAR', DIM], ['HUMEDAD', rh + '%']] });
        }
        function pTimes(cv, top, bottom, r) {
            const [a, b] = boxes(2, top, bottom), et = num('et'), trap = num('trap'), bs = 76;
            const ar = air(r.kpa, r.amb, num('humidity')), k = (num('turbo') || 0) / 100, f = ar ? Math.pow(Math.max(0.5, ar.cf), k / 3) : null;
            const kmh = settings.get('trapUnit') !== 'mph', tk = kmh ? KMH_PER_MPH : 1, tu = kmh ? 'km/h' : 'mph';
            const body = panel(cv, a.x, a.y, a.w, a.h, 'TU PASADA AQUI', '#c9d3e0');
            panel(cv, b.x, b.y, b.w, b.h, 'A NIVEL DEL MAR', GREEN);
            const y1 = body + 130, y2 = a.y + a.h - 70;
            // the time: -0.5 / +0.5 on the outside, - / + (0.01) inside them
            G.button(cv, ctxTheme, a.x + 30, y1 - bs / 2, bs, bs, '-0.5', () => nudge('et', -0.5, 6, 25, 2), { key: 'et--' });
            G.button(cv, ctxTheme, a.x + 30 + bs + 12, y1 - bs / 2, bs, bs, '-', () => nudge('et', -0.01, 6, 25, 2), { key: 'et-' });
            G.button(cv, ctxTheme, a.x + a.w - 30 - bs * 2 - 12, y1 - bs / 2, bs, bs, '+', () => nudge('et', 0.01, 6, 25, 2), { key: 'et+' });
            G.button(cv, ctxTheme, a.x + a.w - 30 - bs, y1 - bs / 2, bs, bs, '+0.5', () => nudge('et', 0.5, 6, 25, 2), { key: 'et++' });
            figure(cv, a.x + a.w / 2, y1 + 130 * 0.36, et.toFixed(2), 130, WHITE, 's', 36);
            G.button(cv, ctxTheme, a.x + 30, y2 - bs / 2, bs, bs, '-', () => nudge('trap', -1 / tk, 40, 250, 3), { key: 'trap-' });
            G.button(cv, ctxTheme, a.x + a.w - 30 - bs, y2 - bs / 2, bs, bs, '+', () => nudge('trap', 1 / tk, 40, 250, 3), { key: 'trap+' });
            cv.text('TRAP', a.x + a.w / 2, y2 - 52, 20, DIM, { font: LABF, align: 'center', spacing: 3 });
            figure(cv, a.x + a.w / 2, y2 + 80 * 0.36, String(Math.round(trap * tk)), 80, WHITE, tu, 28);
            figure(cv, b.x + b.w / 2, y1 + 130 * 0.36, f ? (et / f).toFixed(2) : '--', 130, GREEN, f ? 's' : '', 36);
            cv.text('TRAP', b.x + b.w / 2, y2 - 52, 20, DIM, { font: LABF, align: 'center', spacing: 3 });
            figure(cv, b.x + b.w / 2, y2 + 80 * 0.36, f ? String(Math.round(trap * f * tk)) : '--', 80, GREEN, f ? tu : '', 28);
        }
        /** AJUSTES > ESSENTIALS: how many boxes, the value in each (< >), MIN / MAX for the temperatures. */
        let picking = null;               // the box whose value is being chosen from the list, or null
        /** Every value, 5 across: tap one to put it in the box. */
        /* ---------- DYNO (Jorge 2026-11-30, his "opcion 2"): the curve on the whole screen, the peaks written on it,
           DA / REAL-SAE / BASE / BORRAR on top. The power is what the car makes where it is (REAL); SAE corrects it
           to SAE J1349 air (25 °C, 99 kPa dry) with the air of that pull. ---------- */
        const HPC = RED, TQC = BLUE1, BASEC = '#4a5462';
        /** The air of a run: DA (m) and the SAE factor, from the pressure / temperature kept with it. */
        function runAir(run) {
            const a = run && run.air;
            return a ? air(a.kpa, a.amb, num('humidity')) : null;
        }
        function dashV(cv, x, y0, y1, col) { for (let y = y0; y < y1; y += 14) cv.fillRect(x - 1, y, 2, Math.min(7, y1 - y), col); }
        /** Area under a trace, fading from a (at the top of the plot) to 0 at the baseline. */
        function fadeUnder(cv, pts, yTop, yBase, col, a) {
            const bands = 24, bh = (yBase - yTop) / bands;
            for (let i = 1; i < pts.length; i++) {
                const [xa, ya] = pts[i - 1], [xb, yb] = pts[i];
                for (let px = Math.round(xa); px < Math.round(xb); px++) {      // each column once: no seams
                    const t = xb === xa ? 0 : G.clamp((px + 0.5 - xa) / (xb - xa), 0, 1), top = ya + (yb - ya) * t;
                    for (let k = 0; k < bands; k++) {
                        const b0 = yTop + k * bh, b1 = b0 + bh;
                        if (b1 <= top) continue;
                        cv.fillRect(px, Math.max(top, b0), 1, b1 - Math.max(top, b0), withAlpha(col, a * (1 - (k + 0.5) / bands)));
                    }
                }
            }
        }
        function glowLine(cv, pts, col, width) {
            if (pts.length < 2) return;
            // solid halos (an alpha one would leave dots where the segments meet)
            cv.polyline(pts, width * 3.4, mixHex(col, BG, 0.82));
            cv.polyline(pts, width * 2.2, mixHex(col, BG, 0.6));
            cv.polyline(pts, width, col);
        }
        /** A chip / button of the top row; returns its width. */
        function chip(cv, x, y, h, parts, opts) {
            const o = opts || {}, pad = 20, gap = 12, fs = 21, sp = 3;
            const ws = parts.map((p) => cv.textWidth(p[0], fs, { font: LABF, spacing: sp }));
            const w = ws.reduce((a, b) => a + b, 0) + gap * (parts.length - 1) + pad * 2;
            cv.roundRect(x, y, w, h, 6, o.fill || PANEL);
            if (!o.fill) cv.strokeRoundRect(x, y, w, h, 6, 2, o.edge || EDGE);
            let tx = x + pad;
            parts.forEach((p, i) => { cv.text(p[0], tx, y + h / 2 + fs * 0.36, fs, p[1] || WHITE, { font: LABF, spacing: sp }); tx += ws[i] + gap; });
            if (o.run) cv.target(x, y, w, h, o.run, o.key);
            return w;
        }
        function chipWidth(cv, parts) {
            return parts.reduce((a, p) => a + cv.textWidth(p[0], 21, { font: LABF, spacing: 3 }), 0) + 12 * (parts.length - 1) + 40;
        }
        function pDyno(cv, top, bottom, d) {
            const cur = dyno.current(), base0 = dyno.base(), live = dyno.live, now = Date.now(), rec = live.state === 'pull';
            const base = base0 && cur && base0.at !== cur.at ? base0 : null;
            const sae = Number(settings.get('dynoSae')) === 1;
            const ar = runAir(cur), f = sae && ar ? ar.cf : 1;
            const hp = (v) => v / HP_W * f, lb = (v) => v * LBFT_NM * f;

            // the top row: status / DA, REAL | SAE, BASE, BORRAR - centred
            const rowY = top + 6, rowH = 50;
            const status = rec ? ['GRABANDO', RED] : live.state === 'done' && now < live.until ? ['PULL NUEVO', GREEN]
                : live.state === 'short' && now < live.until ? ['PULL MUY CORTO', AMBER] : null;
            const daParts = [['DA', DIM], [ar ? thousands(Math.round(ar.da / 10) * 10) + ' M' : '--', WHITE]];
            const segW = (s) => cv.textWidth(s, 21, { font: LABF, spacing: 3 }) + 40;
            const items = [status ? chipWidth(cv, [[status[0]]]) : chipWidth(cv, daParts), segW('REAL') + segW('SAE'),
                chipWidth(cv, [['BASE']]), chipWidth(cv, [['BORRAR']])];
            let x = W / 2 - (items.reduce((a, b) => a + b, 0) + 14 * (items.length - 1)) / 2;
            if (status) chip(cv, x, rowY, rowH, [[status[0], '#000000']], { fill: status[1] });
            else chip(cv, x, rowY, rowH, daParts);
            x += items[0] + 14;
            const seg = (label, on, col, sx, run) => {
                const w = segW(label);
                if (on) cv.roundRect(sx, rowY, w, rowH, 6, col);
                cv.text(label, sx + w / 2, rowY + rowH / 2 + 21 * 0.36, 21, on ? '#000000' : DIM, { font: LABF, spacing: 3, align: 'center' });
                cv.target(sx, rowY, w, rowH, run, 'dyno' + label);
                return w;
            };
            cv.strokeRoundRect(x, rowY, items[1], rowH, 6, 2, '#3a4656');
            const setSae = (v) => () => { settings.set('dynoSae', v); return render(); };
            const w1 = seg('REAL', !sae, '#e8edf3', x, setSae(0));
            seg('SAE', sae, AMBER, x + w1, setSae(1));
            x += items[1] + 14;
            x += chip(cv, x, rowY, rowH, [['BASE', base0 ? '#000000' : '#c9d3e0']], { fill: base0 ? '#c9d3e0' : null, edge: '#3a4656',
                run: () => { dyno.toggleBase(); return render(); }, key: 'dynoBase' }) + 14;
            chip(cv, x, rowY, rowH, [['BORRAR', '#c9d3e0']], { edge: '#3a4656', run: () => { dyno.clear(); return render(); }, key: 'dynoClear' });

            // the plot: the whole width under the row, rpm along the bottom
            const px = 40, pw = W - 80, py = rowY + rowH + 20, ph = bottom - 40 - py;
            const runs = [cur, base].filter(Boolean), all = runs.reduce((a, r) => a.concat(r.curve), []);
            const rMax = all.length ? Math.ceil(Math.max(...all.map((c) => c.rpm)) / 500) * 500 : 7000;
            const rMin = all.length ? Math.min(rMax - 2000, Math.floor(Math.min(...all.map((c) => c.rpm)) / 500) * 500) : 2000;
            const top1 = all.length ? Math.max(...all.map((c) => Math.max(c.p / HP_W, c.t * LBFT_NM))) : 400;
            const vMax = Math.max(100, top1 * 1.6);                      // the same scale whatever REAL / SAE: only the figures change
            const X = (r) => px + (r - rMin) / (rMax - rMin) * pw, Y = (v) => py + ph - v / vMax * ph;
            for (let r = Math.ceil(rMin / 1000) * 1000; r <= rMax; r += 1000) {
                cv.fillRect(X(r) - 1, py, 2, ph, '#141a22');
                cv.text(String(r / 1000), X(r), py + ph + 34, 24, DIM, { font: NUMF, align: 'center' });
            }
            cv.fillRect(px, py + ph, pw, 2, '#3a414d');
            const trace = (run, key, conv) => run.curve.map((c) => [X(c.rpm), Y(conv(c[key]))]);
            const rhp = (v) => v / HP_W, rlb = (v) => v * LBFT_NM;
            if (base) { cv.polyline(trace(base, 't', rlb), 3, BASEC); cv.polyline(trace(base, 'p', rhp), 3, BASEC); }
            if (!cur) {
                cv.text(rec ? '' : 'SIN PULL', W / 2, py + ph / 2, 30, DIM, { font: LABF, align: 'center', spacing: 4 });
            } else {
                const tq = trace(cur, 't', rlb), pw2 = trace(cur, 'p', rhp), dim = rec ? 0.35 : 1;
                fadeUnder(cv, tq, py, py + ph, TQC, 0.30 * dim);
                fadeUnder(cv, pw2, py, py + ph, HPC, 0.45 * dim);
                glowLine(cv, tq, rec ? withAlpha(TQC, 0.4) : TQC, 4);
                glowLine(cv, pw2, rec ? withAlpha(HPC, 0.4) : HPC, 4);
                if (!rec) {
                    // the peaks: a ring on the curve, a dashed line down, the figure above; the left one written to the left
                    const pk = { x: X(cur.peakPrpm), y: Y(rhp(cur.peakP)), col: HPC, v: hp(cur.peakP), unit: 'HP', rpm: cur.peakPrpm,
                        dl: base ? hp(cur.peakP) - base.peakP / HP_W * (sae && runAir(base) ? runAir(base).cf : 1) : null };
                    const pt = { x: X(cur.peakTrpm), y: Y(rlb(cur.peakT)), col: TQC, v: lb(cur.peakT), unit: 'LB-FT', rpm: cur.peakTrpm,
                        dl: base ? lb(cur.peakT) - base.peakT * LBFT_NM * (sae && runAir(base) ? runAir(base).cf : 1) : null };
                    const [L, R] = pk.x <= pt.x ? [pk, pt] : [pt, pk];
                    const bs = 84, us = 34;
                    const lab = [L, R].map((p, i) => {
                        const big = String(Math.round(p.v)), bw = cv.textWidth(big, bs, { font: NUMF }), uw = cv.textWidth(p.unit, us, { font: LABF }) + 10;
                        const d = p.dl !== null && Math.abs(p.dl) >= 0.5 ? (p.dl > 0 ? '+' : '') + Math.round(p.dl) : '';
                        const dw = d ? cv.textWidth(d, 30, { font: NUMF }) + 14 : 0, tw = bw + uw + dw;
                        const x0 = G.clamp(i === 0 ? p.x - 24 - tw : p.x + 24, px, px + pw - tw);
                        return { big, bw, uw, d, tw, x0, yb: Math.max(py + 84, p.y - 72) };
                    });
                    // peaks too close for a figure each side: the figures go to the two top corners instead
                    if (lab[0].x0 + lab[0].tw + 30 > lab[1].x0) {
                        lab[0].x0 = px; lab[1].x0 = px + pw - lab[1].tw;
                        lab[0].yb = lab[1].yb = py + 84;
                    }
                    [L, R].forEach((p, i) => {
                        dashV(cv, p.x, p.y + 12, py + ph, withAlpha(p.col, 0.7));
                        cv.circle(p.x, p.y, 12, p.col); cv.circle(p.x, p.y, 7, BG);
                        const { big, bw, uw, d, tw, x0, yb } = lab[i];
                        cv.text(big, x0, yb, bs, WHITE, { font: NUMF });
                        cv.text(p.unit, x0 + bw + 10, yb, us, p.col, { font: LABF });
                        if (d) cv.text(d, x0 + bw + uw + 14, yb, 30, p.dl > 0 ? GREEN : RED, { font: NUMF });
                        cv.text('@ ' + thousands(p.rpm), i === 0 ? x0 + tw : x0, yb + 38, 26, DIM, { font: LABF, spacing: 3, align: i === 0 ? 'right' : 'left' });
                    });
                }
            }
            if (rec) {
                // while a pull records: the power now, big in the middle
                const an = sae ? air(readings(d).kpa, readings(d).amb, num('humidity')) : null, fn = an ? an.cf : 1;
                const v = G.isNum(live.power) ? String(Math.round(live.power / HP_W * fn)) : '--';
                figure(cv, W / 2, py + ph / 2 + 150 * 0.36, v, 150, WHITE, 'HP', 40);
                cv.text('@ ' + thousands(d.rpm || 0), W / 2, py + ph / 2 + 150 * 0.36 + 50, 26, DIM, { font: LABF, align: 'center', spacing: 3 });
            }
        }
        function pickList(cv, y0, bottom) {
            const key = 'g' + (picking + 1), cur = slots()[picking];
            cv.text('RECUADRO ' + (picking + 1), 16, y0 + 32, 24, WHITE, { font: LABF, spacing: 3 });
            cv.text('ESCOGE UN DATO', 16 + cv.textWidth('RECUADRO ' + (picking + 1), 24, { font: LABF, spacing: 3 }) + 24, y0 + 32, 20, DIM, { font: LABF, spacing: 3 });
            G.button(cv, ctxTheme, W - 16 - 170, y0 + 2, 170, 44, 'CERRAR', () => { picking = null; return render(); }, { key: 'pickClose' });
            const cols = 5, rows = Math.ceil(CH.CHANNELS.length / cols), gap = 8, top2 = y0 + 56;
            const cw = (W - 32 - gap * (cols - 1)) / cols, rh = (bottom - top2 - gap * (rows - 1)) / rows;
            CH.CHANNELS.forEach((c, i) => {
                const x = 16 + (i % cols) * (cw + gap), y = top2 + Math.floor(i / cols) * (rh + gap), on = c.id === cur.id;
                cv.roundRect(x, y, cw, rh, 6, on ? GREEN : '#121821');
                if (!on) cv.strokeRoundRect(x, y, cw, rh, 6, 1.5, EDGE);
                let fs = 21;
                while (fs > 13 && cv.textWidth(c.name, fs, { font: LABF }) > cw - 20) fs--;
                cv.text(c.name, x + cw / 2, y + rh / 2 + fs * 0.35, fs, on ? '#000000' : WHITE, { font: LABF, align: 'center' });
                cv.target(x, y, cw, rh, () => { settings.set(key, c.id); picking = null; return render(); }, 'pick' + c.id);
            });
        }
        function setSlots(cv, y0, bottom) {
            const n = G.clamp(Math.round(num('gN')) || 4, 1, 8), cx = W / 2;
            if (picking !== null && picking < n) return pickList(cv, y0, bottom);
            cv.text('RECUADROS', cx - 150, y0 + 34, 22, DIM, { font: LABF, align: 'right', spacing: 3 });
            G.button(cv, ctxTheme, cx - 120, y0 + 2, 46, 46, '-', () => { settings.set('gN', Math.max(1, n - 1)); return render(); }, { key: 'gN-' });
            figure(cv, cx, y0 + 40, String(n), 44, WHITE);
            G.button(cv, ctxTheme, cx + 74, y0 + 2, 46, 46, '+', () => { settings.set('gN', Math.min(8, n + 1)); return render(); }, { key: 'gN+' });
            picking = null;
            const list = slots(), mb = 30;
            grid(n, y0 + 60, bottom).forEach((b, i) => {
                const c = list[i], key = 'g' + (i + 1), x = b.x, w = b.w, y = b.y, h = b.h;
                cv.roundRect(x, y, w, h, 6, PANEL); cv.strokeRoundRect(x, y, w, h, 6, 2.5, EDGE);
                cv.roundRect(x + 1.5, y + 1.5, w - 3, 30, 4, '#c9d3e0');
                cv.text('RECUADRO ' + (i + 1), x + 14, y + 23, 18, '#000000', { font: LABF, spacing: 3 });
                const ny = c.temp ? y + 30 + (h - 30 - 50) / 2 : y + 30 + (h - 30) / 2, fh = 50, fx = x + 12, fw = w - 24;
                // the value's name in a field: a tap opens the list of every value (Jorge 2026-11-28, instead of < >)
                cv.roundRect(fx, ny - fh / 2, fw, fh, 8, '#161d27');
                cv.strokeRoundRect(fx, ny - fh / 2, fw, fh, 8, 1.5, '#3a4656');
                let fs = 28;
                while (fs > 14 && cv.textWidth(c.name, fs, { font: LABF }) > fw - 70) fs--;
                cv.text(c.name, fx + 16, ny + fs * 0.35, fs, WHITE, { font: LABF });
                const ax = fx + fw - 26;
                cv.fill([[ax - 9, ny - 5], [ax + 9, ny - 5], [ax, ny + 6]], DIM);
                cv.target(fx, ny - fh / 2, fw, fh, () => { picking = i; return render(); }, key + 'pick');
                if (!c.temp) return;
                const def = TEMP_DEF[c.id], ly = y + h - 26;
                [[def.min, 'MIN'], [def.max, 'MAX']].forEach((p, k) => {
                    const hx = x + (k ? w * 0.75 : w * 0.25), sk = p[0];
                    G.button(cv, ctxTheme, hx - 84, ly - mb / 2, mb, mb, '-', () => stepList(sk, -1), { key: key + sk + '-' });
                    cv.text(p[1] + ' ' + settings.get(sk), hx, ly + 6, 17, DIM, { font: LABF, align: 'center', spacing: 1 });
                    G.button(cv, ctxTheme, hx + 54, ly - mb / 2, mb, mb, '+', () => stepList(sk, 1), { key: key + sk + '+' });
                });
            });
        }
        function pSet(cv, top, bottom) {
            const gw = 260, gx0 = W / 2 - gw * GROUPS.length / 2;
            GROUPS.forEach((g, i) => {
                G.button(cv, ctxTheme, gx0 + gw * i + 10, top + 2, gw - 20, 46, g, () => { group = i; return render(); }, { key: 'grp' + i, primary: i === group });
            });
            if (group === 0) return setSlots(cv, top + 58, bottom);
            const items = ITEMS[group], bs = 64;
            boxes(items.length, top + 58, bottom).forEach((b, i) => {
                const s = items[i], body = panel(cv, b.x, b.y, b.w, b.h, s.label, '#c9d3e0');
                if (s.keys) {                      // a range: MIN over MAX, - and + beside each
                    s.keys.forEach((key, k) => {
                        const cy = body + (b.y + b.h - body) * (k ? 0.72 : 0.3);
                        cv.text(k ? 'MAX' : 'MIN', b.x + b.w / 2, cy - 48, 18, DIM, { font: LABF, align: 'center', spacing: 3 });
                        figure(cv, b.x + b.w / 2, cy + 64 * 0.36 + 6, String(settings.get(key)), 64, WHITE, s.unit, 24);
                        G.button(cv, ctxTheme, b.x + 16, cy - bs / 2 + 6, bs, bs, '-', () => stepList(key, -1), { key: key + '-' });
                        G.button(cv, ctxTheme, b.x + b.w - 16 - bs, cy - bs / 2 + 6, bs, bs, '+', () => stepList(key, 1), { key: key + '+' });
                    });
                    return;
                }
                const cy = (body + b.y + b.h - bs - 20) / 2, vs = s.fmt(settings.get(s.key));
                const size = vs === 'KM/H' || vs === 'MPH' ? 64 : fitSize(cv, vs, 110, b.w - 40, s.unit, 30);
                if (vs === 'KM/H' || vs === 'MPH') cv.text(vs, b.x + b.w / 2, cy + 22, 64, WHITE, { font: LABF, align: 'center' });
                else figure(cv, b.x + b.w / 2, cy + size * 0.36, vs, size, WHITE, s.unit, 30);
                if (s.why) cv.text(ff.ethWhy(), b.x + b.w / 2, cy + 70, 15, DIM, { font: LABF, align: 'center' });
                const go = (dir) => (s.go ? s.go(dir) : s.list ? stepList(s.key, dir) : nudge(s.key, dir * s.by, s.lo, s.hi, s.dec));
                G.button(cv, ctxTheme, b.x + b.w / 2 - 20 - bs, b.y + b.h - bs - 16, bs, bs, '-', () => go(-1), { key: s.key + '-' });
                G.button(cv, ctxTheme, b.x + b.w / 2 + 20, b.y + b.h - bs - 16, bs, bs, '+', () => go(1), { key: s.key + '+' });
            });
        }

        function render() {
            const t = ctxTheme = ctx.theme(), d = car.data();
            ff.tick(ui.isVisible('MAIN') && (page === P_ETH || page === P_CALC || (page === P_SET && group === 1) || (page === P_ESS && usesFf())), !!d.demo);
            const raw = ctx.canvas(W, H).clear(BG), cv = ID7 ? bigWords(raw) : raw;
            const top = G.TOP + 6; let bottom = G.pageBottom(cv) - 4;
            if (LOOK === 'panel') {
                cornerLogo(cv, bottom, page === P_SET ? health.before : '');
                bottom -= LOGO_BAND;
                if (page === P_ESS) pEss(cv, top, bottom, d);
                else if (page === P_ETH) pEth(cv, top, bottom, tankNow(d));
                else if (page === P_CALC) pCalc(cv, top, bottom, tankNow(d));
                else if (page === P_DA) pDa(cv, top, bottom, readings(d));
                else if (page === P_TIME) pTimes(cv, top, bottom, readings(d));
                else if (page === P_DYNO) pDyno(cv, top, bottom, d);
                else pSet(cv, top, bottom);
                G.frame(cv, t, TABS, page, [d.demo && { text: 'DEMO' }]);
                return ui.image('MAIN_GFX', raw);
            }
            watermark(cv, top + 20, bottom - 50);
            if (page === P_ESS) renderEss(cv, top, bottom, d);
            else if (page === P_ETH) renderEth(cv, top, bottom, tankNow(d));
            else if (page === P_CALC) renderCalc(cv, top, tankNow(d));
            else if (page === P_DA) renderDa(cv, top, bottom, readings(d));
            else if (page === P_TIME) renderTimes(cv, top, readings(d));
            else renderSet(cv, top, bottom);
            G.frame(cv, t, TABS, page, [d.demo && { text: 'DEMO' }]);
            return ui.image('MAIN_GFX', raw);
        }

        if (ui.onVisible) ui.onVisible((name, on) => { if (name === 'MAIN' && !on) ff.tick(false); });
        if (ctx.onTab) ctx.onTab((i) => { page = i; picking = null; return render(); });
        ctx.loop('MAIN', 4, render);
        render().then(() => log.info('first frame done')).catch((e) => log.warn('first render: ' + e));
    },
});
