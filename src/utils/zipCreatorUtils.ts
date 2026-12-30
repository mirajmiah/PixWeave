import JSZip from 'jszip';
import { createId, sanitizeFilename, yieldToBrowser } from './format';

export type ZipCompressionLevel = 'store' | 'fast' | 'normal' | 'maximum';

export interface CreatorFileItem {
  id: string;
  file: File;
  name: string;
  folder: string; // '' for root, or 'docs/2026'
  extension: string;
  size: number;
  isHidden: boolean;
}

export interface CreateZipOptions {
  filename: string;
  compressionLevel: ZipCompressionLevel;
  includeHiddenFiles: boolean;
}

export interface CreatedZipResult {
  blob: Blob;
  filename: string;
  compressedSize: number;
  originalSize: number;
  compressionRatioPct: number; // positive = saved %, negative = overhead %
  filesAdded: number;
  foldersAdded: number;
}

export const COMPRESSION_PRESETS: Record<
  ZipCompressionLevel,
  {
    label: string;
    description: string;
    method: 'STORE' | 'DEFLATE';
    level: number;
  }
> = {
  store: {
    label: 'Store (No Compression)',
    description: 'Fastest; ideal for already-compressed files (JPG, MP4, ZIP)',
    method: 'STORE',
    level: 0,
  },
  fast: {
    label: 'Fast Compression',
    description: 'Quick DEFLATE (level 1) with light size reduction',
    method: 'DEFLATE',
    level: 1,
  },
  normal: {
    label: 'Normal Compression',
    description: 'Balanced DEFLATE (level 6) speed and file size',
    method: 'DEFLATE',
    level: 6,
  },
  maximum: {
    label: 'Maximum Compression',
    description: 'Strongest DEFLATE (level 9); smallest archive size',
    method: 'DEFLATE',
    level: 9,
  },
};

export function normalizeFolderPath(raw: string): string {
  return raw
    .replace(/\\/g, '/')
    .split('/')
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && s !== '.' && s !== '..')
    .join('/');
}

export function getFileExtension(name: string): string {
  const dot = name.lastIndexOf('.');
  if (dot <= 0 || dot === name.length - 1) return '';
  return name.slice(dot + 1).toLowerCase();
}

export function isHiddenEntry(name: string, folder: string): boolean {
  if (name.startsWith('.')) return true;
  if (folder.split('/').some((seg) => seg.startsWith('.'))) return true;
  return false;
}

/**
 * Ensures unique filenames inside a folder by appending " (1)", " (2)", etc. if duplicated.
 */
export function resolveUniqueName(
  desiredName: string,
  usedPaths: Set<string>,
  folder: string
): string {
  const cleanName = desiredName.replace(/[\\/]/g, '_').trim() || 'file';
  const makePath = (n: string) => (folder ? `${folder}/${n}` : n);

  if (!usedPaths.has(makePath(cleanName))) {
    return cleanName;
  }

  const dot = cleanName.lastIndexOf('.');
  const base = dot > 0 ? cleanName.slice(0, dot) : cleanName;
  const ext = dot > 0 ? cleanName.slice(dot) : '';

  let counter = 1;
  let candidate = `${base} (${counter})${ext}`;
  while (usedPaths.has(makePath(candidate))) {
    counter++;
    candidate = `${base} (${counter})${ext}`;
  }
  return candidate;
}

/**
 * Builds CreatorFileItem entries from a FileList (handles webkitRelativePath for folder uploads).
 */
export function buildItemsFromFiles(
  files: File[],
  targetFolder = ''
): { items: CreatorFileItem[]; folders: string[] } {
  const items: CreatorFileItem[] = [];
  const folderSet = new Set<string>();
  const baseFolder = normalizeFolderPath(targetFolder);

  for (const file of files) {
    const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath || '';
    let folder = baseFolder;
    let name = file.name;

    if (rel) {
      const normalized = rel.replace(/\\/g, '/').replace(/^\/+/, '');
      const parts = normalized.split('/').filter((s) => s.length > 0 && s !== '.' && s !== '..');
      if (parts.length > 1) {
        name = parts.pop()!;
        const relFolder = parts.join('/');
        folder = baseFolder ? `${baseFolder}/${relFolder}` : relFolder;
      }
    }

    folder = normalizeFolderPath(folder);
    if (folder) {
      const segs = folder.split('/');
      for (let i = 1; i <= segs.length; i++) {
        folderSet.add(segs.slice(0, i).join('/'));
      }
    }

    items.push({
      id: createId(),
      file,
      name,
      folder,
      extension: getFileExtension(name),
      size: file.size,
      isHidden: isHiddenEntry(name, folder),
    });
  }

  return { items, folders: Array.from(folderSet) };
}

/**
 * Reads dropped files AND recursively walks dropped folders via DataTransferItem.webkitGetAsEntry().
 */
export async function readDroppedEntries(
  dataTransfer: DataTransfer,
  targetFolder = ''
): Promise<{ items: CreatorFileItem[]; folders: string[] }> {
  const baseFolder = normalizeFolderPath(targetFolder);
  const items: CreatorFileItem[] = [];
  const folderSet = new Set<string>();

  const dtItems = Array.from(dataTransfer.items || []);
  const hasWebkitEntry = dtItems.some((it) => typeof it.webkitGetAsEntry === 'function');

  if (!hasWebkitEntry) {
    return buildItemsFromFiles(Array.from(dataTransfer.files || []), baseFolder);
  }

  const walkEntry = async (entry: FileSystemEntry, currentFolder: string): Promise<void> => {
    if (entry.isFile) {
      const fileEntry = entry as FileSystemFileEntry;
      const file = await new Promise<File>((resolve, reject) => {
        fileEntry.file(resolve, reject);
      });
      const cleanFolder = normalizeFolderPath(currentFolder);
      items.push({
        id: createId(),
        file,
        name: file.name,
        folder: cleanFolder,
        extension: getFileExtension(file.name),
        size: file.size,
        isHidden: isHiddenEntry(file.name, cleanFolder),
      });
    } else if (entry.isDirectory) {
      const dirEntry = entry as FileSystemDirectoryEntry;
      const nextFolder = normalizeFolderPath(
        currentFolder ? `${currentFolder}/${entry.name}` : entry.name
      );
      if (nextFolder) folderSet.add(nextFolder);

      const reader = dirEntry.createReader();
      // readEntries returns entries in batches (often 100 max in Chromium)
      const allChildren: FileSystemEntry[] = [];
      let batch: FileSystemEntry[] = [];
      do {
        batch = await new Promise<FileSystemEntry[]>((resolve, reject) => {
          reader.readEntries(resolve, reject);
        });
        allChildren.push(...batch);
      } while (batch.length > 0);

      for (const child of allChildren) {
        await walkEntry(child, nextFolder);
      }
    }
  };

  for (const dtItem of dtItems) {
    const entry = dtItem.webkitGetAsEntry?.();
    if (entry) {
      await walkEntry(entry, baseFolder);
    }
  }

  return { items, folders: Array.from(folderSet) };
}

export function estimateCompressedBytes(
  items: CreatorFileItem[],
  options: CreateZipOptions
): number {
  const included = options.includeHiddenFiles ? items : items.filter((i) => !i.isHidden);
  const preset = COMPRESSION_PRESETS[options.compressionLevel];
  const incompressible = new Set(['jpg', 'jpeg', 'png', 'webp', 'gif', 'zip', 'mp4', 'mp3', 'pdf', 'docx', 'xlsx', 'pptx']);

  let est = 0;
  for (const item of included) {
    if (preset.method === 'STORE' || incompressible.has(item.extension)) {
      est += item.size;
    } else {
      const factor =
        options.compressionLevel === 'maximum'
          ? 0.5
          : options.compressionLevel === 'normal'
          ? 0.58
          : 0.72;
      est += Math.round(item.size * factor);
    }
  }
  return Math.max(0, est);
}

export async function createZipArchive(
  items: CreatorFileItem[],
  folders: string[],
  options: CreateZipOptions,
  onProgress?: (pct: number, status: string) => void
): Promise<CreatedZipResult> {
  const includedItems = options.includeHiddenFiles ? items : items.filter((i) => !i.isHidden);
  const includedFolders = options.includeHiddenFiles
    ? folders
    : folders.filter((f) => !f.split('/').some((seg) => seg.startsWith('.')));

  if (includedItems.length === 0 && includedFolders.length === 0) {
    throw new Error('Please add at least one file or folder to create a ZIP archive.');
  }

  const zip = new JSZip();
  const preset = COMPRESSION_PRESETS[options.compressionLevel];
  const usedPaths = new Set<string>();

  // Create explicit (including empty) folders first
  for (const folder of includedFolders) {
    const clean = normalizeFolderPath(folder);
    if (clean) {
      zip.folder(clean);
    }
  }

  let originalSize = 0;
  for (let i = 0; i < includedItems.length; i++) {
    const item = includedItems[i];
    const folder = normalizeFolderPath(item.folder);
    const uniqueName = resolveUniqueName(item.name, usedPaths, folder);
    const fullPath = folder ? `${folder}/${uniqueName}` : uniqueName;
    usedPaths.add(fullPath);

    zip.file(fullPath, item.file, {
      compression: preset.method,
      compressionOptions: preset.method === 'DEFLATE' ? { level: preset.level } : undefined,
      date: item.file.lastModified ? new Date(item.file.lastModified) : new Date(),
    });
    originalSize += item.size;

    if (i % 15 === 14) {
      onProgress?.(Math.round(((i + 1) / includedItems.length) * 30), `Staging ${item.name}...`);
      await yieldToBrowser();
    }
  }

  const blob = await zip.generateAsync(
    {
      type: 'blob',
      compression: preset.method,
      compressionOptions: preset.method === 'DEFLATE' ? { level: preset.level } : undefined,
    },
    (metadata) => {
      const pct = Math.min(99, Math.round(30 + metadata.percent * 0.7));
      onProgress?.(
        pct,
        metadata.currentFile ? `Compressing ${metadata.currentFile}...` : 'Finalizing archive...'
      );
    }
  );

  const safeBase = sanitizeFilename(options.filename.replace(/\.zip$/i, ''), 'pixweave-archive');
  const ratioPct =
    originalSize > 0 ? Math.round(((originalSize - blob.size) / originalSize) * 100) : 0;

  return {
    blob,
    filename: `${safeBase}.zip`,
    compressedSize: blob.size,
    originalSize,
    compressionRatioPct: ratioPct,
    filesAdded: includedItems.length,
    foldersAdded: includedFolders.length,
  };
}
