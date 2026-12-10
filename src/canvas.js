// Shared picture-drawing setup for game graphics (crash chart, hi-lo slider).
// Needs the "@napi-rs/canvas" package (npm install). If it's missing, `canvas` is null and games fall back to text.

import path from 'node:path';
import { fileURLToPath } from 'node:url';

export let canvas = null;
try {
  canvas = await import('@napi-rs/canvas');
  const fonts = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'fonts');
  canvas.GlobalFonts.registerFromPath(path.join(fonts, 'Inter-ExtraBold.otf'), 'CrashBold');
  canvas.GlobalFonts.registerFromPath(path.join(fonts, 'Inter-SemiBold.otf'), 'CrashSemi');
  canvas.GlobalFonts.registerFromPath(path.join(fonts, 'DejaVuSansMono.ttf'), 'CrashMono');
} catch (err) {
  canvas = null;
  console.warn('[graphics] Game pictures are off (run "npm install" to add @napi-rs/canvas):', err.message);
}

export const chartsAvailable = () => !!canvas;

export function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
