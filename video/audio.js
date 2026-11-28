// Sound for the Replenish video, synthesized in the page (no samples, nothing downloaded): a music bed plus
// effects keyed to the scene times in scenes.js. Rendered offline, so every render sounds exactly the same.
(function () {
  const SR = 48000;
  const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);
  function mulberry(seed) { return () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

  function build(ac, duration, stem = null) {
    const rand = mulberry(20161128);
    // ---------- shared material ----------
    const noiseBuf = ac.createBuffer(2, SR * 2, SR);
    for (let c = 0; c < 2; c++) { const d = noiseBuf.getChannelData(c); for (let i = 0; i < d.length; i++) d[i] = rand() * 2 - 1; }
    const ir = ac.createBuffer(2, SR * 3, SR);
    for (let c = 0; c < 2; c++) { const d = ir.getChannelData(c); for (let i = 0; i < d.length; i++) { const x = i / d.length; d[i] = (rand() * 2 - 1) * Math.pow(1 - x, 4) * Math.min(1, i / 200); } }

    // ---------- buses ----------
    const comp = ac.createDynamicsCompressor(); comp.threshold.value = -18; comp.ratio.value = 2.5; comp.knee.value = 10; comp.attack.value = 0.01; comp.release.value = 0.25;
    const lim = ac.createDynamicsCompressor(); lim.threshold.value = -4; lim.ratio.value = 20; lim.knee.value = 0; lim.attack.value = 0.001; lim.release.value = 0.1;
    comp.connect(lim); lim.connect(ac.destination);
    const level = ac.createGain(); level.connect(comp);               // section levels of the bed
    const music = ac.createGain(); music.connect(level);              // the whole bed (fade in / out)
    const pump = ac.createGain(); pump.connect(music);               // pads and arps duck on each kick
    const drums = ac.createGain(); drums.connect(music);
    const sfx = ac.createGain(); sfx.gain.value = 1.0; sfx.connect(comp);
    if (stem === "music") sfx.gain.value = 0; if (stem === "sfx") level.gain.value = 0;   // stems, for checking the balance
    const verb = ac.createConvolver(); verb.buffer = ir; const verbOut = ac.createGain(); verbOut.gain.value = 0.32; verb.connect(verbOut); verbOut.connect(comp);
    const delay = ac.createDelay(2); delay.delayTime.value = 0.375; const fb = ac.createGain(); fb.gain.value = 0.33;
    const dlp = ac.createBiquadFilter(); dlp.type = "lowpass"; dlp.frequency.value = 2800;
    delay.connect(dlp); dlp.connect(fb); fb.connect(delay); const dOut = ac.createGain(); dOut.gain.value = 0.28; dlp.connect(dOut); dOut.connect(pump);

    // ---------- primitives ----------
    // Notes are created just before they play (see render): every node a note makes is recorded so it can be
    // disconnected once the note is over, which keeps the live graph small.
    let CUR = null, CUR_END = 0;
    const rec = (n, end = 0) => { if (CUR) { CUR.push(n); if (end > CUR_END) CUR_END = end; } return n; };
    const osc = (type, f, t0, t1) => { const o = ac.createOscillator(); o.type = type; o.frequency.value = f; o.start(t0); o.stop(t1); return rec(o, t1); };
    const noise = (t0, t1) => { const s = ac.createBufferSource(); s.buffer = noiseBuf; s.loop = true; s.start(t0, rand() * 1.8); s.stop(t1); return rec(s, t1); };
    const filt = (type, f, q = 0.7) => { const b = ac.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; return rec(b); };
    const gain = (v = 0) => { const g = ac.createGain(); g.gain.value = v; return rec(g); };
    const pan = (p) => { const s = ac.createStereoPanner(); s.pan.value = p; return rec(s); };
    const EV = [];
    const D = (fn, ti = 0) => (...args) => { EV.push({ t: args[ti], run() { CUR = this.nodes = []; CUR_END = 0; fn(...args); this.end = CUR_END; CUR = null; } }); };
    const send = (node, amt, dest = verb) => { const g = gain(amt); node.connect(g); g.connect(dest); };
    const perc = (g, t0, peak, dec, a = 0.002) => { g.gain.setValueAtTime(0, t0); g.gain.linearRampToValueAtTime(peak, t0 + a); g.gain.exponentialRampToValueAtTime(0.0001, t0 + a + dec); };

    // ---------- instruments ----------
    function pad(notes, t0, t1, lvl, cut) {
      const f = filt("lowpass", cut, 0.5), g = gain();
      g.gain.setValueAtTime(0, t0); g.gain.linearRampToValueAtTime(lvl, t0 + 1.0); g.gain.setValueAtTime(lvl, Math.max(t0 + 1.0, t1 - 0.1)); g.gain.linearRampToValueAtTime(0, t1 + 1.4);
      f.connect(g); g.connect(pump); send(g, 0.45);
      notes.forEach((m, i) => [-8, 8].forEach((det, j) => {
        const o = osc("sawtooth", mtof(m), t0, t1 + 1.5); o.detune.value = det + (i % 2 ? 2 : -2);
        const og = gain(0.16 / notes.length); const p = pan((j ? 0.4 : -0.4) * (0.5 + (i % 3) * 0.25));
        o.connect(og); og.connect(p); p.connect(f);
      }));
    }
    function sub(m, t0, t1, lvl) {                                 // sustained low note (tension sections)
      const o = osc("sine", mtof(m), t0, t1 + 0.6), o2 = osc("triangle", mtof(m), t0, t1 + 0.6), g = gain(), f = filt("lowpass", 300);
      g.gain.setValueAtTime(0, t0); g.gain.linearRampToValueAtTime(lvl, t0 + 0.6); g.gain.setValueAtTime(lvl, t1 - 0.05); g.gain.linearRampToValueAtTime(0, t1 + 0.5);
      const g2 = gain(0.35); o.connect(g); o2.connect(g2); g2.connect(f); f.connect(g); g.connect(music);
    }
    function bass(m, t0, dur, lvl) {
      const f = filt("lowpass", 800, 3), g = gain();
      f.frequency.setValueAtTime(950, t0); f.frequency.exponentialRampToValueAtTime(170, t0 + dur * 0.9);
      g.gain.setValueAtTime(0, t0); g.gain.linearRampToValueAtTime(lvl, t0 + 0.006); g.gain.exponentialRampToValueAtTime(lvl * 0.45, t0 + dur * 0.85); g.gain.linearRampToValueAtTime(0, t0 + dur);
      const o1 = osc("sawtooth", mtof(m), t0, t0 + dur + 0.02), o2 = osc("sine", mtof(m - 12), t0, t0 + dur + 0.02), g2 = gain(0.9), g1 = gain(0.5);
      o1.connect(g1); g1.connect(f); f.connect(g); o2.connect(g2); g2.connect(g); g.connect(music);
    }
    function pluck(m, t0, lvl, cut, p = 0) {
      const o = osc("square", mtof(m), t0, t0 + 0.45), o2 = osc("triangle", mtof(m + 12), t0, t0 + 0.45);
      const f = filt("lowpass", cut, 2.5); f.frequency.setValueAtTime(cut, t0); f.frequency.exponentialRampToValueAtTime(380, t0 + 0.28);
      const g = gain(), pn = pan(p), m2 = gain(0.5); perc(g, t0, lvl, 0.36, 0.003);
      o.connect(f); o2.connect(m2); m2.connect(f); f.connect(g); g.connect(pn); pn.connect(pump); send(g, 0.55, delay);
    }
    function bell(m, t0, lvl, dec = 1.4, out = sfx, rev = 0.5) {
      const g = gain(); g.connect(out); send(g, rev);
      [[1, 1], [2.76, 0.32], [5.4, 0.1], [8.93, 0.04]].forEach(([r, a]) => {
        const o = osc("sine", mtof(m) * r, t0, t0 + dec + 0.1), og = gain(); perc(og, t0, lvl * a, dec / Math.sqrt(r), 0.002); o.connect(og); og.connect(g);
      });
    }
    function kick(t0, lvl) {
      const o = osc("sine", 160, t0, t0 + 0.5), g = gain();
      o.frequency.setValueAtTime(165, t0); o.frequency.exponentialRampToValueAtTime(50, t0 + 0.1); o.frequency.exponentialRampToValueAtTime(38, t0 + 0.42);
      perc(g, t0, 0.9 * lvl, 0.42, 0.002); o.connect(g); g.connect(drums);
      const n = noise(t0, t0 + 0.03), hp = filt("highpass", 3000), ng = gain(); perc(ng, t0, 0.12 * lvl, 0.014); n.connect(hp); hp.connect(ng); ng.connect(drums);
      pump.gain.setValueAtTime(0.5, t0); pump.gain.linearRampToValueAtTime(1, t0 + 0.24);   // sidechain feel
    }
    function hat(t0, lvl, open = false) {
      const n = noise(t0, t0 + 0.3), hp = filt("highpass", 7500, 0.8), g = gain(), p = pan(0.18); perc(g, t0, lvl, open ? 0.2 : 0.04, 0.001);
      n.connect(hp); hp.connect(g); g.connect(p); p.connect(drums);
    }
    function clap(t0, lvl) {
      const bp = filt("bandpass", 1300, 0.9), g = gain(); bp.connect(g); g.connect(drums); send(g, 0.35);
      [0, 0.011, 0.023].forEach((d, i) => { const n = noise(t0 + d, t0 + d + 0.25), ng = gain(); perc(ng, t0 + d, lvl * (i === 2 ? 1 : 0.6), i === 2 ? 0.17 : 0.02, 0.001); n.connect(ng); ng.connect(bp); });
    }
    function snare(t0, lvl) {
      const n = noise(t0, t0 + 0.25), bp = filt("bandpass", 1900, 0.7), g = gain(); perc(g, t0, lvl, 0.13); n.connect(bp); bp.connect(g); g.connect(drums);
      const o = osc("triangle", 190, t0, t0 + 0.12), og = gain(); perc(og, t0, lvl * 0.6, 0.07); o.connect(og); og.connect(drums);
    }

    // ---------- effects ----------
    function click(t0, lvl = 0.35) {
      const n = noise(t0, t0 + 0.02), hp = filt("highpass", 3200), g = gain(); perc(g, t0, lvl, 0.008, 0.0005); n.connect(hp); hp.connect(g); g.connect(sfx);
      const o = osc("sine", 2300, t0, t0 + 0.04), og = gain(); o.frequency.exponentialRampToValueAtTime(1100, t0 + 0.03); perc(og, t0, lvl * 0.5, 0.02); o.connect(og); og.connect(sfx);
    }
    function key(t0, lvl) {
      const n = noise(t0, t0 + 0.06), bp = filt("bandpass", 1800 + rand() * 2200, 1.4), g = gain(), p = pan(rand() * 0.5 - 0.25);
      perc(g, t0, lvl, 0.02 + rand() * 0.02, 0.0008); n.connect(bp); bp.connect(g); g.connect(p); p.connect(sfx);
      const o = osc("sine", 150 + rand() * 60, t0, t0 + 0.05), og = gain(); perc(og, t0, lvl * 0.5, 0.025); o.connect(og); og.connect(sfx);
    }
    function typing(t0, t1, cps = 13, lvl = 0.16) { let t = t0; while (t < t1) { key(t, lvl * (0.7 + rand() * 0.6)); t += (1 / cps) * (0.55 + rand() * 0.9); } }
    function pop(t0, m = 79, lvl = 0.22) {
      const o = osc("sine", mtof(m), t0, t0 + 0.16), g = gain(); o.frequency.setValueAtTime(mtof(m) * 0.7, t0); o.frequency.exponentialRampToValueAtTime(mtof(m), t0 + 0.04);
      perc(g, t0, lvl, 0.12, 0.002); o.connect(g); g.connect(sfx); send(g, 0.25);
    }
    function tick(t0, lvl = 0.07) { const o = osc("square", 3000, t0, t0 + 0.02), f = filt("bandpass", 3000, 3), g = gain(); perc(g, t0, lvl, 0.01, 0.0005); o.connect(f); f.connect(g); g.connect(sfx); }
    function blip(t0, m, lvl = 0.07) { const o = osc("triangle", mtof(m), t0, t0 + 0.12), g = gain(), p = pan(rand() * 0.8 - 0.4); perc(g, t0, lvl, 0.08, 0.002); o.connect(g); g.connect(p); p.connect(sfx); send(g, 0.3, delay); }
    function whoosh(t0, dur = 0.9, lvl = 0.3, dir = 1) {
      const n = noise(t0, t0 + dur + 0.1), bp = filt("bandpass", 400, 1.1), g = gain(), p = pan(-0.7 * dir);
      bp.frequency.setValueAtTime(dir > 0 ? 300 : 3800, t0); bp.frequency.exponentialRampToValueAtTime(dir > 0 ? 3800 : 300, t0 + dur);
      g.gain.setValueAtTime(0, t0); g.gain.linearRampToValueAtTime(lvl, t0 + dur * 0.6); g.gain.linearRampToValueAtTime(0, t0 + dur);
      p.pan.setValueAtTime(-0.7 * dir, t0); p.pan.linearRampToValueAtTime(0.7 * dir, t0 + dur);
      n.connect(bp); bp.connect(g); g.connect(p); p.connect(sfx); send(g, 0.3);
    }
    function riser(t0, t1, lvl = 0.25) {
      const n = noise(t0, t1 + 0.05), bp = filt("bandpass", 250, 1.6), g = gain();
      bp.frequency.setValueAtTime(250, t0); bp.frequency.exponentialRampToValueAtTime(7000, t1);
      g.gain.setValueAtTime(0, t0); g.gain.linearRampToValueAtTime(lvl, t1 - 0.02); g.gain.linearRampToValueAtTime(0, t1 + 0.04);
      n.connect(bp); bp.connect(g); g.connect(sfx); send(g, 0.5);
      const o = osc("sawtooth", 110, t0, t1 + 0.05), f = filt("lowpass", 1200), og = gain(); o.frequency.exponentialRampToValueAtTime(440, t1);
      og.gain.setValueAtTime(0, t0); og.gain.linearRampToValueAtTime(lvl * 0.18, t1 - 0.02); og.gain.linearRampToValueAtTime(0, t1 + 0.04); o.connect(f); f.connect(og); og.connect(sfx);
    }
    function impact(t0, lvl = 0.8) {
      const o = osc("sine", 72, t0, t0 + 2.6), g = gain(); o.frequency.exponentialRampToValueAtTime(30, t0 + 1.6); perc(g, t0, lvl, 2.2, 0.004); o.connect(g); g.connect(sfx);
      const n = noise(t0, t0 + 1.2), lp = filt("lowpass", 1400), ng = gain(); perc(ng, t0, lvl * 0.45, 0.7, 0.002); n.connect(lp); lp.connect(ng); ng.connect(sfx); send(ng, 0.9);
      const n2 = noise(t0, t0 + 2.2), hp = filt("highpass", 5500), hg = gain(); perc(hg, t0, lvl * 0.12, 1.8, 0.004); n2.connect(hp); hp.connect(hg); hg.connect(sfx); send(hg, 0.6);
    }
    function deny(t0, lvl = 0.3) {
      [0, 0.15].forEach((d) => {
        const f = filt("lowpass", 1100, 1), g = gain(); perc(g, t0 + d, lvl, 0.13, 0.004); f.connect(g); g.connect(sfx);
        [98, 104].forEach((hz) => { const o = osc("square", hz, t0 + d, t0 + d + 0.2); o.connect(f); });
      });
    }
    function glitch(t0, dur, lvl = 0.12) {
      for (let t = t0; t < t0 + dur; t += 0.035) {
        const o = osc("square", 200 + rand() * 2400, t, t + 0.03), f = filt("bandpass", 1500 + rand() * 3000, 2), g = gain(), p = pan(rand() * 1.4 - 0.7);
        perc(g, t, lvl * (0.4 + rand() * 0.6), 0.025, 0.001); o.connect(f); f.connect(g); g.connect(p); p.connect(sfx);
      }
    }
    // every instrument and effect becomes a scheduled event (argument index = its start time)
    pad = D(pad, 1); sub = D(sub, 1); bass = D(bass, 1); pluck = D(pluck, 1); bell = D(bell, 1);
    kick = D(kick); hat = D(hat); clap = D(clap); snare = D(snare); click = D(click); key = D(key); pop = D(pop); tick = D(tick);
    blip = D(blip); whoosh = D(whoosh); riser = D(riser); impact = D(impact); deny = D(deny); glitch = D(glitch);
    const chime = (t0, lvl = 0.2) => { bell(84, t0, lvl); bell(91, t0 + 0.08, lvl * 0.85); bell(96, t0 + 0.16, lvl * 0.6, 1.8); };
    const shimmer = (t0, lvl = 0.06) => { [88, 91, 95, 98, 100, 103].forEach((m, i) => bell(m, t0 + i * 0.07, lvl, 1.6, sfx, 0.7)); };

    // ---------- the score: A minor, 120 bpm ----------
    const BEAT = 0.5;
    const CH = [[57, 60, 64, 67, 71], [53, 57, 60, 64, 67], [55, 60, 64, 67, 74], [55, 59, 62, 64, 69]];   // Am9 Fmaj9 Cadd9 G6/9
    const ROOT = [45, 41, 48, 43];
    const ARP = [[69, 72, 76, 79, 83, 79, 76, 72], [65, 69, 72, 76, 79, 76, 72, 69], [67, 72, 76, 79, 86, 79, 76, 72], [67, 71, 74, 76, 81, 76, 74, 71]];
    const RESET = [0, 65, 85, 115, 155];                            // the progression restarts on the big moments
    const chordAt = (t) => { const r = RESET.filter((x) => x <= t + 1e-6).pop(); return Math.floor((t - r) / 4 + 1e-6) % 4; };
    // sections: pad level/cutoff, arp level/cutoff, bass, kick, hats, clap
    const SEC = [
      [0, 11.5, { vol: 1.7, pad: 0.55, cut: 900 }],
      [11.5, 20, { vol: 1.5, pad: 0.6, cut: 1300, arp: 0.08, acut: 1300 }],
      [20, 40, { vol: 0.5, pad: 0.5, cut: 1700, arp: 0.12, acut: 2000, bass: 0.3, kick: 0.85, hat: 0.08, clapFrom: 28, clap: 0.22 }],
      [40, 65, { vol: 0.55, pad: 0.5, cut: 2000, arp: 0.14, acut: 2600, bass: 0.32, kick: 0.9, hat: 0.1, clap: 0.26, ohat: 0.05 }],
      [65, 74.5, { vol: 0.7, pad: 0.45, cut: 650, sub: 0.12, kickHalf: 0.55 }],
      [74.5, 85, { vol: 0.6, pad: 0.45, cut: 1000, arp: 0.1, acut: 1600, sub: 0.08, kickFrom: 76, kick: 0.7, hat: 0.06 }],
      [85, 92, { vol: 0.9, pad: 0.5, cut: 1150, arp: 0.08, acut: 1400 }],
      [92, 102, { vol: 0.55, pad: 0.45, cut: 1500, arp: 0.11, acut: 1900, bass: 0.26, kick: 0.7, hat: 0.07 }],
      [102, 115, { vol: 0.6, pad: 0.45, cut: 950, arp: 0.09, acut: 1400, sub: 0.1, kick: 0.6, hat: 0.05 }],
      [115, 140, { vol: 0.8, pad: 0.55, cut: 3000, arp: 0.15, acut: 3200, bass: 0.34, kick: 1, hat: 0.12, clap: 0.3, ohat: 0.06 }],
      [140, 151, { vol: 0.62, pad: 0.5, cut: 2200, arp: 0.13, acut: 2600, bass: 0.3, kick: 0.85, hat: 0.09, clap: 0.22 }],
      [151, 155, { vol: 0.7, pad: 0.5, cut: 2600, arp: 0.13, acut: 3000, bass: 0.3, kick: 0.9, hat: 0.1, roll: 0.22 }],
      [155, 170, { vol: 1.7, pad: 0.6, cut: 1800, arp: 0.07, acut: 1500, airy: true }],
    ];
    for (const [a, b, s] of SEC) {
      if (a < duration) { if (a === 0) level.gain.setValueAtTime(s.vol, 0); else level.gain.setTargetAtTime(s.vol, a - 0.05, 0.12); }
      // pads: one chord per 4 s, cut at the section edges
      for (let t = a; t < b - 0.01;) { const c = chordAt(t), r = RESET.filter((x) => x <= t + 1e-6).pop(); const next = Math.min(b, r + (Math.floor((t - r) / 4 + 1e-6) + 1) * 4); pad(CH[c], t, next, s.pad, s.cut); t = next; }
      for (let t = a; t < b - 1e-6; t += BEAT / 2) {               // 8th-note grid
        const c = chordAt(t), beatPos = Math.round((t - a) / (BEAT / 2)), onBeat = beatPos % 2 === 0;
        const beatIdx = Math.round(t / BEAT);
        if (s.bass && !onBeat) bass(ROOT[c], t, BEAT / 2 * 0.95, s.bass);
        if (s.bass && onBeat && beatIdx % 4 === 0) bass(ROOT[c], t, BEAT / 2 * 0.95, s.bass * 0.8);
        if ((s.kick && onBeat && t >= (s.kickFrom || 0))) kick(t, s.kick);
        if (s.kickHalf && onBeat && beatIdx % 4 === 0) kick(t, s.kickHalf);
        if (s.hat && !onBeat) hat(t, s.hat * (beatIdx % 2 ? 1 : 0.8));
        if (s.ohat && !onBeat && beatIdx % 4 === 1) hat(t, s.ohat, true);
        if (s.clap && onBeat && beatIdx % 2 === 1 && t >= (s.clapFrom || 0)) clap(t, s.clap);
      }
      if (s.arp) for (let t = a, i = 0; t < b - 1e-6; t += BEAT / 4, i++) {   // 16th arpeggio
        const c = chordAt(t), step = Math.round((t - (RESET.filter((x) => x <= t + 1e-6).pop())) / (BEAT / 4));
        if (s.airy && step % 2) continue;
        pluck(ARP[c][step % 8], t, s.arp * (step % 4 === 0 ? 1 : 0.7), s.acut, step % 2 ? 0.3 : -0.3);
      }
      if (s.sub) for (let t = a; t < b - 0.01;) { const c = chordAt(t); const next = Math.min(b, t + 4 - ((t - RESET.filter((x) => x <= t + 1e-6).pop()) % 4)); sub(ROOT[c] - 12, t, next, s.sub); t = next; }
      if (s.roll) for (let t = a + 2; t < b - 1e-6; t += 0.125) snare(t, s.roll * (0.4 + 0.6 * (t - a - 2) / 2));
    }
    // overall level: gentle start, quiet fade at the end
    music.gain.setValueAtTime(0, 0); music.gain.linearRampToValueAtTime(0.85, 2.5);
    if (duration > 166) { music.gain.setValueAtTime(0.85, 165); music.gain.linearRampToValueAtTime(0, duration - 0.3); }

    // ---------- scene cues (times match scenes.js) ----------
    // 1 office
    riser(9.4, 11.5, 0.12);
    for (let i = 0; i < 30; i++) blip(11.7 + i * (2 / 30), [69, 72, 74, 76, 79, 81][i % 6] + 12 * Math.floor(i / 12), 0.045);
    whoosh(14.6, 1.4, 0.22); impact(16.3, 0.35); shimmer(16.35, 0.05);
    whoosh(19.4, 0.8, 0.22); riser(18.2, 20, 0.12);
    // 2 chain
    [72, 76, 79, 84].forEach((m, i) => pop(20.5 + i * 0.6, m, 0.2));
    bell(57, 24.3, 0.25, 2.2); whoosh(24.1, 0.8, 0.14);
    [26.2, 26.5, 26.8].forEach((t, i) => pop(t, [76, 79, 83][i], 0.16));
    [[5, 81], [10, 86], [2, 88]].forEach(([cap, m], i) => {
      for (let j = 0; j < cap; j++) { const st = 27.5 + j * (8.4 / cap) + i * 0.2; whoosh(st, 0.5, 0.05); bell(m, st + 1.3, 0.09, 0.7); }
    });
    whoosh(39.4, 0.8, 0.22);
    // 3 app
    whoosh(40.0, 1.2, 0.18);
    click(42.0); whoosh(43.6, 1.0, 0.16, -1); kick(44.6, 0.35); pop(44.6, 67, 0.18);
    chime(46.6, 0.16);
    click(48.8); [52.0, 52.5, 53.0, 53.5, 54.0].forEach((t, i) => pop(t, [72, 74, 76, 79, 84][i], 0.15));
    bell(84, 59.0, 0.14); bell(91, 59.1, 0.12);
    whoosh(64.4, 0.8, 0.22);
    // 4 lock
    typing(66.7, 67.5, 14, 0.14); pop(68.0, 70, 0.14); click(69.9); deny(70.6, 0.3);
    whoosh(74.0, 0.8, 0.18);
    for (let i = 0; i < 5; i++) tick(75.1 + i * 0.25, 0.08);
    typing(76.1, 77.7, 16, 0.12); pop(77.8, 79, 0.16);
    glitch(78.7, 0.5, 0.11); deny(78.9, 0.36); impact(78.9, 0.3);
    chime(81.9, 0.2); pop(82.5, 72, 0.12);
    whoosh(84.4, 0.8, 0.22);
    // 5 reply
    typing(85.8, 89.2, 12, 0.15); whoosh(89.4, 2.2, 0.2);
    whoosh(91.4, 0.8, 0.2); bell(88, 92.0, 0.16, 0.8); bell(93, 92.12, 0.13, 1.0);
    pop(94.4, 76, 0.12); bell(76, 98.0, 0.16, 1.2); bell(72, 98.14, 0.14, 1.4);
    whoosh(101.4, 0.8, 0.2);
    pop(102.6, 76, 0.15); pop(102.9, 79, 0.15);
    for (let i = 0; i <= 20; i++) tick(103.6 + 1.4 * (1 - Math.pow(1 - i / 20, 1 / 3)), 0.05);
    bell(76, 105.4, 0.13, 1.0); bell(76, 105.6, 0.13, 1.0);
    pop(106.5, 74, 0.14); bell(50, 107.6, 0.2, 1.8);
    whoosh(108.8, 1.4, 0.16); chime(110.0, 0.16);
    riser(112.6, 115, 0.2); whoosh(114.4, 0.8, 0.2);
    // 6 score
    impact(115.0, 0.7);
    pop(115.8, 79, 0.16); pop(118.0, 79, 0.16); pop(126.5, 79, 0.16);
    [[116.2, 118.0], [118.4, 120.0], [127.0, 130.0]].forEach(([a, b]) => {
      for (let i = 0; i <= 24; i++) tick(a + (b - a) * (1 - Math.pow(1 - i / 24, 1 / 3)), 0.045);
      bell(91, b, 0.12, 1.0);
    });
    whoosh(139.4, 0.8, 0.22);
    // 7 rollout and title
    [[141.0, 76], [144.4, 79], [147.2, 84]].forEach(([t, m]) => { pop(t, m, 0.16); bell(m + 12, t + 0.02, 0.07, 1.2); });
    riser(151, 155, 0.26); whoosh(154.4, 0.8, 0.2);
    impact(155.0, 0.85); shimmer(155.05, 0.05); bell(69, 155.0, 0.12, 3.5, sfx, 0.8);
    bell(76, 156.4, 0.1, 3); whoosh(157.5, 1.4, 0.08); shimmer(157.9, 0.035);
    return EV.filter((e) => e.t < duration).sort((a, b) => a.t - b.t);   // stable: same-time events keep their order
  }

  let cache = null;
  window.AUDIO = {
    SR,
    async render(duration, stem = null) {
      if (!stem && cache && cache.duration >= duration) return cache;
      const ac = new OfflineAudioContext(2, Math.ceil(duration * SR), SR);
      const events = build(ac, duration, stem), live = [];
      let next = 0;
      const step = (w) => {                       // at second w: create the notes of [w, w+1), drop the ones that are over
        while (next < events.length && events[next].t < w + 1) { const e = events[next++]; e.run(); live.push(e); }
        for (let i = live.length - 1; i >= 0; i--) if (live[i].end + 0.6 < w) { live[i].nodes.forEach((n) => n.disconnect()); live.splice(i, 1); }
      };
      step(0);
      for (let w = 1; w < duration; w++) ac.suspend(w).then(() => { step(w); ac.resume(); });
      const buf = await ac.startRendering();
      // final safety: normalise the loudest peak to -1 dBFS
      let peak = 0; for (let c = 0; c < 2; c++) { const d = buf.getChannelData(c); for (let i = 0; i < d.length; i++) { const v = Math.abs(d[i]); if (v > peak) peak = v; } }
      if (stem) return buf;                         // stems stay unnormalised, so they compare with each other
      const k = peak > 0 ? 0.891 / peak : 1;
      for (let c = 0; c < 2; c++) { const d = buf.getChannelData(c); for (let i = 0; i < d.length; i++) d[i] *= k; }
      cache = buf; cache.peakBefore = peak;
      return buf;
    },
  };
})();
