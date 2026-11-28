// Minimal MP4 (ISO BMFF) muxer: one H.264 video track (WebCodecs, avc format) and an optional AAC-LC audio track.
// Constant frame rate; samples in decode order; chunks interleaved per second; co64 offsets; moov first. No dependencies.
(function () {
  const enc = new TextEncoder();
  function u32(n) { return [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]; }
  function u16(n) { return [(n >>> 8) & 255, n & 255]; }
  function u64(n) { const hi = Math.floor(n / 2 ** 32), lo = n >>> 0; return [...u32(hi), ...u32(lo)]; }
  function box(type, ...parts) {
    const body = parts.flat(Infinity);
    return [...u32(8 + body.length), ...enc.encode(type), ...body];
  }
  function full(type, version, flags, ...parts) { return box(type, version, (flags >> 16) & 255, (flags >> 8) & 255, flags & 255, ...parts); }
  function desc(tag, body) { return [tag, body.length, ...body]; }   // MPEG-4 descriptor (ours are all < 128 bytes)
  const bytes = (d) => d instanceof ArrayBuffer ? new Uint8Array(d.slice(0)) : new Uint8Array(d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength));
  const MATRIX = [...u32(0x10000), ...u32(0), ...u32(0), ...u32(0), ...u32(0x10000), ...u32(0), ...u32(0), ...u32(0), ...u32(0x40000000)];
  const AAC_FRAME = 1024;

  class Mp4Muxer {
    constructor({ width, height, fps, audio = null }) {      // audio: { sampleRate, channels, bitrate }
      this.w = width; this.h = height; this.fps = fps; this.ts = fps * 1000;   // movie timescale; one frame = 1000 ticks
      this.v = { samples: [], data: [], cfg: null, time: (i) => i / fps };
      this.a = audio ? { samples: [], data: [], cfg: null, sr: audio.sampleRate, ch: audio.channels, br: audio.bitrate || 192000,
                         time: (j) => j * AAC_FRAME / audio.sampleRate } : null;
    }
    add(chunk, meta) {                                       // a video chunk from VideoEncoder
      if (meta && meta.decoderConfig && meta.decoderConfig.description && !this.v.cfg) this.v.cfg = bytes(meta.decoderConfig.description);
      const d = new Uint8Array(chunk.byteLength); chunk.copyTo(d);
      this.v.samples.push({ size: d.length, key: chunk.type === "key" }); this.v.data.push(d);
    }
    addAudio(chunk, meta) {                                  // an AAC chunk from AudioEncoder (raw "aac" format)
      if (meta && meta.decoderConfig && meta.decoderConfig.description && !this.a.cfg) this.a.cfg = bytes(meta.decoderConfig.description);
      const d = new Uint8Array(chunk.byteLength); chunk.copyTo(d);
      this.a.samples.push({ size: d.length }); this.a.data.push(d);
    }
    finish() {
      const tracks = [this.v]; if (this.a && this.a.samples.length) tracks.push(this.a);
      // chunks: one per track per second of media, video first within each second
      const order = [], pos = tracks.map(() => 0);
      for (let w = 1; pos.some((p, k) => p < tracks[k].samples.length); w++) {
        tracks.forEach((tr, k) => {
          const first = pos[k];
          while (pos[k] < tr.samples.length && tr.time(pos[k]) < w) pos[k]++;
          if (pos[k] > first) {
            let size = 0; for (let i = first; i < pos[k]; i++) size += tr.samples[i].size;
            order.push({ k, first, count: pos[k] - first, size });
          }
        });
      }
      const dataSize = order.reduce((s, o) => s + o.size, 0);
      const ftyp = box("ftyp", ...enc.encode("isom"), ...u32(512), ...enc.encode("isomiso2avc1mp41"));
      const mdatHeader = [...u32(1), ...enc.encode("mdat"), ...u64(16 + dataSize)];
      const vn = this.v.samples.length, vTotal = vn * 1000;
      const an = this.a ? this.a.samples.length : 0, aMedia = an * AAC_FRAME;
      const aMovie = this.a ? Math.round(aMedia / this.a.sr * this.ts) : 0;
      const stsc = (chunks) => {                            // runs of equal samples-per-chunk
        const rows = []; chunks.forEach((o, i) => { if (!rows.length || rows[rows.length - 1][1] !== o.count) rows.push([i + 1, o.count]); });
        return full("stsc", 0, 0, ...u32(rows.length), ...rows.flatMap(([f, c]) => [...u32(f), ...u32(c), ...u32(1)]));
      };
      const build = (dataStart) => {
        let off = dataStart; order.forEach((o) => { o.offset = off; off += o.size; });
        const mine = (k) => order.filter((o) => o.k === k);
        const dinf = box("dinf", full("dref", 0, 0, ...u32(1), full("url ", 0, 1)));
        // video
        const vc = mine(0);
        const avc1 = box("avc1", 0, 0, 0, 0, 0, 0, ...u16(1), ...u16(0), ...u16(0), ...u32(0), ...u32(0), ...u32(0),
          ...u16(this.w), ...u16(this.h), ...u32(0x480000), ...u32(0x480000), ...u32(0), ...u16(1),
          ...new Array(32).fill(0), ...u16(0x18), ...u16(0xffff), box("avcC", ...this.v.cfg));
        const keys = []; this.v.samples.forEach((s, i) => { if (s.key) keys.push(i + 1); });
        const vstbl = box("stbl", full("stsd", 0, 0, ...u32(1), avc1), full("stts", 0, 0, ...u32(1), ...u32(vn), ...u32(1000)),
          full("stss", 0, 0, ...u32(keys.length), ...keys.flatMap(u32)), stsc(vc),
          full("stsz", 0, 0, ...u32(0), ...u32(vn), ...this.v.samples.flatMap((s) => u32(s.size))),
          full("co64", 0, 0, ...u32(vc.length), ...vc.flatMap((o) => u64(o.offset))));
        const vtrak = box("trak",
          full("tkhd", 0, 3, ...u32(0), ...u32(0), ...u32(1), ...u32(0), ...u32(vTotal), ...u32(0), ...u32(0),
            ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...MATRIX, ...u32(this.w * 65536), ...u32(this.h * 65536)),
          box("mdia", full("mdhd", 0, 0, ...u32(0), ...u32(0), ...u32(this.ts), ...u32(vTotal), ...u16(0x55c4), ...u16(0)),
            full("hdlr", 0, 0, ...u32(0), ...enc.encode("vide"), ...u32(0), ...u32(0), ...u32(0), ...enc.encode("VideoHandler"), 0),
            box("minf", full("vmhd", 0, 1, ...u16(0), ...u16(0), ...u16(0), ...u16(0)), dinf, vstbl)));
        const traks = [vtrak];
        if (tracks.length > 1) {                             // audio
          const A = this.a, ac = mine(1);
          const esds = full("esds", 0, 0, ...desc(0x03, [...u16(2), 0,
            ...desc(0x04, [0x40, 0x15, 0, 0, 0, ...u32(A.br), ...u32(A.br), ...desc(0x05, [...A.cfg])]),
            ...desc(0x06, [0x02])]));
          const mp4a = box("mp4a", 0, 0, 0, 0, 0, 0, ...u16(1), ...u32(0), ...u32(0), ...u16(A.ch), ...u16(16), ...u16(0), ...u16(0),
            ...u32(A.sr * 65536), esds);
          const astbl = box("stbl", full("stsd", 0, 0, ...u32(1), mp4a), full("stts", 0, 0, ...u32(1), ...u32(an), ...u32(AAC_FRAME)), stsc(ac),
            full("stsz", 0, 0, ...u32(0), ...u32(an), ...A.samples.flatMap((s) => u32(s.size))),
            full("co64", 0, 0, ...u32(ac.length), ...ac.flatMap((o) => u64(o.offset))));
          traks.push(box("trak",
            full("tkhd", 0, 3, ...u32(0), ...u32(0), ...u32(2), ...u32(0), ...u32(aMovie), ...u32(0), ...u32(0),
              ...u16(0), ...u16(1), ...u16(0x0100), ...u16(0), ...MATRIX, ...u32(0), ...u32(0)),
            box("mdia", full("mdhd", 0, 0, ...u32(0), ...u32(0), ...u32(A.sr), ...u32(aMedia), ...u16(0x55c4), ...u16(0)),
              full("hdlr", 0, 0, ...u32(0), ...enc.encode("soun"), ...u32(0), ...u32(0), ...u32(0), ...enc.encode("SoundHandler"), 0),
              box("minf", full("smhd", 0, 0, ...u16(0), ...u16(0)), dinf, astbl))));
        }
        const mvhd = full("mvhd", 0, 0, ...u32(0), ...u32(0), ...u32(this.ts), ...u32(Math.max(vTotal, aMovie)), ...u32(0x10000), ...u16(0x100),
          ...u16(0), ...u32(0), ...u32(0), ...MATRIX, ...new Array(24).fill(0), ...u32(traks.length + 1));
        return box("moov", mvhd, ...traks);
      };
      const size = build(0).length;                         // moov first (faststart): its size doesn't depend on the offsets
      const moov = build(ftyp.length + size + mdatHeader.length);
      const parts = [new Uint8Array(ftyp), new Uint8Array(moov), new Uint8Array(mdatHeader)];
      order.forEach((o) => { const tr = tracks[o.k]; for (let i = o.first; i < o.first + o.count; i++) parts.push(tr.data[i]); });
      return new Blob(parts, { type: "video/mp4" });
    }
  }
  window.Mp4Muxer = Mp4Muxer;
})();
