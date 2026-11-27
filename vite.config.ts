/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

const OLED_BLACK = '#000000';

export default defineConfig({
  // Chemins relatifs : le build se déploie tel quel à la racine d'un domaine (Vercel,
  // Cloudflare Pages) comme dans un sous-dossier (GitHub Pages : /<dépôt>/).
  base: './',
  plugins: [
    react(),
    VitePWA({
      strategies: 'generateSW',
      registerType: 'prompt',
      // L'utilisateur choisit quand recharger (Réglages) : jamais de bascule en pleine séance.
      injectRegister: false, // enregistrement explicite dans src/main.tsx
      includeAssets: ['icons/icon.svg', 'icons/icon-192.png'],
      manifest: {
        id: './',
        name: 'TrackLab',
        short_name: 'TrackLab',
        description: "Suivi d'entraînement physique, 100 % hors ligne.",
        lang: 'fr',
        start_url: './',
        scope: './',
        display: 'standalone',
        orientation: 'portrait',
        background_color: OLED_BLACK,
        theme_color: OLED_BLACK,
        categories: ['health', 'fitness', 'sports'],
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: 'icons/icon-512-maskable.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          { src: 'icons/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
        ],
      },
      workbox: {
        // Tout l'app shell est précaché : l'app démarre sans réseau.
        globPatterns: ['**/*.{js,css,html,svg,png,ico,webmanifest}'],
        navigateFallback: 'index.html',
        cleanupOutdatedCaches: true,
      },
    }),
  ],
  test: {
    environment: 'node',
    setupFiles: ['fake-indexeddb/auto'],
    include: ['src/__tests__/**/*.test.ts'],
  },
});
