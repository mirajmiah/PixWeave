export type SupportedOutputFormat = 'image/jpeg' | 'image/png' | 'image/webp';

export type ImageRotation = 0 | 90 | 180 | 270;

export interface UploadedImage {
  id: string;
  file: File;
  name: string;
  type: string;
  size: number;
  width: number;
  height: number;
  previewUrl: string;
  hasTransparency: boolean;
}

export interface ResizedResult {
  id: string;
  originalId: string;
  name: string;
  outputFilename: string;
  format: SupportedOutputFormat;
  blob: Blob;
  url: string;
  size: number;
  width: number;
  height: number;
  originalSize: number;
  originalWidth: number;
  originalHeight: number;
  quality: number;
  error?: string;
}

export type FileSizeUnit = 'KB' | 'MB';

export interface ResizeOptions {
  mode: 'dimensions' | 'percentage' | 'preset';
  width: number;
  height: number;
  maintainAspectRatio: boolean;
  percentage: number;
  outputFormat: SupportedOutputFormat;
  compressionMode: 'quality' | 'target-size';
  quality: number; // 1 to 100
  targetFileSize: number | null; // numeric value in sizeUnit, or null when empty
  sizeUnit: FileSizeUnit;
  backgroundColor: string; // hex color for JPG transparency flattening
}

export interface PdfImageItem extends UploadedImage {
  rotation: ImageRotation;
}

export type PdfPageSizeKey =
  | 'A4'
  | 'A3'
  | 'A5'
  | 'Letter'
  | 'Legal'
  | 'Original'
  | 'Custom';

export type PdfOrientation = 'portrait' | 'landscape' | 'auto';

export type PdfPlacement =
  | 'fit'
  | 'fill'
  | 'center'
  | 'maintain-aspect'
  | 'stretch';

export type PdfMarginPreset = 'none' | 'small' | 'medium' | 'large' | 'custom';

export type PdfQualityPreset = 'high' | 'medium' | 'low';

export interface PdfSettings {
  pageSize: PdfPageSizeKey;
  customWidthMm: number;
  customHeightMm: number;
  orientation: PdfOrientation;
  placement: PdfPlacement;
  marginPreset: PdfMarginPreset;
  customMarginMm: number;
  quality: PdfQualityPreset;
  filename: string;
}

export interface ToastMessage {
  id: string;
  type: 'success' | 'error' | 'info' | 'warning';
  title: string;
  description?: string;
}

export interface PresetDimension {
  label: string;
  width: number;
  height: number;
  category: string;
}
