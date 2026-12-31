import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          'react-vendor': ['react', 'react-dom', 'react-router-dom'],
          'pdf-lib-vendor': ['pdf-lib'],
          'pdfjs-vendor': ['pdfjs-dist'],
          'office-vendor': ['docx', 'mammoth'],
        },
      },
    },
  },
});
