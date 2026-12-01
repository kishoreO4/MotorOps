import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';

// Relative base ('./') ensures packaged desktop (Electron/Tauri) and mobile (Capacitor iOS/Android)
// WebView bundles load assets cleanly without relying on root-hosted HTTP paths.
export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss()],
});
