import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';
import {VitePWA} from 'vite-plugin-pwa';

const FFMPEG_CORE_DIR = path.resolve(import.meta.dirname, 'node_modules/@ffmpeg/core/dist/esm');
const FFMPEG_CORE_FILES = ['ffmpeg-core.js', 'ffmpeg-core.wasm'];

export default defineConfig(() => {
  return {
    plugins: [
      {
        // The FFmpeg worker is a *module* worker, so it can only load the ESM
        // build of ffmpeg-core (it needs `export default`). The UMD build makes
        // the worker throw "failed to import ffmpeg-core.js".
        name: 'serve-and-bundle-ffmpeg-core',
        configureServer(server) {
          server.middlewares.use('/ffmpeg', (req, res, next) => {
            const name = path.basename((req.url || '').split('?')[0]);
            const filePath = path.join(FFMPEG_CORE_DIR, name);
            if (!FFMPEG_CORE_FILES.includes(name) || !fs.existsSync(filePath)) {
              next();
              return;
            }
            res.setHeader(
              'Content-Type',
              name.endsWith('.wasm') ? 'application/wasm' : 'text/javascript',
            );
            res.setHeader('Cache-Control', 'no-cache');
            fs.createReadStream(filePath).pipe(res);
          });
        },
        generateBundle() {
          for (const name of FFMPEG_CORE_FILES) {
            const sourcePath = path.join(FFMPEG_CORE_DIR, name);
            if (!fs.existsSync(sourcePath)) {
              throw new Error(
                `FFmpeg core file not found: ${sourcePath}. Run "npm install" first.`,
              );
            }
            this.emitFile({
              type: 'asset',
              fileName: `ffmpeg/${name}`,
              source: fs.readFileSync(sourcePath),
            });
          }
        },
      },
      react(),
      tailwindcss(),
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: [
          'icon.svg',
          'icon-maskable.svg',
          'apple-touch-icon.png',
          'pwa-192x192.png',
          'pwa-512x512.png',
          'pwa-maskable-512x512.png',
        ],
        manifest: {
          id: '/',
          name: 'صداپرداز — استودیو ویرایش و تبدیل صوت',
          short_name: 'صداپرداز',
          description:
            'ویرایشگر صوت و مبدل پرسرعت کلیپ به صدا (MP3، WAV، M4A، OGG، FLAC) با رابط کاربری Material Design 3',
          theme_color: '#09111A',
          background_color: '#09111A',
          display: 'standalone',
          orientation: 'any',
          dir: 'rtl',
          lang: 'fa',
          start_url: '/',
          scope: '/',
          categories: ['music', 'multimedia', 'utilities'],
          icons: [
            {
              src: '/pwa-192x192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-maskable-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
        workbox: {
          globPatterns: ['**/*.{js,css,html,ico,png,svg,woff,woff2,wasm}'],
          maximumFileSizeToCacheInBytes: 40 * 1024 * 1024,
          navigateFallbackDenylist: [/^\/api\//, /^\/ffmpeg\//],
          runtimeCaching: [
            {
              urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'gstatic-fonts-cache',
                expiration: {
                  maxEntries: 20,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
          ],
        },
        devOptions: {
          // A dev service worker would cache stale FFmpeg/wasm files while developing.
          enabled: false,
        },
      }),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(import.meta.dirname, 'dist');
          const srcAssets = path.resolve(import.meta.dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    optimizeDeps: {
      // Pre-bundling breaks the `new Worker(new URL(...))` of @ffmpeg/ffmpeg in dev.
      exclude: ['@ffmpeg/ffmpeg', '@ffmpeg/util'],
    },
    worker: {
      format: 'es' as const,
    },
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
