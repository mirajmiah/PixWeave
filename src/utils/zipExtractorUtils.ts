import JSZip from 'jszip';
import { triggerBlobDownload, yieldToBrowser } from './format';

export const MAX_TOTAL_UNCOMPRESSED_BYTES = 500 * 1024 * 1024; // 500 MB safety guard
export const MAX_SINGLE_FILE_BYTES = 150 * 1024 * 1024; // 150 MB per entry guard
export const MAX_ZIP_ENTRIES = 2500;

export interface ZipEntryInfo {
  id: string;
  fullPath: string; // sanitized normalized path with forward slashes
  name: string;
  folder: string; // parent folder path ('' for root)
  extension: string;
  isDir: boolean;
  compressedSize: number;
  uncompressedSize: number;
  lastModified: Date;
}

export interface LoadedZipArchive {
  file: File;
  name: string;
  compressedSize: number;
  totalUncompressedSize: number;
  fileCount: number;
  folderCount: number;
  entries: ZipEntryInfo[];
  folders: string[];
  zipInstance: JSZip;
}

export interface ExtractionSummary {
  succeeded: number;
  failed: number;
  errors: string[];
}

/**
 * Sanitizes archive paths to block path traversal (../, absolute paths, drive letters, null bytes).
 */
export function sanitizeZipPath(rawPath: string): string | null {
  if (!rawPath || rawPath.includes('\0')) return null;
  let normalized = rawPath.replace(/\\/g, '/').replace(/^\/+/, '');
  // Strip Windows drive prefix if any (e.g. C:/)
  normalized = normalized.replace(/^[a-zA-Z]:\/+/, '');

  const segments = normalized.split('/').filter((seg) => seg.length > 0 && seg !== '.');
  if (segments.some((seg) => seg === '..')) {
    return null; // Reject path traversal attempt
  }
  if (segments.length === 0) return null;
  return segments.join('/');
}

export function getExtension(filename: string): string {
  const dot = filename.lastIndexOf('.');
  if (dot <= 0 || dot === filename.length - 1) return '';
  return filename.slice(dot + 1).toLowerCase();
}

export async function loadAndInspectZip(file: File): Promise<LoadedZipArchive> {
  const lower = file.name.toLowerCase();
  if (!lower.endsWith('.zip') && file.type !== 'application/zip' && file.type !== 'application/x-zip-compressed') {
    throw new Error(`"${file.name}" is not a ZIP archive. Please upload a .zip file.`);
  }
  if (file.size === 0) {
    throw new Error(`"${file.name}" is empty (0 bytes).`);
  }

  let zipInstance: JSZip;
  try {
    const buffer = await file.arrayBuffer();
    zipInstance = await JSZip.loadAsync(buffer, { checkCRC32: false });
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (/encrypted|password/i.test(msg)) {
      throw new Error(
        `"${file.name}" is password-protected. Encrypted ZIP archives cannot be extracted directly in the browser.`
      );
    }
    throw new Error(`"${file.name}" could not be opened. The archive may be corrupted or unsupported.`);
  }

  const rawEntries = Object.values(zipInstance.files);
  if (rawEntries.length > MAX_ZIP_ENTRIES) {
    throw new Error(
      `This archive contains ${rawEntries.length} entries, which exceeds the safe browser limit of ${MAX_ZIP_ENTRIES}.`
    );
  }

  const entries: ZipEntryInfo[] = [];
  const folderSet = new Set<string>();
  let totalUncompressed = 0;
  let fileCount = 0;

  for (const item of rawEntries) {
    // Ignore macOS metadata clutter
    if (item.name.startsWith('__MACOSX/')) continue;

    const safePath = sanitizeZipPath(item.name);
    if (!safePath) continue; // Safely drop unsafe traversal paths

    const meta = (item as unknown as { _data?: { compressedSize?: number; uncompressedSize?: number } })._data;
    const compressedSize = meta?.compressedSize ?? 0;
    const uncompressedSize = meta?.uncompressedSize ?? 0;

    if (!item.dir) {
      totalUncompressed += uncompressedSize;
      if (uncompressedSize > MAX_SINGLE_FILE_BYTES) {
        throw new Error(
          `File "${safePath}" exceeds the safe single-file extraction limit (${Math.round(MAX_SINGLE_FILE_BYTES / 1024 / 1024)} MB).`
        );
      }
      if (totalUncompressed > MAX_TOTAL_UNCOMPRESSED_BYTES) {
        throw new Error(
          `Archive exceeds safe uncompressed size limit (${Math.round(MAX_TOTAL_UNCOMPRESSED_BYTES / 1024 / 1024)} MB) — blocked to protect browser memory.`
        );
      }
    }

    const parts = safePath.split('/');
    const name = parts[parts.length - 1];
    const folder = parts.length > 1 ? parts.slice(0, -1).join('/') : '';

    // Register parent folders so breadcrumb navigation always sees nested dirs
    for (let i = 1; i < parts.length; i++) {
      folderSet.add(parts.slice(0, i).join('/'));
    }
    if (item.dir) {
      folderSet.add(safePath);
      continue;
    }

    fileCount++;
    entries.push({
      id: item.name, // raw JSZip key for extraction
      fullPath: safePath,
      name,
      folder,
      extension: getExtension(name),
      isDir: false,
      compressedSize,
      uncompressedSize,
      lastModified: item.date || new Date(),
    });
  }

  entries.sort((a, b) => a.fullPath.localeCompare(b.fullPath));
  const folders = Array.from(folderSet).sort((a, b) => a.localeCompare(b));

  return {
    file,
    name: file.name,
    compressedSize: file.size,
    totalUncompressedSize: totalUncompressed,
    fileCount,
    folderCount: folders.length,
    entries,
    folders,
    zipInstance,
  };
}

function getMimeForExt(ext: string): string {
  const map: Record<string, string> = {
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    webp: 'image/webp',
    gif: 'image/gif',
    svg: 'image/svg+xml',
    pdf: 'application/pdf',
    txt: 'text/plain',
    csv: 'text/csv',
    doc: 'application/msword',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    xls: 'application/vnd.ms-excel',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    ppt: 'application/vnd.ms-powerpoint',
    pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  };
  return map[ext] || 'application/octet-stream';
}

export async function extractSingleEntryBlob(
  archive: LoadedZipArchive,
  entry: ZipEntryInfo
): Promise<Blob> {
  const zipObj = archive.zipInstance.file(entry.id);
  if (!zipObj) {
    throw new Error(`Entry "${entry.fullPath}" not found in archive.`);
  }
  try {
    const rawBlob = await zipObj.async('blob');
    if (rawBlob.size > MAX_SINGLE_FILE_BYTES) {
      throw new Error(`"${entry.name}" exceeds safe uncompressed size limit.`);
    }
    return new Blob([rawBlob], { type: getMimeForExt(entry.extension) });
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (/encrypted|password/i.test(msg)) {
      throw new Error(`"${entry.name}" is encrypted / password-protected.`);
    }
    throw new Error(`Could not extract "${entry.name}".`);
  }
}

export async function downloadEntriesSeparately(
  archive: LoadedZipArchive,
  entries: ZipEntryInfo[],
  onProgress?: (current: number, total: number, name: string) => void
): Promise<ExtractionSummary> {
  let succeeded = 0;
  let failed = 0;
  const errors: string[] = [];

  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    onProgress?.(i + 1, entries.length, entry.name);
    try {
      const blob = await extractSingleEntryBlob(archive, entry);
      triggerBlobDownload(blob, entry.name);
      succeeded++;
      if (i < entries.length - 1) {
        await new Promise((r) => setTimeout(r, 220));
      }
    } catch (err) {
      failed++;
      errors.push(err instanceof Error ? err.message : `Failed: ${entry.name}`);
    }
    await yieldToBrowser();
  }

  return { succeeded, failed, errors };
}

export async function downloadEntriesAsNewZip(
  archive: LoadedZipArchive,
  entries: ZipEntryInfo[],
  outputName: string,
  onProgress?: (current: number, total: number, name: string) => void
): Promise<ExtractionSummary> {
  const newZip = new JSZip();
  let succeeded = 0;
  let failed = 0;
  const errors: string[] = [];

  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    onProgress?.(i + 1, entries.length, entry.name);
    try {
      const blob = await extractSingleEntryBlob(archive, entry);
      newZip.file(entry.fullPath, blob);
      succeeded++;
    } catch (err) {
      failed++;
      errors.push(err instanceof Error ? err.message : `Failed: ${entry.name}`);
    }
    if (i % 8 === 7) await yieldToBrowser();
  }

  if (succeeded > 0) {
    const zipBlob = await newZip.generateAsync({ type: 'blob' });
    triggerBlobDownload(zipBlob, outputName);
  }
  return { succeeded, failed, errors };
}

interface DirPickerWindow extends Window {
  showDirectoryPicker?: () => Promise<FileSystemDirectoryHandle>;
}

export function supportsDirectoryPicker(): boolean {
  return typeof (window as DirPickerWindow).showDirectoryPicker === 'function';
}

export async function extractEntriesToDirectory(
  archive: LoadedZipArchive,
  entries: ZipEntryInfo[],
  onProgress?: (current: number, total: number, name: string) => void
): Promise<ExtractionSummary> {
  const picker = (window as DirPickerWindow).showDirectoryPicker;
  if (!picker) {
    throw new Error('Folder selection is not supported in this browser. Use Chrome or Edge, or download files separately.');
  }
  const rootHandle = await picker();

  let succeeded = 0;
  let failed = 0;
  const errors: string[] = [];

  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    onProgress?.(i + 1, entries.length, entry.fullPath);
    try {
      const blob = await extractSingleEntryBlob(archive, entry);
      const parts = entry.fullPath.split('/');
      const filename = parts.pop()!;
      let currentDir = rootHandle;
      for (const folderName of parts) {
        currentDir = await currentDir.getDirectoryHandle(folderName, { create: true });
      }
      const fileHandle = await currentDir.getFileHandle(filename, { create: true });
      const writable = await fileHandle.createWritable();
      await writable.write(blob);
      await writable.close();
      succeeded++;
    } catch (err) {
      failed++;
      errors.push(err instanceof Error ? err.message : `Failed: ${entry.fullPath}`);
    }
    await yieldToBrowser();
  }

  return { succeeded, failed, errors };
}
