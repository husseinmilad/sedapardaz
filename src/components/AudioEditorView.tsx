import React, {useEffect, useMemo, useRef, useState} from 'react';
import {
  ArrowDown,
  ArrowUp,
  AudioLines,
  Download,
  FileAudio,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Scissors,
  SkipBack,
  SkipForward,
  Sparkles,
  Trash2,
  Upload,
  ZoomIn,
} from 'lucide-react';
import {
  analyzeAudioWaveform,
  createSampleStudioAudioFile,
  processEditedAudio,
  validateMediaFile,
} from '../services/audioEngine';
import {
  type AudioBitrate,
  type AudioFormat,
  BITRATE_OPTIONS,
  type ChannelCount,
  type EditorClip,
  FORMAT_OPTIONS,
  formatBytes,
  formatTime,
  generateId,
  type SampleRate,
  sanitizeBaseName,
  type SaveDialogPayload,
} from '../types/audio';
import {WaveformCanvas} from './WaveformCanvas';

interface AudioEditorViewProps {
  isDark: boolean;
  onExportReady: (payload: SaveDialogPayload) => void;
  onNotify: (message: string, tone?: 'info' | 'success' | 'error') => void;
}

export const AudioEditorView: React.FC<AudioEditorViewProps> = ({
  isDark,
  onExportReady,
  onNotify,
}) => {
  const [clips, setClips] = useState<EditorClip[]>([]);
  const [activeClipId, setActiveClipId] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playSelectionOnly, setPlaySelectionOnly] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [zoom, setZoom] = useState(1);

  const [format, setFormat] = useState<AudioFormat>('mp3');
  const [bitrate, setBitrate] = useState<AudioBitrate>('320k');
  const [sampleRate, setSampleRate] = useState<SampleRate>('48000');
  const [channels, setChannels] = useState<ChannelCount>('2');
  const [processing, setProcessing] = useState(false);
  const [progress, setProgress] = useState(0);
  const [isDraggingOver, setIsDraggingOver] = useState(false);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const appendInputRef = useRef<HTMLInputElement | null>(null);
  const clipsRef = useRef<EditorClip[]>(clips);
  clipsRef.current = clips;

  const activeClip = useMemo(
    () => clips.find((c) => c.id === activeClipId) || clips[0] || null,
    [clips, activeClipId],
  );

  // Clean up object URLs on unmount
  useEffect(() => {
    return () => {
      for (const c of clipsRef.current) {
        URL.revokeObjectURL(c.objectUrl);
      }
    };
  }, []);

  // Sync audio element source when active clip changes
  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;
    el.pause();
    setIsPlaying(false);
    setCurrentTime(0);
    if (activeClip) {
      el.src = activeClip.objectUrl;
      el.load();
    } else {
      el.removeAttribute('src');
    }
  }, [activeClip?.id]);

  // Playback progress loop
  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;

    let rafId = 0;
    const tick = () => {
      if (!el.paused) {
        const now = el.currentTime;
        setCurrentTime(now);
        if (
          playSelectionOnly &&
          activeClip &&
          activeClip.mode === 'keep' &&
          now >= activeClip.trimEnd
        ) {
          el.pause();
          el.currentTime = activeClip.trimStart;
          setCurrentTime(activeClip.trimStart);
          setIsPlaying(false);
          return;
        }
        rafId = requestAnimationFrame(tick);
      }
    };

    const onPlay = () => {
      setIsPlaying(true);
      rafId = requestAnimationFrame(tick);
    };
    const onPause = () => {
      setIsPlaying(false);
      cancelAnimationFrame(rafId);
    };
    const onEnded = () => {
      setIsPlaying(false);
      cancelAnimationFrame(rafId);
    };

    el.addEventListener('play', onPlay);
    el.addEventListener('pause', onPause);
    el.addEventListener('ended', onEnded);
    return () => {
      cancelAnimationFrame(rafId);
      el.removeEventListener('play', onPlay);
      el.removeEventListener('pause', onPause);
      el.removeEventListener('ended', onEnded);
    };
  }, [activeClip, playSelectionOnly]);

  const addFilesToTimeline = async (fileList: FileList | File[]) => {
    const incoming = Array.from(fileList);
    if (incoming.length === 0) return;

    const validFiles: File[] = [];
    for (const file of incoming) {
      const err = validateMediaFile(file);
      if (err) {
        onNotify(err, 'error');
      } else {
        validFiles.push(file);
      }
    }
    if (validFiles.length === 0) return;

    const stubs: EditorClip[] = validFiles.map((file) => ({
      id: generateId(),
      file,
      objectUrl: URL.createObjectURL(file),
      name: file.name,
      size: file.size,
      duration: 0,
      peaks: Array.from({length: 120}, () => 0.25),
      trimStart: 0,
      trimEnd: 0,
      mode: 'keep',
      decoding: true,
    }));

    setClips((prev) => {
      const next = [...prev, ...stubs];
      if (!activeClipId && stubs[0]) {
        setActiveClipId(stubs[0].id);
      }
      return next;
    });

    for (const stub of stubs) {
      try {
        const {duration, peaks} = await analyzeAudioWaveform(stub.file, 160);
        setClips((prev) =>
          prev.map((c) =>
            c.id === stub.id
              ? {
                  ...c,
                  duration,
                  peaks,
                  trimStart: 0,
                  trimEnd: duration,
                  decoding: false,
                }
              : c,
          ),
        );
      } catch {
        setClips((prev) =>
          prev.map((c) =>
            c.id === stub.id
              ? {
                  ...c,
                  duration: 1,
                  trimEnd: 1,
                  decoding: false,
                  error: 'پیش‌نمایش شکل موج آماده نشد، اما فایل قابل پردازش است.',
                }
              : c,
          ),
        );
      }
    }
  };

  const handleLoadSample = async () => {
    const sampleFile = createSampleStudioAudioFile();
    await addFilesToTimeline([sampleFile]);
    onNotify('فایل صوتی نمونه استودیویی بارگذاری شد.', 'info');
  };

  const updateActiveClip = (updater: (clip: EditorClip) => EditorClip) => {
    if (!activeClip) return;
    setClips((prev) =>
      prev.map((c) => (c.id === activeClip.id ? updater(c) : c)),
    );
  };

  const togglePlay = async (selectionOnly = false) => {
    const el = audioRef.current;
    if (!el || !activeClip) return;
    setPlaySelectionOnly(selectionOnly);

    if (isPlaying && selectionOnly === playSelectionOnly) {
      el.pause();
      return;
    }

    if (selectionOnly && activeClip.mode === 'keep') {
      if (
        el.currentTime < activeClip.trimStart ||
        el.currentTime >= activeClip.trimEnd - 0.05
      ) {
        el.currentTime = activeClip.trimStart;
        setCurrentTime(activeClip.trimStart);
      }
    }
    try {
      await el.play();
    } catch {
      onNotify('امکان پخش مستقیم این فرمت در مرورگر وجود ندارد؛ خروجی FFmpeg بدون مشکل کار می‌کند.', 'info');
    }
  };

  const seekTo = (sec: number) => {
    const el = audioRef.current;
    if (!el || !activeClip) return;
    const clamped = Math.max(0, Math.min(activeClip.duration || 0, sec));
    el.currentTime = clamped;
    setCurrentTime(clamped);
  };

  const nudgeTrim = (edge: 'start' | 'end', delta: number) => {
    if (!activeClip || activeClip.duration <= 0) return;
    updateActiveClip((clip) => {
      if (edge === 'start') {
        const next = Math.max(
          0,
          Math.min(clip.trimEnd - 0.1, clip.trimStart + delta),
        );
        return {...clip, trimStart: next};
      }
      const next = Math.min(
        clip.duration,
        Math.max(clip.trimStart + 0.1, clip.trimEnd + delta),
      );
      return {...clip, trimEnd: next};
    });
  };

  const moveClip = (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= clips.length) return;
    setClips((prev) => {
      const next = [...prev];
      const [moved] = next.splice(index, 1);
      next.splice(target, 0, moved);
      return next;
    });
  };

  const removeClip = (id: string) => {
    const toRemove = clips.find((c) => c.id === id);
    if (toRemove) {
      URL.revokeObjectURL(toRemove.objectUrl);
    }
    const remaining = clips.filter((c) => c.id !== id);
    setClips(remaining);
    if (activeClipId === id) {
      setActiveClipId(remaining[0]?.id || null);
    }
  };

  const effectiveTotalDuration = useMemo(() => {
    return clips.reduce((sum, clip) => {
      if (clip.duration <= 0) return sum;
      const sel = Math.max(0, clip.trimEnd - clip.trimStart);
      return sum + (clip.mode === 'keep' ? sel : Math.max(0, clip.duration - sel));
    }, 0);
  }, [clips]);

  const handleExport = async () => {
    if (clips.length === 0 || processing) return;
    setProcessing(true);
    setProgress(5);
    try {
      const baseName =
        clips.length > 1
          ? `${sanitizeBaseName(clips[0].name)}-merged`
          : `${sanitizeBaseName(clips[0].name)}-edited`;

      const result = await processEditedAudio(
        clips,
        {format, bitrate, sampleRate, channels},
        baseName,
        (pct) => setProgress(pct),
      );

      const finalFormat: AudioFormat = result.offlineWav ? 'wav' : format;
      if (result.offlineWav && format !== 'wav') {
        onNotify(
          'در حالت آفلاین خروجی بدون افت کیفیت WAV تولید شد.',
          'info',
        );
      }

      onExportReady({
        blob: result.blob,
        suggestedBaseName: baseName,
        format: finalFormat,
        bitrate: finalFormat === 'wav' || finalFormat === 'flac' ? 'lossless' : bitrate,
        duration: result.duration || effectiveTotalDuration,
        processingMs: result.elapsedMs,
        operation: clips.length > 1 ? 'merge' : 'trim',
      });
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'خطا در پردازش و خروجی صدا.',
        'error',
      );
    } finally {
      setProcessing(false);
      setProgress(0);
    }
  };

  const selectedFormatObj = FORMAT_OPTIONS.find((f) => f.id === format)!;

  return (
    <div className="space-y-6">
      <audio ref={audioRef} className="hidden" preload="metadata" />

      <input
        ref={fileInputRef}
        type="file"
        accept="audio/*,video/*"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files) addFilesToTimeline(e.target.files);
          e.target.value = '';
        }}
      />
      <input
        ref={appendInputRef}
        type="file"
        accept="audio/*,video/*"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files) addFilesToTimeline(e.target.files);
          e.target.value = '';
        }}
      />

      {clips.length === 0 ? (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDraggingOver(true);
          }}
          onDragLeave={() => setIsDraggingOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDraggingOver(false);
            if (e.dataTransfer.files) addFilesToTimeline(e.dataTransfer.files);
          }}
          className={`rounded-3xl border border-dashed p-8 sm:p-12 text-center transition-colors ${
            isDraggingOver
              ? 'border-[#0284C7] dark:border-[#38BDF8] bg-[#D8F0FE]/40 dark:bg-[#0B3552]/40'
              : 'border-[#CBD7E3] dark:border-[#243A52] bg-white dark:bg-[#101D2C]'
          }`}
        >
          <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-[#D8F0FE] dark:bg-[#0B3552] text-[#0284C7] dark:text-[#38BDF8]">
            <AudioLines className="h-8 w-8" />
          </div>
          <h2 className="mt-5 text-xl sm:text-2xl font-bold text-[#0F172A] dark:text-[#ECF4FA]">
            ویرایشگر تعاملی برش و ادغام صوت
          </h2>
          <p className="mt-2 mx-auto max-w-xl text-sm sm:text-base text-[#475A6E] dark:text-[#93ACC2]">
            فایل صوتی یا ویدیویی خود را تا سقف ۲۰۰ مگابایت انتخاب کنید تا شکل موج آن ترسیم شود؛ سپس بخش دلخواه را برش دهید یا چند صدا را پشت‌سرهم ادغام کنید.
          </p>

          <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-2xl bg-[#0284C7] px-6 py-3 text-sm font-semibold text-white hover:bg-[#0369A1] dark:bg-[#38BDF8] dark:text-[#042033] dark:hover:bg-[#7DD3FC] transition-colors cursor-pointer whitespace-nowrap"
            >
              <Upload className="h-5 w-5" />
              انتخاب فایل صوتی (یا چند فایل)
            </button>
            <button
              type="button"
              onClick={handleLoadSample}
              className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-2xl border border-[#CBD7E3] dark:border-[#243A52] bg-[#EEF4F9] dark:bg-[#16273A] px-5 py-3 text-sm font-medium text-[#0F172A] dark:text-[#ECF4FA] hover:bg-[#E3EDF5] dark:hover:bg-[#1D324A] transition-colors cursor-pointer whitespace-nowrap"
            >
              <Sparkles className="h-4 w-4 text-[#0284C7] dark:text-[#38BDF8]" />
              امتحان با فایل صوتی نمونه
            </button>
          </div>

          <p className="mt-5 text-xs text-[#475A6E] dark:text-[#93ACC2]">
            MP3 · WAV · M4A · OGG · FLAC · ویدیوهای MP4/MKV · حداکثر ۲۰۰ مگابایت برای هر فایل
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Primary Waveform & Trim Studio (8 cols on desktop) */}
          <div className="lg:col-span-8 space-y-5">
            <section className="rounded-3xl border border-[#CBD7E3] dark:border-[#243A52] bg-white dark:bg-[#101D2C] p-5 sm:p-6 space-y-5">
              {/* Active clip header */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="text-base sm:text-lg font-bold text-[#0F172A] dark:text-[#ECF4FA] truncate">
                    {activeClip?.name}
                  </h2>
                  <p className="mt-1 text-xs text-[#475A6E] dark:text-[#93ACC2] flex flex-wrap items-center gap-2 tabular-nums">
                    <span>{formatBytes(activeClip?.size || 0)}</span>
                    <span aria-hidden="true">·</span>
                    <span>
                      مدت کل: <span className="font-mono-num">{formatTime(activeClip?.duration || 0)}</span>
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      خروجی این کلیپ:{' '}
                      <span className="font-mono-num text-[#0284C7] dark:text-[#38BDF8] font-semibold">
                        {formatTime(
                          activeClip
                            ? activeClip.mode === 'keep'
                              ? activeClip.trimEnd - activeClip.trimStart
                              : activeClip.duration -
                                (activeClip.trimEnd - activeClip.trimStart)
                            : 0,
                        )}
                      </span>
                    </span>
                  </p>
                </div>

                {/* Trim mode segmented control */}
                <div
                  role="group"
                  aria-label="حالت برش صدا"
                  className="inline-flex rounded-xl bg-[#EEF4F9] dark:bg-[#0D1723] p-1 border border-[#CBD7E3] dark:border-[#243A52]"
                >
                  <button
                    type="button"
                    onClick={() =>
                      updateActiveClip((c) => ({...c, mode: 'keep'}))
                    }
                    className={`min-h-[40px] px-3.5 text-xs font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                      activeClip?.mode === 'keep'
                        ? 'bg-[#0284C7] text-white dark:bg-[#38BDF8] dark:text-[#042033]'
                        : 'text-[#475A6E] dark:text-[#93ACC2] hover:text-[#0F172A] dark:hover:text-[#ECF4FA]'
                    }`}
                  >
                    نگه‌داشتن بازه
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      updateActiveClip((c) => {
                        const coversWhole =
                          c.duration > 0.5 &&
                          c.trimStart <= 0.05 &&
                          c.trimEnd >= c.duration - 0.05;
                        return {
                          ...c,
                          mode: 'remove',
                          trimStart: coversWhole
                            ? Number((c.duration * 0.25).toFixed(2))
                            : c.trimStart,
                          trimEnd: coversWhole
                            ? Number((c.duration * 0.75).toFixed(2))
                            : c.trimEnd,
                        };
                      })
                    }
                    className={`min-h-[40px] px-3.5 text-xs font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                      activeClip?.mode === 'remove'
                        ? 'bg-[#DC2626] text-white dark:bg-[#F87171] dark:text-[#2B0707]'
                        : 'text-[#475A6E] dark:text-[#93ACC2] hover:text-[#0F172A] dark:hover:text-[#ECF4FA]'
                    }`}
                  >
                    حذف میانه
                  </button>
                </div>
              </div>

              {/* Interactive Canvas Waveform */}
              {activeClip && (
                <div className="space-y-3">
                  <WaveformCanvas
                    peaks={activeClip.peaks}
                    duration={activeClip.duration}
                    currentTime={currentTime}
                    trimStart={activeClip.trimStart}
                    trimEnd={activeClip.trimEnd}
                    mode={activeClip.mode}
                    zoom={zoom}
                    isDark={isDark}
                    onChangeRange={(s, e) =>
                      updateActiveClip((c) => ({...c, trimStart: s, trimEnd: e}))
                    }
                    onSeek={seekTo}
                  />
                  {activeClip.decoding && (
                    <p className="text-xs text-[#0284C7] dark:text-[#38BDF8]">
                      در حال استخراج دقیق شکل موج...
                    </p>
                  )}
                  {activeClip.error && (
                    <p className="text-xs text-[#DC2626] dark:text-[#F87171]">
                      {activeClip.error}
                    </p>
                  )}
                </div>
              )}

              {/* Transport & Zoom controls */}
              <div className="flex flex-wrap items-center justify-between gap-4 pt-1 border-t border-[#CBD7E3]/70 dark:border-[#243A52]/80">
                <div className="flex items-center gap-2">
                  <div dir="ltr" className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => seekTo(currentTime - 5)}
                      aria-label="۵ ثانیه به عقب"
                      className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#EEF4F9] dark:bg-[#16273A] text-[#0F172A] dark:text-[#ECF4FA] hover:bg-[#E3EDF5] dark:hover:bg-[#1E334B] transition-colors cursor-pointer"
                    >
                      <SkipBack className="h-5 w-5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => togglePlay(false)}
                      aria-label={isPlaying ? 'توقف پخش' : 'پخش'}
                      className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#0284C7] text-white hover:bg-[#0369A1] dark:bg-[#38BDF8] dark:text-[#042033] dark:hover:bg-[#7DD3FC] transition-colors cursor-pointer"
                    >
                      {isPlaying && !playSelectionOnly ? (
                        <Pause className="h-5 w-5" />
                      ) : (
                        <Play className="h-5 w-5" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => seekTo(currentTime + 5)}
                      aria-label="۵ ثانیه به جلو"
                      className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#EEF4F9] dark:bg-[#16273A] text-[#0F172A] dark:text-[#ECF4FA] hover:bg-[#E3EDF5] dark:hover:bg-[#1E334B] transition-colors cursor-pointer"
                    >
                      <SkipForward className="h-5 w-5" />
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => togglePlay(true)}
                    className="min-h-[44px] px-3.5 rounded-xl border border-[#CBD7E3] dark:border-[#243A52] text-xs font-medium text-[#0F172A] dark:text-[#ECF4FA] hover:bg-[#EEF4F9] dark:hover:bg-[#16273A] transition-colors cursor-pointer whitespace-nowrap"
                  >
                    پخش محدوده انتخابی
                  </button>
                </div>

                <div className="flex items-center gap-4">
                  <span className="font-mono-num text-sm font-semibold text-[#0F172A] dark:text-[#ECF4FA]">
                    {formatTime(currentTime)}
                  </span>
                  <label className="flex items-center gap-2 text-xs text-[#475A6E] dark:text-[#93ACC2]">
                    <ZoomIn className="h-4 w-4" />
                    <input
                      type="range"
                      min={1}
                      max={6}
                      step={0.5}
                      value={zoom}
                      onChange={(e) => setZoom(Number(e.target.value))}
                      className="ocean-range w-24"
                      aria-label="بزرگ‌نمایی شکل موج"
                    />
                    <span className="font-mono-num w-6 text-left">{zoom}x</span>
                  </label>
                </div>
              </div>

              {/* Precision start/end trim controls */}
              {activeClip && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-3 border-t border-[#CBD7E3]/70 dark:border-[#243A52]/80">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <span className="block text-xs text-[#475A6E] dark:text-[#93ACC2]">
                        نقطه شروع برش
                      </span>
                      <span className="font-mono-num text-base font-semibold text-[#0F172A] dark:text-[#ECF4FA]">
                        {formatTime(activeClip.trimStart)}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => nudgeTrim('start', -0.5)}
                        className="min-h-[44px] min-w-[44px] rounded-xl bg-[#EEF4F9] dark:bg-[#16273A] text-xs font-mono-num font-semibold text-[#0F172A] dark:text-[#ECF4FA] hover:bg-[#E3EDF5] dark:hover:bg-[#1E334B] cursor-pointer"
                      >
                        -0.5s
                      </button>
                      <button
                        type="button"
                        onClick={() => nudgeTrim('start', 0.5)}
                        className="min-h-[44px] min-w-[44px] rounded-xl bg-[#EEF4F9] dark:bg-[#16273A] text-xs font-mono-num font-semibold text-[#0F172A] dark:text-[#ECF4FA] hover:bg-[#E3EDF5] dark:hover:bg-[#1E334B] cursor-pointer"
                      >
                        +0.5s
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          updateActiveClip((c) => ({
                            ...c,
                            trimStart: Math.min(c.trimEnd - 0.1, currentTime),
                          }))
                        }
                        className="min-h-[44px] px-3 rounded-xl bg-[#D8F0FE] dark:bg-[#0B3552] text-xs font-semibold text-[#074469] dark:text-[#BAE6FD] cursor-pointer whitespace-nowrap"
                      >
                        اینجا
                      </button>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <span className="block text-xs text-[#475A6E] dark:text-[#93ACC2]">
                        نقطه پایان برش
                      </span>
                      <span className="font-mono-num text-base font-semibold text-[#0F172A] dark:text-[#ECF4FA]">
                        {formatTime(activeClip.trimEnd)}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => nudgeTrim('end', -0.5)}
                        className="min-h-[44px] min-w-[44px] rounded-xl bg-[#EEF4F9] dark:bg-[#16273A] text-xs font-mono-num font-semibold text-[#0F172A] dark:text-[#ECF4FA] hover:bg-[#E3EDF5] dark:hover:bg-[#1E334B] cursor-pointer"
                      >
                        -0.5s
                      </button>
                      <button
                        type="button"
                        onClick={() => nudgeTrim('end', 0.5)}
                        className="min-h-[44px] min-w-[44px] rounded-xl bg-[#EEF4F9] dark:bg-[#16273A] text-xs font-mono-num font-semibold text-[#0F172A] dark:text-[#ECF4FA] hover:bg-[#E3EDF5] dark:hover:bg-[#1E334B] cursor-pointer"
                      >
                        +0.5s
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          updateActiveClip((c) => ({
                            ...c,
                            trimEnd: Math.max(c.trimStart + 0.1, currentTime),
                          }))
                        }
                        className="min-h-[44px] px-3 rounded-xl bg-[#D8F0FE] dark:bg-[#0B3552] text-xs font-semibold text-[#074469] dark:text-[#BAE6FD] cursor-pointer whitespace-nowrap"
                      >
                        اینجا
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* Quick reset selection */}
              <div className="flex items-center justify-between pt-2">
                <button
                  type="button"
                  onClick={() =>
                    updateActiveClip((c) => ({
                      ...c,
                      trimStart: 0,
                      trimEnd: c.duration,
                      mode: 'keep',
                    }))
                  }
                  className="inline-flex min-h-[40px] items-center gap-1.5 text-xs font-medium text-[#475A6E] dark:text-[#93ACC2] hover:text-[#0F172A] dark:hover:text-[#ECF4FA] cursor-pointer"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  بازنشانی محدوده این کلیپ
                </button>
                <span className="text-xs text-[#475A6E] dark:text-[#93ACC2]">
                  دستگیره‌های آبی را بکشید یا روی موج کلیک کنید
                </span>
              </div>
            </section>

            {/* Append / Merge Clip Sequence */}
            <section className="rounded-3xl border border-[#CBD7E3] dark:border-[#243A52] bg-white dark:bg-[#101D2C] p-5 sm:p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-base font-bold text-[#0F172A] dark:text-[#ECF4FA]">
                    خط زمان و ادغام فایل‌های صوتی
                  </h3>
                  <p className="mt-0.5 text-xs text-[#475A6E] dark:text-[#93ACC2] tabular-nums">
                    {clips.length} کلیپ در خط زمان · مجموع خروجی:{' '}
                    <span className="font-mono-num font-semibold text-[#0284C7] dark:text-[#38BDF8]">
                      {formatTime(effectiveTotalDuration)}
                    </span>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => appendInputRef.current?.click()}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#D8F0FE] dark:bg-[#0B3552] px-4 py-2 text-xs font-semibold text-[#074469] dark:text-[#BAE6FD] hover:brightness-95 transition cursor-pointer whitespace-nowrap"
                >
                  <Plus className="h-4 w-4" />
                  افزودن صوت جدید (ادغام)
                </button>
              </div>

              <div className="divide-y divide-[#CBD7E3]/70 dark:divide-[#243A52]/70">
                {clips.map((clip, idx) => {
                  const isActive = clip.id === activeClip?.id;
                  const outDur =
                    clip.mode === 'keep'
                      ? Math.max(0, clip.trimEnd - clip.trimStart)
                      : Math.max(0, clip.duration - (clip.trimEnd - clip.trimStart));
                  return (
                    <div
                      key={clip.id}
                      className={`flex items-center justify-between gap-3 py-3 first:pt-1 last:pb-1 transition-colors ${
                        isActive ? 'opacity-100' : 'opacity-85 hover:opacity-100'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => setActiveClipId(clip.id)}
                        className="flex flex-1 min-w-0 items-center gap-3 text-right cursor-pointer min-h-[44px]"
                      >
                        <div
                          className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-xs font-mono-num font-bold ${
                            isActive
                              ? 'bg-[#0284C7] text-white dark:bg-[#38BDF8] dark:text-[#042033]'
                              : 'bg-[#EEF4F9] dark:bg-[#16273A] text-[#475A6E] dark:text-[#93ACC2]'
                          }`}
                        >
                          {idx + 1}
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <FileAudio className="h-4 w-4 shrink-0 text-[#0284C7] dark:text-[#38BDF8]" />
                            <span className="text-sm font-semibold text-[#0F172A] dark:text-[#ECF4FA] truncate">
                              {clip.name}
                            </span>
                          </div>
                          <p className="mt-0.5 text-xs text-[#475A6E] dark:text-[#93ACC2] tabular-nums">
                            {clip.mode === 'keep' ? 'نگه‌داشتن بازه' : 'حذف میانه'} ·{' '}
                            <span className="font-mono-num">
                              {formatTime(clip.trimStart)}–{formatTime(clip.trimEnd)}
                            </span>{' '}
                            · خروجی{' '}
                            <span className="font-mono-num">{formatTime(outDur)}</span>
                          </p>
                        </div>
                      </button>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => moveClip(idx, -1)}
                          disabled={idx === 0}
                          aria-label="انتقال به بالا"
                          className="flex h-11 w-11 items-center justify-center rounded-xl text-[#475A6E] dark:text-[#93ACC2] hover:bg-[#EEF4F9] dark:hover:bg-[#16273A] disabled:opacity-30 cursor-pointer"
                        >
                          <ArrowUp className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => moveClip(idx, 1)}
                          disabled={idx === clips.length - 1}
                          aria-label="انتقال به پایین"
                          className="flex h-11 w-11 items-center justify-center rounded-xl text-[#475A6E] dark:text-[#93ACC2] hover:bg-[#EEF4F9] dark:hover:bg-[#16273A] disabled:opacity-30 cursor-pointer"
                        >
                          <ArrowDown className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => removeClip(clip.id)}
                          aria-label="حذف کلیپ"
                          className="flex h-11 w-11 items-center justify-center rounded-xl text-[#DC2626] dark:text-[#F87171] hover:bg-[#DC2626]/10 cursor-pointer"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          </div>

          {/* Right Output & Export Settings Panel (4 cols on desktop) */}
          <aside className="lg:col-span-4 rounded-3xl border border-[#CBD7E3] dark:border-[#243A52] bg-white dark:bg-[#101D2C] p-5 sm:p-6 space-y-5 lg:sticky lg:top-20">
            <div>
              <h3 className="text-base font-bold text-[#0F172A] dark:text-[#ECF4FA]">
                تنظیمات خروجی بدون افت کیفیت
              </h3>
              <p className="mt-1 text-xs text-[#475A6E] dark:text-[#93ACC2]">
                قبل از ذخیره، نام فایل و پوشه مقصد از شما پرسیده می‌شود.
              </p>
            </div>

            {/* Format selector */}
            <div className="space-y-2">
              <span className="text-xs font-semibold text-[#475A6E] dark:text-[#93ACC2]">
                فرمت خروجی
              </span>
              <div className="grid grid-cols-5 gap-1.5">
                {FORMAT_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setFormat(opt.id)}
                    className={`min-h-[44px] rounded-xl font-latin text-xs font-bold transition-colors cursor-pointer ${
                      format === opt.id
                        ? 'bg-[#0284C7] text-white dark:bg-[#38BDF8] dark:text-[#042033]'
                        : 'bg-[#EEF4F9] dark:bg-[#16273A] text-[#0F172A] dark:text-[#ECF4FA] hover:bg-[#E3EDF5] dark:hover:bg-[#1E334B]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <p className="text-xs text-[#475A6E] dark:text-[#93ACC2]">
                {selectedFormatObj.description}
              </p>
            </div>

            {/* Bitrate selector (for lossy formats) */}
            {!selectedFormatObj.lossless && (
              <div className="space-y-2">
                <span className="text-xs font-semibold text-[#475A6E] dark:text-[#93ACC2]">
                  کیفیت و بیت‌ریت
                </span>
                <div className="grid grid-cols-2 gap-2">
                  {BITRATE_OPTIONS.filter((b) => b.id !== 'lossless').map((b) => (
                    <button
                      key={b.id}
                      type="button"
                      onClick={() => setBitrate(b.id)}
                      className={`min-h-[44px] px-3 py-2 rounded-xl text-right border transition-colors cursor-pointer ${
                        bitrate === b.id
                          ? 'border-[#0284C7] dark:border-[#38BDF8] bg-[#D8F0FE]/60 dark:bg-[#0B3552] text-[#074469] dark:text-[#BAE6FD]'
                          : 'border-[#CBD7E3] dark:border-[#243A52] bg-transparent text-[#0F172A] dark:text-[#ECF4FA] hover:bg-[#EEF4F9] dark:hover:bg-[#16273A]'
                      }`}
                    >
                      <span className="block font-mono-num text-xs font-bold">
                        {b.label}
                      </span>
                      <span className="block text-[11px] opacity-80">{b.hint}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Sample Rate & Channels */}
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-[#475A6E] dark:text-[#93ACC2]">
                  نرخ نمونه‌برداری
                </label>
                <select
                  value={sampleRate}
                  onChange={(e) => setSampleRate(e.target.value as SampleRate)}
                  className="w-full min-h-[44px] rounded-xl border border-[#CBD7E3] dark:border-[#243A52] bg-[#EEF4F9] dark:bg-[#0D1723] px-3 text-xs font-mono-num text-[#0F172A] dark:text-[#ECF4FA]"
                >
                  <option value="48000">48,000 Hz</option>
                  <option value="44100">44,100 Hz</option>
                </select>
              </div>
              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-[#475A6E] dark:text-[#93ACC2]">
                  کانال صدا
                </label>
                <select
                  value={channels}
                  onChange={(e) => setChannels(e.target.value as ChannelCount)}
                  className="w-full min-h-[44px] rounded-xl border border-[#CBD7E3] dark:border-[#243A52] bg-[#EEF4F9] dark:bg-[#0D1723] px-3 text-xs text-[#0F172A] dark:text-[#ECF4FA]"
                >
                  <option value="2">استریو (۲ کانال)</option>
                  <option value="1">مونو (۱ کانال)</option>
                </select>
              </div>
            </div>

            {processing && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-[#0284C7] dark:text-[#38BDF8] font-medium">
                    در حال پردازش دقیق با FFmpeg...
                  </span>
                  <span className="font-mono-num font-semibold">{progress}%</span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-[#EEF4F9] dark:bg-[#0D1723]">
                  <div
                    className="h-full rounded-full bg-[#0284C7] dark:bg-[#38BDF8] transition-all duration-200"
                    style={{width: `${progress}%`}}
                  />
                </div>
              </div>
            )}

            <button
              type="button"
              onClick={handleExport}
              disabled={processing || clips.length === 0}
              className="w-full min-h-[50px] inline-flex items-center justify-center gap-2 rounded-2xl bg-[#0284C7] px-5 py-3 text-sm font-bold text-white hover:bg-[#0369A1] dark:bg-[#38BDF8] dark:text-[#042033] dark:hover:bg-[#7DD3FC] disabled:opacity-50 transition-colors cursor-pointer"
            >
              {clips.length > 1 ? (
                <Download className="h-5 w-5" />
              ) : (
                <Scissors className="h-5 w-5" />
              )}
              {processing
                ? 'در حال پردازش...'
                : clips.length > 1
                  ? 'ادغام و ذخیره خروجی'
                  : 'اعمال برش و ذخیره خروجی'}
            </button>
          </aside>
        </div>
      )}
    </div>
  );
};
