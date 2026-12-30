import {
  ImageRotation,
  PresetDimension,
  ResizedResult,
  ResizeOptions,
  SupportedOutputFormat,
  UploadedImage,
} from '../types/image';
import {
  createId,
  getExtensionForFormat,
  sanitizeFilename,
  stripExtension,
  yieldToBrowser,
} from './format';

export const ACCEPTED_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/bmp',
  'image/x-ms-bmp',
];

export const ACCEPTED_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.webp', '.bmp'];

export const MAX_IMAGE_FILE_SIZE = 100 * 1024 * 1024; // 100 MB safety cap per image
export const MAX_OUTPUT_DIMENSION = 16000; // safe browser canvas limit

export const PERCENTAGE_OPTIONS = [10, 25, 50, 75, 100, 125, 150, 200];

export const PRESET_DIMENSIONS: PresetDimension[] = [
  { label: '100×100', width: 100, height: 100, category: 'Icon' },
  { label: '200×200', width: 200, height: 200, category: 'Avatar' },
  { label: '300×300', width: 300, height: 300, category: 'Small' },
  { label: '500×500', width: 500, height: 500, category: 'Square' },
  { label: '640×480', width: 640, height: 480, category: 'Small' },
  { label: '800×600', width: 800, height: 600, category: 'Medium' },
  { label: '1024×768', width: 1024, height: 768, category: 'Large' },
  { label: '1280×720', width: 1280, height: 720, category: 'HD' },
  { label: '1920×1080', width: 1920, height: 1080, category: 'Full HD' },
];

export function isSupportedImageFile(file: File): boolean {
  const lowerName = file.name.toLowerCase();
  const hasSupportedExt = ACCEPTED_EXTENSIONS.some((ext) => lowerName.endsWith(ext));
  const hasSupportedMime = ACCEPTED_MIME_TYPES.includes(file.type.toLowerCase());
  // Accept if MIME matches OR extension matches when MIME is empty/octet-stream
  if (hasSupportedMime) return true;
  if ((!file.type || file.type === 'application/octet-stream') && hasSupportedExt) return true;
  return false;
}

export function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to decode image data. The file may be corrupted or unsupported.'));
    img.src = src;
  });
}

function detectTransparency(img: HTMLImageElement, fileType: string): boolean {
  const normalized = fileType.toLowerCase();
  if (normalized === 'image/jpeg' || normalized === 'image/bmp' || normalized === 'image/x-ms-bmp') {
    return false;
  }
  try {
    // Sample down to max 128x128 for fast transparency check
    const scale = Math.min(1, 128 / Math.max(img.naturalWidth, img.naturalHeight, 1));
    const w = Math.max(1, Math.round(img.naturalWidth * scale));
    const h = Math.max(1, Math.round(img.naturalHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return false;
    ctx.drawImage(img, 0, 0, w, h);
    const data = ctx.getImageData(0, 0, w, h).data;
    for (let i = 3; i < data.length; i += 4) {
      if (data[i] < 250) {
        return true;
      }
    }
    return false;
  } catch {
    return false;
  }
}

export interface ValidationOutcome {
  valid: UploadedImage[];
  errors: string[];
}

export async function validateAndLoadImages(files: FileList | File[]): Promise<ValidationOutcome> {
  const fileArray = Array.from(files);
  const valid: UploadedImage[] = [];
  const errors: string[] = [];

  for (const file of fileArray) {
    if (!isSupportedImageFile(file)) {
      errors.push(`"${file.name}" is not a supported format. Please use JPG, JPEG, PNG, WEBP, or BMP.`);
      continue;
    }

    if (file.size === 0) {
      errors.push(`"${file.name}" is empty (0 bytes).`);
      continue;
    }

    if (file.size > MAX_IMAGE_FILE_SIZE) {
      errors.push(`"${file.name}" exceeds the 100 MB limit.`);
      continue;
    }

    const previewUrl = URL.createObjectURL(file);
    try {
      const img = await loadImageElement(previewUrl);
      const width = img.naturalWidth;
      const height = img.naturalHeight;

      if (!width || !height || width <= 0 || height <= 0) {
        URL.revokeObjectURL(previewUrl);
        errors.push(`"${file.name}" has invalid image dimensions.`);
        continue;
      }

      const hasTransparency = detectTransparency(img, file.type || (file.name.toLowerCase().endsWith('.png') ? 'image/png' : ''));

      valid.push({
        id: createId(),
        file,
        name: file.name,
        type: file.type || guessMimeFromFilename(file.name),
        size: file.size,
        width,
        height,
        previewUrl,
        hasTransparency,
      });
    } catch {
      URL.revokeObjectURL(previewUrl);
      errors.push(`"${file.name}" could not be read. It may be corrupted or unsupported.`);
    }

    await yieldToBrowser();
  }

  return { valid, errors };
}

function guessMimeFromFilename(name: string): string {
  const lower = name.toLowerCase();
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.bmp')) return 'image/bmp';
  return 'image/png';
}

export function computeTargetDimensions(
  originalWidth: number,
  originalHeight: number,
  options: ResizeOptions
): { width: number; height: number } {
  let targetW = originalWidth;
  let targetH = originalHeight;

  if (options.mode === 'percentage') {
    const factor = Math.max(0.01, options.percentage / 100);
    targetW = Math.max(1, Math.round(originalWidth * factor));
    targetH = Math.max(1, Math.round(originalHeight * factor));
  } else if (options.mode === 'preset') {
    if (options.maintainAspectRatio) {
      const ratio = Math.min(
        options.width / originalWidth,
        options.height / originalHeight
      );
      targetW = Math.max(1, Math.round(originalWidth * ratio));
      targetH = Math.max(1, Math.round(originalHeight * ratio));
    } else {
      targetW = Math.max(1, Math.round(options.width));
      targetH = Math.max(1, Math.round(options.height));
    }
  } else {
    // Custom dimensions mode
    const reqW = Math.max(1, Math.round(options.width || originalWidth));
    const reqH = Math.max(1, Math.round(options.height || originalHeight));
    if (options.maintainAspectRatio) {
      const aspect = originalWidth / originalHeight;
      targetW = reqW;
      targetH = Math.max(1, Math.round(reqW / aspect));
      // If user clearly changed height rather than width, caller already updates both.
      // Still keep safe bounds.
      if (!Number.isFinite(targetH)) {
        targetH = reqH;
      }
    } else {
      targetW = reqW;
      targetH = reqH;
    }
  }

  // Clamp to safe maximum canvas dimensions
  targetW = Math.min(MAX_OUTPUT_DIMENSION, Math.max(1, targetW));
  targetH = Math.min(MAX_OUTPUT_DIMENSION, Math.max(1, targetH));

  return { width: targetW, height: targetH };
}

/**
 * Multi-step high-quality downscaling on canvas for sharper results when shrinking heavily.
 */
function drawResizedHighQuality(
  img: HTMLImageElement,
  targetWidth: number,
  targetHeight: number,
  outputFormat: SupportedOutputFormat,
  backgroundColor: string
): HTMLCanvasElement {
  const srcW = img.naturalWidth;
  const srcH = img.naturalHeight;

  let currentCanvas: HTMLCanvasElement | null = null;
  let curW = srcW;
  let curH = srcH;

  // Step down by half when reducing by more than 2x to prevent aliasing
  while (curW * 0.5 > targetWidth && curH * 0.5 > targetHeight) {
    const nextW = Math.max(targetWidth, Math.round(curW * 0.5));
    const nextH = Math.max(targetHeight, Math.round(curH * 0.5));
    const stepCanvas = document.createElement('canvas');
    stepCanvas.width = nextW;
    stepCanvas.height = nextH;
    const stepCtx = stepCanvas.getContext('2d');
    if (!stepCtx) break;
    stepCtx.imageSmoothingEnabled = true;
    stepCtx.imageSmoothingQuality = 'high';
    stepCtx.drawImage(currentCanvas ?? img, 0, 0, curW, curH, 0, 0, nextW, nextH);
    currentCanvas = stepCanvas;
    curW = nextW;
    curH = nextH;
  }

  const finalCanvas = document.createElement('canvas');
  finalCanvas.width = targetWidth;
  finalCanvas.height = targetHeight;
  const ctx = finalCanvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not initialize 2D canvas context.');
  }

  if (outputFormat === 'image/jpeg') {
    ctx.fillStyle = backgroundColor || '#ffffff';
    ctx.fillRect(0, 0, targetWidth, targetHeight);
  } else {
    ctx.clearRect(0, 0, targetWidth, targetHeight);
  }

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(currentCanvas ?? img, 0, 0, curW, curH, 0, 0, targetWidth, targetHeight);

  return finalCanvas;
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  format: SupportedOutputFormat,
  quality: number
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    // Note: PNG ignores quality in canvas.toBlob, while JPEG and WEBP honor 0.01 - 1.0
    const normalizedQuality = Math.min(1, Math.max(0.01, quality / 100));
    canvas.toBlob(
      (blob) => {
        if (blob) {
          resolve(blob);
        } else {
          reject(new Error(`Failed to encode image as ${format}.`));
        }
      },
      format,
      format === 'image/png' ? undefined : normalizedQuality
    );
  });
}

export async function resizeSingleImage(
  image: UploadedImage,
  options: ResizeOptions,
  targetOverride?: { width: number; height: number }
): Promise<ResizedResult> {
  const img = await loadImageElement(image.previewUrl);
  let { width, height } =
    targetOverride ?? computeTargetDimensions(image.width, image.height, options);

  let finalCanvas = drawResizedHighQuality(
    img,
    width,
    height,
    options.outputFormat,
    options.backgroundColor
  );

  let usedQuality = options.quality;
  let blob: Blob;

  if (
    options.compressionMode === 'target-size' &&
    options.targetFileSize !== null &&
    options.targetFileSize > 0
  ) {
    const targetBytes = Math.max(
      1024,
      Math.round(
        options.sizeUnit === 'MB'
          ? options.targetFileSize * 1024 * 1024
          : options.targetFileSize * 1024
      )
    );

    if (
      targetBytes >= image.size &&
      width === image.width &&
      height === image.height &&
      options.outputFormat === image.type
    ) {
      blob = image.file;
      usedQuality = 100;
    } else if (options.outputFormat === 'image/png') {
      // PNG is lossless, so we scale dimensions down if needed to fit targetBytes
      blob = await canvasToBlob(finalCanvas, options.outputFormat, 100);
      let step = 0;
      while (blob.size > targetBytes && step < 8 && Math.min(width, height) > 16) {
        step++;
        width = Math.max(1, Math.round(width * 0.82));
        height = Math.max(1, Math.round(height * 0.82));
        finalCanvas.width = 0;
        finalCanvas.height = 0;
        finalCanvas = drawResizedHighQuality(
          img,
          width,
          height,
          options.outputFormat,
          options.backgroundColor
        );
        blob = await canvasToBlob(finalCanvas, options.outputFormat, 100);
      }
    } else {
      // JPG / WEBP: binary search quality between 5 and 95, then scale dimensions if still too large
      blob = await canvasToBlob(finalCanvas, options.outputFormat, 95);
      usedQuality = 95;

      if (blob.size > targetBytes) {
        let low = 5;
        let high = 95;
        let bestBlob: Blob | null = null;
        let bestQuality = 5;

        for (let iter = 0; iter < 7; iter++) {
          const mid = Math.round((low + high) / 2);
          const candidate = await canvasToBlob(finalCanvas, options.outputFormat, mid);
          if (candidate.size <= targetBytes) {
            bestBlob = candidate;
            bestQuality = mid;
            low = mid + 1;
          } else {
            high = mid - 1;
          }
          if (low > high) break;
        }

        if (bestBlob) {
          blob = bestBlob;
          usedQuality = bestQuality;
        } else {
          // Even quality 5 exceeded targetBytes — scale dimensions down until it fits
          usedQuality = 40;
          blob = await canvasToBlob(finalCanvas, options.outputFormat, usedQuality);
          let step = 0;
          while (blob.size > targetBytes && step < 7 && Math.min(width, height) > 16) {
            step++;
            width = Math.max(1, Math.round(width * 0.8));
            height = Math.max(1, Math.round(height * 0.8));
            finalCanvas.width = 0;
            finalCanvas.height = 0;
            finalCanvas = drawResizedHighQuality(
              img,
              width,
              height,
              options.outputFormat,
              options.backgroundColor
            );
            blob = await canvasToBlob(finalCanvas, options.outputFormat, usedQuality);
          }
        }
      }
    }
  } else {
    blob = await canvasToBlob(finalCanvas, options.outputFormat, options.quality);
  }

  const url = URL.createObjectURL(blob);
  const baseName = sanitizeFilename(stripExtension(image.name), 'image');
  const ext = getExtensionForFormat(options.outputFormat);
  const outputFilename = `${baseName}-${width}x${height}.${ext}`;

  // Release canvas backing memory explicitly
  finalCanvas.width = 0;
  finalCanvas.height = 0;

  return {
    id: createId(),
    originalId: image.id,
    name: image.name,
    outputFilename,
    format: options.outputFormat,
    blob,
    url,
    size: blob.size,
    width,
    height,
    originalSize: image.size,
    originalWidth: image.width,
    originalHeight: image.height,
    quality: usedQuality,
  };
}

export function getRotatedDimensions(
  width: number,
  height: number,
  rotation: ImageRotation
): { width: number; height: number } {
  if (rotation === 90 || rotation === 270) {
    return { width: height, height: width };
  }
  return { width, height };
}

/**
 * Renders an image onto a canvas with the specified rotation applied.
 * Optionally downscales to maxDimension and encodes as JPEG or PNG bytes for PDF embedding.
 */
export async function renderImageForPdf(
  previewUrl: string,
  rotation: ImageRotation,
  options: {
    hasTransparency: boolean;
    maxDimension: number;
    jpegQuality: number;
    preferPng: boolean;
  }
): Promise<{ bytes: Uint8Array; format: 'png' | 'jpg'; width: number; height: number }> {
  const img = await loadImageElement(previewUrl);
  const srcW = img.naturalWidth;
  const srcH = img.naturalHeight;

  const isSwapped = rotation === 90 || rotation === 270;
  const rotatedW = isSwapped ? srcH : srcW;
  const rotatedH = isSwapped ? srcW : srcH;

  let scale = 1;
  if (options.maxDimension > 0 && Math.max(rotatedW, rotatedH) > options.maxDimension) {
    scale = options.maxDimension / Math.max(rotatedW, rotatedH);
  }

  const outW = Math.max(1, Math.round(rotatedW * scale));
  const outH = Math.max(1, Math.round(rotatedH * scale));
  const drawW = Math.max(1, Math.round(srcW * scale));
  const drawH = Math.max(1, Math.round(srcH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not initialize 2D canvas context for PDF rendering.');
  }

  const usePng = options.preferPng && options.hasTransparency;

  if (!usePng) {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, outW, outH);
  }

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.save();
  ctx.translate(outW / 2, outH / 2);
  ctx.rotate((rotation * Math.PI) / 180);
  ctx.drawImage(img, -drawW / 2, -drawH / 2, drawW, drawH);
  ctx.restore();

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (result) => {
        if (result) resolve(result);
        else reject(new Error('Failed to encode image for PDF.'));
      },
      usePng ? 'image/png' : 'image/jpeg',
      usePng ? undefined : options.jpegQuality
    );
  });

  const buffer = await blob.arrayBuffer();
  canvas.width = 0;
  canvas.height = 0;

  return {
    bytes: new Uint8Array(buffer),
    format: usePng ? 'png' : 'jpg',
    width: outW,
    height: outH,
  };
}
