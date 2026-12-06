import React, {useCallback, useEffect, useState} from 'react';
import {
  AudioLines,
  Clock,
  Film,
  Moon,
  Smartphone,
  Sun,
  WifiOff,
} from 'lucide-react';
import {ApkCenterView} from './components/ApkCenterView';
import {AudioEditorView} from './components/AudioEditorView';
import {BatchConverterView} from './components/BatchConverterView';
import {HistoryView} from './components/HistoryView';
import {PWAInstallButton} from './components/PWAInstallButton';
import {SaveFileSheet} from './components/SaveFileSheet';
import {useOnlineStatus} from './hooks/useOnlineStatus';
import {
  clearAllHistory,
  deleteHistoryRecord,
  getAllHistory,
  saveHistoryRecord,
  updateHistoryFolderAndName,
} from './services/historyDb';
import {
  type AppTab,
  generateId,
  type HistoryRecord,
  sanitizeBaseName,
  type SaveDialogPayload,
  STORAGE_FOLDERS,
} from './types/audio';

interface ToastState {
  id: number;
  message: string;
  tone: 'info' | 'success' | 'error';
}

const NAV_ITEMS: {
  id: AppTab;
  label: string;
  mobileLabel: string;
  icon: React.FC<{className?: string}>;
}[] = [
  {id: 'editor', label: 'ویرایش صوت', mobileLabel: 'ویرایش', icon: AudioLines},
  {id: 'converter', label: 'تبدیل گروهی', mobileLabel: 'تبدیل', icon: Film},
  {id: 'history', label: 'تاریخچه', mobileLabel: 'تاریخچه', icon: Clock},
  {id: 'apk', label: 'نصب و APK', mobileLabel: 'APK', icon: Smartphone},
];

export default function App() {
  const [activeTab, setActiveTab] = useState<AppTab>('editor');
  const [isDark, setIsDark] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true;
    const saved = window.localStorage.getItem('sedapardaz_theme');
    return saved ? saved === 'dark' : true;
  });

  const [history, setHistory] = useState<HistoryRecord[]>([]);
  const [savePayload, setSavePayload] = useState<SaveDialogPayload | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const isOnline = useOnlineStatus();

  // Sync Tailwind v4 .dark class & browser theme-color meta tag
  useEffect(() => {
    const root = document.documentElement;
    if (isDark) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    window.localStorage.setItem('sedapardaz_theme', isDark ? 'dark' : 'light');
    const themeMeta = document.querySelector('meta[name="theme-color"]');
    if (themeMeta) {
      themeMeta.setAttribute('content', isDark ? '#09111A' : '#F6F9FC');
    }
  }, [isDark]);

  // Load conversion history from IndexedDB on mount
  const refreshHistory = useCallback(async () => {
    const items = await getAllHistory();
    setHistory(items);
  }, []);

  useEffect(() => {
    refreshHistory();
  }, [refreshHistory]);

  const notify = useCallback(
    (message: string, tone: 'info' | 'success' | 'error' = 'info') => {
      const id = Date.now();
      setToast({id, message, tone});
      window.setTimeout(() => {
        setToast((prev) => (prev?.id === id ? null : prev));
      }, 3800);
    },
    [],
  );

  // Persist output blob to IndexedDB and return its record ID
  const persistOutputToHistory = useCallback(
    async (payload: SaveDialogPayload): Promise<string> => {
      const id = generateId();
      const record: HistoryRecord = {
        id,
        fileName: `${sanitizeBaseName(payload.suggestedBaseName)}.${payload.format}`,
        folderLabel: STORAGE_FOLDERS[0].id,
        operation: payload.operation,
        format: payload.format,
        bitrate: payload.bitrate,
        duration: payload.duration,
        size: payload.blob.size,
        processingMs: payload.processingMs,
        createdAt: Date.now(),
        blob: payload.blob,
      };
      await saveHistoryRecord(record);
      await refreshHistory();
      return id;
    },
    [refreshHistory],
  );

  const handleEditorExportReady = useCallback(
    async (payload: SaveDialogPayload) => {
      const historyId = await persistOutputToHistory(payload);
      setSavePayload({...payload, historyId});
    },
    [persistOutputToHistory],
  );

  const handleSavedInSheet = useCallback(
    async (finalFileName: string, folderLabel: string) => {
      if (savePayload?.historyId) {
        await updateHistoryFolderAndName(
          savePayload.historyId,
          finalFileName,
          folderLabel,
        );
        await refreshHistory();
      }
    },
    [savePayload?.historyId, refreshHistory],
  );

  const handleDeleteHistory = useCallback(
    async (id: string) => {
      await deleteHistoryRecord(id);
      await refreshHistory();
      notify('مورد از تاریخچه حذف شد.', 'info');
    },
    [refreshHistory, notify],
  );

  const handleClearHistory = useCallback(async () => {
    await clearAllHistory();
    await refreshHistory();
  }, [refreshHistory]);

  const currentTitle =
    activeTab === 'editor'
      ? 'ویرایشگر شکل موج (برش و ادغام)'
      : activeTab === 'converter'
        ? 'تبدیل گروهی کلیپ به صوت'
        : activeTab === 'history'
          ? 'تاریخچه فایل‌های خروجی'
          : 'نصب اندروید و بسته ساخت APK';

  return (
    <div className="min-h-screen flex flex-col bg-[#F6F9FC] text-[#0F172A] dark:bg-[#09111A] dark:text-[#ECF4FA]">
      {/* Top Navigation Bar (Strict 3-zone contract on desktop, compact 56px bar on mobile) */}
      <header className="sticky top-0 z-30 h-14 md:h-16 border-b border-[#CBD7E3]/80 dark:border-[#243A52]/80 bg-white/85 dark:bg-[#09111A]/85 backdrop-blur-md">
        <div className="mx-auto flex h-full max-w-7xl items-center justify-between gap-8 px-4 sm:px-6">
          {/* Zone 1: Brand Wordmark */}
          <button
            type="button"
            onClick={() => setActiveTab('editor')}
            className="flex items-center gap-2.5 text-lg font-bold tracking-tight text-[#0F172A] dark:text-[#ECF4FA] whitespace-nowrap shrink-0 cursor-pointer"
          >
            <img
              src="/icon.svg"
              alt="صداپرداز"
              className="h-8 w-8 rounded-lg shrink-0"
            />
            <span>صداپرداز</span>
          </button>

          {/* Zone 2: Clean single-line text nav links (Desktop) */}
          <nav
            aria-label="ناوبری اصلی"
            className="hidden md:flex items-center gap-7 text-sm font-medium"
          >
            {NAV_ITEMS.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`relative py-1 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    active
                      ? 'text-[#0284C7] dark:text-[#38BDF8] font-semibold'
                      : 'text-[#475A6E] dark:text-[#93ACC2] hover:text-[#0F172A] dark:hover:text-[#ECF4FA]'
                  }`}
                >
                  {item.label}
                  {active && (
                    <span className="absolute right-0 left-0 -bottom-[21px] h-0.5 rounded-full bg-[#0284C7] dark:bg-[#38BDF8]" />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Single Primary Action */}
          <div className="flex items-center shrink-0">
            <PWAInstallButton
              compact
              onOpenApkCenter={() => setActiveTab('apk')}
            />
          </div>
        </div>
      </header>

      {/* Main Content Canvas */}
      <main className="flex-1 mx-auto w-full max-w-7xl px-4 sm:px-6 pt-5 pb-24 md:pb-12 space-y-6">
        {/* Contextual Workspace Header + Theme Switcher */}
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0">
            <h1 className="text-xl sm:text-2xl font-bold text-[#0F172A] dark:text-[#ECF4FA]">
              {currentTitle}
            </h1>
            <p className="mt-1 text-xs sm:text-sm text-[#475A6E] dark:text-[#93ACC2]">
              پشتیبانی تا ۲۰۰ مگابایت · فرمت‌های MP3 / M4A / WAV / FLAC / OGG · بدون افت کیفیت
            </p>
          </div>

          <button
            type="button"
            onClick={() => setIsDark((prev) => !prev)}
            aria-label={isDark ? 'تغییر به تم روشن' : 'تغییر به تم تیره'}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-2xl border border-[#CBD7E3] dark:border-[#243A52] bg-white dark:bg-[#101D2C] px-4 text-xs font-semibold text-[#0F172A] dark:text-[#ECF4FA] hover:bg-[#EEF4F9] dark:hover:bg-[#16273A] transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            {isDark ? (
              <>
                <Sun className="h-4 w-4 text-[#38BDF8]" />
                تم روشن
              </>
            ) : (
              <>
                <Moon className="h-4 w-4 text-[#0284C7]" />
                تم تیره اقیانوسی
              </>
            )}
          </button>
        </div>

        {/* Active Tab View */}
        {activeTab === 'editor' && (
          <AudioEditorView
            isDark={isDark}
            onExportReady={handleEditorExportReady}
            onNotify={notify}
          />
        )}

        {activeTab === 'converter' && (
          <BatchConverterView
            onSaveRequest={(payload) => setSavePayload(payload)}
            onJobCompleted={persistOutputToHistory}
            onNotify={notify}
          />
        )}

        {activeTab === 'history' && (
          <HistoryView
            records={history}
            onSaveRequest={(payload) => setSavePayload(payload)}
            onDelete={handleDeleteHistory}
            onClearAll={handleClearHistory}
            onNotify={notify}
          />
        )}

        {activeTab === 'apk' && <ApkCenterView onNotify={notify} />}
      </main>

      {/* Mobile Fixed Material 3 Bottom Navigation Bar (height 60px -> total sticky <= 14.5% of viewport) */}
      <nav
        aria-label="ناوبری پایین موبایل"
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 border-t border-[#CBD7E3]/90 dark:border-[#243A52]/90 bg-white/95 dark:bg-[#0D1723]/95 backdrop-blur-md pb-safe"
      >
        <div className="grid grid-cols-4 h-[60px] items-center">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className="flex flex-col items-center justify-center min-h-[48px] gap-0.5 cursor-pointer"
              >
                <span
                  className={`flex h-7 w-14 items-center justify-center rounded-full transition-colors ${
                    active
                      ? 'bg-[#D8F0FE] dark:bg-[#0B3552] text-[#0284C7] dark:text-[#38BDF8]'
                      : 'text-[#475A6E] dark:text-[#93ACC2]'
                  }`}
                >
                  <Icon className="h-[20px] w-[20px]" />
                </span>
                <span
                  className={`text-[11px] font-medium leading-none ${
                    active
                      ? 'text-[#0284C7] dark:text-[#38BDF8] font-semibold'
                      : 'text-[#475A6E] dark:text-[#93ACC2]'
                  }`}
                >
                  {item.mobileLabel}
                </span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Save Location & Filename Bottom Sheet */}
      <SaveFileSheet
        payload={savePayload}
        onClose={() => setSavePayload(null)}
        onSaved={handleSavedInSheet}
        onNotify={notify}
      />

      {/* Offline Banner */}
      {!isOnline && (
        <div className="fixed bottom-20 md:bottom-5 left-4 z-40 flex items-center gap-2 rounded-2xl bg-[#0F172A] dark:bg-[#16273A] border border-[#243A52] px-4 py-2.5 text-xs font-medium text-[#ECF4FA] shadow-lg">
          <WifiOff className="h-4 w-4 text-[#38BDF8]" />
          حالت آفلاین — تاریخچه و برش صوت WAV فعال است
        </div>
      )}

      {/* Material 3 Toast Notification */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className={`fixed bottom-20 md:bottom-6 right-4 left-4 sm:left-auto sm:max-w-md z-50 rounded-2xl px-4 py-3 text-sm font-medium shadow-xl border ${
            toast.tone === 'error'
              ? 'bg-[#FEF2F2] text-[#991B1B] border-[#FECACA] dark:bg-[#2B1014] dark:text-[#FCA5A5] dark:border-[#7F1D1D]'
              : toast.tone === 'success'
                ? 'bg-[#ECFDF5] text-[#065F46] border-[#A7F3D0] dark:bg-[#082B22] dark:text-[#6EE7B7] dark:border-[#065F46]'
                : 'bg-white text-[#0F172A] border-[#CBD7E3] dark:bg-[#16273A] dark:text-[#ECF4FA] dark:border-[#243A52]'
          }`}
        >
          {toast.message}
        </div>
      )}
    </div>
  );
}
