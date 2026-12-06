import React, {useEffect, useMemo, useRef, useState} from 'react';
import {
  Clock,
  Download,
  Pause,
  Play,
  Search,
  Share2,
  Trash2,
} from 'lucide-react';
import {shareAudioBlob} from '../services/fileActions';
import {
  type AudioFormat,
  FORMAT_OPTIONS,
  formatBytes,
  formatTimeCompact,
  getOperationLabel,
  type HistoryRecord,
  sanitizeBaseName,
  type SaveDialogPayload,
} from '../types/audio';

interface HistoryViewProps {
  records: HistoryRecord[];
  onSaveRequest: (payload: SaveDialogPayload) => void;
  onDelete: (id: string) => Promise<void>;
  onClearAll: () => Promise<void>;
  onNotify: (message: string, tone?: 'info' | 'success' | 'error') => void;
}

export const HistoryView: React.FC<HistoryViewProps> = ({
  records,
  onSaveRequest,
  onDelete,
  onClearAll,
  onNotify,
}) => {
  const [query, setQuery] = useState('');
  const [opFilter, setOpFilter] = useState<'all' | HistoryRecord['operation']>(
    'all',
  );
  const [formatFilter, setFormatFilter] = useState<'all' | AudioFormat>('all');
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const urlRef = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    };
  }, []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return records.filter((rec) => {
      if (opFilter !== 'all' && rec.operation !== opFilter) return false;
      if (formatFilter !== 'all' && rec.format !== formatFilter) return false;
      if (
        q &&
        !rec.fileName.toLowerCase().includes(q) &&
        !rec.folderLabel.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [records, query, opFilter, formatFilter]);

  const totalBytes = useMemo(
    () => records.reduce((sum, r) => sum + (r.size || 0), 0),
    [records],
  );

  const togglePlay = (rec: HistoryRecord) => {
    const el = audioRef.current;
    if (!el) return;
    if (playingId === rec.id) {
      el.pause();
      setPlayingId(null);
      return;
    }
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    const url = URL.createObjectURL(rec.blob);
    urlRef.current = url;
    el.src = url;
    el.play().catch(() => {});
    setPlayingId(rec.id);
  };

  const handleShare = async (rec: HistoryRecord) => {
    const res = await shareAudioBlob(
      rec.blob,
      sanitizeBaseName(rec.fileName),
      rec.format,
    );
    if (res === 'shared') {
      onNotify('فایل به اشتراک گذاشته شد.', 'success');
    } else if (res === 'unsupported') {
      onNotify(
        'اشتراک‌گذاری مستقیم در این مرورگر پشتیبانی نمی‌شود؛ از گزینه ذخیره استفاده کنید.',
        'info',
      );
    }
  };

  const formatDate = (ts: number) => {
    try {
      return new Intl.DateTimeFormat('fa-IR', {
        dateStyle: 'medium',
        timeStyle: 'short',
      }).format(new Date(ts));
    } catch {
      return new Date(ts).toLocaleString();
    }
  };

  return (
    <div className="space-y-6">
      <audio
        ref={audioRef}
        onEnded={() => setPlayingId(null)}
        className="hidden"
      />

      {/* Filter & Search Bar */}
      <section className="rounded-3xl border border-[#CBD7E3] dark:border-[#243A52] bg-white dark:bg-[#101D2C] p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-[#0F172A] dark:text-[#ECF4FA]">
              تاریخچه تبدیل‌ها و ویرایش‌ها
            </h2>
            <p className="mt-0.5 text-xs text-[#475A6E] dark:text-[#93ACC2] tabular-nums">
              {records.length} فایل ذخیره‌شده روی دستگاه · فضای اشغال‌شده:{' '}
              {formatBytes(totalBytes)}
            </p>
          </div>

          {records.length > 0 && (
            <div className="flex items-center gap-2">
              {confirmClear ? (
                <>
                  <button
                    type="button"
                    onClick={async () => {
                      await onClearAll();
                      setConfirmClear(false);
                      onNotify('تاریخچه به‌طور کامل پاک شد.', 'info');
                    }}
                    className="min-h-[44px] rounded-xl bg-[#DC2626] px-4 text-xs font-semibold text-white cursor-pointer whitespace-nowrap"
                  >
                    تأیید پاک‌سازی همه
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClear(false)}
                    className="min-h-[44px] rounded-xl bg-[#EEF4F9] dark:bg-[#16273A] px-3.5 text-xs font-medium text-[#0F172A] dark:text-[#ECF4FA] cursor-pointer"
                  >
                    انصراف
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmClear(true)}
                  className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl px-3.5 text-xs font-medium text-[#DC2626] dark:text-[#F87171] hover:bg-[#DC2626]/10 cursor-pointer whitespace-nowrap"
                >
                  <Trash2 className="h-4 w-4" />
                  پاک‌سازی تاریخچه
                </button>
              )}
            </div>
          )}
        </div>

        <div className="flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[#475A6E] dark:text-[#93ACC2]" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="جستجو در نام فایل یا پوشه مقصد..."
              className="w-full min-h-[44px] rounded-xl border border-[#CBD7E3] dark:border-[#243A52] bg-[#EEF4F9] dark:bg-[#0D1723] pr-10 pl-4 text-sm text-[#0F172A] dark:text-[#ECF4FA] focus:outline-none focus:border-[#0284C7] dark:focus:border-[#38BDF8]"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-xl bg-[#EEF4F9] dark:bg-[#0D1723] p-1 border border-[#CBD7E3] dark:border-[#243A52]">
              {(
                [
                  {id: 'all', label: 'همه'},
                  {id: 'convert', label: 'تبدیل'},
                  {id: 'trim', label: 'برش'},
                  {id: 'merge', label: 'ادغام'},
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setOpFilter(item.id)}
                  className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    opFilter === item.id
                      ? 'bg-[#0284C7] text-white dark:bg-[#38BDF8] dark:text-[#042033]'
                      : 'text-[#475A6E] dark:text-[#93ACC2]'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>

            <select
              aria-label="فیلتر فرمت"
              value={formatFilter}
              onChange={(e) =>
                setFormatFilter(e.target.value as 'all' | AudioFormat)
              }
              className="min-h-[44px] rounded-xl border border-[#CBD7E3] dark:border-[#243A52] bg-[#EEF4F9] dark:bg-[#0D1723] px-3 text-xs font-semibold text-[#0F172A] dark:text-[#ECF4FA]"
            >
              <option value="all">همه فرمت‌ها</option>
              {FORMAT_OPTIONS.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.label}
                </option>
              ))}
            </select>
          </div>
        </div>
      </section>

      {/* Records List */}
      {filtered.length === 0 ? (
        <div className="rounded-3xl border border-[#CBD7E3] dark:border-[#243A52] bg-white dark:bg-[#101D2C] p-10 text-center">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#EEF4F9] dark:bg-[#16273A] text-[#475A6E] dark:text-[#93ACC2]">
            <Clock className="h-7 w-7" />
          </div>
          <h3 className="mt-4 text-base font-bold text-[#0F172A] dark:text-[#ECF4FA]">
            {records.length === 0
              ? 'هنوز هیچ تبدیلی ثبت نشده است'
              : 'نتیجه‌ای با این فیلتر یافت نشد'}
          </h3>
          <p className="mt-1.5 text-sm text-[#475A6E] dark:text-[#93ACC2]">
            {records.length === 0
              ? 'فایل‌هایی که ویرایش یا تبدیل کنید به‌صورت خودکار برای پخش آفلاین، ذخیره مجدد و اشتراک‌گذاری اینجا نگهداری می‌شوند.'
              : 'عبارت جستجو یا فیلتر فرمت را تغییر دهید.'}
          </p>
        </div>
      ) : (
        <section className="rounded-3xl border border-[#CBD7E3] dark:border-[#243A52] bg-white dark:bg-[#101D2C] divide-y divide-[#CBD7E3]/70 dark:divide-[#243A52]/70 px-5 sm:px-6">
          {filtered.map((rec) => (
            <div
              key={rec.id}
              className="py-4 flex flex-wrap items-center justify-between gap-3"
            >
              <div className="flex items-center gap-3 min-w-0 flex-1">
                <button
                  type="button"
                  onClick={() => togglePlay(rec)}
                  aria-label={playingId === rec.id ? 'توقف' : 'پخش'}
                  className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl transition-colors cursor-pointer ${
                    playingId === rec.id
                      ? 'bg-[#0284C7] text-white dark:bg-[#38BDF8] dark:text-[#042033]'
                      : 'bg-[#EEF4F9] dark:bg-[#16273A] text-[#0284C7] dark:text-[#38BDF8]'
                  }`}
                >
                  {playingId === rec.id ? (
                    <Pause className="h-5 w-5" />
                  ) : (
                    <Play className="h-5 w-5" />
                  )}
                </button>

                <div className="min-w-0">
                  <p className="text-sm font-semibold text-[#0F172A] dark:text-[#ECF4FA] truncate">
                    {rec.fileName}
                  </p>
                  <p className="mt-1 text-xs text-[#475A6E] dark:text-[#93ACC2] flex flex-wrap items-center gap-1.5 tabular-nums">
                    <span>{getOperationLabel(rec.operation)}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-latin font-semibold uppercase">
                      {rec.format}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{formatBytes(rec.size)}</span>
                    {rec.duration > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono-num">
                          {formatTimeCompact(rec.duration)}
                        </span>
                      </>
                    )}
                    <span aria-hidden="true">·</span>
                    <span dir="ltr" className="font-mono-num">
                      /{rec.folderLabel}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{formatDate(rec.createdAt)}</span>
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() =>
                    onSaveRequest({
                      blob: rec.blob,
                      suggestedBaseName: sanitizeBaseName(rec.fileName),
                      format: rec.format,
                      bitrate: rec.bitrate,
                      duration: rec.duration,
                      processingMs: rec.processingMs,
                      operation: rec.operation,
                      historyId: rec.id,
                    })
                  }
                  className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl bg-[#EEF4F9] dark:bg-[#16273A] px-3.5 text-xs font-semibold text-[#0F172A] dark:text-[#ECF4FA] hover:bg-[#E3EDF5] dark:hover:bg-[#1E334B] cursor-pointer whitespace-nowrap"
                >
                  <Download className="h-4 w-4 text-[#0284C7] dark:text-[#38BDF8]" />
                  ذخیره
                </button>
                <button
                  type="button"
                  onClick={() => handleShare(rec)}
                  aria-label="اشتراک‌گذاری مستقیم"
                  className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#D8F0FE] dark:bg-[#0B3552] text-[#074469] dark:text-[#BAE6FD] cursor-pointer"
                >
                  <Share2 className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => onDelete(rec.id)}
                  aria-label="حذف از تاریخچه"
                  className="flex h-11 w-11 items-center justify-center rounded-xl text-[#DC2626] dark:text-[#F87171] hover:bg-[#DC2626]/10 cursor-pointer"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            </div>
          ))}
        </section>
      )}
    </div>
  );
};
