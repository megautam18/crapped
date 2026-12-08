/// <reference types="vitest/config" />
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

/**
 * Content Security Policy (PRD: everything same-origin, connect-src 'self').
 * 'wasm-unsafe-eval' is needed by the ONNX runtime that Transformers.js uses.
 *
 * Delivered two ways, from this one definition:
 *  - a <meta> tag injected into the built index.html (works on any static host), and
 *  - real HTTP headers via the generated dist/vercel.json (and `vite preview`).
 * The headers matter: a <meta> CSP does not apply to Web Workers, which take their CSP
 * from their own response headers, and the pipeline/AI workers are where chat text lives.
 * Headers also carry what a <meta> tag can't (frame-ancestors, nosniff).
 * Not applied in `vite dev`: its HMR relies on inline scripts this policy blocks.
 */
const CSP_DIRECTIVES = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "worker-src 'self'",
  // musictest experiment: song-card previews. The lookup sends only the matched song's title and
  // artist to Apple's public search API; the clip streams from Apple's audio CDN.
  "connect-src 'self' https://itunes.apple.com",
  "media-src 'self' data: https://audio-ssl.itunes.apple.com",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "style-src 'self' 'unsafe-inline'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
];
const CSP_META = CSP_DIRECTIVES.join('; ');
const CSP_HEADER = [...CSP_DIRECTIVES, "frame-ancestors 'none'"].join('; ');

const SECURITY_HEADERS: Record<string, string> = {
  'Content-Security-Policy': CSP_HEADER,
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  // web-share stays allowed for the share-card button
  'Permissions-Policy':
    'camera=(), microphone=(), geolocation=(), payment=(), usb=(), browsing-topics=(), web-share=(self)',
};

function securityPlugin(): Plugin {
  return {
    name: 'security-headers',
    apply: 'build',
    transformIndexHtml(html) {
      return html.replace(
        '<meta charset="UTF-8" />',
        `<meta charset="UTF-8" />\n    <meta http-equiv="Content-Security-Policy" content="${CSP_META}" />`,
      );
    },
    generateBundle(_opts, bundle) {
      // transformers.js drags in a default ONNX Runtime wasm (~27 MB) that is never used:
      // the AI worker loads the runtime from /ort/ (copied by scripts/copy-ort.mjs).
      for (const key of Object.keys(bundle)) {
        if (/(^|\/)ort-wasm[^/]*\.wasm$/.test(bundle[key]!.fileName)) delete bundle[key];
      }
      const toList = (h: Record<string, string>) => Object.entries(h).map(([key, value]) => ({ key, value }));
      const vercel = {
        headers: [
          { source: '/(.*)', headers: toList(SECURITY_HEADERS) },
          { source: '/assets/(.*)', headers: toList({ 'Cache-Control': 'public, max-age=31536000, immutable' }) },
          { source: '/(models|ort)/(.*)', headers: toList({ 'Cache-Control': 'public, max-age=604800' }) },
        ],
      };
      this.emitFile({ type: 'asset', fileName: 'vercel.json', source: JSON.stringify(vercel, null, 2) + '\n' });
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), securityPlugin()],
  // `npm run preview` serves the build with the production headers, so the worker CSP can be tested locally
  preview: { headers: SECURITY_HEADERS },
  worker: { format: 'es' },
  // deps only reached from workers: pre-bundle them so dev doesn't reload mid-flow
  optimizeDeps: { include: ['@zip.js/zip.js', '@huggingface/transformers'] },
  build: { target: 'es2022' },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx', 'scripts/**/*.test.ts'],
    // ad-hoc model probes; need the downloaded model (npm run fetch-model)
    exclude: ['**/node_modules/**', 'src/**/__scratch__/**'],
  },
});
