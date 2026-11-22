import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Verification must not load developer secrets; normal dev/build retain Vite's env support.
export default defineConfig(({ mode }) => ({
  plugins: [react()],
  envDir: mode === 'test' || mode === 'verification' ? false : undefined,
}));
