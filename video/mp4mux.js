// Minimal MP4 (ISO BMFF) muxer for one H.264 video track from WebCodecs (avc format).
// Constant frame rate; samples written in decode order; co64 offsets. No dependencies.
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
  const MATRIX = [...u32(0x10000), ...u32(0), ...u32(0), ...u32(0), ...u32(0x10000), ...u32(0), ...u32(0), ...u32(0), ...u32(0x40000000)];

  class Mp4Muxer {
    constructor({ width, height, fps }) {
      this.w = width; this.h = height; this.fps = fps; this.timescale = fps * 1000; this.dur = 1000;
      this.samples = []; this.chunks = []; this.size = 0; this.avcC = null;
    }
    add(chunk, meta) {
      if (meta && meta.decoderConfig && meta.decoderConfig.description && !this.avcC)
        this.avcC = new Uint8Array(meta.decoderConfig.description instanceof ArrayBuffer ? meta.decoderConfig.description
          : meta.decoderConfig.description.buffer.slice(meta.decoderConfig.description.byteOffset,
            meta.decoderConfig.description.byteOffset + meta.decoderConfig.description.byteLength));
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      this.samples.push({ size: data.length, key: chunk.type === "key" });
      this.chunks.push(data); this.size += data.length;
    }
    finish() {
      const n = this.samples.length, total = n * this.dur;
      const ftyp = box("ftyp", ...enc.encode("isom"), ...u32(512), ...enc.encode("isomiso2avc1mp41"));
      const mdatHeader = [...u32(1), ...enc.encode("mdat"), ...u64(16 + this.size)];
      const build = (dataStart) => {
      const avc1 = box("avc1", 0, 0, 0, 0, 0, 0, ...u16(1), ...u16(0), ...u16(0), ...u32(0), ...u32(0), ...u32(0),
        ...u16(this.w), ...u16(this.h), ...u32(0x480000), ...u32(0x480000), ...u32(0), ...u16(1),
        ...new Array(32).fill(0), ...u16(0x18), ...u16(0xffff), box("avcC", ...this.avcC));
      const stsd = full("stsd", 0, 0, ...u32(1), avc1);
      const stts = full("stts", 0, 0, ...u32(1), ...u32(n), ...u32(this.dur));
      const keys = []; this.samples.forEach((s, i) => { if (s.key) keys.push(i + 1); });
      const stss = full("stss", 0, 0, ...u32(keys.length), ...keys.flatMap(u32));
      const stsc = full("stsc", 0, 0, ...u32(1), ...u32(1), ...u32(n), ...u32(1));
      const stsz = full("stsz", 0, 0, ...u32(0), ...u32(n), ...this.samples.flatMap((s) => u32(s.size)));
      const co64 = full("co64", 0, 0, ...u32(1), ...u64(dataStart));
      const stbl = box("stbl", stsd, stts, stss, stsc, stsz, co64);
      const dinf = box("dinf", full("dref", 0, 0, ...u32(1), full("url ", 0, 1)));
      const minf = box("minf", full("vmhd", 0, 1, ...u16(0), ...u16(0), ...u16(0), ...u16(0)), dinf, stbl);
      const hdlr = full("hdlr", 0, 0, ...u32(0), ...enc.encode("vide"), ...u32(0), ...u32(0), ...u32(0), ...enc.encode("VideoHandler"), 0);
      const mdhd = full("mdhd", 0, 0, ...u32(0), ...u32(0), ...u32(this.timescale), ...u32(total), ...u16(0x55c4), ...u16(0));
      const mdia = box("mdia", mdhd, hdlr, minf);
      const tkhd = full("tkhd", 0, 3, ...u32(0), ...u32(0), ...u32(1), ...u32(0), ...u32(total), ...u32(0), ...u32(0),
        ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...MATRIX, ...u32(this.w << 16), ...u32(this.h << 16));
      const trak = box("trak", tkhd, mdia);
      const mvhd = full("mvhd", 0, 0, ...u32(0), ...u32(0), ...u32(this.timescale), ...u32(total), ...u32(0x10000), ...u16(0x100),
        ...u16(0), ...u32(0), ...u32(0), ...MATRIX, ...new Array(24).fill(0), ...u32(2));
      return box("moov", mvhd, trak);
      };
      const size = build(0).length;                       // moov first (faststart): its size doesn't depend on the offset
      const moov = build(ftyp.length + size + mdatHeader.length);
      return new Blob([new Uint8Array(ftyp), new Uint8Array(moov), new Uint8Array(mdatHeader), ...this.chunks], { type: "video/mp4" });
    }
  }
  window.Mp4Muxer = Mp4Muxer;
})();
