import {FFmpeg} from '@ffmpeg/ffmpeg';
import {fetchFile, toBlobURL} from '@ffmpeg/util';
import coreJsURL from '@ffmpeg/core/dist/umd/ffmpeg-core.js?url';
import coreWasmURL from '@ffmpeg/core/dist/umd/ffmpeg-core.wasm?url';
import type {AudioExportOptions, EditorClip} from '../types/audio';

let engine: FFmpeg | null = null;
let loading: Promise<FFmpeg> | null = null;
let progressHandler: ((percent: number) => void) | undefined;

async function getEngine(onProgress?: (percent: number) => void): Promise<FFmpeg> {
  progressHandler = onProgress;
  if (engine) return engine;
  if (!loading) {
    loading = (async () => {
      const instance = new FFmpeg();
      instance.on('progress', ({progress}) => {
        if (progressHandler && Number.isFinite(progress)) {
          progressHandler(Math.max(0, Math.min(1, progress)));
        }
      });
      const [coreURL, wasmURL] = await Promise.all([
        toBlobURL(coreJsURL, 'text/javascript'),
        toBlobURL(coreWasmURL, 'application/wasm'),
      ]);
      await instance.load({coreURL, wasmURL});
      engine = instance;
      return instance;
    })().catch((error) => {
      loading = null;
      throw error;
    });
  }
  return loading;
}

function outputArgs(options: AudioExportOptions): string[] {
  const args = ['-ar', options.sampleRate, '-ac', options.channels];
  switch (options.format) {
    case 'mp3':
      args.push('-c:a', 'libmp3lame', '-b:a', options.bitrate === 'lossless' ? '320k' : options.bitrate);
      break;
    case 'm4a':
      args.push('-c:a', 'aac', '-b:a', options.bitrate === 'lossless' ? '256k' : options.bitrate);
      break;
    case 'ogg':
      args.push('-c:a', 'libvorbis', '-q:a', '5');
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

async function writeInput(ffmpeg: FFmpeg, file: File, name: string): Promise<void> {
  await ffmpeg.writeFile(name, await fetchFile(file));
}

async function readOutput(ffmpeg: FFmpeg, name: string, mime: string): Promise<Blob> {
  const data = await ffmpeg.readFile(name);
  if (typeof data === 'string') throw new Error('خروجی پردازش صوتی معتبر نیست.');
  const copy = new Uint8Array(data.byteLength);
  copy.set(data);
  return new Blob([copy.buffer], {type: mime});
}

export async function convertOffline(
  file: File,
  options: AudioExportOptions,
  onProgress: (percent: number) => void,
): Promise<{blob: Blob; duration: number}> {
  const ffmpeg = await getEngine((p) => onProgress(15 + Math.round(p * 75)));
  const input = 'input-media';
  const output = `output.${options.format}`;
  try {
    await writeInput(ffmpeg, file, input);
    const duration = await probeDuration(file);
    const args = [
      '-y', '-i', input, '-map', '0:a:0', '-vn', '-sn', '-dn',
      ...outputArgs(options), output,
    ];
    const exitCode = await ffmpeg.exec(args);
    if (exitCode !== 0) throw new Error('استخراج یا تبدیل صدا از این فایل ناموفق بود.');
    onProgress(98);
    const mime = options.format === 'mp3' ? 'audio/mpeg' :
      options.format === 'm4a' ? 'audio/mp4' :
      options.format === 'ogg' ? 'audio/ogg' :
      options.format === 'flac' ? 'audio/flac' : 'audio/wav';
    const blob = await readOutput(ffmpeg, output, mime);
    onProgress(100);
    return {blob, duration};
  } finally {
    await Promise.all([input, output].map((name) => ffmpeg.deleteFile(name).catch(() => undefined)));
  }
}

async function probeDuration(file: File): Promise<number> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const media = document.createElement(file.type.startsWith('video/') ? 'video' : 'audio');
    media.preload = 'metadata';
    const finish = (value: number) => {
      URL.revokeObjectURL(url);
      resolve(Number.isFinite(value) && value > 0 ? value : 0);
    };
    media.onloadedmetadata = () => finish(media.duration);
    media.onerror = () => finish(0);
    media.src = url;
  });
}

export async function editOffline(
  clips: EditorClip[],
  options: AudioExportOptions,
  outputName: string,
  onProgress: (percent: number) => void,
): Promise<{blob: Blob; duration: number}> {
  const ffmpeg = await getEngine((p) => onProgress(15 + Math.round(p * 75)));
  const inputs = clips.map((_, i) => `clip-${i}`);
  const output = `edited.${options.format}`;
  const filters: string[] = [];
  const labels: string[] = [];
  try {
    for (let i = 0; i < clips.length; i++) {
      const clip = clips[i];
      await writeInput(ffmpeg, clip.file, inputs[i]);
      const segments = clip.mode === 'keep'
        ? [[clip.trimStart, clip.trimEnd]]
        : [[0, clip.trimStart], [clip.trimEnd, clip.duration]];
      for (const [start, end] of segments) {
        if (end - start <= 0.02) continue;
        const label = `a${labels.length}`;
        filters.push(`[${i}:a]atrim=start=${Math.max(0, start)}:end=${Math.max(0, end)},asetpts=PTS-STARTPTS[${label}]`);
        labels.push(label);
      }
    }
    if (!labels.length) throw new Error('بازه انتخابی خالی است.');
    const graph = filters.join(';') + ';' +
      labels.map((label) => `[${label}]`).join('') +
      `concat=n=${labels.length}:v=0:a=1[outa]`;
    const args = ['-y'];
    for (const input of inputs) args.push('-i', input);
    args.push('-filter_complex', graph, '-map', '[outa]', ...outputArgs(options), output);
    const exitCode = await ffmpeg.exec(args);
    if (exitCode !== 0) throw new Error('ویرایش آفلاین فایل صوتی ناموفق بود.');
    onProgress(98);
    const mime = options.format === 'mp3' ? 'audio/mpeg' :
      options.format === 'm4a' ? 'audio/mp4' :
      options.format === 'ogg' ? 'audio/ogg' :
      options.format === 'flac' ? 'audio/flac' : 'audio/wav';
    const blob = await readOutput(ffmpeg, output, mime);
    const duration = clips.reduce((sum, clip) => sum + (clip.mode === 'keep'
      ? Math.max(0, clip.trimEnd - clip.trimStart)
      : Math.max(0, clip.duration - (clip.trimEnd - clip.trimStart))), 0);
    onProgress(100);
    return {blob, duration};
  } finally {
    await Promise.all([...inputs, output].map((name) => ffmpeg.deleteFile(name).catch(() => undefined)));
  }
}
