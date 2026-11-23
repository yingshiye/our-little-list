import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Verification must not load developer secrets; normal dev/build retain Vite's env support.
export default defineConfig(({ mode }) => ({
  plugins: [react()],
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
