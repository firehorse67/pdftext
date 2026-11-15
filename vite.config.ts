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

export default defineConfig({
  plugins: [react(), tailwindcss(), precacheManifestPlugin()],
  optimizeDeps: {
    exclude: ['pdfjs-dist'],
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
          if (id.includes('/pdf-lib/') || id.includes('/@pdf-lib/') || id.includes('/pako/')) {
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
