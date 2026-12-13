// A small animated-GIF encoder (no extra packages): turns RGBA frames from @napi-rs/canvas into one GIF.
// Used by !crash to send short "video" clips of the rocket climbing. Colours are matched to a 256-colour
// palette built from a sample frame, so the flat colours of the game pictures come out exactly.

/** Builds a palette from sample RGBA pixels: the 255 most common colours (5 bits per channel) + black. */
export function makePalette(rgba) {
  const counts = new Map();
  for (let i = 0; i < rgba.length; i += 4) {
    const k = ((rgba[i] >> 3) << 10) | ((rgba[i + 1] >> 3) << 5) | (rgba[i + 2] >> 3);
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  const top = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 255).map(([k]) => k);
  const pal = [[0, 0, 0], ...top.map((k) => [((k >> 10) & 31) * 8 + 4, ((k >> 5) & 31) * 8 + 4, (k & 31) * 8 + 4])];
  while (pal.length < 256) pal.push([0, 0, 0]);
  // nearest palette entry for every 15-bit colour
  const lut = new Uint8Array(32768);
  for (let k = 0; k < 32768; k++) {
    const r = ((k >> 10) & 31) * 8 + 4, g = ((k >> 5) & 31) * 8 + 4, b = (k & 31) * 8 + 4;
    let best = 0, bd = Infinity;
    for (let p = 0; p < 256; p++) {
      const dr = r - pal[p][0], dg = g - pal[p][1], db = b - pal[p][2];
      const d = dr * dr * 3 + dg * dg * 4 + db * db * 2;
      if (d < bd) { bd = d; best = p; }
    }
    lut[k] = best;
  }
  return { pal, lut };
}

function indexed(rgba, lut) {
  const out = new Uint8Array(rgba.length / 4);
  for (let i = 0, j = 0; i < rgba.length; i += 4, j++) out[j] = lut[((rgba[i] >> 3) << 10) | ((rgba[i + 1] >> 3) << 5) | (rgba[i + 2] >> 3)];
  return out;
}

/** GIF LZW compression of 8-bit indices, written as sub-blocks into `out`. */
function lzw(idx, out) {
  const minCode = 8, clear = 256, eoi = 257;
  let size = minCode + 1, next = 258;
  const dict = new Map();
  let buf = 0, bits = 0;
  const block = [];
  const flushBlock = () => { if (block.length) { out.push(block.length, ...block); block.length = 0; } };
  const emit = (code) => {
    buf |= code << bits; bits += size;
    while (bits >= 8) { block.push(buf & 255); buf >>>= 8; bits -= 8; if (block.length === 255) flushBlock(); }
  };
  out.push(minCode);
  emit(clear);
  let prefix = idx[0];
  for (let i = 1; i < idx.length; i++) {
    const c = idx[i];
    const key = (prefix << 8) | c;
    const hit = dict.get(key);
    if (hit !== undefined) { prefix = hit; continue; }
    emit(prefix);
    if (next < 4096) {
      dict.set(key, next++);
      if (next > (1 << size) && size < 12) size++;
    } else {
      emit(clear); dict.clear(); size = minCode + 1; next = 258;
    }
    prefix = c;
  }
  emit(prefix);
  emit(eoi);
  if (bits > 0) { block.push(buf & 255); }
  flushBlock();
  out.push(0);
}

/**
 * @param {number} w
 * @param {number} h
 * @param {Uint8ClampedArray[]} frames  RGBA pixels, one per frame
 * @param {number} delayMs              time each frame is shown
 * @param {{pal:number[][], lut:Uint8Array}} palette
 * @param {{x:number,y:number,w:number,h:number}|Array} [rect] only this part changes after the first frame (smaller
 *   file); or an array with one rect per frame (null = whole frame)
 * @returns {Buffer} a GIF that plays once (no loop)
 */
export function encodeGif(w, h, frames, delayMs, palette, rect = null) {
  const out = [];
  const str = (s) => { for (const ch of s) out.push(ch.charCodeAt(0)); };
  const u16 = (v) => out.push(v & 255, (v >> 8) & 255);
  str('GIF89a'); u16(w); u16(h);
  out.push(0xf7, 0, 0); // global colour table, 256 entries
  for (const [r, g, b] of palette.pal) out.push(r, g, b);
  const delay = Math.max(2, Math.round(delayMs / 10));
  frames.forEach((f, k) => {
    out.push(0x21, 0xf9, 4, 0x04, delay & 255, (delay >> 8) & 255, 0, 0); // graphic control (keep the previous frame)
    const r0 = Array.isArray(rect) ? rect[k] : rect;
    const rect_ = r0 && { x: Math.max(0, Math.floor(r0.x)), y: Math.max(0, Math.floor(r0.y)) };
    if (rect_) { rect_.w = Math.max(1, Math.min(w - rect_.x, Math.ceil(r0.w))); rect_.h = Math.max(1, Math.min(h - rect_.y, Math.ceil(r0.h))); }
    if (k === 0 || !rect_) {
      out.push(0x2c); u16(0); u16(0); u16(w); u16(h); out.push(0);       // whole frame
      lzw(indexed(f, palette.lut), out);
    } else {
      const R = rect_;
      out.push(0x2c); u16(R.x); u16(R.y); u16(R.w); u16(R.h); out.push(0); // just the part that moves
      const part = new Uint8ClampedArray(R.w * R.h * 4);
      for (let y = 0; y < R.h; y++) part.set(f.subarray(((R.y + y) * w + R.x) * 4, ((R.y + y) * w + R.x + R.w) * 4), y * R.w * 4);
      lzw(indexed(part, palette.lut), out);
    }
  });
  out.push(0x3b);
  return Buffer.from(out);
}
