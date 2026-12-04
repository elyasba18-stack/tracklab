/// <reference types="vitest/config" />
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { PALETTE } from './src/theme';

const OLED_BLACK = PALETTE.black;

/**
 * Politique de sécurité du contenu (audit V13.0.1), ajoutée au build seulement (le serveur de
 * développement injecte un script en ligne pour le rechargement à chaud). Seuls hôtes externes :
 * tuiles de carte (`src/mapConfig.ts`) et API Gemini (`src/copilot/gemini-parser.ts`), vérifiés
 * par les tests. Un script injecté ne pourrait ni charger de code ni envoyer la clé ailleurs.
 */
export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://tile.openstreetmap.org https://basemaps.cartocdn.com https://*.basemaps.cartocdn.com",
  "connect-src 'self' https://generativelanguage.googleapis.com",
  "worker-src 'self' blob:",
  "font-src 'self' data:",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'none'",
].join('; ');

const cspPlugin: Plugin = {
  name: 'tracklab-csp',
  apply: 'build',
  transformIndexHtml: (html) => html.replace('<head>', `<head>
    <meta http-equiv="Content-Security-Policy" content="${CONTENT_SECURITY_POLICY}" />`),
};

export default defineConfig({
  // Chemins relatifs : le build se déploie tel quel à la racine d'un domaine (Vercel,
  // Cloudflare Pages) comme dans un sous-dossier (GitHub Pages : /<dépôt>/).
  base: './',
  plugins: [
    react(),
    cspPlugin,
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
        globPatterns: ['**/*.{js,mjs,css,html,svg,png,ico,webmanifest}'],
        // V10.3 : le worker PDF (~1,3 Mo) est précaché pour lire un PDF hors ligne.
        maximumFileSizeToCacheInBytes: 3 * 1024 * 1024,
        navigateFallback: 'index.html',
        cleanupOutdatedCaches: true,
        // V8 : tuiles de carte déjà consultées (OpenStreetMap ou CARTO), disponibles hors ligne.
        runtimeCaching: [
          {
            // Tuiles OpenStreetMap (repli sans clé) : servies depuis le cache, rafraîchies en ligne.
            urlPattern: /^https:\/\/tile\.openstreetmap\.org\/.*/i,
            handler: 'StaleWhileRevalidate',
            options: {
              cacheName: 'map-tiles-osm',
              expiration: { maxEntries: 600, maxAgeSeconds: 60 * 60 * 24 * 7 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
          {
            urlPattern: /^https:\/\/([a-d]\.)?basemaps\.cartocdn\.com\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'map-tiles',
              expiration: { maxEntries: 600, maxAgeSeconds: 60 * 60 * 24 * 30 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
        ],
      },
    }),
  ],
  test: {
    environment: 'node',
    setupFiles: ['fake-indexeddb/auto'],
    include: ['src/__tests__/**/*.test.ts'],
    // Audit V13.0.1 : `index.css?raw` lisible par les tests (jetons de couleur).
    css: { include: [/index\.css/] },
  },
});
