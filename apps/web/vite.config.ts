/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['logo.svg', 'apple-touch-icon.png', 'fonts/*'],
      manifest: {
        name: 'Quire',
        short_name: 'Quire',
        description: 'Your ebook and comic library, with a reader that remembers how you like to read.',
        theme_color: '#15161A',
        background_color: '#F4F4F2',
        display: 'standalone',
        start_url: '/',
        icons: [
          { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/api\//],
        runtimeCaching: [
          {
            // Covers and comic pages: cache-first, they never change for a given URL.
            urlPattern: ({ url }) => /^\/api\/books\/[^/]+\/(cover|pages\/\d+)/.test(url.pathname),
            handler: 'CacheFirst',
            options: { cacheName: 'quire-images', expiration: { maxEntries: 2000, maxAgeSeconds: 60 * 60 * 24 * 60 } },
          },
          {
            // Book files you have opened stay available offline.
            urlPattern: ({ url }) => /^\/api\/books\/[^/]+\/file$/.test(url.pathname),
            handler: 'CacheFirst',
            options: { cacheName: 'quire-books', expiration: { maxEntries: 60 }, rangeRequests: true },
          },
          {
            // Other devices' reading positions must be live: a cached answer could offer stale progress.
            urlPattern: ({ url }) => /^\/api\/books\/[^/]+\/positions$/.test(url.pathname),
            handler: 'NetworkOnly',
            method: 'GET',
          },
          {
            urlPattern: ({ url }) => url.pathname.startsWith('/api/') && !url.pathname.startsWith('/api/auth'),
            handler: 'NetworkFirst',
            method: 'GET',
            options: { cacheName: 'quire-api', networkTimeoutSeconds: 4, expiration: { maxEntries: 300 } },
          },
        ],
      },
    }),
  ],
  server: {
    port: 5173,
    proxy: { '/api': 'http://localhost:3000' },
  },
  test: { environment: 'jsdom' },
});
