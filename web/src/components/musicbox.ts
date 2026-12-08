/* A music box playing "Silent Night" (Franz Gruber, 1818: public domain), synthesised with the Web Audio API for
   the finale. No audio file: each note is a sine with two soft overtones and a quick pluck, through a small
   generated reverb. play() returns a stop function that fades it out. */

// [MIDI note, beats]; 3/4 time, in C major
const SILENT_NIGHT: [number, number][] = [
  [67, 1.5], [69, 0.5], [67, 1], [64, 3],
  [67, 1.5], [69, 0.5], [67, 1], [64, 3],
  [74, 2], [74, 1], [71, 3],
  [72, 2], [72, 1], [67, 3],
  [69, 2], [69, 1], [72, 1.5], [71, 0.5], [69, 1],
  [67, 1.5], [69, 0.5], [67, 1], [64, 3],
  [69, 2], [69, 1], [72, 1.5], [71, 0.5], [69, 1],
  [67, 1.5], [69, 0.5], [67, 1], [64, 3],
  [74, 2], [74, 1], [77, 1.5], [74, 0.5], [71, 1],
  [72, 3], [76, 3],
  [72, 1], [67, 1], [64, 1], [67, 1.5], [65, 0.5], [62, 1],
  [60, 6],
];
// a soft chord under the first beat of each bar group: [beat, MIDI notes]
const BASS: [number, number[]][] = [[0, [48, 55]], [6, [48, 55]], [12, [43, 50]], [18, [48, 55]], [24, [53, 57]], [30, [48, 55]],
  [36, [53, 57]], [42, [48, 55]], [48, [43, 50]], [54, [48, 52]], [60, [43, 50]], [66, [48, 55]]];

const hz = (m: number) => 440 * 2 ** ((m - 69) / 12);

function reverb(ctx: AudioContext) {
  const len = Math.round(ctx.sampleRate * 2.6);
  const buf = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 2.6;
  }
  const c = ctx.createConvolver();
  c.buffer = buf;
  return c;
}

function pluck(ctx: AudioContext, out: AudioNode, f: number, at: number, gain: number, decay: number) {
  for (const [mult, g] of [[1, 1], [2, 0.32], [4.02, 0.08]] as const) {
    const o = ctx.createOscillator(), v = ctx.createGain();
    o.type = "sine";
    o.frequency.value = f * mult;
    v.gain.setValueAtTime(0, at);
    v.gain.linearRampToValueAtTime(gain * g, at + 0.006);
    v.gain.exponentialRampToValueAtTime(0.0001, at + decay / mult ** 0.35);
    o.connect(v).connect(out);
    o.start(at);
    o.stop(at + decay + 0.1);
  }
}

/** Plays the melody once from now; beat in seconds. The returned function fades it out and closes the context. */
export function playMusicBox(ctx: AudioContext, beat = 0.46): () => void {
  const master = ctx.createGain();
  master.gain.value = 0.0001;
  master.gain.exponentialRampToValueAtTime(0.5, ctx.currentTime + 0.4);
  const wet = ctx.createGain();
  wet.gain.value = 0.38;
  const rv = reverb(ctx);
  master.connect(ctx.destination);
  master.connect(rv).connect(wet).connect(ctx.destination);
  const t0 = ctx.currentTime + 0.25;
  let b = 0;
  for (const [m, d] of SILENT_NIGHT) {
    // a touch of rubato: the end of each phrase breathes
    pluck(ctx, master, hz(m), t0 + b * beat, 0.22, d >= 3 ? 2.4 : 1.5);
    b += d;
  }
  for (const [at, notes] of BASS) for (const m of notes) pluck(ctx, master, hz(m), t0 + at * beat, 0.07, 3.2);
  return () => {
    const now = ctx.currentTime;
    master.gain.cancelScheduledValues(now);
    master.gain.setValueAtTime(Math.max(0.0001, master.gain.value), now);
    master.gain.exponentialRampToValueAtTime(0.0001, now + 0.8);
    setTimeout(() => { ctx.close().catch(() => {}); }, 1000);
  };
}
