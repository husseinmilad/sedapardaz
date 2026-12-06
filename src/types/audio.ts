export type AudioFormat = 'mp3' | 'wav' | 'm4a' | 'ogg' | 'flac';
export type AudioBitrate = '128k' | '192k' | '256k' | '320k' | 'lossless';
export type SampleRate = '44100' | '48000';
export type ChannelCount = '1' | '2';
export type TrimMode = 'keep' | 'remove';
export type AppTab = 'editor' | 'converter' | 'history' | 'apk';

export const MAX_FILE_SIZE_BYTES = 200 * 1024 * 1024; // 200 MB
export const MAX_FILE_SIZE_MB = 200;

export interface FormatOption {
  id: AudioFormat;
  label: string;
  mime: string;
  lossless: boolean;
  description: string;
}

export const FORMAT_OPTIONS: FormatOption[] = [
  {
    id: 'mp3',
    label: 'MP3',
    mime: 'audio/mpeg',
    lossless: false,
    description: 'سازگاری کامل در همه دستگاه‌ها',
  },
  {
    id: 'm4a',
    label: 'M4A',
    mime: 'audio/mp4',
    lossless: false,
    description: 'کیفیت بالا با حجم کم (AAC)',
  },
  {
    id: 'wav',
    label: 'WAV',
    mime: 'audio/wav',
    lossless: true,
    description: 'خروجی خام استودیویی بدون افت',
  },
  {
    id: 'flac',
    label: 'FLAC',
    mime: 'audio/flac',
    lossless: true,
    description: 'فشرده‌سازی بدون افت کیفیت',
  },
  {
    id: 'ogg',
    label: 'OGG',
    mime: 'audio/ogg',
    lossless: false,
    description: 'استاندارد باز و بهینه وب',
  },
];

export interface BitrateOption {
  id: AudioBitrate;
  label: string;
  hint: string;
}

export const BITRATE_OPTIONS: BitrateOption[] = [
  {id: '128k', label: '128 kbps', hint: 'اقتصادی و سبک'},
  {id: '192k', label: '192 kbps', hint: 'استاندارد روزمره'},
  {id: '256k', label: '256 kbps', hint: 'کیفیت بالا'},
  {id: '320k', label: '320 kbps', hint: 'حداکثر کیفیت فشرده'},
  {id: 'lossless', label: 'بدون افت', hint: 'اصلی و استودیویی'},
];

export interface AudioExportOptions {
  format: AudioFormat;
  bitrate: AudioBitrate;
  sampleRate: SampleRate;
  channels: ChannelCount;
  streamCopy?: boolean;
}

export interface EditorClip {
  id: string;
  file: File;
  objectUrl: string;
  name: string;
  size: number;
  duration: number;
  peaks: number[];
  trimStart: number;
  trimEnd: number;
  mode: TrimMode;
  decoding: boolean;
  error?: string;
}

export type BatchJobStatus =
  | 'waiting'
  | 'uploading'
  | 'processing'
  | 'done'
  | 'error';

export interface BatchJob {
  id: string;
  file: File;
  name: string;
  size: number;
  format: AudioFormat;
  bitrate: AudioBitrate;
  sampleRate: SampleRate;
  channels: ChannelCount;
  streamCopy: boolean;
  status: BatchJobStatus;
  progress: number;
  elapsedMs?: number;
  outputDuration?: number;
  streamCopied?: boolean;
  outputBlob?: Blob;
  outputName?: string;
  error?: string;
}

export interface HistoryRecord {
  id: string;
  fileName: string;
  folderLabel: string;
  operation: 'convert' | 'trim' | 'merge';
  format: AudioFormat;
  bitrate: AudioBitrate;
  duration: number;
  size: number;
  processingMs: number;
  createdAt: number;
  blob: Blob;
}

export interface SaveDialogPayload {
  blob: Blob;
  suggestedBaseName: string;
  format: AudioFormat;
  bitrate: AudioBitrate;
  duration: number;
  processingMs: number;
  operation: 'convert' | 'trim' | 'merge';
  historyId?: string;
}

export const STORAGE_FOLDERS = [
  {id: 'Music/SedaPardaz', label: 'حافظه داخلی / Music / SedaPardaz'},
  {id: 'Download/SedaPardaz', label: 'حافظه داخلی / Download / SedaPardaz'},
  {id: 'Podcasts/SedaPardaz', label: 'حافظه داخلی / Podcasts / SedaPardaz'},
  {id: 'Ringtones', label: 'حافظه داخلی / Ringtones'},
];

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00.00';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  const hundredths = Math.floor((seconds - Math.floor(seconds)) * 100);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(hundredths).padStart(2, '0')}`;
}

export function formatTimeCompact(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00';
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  const secs = Math.floor(seconds % 60);
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function sanitizeBaseName(name: string): string {
  const withoutExt = name.replace(/\.[^.]+$/, '');
  const cleaned = withoutExt
    .replace(/[\\/:*?"<>|]/g, '')
    .trim()
    .slice(0, 90);
  return cleaned || 'sedapardaz-output';
}

export function getFormatMime(format: AudioFormat): string {
  return FORMAT_OPTIONS.find((f) => f.id === format)?.mime || 'audio/mpeg';
}

export function getOperationLabel(op: HistoryRecord['operation']): string {
  switch (op) {
    case 'convert':
      return 'تبدیل کلیپ به صوت';
    case 'trim':
      return 'برش و ویرایش صوت';
    case 'merge':
      return 'ادغام چند صوت';
  }
}

export function generateId(): string {
  if (
    typeof crypto !== 'undefined' &&
    typeof crypto.randomUUID === 'function'
  ) {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 11)}`;
}
