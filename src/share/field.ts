/**
 * The card background for an export.
 *
 * The live background is a WebGL canvas (ui/shader/Field.tsx). html-to-image can only copy a
 * canvas through toDataURL, which is unreliable for WebGL (blank without preserveDrawingBuffer,
 * mid-transition colours, the live canvas has the screen's size and aspect, not 9:16).
 * So the export renders ONE frame of the same shader into its own throwaway WebGL canvas at
 * exactly 1080x1920, with the card's final palette, mask and strength (no pointer stir, no beat
 * pulse), copies it into the 2D output canvas and releases the context. The card's DOM is
 * captured separately with a transparent background and drawn on top.
 *
 * If WebGL is unavailable, fails, or reads back pure black, the same radial-gradient fallback
 * the live Field uses is painted with the 2D API instead. A solid skin background is always
 * painted first, so the PNG never has a blank or transparent background.
 */
import { MODE_INDEX, compile, hexRgb } from '../ui/shader/Field';
import type { FieldMode } from '../ui/skins';

export interface FieldSnapshot {
  mode: FieldMode;
  bg: string;
  stops: [string, string, string];
  /** [centre y, half height] in 0-1 card units. */
  mask: [number, number];
  strength: number;
  pitch: number;
  seed: number;
  /** Shader time in seconds (fixed, so an export is repeatable). */
  time: number;
  /** Logical card width the pitch is measured against (360). */
  logicalWidth: number;
}

export type BackgroundSource = 'webgl' | 'gradient';

export function paintBackground(ctx: CanvasRenderingContext2D, w: number, h: number, spec: FieldSnapshot): BackgroundSource {
  ctx.fillStyle = spec.bg;
  ctx.fillRect(0, 0, w, h);
  if (drawShader(ctx, w, h, spec)) return 'webgl';
  paintGradient(ctx, w, h, spec);
  return 'gradient';
}

function drawShader(ctx: CanvasRenderingContext2D, w: number, h: number, spec: FieldSnapshot): boolean {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  let gl: WebGLRenderingContext | null = null;
  try {
    gl = canvas.getContext('webgl', { antialias: false, preserveDrawingBuffer: true, alpha: false, depth: false, stencil: false });
    if (!gl) return false;
    const built = compile(gl);
    if (!built) return false;
    const { prog, loc } = built;
    gl.useProgram(prog);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const aPos = gl.getAttribLocation(prog, 'aPos');
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

    gl.viewport(0, 0, w, h);
    gl.uniform2f(loc('uRes'), w, h);
    gl.uniform1f(loc('uPx'), w / spec.logicalWidth);
    gl.uniform1f(loc('uTime'), spec.time);
    gl.uniform1f(loc('uPulse'), 0);
    gl.uniform1f(loc('uMode'), MODE_INDEX[spec.mode]);
    gl.uniform1f(loc('uPitch'), spec.pitch);
    gl.uniform1f(loc('uStrength'), spec.strength);
    gl.uniform1f(loc('uSeed'), spec.seed);
    gl.uniform3fv(loc('uC1'), hexRgb(spec.stops[0]));
    gl.uniform3fv(loc('uC2'), hexRgb(spec.stops[1]));
    gl.uniform3fv(loc('uC3'), hexRgb(spec.stops[2]));
    gl.uniform3fv(loc('uBg'), hexRgb(spec.bg));
    gl.uniform2fv(loc('uMask'), spec.mask);
    gl.uniform3f(loc('uMouse'), 0.5, 0.5, 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    if (gl.isContextLost() || gl.getError() !== gl.NO_ERROR) return false;
    if (!looksRendered(gl, w, h)) return false;
    ctx.drawImage(canvas, 0, 0, w, h);
    return true;
  } catch {
    return false;
  } finally {
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
    // frees the backing store right away (iOS counts canvas memory until GC)
    canvas.width = 0;
    canvas.height = 0;
  }
}

/** A failed draw reads back as pure black; no skin's field is pure black everywhere. */
function looksRendered(gl: WebGLRenderingContext, w: number, h: number): boolean {
  const px = new Uint8Array(4);
  for (let gy = 1; gy <= 5; gy++) {
    for (let gx = 1; gx <= 5; gx++) {
      gl.readPixels(Math.floor((gx / 6) * w), Math.floor((gy / 6) * h), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      if (px[0]! > 0 || px[1]! > 0 || px[2]! > 0) return true;
    }
  }
  return false;
}

function rgba(hex: string, a: number): string {
  const [r, g, b] = hexRgb(hex);
  return `rgba(${Math.round(r * 255)},${Math.round(g * 255)},${Math.round(b * 255)},${a})`;
}

/** Elliptical radial gradient, like CSS `radial-gradient(rx ry at cx cy, ...)`. */
function ellipse(ctx: CanvasRenderingContext2D, w: number, h: number, cx: number, cy: number, rx: number, ry: number, stops: [number, string][]) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(rx, ry);
  const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  for (const [o, c] of stops) g.addColorStop(o, c);
  ctx.fillStyle = g;
  ctx.fillRect(-cx / rx, -cy / ry, w / rx, h / ry);
  ctx.restore();
}

/**
 * Same look as Field's CSS fallback:
 * radial-gradient(80% 40% at 50% y, b 0%, a 40%, transparent 75%),
 * radial-gradient(60% 30% at 30% y+10%, c 0%, transparent 70%), bg
 */
function paintGradient(ctx: CanvasRenderingContext2D, w: number, h: number, spec: FieldSnapshot) {
  const [a, b, c] = spec.stops;
  const y = spec.mask[0];
  ctx.fillStyle = spec.bg;
  ctx.fillRect(0, 0, w, h);
  ellipse(ctx, w, h, 0.3 * w, (y + 0.1) * h, 0.6 * w, 0.3 * h, [
    [0, rgba(c, 1)],
    [0.7, rgba(c, 0)],
  ]);
  ellipse(ctx, w, h, 0.5 * w, y * h, 0.8 * w, 0.4 * h, [
    [0, rgba(b, 1)],
    [0.4, rgba(a, 1)],
    [0.75, rgba(a, 0)],
  ]);
}
