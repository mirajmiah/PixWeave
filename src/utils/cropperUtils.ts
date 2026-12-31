import { ImageRotation, UploadedImage } from '../types/image';
import { CropInsets } from '../components/InteractiveCropBox';
import { loadImageElement } from './imageUtils';
import { sanitizeFilename, stripExtension, yieldToBrowser } from './format';

export type CropperOutputFormat = 'image/jpeg' | 'image/png' | 'image/webp';

export interface AspectPreset {
  id: string;
  label: string;
  ratio: number | null; // width / height, null for freeform
  category: 'ratio' | 'social';
  outputW?: number;
  outputH?: number;
}

export const ASPECT_PRESETS: AspectPreset[] = [
  { id: 'free', label: 'Freeform', ratio: null, category: 'ratio' },
  { id: '1-1', label: '1:1', ratio: 1, category: 'ratio' },
  { id: '3-2', label: '3:2', ratio: 3 / 2, category: 'ratio' },
  { id: '4-3', label: '4:3', ratio: 4 / 3, category: 'ratio' },
  { id: '5-4', label: '5:4', ratio: 5 / 4, category: 'ratio' },
  { id: '16-9', label: '16:9', ratio: 16 / 9, category: 'ratio' },
  { id: '9-16', label: '9:16', ratio: 9 / 16, category: 'ratio' },
  { id: '4-5', label: '4:5', ratio: 4 / 5, category: 'ratio' },
  { id: '3-4', label: '3:4', ratio: 3 / 4, category: 'ratio' },
  { id: 'ig-post', label: 'Instagram Post', ratio: 1, category: 'social', outputW: 1080, outputH: 1080 },
  { id: 'ig-story', label: 'Instagram Story', ratio: 9 / 16, category: 'social', outputW: 1080, outputH: 1920 },
  { id: 'fb-post', label: 'Facebook Post', ratio: 1200 / 630, category: 'social', outputW: 1200, outputH: 630 },
  { id: 'yt-thumb', label: 'YouTube Thumbnail', ratio: 16 / 9, category: 'social', outputW: 1280, outputH: 720 },
  { id: 'profile', label: 'Profile Picture', ratio: 1, category: 'social', outputW: 500, outputH: 500 },
  { id: 'passport', label: 'Passport Photo', ratio: 35 / 45, category: 'social', outputW: 413, outputH: 531 },
  { id: 'a4', label: 'A4 Document', ratio: 210 / 297, category: 'social', outputW: 1240, outputH: 1754 },
];

export interface ImageCropState {
  crop: CropInsets;
  rotation: ImageRotation;
  straightenAngle: number; // -45..45 fine tilt degrees
  flipH: boolean;
  flipV: boolean;
  brightness: number; // 50..150
  contrast: number; // 50..150
  saturation: number; // 0..200
  grayscale: boolean;
}

export const DEFAULT_CROP_STATE: ImageCropState = {
  crop: { top: 0, right: 0, bottom: 0, left: 0 },
  rotation: 0,
  straightenAngle: 0,
  flipH: false,
  flipV: false,
  brightness: 100,
  contrast: 100,
  saturation: 100,
  grayscale: false,
};

export interface CropOutputOptions {
  format: CropperOutputFormat;
  extLabel: 'jpg' | 'jpeg' | 'png' | 'webp';
  quality: number; // 10..100
  filenameBase: string;
  outWidth?: number | null;
  outHeight?: number | null;
  lockAspect: boolean;
}

export function getTransformedDims(
  width: number,
  height: number,
  rotation: ImageRotation
): { width: number; height: number } {
  return rotation === 90 || rotation === 270
    ? { width: height, height: width }
    : { width, height };
}

export function computeAspectCrop(
  imgW: number,
  imgH: number,
  targetRatio: number
): CropInsets {
  if (!Number.isFinite(targetRatio) || targetRatio <= 0 || imgW <= 0 || imgH <= 0) {
    return { top: 0, right: 0, bottom: 0, left: 0 };
  }
  const imgAspect = imgW / imgH;
  if (Math.abs(imgAspect - targetRatio) < 0.005) {
    return { top: 0, right: 0, bottom: 0, left: 0 };
  }
  if (imgAspect > targetRatio) {
    const keepW = (targetRatio / imgAspect) * 100;
    const trim = Math.round(((100 - keepW) / 2) * 10) / 10;
    return { top: 0, right: trim, bottom: 0, left: trim };
  }
  const keepH = (imgAspect / targetRatio) * 100;
  const trim = Math.round(((100 - keepH) / 2) * 10) / 10;
  return { top: trim, right: 0, bottom: trim, left: 0 };
}

export interface CroppedExportResult {
  blob: Blob;
  url: string;
  width: number;
  height: number;
  filename: string;
  size: number;
}

export async function renderCroppedImage(
  image: UploadedImage,
  state: ImageCropState,
  options: CropOutputOptions,
  customName?: string
): Promise<CroppedExportResult> {
  const img = await loadImageElement(image.previewUrl);
  const srcW = img.naturalWidth;
  const srcH = img.naturalHeight;

  const rotDims = getTransformedDims(srcW, srcH, state.rotation);

  // Step 1: Draw rotated, flipped & color-adjusted image
  const stage = document.createElement('canvas');
  stage.width = rotDims.width;
  stage.height = rotDims.height;
  const sctx = stage.getContext('2d');
  if (!sctx) throw new Error('Could not initialize canvas context.');

  const filters = [
    `brightness(${state.brightness}%)`,
    `contrast(${state.contrast}%)`,
    `saturate(${state.saturation}%)`,
    state.grayscale ? 'grayscale(100%)' : '',
  ]
    .filter(Boolean)
    .join(' ');
  sctx.filter = filters;

  if (options.format === 'image/jpeg') {
    sctx.fillStyle = '#ffffff';
    sctx.fillRect(0, 0, rotDims.width, rotDims.height);
  } else {
    sctx.clearRect(0, 0, rotDims.width, rotDims.height);
  }

  sctx.save();
  sctx.translate(rotDims.width / 2, rotDims.height / 2);
  sctx.rotate(((state.rotation + (state.straightenAngle || 0)) * Math.PI) / 180);
  sctx.scale(state.flipH ? -1 : 1, state.flipV ? -1 : 1);
  sctx.drawImage(img, -srcW / 2, -srcH / 2);
  sctx.restore();

  // Step 2: Crop exact pixel rectangle
  const sx = Math.round((Math.max(0, Math.min(95, state.crop.left)) / 100) * rotDims.width);
  const sy = Math.round((Math.max(0, Math.min(95, state.crop.top)) / 100) * rotDims.height);
  const rightPx = Math.round((Math.max(0, Math.min(95, state.crop.right)) / 100) * rotDims.width);
  const bottomPx = Math.round((Math.max(0, Math.min(95, state.crop.bottom)) / 100) * rotDims.height);

  const sw = Math.max(1, rotDims.width - sx - rightPx);
  const sh = Math.max(1, rotDims.height - sy - bottomPx);

  let outW = sw;
  let outH = sh;
  if (options.outWidth && options.outWidth > 0 && options.outHeight && options.outHeight > 0) {
    outW = Math.round(options.outWidth);
    outH = Math.round(options.outHeight);
  } else if (options.outWidth && options.outWidth > 0) {
    outW = Math.round(options.outWidth);
    outH = Math.max(1, Math.round((outW / sw) * sh));
  } else if (options.outHeight && options.outHeight > 0) {
    outH = Math.round(options.outHeight);
    outW = Math.max(1, Math.round((outH / sh) * sw));
  }

  const out = document.createElement('canvas');
  out.width = outW;
  out.height = outH;
  const octx = out.getContext('2d');
  if (!octx) throw new Error('Could not initialize export canvas.');

  if (options.format === 'image/jpeg') {
    octx.fillStyle = '#ffffff';
    octx.fillRect(0, 0, outW, outH);
  } else {
    octx.clearRect(0, 0, outW, outH);
  }
  octx.imageSmoothingEnabled = true;
  octx.imageSmoothingQuality = 'high';
  octx.drawImage(stage, sx, sy, sw, sh, 0, 0, outW, outH);

  stage.width = 0;
  stage.height = 0;

  const blob = await new Promise<Blob>((resolve, reject) => {
    out.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Failed to export cropped image.'))),
      options.format,
      options.format === 'image/png' ? undefined : Math.min(1, Math.max(0.1, options.quality / 100))
    );
  });

  out.width = 0;
  out.height = 0;

  const base = sanitizeFilename(
    customName ?? (options.filenameBase || stripExtension(image.name)),
    'cropped'
  );
  const filename = `${base}.${options.extLabel}`;

  return {
    blob,
    url: URL.createObjectURL(blob),
    width: outW,
    height: outH,
    filename,
    size: blob.size,
  };
}

export async function yieldForBatch(): Promise<void> {
  await yieldToBrowser();
}
