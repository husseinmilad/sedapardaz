import {
  type AudioExportOptions,
  type AudioFormat,
  type EditorClip,
  MAX_FILE_SIZE_BYTES,
} from '../types/audio';

const API_BASE = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '');

function apiUrl(endpoint: string): string {
  return `${API_BASE}${endpoint}`;
}

export function validateMediaFile(file: File): string | null {
  if (file.size > MAX_FILE_SIZE_BYTES) {
    return `حجم فایل «${file.name}» بیش از سقف مجاز ۲۰۰ مگابایت است.`;
  }
  const hasMediaMime =
    file.type.startsWith('audio/') || file.type.startsWith('video/');
  const ext = file.name.split('.').pop()?.toLowerCase() || '';
  const allowedExts = new Set([
    'mp3',
    'wav',
    'm4a',
    'aac',
    'ogg',
    'flac',
    'opus',
    'wma',
    'mp4',
    'mkv',
    'mov',
    'webm',
    'avi',
    '3gp',
    'm4v',
    'mpeg',
    'mpg',
  ]);
  if (!hasMediaMime && !allowedExts.has(ext)) {
    return `فرمت فایل «${file.name}» پشتیبانی نمی‌شود. لطفاً فایل صوتی یا ویدیویی انتخاب کنید.`;
  }
  return null;
}

function probeMediaElementDuration(file: File): Promise<number> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const el = document.createElement(
      file.type.startsWith('video/') ? 'video' : 'audio',
    );
    el.preload = 'metadata';
    const done = (dur: number) => {
      URL.revokeObjectURL(url);
      resolve(Number.isFinite(dur) && dur > 0 ? dur : 0);
    };
    el.onloadedmetadata = () => done(el.duration);
    el.onerror = () => done(0);
    el.src = url;
  });
}

async function computeByteSamplePeaks(
  file: File,
  barCount: number,
): Promise<number[]> {
  // Memory-safe fallback waveform envelope for 60MB-200MB files
  const sampleSliceSize = Math.min(file.size, 256 * 1024);
  const step = Math.max(1, Math.floor(file.size / barCount));
  const peaks: number[] = [];

  if (file.size <= sampleSliceSize) {
    const buf = new Uint8Array(await file.arrayBuffer());
    const block = Math.max(1, Math.floor(buf.length / barCount));
    for (let i = 0; i < barCount; i++) {
      let acc = 0;
      const start = i * block;
      const end = Math.min(buf.length, start + block);
      for (let j = start; j < end; j += 4) {
        acc += Math.abs(buf[j] - 128);
      }
      const norm = acc / Math.max(1, (end - start) / 4) / 128;
      peaks.push(Math.max(0.14, Math.min(0.96, norm * 1.45)));
    }
    return peaks;
  }

  for (let i = 0; i < barCount; i++) {
    const offset = Math.min(file.size - 256, i * step);
    const chunk = await file.slice(offset, offset + 256).arrayBuffer();
    const bytes = new Uint8Array(chunk);
    let acc = 0;
    for (let j = 0; j < bytes.length; j++) {
      acc += Math.abs(bytes[j] - 128);
    }
    const norm = acc / Math.max(1, bytes.length) / 128;
    peaks.push(Math.max(0.16, Math.min(0.95, 0.25 + norm * 1.15)));
  }
  return peaks;
}

export async function analyzeAudioWaveform(
  file: File,
  barCount = 160,
): Promise<{duration: number; peaks: number[]}> {
  // For files <= 45MB, decode exact PCM audio peaks via Web Audio API
  if (file.size <= 45 * 1024 * 1024) {
    try {
      const arrayBuf = await file.arrayBuffer();
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as {webkitAudioContext: typeof AudioContext})
          .webkitAudioContext;
      const ctx = new AudioCtx();
      try {
        const audioBuffer = await ctx.decodeAudioData(arrayBuf.slice(0));
        const channel = audioBuffer.getChannelData(0);
        const blockSize = Math.max(1, Math.floor(channel.length / barCount));
        const peaks: number[] = [];
        let maxPeak = 0.01;
        for (let i = 0; i < barCount; i++) {
          let peak = 0;
          const start = i * blockSize;
          const end = Math.min(channel.length, start + blockSize);
          const stride = Math.max(1, Math.floor((end - start) / 120));
          for (let j = start; j < end; j += stride) {
            const amp = Math.abs(channel[j]);
            if (amp > peak) peak = amp;
          }
          peaks.push(peak);
          if (peak > maxPeak) maxPeak = peak;
        }
        const normalized = peaks.map((p) =>
          Math.max(0.08, Math.min(1, p / maxPeak)),
        );
        return {duration: audioBuffer.duration, peaks: normalized};
      } finally {
        await ctx.close().catch(() => {});
      }
    } catch {
      // Fall back cleanly for video containers or large/unusual codecs
    }
  }

  const [duration, peaks] = await Promise.all([
    probeMediaElementDuration(file),
    computeByteSamplePeaks(file, barCount),
  ]);
  return {duration: duration || 1, peaks};
}

function encodeAudioBufferToWav(buffer: AudioBuffer): Blob {
  const numChannels = Math.min(2, buffer.numberOfChannels);
  const sampleRate = buffer.sampleRate;
  const numFrames = buffer.length;
  const bytesPerSample = 2;
  const blockAlign = numChannels * bytesPerSample;
  const dataSize = numFrames * blockAlign;
  const out = new ArrayBuffer(44 + dataSize);
  const view = new DataView(out);

  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) {
      view.setUint8(offset + i, s.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  const channels: Float32Array[] = [];
  for (let c = 0; c < numChannels; c++) {
    channels.push(buffer.getChannelData(c));
  }

  let offset = 44;
  for (let i = 0; i < numFrames; i++) {
    for (let c = 0; c < numChannels; c++) {
      const sample = Math.max(-1, Math.min(1, channels[c][i]));
      view.setInt16(
        offset,
        sample < 0 ? sample * 0x8000 : sample * 0x7fff,
        true,
      );
      offset += 2;
    }
  }
  return new Blob([out], {type: 'audio/wav'});
}

export interface ConvertResult {
  blob: Blob;
  elapsedMs: number;
  duration: number;
  streamCopied: boolean;
  actualFormat: AudioFormat;
  usedOfflineFallback?: boolean;
}

export async function convertMediaViaServer(\n  file: File,\n  options: AudioExportOptions,\n  onProgress: (percent: number, stage: 'uploading' | 'processing') => void,\n  abortSignal?: AbortSignal,\n): Promise<ConvertResult> {\n  if (abortSignal?.aborted) throw new Error('عملیات توسط کاربر لغو شد.');\n  const startedAt = Date.now();\n  const result = await convertOffline(file, options, (percent) => {\n    if (abortSignal?.aborted) throw new Error('عملیات توسط کاربر لغو شد.');\n    onProgress(percent, 'processing');\n  });\n  return {\n    blob: result.blob,\n    elapsedMs: Date.now() - startedAt,\n    duration: result.duration,\n    streamCopied: false,\n    actualFormat: options.format,\n    usedOfflineFallback: true,\n  };\n}\n\nexport async function processEditedAudio(\n  clips: EditorClip[],\n  options: AudioExportOptions,\n  outputName: string,\n  onProgress: (percent: number) => void,\n): Promise<{blob: Blob; elapsedMs: number; duration: number; offlineWav?: boolean}> {\n  const startedAt = Date.now();\n  const result = await editOffline(clips, options, outputName, onProgress);\n  return {\n    blob: result.blob,\n    elapsedMs: Date.now() - startedAt,\n    duration: result.duration,\n    offlineWav: true,\n  };\n}\n\nexport function createSampleStudioAudioFile(): File {
  const sampleRate = 44100;
  const durationSec = 10;
  const totalSamples = sampleRate * durationSec;
  const left = new Float32Array(totalSamples);
  const right = new Float32Array(totalSamples);

  const chords = [
    [220.0, 277.18, 329.63, 440.0],
    [196.0, 246.94, 293.66, 392.0],
    [174.61, 220.0, 261.63, 349.23],
    [164.81, 207.65, 246.94, 329.63],
  ];

  for (let i = 0; i < totalSamples; i++) {
    const t = i / sampleRate;
    const chordIdx = Math.min(chords.length - 1, Math.floor(t / 2.5));
    const localT = t % 2.5;
    const env = Math.min(1, localT / 0.08) * Math.exp(-localT * 0.55);
    const beatPulse = 0.72 + 0.28 * Math.sin(2 * Math.PI * 2 * t);
    let sampleL = 0;
    let sampleR = 0;
    for (let n = 0; n < chords[chordIdx].length; n++) {
      const freq = chords[chordIdx][n];
      sampleL += Math.sin(2 * Math.PI * freq * t) * (0.18 / (n * 0.35 + 1));
      sampleR +=
        Math.sin(2 * Math.PI * (freq * 1.002) * t + 0.3) *
        (0.18 / (n * 0.35 + 1));
    }
    const masterFade = Math.min(1, t / 0.15) * Math.min(1, (durationSec - t) / 0.3);
    left[i] = sampleL * env * beatPulse * masterFade;
    right[i] = sampleR * env * beatPulse * masterFade;
  }

  const fakeBuf = {
    numberOfChannels: 2,
    sampleRate,
    length: totalSamples,
    getChannelData: (c: number) => (c === 0 ? left : right),
  } as unknown as AudioBuffer;

  const wavBlob = encodeAudioBufferToWav(fakeBuf);
  return new File([wavBlob], 'studio-melody-sample.wav', {type: 'audio/wav'});
}
