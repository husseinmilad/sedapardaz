import React, {useState} from 'react';
import {
  Check,
  Copy,
  Download,
  Package,
  Smartphone,
  Terminal,
} from 'lucide-react';
import {usePWAInstall} from '../hooks/usePWAInstall';
import {triggerDirectDownload} from '../services/fileActions';
import {PWAInstallButton} from './PWAInstallButton';

interface ApkCenterViewProps {
  onNotify: (message: string, tone?: 'info' | 'success' | 'error') => void;
}

export const ApkCenterView: React.FC<ApkCenterViewProps> = ({onNotify}) => {
  const {isInstalled} = usePWAInstall();
  const [downloadingKit, setDownloadingKit] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);

  const currentUrl =
    typeof window !== 'undefined' ? window.location.origin : '';

  const handleDownloadApkKit = async () => {
    setDownloadingKit(true);
    try {
      const res = await fetch('/api/apk-bundle');
      if (!res.ok) throw new Error('خطا در دریافت بسته APK');
      const blob = await res.blob();
      triggerDirectDownload(blob, 'sedapardaz-apk-kit.zip');
      onNotify(
        'بسته آماده ساخت APK (شامل Capacitor، TWA و آیکون‌ها) دانلود شد.',
        'success',
      );
    } catch {
      onNotify('دریافت بسته ساخت APK نیازمند اتصال به سرور است.', 'error');
    } finally {
      setDownloadingKit(false);
    }
  };

  const handleCopyUrl = async () => {
    try {
      await navigator.clipboard.writeText(currentUrl);
      setCopiedUrl(true);
      onNotify('آدرس اپلیکیشن کپی شد.', 'success');
      setTimeout(() => setCopiedUrl(false), 2000);
    } catch {
      onNotify('امکان کپی خودکار وجود ندارد.', 'info');
    }
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Android PWA Direct Install Card */}
        <section className="lg:col-span-6 rounded-3xl border border-[#CBD7E3] dark:border-[#243A52] bg-white dark:bg-[#101D2C] p-6 sm:p-7 flex flex-col justify-between space-y-6">
          <div className="space-y-5">
            <div className="flex items-center gap-4">
              <img
                src="/icon.svg"
                alt="آیکون اپلیکیشن صداپرداز"
                className="h-16 w-16 rounded-2xl shadow-md shrink-0"
              />
              <div>
                <h2 className="text-xl font-bold text-[#0F172A] dark:text-[#ECF4FA]">
                  نصب فوری روی گوشی اندروید
                </h2>
                <p className="mt-0.5 text-xs text-[#475A6E] dark:text-[#93ACC2]">
                  صداپرداز (SedaPardaz) · نسخه قابل نصب PWA · اجرای تمام‌صفحه
                </p>
              </div>
            </div>

            <p className="text-sm leading-relaxed text-[#475A6E] dark:text-[#93ACC2]">
              با نصب نسخه PWA روی گوشی اندروید (از طریق مرورگر Chrome)، آیکون اختصاصی صداپرداز مستقیماً در صفحه اصلی گوشی قرار می‌گیرد، بدون نوار مرورگر باز می‌شود و تاریخچه و ویرایش صوت حتی در حالت آفلاین نیز در دسترس خواهد بود.
            </p>

            <div className="space-y-2.5 text-sm text-[#0F172A] dark:text-[#ECF4FA]">
              <p>۰۱. اجرای تمام‌صفحه (Standalone) با تم تیره آبی اقیانوسی</p>
              <p>۰۲. آیکون استاندارد و تطبیق‌پذیر اندروید (Adaptive Maskable Icon)</p>
              <p>۰۳. پشتیبانی از اشتراک‌گذاری مستقیم فایل به تلگرام، واتساپ و بلوتوث</p>
            </div>
          </div>

          <div className="pt-2 flex flex-wrap items-center gap-3">
            {isInstalled ? (
              <div className="inline-flex min-h-[48px] items-center gap-2 rounded-2xl bg-[#059669]/15 dark:bg-[#34D399]/15 px-5 text-sm font-semibold text-[#059669] dark:text-[#34D399]">
                <Check className="h-5 w-5" />
                صداپرداز روی دستگاه شما نصب شده است
              </div>
            ) : (
              <>
                <PWAInstallButton />
                <span className="text-xs text-[#475A6E] dark:text-[#93ACC2]">
                  یا از منوی کروم گوشی گزینه «نصب برنامه / Add to Home screen» را بزنید.
                </span>
              </>
            )}
          </div>
        </section>

        {/* APK Packaging Bundle Card */}
        <section className="lg:col-span-6 rounded-3xl border border-[#CBD7E3] dark:border-[#243A52] bg-white dark:bg-[#101D2C] p-6 sm:p-7 flex flex-col justify-between space-y-6">
          <div className="space-y-4">
            <div className="flex items-center gap-3">
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#D8F0FE] dark:bg-[#0B3552] text-[#0284C7] dark:text-[#38BDF8]">
                <Package className="h-6 w-6" />
              </div>
              <div>
                <h2 className="text-xl font-bold text-[#0F172A] dark:text-[#ECF4FA]">
                  بسته آماده ساخت فایل APK
                </h2>
                <p className="mt-0.5 text-xs text-[#475A6E] dark:text-[#93ACC2]">
                  Capacitor Config · Bubblewrap TWA Manifest · آیکون‌های ۵۱۲ پیکسل
                </p>
              </div>
            </div>

            <p className="text-sm leading-relaxed text-[#475A6E] dark:text-[#93ACC2]">
              برای تولید فایل نصبی مستقل <span className="font-mono-num">.apk</span> جهت ارسال به دیگران یا انتشار در مارکت‌های اندرویدی، بسته پیکربندی آماده را دانلود کنید و در کمتر از ۲ دقیقه خروجی امضاشده بگیرید.
            </p>

            {/* Current App URL box for PWABuilder */}
            <div className="space-y-1.5">
              <span className="text-xs font-semibold text-[#475A6E] dark:text-[#93ACC2]">
                آدرس اپلیکیشن (برای ساخت فوری APK در PWABuilder)
              </span>
              <div className="flex items-center gap-2 rounded-2xl border border-[#CBD7E3] dark:border-[#243A52] bg-[#EEF4F9] dark:bg-[#0D1723] px-3 py-1.5">
                <span
                  dir="ltr"
                  className="flex-1 truncate font-mono-num text-xs text-[#0F172A] dark:text-[#ECF4FA]"
                >
                  {currentUrl}
                </span>
                <button
                  type="button"
                  onClick={handleCopyUrl}
                  aria-label="کپی آدرس"
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white dark:bg-[#16273A] text-[#0284C7] dark:text-[#38BDF8] cursor-pointer"
                >
                  {copiedUrl ? (
                    <Check className="h-4 w-4" />
                  ) : (
                    <Copy className="h-4 w-4" />
                  )}
                </button>
              </div>
            </div>
          </div>

          <button
            type="button"
            disabled={downloadingKit}
            onClick={handleDownloadApkKit}
            className="w-full min-h-[50px] inline-flex items-center justify-center gap-2 rounded-2xl bg-[#0284C7] px-5 py-3 text-sm font-bold text-white hover:bg-[#0369A1] dark:bg-[#38BDF8] dark:text-[#042033] dark:hover:bg-[#7DD3FC] disabled:opacity-50 transition-colors cursor-pointer"
          >
            <Download className="h-5 w-5" />
            {downloadingKit
              ? 'در حال ساخت آرشیو ZIP...'
              : 'دانلود بسته آماده ساخت APK (sedapardaz-apk-kit.zip)'}
          </button>
        </section>
      </div>

      {/* Step-by-step APK Build Instructions */}
      <section className="rounded-3xl border border-[#CBD7E3] dark:border-[#243A52] bg-white dark:bg-[#101D2C] p-6 sm:p-7 space-y-5">
        <div className="flex items-center gap-2.5">
          <Terminal className="h-5 w-5 text-[#0284C7] dark:text-[#38BDF8]" />
          <h3 className="text-base sm:text-lg font-bold text-[#0F172A] dark:text-[#ECF4FA]">
            راهنمای گام‌به‌گام تبدیل به فایل APK
          </h3>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <div className="space-y-2">
            <h4 className="text-sm font-bold text-[#0F172A] dark:text-[#ECF4FA]">
              ۰۱. سریع‌ترین روش (بدون نصب SDK)
            </h4>
            <p className="text-xs leading-relaxed text-[#475A6E] dark:text-[#93ACC2]">
              آدرس بالا را کپی کرده و در سایت{' '}
              <span className="font-mono-num">pwabuilder.com</span> وارد کنید؛ سپس بخش{' '}
              <span className="font-latin font-semibold">Android Package</span> را انتخاب کرده و فایل{' '}
              <span className="font-mono-num">.apk</span> آماده نصب را دانلود نمایید.
            </p>
          </div>

          <div className="space-y-2">
            <h4 className="text-sm font-bold text-[#0F172A] dark:text-[#ECF4FA]">
              ۰۲. ساخت محلی با Bubblewrap (TWA)
            </h4>
            <p className="text-xs leading-relaxed text-[#475A6E] dark:text-[#93ACC2]">
              پس از استخراج فایل ZIP، دستور زیر را در ترمینال اجرا کنید تا فایل امضاشده تولید شود:
            </p>
            <pre
              dir="ltr"
              className="rounded-xl bg-[#EEF4F9] dark:bg-[#0D1723] p-3 text-[11px] font-mono-num text-[#0F172A] dark:text-[#BAE6FD] overflow-x-auto"
            >
              npm install && npm run apk:twa
            </pre>
          </div>

          <div className="space-y-2">
            <h4 className="text-sm font-bold text-[#0F172A] dark:text-[#ECF4FA]">
              ۰۳. ساخت با Android Studio (Capacitor)
            </h4>
            <p className="text-xs leading-relaxed text-[#475A6E] dark:text-[#93ACC2]">
              فایل <span className="font-mono-num">capacitor.config.ts</span> آماده در بسته ZIP را با دستور زیر در اندروید استودیو باز و کامپایل کنید:
            </p>
            <pre
              dir="ltr"
              className="rounded-xl bg-[#EEF4F9] dark:bg-[#0D1723] p-3 text-[11px] font-mono-num text-[#0F172A] dark:text-[#BAE6FD] overflow-x-auto"
            >
              npm install && npm run apk:capacitor
            </pre>
          </div>
        </div>

        {/* Adaptive icon preview */}
        <div className="pt-4 border-t border-[#CBD7E3]/70 dark:border-[#243A52]/70 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Smartphone className="h-5 w-5 text-[#0284C7] dark:text-[#38BDF8]" />
            <span className="text-xs font-medium text-[#475A6E] dark:text-[#93ACC2]">
              پیش‌نمایش آیکون اختصاصی صداپرداز در شکل‌های مختلف لانچر اندروید
            </span>
          </div>
          <div className="flex items-center gap-3">
            <img
              src="/pwa-192x192.png"
              alt="آیکون مربعی گرد"
              className="h-12 w-12 rounded-2xl shadow-sm"
            />
            <img
              src="/pwa-maskable-512x512.png"
              alt="آیکون دایره‌ای اندروید"
              className="h-12 w-12 rounded-full shadow-sm"
            />
            <img
              src="/pwa-maskable-512x512.png"
              alt="آیکون مربعی کامل"
              className="h-12 w-12 rounded-lg shadow-sm"
            />
          </div>
        </div>
      </section>
    </div>
  );
};
