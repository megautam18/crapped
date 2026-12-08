/**
 * Animated generative background, one WebGL1 fragment shader with four looks:
 *  - halftone: a flowing noise field printed as a rotated dot screen on paper
 *  - orbit:    concentric light-streak rings around a glowing core, with twinkling particles
 *  - glow:     a soft gradient bloom on paper with a faint column grid (Swiss)
 *  - mist:     dusk fog with a burning horizon band, drifting clouds, sparks and film grain
 * Colours, mask band and strength ease toward their targets, so card changes morph smoothly.
 * Falls back to a CSS gradient when WebGL is unavailable.
 *
 * Cost control (low-end phones): live frames are capped at 30 fps and stop while off-screen,
 * hidden or paused; phones render at most 1.5x DPR; halftone computes its noise once per dot
 * cell; preview tiles use FieldStill (one painted frame, no live context).
 */
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import type { FieldMode } from '../skins';

export interface FieldProps {
  mode: FieldMode;
  bg: string;
  stops: [string, string, string];
  /** [centre y, half height] in 0-1 units, y down. */
  mask: [number, number];
  strength: number;
  /** Logical px between dots (halftone). */
  pitch: number;
  /** Logical width the pitch is measured against (card = 360). */
  logicalWidth?: number;
  /** Beat pulse 0-1, read every frame. */
  pulse?: () => number;
  paused?: boolean;
  seed?: number;
  className?: string;
  /** React to the pointer (default true). */
  interactive?: boolean;
}

const VERT = `attribute vec2 aPos; void main(){ gl_Position = vec4(aPos, 0.0, 1.0); }`;

/** Uniforms and helpers shared by the main pass and the halftone cell pre-pass. */
const COMMON = `
precision highp float;
uniform vec2 uRes;
uniform float uPx, uTime, uPulse, uMode, uPitch, uStrength, uSeed;
uniform vec3 uC1, uC2, uC3, uBg;
uniform vec2 uMask;
uniform vec3 uMouse; // x, y (0-1, y down), strength 0-1
uniform vec4 uCellGrid; // halftone cell texture: index of the first cell (xy), cells across/down (zw)

vec3 permute(vec3 x){ return mod(((x*34.0)+1.0)*x, 289.0); }
float snoise(vec2 v){
  const vec4 C = vec4(0.211324865405187, 0.366025403784439, -0.577350269189626, 0.024390243902439);
  vec2 i = floor(v + dot(v, C.yy));
  vec2 x0 = v - i + dot(i, C.xx);
  vec2 i1 = (x0.x > x0.y) ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
  vec4 x12 = x0.xyxy + C.xxzz;
  x12.xy -= i1;
  i = mod(i, 289.0);
  vec3 p = permute(permute(i.y + vec3(0.0, i1.y, 1.0)) + i.x + vec3(0.0, i1.x, 1.0));
  vec3 m = max(0.5 - vec3(dot(x0,x0), dot(x12.xy,x12.xy), dot(x12.zw,x12.zw)), 0.0);
  m = m*m; m = m*m;
  vec3 x = 2.0 * fract(p * C.www) - 1.0;
  vec3 h = abs(x) - 0.5;
  vec3 ox = floor(x + 0.5);
  vec3 a0 = x - ox;
  m *= 1.79284291400159 - 0.85373472095314 * (a0*a0 + h*h);
  vec3 g;
  g.x = a0.x * x0.x + h.x * x0.y;
  g.yz = a0.yz * x12.xz + h.yz * x12.yw;
  return 130.0 * dot(m, g);
}
float fbm(vec2 p){
  float s = 0.0; float a = 0.5;
  for (int i = 0; i < 4; i++){ s += a * snoise(p); p = p * 2.03 + 11.7; a *= 0.5; }
  return s;
}
float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }

float field(vec2 uv){
  vec2 p = vec2(uv.x * uRes.x / uRes.y, uv.y) * 2.1 + uSeed;
  float t = uTime * 0.07;
  vec2 q = vec2(fbm(p + vec2(0.0, t)), fbm(p + vec2(5.2, 1.3) - t));
  float f = fbm(p + 1.7 * q + vec2(t * 0.6, -t * 0.8));
  return clamp(f * 0.8 + 0.5, 0.0, 1.0);
}
vec3 ramp(float f){ return f < 0.5 ? mix(uC1, uC2, f * 2.0) : mix(uC2, uC3, (f - 0.5) * 2.0); }
float near(vec2 uv, float r){
  vec2 d = (uv - uMouse.xy) * vec2(uRes.x / uRes.y, 1.0);
  return exp(-dot(d, d) / (r * r)) * uMouse.z;
}
vec2 push(vec2 uv){
  vec2 d = (uv - uMouse.xy) * vec2(uRes.x / uRes.y, 1.0);
  float k = exp(-dot(d, d) / 0.02) * uMouse.z;
  return uv + normalize(d + 1e-5) * 0.06 * k;
}
float bandMask(float y){ return 1.0 - smoothstep(0.3, 1.0, abs(y - uMask.x) / uMask.y); }

`;

const FRAG =
  COMMON +
  `
#ifdef CELLS
uniform mediump sampler2D uCells;
uniform float uCellsOn;
#endif

// One dot per cell of a rotated grid. The noise value is the same for every pixel of a cell,
// so the live view computes it once per cell in a small pre-pass (CELL_FRAG) and reads it here;
// without that texture (card export, or no framebuffer support) it is computed inline.
vec3 halftone(vec2 fc){
  float pitch = max(3.0, uPitch * uPx);
  float s = sin(0.42); float c = cos(0.42);
  vec2 g = vec2(c * fc.x - s * fc.y, s * fc.x + c * fc.y);
  vec2 idx = floor(g / pitch);
  vec2 cell = (idx + 0.5) * pitch;
  vec2 local = g - cell;
  vec2 ctr = vec2(c * cell.x + s * cell.y, -s * cell.x + c * cell.y);
  vec2 cuv = ctr / uRes;
  float f;
#ifdef CELLS
  if (uCellsOn > 0.5) {
    vec4 t = texture2D(uCells, (idx - uCellGrid.xy + 0.5) / uCellGrid.zw);
    f = t.r + t.g / 255.0;
  } else {
    f = field(push(cuv));
  }
#else
  f = field(push(cuv));
#endif
  float edge = smoothstep(0.14, 0.24, cuv.y);
  float v = clamp(pow(f, 1.25) * bandMask(cuv.y) * edge * uStrength * (1.0 + 0.22 * uPulse) + near(cuv, 0.16) * 0.55 * f * edge, 0.0, 1.0);
  float r = 0.5 * pitch * sqrt(v) * 1.18;
  float a = clamp(r - length(local) + 0.5, 0.0, 1.0);
  vec3 col = mix(uBg, ramp(f), a);
  return col * (1.0 - (hash(fc) - 0.5) * 0.05);
}

vec3 orbit(vec2 fc, vec2 uv){
  vec2 p = push(uv) - vec2(0.5, uMask.x);
  p.x *= uRes.x / uRes.y;
  vec2 e = vec2(p.x, p.y * 3.2);
  float r = length(e);
  float th = atan(e.y, e.x);
  float spin = uTime * 0.12;
  float rings = pow(0.5 + 0.5 * sin(r * 230.0 + snoise(vec2(th * 2.0, r * 6.0)) * 4.0), 5.0);
  float streak = smoothstep(0.05, 0.85, snoise(vec2((th + spin / (r + 0.2)) * 12.0, r * 48.0)) * 0.5 + 0.5);
  float disc = smoothstep(0.035, 0.1, r) * (1.0 - smoothstep(0.32, 1.05, r));
  disc *= (p.y > 0.0) ? 1.0 : 0.6;
  float k = clamp((r - 0.04) / 0.62, 0.0, 1.0);
  vec3 col = k < 0.3 ? mix(uC1, uC2, k / 0.3) : mix(uC2, uC3, (k - 0.3) / 0.7);
  float bright = rings * streak * disc * (1.0 + 0.6 * uPulse) * uStrength;
  float glow = exp(-r * 8.0) * (0.75 + 0.5 * uPulse) * uStrength;
  vec2 sc = floor(fc / (uPx * 2.6));
  float h = hash(sc);
  float h2 = hash(sc + 7.31);
  vec2 cp = vec2(p.x * 1.3, (p.y + 0.16) * 1.5);
  float canopy = (1.0 - smoothstep(0.05, 0.3, length(cp))) * step(p.y, 0.02);
  float tw = step(0.975, h) * (0.45 + 0.55 * sin(uTime * 2.2 + h2 * 40.0)) * canopy * uStrength;
  vec2 dc = floor(fc / (uPx * 4.0));
  float dust = step(0.997, hash(dc)) * 0.35;
  float hot = near(uv, 0.12);
  bright *= 1.0 + 2.5 * hot;
  vec3 outc = uBg + uC2 * hot * 0.08 + col * bright * 1.5 + uC1 * glow + ramp(h2) * max(tw, 0.0) * 1.3 + vec3(dust) * 0.4;
  float vig = 1.0 - smoothstep(0.55, 1.15, length((uv - 0.5) * vec2(1.0, 0.8)));
  return outc * (0.75 + 0.25 * vig);
}

vec3 mist(vec2 fc, vec2 uv){
  float y = uv.y;
  vec3 fog = mix(uC1, uBg, smoothstep(0.0, 1.0, y));
  float n = fbm(vec2(uv.x * 2.4 + uTime * 0.02, y * 3.0 - uTime * 0.025));
  float dx = (uv.x - uMouse.x) * uRes.x / uRes.y;
  float by = uMask.x + n * 0.05;
  by += (uMouse.y - by) * 0.45 * exp(-dx * dx / 0.03) * uMouse.z;
  float d = y - by;
  float band = exp(-pow(d / (0.06 + 0.025 * uPulse), 2.0));
  float flick = 0.5 + 0.5 * fbm(vec2(uv.x * 7.0 - uTime * 0.12, y * 12.0));
  vec3 col = fog * (0.85 + 0.25 * n);
  col += uC2 * band * flick * 1.4 * uStrength;
  col += uC3 * pow(band, 5.0) * 0.7 * uStrength;
  col += uC2 * exp(-abs(d) * 5.0) * 0.18 * uStrength;
  float cloud = smoothstep(0.0, 0.2, d) * (0.45 + 0.55 * fbm(vec2(uv.x * 3.0 + uTime * 0.015, y * 5.0 + 3.0)));
  col = mix(col, uBg * 0.8, clamp(cloud * 0.85, 0.0, 1.0));
  vec2 sc = floor(fc / (uPx * 2.2));
  float h = hash(sc);
  col += uC3 * step(0.993, h) * exp(-abs(d + 0.04) * 10.0) * (0.5 + 0.5 * sin(uTime * 3.5 + h * 60.0)) * uStrength;
  col += uC3 * near(uv, 0.09) * 0.35;
  col += (hash(fc + fract(uTime * 0.37) * 91.0) - 0.5) * 0.07;
  return col;
}

// A soft gradient bloom blended over the paper (works on white and black), with a faint
// 4-column grid and fine grain: Swiss poster style.
vec3 bloom(vec2 fc, vec2 uv){
  float asp = uRes.x / uRes.y;
  vec2 c = vec2(0.5 + 0.08 * sin(uTime * 0.11), uMask.x);
  c += (uMouse.xy - c) * 0.25 * uMouse.z;
  vec2 p = (uv - c) * vec2(asp * 0.55, 1.0);
  float r = length(p) + 0.025 * snoise(uv * 1.3 + vec2(uTime * 0.04, 0.0));
  float w = uMask.y * 0.85 * (1.0 + 0.05 * uPulse);
  float a = exp(-r * r / (w * w)) * uStrength;
  a *= smoothstep(0.07, 0.17, uv.y); // the header strip stays clean paper
  vec3 col = mix(uBg, ramp(0.8 * a), smoothstep(0.0, 0.85, a));
  float lum = dot(uBg, vec3(0.299, 0.587, 0.114));
  vec3 lineCol = vec3(step(lum, 0.5));
  float gx = abs(fract(uv.x * 4.0 + 0.5) - 0.5) * uRes.x / 4.0;
  float line = (1.0 - smoothstep(0.0, uPx, gx)) * step(0.06, uv.x) * step(uv.x, 0.94);
  col = mix(col, lineCol, line * 0.07);
  col += (hash(fc + fract(uTime * 0.21) * 57.0) - 0.5) * 0.035;
  return col;
}

void main(){
  vec2 fc = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y);
  vec2 uv = fc / uRes;
  vec3 col;
  if (uMode < 0.5) col = halftone(fc);
  else if (uMode < 1.5) col = orbit(fc, uv);
  else if (uMode < 2.5) col = bloom(fc, uv);
  else col = mist(fc, uv);
  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

/**
 * Halftone pre-pass: one fragment per dot cell. Texel (i, j) holds the noise field at the centre
 * of cell (i, j) + uCellGrid.xy, packed into two 8-bit channels (16-bit precision).
 */
const CELL_FRAG =
  COMMON +
  `
void main(){
  float pitch = max(3.0, uPitch * uPx);
  float s = sin(0.42); float c = cos(0.42);
  vec2 cell = (floor(gl_FragCoord.xy) + uCellGrid.xy + 0.5) * pitch;
  vec2 ctr = vec2(c * cell.x + s * cell.y, -s * cell.x + c * cell.y);
  float v = field(push(ctr / uRes)) * 255.0;
  float hi = floor(v);
  gl_FragColor = vec4(hi / 255.0, fract(v), 0.0, 1.0);
}
`;

export const MODE_INDEX: Record<FieldMode, number> = { halftone: 0, orbit: 1, glow: 2, mist: 3 };

export function hexRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.replace(/./g, (c) => c + c) : h, 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

/** Live frames are capped at 30 fps (the field moves slowly; this halves GPU work on 60-120 Hz screens). */
const MIN_FRAME_MS = 1000 / 30 - 2;

function program(gl: WebGLRenderingContext, frag: string): WebGLProgram | null {
  const sh = (type: number, src: string) => {
    const s = gl.createShader(type);
    if (!s) return null;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    return gl.getShaderParameter(s, gl.COMPILE_STATUS) ? s : null;
  };
  const vs = sh(gl.VERTEX_SHADER, VERT);
  const fs = sh(gl.FRAGMENT_SHADER, frag);
  const prog = gl.createProgram();
  if (!vs || !fs || !prog) return null;
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  // same attribute slot in every program, so one vertex setup serves both passes
  gl.bindAttribLocation(prog, 0, 'aPos');
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;
  return prog;
}

/**
 * The single-pass field program (also used by the card export in src/share/field.ts).
 * `cells: true` adds the halftone cell-texture path used by the live renderer.
 */
export function compile(gl: WebGLRenderingContext, opts: { cells?: boolean } = {}): { prog: WebGLProgram; loc: (n: string) => WebGLUniformLocation | null } | null {
  const prog = program(gl, `${opts.cells ? '#define CELLS\n' : ''}${FRAG}`);
  return prog ? { prog, loc: (n) => gl.getUniformLocation(prog, n) } : null;
}

/** Everything one frame of the field needs. Colours are 0-1 RGB. */
export interface FieldFrame {
  width: number;
  height: number;
  logicalWidth: number;
  mode: FieldMode;
  time: number;
  pulse: number;
  pitch: number;
  strength: number;
  seed: number;
  c1: number[];
  c2: number[];
  c3: number[];
  bg: number[];
  mask: number[];
  /** x, y (0-1, y down), strength 0-1 */
  mouse: readonly [number, number, number];
}

const UNIFORMS = ['uRes', 'uPx', 'uTime', 'uPulse', 'uMode', 'uPitch', 'uStrength', 'uSeed', 'uC1', 'uC2', 'uC3', 'uBg', 'uMask', 'uMouse', 'uCellGrid', 'uCells', 'uCellsOn'] as const;
type Locs = Record<(typeof UNIFORMS)[number], WebGLUniformLocation | null>;

/**
 * Sets up a context to draw the field. Halftone draws in two passes: the noise field once per dot
 * cell into a small texture (a few thousand texels instead of one 12-octave field per pixel),
 * then the dots read it. Returns null when the shader can't be built.
 */
function createRenderer(gl: WebGLRenderingContext): ((f: FieldFrame) => void) | null {
  const main = compile(gl, { cells: true });
  if (!main) return null;
  const cellProg = program(gl, CELL_FRAG);
  const locs = (prog: WebGLProgram) => Object.fromEntries(UNIFORMS.map((n) => [n, gl.getUniformLocation(prog, n)])) as Locs;
  const mu = locs(main.prog);
  const cu = cellProg ? locs(cellProg) : null;

  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

  // The cell texture stays bound to unit 0 (1x1 until halftone needs it), so no draw ever
  // samples an empty unit.
  const tex = gl.createTexture();
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  const fbo = cellProg ? gl.createFramebuffer() : null;
  const maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
  let cellsOk = !!(cellProg && cu && fbo);
  let texW = 1;
  let texH = 1;
  gl.useProgram(main.prog);
  gl.uniform1i(mu.uCells, 0);

  const ensureCells = (nx: number, ny: number): boolean => {
    if (!cellsOk || nx > maxTex || ny > maxTex) return false;
    if (nx === texW && ny === texH) return true;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, nx, ny, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    if (!ok) {
      cellsOk = false;
      return false;
    }
    texW = nx;
    texH = ny;
    return true;
  };

  const shared = (u: Locs, f: FieldFrame, px: number) => {
    gl.uniform2f(u.uRes, f.width, f.height);
    gl.uniform1f(u.uPx, px);
    gl.uniform1f(u.uTime, f.time);
    gl.uniform1f(u.uPitch, f.pitch);
    gl.uniform1f(u.uSeed, f.seed);
    gl.uniform3f(u.uMouse, f.mouse[0], f.mouse[1], f.mouse[2]);
  };

  return (f) => {
    const W = f.width;
    const H = f.height;
    const px = W / f.logicalWidth;
    let grid: [number, number, number, number] | null = null;
    if (f.mode === 'halftone' && cellProg && cu) {
      // the rotated grid's cells that touch the canvas, padded by one on each side
      const pitch = Math.max(3, f.pitch * px);
      const s = Math.sin(0.42);
      const c = Math.cos(0.42);
      const x0 = Math.floor((-s * H) / pitch) - 1;
      const y0 = -1;
      const nx = Math.floor((c * W) / pitch) + 2 - x0;
      const ny = Math.floor((s * W + c * H) / pitch) + 2 - y0;
      if (ensureCells(nx, ny)) {
        gl.bindTexture(gl.TEXTURE_2D, null);
        gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
        gl.viewport(0, 0, nx, ny);
        gl.useProgram(cellProg);
        shared(cu, f, px);
        gl.uniform4f(cu.uCellGrid, x0, y0, nx, ny);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.bindTexture(gl.TEXTURE_2D, tex);
        grid = [x0, y0, nx, ny];
      }
    }
    gl.viewport(0, 0, W, H);
    gl.useProgram(main.prog);
    shared(mu, f, px);
    gl.uniform1f(mu.uPulse, f.pulse);
    gl.uniform1f(mu.uMode, MODE_INDEX[f.mode]);
    gl.uniform1f(mu.uStrength, f.strength);
    gl.uniform3fv(mu.uC1, f.c1);
    gl.uniform3fv(mu.uC2, f.c2);
    gl.uniform3fv(mu.uC3, f.c3);
    gl.uniform3fv(mu.uBg, f.bg);
    gl.uniform2fv(mu.uMask, f.mask);
    gl.uniform1f(mu.uCellsOn, grid ? 1 : 0);
    if (grid) gl.uniform4f(mu.uCellGrid, ...grid);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  };
}

/** The CSS stand-in when WebGL is unavailable or lost. */
function fallbackStyle({ stops, mask, bg }: { stops: [string, string, string]; mask: [number, number]; bg: string }): CSSProperties {
  const [a, b, c] = stops;
  return {
    background: `radial-gradient(80% 40% at 50% ${mask[0] * 100}%, ${b} 0%, ${a} 40%, transparent 75%), radial-gradient(60% 30% at 30% ${mask[0] * 100 + 10}%, ${c} 0%, transparent 70%), ${bg}`,
  };
}

const media = (q: string) => (typeof window !== 'undefined' && window.matchMedia?.(q).matches) || false;

interface Live {
  c1: number[];
  c2: number[];
  c3: number[];
  bg: number[];
  mask: number[];
  strength: number;
}

/**
 * The live, animated field. Draws at most 30 fps, and not at all while it is off-screen, the
 * tab is hidden, or the story is paused (once colours have finished easing).
 */
export function Field(props: FieldProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const propsRef = useRef(props);
  propsRef.current = props;
  const wakeRef = useRef<(() => void) | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    // No preserveDrawingBuffer: the card export renders its own frame (src/share/field.ts).
    const gl = canvas.getContext('webgl', { antialias: false, alpha: false, depth: false, stencil: false });
    const draw = gl ? createRenderer(gl) : null;
    if (!gl || !draw) {
      setFailed(true);
      return;
    }

    const p0 = propsRef.current;
    const live: Live = {
      c1: hexRgb(p0.stops[0]),
      c2: hexRgb(p0.stops[1]),
      c3: hexRgb(p0.stops[2]),
      bg: hexRgb(p0.bg),
      mask: [...p0.mask],
      strength: p0.strength,
    };

    // pointer (mouse or finger) anywhere over the canvas stirs the field
    const mouse = { x: 0.5, y: 0.5, amt: 0, target: 0, last: 0 };
    const onMove = (e: PointerEvent) => {
      const r = canvas.getBoundingClientRect();
      const x = (e.clientX - r.left) / r.width;
      const y = (e.clientY - r.top) / r.height;
      if (x < -0.05 || x > 1.05 || y < -0.05 || y > 1.05) return;
      mouse.x += (x - mouse.x) * (mouse.amt < 0.05 ? 1 : 0.35);
      mouse.y += (y - mouse.y) * (mouse.amt < 0.05 ? 1 : 0.35);
      mouse.target = 1;
      mouse.last = performance.now();
    };
    window.addEventListener('pointermove', onMove, { passive: true });
    window.addEventListener('pointerdown', onMove, { passive: true });

    const reduced = media('(prefers-reduced-motion: reduce)');
    let raf = 0;
    let last = performance.now();
    let lastDraw = -Infinity;
    /** The canvas was cleared (first frame, resize): draw even when paused. */
    let dirty = true;
    let onScreen = true;
    let time = (p0.seed ?? 0) * 13.1;
    // Small preview tiles render at 1x: the dots and rings don't need retina resolution there.
    // Phones (coarse pointer) cap at 1.5x: a 3x buffer costs 4x the fill for little visible gain.
    const dprCap = media('(pointer: coarse)') ? 1.5 : 2;
    const dpr = (p0.logicalWidth ?? 360) < 300 ? 1 : Math.min(dprCap, window.devicePixelRatio || 1);

    const ease = (cur: number[], target: ArrayLike<number>, k: number) => {
      for (let i = 0; i < cur.length; i++) cur[i]! += (target[i]! - cur[i]!) * k;
    };
    const near = (cur: number[], target: ArrayLike<number>) => cur.every((v, i) => Math.abs(v - target[i]!) < 2e-3);
    const settled = () => {
      const p = propsRef.current;
      return (
        near(live.c1, hexRgb(p.stops[0])) &&
        near(live.c2, hexRgb(p.stops[1])) &&
        near(live.c3, hexRgb(p.stops[2])) &&
        near(live.bg, hexRgb(p.bg)) &&
        near(live.mask, p.mask) &&
        Math.abs(live.strength - p.strength) < 2e-3
      );
    };
    const shouldRun = () => onScreen && !document.hidden && (dirty || !propsRef.current.paused || !settled());

    const render = (now: number) => {
      const p = propsRef.current;
      const dt = Math.max(0, Math.min(0.1, (now - last) / 1000));
      last = now;
      lastDraw = now;
      dirty = false;
      if (!p.paused) time += dt * (reduced ? 0.15 : 1);
      const k = 1 - Math.exp(-dt * 5);
      ease(live.c1, hexRgb(p.stops[0]), k);
      ease(live.c2, hexRgb(p.stops[1]), k);
      ease(live.c3, hexRgb(p.stops[2]), k);
      ease(live.bg, hexRgb(p.bg), k);
      ease(live.mask, p.mask, k);
      live.strength += (p.strength - live.strength) * k;
      if (now - mouse.last > 1400) mouse.target = 0;
      mouse.amt += (mouse.target - mouse.amt) * (1 - Math.exp(-dt * 4));
      draw({
        width: canvas.width,
        height: canvas.height,
        logicalWidth: p.logicalWidth ?? 360,
        mode: p.mode,
        time,
        pulse: reduced ? 0 : (p.pulse?.() ?? 0),
        pitch: p.pitch,
        strength: live.strength,
        seed: p.seed ?? 0,
        c1: live.c1,
        c2: live.c2,
        c3: live.c3,
        bg: live.bg,
        mask: live.mask,
        mouse: [mouse.x, mouse.y, p.interactive === false || reduced ? 0 : mouse.amt],
      });
    };

    const frame = (now: number) => {
      raf = 0;
      if (!shouldRun()) return; // stops the loop; wake() restarts it
      raf = requestAnimationFrame(frame);
      if (!dirty && now - lastDraw < MIN_FRAME_MS) return;
      render(now);
    };
    const wake = () => {
      if (raf || !shouldRun()) return;
      last = performance.now(); // no time jump after a stop
      raf = requestAnimationFrame(frame);
    };
    wakeRef.current = wake;

    const resize = () => {
      const r = canvas.getBoundingClientRect();
      const w = Math.max(1, Math.round(r.width * dpr));
      const h = Math.max(1, Math.round(r.height * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
        dirty = true;
        wake();
      }
    };
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);
    resize();

    const io =
      typeof IntersectionObserver === 'undefined'
        ? null
        : new IntersectionObserver((entries) => {
            onScreen = entries[entries.length - 1]?.isIntersecting ?? true;
            wake();
          });
    io?.observe(canvas);
    document.addEventListener('visibilitychange', wake);
    wake();

    const onLost = (e: Event) => {
      e.preventDefault();
      cancelAnimationFrame(raf);
      raf = 0;
      setFailed(true);
    };
    canvas.addEventListener('webglcontextlost', onLost);
    return () => {
      cancelAnimationFrame(raf);
      raf = 0;
      wakeRef.current = null;
      ro.disconnect();
      io?.disconnect();
      document.removeEventListener('visibilitychange', wake);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerdown', onMove);
      canvas.removeEventListener('webglcontextlost', onLost);
      // Free the GPU context once the canvas has really left the page. StrictMode re-runs this
      // effect on the same, still attached canvas, which must keep its context.
      setTimeout(() => {
        if (!canvas.isConnected) gl.getExtension('WEBGL_lose_context')?.loseContext();
      }, 0);
    };
  }, []);

  // New colours, a new card or un-pausing may need frames again.
  useEffect(() => {
    wakeRef.current?.();
  });

  if (failed) return <div aria-hidden className={props.className} style={fallbackStyle(props)} />;
  return <canvas ref={canvasRef} aria-hidden className={props.className} style={{ display: 'block' }} />;
}

/* ------------------------------------------------------------------ */
/* Still previews                                                      */
/* ------------------------------------------------------------------ */

/**
 * One shared off-screen WebGL context paints every still preview and is released when idle,
 * so preview tiles cost no live context and no frame loop.
 */
let still: { canvas: HTMLCanvasElement; gl: WebGLRenderingContext; draw: (f: FieldFrame) => void } | null = null;
let stillBroken = false;
let stillTimer: ReturnType<typeof setTimeout> | null = null;
const STILL_IDLE_MS = 2000;

function releaseStill() {
  stillTimer = null;
  if (!still) return;
  still.gl.getExtension('WEBGL_lose_context')?.loseContext();
  still.canvas.width = 0;
  still.canvas.height = 0;
  still = null;
}

function paintStill(target: HTMLCanvasElement, f: FieldFrame): boolean {
  if (stillBroken) return false;
  if (still?.gl.isContextLost()) still = null;
  if (!still) {
    const canvas = document.createElement('canvas');
    // never composited, so keeping the buffer costs nothing and makes the copy below safe
    const gl = canvas.getContext('webgl', { antialias: false, alpha: false, depth: false, stencil: false, preserveDrawingBuffer: true });
    const draw = gl ? createRenderer(gl) : null;
    if (!gl || !draw) {
      stillBroken = true;
      return false;
    }
    still = { canvas, gl, draw };
  }
  if (stillTimer) clearTimeout(stillTimer);
  stillTimer = setTimeout(releaseStill, STILL_IDLE_MS);
  still.canvas.width = f.width;
  still.canvas.height = f.height;
  still.draw(f);
  target.width = f.width;
  target.height = f.height;
  const ctx = target.getContext('2d');
  if (!ctx || still.gl.isContextLost()) return false;
  ctx.drawImage(still.canvas, 0, 0);
  return true;
}

export type FieldStillProps = Omit<FieldProps, 'pulse' | 'paused' | 'interactive'>;

/** A single frame of the field, painted once (and again on resize): for preview tiles. */
export function FieldStill({ mode, bg, stops, mask, strength, pitch, logicalWidth = 360, seed = 0, className }: FieldStillProps) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [failed, setFailed] = useState(false);
  const [s1, s2, s3] = stops;
  const [my, mh] = mask;

  useLayoutEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    let painted = '';
    const paint = () => {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const width = Math.max(1, Math.round(canvas.clientWidth * dpr));
      const height = Math.max(1, Math.round(canvas.clientHeight * dpr));
      if (painted === `${width}x${height}`) return;
      painted = `${width}x${height}`;
      const ok = paintStill(canvas, {
        width,
        height,
        logicalWidth,
        mode,
        time: seed * 13.1,
        pulse: 0,
        pitch,
        strength,
        seed,
        c1: hexRgb(s1),
        c2: hexRgb(s2),
        c3: hexRgb(s3),
        bg: hexRgb(bg),
        mask: [my, mh],
        mouse: [0.5, 0.5, 0],
      });
      if (!ok) setFailed(true);
    };
    paint();
    const ro = new ResizeObserver(paint);
    ro.observe(canvas);
    return () => ro.disconnect();
  }, [mode, bg, s1, s2, s3, my, mh, strength, pitch, logicalWidth, seed]);

  if (failed) return <div aria-hidden className={className} style={fallbackStyle({ stops, mask, bg })} />;
  return <canvas ref={ref} aria-hidden className={className} style={{ display: 'block' }} />;
}
