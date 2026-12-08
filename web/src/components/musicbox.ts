/* A music box, synthesised with the Web Audio API: no audio files. Each note is a sine with two soft overtones and a
   quick pluck, through a small generated reverb. It plays "Silent Night" (Franz Gruber, 1818) for the finale and
   "Jingle Bells" (James Lord Pierpont, 1857) at the end of the class game: both public domain. Each returns a stop
   function that fades it out. */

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

// "Jingle Bells", the chorus: E E E, E E E, E G C D E ...
const E = 76, G = 79, C = 72, D = 74, F = 77;
const CHORUS: [number, number][] = [
  [E, 1], [E, 1], [E, 2], [E, 1], [E, 1], [E, 2], [E, 1], [G, 1], [C, 1.5], [D, 0.5], [E, 4],
  [F, 1], [F, 1], [F, 1.5], [F, 0.5], [F, 1], [E, 1], [E, 1], [E, 0.5], [E, 0.5], [E, 1], [D, 1], [D, 1], [E, 1], [D, 2], [G, 2],
  [E, 1], [E, 1], [E, 2], [E, 1], [E, 1], [E, 2], [E, 1], [G, 1], [C, 1.5], [D, 0.5], [E, 4],
  [F, 1], [F, 1], [F, 1.5], [F, 0.5], [F, 1], [E, 1], [E, 1], [E, 0.5], [E, 0.5], [G, 1], [G, 1], [F, 1], [D, 1], [C, 4],
];
// one soft chord a bar (4 beats)
const JINGLE_BASS: [number, number[]][] = [[48, 55], [48, 55], [48, 55], [48, 55], [53, 57], [48, 55], [50, 54], [43, 50],
  [48, 55], [48, 55], [48, 55], [48, 55], [53, 57], [48, 55], [43, 53], [48, 55]].map(([a, b], bar): [number, number[]] => [bar * 4, [a, b]]);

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

/** A box with its own volume and reverb; the stop function fades it out (and closes the context if asked) */
function box(ctx: AudioContext, close: boolean) {
  const master = ctx.createGain();
  master.gain.value = 0.0001;
  master.gain.exponentialRampToValueAtTime(0.5, ctx.currentTime + 0.4);
  const wet = ctx.createGain();
  wet.gain.value = 0.38;
  master.connect(ctx.destination);
  master.connect(reverb(ctx)).connect(wet).connect(ctx.destination);
  const stop = () => {
    const now = ctx.currentTime;
    master.gain.cancelScheduledValues(now);
    master.gain.setValueAtTime(Math.max(0.0001, master.gain.value), now);
    master.gain.exponentialRampToValueAtTime(0.0001, now + 0.8);
    setTimeout(() => { master.disconnect(); if (close) ctx.close().catch(() => {}); }, 1000);
  };
  return { master, stop };
}

function tune(ctx: AudioContext, out: AudioNode, t0: number, beat: number, melody: [number, number][], bass: [number, number[]][]) {
  let b = 0;
  for (const [m, d] of melody) {
    // a touch of rubato: the end of each phrase breathes
    pluck(ctx, out, hz(m), t0 + b * beat, 0.22, d >= 3 ? 2.4 : 1.5);
    b += d;
  }
  for (const [at, notes] of bass) for (const m of notes) pluck(ctx, out, hz(m), t0 + at * beat, 0.07, 3.2);
  return b;
}

/** "Silent Night" once from now; beat in seconds. The returned function fades it out and closes the context. */
export function playMusicBox(ctx: AudioContext, beat = 0.46): () => void {
  const { master, stop } = box(ctx, true);
  tune(ctx, master, ctx.currentTime + 0.25, beat, SILENT_NIGHT, BASS);
  return stop;
}

const CHORUS_BEATS = CHORUS.reduce((n, [, d]) => n + d, 0);
/** How long playJingleBox lasts, in seconds, with the last note's ring */
export const jingleSeconds = (beat = 0.36) => 0.25 + CHORUS_BEATS * beat * (1 + 1.06) + 2.4;

/** "Jingle Bells", slow and soft, twice through the chorus (about 50 s); the context stays open for the next round */
export function playJingleBox(ctx: AudioContext, beat = 0.36): () => void {
  const { master, stop } = box(ctx, false);
  const t0 = ctx.currentTime + 0.25;
  const once = tune(ctx, master, t0, beat, CHORUS, JINGLE_BASS);
  tune(ctx, master, t0 + once * beat, beat * 1.06, CHORUS, JINGLE_BASS);
  return stop;
}

/** A little sparkle: four notes up, like a music box being wound */
export function playChime(ctx: AudioContext): () => void {
  const { master, stop } = box(ctx, false);
  const t0 = ctx.currentTime + 0.05;
  [84, 88, 91, 96].forEach((m, i) => pluck(ctx, master, hz(m), t0 + i * 0.09, 0.16, 1.8));
  return stop;
}
