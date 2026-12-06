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

async function offlineEditToWav(
  clips: EditorClip[],
): Promise<{blob: Blob; duration: number; elapsedMs: number}> {
  const startedAt = Date.now();
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as {webkitAudioContext: typeof AudioContext})
      .webkitAudioContext;
  const ctx = new AudioCtx();
  try {
    const pieces: AudioBuffer[] = [];
    let targetSampleRate = 44100;

    for (const clip of clips) {
      const decoded = await ctx.decodeAudioData(await clip.file.arrayBuffer());
      targetSampleRate = decoded.sampleRate;
      const sr = decoded.sampleRate;
      const sFrame = Math.max(0, Math.floor(clip.trimStart * sr));
      const eFrame = Math.min(decoded.length, Math.floor(clip.trimEnd * sr));

      const sliceBuffer = (from: number, to: number) => {
        const len = Math.max(0, to - from);
        if (len <= 0) return null;
        const part = ctx.createBuffer(decoded.numberOfChannels, len, sr);
        for (let ch = 0; ch < decoded.numberOfChannels; ch++) {
          part
            .getChannelData(ch)
            .set(decoded.getChannelData(ch).subarray(from, to));
        }
        return part;
      };

      if (clip.mode === 'keep') {
        const p = sliceBuffer(sFrame, eFrame);
        if (p) pieces.push(p);
      } else {
        const p1 = sliceBuffer(0, sFrame);
        const p2 = sliceBuffer(eFrame, decoded.length);
        if (p1) pieces.push(p1);
        if (p2) pieces.push(p2);
      }
    }

    const totalLen = pieces.reduce((acc, p) => acc + p.length, 0);
    if (totalLen <= 0) {
      throw new Error('بازه انتخابی خالی است.');
    }
    const merged = ctx.createBuffer(2, totalLen, targetSampleRate);
    let cursor = 0;
    for (const part of pieces) {
      for (let ch = 0; ch < 2; ch++) {
        const src = part.getChannelData(Math.min(ch, part.numberOfChannels - 1));
        merged.getChannelData(ch).set(src, cursor);
      }
      cursor += part.length;
    }

    return {
      blob: encodeAudioBufferToWav(merged),
      duration: merged.duration,
      elapsedMs: Date.now() - startedAt,
    };
  } finally {
    await ctx.close().catch(() => {});
  }
}

async function offlineConvertToWav(
  file: File,
  onProgress: (percent: number, stage: 'uploading' | 'processing') => void,
): Promise<ConvertResult> {
  const startedAt = Date.now();
  onProgress(25, 'processing');
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as {webkitAudioContext: typeof AudioContext})
      .webkitAudioContext;
  const ctx = new AudioCtx();
  try {
    const decoded = await ctx.decodeAudioData(await file.arrayBuffer());
    onProgress(75, 'processing');
    const wavBlob = encodeAudioBufferToWav(decoded);
    onProgress(100, 'processing');
    return {
      blob: wavBlob,
      elapsedMs: Date.now() - startedAt,
      duration: decoded.duration,
      streamCopied: false,
      actualFormat: 'wav',
      usedOfflineFallback: true,
    };
  } finally {
    await ctx.close().catch(() => {});
  }
}

export interface ConvertResult {
  blob: Blob;
  elapsedMs: number;
  duration: number;
  streamCopied: boolean;
  actualFormat: AudioFormat;
  usedOfflineFallback?: boolean;
}

export async function convertMediaViaServer(
  file: File,
  options: AudioExportOptions,
  onProgress: (percent: number, stage: 'uploading' | 'processing') => void,
  abortSignal?: AbortSignal,
): Promise<ConvertResult> {
  if (!navigator.onLine) {
    return offlineConvertToWav(file, onProgress);
  }

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const formData = new FormData();
    formData.append('file', file);
    formData.append('format', options.format);
    formData.append('bitrate', options.bitrate);
    formData.append('sampleRate', options.sampleRate);
    formData.append('channels', options.channels);
    formData.append('streamCopy', options.streamCopy ? 'true' : 'false');

    const startedAt = Date.now();
    let processingTicker: number | null = null;

    const clearTicker = () => {
      if (processingTicker !== null) {
        window.clearInterval(processingTicker);
        processingTicker = null;
      }
    };

    if (abortSignal) {
      abortSignal.addEventListener('abort', () => {
        clearTicker();
        xhr.abort();
        reject(new Error('عملیات توسط کاربر لغو شد.'));
      });
    }

    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable) {
        const pct = Math.min(62, Math.round((ev.loaded / ev.total) * 62));
        onProgress(pct, 'uploading');
      }
    };

    xhr.upload.onload = () => {
      let current = 65;
      onProgress(current, 'processing');
      processingTicker = window.setInterval(() => {
        current = Math.min(95, current + 3);
        onProgress(current, 'processing');
      }, 250);
    };

    xhr.responseType = 'blob';
    xhr.open('POST', apiUrl('/api/convert'));

    xhr.onload = async () => {
      clearTicker();
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress(100, 'processing');
        const elapsedMs =
          Number(xhr.getResponseHeader('X-Processing-Ms')) ||
          Date.now() - startedAt;
        const duration =
          Number(xhr.getResponseHeader('X-Output-Duration')) || 0;
        const streamCopied =
          xhr.getResponseHeader('X-Stream-Copied') === 'true';
        resolve({
          blob: xhr.response as Blob,
          elapsedMs,
          duration,
          streamCopied,
          actualFormat: options.format,
        });
      } else if (xhr.status === 404 || xhr.status === 0) {
        try {
          const fallback = await offlineConvertToWav(file, onProgress);
          resolve(fallback);
        } catch {
          reject(new Error('پردازش این فایل در حالت آفلاین ممکن نشد.'));
        }
      } else {
        try {
          const text = await (xhr.response as Blob).text();
          const parsed = JSON.parse(text);
          reject(new Error(parsed.error || 'خطا در تبدیل فایل.'));
        } catch {
          reject(new Error(`خطا در تبدیل فایل (کد ${xhr.status}).`));
        }
      }
    };

    xhr.onerror = async () => {
      clearTicker();
      try {
        const fallback = await offlineConvertToWav(file, onProgress);
        resolve(fallback);
      } catch {
        reject(new Error('ارتباط با موتور پردازش برقرار نشد.'));
      }
    };

    xhr.send(formData);
  });
}

export async function processEditedAudio(
  clips: EditorClip[],
  options: AudioExportOptions,
  outputName: string,
  onProgress: (percent: number) => void,
): Promise<{blob: Blob; elapsedMs: number; duration: number; offlineWav?: boolean}> {
  if (!navigator.onLine) {
    onProgress(35);
    const res = await offlineEditToWav(clips);
    onProgress(100);
    return {...res, offlineWav: true};
  }

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const formData = new FormData();
    const segments = clips.map((clip, idx) => ({
      fileIndex: idx,
      start: clip.trimStart,
      end: clip.trimEnd,
      mode: clip.mode,
    }));

    for (const clip of clips) {
      formData.append('files', clip.file);
    }
    formData.append('segments', JSON.stringify(segments));
    formData.append('format', options.format);
    formData.append('bitrate', options.bitrate);
    formData.append('sampleRate', options.sampleRate);
    formData.append('channels', options.channels);
    formData.append('outputName', outputName);

    const startedAt = Date.now();
    let ticker: number | null = null;
    const clearTicker = () => {
      if (ticker !== null) {
        window.clearInterval(ticker);
        ticker = null;
      }
    };

    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable) {
        onProgress(Math.min(60, Math.round((ev.loaded / ev.total) * 60)));
      }
    };

    xhr.upload.onload = () => {
      let cur = 65;
      onProgress(cur);
      ticker = window.setInterval(() => {
        cur = Math.min(95, cur + 4);
        onProgress(cur);
      }, 240);
    };

    xhr.responseType = 'blob';
    xhr.open('POST', apiUrl('/api/edit'));

    xhr.onload = async () => {
      clearTicker();
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress(100);
        const elapsedMs =
          Number(xhr.getResponseHeader('X-Processing-Ms')) ||
          Date.now() - startedAt;
        const duration =
          Number(xhr.getResponseHeader('X-Output-Duration')) || 0;
        resolve({
          blob: xhr.response as Blob,
          elapsedMs,
          duration,
        });
      } else if (xhr.status === 404 || xhr.status === 0) {
        try {
          const res = await offlineEditToWav(clips);
          onProgress(100);
          resolve({...res, offlineWav: true});
        } catch {
          reject(new Error('خطا در ویرایش صدا در حالت آفلاین.'));
        }
      } else {
        try {
          const text = await (xhr.response as Blob).text();
          const parsed = JSON.parse(text);
          reject(new Error(parsed.error || 'خطا در ویرایش صدا.'));
        } catch {
          reject(new Error(`خطا در ویرایش صدا (کد ${xhr.status}).`));
        }
      }
    };

    xhr.onerror = async () => {
      clearTicker();
      // Seamless offline fallback if server unreachable
      try {
        const res = await offlineEditToWav(clips);
        onProgress(100);
        resolve({...res, offlineWav: true});
      } catch {
        reject(new Error('ارتباط با سرور پردازش برقرار نشد.'));
      }
    };

    xhr.send(formData);
  });
}

export function createSampleStudioAudioFile(): File {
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
