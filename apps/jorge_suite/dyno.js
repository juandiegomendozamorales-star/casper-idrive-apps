'use strict';
/**
 * dyno.js - the DYNO tab's sums: power and torque from a full-throttle pull.
 *
 * Taken from the Virtual Dyno app of idrive7-apps (apps/dyno, MIT, see NOTICE.md):
 *
 *   wheel power = m*a*v  +  air drag  +  rolling resistance
 *   crank power = wheel power / (1 - drivetrain loss)
 *   torque      = power / engine angular speed
 *
 * A pull is recorded by itself: hard throttle (> 0.12 g) in one gear (rpm / speed steady) across at
 * least 1500 rpm. The last 20 runs are kept in <data>/dyno_runs.json; one can be pinned as the base.
 *
 *   const dyno = Dyno.start({ car, settings, dataDir, log });
 *   dyno.live       { power, state: 'idle' | 'pull' | 'done' | 'short', until }
 *   dyno.current()  the run shown (the last one), dyno.base(), dyno.toggleBase(), dyno.clear()
 */
const fs = require('fs');
const path = require('path');

const BIN = 100, MIN_SPAN = 1500;
const CDA = 0.62, RHO = 1.2, CRR = 0.013;        // a sedan's drag area (m2), air density, tyre rolling
const isNum = (v) => typeof v === 'number' && isFinite(v);

function start(env) {
    const { car, settings, dataDir, log } = env;
    const airNow = () => { try { const a = env.air && env.air(); return a && isNum(a.kpa) && isNum(a.amb) ? { kpa: a.kpa, amb: a.amb } : null; } catch (e) { return null; } };
    const FILE = path.join(dataDir || '.', 'dyno_runs.json');
    let saved = { runs: [], baseline: null };
    try { saved = Object.assign(saved, JSON.parse(fs.readFileSync(FILE, 'utf8'))); } catch (e) { /* first start */ }
    const demoStore = { runs: [], baseline: null };
    const store = () => (car.data().demo ? demoStore : saved);
    const save = () => { try { fs.writeFileSync(FILE, JSON.stringify(saved)); } catch (e) { log.warn('dyno save: ' + e); } };
    const kg = () => Number(settings.get('dynoKg')) || 1850, loss = () => Number(settings.get('dynoLoss')) || 0;

    let pull = null, lastT = 0, last = null, cleared = false;
    const live = { power: null, state: 'idle', until: 0 };

    function analyse(pts, at) {
        const bins = {};
        pts.forEach((x) => { const b = Math.round(x.rpm / BIN) * BIN; (bins[b] = bins[b] || []).push(x); });
        const raw = Object.keys(bins).map(Number).sort((a, b) => a - b).map((k) => ({ rpm: k, p: bins[k].reduce((a, x) => a + x.p, 0) / bins[k].length }));
        const curve = raw.map((c, i) => {
            const win = raw.slice(Math.max(0, i - 2), i + 3);
            const p = Math.max(0, win.reduce((a, x) => a + x.p, 0) / win.length);
            return { rpm: c.rpm, p, t: p / (c.rpm * Math.PI / 30) };
        });
        const pk = curve.reduce((a, c) => (c.p > a.p ? c : a), curve[0]);
        const tk = curve.reduce((a, c) => (c.t > a.t ? c : a), curve[0]);
        return { at, curve, peakP: pk.p, peakPrpm: pk.rpm, peakT: tk.t, peakTrpm: tk.rpm, kg: kg(), loss: loss(), air: airNow(),
            v0: pts[0].v, v1: pts[pts.length - 1].v };
    }
    function finish() {
        const p = pull; pull = null;
        if (!p) return;
        const best = p.segs.map((s) => {
            const r = s.pts.map((x) => x.rpm);
            return { s, span: r.length ? Math.max.apply(null, r) - Math.min.apply(null, r) : 0 };
        }).filter((x) => x.span >= MIN_SPAN && x.s.pts.length > 15).sort((a, b) => a.s.k - b.s.k)[0];   // tallest gear: least wheelspin
        if (!best) { live.state = 'short'; live.until = Date.now() + 4000; return; }
        const run = analyse(best.s.pts, p.start), st = store();
        st.runs.unshift(run); st.runs = st.runs.slice(0, 20);
        if (st === saved) save();
        last = run; cleared = false; live.state = 'done'; live.until = Date.now() + 6000;
        log.info('dyno run ' + Math.round(run.peakP / 745.7) + ' hp @' + run.peakPrpm + ', ' + Math.round(run.peakT) + ' Nm @' + run.peakTrpm);
    }

    car.onSample((d, t) => {
        if (t - lastT < 40) return;
        lastT = t;
        if (!isNum(d.rpm) || !isNum(d.speed) || !isNum(d.gLong)) return;
        const v = d.speed / 3.6, a = d.gLong * 9.80665, m = kg();
        const wheel = m * a * v + 0.5 * RHO * CDA * v * v * v + CRR * m * 9.80665 * v;
        const crank = wheel / (1 - loss() / 100);
        const hard = d.gLong > 0.12 && d.speed > 15 && d.rpm > 1200;
        live.power = hard ? crank : null;
        if (hard) {
            if (!pull) { pull = { segs: [], start: Date.now() }; live.state = 'pull'; }
            const k = d.rpm / d.speed;
            let seg = pull.segs[pull.segs.length - 1];
            if (!seg || Math.abs(k - seg.k) / seg.k > 0.04) { seg = { k, pts: [] }; pull.segs.push(seg); }
            seg.k += (k - seg.k) * 0.1;
            seg.pts.push({ rpm: d.rpm, p: crank, v: d.speed });
            pull.lastHard = t;
        } else if (pull && t - pull.lastHard > 500) finish();
    }, () => { pull = null; live.power = null; live.state = 'idle'; });

    return {
        live,
        current() { const st = store(); return cleared ? null : last && st.runs.indexOf(last) >= 0 ? last : st.runs[0] || null; },
        base() { return store().baseline; },
        toggleBase() {
            const st = store(), r = this.current();
            if (!r) return;
            st.baseline = st.baseline && st.baseline.at === r.at ? null : r;
            if (st === saved) save();
        },
        clear() { cleared = true; last = null; },
    };
}

module.exports = { start };
