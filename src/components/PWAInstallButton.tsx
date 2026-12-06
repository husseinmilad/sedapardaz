import React, {useState} from 'react';
import {Download, Smartphone, X} from 'lucide-react';
import {usePWAInstall} from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  compact?: boolean;
  onOpenApkCenter?: () => void;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  compact = false,
  onOpenApkCenter,
}) => {
  const {isInstallable, isInstalled, isIOS, install} = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        className={`inline-flex items-center justify-center gap-2 rounded-xl bg-[#0284C7] text-white hover:bg-[#0369A1] dark:bg-[#38BDF8] dark:text-[#042033] dark:hover:bg-[#7DD3FC] font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
          compact ? 'min-h-[40px] px-3.5 text-xs' : 'min-h-[48px] px-5 text-sm'
        }`}
      >
        <Download className="h-4 w-4" />
        نصب اپلیکیشن
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className={`inline-flex items-center justify-center gap-2 rounded-xl bg-[#0284C7] text-white hover:bg-[#0369A1] dark:bg-[#38BDF8] dark:text-[#042033] font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
            compact ? 'min-h-[40px] px-3.5 text-xs' : 'min-h-[48px] px-5 text-sm'
          }`}
        >
          <Smartphone className="h-4 w-4" />
          نصب روی گوشی
        </button>

        {showIOSGuide && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
            <div className="w-full max-w-sm rounded-3xl bg-white dark:bg-[#101D2C] border border-[#CBD7E3] dark:border-[#243A52] p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-base font-bold text-[#0F172A] dark:text-[#ECF4FA]">
                  نصب صداپرداز روی آیفون و آیپد
                </h3>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  aria-label="بستن"
                  className="flex h-10 w-10 items-center justify-center rounded-xl text-[#475A6E] dark:text-[#93ACC2]"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
              <ol className="space-y-2 text-sm text-[#475A6E] dark:text-[#93ACC2] list-decimal list-inside">
                <li>دکمه Share را در نوار پایین مرورگر Safari لمس کنید.</li>
                <li>گزینه Add to Home Screen را انتخاب نمایید.</li>
                <li>روی Add بزنید تا آیکون «صداپرداز» اضافه شود.</li>
              </ol>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="w-full min-h-[44px] rounded-xl bg-[#EEF4F9] dark:bg-[#16273A] text-sm font-semibold text-[#0F172A] dark:text-[#ECF4FA] cursor-pointer"
              >
                متوجه شدم
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  if (onOpenApkCenter) {
    return (
      <button
        type="button"
        onClick={onOpenApkCenter}
        className={`inline-flex items-center justify-center gap-2 rounded-xl bg-[#0284C7] text-white hover:bg-[#0369A1] dark:bg-[#38BDF8] dark:text-[#042033] dark:hover:bg-[#7DD3FC] font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
          compact ? 'min-h-[40px] px-3.5 text-xs' : 'min-h-[48px] px-5 text-sm'
        }`}
      >
        <Smartphone className="h-4 w-4" />
        نصب و APK
      </button>
    );
  }

  return null;
};
