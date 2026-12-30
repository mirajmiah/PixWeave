import { SupportedOutputFormat } from '../types/image';

export function formatBytes(bytes: number, decimals = 2): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const k = 1024;
  const dm = Math.max(0, decimals);
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(k)), sizes.length - 1);
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(i === 0 ? 0 : dm))} ${sizes[i]}`;
}

export function formatPercentChange(originalSize: number, newSize: number): {
  label: string;
  isSmaller: boolean;
  isSame: boolean;
} {
  if (originalSize <= 0) {
    return { label: '0%', isSmaller: false, isSame: true };
  }
  const diff = ((newSize - originalSize) / originalSize) * 100;
  if (Math.abs(diff) < 0.5) {
    return { label: '0%', isSmaller: false, isSame: true };
  }
  if (diff < 0) {
    return { label: `${Math.abs(Math.round(diff))}% smaller`, isSmaller: true, isSame: false };
  }
  return { label: `${Math.round(diff)}% larger`, isSmaller: false, isSame: false };
}

export function getExtensionForFormat(format: SupportedOutputFormat): string {
  switch (format) {
    case 'image/jpeg':
      return 'jpg';
    case 'image/png':
      return 'png';
    case 'image/webp':
      return 'webp';
  }
}

export function getLabelForFormat(format: SupportedOutputFormat): string {
  switch (format) {
    case 'image/jpeg':
      return 'JPG';
    case 'image/png':
      return 'PNG';
    case 'image/webp':
      return 'WEBP';
  }
}

export function stripExtension(filename: string): string {
  const lastDot = filename.lastIndexOf('.');
  if (lastDot <= 0) return filename;
  return filename.slice(0, lastDot);
}

export function sanitizeFilename(name: string, fallback = 'document'): string {
  const cleaned = name
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/\s+/g, ' ')
    .replace(/\.+$/, '');
  return cleaned || fallback;
}

export function createId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Yields control back to the browser event loop so the UI stays responsive
 * during heavy batch image resizing or PDF generation.
 */
export function yieldToBrowser(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

export function triggerDownload(url: string, filename: string): void {
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  triggerDownload(url, filename);
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
