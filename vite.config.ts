import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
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
