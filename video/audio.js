// Sound for the Replenish video, synthesized in the page (no samples, nothing downloaded): a music bed plus
// effects keyed to the scene times in scenes.js. Rendered offline, so every render sounds exactly the same.
(function () {
  const SR = 48000, VO_DUCK = 0.42;                // the bed sits about 7.5 dB lower while the voice speaks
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
    const bedMute = ac.createGain(); bedMute.connect(comp);          // only for stems (the section levels below automate level)
    const duck = ac.createGain(); duck.connect(bedMute);             // the bed dips under the voice
    const level = ac.createGain(); level.connect(duck);               // section levels of the bed
    const music = ac.createGain(); music.connect(level);              // the whole bed (fade in / out)
    const pump = ac.createGain(); pump.connect(music);               // pads and arps duck on each kick
    const drums = ac.createGain(); drums.connect(music);
    const sfxDuck = ac.createGain(); sfxDuck.connect(comp);
    const sfx = ac.createGain(); sfx.gain.value = 1.0; sfx.connect(sfxDuck);
    // voice: low cut, a little presence, its own compressor, then straight to the limiter (not the bed's compressor)
    const voIn = ac.createGain(), voHp = ac.createBiquadFilter(), voPr = ac.createBiquadFilter(), voComp = ac.createDynamicsCompressor(), voOut = ac.createGain();
    voHp.type = "highpass"; voHp.frequency.value = 85; voPr.type = "peaking"; voPr.frequency.value = 3800; voPr.Q.value = 0.8; voPr.gain.value = 2;
    voComp.threshold.value = -24; voComp.ratio.value = 3; voComp.knee.value = 6; voComp.attack.value = 0.005; voComp.release.value = 0.15;
    voIn.connect(voHp); voHp.connect(voPr); voPr.connect(voComp); voComp.connect(voOut); voOut.connect(lim); voOut.gain.value = 1.6;
    if (stem === "music") sfx.gain.value = 0; if (stem === "sfx") bedMute.gain.value = 0;   // stems, for checking the balance
    if (stem === "music" || stem === "sfx") voOut.gain.value = 0;
    if (stem === "vo") { bedMute.gain.value = 0; sfx.gain.value = 0; }
    const verb = ac.createConvolver(); verb.buffer = ir; const verbOut = ac.createGain(); verbOut.gain.value = 0.32; verb.connect(verbOut); verbOut.connect(comp); if (stem === "vo" || stem === "sfx") verbOut.gain.value = 0;
    const voVerb = ac.createGain(); voVerb.gain.value = 0.05; voOut.connect(voVerb); voVerb.connect(verb);   // a touch of room on the voice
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
    const RESET = [0, 62, 84, 106, 138];                            // the progression restarts on the big moments
    const chordAt = (t) => { const r = RESET.filter((x) => x <= t + 1e-6).pop(); return Math.floor((t - r) / 4 + 1e-6) % 4; };
    // sections: pad level/cutoff, arp level/cutoff, bass, kick, hats, clap (scene times: 0 12 26 50 62 84 106 128, title 138)
    const SEC = [
      [0, 10, { vol: 1.7, pad: 0.55, cut: 900 }],
      [10, 12, { vol: 1.5, pad: 0.6, cut: 1300, arp: 0.08, acut: 1300 }],
      [12, 26, { vol: 0.5, pad: 0.5, cut: 1700, arp: 0.12, acut: 2000, bass: 0.3, kick: 0.85, hat: 0.08, clapFrom: 18, clap: 0.22 }],
      [26, 50, { vol: 0.55, pad: 0.5, cut: 2000, arp: 0.14, acut: 2600, bass: 0.32, kick: 0.9, hat: 0.1, clap: 0.26, ohat: 0.05 }],
      [50, 56, { vol: 0.7, pad: 0.45, cut: 650, sub: 0.12, kickHalf: 0.55 }],
      [56, 62, { vol: 0.6, pad: 0.45, cut: 1000, arp: 0.1, acut: 1600, sub: 0.08, kickFrom: 56.5, kick: 0.7, hat: 0.06 }],
      [62, 84, { vol: 0.55, pad: 0.5, cut: 1600, arp: 0.12, acut: 2000, bass: 0.28, kick: 0.8, hat: 0.08, clapFrom: 70, clap: 0.2 }],
      [84, 90, { vol: 0.9, pad: 0.5, cut: 1150, arp: 0.08, acut: 1400 }],
      [90, 98, { vol: 0.55, pad: 0.45, cut: 1500, arp: 0.11, acut: 1900, bass: 0.26, kick: 0.7, hat: 0.07 }],
      [98, 106, { vol: 0.6, pad: 0.45, cut: 950, arp: 0.09, acut: 1400, sub: 0.1, kick: 0.6, hat: 0.05 }],
      [106, 128, { vol: 0.8, pad: 0.55, cut: 3000, arp: 0.15, acut: 3200, bass: 0.34, kick: 1, hat: 0.12, clap: 0.3, ohat: 0.06 }],
      [128, 134, { vol: 0.62, pad: 0.5, cut: 2200, arp: 0.13, acut: 2600, bass: 0.3, kick: 0.85, hat: 0.09, clap: 0.22 }],
      [134, 138, { vol: 0.7, pad: 0.5, cut: 2600, arp: 0.13, acut: 3000, bass: 0.3, kick: 0.9, hat: 0.1, roll: 0.22 }],
      [138, 150, { vol: 1.7, pad: 0.6, cut: 1800, arp: 0.07, acut: 1500, airy: true }],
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
    if (duration > 146) { music.gain.setValueAtTime(0.85, 145); music.gain.linearRampToValueAtTime(0, duration - 0.3); }

    // ---------- scene cues (times match scenes.js) ----------
    // 1 office (0-12)
    riser(5.0, 6.8, 0.12);
    for (let i = 0; i < 30; i++) blip(6.7 + i * (2 / 30), [69, 72, 74, 76, 79, 81][i % 6] + 12 * Math.floor(i / 12), 0.045);
    whoosh(8.4, 1.4, 0.22); impact(10.5, 0.2); shimmer(10.55, 0.04);
    whoosh(11.4, 0.8, 0.22); riser(10.4, 12, 0.12);
    // 2 after the forecast (12-26)
    [72, 76, 79, 84].forEach((m, i) => pop(12.3 + i * 0.5, m, 0.2));
    bell(57, 15.0, 0.25, 2.2);
    whoosh(19.2, 0.8, 0.14);
    [21.0, 21.3, 21.6].forEach((t, i) => pop(t, [76, 79, 83][i], 0.16));
    [[5, 81], [10, 86], [2, 88]].forEach(([cap, m], i) => {
      for (let j = 0; j < cap; j++) { const st = 21.6 + j * (2.6 / cap) + i * 0.15; whoosh(st, 0.5, 0.05); bell(m, st + 0.9, 0.09, 0.7); }
    });
    whoosh(25.4, 0.8, 0.22);
    // 3 how it's used (26-50)
    whoosh(26.0, 1.2, 0.18);
    click(27.5); whoosh(28.6, 1.0, 0.16, -1); kick(29.6, 0.35); pop(29.6, 67, 0.18);
    chime(30.0, 0.16);
    [31.2, 31.8, 32.4].forEach((t, i) => pop(t, [76, 79, 83][i], 0.14));
    bell(84, 34.0, 0.14); bell(91, 34.1, 0.12);
    click(35.9);
    [38.0, 38.6, 39.2, 39.8, 40.4].forEach((t, i) => pop(t, [72, 74, 76, 79, 84][i], 0.15));
    bell(84, 45.6, 0.14); bell(91, 45.7, 0.12);
    whoosh(49.4, 0.8, 0.22);
    // 4 number lock (50-62)
    typing(51.4, 52.8, 12, 0.12); pop(52.9, 79, 0.16);
    glitch(54.2, 0.5, 0.11); deny(54.3, 0.36); impact(54.3, 0.3);
    whoosh(55.0, 0.8, 0.18);
    typing(55.9, 57.2, 12, 0.13); click(58.0); deny(58.5, 0.3);
    whoosh(61.4, 0.8, 0.22);
    // 5 sign-off and send (62-84)
    whoosh(62.0, 1.2, 0.18); pop(63.9, 74, 0.14);
    click(65.9); whoosh(66.7, 1.4, 0.2); bell(88, 68.0, 0.14, 0.8); bell(93, 68.12, 0.12, 1.0);
    pop(68.7, 76, 0.14); pop(70.9, 79, 0.12); pop(73.0, 72, 0.12); pop(73.2, 76, 0.12);
    click(75.5); chime(75.8, 0.18);
    whoosh(77.1, 1.0, 0.16); bell(81, 78.0, 0.13, 1.0);
    for (let j = 0; j < 8; j++) { const st = 79.0 + j * 0.3; whoosh(st, 0.5, 0.05); bell(84 + (j % 3) * 2, st + 0.8, 0.08, 0.7); }
    whoosh(83.4, 0.8, 0.22);
    // 6 Wednesday (84-106)
    typing(84.6, 87.4, 12, 0.15); whoosh(87.6, 2.0, 0.2);
    bell(88, 89.2, 0.16, 0.8); bell(93, 89.32, 0.13, 1.0);
    pop(90.6, 76, 0.12); bell(76, 93.2, 0.16, 1.2); bell(72, 93.34, 0.14, 1.4);
    whoosh(95.8, 0.8, 0.2);
    pop(96.5, 76, 0.15); pop(96.8, 79, 0.15);
    for (let i = 0; i <= 20; i++) tick(97.0 + 1.2 * (1 - Math.pow(1 - i / 20, 1 / 3)), 0.05);
    bell(76, 98.2, 0.13, 1.0); bell(76, 98.4, 0.13, 1.0);
    pop(97.4, 74, 0.14); bell(50, 98.6, 0.2, 1.8);
    whoosh(100.2, 1.2, 0.16); chime(101.2, 0.16);
    riser(103.6, 106, 0.2); whoosh(105.4, 0.8, 0.2);
    // 7 results (106-128)
    impact(106.0, 0.7);
    pop(106.3, 79, 0.16); pop(106.8, 79, 0.16); pop(115.6, 79, 0.16);
    [[106.6, 108.0], [107.2, 109.0], [118.4, 121.4]].forEach(([a, b]) => {
      for (let i = 0; i <= 24; i++) tick(a + (b - a) * (1 - Math.pow(1 - i / 24, 1 / 3)), 0.045);
      bell(91, b, 0.12, 1.0);
    });
    whoosh(127.4, 0.8, 0.22);
    // 8 rollout (128-138) and the title (138-150)
    [[128.5, 76], [131.0, 79], [133.4, 84]].forEach(([t, m]) => { pop(t, m, 0.16); bell(m + 12, t + 0.02, 0.07, 1.2); });
    riser(134.5, 138, 0.26); whoosh(137.4, 0.8, 0.2);
    impact(138.0, 0.85); shimmer(138.05, 0.05); bell(69, 138.0, 0.12, 3.5, sfx, 0.8);
    bell(76, 139.4, 0.1, 3); whoosh(140.5, 1.4, 0.08); shimmer(140.9, 0.035);

    // ---------- voice-over, with the bed (and a little of the effects) dipping under it ----------
    if (VO && VO.segs) {
      const say = D((t, b, dur) => {
        const s = ac.createBufferSource(); s.buffer = b; const g = gain(0);
        g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(1, t + 0.015); g.gain.setValueAtTime(1, t + dur - 0.06); g.gain.linearRampToValueAtTime(0, t + dur);
        s.connect(g); g.connect(voIn); s.start(t); rec(s, t + dur);
      });
      VO.segs.forEach((s) => say(s.start, s.b, s.dur));
      const spans = [];                                              // lines less than 0.9 s apart share one dip
      VO.segs.forEach((s) => { const a = s.start, b = s.start + s.dur, last = spans[spans.length - 1]; if (last && a - last[1] < 0.9) last[1] = b; else spans.push([a, b]); });
      for (const [node, low] of [[duck, VO_DUCK], [sfxDuck, 0.7]]) {
        node.gain.setValueAtTime(1, 0);
        for (const [a, b] of spans) { const lo = node === duck && a >= 106 && a < 128 ? low * 0.7 : low;   // the drop is louder, so it dips further
          node.gain.setValueAtTime(1, Math.max(0, a - 0.3)); node.gain.linearRampToValueAtTime(lo, a); node.gain.setValueAtTime(lo, b); node.gain.linearRampToValueAtTime(1, b + 0.5); }
      }
    }
    return EV.filter((e) => e.t < duration).sort((a, b) => a.t - b.t);   // stable: same-time events keep their order
  }

  // ---------- voice-over ----------
  // One AI take of the whole monologue (vo/voice.mp3: Figma Weave, MiniMax Speech 2.8 HD, voice Calm_Woman, speed 1.1;
  // text in vo/script.json). The model did not keep the tagged pauses, so where each line sits in the take comes from
  // the offline Windows recognizer (vo_align.ps1 -> vo/align.tsv): its grammar is the script, so it only says which
  // line (or pair of neighbouring lines, when the voice runs them together) it heard, and where. Spans are trimmed to
  // the speech, and a pair is split where the recognizer's words pass from one line to the next.
  // Each line is then placed at its caption time (or right after the line before), and the captions follow the voice.
  let VO = null;
  async function loadVoice(url = "vo/voice.mp3") {
    const r = await fetch(url); if (!r.ok) return null;
    const buf = await new OfflineAudioContext(1, SR, SR).decodeAudioData(await r.arrayBuffer());
    const SUBS = window.SCENES.SUBS, N = SUBS.length, d = buf.getChannelData(0);
    const F = SR / 100, nF = Math.floor(d.length / F), env = new Float32Array(nF);       // 10 ms loudness frames
    for (let f = 0; f < nF; f++) { let s = 0; for (let i = f * F; i < (f + 1) * F; i++) s += d[i] * d[i]; env[f] = 10 * Math.log10(s / F + 1e-12); }
    const thr = Math.max(-60, [...env].sort((a, b) => a - b)[Math.floor(nF * 0.9)] - 35);
    const lines = (await (await fetch("vo/script.json")).json()).lines;
    const tsv = (await (await fetch("vo/align.tsv")).text()).trim().split("\n").map((l) => l.split("\t"));
    const rows = [], rej = [];
    for (const c of tsv) {
      if (c[0] === "OK") rows.push({ lines: c[1].replace("~", "").split("+").map(Number), p: +c[2], d: +c[3], conf: +c[4], seams: [] });
      if (c[0] === "REJ") rej.push({ p: +c[2], d: +c[3] });
      if (c[0] === "SPLIT" && rows.length && rows[rows.length - 1].lines.join("+") === c[1].replace("~", "")) { const x = rows[rows.length - 1]; x.seams.push([x.p + +c[2], x.p + +c[3], c[4]]); }
    }
    // one line missing between two recognised neighbours, with only rejected speech in between: that speech is the line
    const filled = [];
    for (let k = 0; k + 1 < rows.length; k++) {
      const a = rows[k], b = rows[k + 1], last = a.lines[a.lines.length - 1];
      if (b.lines[0] !== last + 2) continue;
      const between = rej.filter((r) => r.p >= a.p + a.d - 0.3 && r.p + r.d <= b.p + 0.3);
      if (!between.length) continue;
      const p = Math.min(...between.map((r) => r.p)), z = Math.max(...between.map((r) => r.p + r.d));
      rows.splice(k + 1, 0, { lines: [last + 1], p, d: z - p, conf: 0, seams: [], filled: true }); filled.push(last + 1);
    }
    const order = rows.flatMap((x) => x.lines);
    if (lines.length !== N || order.length !== N || order.some((v, i) => v !== i)) return (VO = { error: "alignment does not cover every line once, in order", order });
    const segs = [], splits = [];
    for (const x of rows) {
      let s = Math.max(0, Math.floor(x.p * 100) - 10), e = Math.min(nF - 1, Math.ceil((x.p + x.d) * 100) + 5);
      while (s < e && env[s] < thr) s++; while (e > s && env[e] < thr) e--;
      const parts = [];                                            // a run of lines is cut where the recognizer's words pass to the next line
      if (x.seams.length !== x.lines.length - 1) return (VO = { error: `lines ${x.lines.join("+")}: ${x.seams.length} seams` });
      let from = s / 100 - 0.03;
      for (const [a, b, words] of x.seams) {
        const gap = b - a; parts.push([from, a + Math.min(0.08, gap / 2)]); from = b - Math.min(0.03, gap / 2);
        let quiet = 0; for (let f = Math.round(a * 100); f < Math.round(b * 100); f++) if (env[f] < thr) quiet++;
        splits.push({ lines: x.lines.join("+"), at: +a.toFixed(2), gapMs: Math.round(gap * 1000), quietMs: quiet * 10, words });
      }
      parts.push([from, (e + 1) / 100 + 0.08]);
      parts.forEach(([a, b]) => { const off = Math.max(0, a), end = Math.min(buf.duration, b); segs.push({ off, dur: end - off, conf: x.conf }); });
    }
    // each line gets its own samples, so a line can be tightened without touching the others
    const src = buf.getChannelData(0);
    segs.forEach((s) => { s.data = src.slice(Math.round(s.off * SR), Math.round((s.off + s.dur) * SR)); s.speed = 1; });
    // placement: the first line of a scene starts at its caption time; a line that continues a sentence follows
    // 0.2 s after the one before; other lines start up to EARLY s before their caption, at least 0.35 s after the last.
    // A scene whose voice would run past its end is tightened (WSOLA, pitch kept), at most 12 % faster.
    const LIST = window.SCENES.LIST, EARLY = 1.2, target = SUBS.map((x) => x[0]);
    const sceneOf = (i) => LIST.findLastIndex((s) => s.from <= target[i] + 1e-6);
    const firsts = new Set(LIST.map((s) => target.findIndex((a) => a >= s.from)));
    const place = () => {
      let prev = -1;
      segs.forEach((s, i) => {
        const cont = i > 0 && !/[.!?;]$/.test(SUBS[i - 1][2]);
        s.gapLimited = false;
        if (i === 0 || firsts.has(i)) s.start = Math.max(target[i], prev + 0.35);
        else if (cont) { s.start = prev + 0.2; s.gapLimited = true; }
        else { s.start = Math.max(target[i] - EARLY, prev + 0.35); s.gapLimited = s.start > target[i] - EARLY + 1e-6; }
        s.dur = s.data.length / SR; prev = s.start + s.dur - 0.08;
      });
    };
    const tightened = [];
    for (let round = 0; round < 4; round++) {
      place();
      let changed = false;
      for (let k = 0; k < LIST.length; k++) {
        const idx = segs.map((s, i) => i).filter((i) => sceneOf(i) === k); if (!idx.length) continue;
        const limit = (k + 1 < LIST.length ? LIST[k + 1].from : window.SCENES.voiceEnd) - 0.2, last = idx[idx.length - 1];
        const over = segs[last].start + segs[last].dur - 0.08 - limit;
        if (over <= 0.02) continue;
        let c = idx.length - 1; while (c > 0 && segs[idx[c]].gapLimited) c--;      // the run of lines pushed back-to-back
        const chain = idx.slice(c), speech = chain.reduce((t, i) => t + segs[i].dur, 0);
        const f = Math.max(0.88 * Math.max(...chain.map((i) => segs[i].speed)), (speech - over - 0.03) / speech);
        if (f >= 0.999) continue;
        chain.forEach((i) => { segs[i].data = wsola(segs[i].data, 1 / f); segs[i].speed /= f; });
        tightened.push({ scene: LIST[k].name, lines: `${chain[0]}-${chain[chain.length - 1]}`, overBy: +over.toFixed(2), faster: `${Math.round((1 / f - 1) * 100)}%` });
        changed = true;
      }
      if (!changed) break;
    }
    const spill = LIST.map((sc, k) => { const idx = segs.map((s, i) => i).filter((i) => sceneOf(i) === k); if (!idx.length) return null;
      const s = segs[idx[idx.length - 1]], limit = (k + 1 < LIST.length ? LIST[k + 1].from : window.SCENES.voiceEnd); return +(s.start + s.dur - 0.08 - limit).toFixed(2); });
    segs.forEach((s, i) => {
      s.b = new AudioBuffer({ length: s.data.length, numberOfChannels: 1, sampleRate: SR }); s.b.copyToChannel(s.data, 0);
      s.target = target[i]; SUBS[i][0] = +s.start.toFixed(2); SUBS[i][1] = +(s.start + s.dur - 0.08).toFixed(2);
    });
    cache = null;
    return (VO = { buf, segs, report: { take: +buf.duration.toFixed(2), thrDb: Math.round(thr), spans: rows.length, minConf: Math.min(...rows.filter((x) => !x.filled).map((x) => x.conf)), filled, splits, tightened, endVsSceneEnd: spill } });
  }

  // WSOLA time-scale change (rate > 1 = faster) that keeps the pitch: 32 ms Hann frames at 50 % overlap, each one
  // taken within ±10 ms of its nominal place where it best continues the frame before.
  function wsola(x, rate) {
    const N = 1536, Hs = N / 2, Ha = Hs * rate, tol = 480, win = new Float32Array(N);
    for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N);
    const nOut = Math.floor(x.length / rate), y = new Float32Array(nOut + N);
    let prev = 0;
    for (let k = 0; ; k++) {
      const ap = Math.round(k * Ha), sp = k * Hs;
      if (ap + N + tol >= x.length || sp + N > y.length) break;
      let off = ap;
      if (k > 0) {
        const nat = prev + Hs; let best = -Infinity;
        for (let dlt = -tol; dlt <= tol; dlt++) {
          const c0 = ap + dlt; if (c0 < 0) continue;
          let s = 0; for (let i = 0; i < Hs; i += 2) s += x[nat + i] * x[c0 + i];
          if (s > best) { best = s; off = c0; }
        }
      }
      for (let i = 0; i < N; i++) y[sp + i] += x[off + i] * win[i];
      prev = off;
    }
    return y.subarray(0, nOut);
  }

  let cache = null;
  window.AUDIO = {
    SR, loadVoice, get voice() { return VO; },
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
