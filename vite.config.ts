import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

// Verification must not load developer secrets; normal dev/build retain Vite's env support.
export default defineConfig(({ mode }) => ({
  plugins: [react(), VitePWA({
    manifest: false,
    injectRegister: false,
    workbox: {
      globPatterns: ['**/*'],
      globIgnores: ['**/.DS_Store'],
      inlineWorkboxRuntime: true,
      navigateFallback: '/index.html',
      skipWaiting: true,
      clientsClaim: true,
    },
  })],
  envDir: mode === 'test' || mode === 'verification' ? false : undefined,
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (/\/node_modules\/(react|react-dom|scheduler|react-router|react-router-dom)\//.test(id)) return 'react';
          if (/\/node_modules\/(motion|framer-motion|motion-dom|motion-utils)\//.test(id)) return 'motion';
          if (id.includes('/node_modules/@supabase/')) return 'supabase';
        },
      },
    },
  },
}));
