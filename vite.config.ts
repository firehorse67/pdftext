import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

/**
 * Injects the list of built assets into dist/sw.js so the service worker precaches every
 * lazily loaded tool at install time, and derives the cache version from those hashed names.
 */
function precacheManifestPlugin(): Plugin {
  const PLACEHOLDER = /\/\*__PRECACHE_MANIFEST__\*\/[^;]*;/;
  let outDir = 'dist';
  let assets: string[] = [];
  return {
    name: 'pdftext-precache-manifest',
    apply: 'build',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    generateBundle(_options, bundle) {
      assets = Object.keys(bundle)
        .filter((file) => !file.endsWith('.html') && !file.endsWith('.map'))
        .map((file) => `/${file}`)
        .sort();
    },
    closeBundle() {
      const swPath = join(outDir, 'sw.js');
      if (!existsSync(swPath) || assets.length === 0) return;
      const source = readFileSync(swPath, 'utf8');
      if (!PLACEHOLDER.test(source)) {
        throw new Error('sw.js is missing the /*__PRECACHE_MANIFEST__*/ placeholder.');
      }
      const version = createHash('sha256').update(assets.join('\n')).digest('hex').slice(0, 12);
      writeFileSync(swPath, source.replace(PLACEHOLDER, `${JSON.stringify({ version, assets })};`));
    },
  };
}

// Content Security Policy for production builds (the dev server needs inline scripts for HMR).
// cdn.jsdelivr.net serves Tesseract's OCR worker, WebAssembly core and language data; OCR runs
// in a blob: worker that inherits this policy. Inline scripts in index.html (the PDF Viewer
// manifest switch) are allowed by hash, so editing one updates the policy automatically.
function buildContentSecurityPolicy(inlineScriptHashes: string[]): string {
  return [
    "default-src 'self'",
    `script-src 'self' ${inlineScriptHashes.join(' ')} 'wasm-unsafe-eval' blob: https://cdn.jsdelivr.net`,
    "worker-src 'self' blob:",
    "connect-src 'self' blob: data: https://cdn.jsdelivr.net",
    "img-src 'self' data: blob:",
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self' data:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join('; ');
}

function contentSecurityPolicyPlugin(): Plugin {
  return {
    name: 'pdftext-content-security-policy',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(html) {
        const hashes = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)]
          .map((match) => match[1])
          .filter((body) => body.trim().length > 0)
          .map((body) => `'sha256-${createHash('sha256').update(body).digest('base64')}'`);
        return html.replace(
          '<head>',
          `<head>\n    <meta http-equiv="Content-Security-Policy" content="${buildContentSecurityPolicy(hashes)}" />`,
        );
      },
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), contentSecurityPolicyPlugin(), precacheManifestPlugin()],
  optimizeDeps: {
    exclude: ['pdfjs-dist'],
  },
  worker: {
    format: 'es',
  },
  build: {
    chunkSizeWarningLimit: 600,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          if (
            id.includes('/react/') ||
            id.includes('/react-dom/') ||
            id.includes('/react-router') ||
            id.includes('/scheduler/')
          ) {
            return 'react-vendor';
          }
          if (id.includes('/lucide-react/')) {
            return 'icons-vendor';
          }
          if (id.includes('/pdf-lib/') || id.includes('/@pdf-lib/') || id.includes('/fflate/') || id.includes('/culori/')) {
            return 'pdf-lib-vendor';
          }
          if (id.includes('/pdfjs-dist/')) {
            return 'pdfjs-vendor';
          }
          if (id.includes('/tesseract.js')) {
            return 'ocr-vendor';
          }
          if (id.includes('/jszip/')) {
            return 'jszip-vendor';
          }
          return undefined;
        },
      },
    },
  },
});
