import JSZip from 'jszip';
import React, {useEffect, useRef, useState} from 'react';
import {
  AlertCircle,
  Archive,
  CheckCircle2,
  Download,
  Film,
  Pause,
  Play,
  RefreshCw,
  Share2,
  Trash2,
  Upload,
  Zap,
} from 'lucide-react';
import {
  convertMediaViaServer,
  validateMediaFile,
} from '../services/audioEngine';
import {
  shareAudioBlob,
  triggerDirectDownload,
} from '../services/fileActions';
import {
  type AudioBitrate,
  type AudioFormat,
  type BatchJob,
  BITRATE_OPTIONS,
  type ChannelCount,
  FORMAT_OPTIONS,
  formatBytes,
  formatTimeCompact,
  generateId,
  type SampleRate,
  sanitizeBaseName,
  type SaveDialogPayload,
} from '../types/audio';

interface BatchConverterViewProps {
  onSaveRequest: (payload: SaveDialogPayload) => void;
  onJobCompleted: (payload: SaveDialogPayload) => Promise<string>;
  onNotify: (message: string, tone?: 'info' | 'success' | 'error') => void;
}

export const BatchConverterView: React.FC<BatchConverterViewProps> = ({
  onSaveRequest,
  onJobCompleted,
  onNotify,
}) => {
  const [jobs, setJobs] = useState<BatchJob[]>([]);
  const [defaultFormat, setDefaultFormat] = useState<AudioFormat>('mp3');
  const [defaultBitrate, setDefaultBitrate] = useState<AudioBitrate>('320k');
  const [defaultSampleRate, setDefaultSampleRate] =
    useState<SampleRate>('48000');
  const [defaultChannels, setDefaultChannels] = useState<ChannelCount>('2');
  const [streamCopy, setStreamCopy] = useState(true);
  const [isRunning, setIsRunning] = useState(false);
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const [zipping, setZipping] = useState(false);

  const [playingJobId, setPlayingJobId] = useState<string | null>(null);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);
  const previewUrlRef = useRef<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const abortControllersRef = useRef<Map<string, AbortController>>(new Map());
  const historyIdsRef = useRef<Map<string, string>>(new Map());

  useEffect(() => {
    return () => {
      if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
      abortControllersRef.current.forEach((ctrl) => ctrl.abort());
    };
  }, []);

  const addBatchFiles = (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (files.length === 0) return;

    const accepted: BatchJob[] = [];
    for (const file of files) {
      const err = validateMediaFile(file);
      if (err) {
        onNotify(err, 'error');
        continue;
      }
      accepted.push({
        id: generateId(),
        file,
        name: file.name,
        size: file.size,
        format: defaultFormat,
        bitrate: defaultBitrate,
        sampleRate: defaultSampleRate,
        channels: defaultChannels,
        streamCopy,
        status: 'waiting',
        progress: 0,
      });
    }

    if (accepted.length > 0) {
      setJobs((prev) => [...prev, ...accepted]);
      onNotify(`${accepted.length} فایل به صف تبدیل گروهی اضافه شد.`, 'info');
    }
  };

  const applyDefaultsToWaiting = (
    nextFmt: AudioFormat,
    nextBitrate: AudioBitrate,
    nextSr: SampleRate,
    nextCh: ChannelCount,
    nextCopy: boolean,
  ) => {
    setJobs((prev) =>
      prev.map((j) =>
        j.status === 'waiting' || j.status === 'error'
          ? {
              ...j,
              format: nextFmt,
              bitrate: nextBitrate,
              sampleRate: nextSr,
              channels: nextCh,
              streamCopy: nextCopy,
            }
          : j,
      ),
    );
  };

  const runSingleJob = async (job: BatchJob) => {
    const controller = new AbortController();
    abortControllersRef.current.set(job.id, controller);

    setJobs((prev) =>
      prev.map((j) =>
        j.id === job.id
          ? {...j, status: 'uploading', progress: 4, error: undefined}
          : j,
      ),
    );

    try {
      const result = await convertMediaViaServer(
        job.file,
        {
          format: job.format,
          bitrate: job.bitrate,
          sampleRate: job.sampleRate,
          channels: job.channels,
          streamCopy: job.streamCopy,
        },
        (percent, stage) => {
          setJobs((prev) =>
            prev.map((j) =>
              j.id === job.id
                ? {...j, progress: percent, status: stage}
                : j,
            ),
          );
        },
        controller.signal,
      );

      const finalFormat = result.actualFormat;
      const baseName = sanitizeBaseName(job.name);
      const outputName = `${baseName}.${finalFormat}`;

      if (result.usedOfflineFallback && job.format !== 'wav') {
        onNotify(
          'در حالت آفلاین/مستقل خروجی بدون افت کیفیت WAV تولید شد.',
          'info',
        );
      }

      const payload: SaveDialogPayload = {
        blob: result.blob,
        suggestedBaseName: baseName,
        format: finalFormat,
        bitrate:
          finalFormat === 'wav' || finalFormat === 'flac'
            ? 'lossless'
            : job.bitrate,
        duration: result.duration,
        processingMs: result.elapsedMs,
        operation: 'convert',
      };

      const historyId = await onJobCompleted(payload);
      historyIdsRef.current.set(job.id, historyId);

      setJobs((prev) =>
        prev.map((j) =>
          j.id === job.id
            ? {
                ...j,
                format: finalFormat,
                status: 'done',
                progress: 100,
                elapsedMs: result.elapsedMs,
                outputDuration: result.duration,
                streamCopied: result.streamCopied,
                outputBlob: result.blob,
                outputName,
              }
            : j,
        ),
      );
    } catch (err) {
      setJobs((prev) =>
        prev.map((j) =>
          j.id === job.id
            ? {
                ...j,
                status: 'error',
                progress: 0,
                error:
                  err instanceof Error ? err.message : 'خطا در تبدیل فایل.',
              }
            : j,
        ),
      );
    } finally {
      abortControllersRef.current.delete(job.id);
    }
  };

  const handleStartBatch = async () => {
    const queue = jobs.filter(
      (j) => j.status === 'waiting' || j.status === 'error',
    );
    if (queue.length === 0 || isRunning) return;

    setIsRunning(true);
    try {
      // Run 2 concurrent workers for high speed without exhausting mobile RAM
      const concurrency = Math.min(2, queue.length);
      let cursor = 0;

      const worker = async () => {
        while (cursor < queue.length) {
          const nextJob = queue[cursor++];
          await runSingleJob(nextJob);
        }
      };

      await Promise.all(Array.from({length: concurrency}, () => worker()));
      onNotify('تبدیل صف فایل‌ها با موفقیت به پایان رسید.', 'success');
    } finally {
      setIsRunning(false);
    }
  };

  const handleTogglePreview = (job: BatchJob) => {
    const audio = previewAudioRef.current;
    if (!audio || !job.outputBlob) return;

    if (playingJobId === job.id) {
      audio.pause();
      setPlayingJobId(null);
      return;
    }

    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
    }
    const url = URL.createObjectURL(job.outputBlob);
    previewUrlRef.current = url;
    audio.src = url;
    audio.play().catch(() => {});
    setPlayingJobId(job.id);
  };

  const handleShareJob = async (job: BatchJob) => {
    if (!job.outputBlob) return;
    const status = await shareAudioBlob(
      job.outputBlob,
      sanitizeBaseName(job.name),
      job.format,
    );
    if (status === 'shared') {
      onNotify('فایل به اشتراک گذاشته شد.', 'success');
    } else if (status === 'unsupported') {
      onNotify(
        'اشتراک‌گذاری مستقیم در این مرورگر پشتیبانی نمی‌شود؛ از دکمه ذخیره استفاده کنید.',
        'info',
      );
    }
  };

  const handleDownloadAllZip = async () => {
    const doneJobs = jobs.filter((j) => j.status === 'done' && j.outputBlob);
    if (doneJobs.length === 0 || zipping) return;

    setZipping(true);
    try {
      const zip = new JSZip();
      const usedNames = new Set<string>();
      for (const job of doneJobs) {
        let name = job.outputName || `${sanitizeBaseName(job.name)}.${job.format}`;
        let counter = 2;
        while (usedNames.has(name)) {
          name = `${sanitizeBaseName(job.name)}-${counter++}.${job.format}`;
        }
        usedNames.add(name);
        zip.file(name, job.outputBlob!);
      }
      const blob = await zip.generateAsync({type: 'blob'});
      triggerDirectDownload(blob, `sedapardaz-batch-${doneJobs.length}.zip`);
      onNotify(`بسته فشرده شامل ${doneJobs.length} فایل صوتی دانلود شد.`, 'success');
    } finally {
      setZipping(false);
    }
  };

  const removeJob = (id: string) => {
    abortControllersRef.current.get(id)?.abort();
    if (playingJobId === id) {
      previewAudioRef.current?.pause();
      setPlayingJobId(null);
    }
    setJobs((prev) => prev.filter((j) => j.id !== id));
  };

  const pendingCount = jobs.filter(
    (j) => j.status === 'waiting' || j.status === 'error',
  ).length;
  const completedCount = jobs.filter((j) => j.status === 'done').length;
  const selectedFormatObj = FORMAT_OPTIONS.find((f) => f.id === defaultFormat)!;

  return (
    <div className="space-y-6">
      <audio
        ref={previewAudioRef}
        onEnded={() => setPlayingJobId(null)}
        className="hidden"
      />

      <input
        ref={inputRef}
        type="file"
        accept="video/*,audio/*"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files) addBatchFiles(e.target.files);
          e.target.value = '';
        }}
      />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Main Dropzone & Batch Queue (8 cols) */}
        <div className="lg:col-span-8 space-y-5">
          {/* Batch dropzone */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDraggingOver(true);
            }}
            onDragLeave={() => setIsDraggingOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDraggingOver(false);
              if (e.dataTransfer.files) addBatchFiles(e.dataTransfer.files);
            }}
            className={`rounded-3xl border border-dashed p-6 sm:p-8 text-center transition-colors ${
              isDraggingOver
                ? 'border-[#0284C7] dark:border-[#38BDF8] bg-[#D8F0FE]/40 dark:bg-[#0B3552]/40'
                : 'border-[#CBD7E3] dark:border-[#243A52] bg-white dark:bg-[#101D2C]'
            }`}
          >
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#D8F0FE] dark:bg-[#0B3552] text-[#0284C7] dark:text-[#38BDF8]">
              <Film className="h-7 w-7" />
            </div>
            <h2 className="mt-4 text-lg sm:text-xl font-bold text-[#0F172A] dark:text-[#ECF4FA]">
              تبدیل پرسرعت و گروهی کلیپ به صوت
            </h2>
            <p className="mt-1.5 text-sm text-[#475A6E] dark:text-[#93ACC2]">
              چندین فایل ویدیویی یا صوتی (تا ۲۰۰ مگابایت برای هر فایل) را هم‌زمان انتخاب کنید و بدون افت کیفیت استخراج نمایید.
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => inputRef.current?.click()}
                className="inline-flex min-h-[48px] items-center gap-2 rounded-2xl bg-[#0284C7] px-6 py-3 text-sm font-semibold text-white hover:bg-[#0369A1] dark:bg-[#38BDF8] dark:text-[#042033] dark:hover:bg-[#7DD3FC] transition-colors cursor-pointer"
              >
                <Upload className="h-5 w-5" />
                انتخاب گروهی کلیپ‌ها و فایل‌ها
              </button>
            </div>
          </div>

          {/* Batch Queue List */}
          {jobs.length > 0 && (
            <section className="rounded-3xl border border-[#CBD7E3] dark:border-[#243A52] bg-white dark:bg-[#101D2C] p-5 sm:p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-base font-bold text-[#0F172A] dark:text-[#ECF4FA]">
                    صف تبدیل گروهی
                  </h3>
                  <p className="mt-0.5 text-xs text-[#475A6E] dark:text-[#93ACC2] tabular-nums">
                    {jobs.length} فایل · {completedCount} تکمیل‌شده · {pendingCount} در انتظار
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {completedCount >= 2 && (
                    <button
                      type="button"
                      disabled={zipping}
                      onClick={handleDownloadAllZip}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[#EEF4F9] dark:bg-[#16273A] px-3.5 text-xs font-semibold text-[#0F172A] dark:text-[#ECF4FA] hover:bg-[#E3EDF5] dark:hover:bg-[#1E334B] cursor-pointer whitespace-nowrap"
                    >
                      <Archive className="h-4 w-4 text-[#0284C7] dark:text-[#38BDF8]" />
                      {zipping ? 'در حال فشرده‌سازی...' : `دانلود همه (${completedCount} فایل ZIP)`}
                    </button>
                  )}
                  {completedCount > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        setJobs((prev) => prev.filter((j) => j.status !== 'done'))
                      }
                      className="min-h-[44px] px-3 text-xs font-medium text-[#475A6E] dark:text-[#93ACC2] hover:text-[#0F172A] dark:hover:text-[#ECF4FA] cursor-pointer whitespace-nowrap"
                    >
                      پاک کردن تکمیل‌شده‌ها
                    </button>
                  )}
                </div>
              </div>

              <div className="divide-y divide-[#CBD7E3]/70 dark:divide-[#243A52]/70">
                {jobs.map((job) => (
                  <div key={job.id} className="py-4 first:pt-1 last:pb-1 space-y-3">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-semibold text-[#0F172A] dark:text-[#ECF4FA] truncate">
                          {job.name}
                        </p>
                        <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[#475A6E] dark:text-[#93ACC2] tabular-nums">
                          <span>{formatBytes(job.size)}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-latin font-semibold uppercase">
                            {job.format}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>
                            {job.format === 'wav' || job.format === 'flac'
                              ? 'بدون افت'
                              : job.bitrate}
                          </span>
                          {job.status === 'done' && job.outputBlob && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="text-[#059669] dark:text-[#34D399] font-medium inline-flex items-center gap-1">
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                آماده ({formatBytes(job.outputBlob.size)})
                              </span>
                              {job.elapsedMs && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="font-mono-num">
                                    {(job.elapsedMs / 1000).toFixed(2)}s
                                  </span>
                                </>
                              )}
                              {job.outputDuration ? (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="font-mono-num">
                                    {formatTimeCompact(job.outputDuration)}
                                  </span>
                                </>
                              ) : null}
                              {job.streamCopied && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span>کپی مستقیم بدون افت</span>
                                </>
                              )}
                            </>
                          )}
                          {job.status === 'error' && (
                            <span className="text-[#DC2626] dark:text-[#F87171] inline-flex items-center gap-1">
                              <AlertCircle className="h-3.5 w-3.5" />
                              {job.error || 'خطا در تبدیل'}
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Controls per item */}
                      <div className="flex items-center gap-1.5 shrink-0">
                        {job.status === 'waiting' && (
                          <select
                            aria-label="فرمت خروجی این فایل"
                            value={job.format}
                            onChange={(e) => {
                              const f = e.target.value as AudioFormat;
                              setJobs((prev) =>
                                prev.map((item) =>
                                  item.id === job.id
                                    ? {...item, format: f}
                                    : item,
                                ),
                              );
                            }}
                            className="min-h-[44px] rounded-xl border border-[#CBD7E3] dark:border-[#243A52] bg-[#EEF4F9] dark:bg-[#0D1723] px-2.5 text-xs font-latin font-bold text-[#0F172A] dark:text-[#ECF4FA]"
                          >
                            {FORMAT_OPTIONS.map((opt) => (
                              <option key={opt.id} value={opt.id}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                        )}

                        {job.status === 'done' && job.outputBlob && (
                          <>
                            <button
                              type="button"
                              onClick={() => handleTogglePreview(job)}
                              aria-label={
                                playingJobId === job.id ? 'توقف' : 'پخش'
                              }
                              className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#EEF4F9] dark:bg-[#16273A] text-[#0F172A] dark:text-[#ECF4FA] hover:bg-[#E3EDF5] dark:hover:bg-[#1E334B] cursor-pointer"
                            >
                              {playingJobId === job.id ? (
                                <Pause className="h-4 w-4" />
                              ) : (
                                <Play className="h-4 w-4" />
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                onSaveRequest({
                                  blob: job.outputBlob!,
                                  suggestedBaseName: sanitizeBaseName(job.name),
                                  format: job.format,
                                  bitrate:
                                    job.format === 'wav' || job.format === 'flac'
                                      ? 'lossless'
                                      : job.bitrate,
                                  duration: job.outputDuration || 0,
                                  processingMs: job.elapsedMs || 0,
                                  operation: 'convert',
                                  historyId: historyIdsRef.current.get(job.id),
                                })
                              }
                              className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl bg-[#0284C7] px-3.5 text-xs font-semibold text-white hover:bg-[#0369A1] dark:bg-[#38BDF8] dark:text-[#042033] cursor-pointer whitespace-nowrap"
                            >
                              <Download className="h-4 w-4" />
                              ذخیره
                            </button>
                            <button
                              type="button"
                              onClick={() => handleShareJob(job)}
                              aria-label="اشتراک‌گذاری مستقیم"
                              className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#D8F0FE] dark:bg-[#0B3552] text-[#074469] dark:text-[#BAE6FD] cursor-pointer"
                            >
                              <Share2 className="h-4 w-4" />
                            </button>
                          </>
                        )}

                        {job.status === 'error' && (
                          <button
                            type="button"
                            onClick={() => runSingleJob(job)}
                            aria-label="تلاش مجدد"
                            className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#EEF4F9] dark:bg-[#16273A] text-[#0284C7] dark:text-[#38BDF8] cursor-pointer"
                          >
                            <RefreshCw className="h-4 w-4" />
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => removeJob(job.id)}
                          aria-label="حذف از صف"
                          className="flex h-11 w-11 items-center justify-center rounded-xl text-[#DC2626] dark:text-[#F87171] hover:bg-[#DC2626]/10 cursor-pointer"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>

                    {(job.status === 'uploading' ||
                      job.status === 'processing') && (
                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-xs text-[#0284C7] dark:text-[#38BDF8]">
                          <span>
                            {job.status === 'uploading'
                              ? 'در حال ارسال فایل...'
                              : 'در حال استخراج صوت با سرعت بالا...'}
                          </span>
                          <span className="font-mono-num font-semibold">
                            {job.progress}%
                          </span>
                        </div>
                        <div className="h-2 w-full overflow-hidden rounded-full bg-[#EEF4F9] dark:bg-[#0D1723]">
                          <div
                            className="h-full rounded-full bg-[#0284C7] dark:bg-[#38BDF8] transition-all duration-200"
                            style={{width: `${job.progress}%`}}
                          />
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>

        {/* Batch Format & Speed Configuration Panel (4 cols) */}
        <aside className="lg:col-span-4 rounded-3xl border border-[#CBD7E3] dark:border-[#243A52] bg-white dark:bg-[#101D2C] p-5 sm:p-6 space-y-5 lg:sticky lg:top-20">
          <div>
            <h3 className="text-base font-bold text-[#0F172A] dark:text-[#ECF4FA]">
              تنظیمات تبدیل و کیفیت
            </h3>
            <p className="mt-1 text-xs text-[#475A6E] dark:text-[#93ACC2]">
              روی فایل‌های در انتظار صف اعمال می‌شود.
            </p>
          </div>

          <div className="space-y-2">
            <span className="text-xs font-semibold text-[#475A6E] dark:text-[#93ACC2]">
              فرمت صوتی مقصد
            </span>
            <div className="grid grid-cols-5 gap-1.5">
              {FORMAT_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    setDefaultFormat(opt.id);
                    applyDefaultsToWaiting(
                      opt.id,
                      defaultBitrate,
                      defaultSampleRate,
                      defaultChannels,
                      streamCopy,
                    );
                  }}
                  className={`min-h-[44px] rounded-xl font-latin text-xs font-bold transition-colors cursor-pointer ${
                    defaultFormat === opt.id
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

          {!selectedFormatObj.lossless && (
            <div className="space-y-2">
              <span className="text-xs font-semibold text-[#475A6E] dark:text-[#93ACC2]">
                بیت‌ریت خروجی
              </span>
              <div className="grid grid-cols-2 gap-2">
                {BITRATE_OPTIONS.filter((b) => b.id !== 'lossless').map((b) => (
                  <button
                    key={b.id}
                    type="button"
                    onClick={() => {
                      setDefaultBitrate(b.id);
                      applyDefaultsToWaiting(
                        defaultFormat,
                        b.id,
                        defaultSampleRate,
                        defaultChannels,
                        streamCopy,
                      );
                    }}
                    className={`min-h-[44px] px-3 py-2 rounded-xl text-right border transition-colors cursor-pointer ${
                      defaultBitrate === b.id
                        ? 'border-[#0284C7] dark:border-[#38BDF8] bg-[#D8F0FE]/60 dark:bg-[#0B3552] text-[#074469] dark:text-[#BAE6FD]'
                        : 'border-[#CBD7E3] dark:border-[#243A52] text-[#0F172A] dark:text-[#ECF4FA] hover:bg-[#EEF4F9] dark:hover:bg-[#16273A]'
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

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-[#475A6E] dark:text-[#93ACC2]">
                نرخ نمونه‌برداری
              </label>
              <select
                value={defaultSampleRate}
                onChange={(e) => {
                  const sr = e.target.value as SampleRate;
                  setDefaultSampleRate(sr);
                  applyDefaultsToWaiting(
                    defaultFormat,
                    defaultBitrate,
                    sr,
                    defaultChannels,
                    streamCopy,
                  );
                }}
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
                value={defaultChannels}
                onChange={(e) => {
                  const ch = e.target.value as ChannelCount;
                  setDefaultChannels(ch);
                  applyDefaultsToWaiting(
                    defaultFormat,
                    defaultBitrate,
                    defaultSampleRate,
                    ch,
                    streamCopy,
                  );
                }}
                className="w-full min-h-[44px] rounded-xl border border-[#CBD7E3] dark:border-[#243A52] bg-[#EEF4F9] dark:bg-[#0D1723] px-3 text-xs text-[#0F172A] dark:text-[#ECF4FA]"
              >
                <option value="2">استریو</option>
                <option value="1">مونو</option>
              </select>
            </div>
          </div>

          {/* Fast stream-copy toggle */}
          <label className="flex items-start gap-3 rounded-2xl bg-[#EEF4F9] dark:bg-[#0D1723] p-3.5 cursor-pointer">
            <input
              type="checkbox"
              checked={streamCopy}
              onChange={(e) => {
                const checked = e.target.checked;
                setStreamCopy(checked);
                applyDefaultsToWaiting(
                  defaultFormat,
                  defaultBitrate,
                  defaultSampleRate,
                  defaultChannels,
                  checked,
                );
              }}
              className="mt-1 h-4 w-4 accent-[#0284C7] dark:accent-[#38BDF8]"
            />
            <span className="text-xs leading-relaxed">
              <span className="block font-semibold text-[#0F172A] dark:text-[#ECF4FA]">
                حالت فوق‌سریع بدون کدگذاری مجدد
              </span>
              <span className="text-[#475A6E] dark:text-[#93ACC2]">
                در صورت سازگاری کدک ویدیو، صدا مستقیماً و بدون ذره‌ای افت کیفیت استخراج می‌شود.
              </span>
            </span>
          </label>

          <button
            type="button"
            disabled={isRunning || pendingCount === 0}
            onClick={handleStartBatch}
            className="w-full min-h-[50px] inline-flex items-center justify-center gap-2 rounded-2xl bg-[#0284C7] px-5 py-3 text-sm font-bold text-white hover:bg-[#0369A1] dark:bg-[#38BDF8] dark:text-[#042033] dark:hover:bg-[#7DD3FC] disabled:opacity-50 transition-colors cursor-pointer"
          >
            <Zap className="h-5 w-5" />
            {isRunning
              ? 'در حال تبدیل صف...'
              : pendingCount > 0
                ? `شروع تبدیل (${pendingCount} فایل)`
                : 'ابتدا فایل اضافه کنید'}
          </button>
        </aside>
      </div>
    </div>
  );
};
