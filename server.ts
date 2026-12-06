import {execFile} from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import dotenv from 'dotenv';
import express, {type NextFunction, type Request, type Response} from 'express';
import JSZip from 'jszip';
import multer from 'multer';

dotenv.config();

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const MAX_FILE_SIZE_BYTES = 200 * 1024 * 1024; // 200 MB
const WORK_ROOT = path.resolve(os.tmpdir(), 'sedapardaz-work');
fs.mkdirSync(WORK_ROOT, {recursive: true});

type AudioFormat = 'mp3' | 'wav' | 'm4a' | 'ogg' | 'flac';
type AudioBitrate = '128k' | '192k' | '256k' | '320k' | 'lossless';

const FORMAT_CONFIG: Record<AudioFormat, {ext: string; mime: string}> = {
  mp3: {ext: 'mp3', mime: 'audio/mpeg'},
  wav: {ext: 'wav', mime: 'audio/wav'},
  m4a: {ext: 'm4a', mime: 'audio/mp4'},
  ogg: {ext: 'ogg', mime: 'audio/ogg'},
  flac: {ext: 'flac', mime: 'audio/flac'},
};

const ALLOWED_BITRATES = new Set<AudioBitrate>([
  '128k',
  '192k',
  '256k',
  '320k',
  'lossless',
]);
const ALLOWED_SAMPLE_RATES = new Set(['44100', '48000']);
const ALLOWED_CHANNELS = new Set(['1', '2']);

function safeTempPath(ext: string): string {
  const cleanExt = ext.replace(/[^a-z0-9]/gi, '').toLowerCase() || 'bin';
  const fileName = `${crypto.randomUUID()}.${cleanExt}`;
  const resolved = path.resolve(WORK_ROOT, fileName);
  if (!resolved.startsWith(WORK_ROOT + path.sep)) {
    throw new Error('Invalid temp path');
  }
  return resolved;
}

function safeUnlink(filePath: string | undefined | null): void {
  if (!filePath) return;
  const resolved = path.resolve(filePath);
  if (!resolved.startsWith(WORK_ROOT + path.sep)) return;
  fs.promises.unlink(resolved).catch(() => {});
}

function parseFormat(val: unknown): AudioFormat {
  const str = String(val || 'mp3').toLowerCase() as AudioFormat;
  return str in FORMAT_CONFIG ? str : 'mp3';
}

function parseBitrate(val: unknown): AudioBitrate {
  const str = String(val || '320k').toLowerCase() as AudioBitrate;
  return ALLOWED_BITRATES.has(str) ? str : '320k';
}

function parseSampleRate(val: unknown): string {
  const str = String(val || '48000');
  return ALLOWED_SAMPLE_RATES.has(str) ? str : '48000';
}

function parseChannels(val: unknown): string {
  const str = String(val || '2');
  return ALLOWED_CHANNELS.has(str) ? str : '2';
}

function buildCodecArgs(
  format: AudioFormat,
  bitrate: AudioBitrate,
  sampleRate: string,
  channels: string,
): string[] {
  const effectiveBitrate = bitrate === 'lossless' ? '320k' : bitrate;
  switch (format) {
    case 'mp3':
      return [
        '-c:a',
        'libmp3lame',
        '-b:a',
        effectiveBitrate,
        '-ar',
        sampleRate,
        '-ac',
        channels,
      ];
    case 'wav':
      return ['-c:a', 'pcm_s16le', '-ar', sampleRate, '-ac', channels];
    case 'm4a':
      return [
        '-c:a',
        'aac',
        '-b:a',
        effectiveBitrate,
        '-ar',
        sampleRate,
        '-ac',
        channels,
        '-movflags',
        '+faststart',
      ];
    case 'ogg':
      return [
        '-c:a',
        'libvorbis',
        '-b:a',
        effectiveBitrate,
        '-ar',
        sampleRate,
        '-ac',
        channels,
      ];
    case 'flac':
      return [
        '-c:a',
        'flac',
        '-compression_level',
        '5',
        '-ar',
        sampleRate,
        '-ac',
        channels,
      ];
  }
}

async function probeDuration(filePath: string): Promise<number> {
  try {
    const {stdout} = await execFileAsync(
      'ffprobe',
      [
        '-v',
        'error',
        '-show_entries',
        'format=duration',
        '-of',
        'default=noprint_wrappers=1:nokey=1',
        filePath,
      ],
      {timeout: 15_000},
    );
    const parsed = Number.parseFloat(stdout.trim());
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  } catch {
    return 0;
  }
}

function decodeUploadedName(rawName: string): string {
  try {
    const decoded = Buffer.from(rawName, 'latin1').toString('utf8');
    return /[\u0600-\u06FF]/.test(decoded) ? decoded : rawName;
  } catch {
    return rawName;
  }
}

function sanitizeHeaderFilename(name: string, ext: string): string {
  const decoded = decodeUploadedName(name);
  const cleaned = decoded
    .replace(/\.[^.]+$/, '')
    .replace(/[^a-zA-Z0-9_\-\u0600-\u06FF ]/g, '')
    .trim()
    .slice(0, 80);
  const safeBase = cleaned || 'sedapardaz-audio';
  return `${safeBase}.${ext}`;
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    cb(null, WORK_ROOT);
  },
  filename: (_req, file, cb) => {
    const rawExt = path.extname(file.originalname).replace('.', '').toLowerCase();
    const safeExt = rawExt.replace(/[^a-z0-9]/g, '').slice(0, 8) || 'media';
    cb(null, `${crypto.randomUUID()}.${safeExt}`);
  },
});

const upload = multer({
  storage,
  limits: {
    fileSize: MAX_FILE_SIZE_BYTES,
    files: 12,
  },
});

interface EditSegmentInput {
  fileIndex: number;
  start: number;
  end: number;
  mode: 'keep' | 'remove';
}

async function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({limit: '2mb'}));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      engine: 'ffmpeg-native',
      maxFileSizeMB: 200,
      formats: ['mp3', 'wav', 'm4a', 'ogg', 'flac'],
    });
  });

  // High-speed single/batch video-to-audio or audio transcode endpoint
  app.post(
    '/api/convert',
    upload.single('file'),
    async (req: Request, res: Response) => {
      const uploaded = req.file;
      if (!uploaded) {
        res.status(400).json({error: 'هیچ فایلی برای تبدیل ارسال نشده است.'});
        return;
      }

      const format = parseFormat(req.body?.format);
      const bitrate = parseBitrate(req.body?.bitrate);
      const sampleRate = parseSampleRate(req.body?.sampleRate);
      const channels = parseChannels(req.body?.channels);
      const streamCopy = String(req.body?.streamCopy || 'false') === 'true';

      const outputPath = safeTempPath(FORMAT_CONFIG[format].ext);
      const startedAt = Date.now();
      let usedStreamCopy = false;

      const cleanup = () => {
        safeUnlink(uploaded.path);
        safeUnlink(outputPath);
      };

      try {
        let converted = false;

        // Ultra-fast stream copy path when requested for compatible containers
        if (
          streamCopy &&
          (format === 'm4a' || format === 'mp3' || format === 'ogg')
        ) {
          try {
            const copyArgs = [
              '-y',
              '-threads',
              '0',
              '-i',
              uploaded.path,
              '-vn',
              '-sn',
              '-dn',
              '-c:a',
              'copy',
              ...(format === 'm4a' ? ['-movflags', '+faststart'] : []),
              outputPath,
            ];
            await execFileAsync('ffmpeg', copyArgs, {
              timeout: 180_000,
              maxBuffer: 10 * 1024 * 1024,
            });
            converted = true;
            usedStreamCopy = true;
          } catch {
            // Codec inside video is incompatible with direct copy into target container;
            // fall through to high-speed multi-threaded encoding.
            safeUnlink(outputPath);
          }
        }

        if (!converted) {
          const codecArgs = buildCodecArgs(format, bitrate, sampleRate, channels);
          const args = [
            '-y',
            '-threads',
            '0',
            '-i',
            uploaded.path,
            '-vn',
            '-sn',
            '-dn',
            ...codecArgs,
            outputPath,
          ];
          await execFileAsync('ffmpeg', args, {
            timeout: 240_000,
            maxBuffer: 10 * 1024 * 1024,
          });
        }

        const [stat, outDuration] = await Promise.all([
          fs.promises.stat(outputPath),
          probeDuration(outputPath),
        ]);
        const elapsedMs = Date.now() - startedAt;
        const downloadName = sanitizeHeaderFilename(
          uploaded.originalname,
          FORMAT_CONFIG[format].ext,
        );

        res.setHeader('Content-Type', FORMAT_CONFIG[format].mime);
        res.setHeader('Content-Length', String(stat.size));
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('X-Processing-Ms', String(elapsedMs));
        res.setHeader('X-Output-Duration', outDuration.toFixed(3));
        res.setHeader('X-Stream-Copied', usedStreamCopy ? 'true' : 'false');
        res.setHeader(
          'Content-Disposition',
          `attachment; filename*=UTF-8''${encodeURIComponent(downloadName)}`,
        );

        const stream = fs.createReadStream(outputPath);
        stream.on('error', () => {
          cleanup();
          if (!res.headersSent) {
            res.status(500).json({error: 'خطا در ارسال فایل خروجی.'});
          }
        });
        res.on('close', cleanup);
        res.on('finish', cleanup);
        stream.pipe(res);
      } catch (err) {
        cleanup();
        const detail =
          err instanceof Error ? err.message.slice(0, 200) : 'FFmpeg error';
        res.status(422).json({
          error:
            'فایل انتخابی دارای جریان صوتی معتبر نیست یا پردازش آن ناموفق بود.',
          detail,
        });
      }
    },
  );

  // Precision multi-clip audio cut/trim & append/merge endpoint
  app.post(
    '/api/edit',
    upload.array('files', 12),
    async (req: Request, res: Response) => {
      const files = (req.files as Express.Multer.File[]) || [];
      if (files.length === 0) {
        res.status(400).json({error: 'حداقل یک فایل صوتی برای ویرایش لازم است.'});
        return;
      }

      const format = parseFormat(req.body?.format);
      const bitrate = parseBitrate(req.body?.bitrate);
      const sampleRate = parseSampleRate(req.body?.sampleRate);
      const channels = parseChannels(req.body?.channels);
      const outputPath = safeTempPath(FORMAT_CONFIG[format].ext);
      const startedAt = Date.now();

      const cleanup = () => {
        for (const f of files) {
          safeUnlink(f.path);
        }
        safeUnlink(outputPath);
      };

      try {
        let segments: EditSegmentInput[] = [];
        if (typeof req.body?.segments === 'string') {
          const parsed = JSON.parse(req.body.segments);
          if (Array.isArray(parsed)) {
            segments = parsed;
          }
        }

        if (segments.length === 0) {
          segments = files.map((_, idx) => ({
            fileIndex: idx,
            start: 0,
            end: 0,
            mode: 'keep' as const,
          }));
        }

        const durations = await Promise.all(
          files.map((f) => probeDuration(f.path)),
        );

        const channelLayout = channels === '1' ? 'mono' : 'stereo';
        const inputArgs: string[] = [];
        for (const f of files) {
          inputArgs.push('-i', f.path);
        }

        const filterParts: string[] = [];
        const concatLabels: string[] = [];
        let partCounter = 0;

        for (const seg of segments) {
          const idx = Number(seg.fileIndex);
          if (!Number.isInteger(idx) || idx < 0 || idx >= files.length) {
            continue;
          }
          const fileDur = durations[idx] || 0;
          const rawStart = Number(seg.start);
          const rawEnd = Number(seg.end);
          const start =
            Number.isFinite(rawStart) && rawStart >= 0
              ? Math.min(rawStart, fileDur || rawStart)
              : 0;
          const end =
            Number.isFinite(rawEnd) && rawEnd > start
              ? fileDur > 0
                ? Math.min(rawEnd, fileDur)
                : rawEnd
              : fileDur;
          const mode = seg.mode === 'remove' ? 'remove' : 'keep';

          if (mode === 'keep') {
            const label = `p${partCounter++}`;
            if (end > start + 0.01) {
              filterParts.push(
                `[${idx}:a]atrim=start=${start.toFixed(3)}:end=${end.toFixed(3)},asetpts=PTS-STARTPTS,aresample=${sampleRate},aformat=channel_layouts=${channelLayout}[${label}]`,
              );
            } else {
              filterParts.push(
                `[${idx}:a]asetpts=PTS-STARTPTS,aresample=${sampleRate},aformat=channel_layouts=${channelLayout}[${label}]`,
              );
            }
            concatLabels.push(`[${label}]`);
          } else {
            // Remove [start, end] -> keep [0, start] + [end, fileDur]
            if (start > 0.02) {
              const labelA = `p${partCounter++}`;
              filterParts.push(
                `[${idx}:a]atrim=start=0:end=${start.toFixed(3)},asetpts=PTS-STARTPTS,aresample=${sampleRate},aformat=channel_layouts=${channelLayout}[${labelA}]`,
              );
              concatLabels.push(`[${labelA}]`);
            }
            if (fileDur > end + 0.02) {
              const labelB = `p${partCounter++}`;
              filterParts.push(
                `[${idx}:a]atrim=start=${end.toFixed(3)}:end=${fileDur.toFixed(3)},asetpts=PTS-STARTPTS,aresample=${sampleRate},aformat=channel_layouts=${channelLayout}[${labelB}]`,
              );
              concatLabels.push(`[${labelB}]`);
            }
          }
        }

        if (concatLabels.length === 0) {
          cleanup();
          res.status(400).json({
            error: 'بازه انتخابی خالی است؛ بخشی از صدا برای خروجی باقی نمانده است.',
          });
          return;
        }

        let filterComplex: string;
        if (concatLabels.length === 1) {
          filterComplex = `${filterParts[0].replace(/\[p0\]$/, '[outa]')}`;
        } else {
          filterComplex = `${filterParts.join(';')};${concatLabels.join('')}concat=n=${concatLabels.length}:v=0:a=1[outa]`;
        }

        const codecArgs = buildCodecArgs(format, bitrate, sampleRate, channels);
        const args = [
          '-y',
          '-threads',
          '0',
          ...inputArgs,
          '-filter_complex',
          filterComplex,
          '-map',
          '[outa]',
          ...codecArgs,
          outputPath,
        ];

        await execFileAsync('ffmpeg', args, {
          timeout: 240_000,
          maxBuffer: 10 * 1024 * 1024,
        });

        const [stat, outDuration] = await Promise.all([
          fs.promises.stat(outputPath),
          probeDuration(outputPath),
        ]);
        const elapsedMs = Date.now() - startedAt;
        const downloadName = sanitizeHeaderFilename(
          String(req.body?.outputName || 'sedapardaz-edited'),
          FORMAT_CONFIG[format].ext,
        );

        res.setHeader('Content-Type', FORMAT_CONFIG[format].mime);
        res.setHeader('Content-Length', String(stat.size));
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('X-Processing-Ms', String(elapsedMs));
        res.setHeader('X-Output-Duration', outDuration.toFixed(3));
        res.setHeader(
          'Content-Disposition',
          `attachment; filename*=UTF-8''${encodeURIComponent(downloadName)}`,
        );

        const stream = fs.createReadStream(outputPath);
        stream.on('error', () => {
          cleanup();
          if (!res.headersSent) {
            res.status(500).json({error: 'خطا در ارسال فایل ویرایش‌شده.'});
          }
        });
        res.on('close', cleanup);
        res.on('finish', cleanup);
        stream.pipe(res);
      } catch (err) {
        cleanup();
        const detail =
          err instanceof Error ? err.message.slice(0, 200) : 'Edit failed';
        res.status(422).json({
          error: 'خطا در ویرایش یا ادغام فایل‌های صوتی.',
          detail,
        });
      }
    },
  );

  // Ready-to-build Android APK (Capacitor + Bubblewrap TWA) packaging bundle
  app.get('/api/apk-bundle', async (req: Request, res: Response) => {
    try {
      const configuredUrl = process.env.APP_URL;
      const proto = req.headers['x-forwarded-proto'] === 'https' ? 'https' : req.protocol;
      const rawHost = String(req.headers['x-forwarded-host'] || req.get('host') || 'localhost:3000');
      const safeHost = rawHost.replace(/[^a-zA-Z0-9.\-:]/g, '');
      const appUrl =
        configuredUrl && /^https?:\/\//i.test(configuredUrl)
          ? configuredUrl.replace(/\/$/, '')
          : `${proto}://${safeHost}`;

      const hostOnly = appUrl.replace(/^https?:\/\//, '').split('/')[0];
      const zip = new JSZip();

      zip.file(
        'capacitor.config.ts',
        `import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'ir.sedapardaz.app',
  appName: 'صداپرداز',
  webDir: 'dist',
  server: {
    url: '${appUrl}',
    cleartext: false,
  },
  android: {
    backgroundColor: '#09111A',
    allowMixedContent: false,
  },
};

export default config;
`,
      );

      zip.file(
        'twa-manifest.json',
        JSON.stringify(
          {
            packageId: 'ir.sedapardaz.app',
            host: hostOnly,
            name: 'صداپرداز — ویرایش و تبدیل صوت',
            launcherName: 'صداپرداز',
            display: 'standalone',
            themeColor: '#09111A',
            themeColorDark: '#09111A',
            navigationColor: '#09111A',
            navigationColorDark: '#09111A',
            backgroundColor: '#09111A',
            enableNotifications: false,
            startUrl: '/',
            iconUrl: `${appUrl}/pwa-512x512.png`,
            maskableIconUrl: `${appUrl}/pwa-maskable-512x512.png`,
            splashScreenFadeOutDuration: 300,
            signingKey: {
              path: './android.keystore',
              alias: 'sedapardaz',
            },
            appVersionName: '1.0.0',
            appVersionCode: 1,
            fallbackType: 'customtabs',
            enableSiteSettingsShortcut: true,
            isChromeOSOnly: false,
            orientation: 'default',
          },
          null,
          2,
        ),
      );

      zip.file(
        'package.json',
        JSON.stringify(
          {
            name: 'sedapardaz-android-apk',
            version: '1.0.0',
            private: true,
            scripts: {
              'apk:twa': 'npx @bubblewrap/cli build',
              'apk:capacitor':
                'npx cap add android && npx cap sync android && cd android && ./gradlew assembleRelease',
            },
            devDependencies: {
              '@bubblewrap/cli': '^1.22.0',
              '@capacitor/android': '^6.1.0',
              '@capacitor/cli': '^6.1.0',
              '@capacitor/core': '^6.1.0',
            },
          },
          null,
          2,
        ),
      );

      zip.file(
        'build-apk.sh',
        `#!/usr/bin/env bash
set -euo pipefail

echo "=== SedaPardaz (صداپرداز) Android APK Builder ==="
echo "1) Installing dependencies..."
npm install

echo "2) Building signed APK via Bubblewrap (TWA)..."
npx @bubblewrap/cli update
npx @bubblewrap/cli build

echo "Done! Your APK is ready: app-release-signed.apk"
`,
      );

      zip.file(
        '.github/workflows/build-apk.yml',
        `name: Build SedaPardaz Android APK

on:
  workflow_dispatch:
  push:
    branches: [ main ]

jobs:
  build-apk:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-java@v4
        with:
          distribution: temurin
          java-version: '17'
      - uses: actions/setup-node@v4
        with:
          node-version: '20'
      - name: Generate Android signing keystore and build APK
        env:
          KEYSTORE_PASS: \${{ secrets.KEYSTORE_PASSWORD }}
        run: |
          PASS="\${KEYSTORE_PASS:-\$(openssl rand -hex 16)}"
          keytool -genkeypair -v -keystore android.keystore -alias sedapardaz -keyalg RSA -keysize 2048 -validity 10000 -storepass "\$PASS" -keypass "\$PASS" -dname "CN=SedaPardaz, O=SedaPardaz, C=IR"
          npm install
          npx @bubblewrap/cli update --skipPwaValidation
          BUBBLEWRAP_KEYSTORE_PASSWORD="\$PASS" BUBBLEWRAP_KEY_PASSWORD="\$PASS" npx @bubblewrap/cli build --skipPwaValidation
      - name: Upload SedaPardaz APK Artifact
        uses: actions/upload-artifact@v4
        with:
          name: sedapardaz-android-apk
          path: app-release-signed.apk
`,
      );

      zip.file(
        'README-FA.md',
        `# راهنمای ساخت فایل APK اپلیکیشن صداپرداز (SedaPardaz)

این بسته شامل تنظیمات کامل برای تولید فایل نصبی اندروید (\`.apk\`) از اپلیکیشن **صداپرداز** به سه روش استاندارد است:

## روش ۱: سریع‌ترین روش (بدون کدنویسی — PWABuilder)
1. وارد سایت \`https://www.pwabuilder.com\` شوید.
2. آدرس اپلیکیشن را وارد کنید:
   \`${appUrl}\`
3. گزینه **Package for Stores > Android** را بزنید و فایل \`.apk\` آماده نصب را مستقیم دانلود کنید.

## روش ۲: ساخت ابری خودکار بدون نصب Android Studio (GitHub Actions)
1. محتوای این فایل ZIP را در یک مخزن (Repository) جدید در GitHub قرار دهید.
2. از تب **Actions** گزینه **Build SedaPardaz Android APK > Run workflow** را بزنید.
3. پس از حدود ۲ دقیقه، فایل آماده \`app-release-signed.apk\` را از بخش Artifacts دانلود و روی گوشی نصب کنید.

## روش ۳: ساخت محلی با Bubblewrap یا Android Studio
پیش‌نیازها: Node.js 18+ و Java JDK 17.
\`\`\`bash
npm install
npx @bubblewrap/cli init --manifest="${appUrl}/manifest.webmanifest"
npx @bubblewrap/cli build
\`\`\`
یا با Capacitor:
\`\`\`bash
npm install
npx cap add android
npx cap open android
\`\`\`
`,
      );

      const publicDir = path.resolve(__dirname, 'public');
      for (const assetName of ['icon.svg', 'pwa-512x512.png', 'pwa-maskable-512x512.png']) {
        const assetPath = path.resolve(publicDir, assetName);
        if (fs.existsSync(assetPath)) {
          zip.file(`assets/${assetName}`, fs.readFileSync(assetPath));
        }
      }

      const buffer = await zip.generateAsync({type: 'nodebuffer'});
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Length', String(buffer.length));
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader(
        'Content-Disposition',
        'attachment; filename="sedapardaz-apk-kit.zip"',
      );
      res.send(buffer);
    } catch {
      res.status(500).json({error: 'خطا در آماده‌سازی بسته ساخت APK.'});
    }
  });

  // Multer & API error middleware
  app.use(
    (err: unknown, _req: Request, res: Response, next: NextFunction) => {
      if (err instanceof multer.MulterError) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          res
            .status(413)
            .json({error: 'حجم فایل انتخابی بیش از سقف مجاز ۲۰۰ مگابایت است.'});
          return;
        }
        res.status(400).json({error: `خطای بارگذاری فایل: ${err.message}`});
        return;
      }
      next(err);
    },
  );

  // Mount Vite dev middleware or production static build
  if (process.env.NODE_ENV !== 'production') {
    const {createServer: createViteServer} = await import('vite');
    const vite = await createViteServer({
      server: {middlewareMode: true},
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (req: Request, res: Response, next: NextFunction) => {
      if (req.path.startsWith('/api/')) {
        next();
        return;
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`SedaPardaz server running on http://0.0.0.0:${PORT}`);
  });
}

createApp();
