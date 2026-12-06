import {FFFSType, FFmpeg} from '@ffmpeg/ffmpeg';
import {fetchFile, toBlobURL} from '@ffmpeg/util';
import type {AudioExportOptions, AudioFormat, EditorClip} from '../types/audio';

/**
 * Offline FFmpeg (WebAssembly) engine.
 *
 * Notes on the design:
 *  - The FFmpeg worker is a module worker, so it needs the ESM build of
 *    ffmpeg-core (served from /ffmpeg/). The UMD build cannot be imported there.
 *  - There is ONE wasm instance with ONE virtual file system, so jobs are run
 *    strictly one after another (see `runExclusive`) and every job uses unique
 *    file names. Running two jobs in parallel used to corrupt each other.
 */

const CORE_BASE = '/ffmpeg';

let engine: FFmpeg | null = null;
let loading: Promise<FFmpeg> | null = null;
let queue: Promise<unknown> = Promise.resolve();
let jobCounter = 0;

export class ConversionAbortedError extends Error {
  constructor() {
    super('عملیات توسط کاربر لغو شد.');
    this.name = 'ConversionAbortedError';
  }
}

async function loadEngine(): Promise<FFmpeg> {
  if (engine) return engine;
  if (!loading) {
    loading = (async () => {
      const instance = new FFmpeg();
      const base = new URL(`${CORE_BASE}/`, window.location.href).href;
      let coreURL: string;
      let wasmURL: string;
      try {
        [coreURL, wasmURL] = await Promise.all([
          toBlobURL(`${base}ffmpeg-core.js`, 'text/javascript'),
          toBlobURL(`${base}ffmpeg-core.wasm`, 'application/wasm'),
        ]);
      } catch {
        throw new Error(
          'فایل‌های موتور تبدیل صدا (FFmpeg) بارگذاری نشد. اتصال را بررسی کنید یا برنامه را یک‌بار دیگر باز کنید.',
        );
      }
      try {
        await instance.load({coreURL, wasmURL});
      } catch {
        throw new Error('راه‌اندازی موتور تبدیل صدا (FFmpeg) ناموفق بود.');
      }
      engine = instance;
      return instance;
    })().catch((error) => {
      loading = null;
      throw error;
    });
  }
  return loading;
}

function resetEngine(): void {
  try {
    engine?.terminate();
  } catch {
    // ignore
  }
  engine = null;
  loading = null;
}

/** Runs jobs one at a time on the shared FFmpeg instance. */
function runExclusive<T>(task: () => Promise<T>): Promise<T> {
  const result = queue.then(task, task);
  queue = result.catch(() => undefined);
  return result;
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw new ConversionAbortedError();
}

function mimeFor(format: AudioFormat): string {
  switch (format) {
    case 'mp3':
      return 'audio/mpeg';
    case 'm4a':
      return 'audio/mp4';
    case 'ogg':
      return 'audio/ogg';
    case 'flac':
      return 'audio/flac';
    case 'wav':
      return 'audio/wav';
  }
}

function outputArgs(options: AudioExportOptions): string[] {
  const args: string[] = [
    '-ar',
    String(options.sampleRate),
    '-ac',
    String(options.channels),
  ];
  const lossy = options.bitrate === 'lossless' ? null : options.bitrate;
  switch (options.format) {
    case 'mp3':
      args.push('-c:a', 'libmp3lame', '-b:a', lossy ?? '320k');
      break;
    case 'm4a':
      args.push('-c:a', 'aac', '-b:a', lossy ?? '256k', '-movflags', '+faststart');
      break;
    case 'ogg':
      args.push('-c:a', 'libvorbis', '-b:a', lossy ?? '256k');
      break;
    case 'flac':
      args.push('-c:a', 'flac');
      break;
    case 'wav':
      args.push('-c:a', 'pcm_s16le');
      break;
  }
  return args;
}

interface ProbeInfo {
  audioCodec: string | null;
  duration: number;
}

/** Runs `ffmpeg -i file` and reads codec/duration from its log output. */
async function probe(ffmpeg: FFmpeg, inputPath: string): Promise<ProbeInfo> {
  const lines: string[] = [];
  const onLog = ({message}: {message: string}) => lines.push(message);
  ffmpeg.on('log', onLog);
  try {
    // Exit code is non-zero here (no output file) — that is expected.
    await ffmpeg.exec(['-hide_banner', '-i', inputPath]);
  } catch {
    // ignore
  } finally {
    ffmpeg.off('log', onLog);
  }
  const text = lines.join('\n');
  const codec = /Stream #\d+:\d+[^\n]*?: Audio: ([a-z0-9_]+)/i.exec(text)?.[1] ?? null;
  const dur = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(text);
  const duration = dur ? Number(dur[1]) * 3600 + Number(dur[2]) * 60 + Number(dur[3]) : 0;
  return {audioCodec: codec ? codec.toLowerCase() : null, duration};
}

/** Source codec -> output container that can hold it without re-encoding. */
function canStreamCopy(codec: string | null, format: AudioFormat): boolean {
  if (!codec) return false;
  switch (format) {
    case 'mp3':
      return codec === 'mp3';
    case 'm4a':
      return codec === 'aac';
    case 'flac':
      return codec === 'flac';
    case 'ogg':
      return codec === 'vorbis';
    case 'wav':
      return codec === 'pcm_s16le';
  }
}

interface MountedInput {
  path: string;
  cleanup: () => Promise<void>;
}

/**
 * Makes a File readable by FFmpeg. Prefers WORKERFS (no copy into wasm memory,
 * important for 200 MB files) and falls back to writing the file.
 */
async function provideInput(ffmpeg: FFmpeg, file: File, id: string): Promise<MountedInput> {
  const safe = new File([file], 'media', {type: file.type});
  const dir = `/in-${id}`;
  try {
    await ffmpeg.createDir(dir);
    await ffmpeg.mount(FFFSType.WORKERFS, {files: [safe]}, dir);
    return {
      path: `${dir}/media`,
      cleanup: async () => {
        await ffmpeg.unmount(dir).catch(() => undefined);
        await ffmpeg.deleteDir(dir).catch(() => undefined);
      },
    };
  } catch {
    await ffmpeg.unmount(dir).catch(() => undefined);
    await ffmpeg.deleteDir(dir).catch(() => undefined);
  }
  const name = `in-${id}.bin`;
  await ffmpeg.writeFile(name, await fetchFile(file));
  return {
    path: name,
    cleanup: async () => {
      await ffmpeg.deleteFile(name).catch(() => undefined);
    },
  };
}

async function readOutput(ffmpeg: FFmpeg, name: string, format: AudioFormat): Promise<Blob> {
  const data = await ffmpeg.readFile(name);
  if (typeof data === 'string' || data.byteLength === 0) {
    throw new Error('خروجی پردازش صوتی معتبر نیست.');
  }
  const copy = new Uint8Array(data.byteLength);
  copy.set(data);
  return new Blob([copy.buffer], {type: mimeFor(format)});
}

function friendlyExecError(logs: string[], fallback: string): string {
  const text = logs.join('\n');
  if (/Output file does not contain any stream|Stream map '0:a:0' matches no streams/i.test(text)) {
    return 'این فایل هیچ ترک صوتی ندارد.';
  }
  if (/Invalid data found when processing input|moov atom not found/i.test(text)) {
    return 'فایل ورودی خراب یا ناقص است و خوانده نشد.';
  }
  if (/Cannot allocate memory|memory access out of bounds|out of memory/i.test(text)) {
    return 'حافظه برای پردازش این فایل کافی نبود. فایل کوچک‌تری را امتحان کنید.';
  }
  return fallback;
}

/** Attaches progress + log listeners for one job and returns a detach function. */
function attachListeners(
  ffmpeg: FFmpeg,
  onProgress: (fraction: number) => void,
  logs: string[],
): () => void {
  const progress = ({progress: p}: {progress: number}) => {
    if (Number.isFinite(p)) onProgress(Math.max(0, Math.min(1, p)));
  };
  const log = ({message}: {message: string}) => {
    logs.push(message);
    if (logs.length > 200) logs.shift();
  };
  ffmpeg.on('progress', progress);
  ffmpeg.on('log', log);
  return () => {
    ffmpeg.off('progress', progress);
    ffmpeg.off('log', log);
  };
}

/** exec() that can be cancelled; cancelling terminates the worker and resets the engine. */
async function execAbortable(
  ffmpeg: FFmpeg,
  args: string[],
  signal?: AbortSignal,
): Promise<number> {
  throwIfAborted(signal);
  const onAbort = () => resetEngine();
  signal?.addEventListener('abort', onAbort, {once: true});
  try {
    const code = await ffmpeg.exec(args);
    throwIfAborted(signal);
    return code;
  } catch (error) {
    if (signal?.aborted) throw new ConversionAbortedError();
    throw error;
  } finally {
    signal?.removeEventListener('abort', onAbort);
  }
}

async function probeDurationFromMedia(file: File): Promise<number> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const media = document.createElement(file.type.startsWith('video/') ? 'video' : 'audio');
    media.preload = 'metadata';
    const finish = (value: number) => {
      URL.revokeObjectURL(url);
      resolve(Number.isFinite(value) && value > 0 ? value : 0);
    };
    const timer = window.setTimeout(() => finish(0), 4000);
    media.onloadedmetadata = () => {
      window.clearTimeout(timer);
      finish(media.duration);
    };
    media.onerror = () => {
      window.clearTimeout(timer);
      finish(0);
    };
    media.src = url;
  });
}

export function convertOffline(
  file: File,
  options: AudioExportOptions,
  onProgress: (percent: number) => void,
  signal?: AbortSignal,
): Promise<{blob: Blob; duration: number; streamCopied: boolean}> {
  return runExclusive(async () => {
    throwIfAborted(signal);
    onProgress(5);
    const ffmpeg = await loadEngine();
    throwIfAborted(signal);
    onProgress(12);

    const id = String(++jobCounter);
    const output = `out-${id}.${options.format}`;
    const logs: string[] = [];
    const detach = attachListeners(ffmpeg, (p) => onProgress(20 + Math.round(p * 70)), logs);
    let input: MountedInput | null = null;
    try {
      input = await provideInput(ffmpeg, file, id);
      throwIfAborted(signal);

      const info = await probe(ffmpeg, input.path);
      if (!info.audioCodec) {
        throw new Error('این فایل هیچ ترک صوتی ندارد.');
      }
      onProgress(18);

      const base = ['-y', '-i', input.path, '-map', '0:a:0', '-vn', '-sn', '-dn'];
      let streamCopied = false;
      let exitCode = -1;

      if (options.streamCopy && canStreamCopy(info.audioCodec, options.format)) {
        const copyArgs = [...base, '-c:a', 'copy'];
        if (options.format === 'm4a') copyArgs.push('-movflags', '+faststart');
        exitCode = await execAbortable(ffmpeg, [...copyArgs, output], signal);
        streamCopied = exitCode === 0;
        if (!streamCopied) await ffmpeg.deleteFile(output).catch(() => undefined);
      }

      if (!streamCopied) {
        exitCode = await execAbortable(ffmpeg, [...base, ...outputArgs(options), output], signal);
      }
      if (exitCode !== 0) {
        throw new Error(friendlyExecError(logs, 'استخراج یا تبدیل صدا از این فایل ناموفق بود.'));
      }

      onProgress(96);
      const blob = await readOutput(ffmpeg, output, options.format);
      const duration = info.duration || (await probeDurationFromMedia(file));
      onProgress(100);
      return {blob, duration, streamCopied};
    } catch (error) {
      if (signal?.aborted) throw new ConversionAbortedError();
      throw error;
    } finally {
      detach();
      if (engine === ffmpeg) {
        await input?.cleanup().catch(() => undefined);
        await ffmpeg.deleteFile(output).catch(() => undefined);
      }
    }
  });
}

export function editOffline(
  clips: EditorClip[],
  options: AudioExportOptions,
  onProgress: (percent: number) => void,
  signal?: AbortSignal,
): Promise<{blob: Blob; duration: number}> {
  return runExclusive(async () => {
    throwIfAborted(signal);
    onProgress(5);
    const ffmpeg = await loadEngine();
    throwIfAborted(signal);
    onProgress(12);

    const id = String(++jobCounter);
    const output = `edit-${id}.${options.format}`;
    const logs: string[] = [];
    const detach = attachListeners(ffmpeg, (p) => onProgress(20 + Math.round(p * 70)), logs);
    const inputs: MountedInput[] = [];
    try {
      const filters: string[] = [];
      const labels: string[] = [];
      const layout = options.channels === '1' ? 'mono' : 'stereo';

      for (let i = 0; i < clips.length; i++) {
        const clip = clips[i];
        inputs.push(await provideInput(ffmpeg, clip.file, `${id}-${i}`));
        const segments =
          clip.mode === 'keep'
            ? [[clip.trimStart, clip.trimEnd]]
            : [
                [0, clip.trimStart],
                [clip.trimEnd, clip.duration],
              ];
        for (const [start, end] of segments) {
          if (end - start <= 0.02) continue;
          const label = `a${labels.length}`;
          // aformat normalises sample-rate/channels so clips with different
          // formats can be concatenated (concat fails on mismatched inputs).
          filters.push(
            `[${i}:a:0]atrim=start=${Math.max(0, start).toFixed(3)}:end=${Math.max(0, end).toFixed(3)},` +
              `asetpts=PTS-STARTPTS,aformat=sample_rates=${options.sampleRate}:channel_layouts=${layout}[${label}]`,
          );
          labels.push(label);
        }
      }
      if (!labels.length) throw new Error('بازه انتخابی خالی است.');

      const graph =
        filters.join(';') +
        ';' +
        labels.map((label) => `[${label}]`).join('') +
        `concat=n=${labels.length}:v=0:a=1[outa]`;

      const args = ['-y'];
      for (const input of inputs) args.push('-i', input.path);
      args.push('-filter_complex', graph, '-map', '[outa]', ...outputArgs(options), output);

      const exitCode = await execAbortable(ffmpeg, args, signal);
      if (exitCode !== 0) {
        throw new Error(friendlyExecError(logs, 'ویرایش آفلاین فایل صوتی ناموفق بود.'));
      }

      onProgress(96);
      const blob = await readOutput(ffmpeg, output, options.format);
      const duration = clips.reduce(
        (sum, clip) =>
          sum +
          (clip.mode === 'keep'
            ? Math.max(0, clip.trimEnd - clip.trimStart)
            : Math.max(0, clip.duration - (clip.trimEnd - clip.trimStart))),
        0,
      );
      onProgress(100);
      return {blob, duration};
    } catch (error) {
      if (signal?.aborted) throw new ConversionAbortedError();
      throw error;
    } finally {
      detach();
      if (engine === ffmpeg) {
        await Promise.all(inputs.map((input) => input.cleanup().catch(() => undefined)));
        await ffmpeg.deleteFile(output).catch(() => undefined);
      }
    }
  });
}
