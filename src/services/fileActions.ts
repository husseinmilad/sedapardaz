import {type AudioFormat, getFormatMime, sanitizeBaseName} from '../types/audio';

interface FilePickerAcceptType {
  description?: string;
  accept: Record<string, string[]>;
}

interface WritableFileStreamLike {
  write: (data: Blob) => Promise<void>;
  close: () => Promise<void>;
}

interface FileSystemFileHandleLike {
  name: string;
  createWritable: () => Promise<WritableFileStreamLike>;
}

interface FileSystemDirectoryHandleLike {
  name: string;
  getFileHandle: (
    name: string,
    options?: {create?: boolean},
  ) => Promise<FileSystemFileHandleLike>;
}

type WindowWithFS = Window & {
  showSaveFilePicker?: (options?: {
    suggestedName?: string;
    types?: FilePickerAcceptType[];
  }) => Promise<FileSystemFileHandleLike>;
  showDirectoryPicker?: (options?: {
    mode?: 'read' | 'readwrite';
  }) => Promise<FileSystemDirectoryHandleLike>;
};

function isTopLevelContext(): boolean {
  try {
    return typeof window !== 'undefined' && window.self === window.top;
  } catch {
    return false;
  }
}

export function supportsSaveFilePicker(): boolean {
  return (
    isTopLevelContext() &&
    typeof (window as WindowWithFS).showSaveFilePicker === 'function'
  );
}

export function supportsDirectoryPicker(): boolean {
  return (
    isTopLevelContext() &&
    typeof (window as WindowWithFS).showDirectoryPicker === 'function'
  );
}

export function supportsDirectFileShare(format: AudioFormat = 'mp3'): boolean {
  if (typeof navigator === 'undefined' || typeof navigator.share !== 'function') {
    return false;
  }
  if (typeof navigator.canShare !== 'function') {
    return true;
  }
  try {
    const probe = new File([new Uint8Array([0])], `probe.${format}`, {
      type: getFormatMime(format),
    });
    return navigator.canShare({files: [probe]});
  } catch {
    return false;
  }
}

export function triggerDirectDownload(blob: Blob, fullFileName: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fullFileName;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  setTimeout(() => {
    document.body.removeChild(anchor);
    URL.revokeObjectURL(url);
  }, 1500);
}

export async function saveToPickedDirectory(
  blob: Blob,
  baseName: string,
  format: AudioFormat,
): Promise<{saved: boolean; directoryName?: string; cancelled?: boolean}> {
  const win = window as WindowWithFS;
  const fullName = `${sanitizeBaseName(baseName)}.${format}`;
  if (typeof win.showDirectoryPicker !== 'function') {
    triggerDirectDownload(blob, fullName);
    return {saved: true};
  }

  try {
    const dirHandle = await win.showDirectoryPicker({mode: 'readwrite'});
    const fileHandle = await dirHandle.getFileHandle(fullName, {create: true});
    const writable = await fileHandle.createWritable();
    await writable.write(blob);
    await writable.close();
    return {saved: true, directoryName: dirHandle.name};
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return {saved: false, cancelled: true};
    }
    triggerDirectDownload(blob, fullName);
    return {saved: true};
  }
}

export async function saveWithNativePickerOrDownload(
  blob: Blob,
  baseName: string,
  format: AudioFormat,
  preferNativePicker: boolean,
): Promise<{saved: boolean; savedFileName: string; cancelled?: boolean}> {
  const fullName = `${sanitizeBaseName(baseName)}.${format}`;
  const win = window as WindowWithFS;

  if (preferNativePicker && typeof win.showSaveFilePicker === 'function') {
    try {
      const handle = await win.showSaveFilePicker({
        suggestedName: fullName,
        types: [
          {
            description: `فایل صوتی ${format.toUpperCase()}`,
            accept: {
              [getFormatMime(format)]: [`.${format}`],
            },
          },
        ],
      });
      const writable = await handle.createWritable();
      await writable.write(blob);
      await writable.close();
      return {saved: true, savedFileName: handle.name || fullName};
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return {saved: false, savedFileName: fullName, cancelled: true};
      }
      // Cross-origin iframe fallback to direct download
      triggerDirectDownload(blob, fullName);
      return {saved: true, savedFileName: fullName};
    }
  }

  triggerDirectDownload(blob, fullName);
  return {saved: true, savedFileName: fullName};
}

export async function shareAudioBlob(
  blob: Blob,
  baseName: string,
  format: AudioFormat,
): Promise<'shared' | 'cancelled' | 'unsupported'> {
  const fullName = `${sanitizeBaseName(baseName)}.${format}`;
  if (typeof navigator === 'undefined' || typeof navigator.share !== 'function') {
    return 'unsupported';
  }

  const file = new File([blob], fullName, {type: getFormatMime(format)});
  try {
    if (typeof navigator.canShare === 'function' && !navigator.canShare({files: [file]})) {
      return 'unsupported';
    }
    await navigator.share({
      files: [file],
      title: fullName,
      text: 'ساخته‌شده با صداپرداز (SedaPardaz)',
    });
    return 'shared';
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return 'cancelled';
    }
    return 'unsupported';
  }
}
