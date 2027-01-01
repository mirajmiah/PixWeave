export type EditorTool =
  | 'select'
  | 'edit-text'
  | 'text'
  | 'edit-image'
  | 'image'
  | 'rect'
  | 'circle'
  | 'line'
  | 'arrow'
  | 'triangle'
  | 'diamond'
  | 'star'
  | 'table'
  | 'highlight'
  | 'draw'
  | 'eraser'
  | 'note'
  | 'stamp'
  | 'signature';

export type ElementKind =
  | 'text'
  | 'image'
  | 'rect'
  | 'circle'
  | 'line'
  | 'arrow'
  | 'triangle'
  | 'diamond'
  | 'star'
  | 'table'
  | 'highlight'
  | 'draw'
  | 'note'
  | 'stamp';

export type ElementSource = 'native' | 'ocr' | 'user';

export type TextRole =
  | 'title'
  | 'heading'
  | 'paragraph'
  | 'header'
  | 'footer'
  | 'page-number'
  | 'table-cell'
  | 'line'
  | 'custom';

export type ImageRole = 'image' | 'logo' | 'scanned-page' | 'background' | 'signature';

export type EditorFontFamily = 'Helvetica' | 'TimesRoman' | 'Courier';

export type TextAlign = 'left' | 'center' | 'right';

export interface RichTextSpan {
  text: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  color?: string;
  fontSize?: number; // pt
  fontFamily?: EditorFontFamily;
}

export interface RichParagraph {
  spans: RichTextSpan[];
  align?: TextAlign;
  spaceAfterPt?: number;
  listPrefix?: string; // e.g. "• " or "1. "
  indentPt?: number;
}

export interface TableCellData {
  text: string;
  color: string;
  bgColor: string;
  fontSize: number;
  bold?: boolean;
  align?: TextAlign;
}

export interface TableData {
  rows: number;
  cols: number;
  cells: TableCellData[][];
  colWidths: number[]; // fractional sum = 1
  rowHeights: number[]; // fractional sum = 1
  borderColor: string;
  borderWidth: number;
}

export interface OriginalPdfRef {
  /** Original normalized rect in 0..1 top-left coordinates */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Original PDF user-space baseline/anchor rect (unrotated page units) */
  pdfX: number;
  pdfY: number;
  pdfW: number;
  pdfH: number;
  /** Original string for native text matching */
  text?: string;
  /** Original PDF font resource name (e.g. F1, ArialMT) */
  fontName?: string;
  /** Original PDF XObject image resource name if matched */
  xObjectName?: string;
  /** Approximate operator order index for tie-breaking */
  opIndex?: number;
  /** Whether the original PDF font was substituted in editor */
  fontSubstituted?: boolean;
  /** Original color hex sampled/detected */
  origColor?: string;
  /** Paint mode for detected vector path */
  paintMode?: 'fill' | 'stroke' | 'fillStroke';
  /** Original background color sampled directly behind text/OCR box for safe fallback */
  bgSampleHex?: string;
}

export interface EditorElement {
  id: string;
  pageId: string;
  kind: ElementKind;
  source: ElementSource;
  /** Human-friendly layer name shown in Layers panel */
  label: string;
  textRole?: TextRole;
  imageRole?: ImageRole;
  /** Normalized coordinates 0..1 relative to rendered page */
  x: number;
  y: number;
  w: number;
  h: number;
  rotation?: number; // degrees clockwise
  opacity?: number; // 0..1
  locked?: boolean;
  hidden?: boolean;
  /** True when user modified this detected native/ocr element */
  modified?: boolean;
  /** True when user deleted this detected native/ocr element (kept as tombstone to strip from PDF stream!) */
  deleted?: boolean;
  /** Original PDF binding for genuine content-stream replacement/removal */
  original?: OriginalPdfRef;
  /** OCR confidence 0..100 when source === 'ocr' */
  ocrConfidence?: number;

  // Text & Stamp & Note properties
  text?: string;
  richParagraphs?: RichParagraph[];
  color: string;
  fontSize?: number; // in PDF pt
  fontFamily?: EditorFontFamily;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  align?: TextAlign;
  lineHeight?: number; // multiplier e.g. 1.25
  letterSpacing?: number; // pt

  // Shape / Line / Highlight properties
  fillColor?: string; // '' or 'transparent' for none
  strokeColor?: string;
  strokeWidth?: number; // pt
  borderRadius?: number; // pt

  // Draw freehand
  points?: { x: number; y: number }[];

  // Image properties
  imageUrl?: string;
  imageType?: string;
  naturalWidth?: number;
  naturalHeight?: number;
  flipX?: boolean;
  flipY?: boolean;
  /** Normalized crop rect inside source image (0..1) */
  crop?: { x: number; y: number; w: number; h: number };
  aspectLocked?: boolean;

  // Table properties
  table?: TableData;
}

export interface DetectedAnnotation {
  id: string;
  subtype: string;
  url?: string;
  contents?: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface EditorPage {
  id: string;
  /** Original source PDF identifier in loadedSources map, or 'blank' */
  sourceId: string;
  /** 0-indexed page index inside source PDF (-1 for blank page) */
  srcPageIndex: number;
  widthPt: number;
  heightPt: number;
  /** Additional rotation applied in editor (0/90/180/270) */
  rotation: number;
  thumbUrl: string;
  /** Original PDF page detection status */
  analyzed: boolean;
  isScanned: boolean;
  ocrDone: boolean;
  ocrLanguage?: string;
  ocrConfidence?: number;
  annotations: DetectedAnnotation[];
  /** Number of detected native elements before user edits */
  detectedSummary?: {
    texts: number;
    images: number;
    shapes: number;
    tables: number;
    annotations: number;
  };
  /** Optional rendered background tint for blank pages */
  bgColor?: string;
}

export interface HistorySnapshot {
  elements: EditorElement[];
  pages: EditorPage[];
}

export interface ExportStats {
  streamTextRemoved: number;
  streamTextFallback: number;
  streamImagesRemoved: number;
  streamShapesRemoved: number;
  addedOrUpdated: number;
}

export interface ToolCatalogItem {
  id: EditorTool;
  name: string;
  shortDesc: string;
  category: 'Basic' | 'Content' | 'Markup' | 'Insert';
}
