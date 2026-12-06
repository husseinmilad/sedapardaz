import React, {useEffect, useMemo, useState} from 'react';
import {
  Check,
  Download,
  FolderOpen,
  HardDrive,
  Share2,
  X,
} from 'lucide-react';
import {
  saveToPickedDirectory,
  saveWithNativePickerOrDownload,
  shareAudioBlob,
  supportsDirectoryPicker,
  supportsSaveFilePicker,
} from '../services/fileActions';
import {
  formatBytes,
  formatTime,
  sanitizeBaseName,
  type SaveDialogPayload,
  STORAGE_FOLDERS,
} from '../types/audio';

interface SaveFileSheetProps {
  payload: SaveDialogPayload | null;
  onClose: () => void;
  onSaved: (finalFileName: string, folderLabel: string) => void;
  onNotify: (message: string, tone?: 'info' | 'success' | 'error') => void;
}

export const SaveFileSheet: React.FC<SaveFileSheetProps> = ({
  payload,
  onClose,
  onSaved,
  onNotify,
}) => {
  const [fileName, setFileName] = useState('');
  const [selectedFolder, setSelectedFolder] = useState(STORAGE_FOLDERS[0].id);
  const [customFolder, setCustomFolder] = useState('');
  const [saving, setSaving] = useState(false);
  const [sharing, setSharing] = useState(false);

  const previewUrl = useMemo(() => {
    if (!payload) return '';
    return URL.createObjectURL(payload.blob);
  }, [payload]);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  useEffect(() => {
    if (payload) {
      setFileName(sanitizeBaseName(payload.suggestedBaseName));
      setCustomFolder('');
    }
  }, [payload]);

  if (!payload) return null;

  const canPickFolder = supportsDirectoryPicker();
  const canSavePicker = supportsSaveFilePicker();
  const activeFolderLabel = customFolder.trim() || selectedFolder;
  const fullDisplayName = `${sanitizeBaseName(fileName)}.${payload.format}`;

  const handleSave = async (useSystemPicker: boolean) => {
    setSaving(true);
    try {
      const res = await saveWithNativePickerOrDownload(
        payload.blob,
        fileName,
        payload.format,
        useSystemPicker,
      );
      if (res.cancelled) {
        onNotify('ذخیره‌سازی لغو شد.', 'info');
      } else if (res.saved) {
        onSaved(res.savedFileName, activeFolderLabel);
        onNotify(
          `فایل «${res.savedFileName}» با موفقیت ذخیره شد.`,
          'success',
        );
        onClose();
      }
    } finally {
      setSaving(false);
    }
  };

  const handlePickDeviceFolder = async () => {
    setSaving(true);
    try {
      const res = await saveToPickedDirectory(
        payload.blob,
        fileName,
        payload.format,
      );
      if (res.cancelled) {
        onNotify('انتخاب پوشه لغو شد.', 'info');
      } else if (res.saved) {
        const folder = res.directoryName || activeFolderLabel;
        onSaved(fullDisplayName, folder);
        onNotify(`فایل در پوشه «${folder}» ذخیره شد.`, 'success');
        onClose();
      }
    } finally {
      setSaving(false);
    }
  };

  const handleShare = async () => {
    setSharing(true);
    try {
      const status = await shareAudioBlob(
        payload.blob,
        fileName,
        payload.format,
      );
      if (status === 'shared') {
        onNotify('فایل با موفقیت به اشتراک گذاشته شد.', 'success');
      } else if (status === 'unsupported') {
        onNotify(
          'مرورگر فعلی اشتراک‌گذاری مستقیم فایل را پشتیبانی نمی‌کند؛ می‌توانید فایل را ذخیره کنید.',
          'info',
        );
      }
    } finally {
      setSharing(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-sm p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="save-sheet-title"
    >
      <div className="w-full max-w-lg rounded-t-3xl sm:rounded-3xl bg-white dark:bg-[#101D2C] border border-[#CBD7E3] dark:border-[#243A52] shadow-2xl max-h-[92vh] flex flex-col">
        {/* Mobile drag handle */}
        <div className="sm:hidden pt-3 pb-1 flex justify-center">
          <div className="h-1.5 w-10 rounded-full bg-[#CBD7E3] dark:bg-[#243A52]" />
        </div>

        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-[#CBD7E3]/70 dark:border-[#243A52]/70">
          <div>
            <h2
              id="save-sheet-title"
              className="text-lg font-bold text-[#0F172A] dark:text-[#ECF4FA]"
            >
              انتخاب نام و مکان ذخیره‌سازی
            </h2>
            <p className="mt-0.5 text-xs text-[#475A6E] dark:text-[#93ACC2] tabular-nums">
              {payload.format.toUpperCase()} · {formatBytes(payload.blob.size)} ·{' '}
              <span className="font-mono-num">{formatTime(payload.duration)}</span>
              {payload.processingMs > 0 && (
                <>
                  {' · '}
                  <span className="font-mono-num">
                    {(payload.processingMs / 1000).toFixed(2)}s
                  </span>
                </>
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="بستن"
            className="flex h-11 w-11 items-center justify-center rounded-xl text-[#475A6E] dark:text-[#93ACC2] hover:bg-[#EEF4F9] dark:hover:bg-[#16273A] cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Scrollable body */}
        <div className="overflow-y-auto px-6 py-5 space-y-5">
          {/* Audio Preview */}
          <div className="space-y-1.5">
            <span className="text-xs font-semibold text-[#475A6E] dark:text-[#93ACC2]">
              پیش‌نمایش فایل خروجی
            </span>
            <audio
              controls
              src={previewUrl}
              className="w-full h-11 rounded-xl"
            />
          </div>

          {/* File name input */}
          <div className="space-y-1.5">
            <label
              htmlFor="output-filename-input"
              className="block text-xs font-semibold text-[#475A6E] dark:text-[#93ACC2]"
            >
              نام فایل خروجی
            </label>
            <div className="flex items-center rounded-2xl border border-[#CBD7E3] dark:border-[#243A52] bg-[#EEF4F9] dark:bg-[#0D1723] overflow-hidden focus-within:border-[#0284C7] dark:focus-within:border-[#38BDF8]">
              <input
                id="output-filename-input"
                type="text"
                value={fileName}
                onChange={(e) => setFileName(e.target.value)}
                placeholder="نام فایل را وارد کنید"
                className="flex-1 min-h-[48px] bg-transparent px-4 text-sm font-medium text-[#0F172A] dark:text-[#ECF4FA] focus:outline-none"
              />
              <span
                dir="ltr"
                className="px-4 font-mono-num text-xs font-bold text-[#0284C7] dark:text-[#38BDF8]"
              >
                .{payload.format}
              </span>
            </div>
          </div>

          {/* Storage location selector */}
          <div className="space-y-2">
            <span className="flex items-center gap-1.5 text-xs font-semibold text-[#475A6E] dark:text-[#93ACC2]">
              <HardDrive className="h-3.5 w-3.5" />
              مکان ذخیره‌سازی در حافظه داخلی گوشی
            </span>
            <div className="grid grid-cols-1 gap-2">
              {STORAGE_FOLDERS.map((folder) => {
                const active = selectedFolder === folder.id && !customFolder;
                return (
                  <button
                    key={folder.id}
                    type="button"
                    onClick={() => {
                      setSelectedFolder(folder.id);
                      setCustomFolder('');
                    }}
                    className={`flex min-h-[46px] items-center justify-between rounded-xl border px-3.5 py-2.5 text-right text-xs transition-colors cursor-pointer ${
                      active
                        ? 'border-[#0284C7] dark:border-[#38BDF8] bg-[#D8F0FE]/60 dark:bg-[#0B3552] text-[#074469] dark:text-[#BAE6FD] font-semibold'
                        : 'border-[#CBD7E3] dark:border-[#243A52] text-[#0F172A] dark:text-[#ECF4FA] hover:bg-[#EEF4F9] dark:hover:bg-[#16273A]'
                    }`}
                  >
                    <span className="truncate">{folder.label}</span>
                    {active && <Check className="h-4 w-4 shrink-0" />}
                  </button>
                );
              })}
            </div>

            <input
              type="text"
              value={customFolder}
              onChange={(e) => setCustomFolder(e.target.value)}
              placeholder="یا مسیر دلخواه بنویسید (مثلاً Music/Podcast)"
              className="w-full min-h-[44px] rounded-xl border border-[#CBD7E3] dark:border-[#243A52] bg-[#EEF4F9] dark:bg-[#0D1723] px-3.5 text-xs text-[#0F172A] dark:text-[#ECF4FA] focus:outline-none focus:border-[#0284C7] dark:focus:border-[#38BDF8]"
            />

            <p className="text-[11px] text-[#475A6E] dark:text-[#93ACC2] truncate">
              مسیر نهایی:{' '}
              <span dir="ltr" className="font-mono-num">
                /{activeFolderLabel}/{fullDisplayName}
              </span>
            </p>
          </div>
        </div>

        {/* Sticky action bar */}
        <div className="px-6 py-4 border-t border-[#CBD7E3]/70 dark:border-[#243A52]/70 space-y-2.5 pb-safe">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <button
              type="button"
              disabled={saving}
              onClick={() => handleSave(canSavePicker)}
              className="min-h-[48px] inline-flex items-center justify-center gap-2 rounded-2xl bg-[#0284C7] px-4 py-2.5 text-sm font-bold text-white hover:bg-[#0369A1] dark:bg-[#38BDF8] dark:text-[#042033] dark:hover:bg-[#7DD3FC] transition-colors cursor-pointer"
            >
              <Download className="h-4 w-4" />
              {canSavePicker ? 'انتخاب مسیر و ذخیره' : 'ذخیره در حافظه'}
            </button>

            <button
              type="button"
              disabled={sharing}
              onClick={handleShare}
              className="min-h-[48px] inline-flex items-center justify-center gap-2 rounded-2xl border border-[#CBD7E3] dark:border-[#243A52] bg-[#EEF4F9] dark:bg-[#16273A] px-4 py-2.5 text-sm font-semibold text-[#0F172A] dark:text-[#ECF4FA] hover:bg-[#E3EDF5] dark:hover:bg-[#1E334B] transition-colors cursor-pointer"
            >
              <Share2 className="h-4 w-4 text-[#0284C7] dark:text-[#38BDF8]" />
              اشتراک‌گذاری مستقیم
            </button>
          </div>

          {canPickFolder && (
            <button
              type="button"
              disabled={saving}
              onClick={handlePickDeviceFolder}
              className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl text-xs font-semibold text-[#0284C7] dark:text-[#38BDF8] hover:bg-[#D8F0FE]/40 dark:hover:bg-[#0B3552]/50 transition-colors cursor-pointer"
            >
              <FolderOpen className="h-4 w-4" />
              انتخاب مستقیم پوشه از حافظه دستگاه
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
