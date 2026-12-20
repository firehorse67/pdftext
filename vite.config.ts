import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { ALL_PAGES, applyPageMeta } from './src/data/pageMeta';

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
        .filter(
          (file) =>
            !file.endsWith('.html') &&
            !file.endsWith('.map') &&
            !LAZY_ASSET_PREFIXES.some((prefix) => file.startsWith(prefix)),
        )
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
// Everything, including OCR, loads from the app's own origin. Inline scripts in index.html (the
// PDF Viewer manifest switch) are allowed by hash, so editing one updates the policy automatically.
// The one outside host: on pdf.goreyapps.com, public/analytics.js loads Google Tag Manager for
// visit statistics, so scripts, requests and images may also reach Tag Manager and Analytics.
const GOOGLE_TAG_MANAGER = 'https://*.googletagmanager.com';
const GOOGLE_ANALYTICS = 'https://*.google-analytics.com https://*.analytics.google.com';
function buildContentSecurityPolicy(inlineScriptHashes: string[]): string {
  return [
    "default-src 'self'",
    `script-src 'self' ${inlineScriptHashes.join(' ')} 'wasm-unsafe-eval' ${GOOGLE_TAG_MANAGER}`,
    "worker-src 'self' blob:",
    `connect-src 'self' blob: data: ${GOOGLE_ANALYTICS} ${GOOGLE_TAG_MANAGER}`,
    `img-src 'self' data: blob: https://*.google-analytics.com ${GOOGLE_TAG_MANAGER}`,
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

// Large runtime data served from the app's own origin, copied from node_modules at build time
// (and served by a middleware in dev). Not precached at install; the service worker caches
// each file on first use.
// - /ocr/: Tesseract's worker, WebAssembly cores and language data (~19 MB).
// - /pdfjs/: pdf.js WebAssembly decoders (JPEG 2000, JBIG2, colour profiles), CJK character
//   maps, standard fonts and ICC profiles (~4 MB).
// - /fonts/: Chinese/Japanese and Korean fonts for text added to PDFs (~6 MB).
const OCR_LANGUAGES = ['eng', 'fra', 'deu', 'spa'];
const OCR_CORES = [
  'tesseract-core-relaxedsimd-lstm.wasm.js',
  'tesseract-core-simd-lstm.wasm.js',
  'tesseract-core-lstm.wasm.js',
];
const PDFJS_DATA_DIRS = ['wasm', 'cmaps', 'standard_fonts', 'iccs'];
const LAZY_ASSET_PREFIXES = ['ocr/', 'pdfjs/', 'fonts/'];

function lazyAssetFiles(root: string): Array<{ url: string; file: string }> {
  const modules = resolve(root, 'node_modules');
  const pdfjsData = PDFJS_DATA_DIRS.flatMap((dir) =>
    readdirSync(join(modules, 'pdfjs-dist', dir))
      .filter((name) => !name.startsWith('LICENSE') && !name.startsWith('quickjs'))
      .map((name) => ({
        url: `/pdfjs/${dir}/${name}`,
        file: join(modules, 'pdfjs-dist', dir, name),
      })),
  );
  return [
    { url: '/ocr/worker.min.js', file: join(modules, 'tesseract.js/dist/worker.min.js') },
    ...OCR_CORES.map((name) => ({
      url: `/ocr/core/${name}`,
      file: join(modules, 'tesseract.js-core', name),
    })),
    ...OCR_LANGUAGES.map((lang) => ({
      url: `/ocr/lang/${lang}.traineddata.gz`,
      file: join(modules, `@tesseract.js-data/${lang}/4.0.0_best_int/${lang}.traineddata.gz`),
    })),
    ...pdfjsData,
    {
      url: '/fonts/DroidSansFallbackFull.ttf',
      file: resolve(root, 'assets/fonts/DroidSansFallbackFull.ttf'),
    },
    {
      url: '/fonts/NanumGothic.ttf',
      file: join(modules, '@expo-google-fonts/nanum-gothic/400Regular/NanumGothic_400Regular.ttf'),
    },
  ];
}

function contentTypeFor(file: string): string {
  if (file.endsWith('.js') || file.endsWith('.mjs')) return 'text/javascript';
  if (file.endsWith('.wasm')) return 'application/wasm';
  return 'application/octet-stream';
}

function lazyAssetsPlugin(): Plugin {
  let root = process.cwd();
  return {
    name: 'pdftext-lazy-assets',
    configResolved(config) {
      root = config.root;
    },
    configureServer(server) {
      const files = new Map(lazyAssetFiles(root).map((asset) => [asset.url, asset.file]));
      server.middlewares.use((req, res, next) => {
        const file = files.get((req.url ?? '').split('?')[0]);
        if (!file) return next();
        res.setHeader('Content-Type', contentTypeFor(file));
        res.end(readFileSync(file));
      });
    },
    generateBundle() {
      for (const asset of lazyAssetFiles(root)) {
        if (!existsSync(asset.file)) this.error(`Missing asset ${asset.file}; run npm install.`);
        this.emitFile({
          type: 'asset',
          fileName: asset.url.slice(1),
          source: readFileSync(asset.file),
        });
      }
    },
  };
}

/**
 * Writes a copy of index.html for each tool (dist/merge-pdf.html is served at /merge-pdf) with its
 * own title, description and link-preview tags: see src/data/pageMeta.ts.
 *
 * dist/pdf-notes.html also gets the PDF Viewer manifest and icons. Chrome reads the manifest link
 * when it installs an app, and swapping it in JavaScript (the inline script in index.html,
 * kept for the dev server) loses the race on Windows, so PDF Viewer got installed with
 * PDFtext's name and icon. The inline script is unchanged, so its CSP hash still matches.
 */
function toolPagesPlugin(): Plugin {
  let outDir = 'dist';
  const viewerSwaps: Array<[string, string]> = [
    ['href="/manifest.webmanifest"', 'href="/manifest-viewer.webmanifest"'],
    [
      'rel="icon" type="image/svg+xml" href="/favicon.svg"',
      'rel="icon" type="image/svg+xml" href="/icon-viewer.svg"',
    ],
    [
      'rel="apple-touch-icon" href="/icon-192.png"',
      'rel="apple-touch-icon" href="/icon-viewer-192.png"',
    ],
  ];
  return {
    name: 'pdftext-tool-pages',
    apply: 'build',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    closeBundle() {
      const index = readFileSync(join(outDir, 'index.html'), 'utf8');
      for (const page of ALL_PAGES) {
        let html = applyPageMeta(index, page);
        if (page.path === '/pdf-notes') {
          for (const [from, to] of viewerSwaps) {
            if (!html.includes(from)) throw new Error(`index.html no longer contains ${from}`);
            html = html.replace(from, to);
          }
        }
        const file = page.path === '/' ? 'index' : page.path.slice(1);
        writeFileSync(join(outDir, `${file}.html`), html);
      }
    },
  };
}

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    lazyAssetsPlugin(),
    contentSecurityPolicyPlugin(),
    precacheManifestPlugin(),
    toolPagesPlugin(),
  ],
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
          if (
            id.includes('/pdf-lib/') ||
            id.includes('/@pdf-lib/') ||
            id.includes('/fflate/') ||
            id.includes('/culori/')
          ) {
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
