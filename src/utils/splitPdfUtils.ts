import JSZip from 'jszip';
import { PDFDocument } from 'pdf-lib';
import { createId, sanitizeFilename } from './format';

export type SplitMode = 'range' | 'every' | 'boundary' | 'equal' | 'extract';

export interface RangeGroup {
  id: string;
  label: string;
  expr: string; // e.g. "1-5" or "2-4,7-9"
}

export interface SplitPartSpec {
  id: string;
  filename: string;
  pageIndices: number[]; // 0-indexed, preserves specified order
  pageLabel: string; // human summary e.g. "Pages 1–5"
}

export interface SplitOutputFile {
  id: string;
  sourceDocId: string;
  sourceName: string;
  filename: string;
  blob: Blob;
  size: number;
  pageCount: number;
  pageLabel: string;
}

export interface ParsedRangeResult {
  indices: number[]; // 0-indexed
  error?: string;
}

/**
 * Parses a page range expression like "1-5", "1,3,5", or "2-4,7-9"
 * into validated 0-indexed page numbers. Prevents reversed, out-of-range,
 * and duplicate/overlapping entries within a single expression.
 */
export function parseSingleRangeExpression(
  expr: string,
  totalPages: number
): ParsedRangeResult {
  const cleaned = expr.trim();
  if (!cleaned) {
    return { indices: [], error: 'Enter at least one page number or range (e.g. 1-3).' };
  }
  const tokens = cleaned.split(',').map((t) => t.trim()).filter(Boolean);
  if (tokens.length === 0) {
    return { indices: [], error: 'Enter valid page numbers (e.g. 1-3, 5).' };
  }

  const seen = new Set<number>();
  const indices: number[] = [];

  for (const tok of tokens) {
    const rangeMatch = tok.match(/^(\d+)\s*-\s*(\d+)$/);
    if (rangeMatch) {
      const start = parseInt(rangeMatch[1], 10);
      const end = parseInt(rangeMatch[2], 10);
      if (start < 1 || end < 1) {
        return { indices: [], error: `Page numbers must start at 1 ("${tok}").` };
      }
      if (start > end) {
        return { indices: [], error: `Invalid reversed range "${tok}" (use ${end}-${start}).` };
      }
      if (end > totalPages) {
        return {
          indices: [],
          error: `Range "${tok}" exceeds total page count (${totalPages}).`,
        };
      }
      for (let p = start; p <= end; p++) {
        if (!seen.has(p - 1)) {
          seen.add(p - 1);
          indices.push(p - 1);
        }
      }
      continue;
    }

    if (/^\d+$/.test(tok)) {
      const p = parseInt(tok, 10);
      if (p < 1 || p > totalPages) {
        return {
          indices: [],
          error: `Page ${p} is out of range (1–${totalPages}).`,
        };
      }
      if (!seen.has(p - 1)) {
        seen.add(p - 1);
        indices.push(p - 1);
      }
      continue;
    }

    return {
      indices: [],
      error: `Could not understand "${tok}". Use numbers or ranges like 1-4, 6.`,
    };
  }

  return { indices };
}

/**
 * Formats 0-indexed page indices into a compact human label (e.g. "Pages 1–3, 5").
 */
export function formatPageIndicesLabel(indices: number[]): string {
  if (indices.length === 0) return 'No pages';
  const sorted = [...indices].map((i) => i + 1);
  const parts: string[] = [];
  let start = sorted[0];
  let prev = sorted[0];

  for (let i = 1; i < sorted.length; i++) {
    const cur = sorted[i];
    if (cur === prev + 1) {
      prev = cur;
      continue;
    }
    parts.push(start === prev ? `${start}` : `${start}–${prev}`);
    start = cur;
    prev = cur;
  }
  parts.push(start === prev ? `${start}` : `${start}–${prev}`);
  return `${indices.length === 1 ? 'Page' : 'Pages'} ${parts.join(', ')}`;
}

/**
 * Validates multiple range groups and checks for overlapping pages across groups.
 */
export function validateRangeGroups(
  groups: RangeGroup[],
  totalPages: number,
  baseFilename: string
): { specs: SplitPartSpec[]; errors: string[]; hasOverlap: boolean; overlapPages: number[] } {
  const errors: string[] = [];
  const specs: SplitPartSpec[] = [];
  const usedPages = new Map<number, string>();
  const overlapSet = new Set<number>();

  const cleanBase = sanitizeFilename(baseFilename, 'document');

  groups.forEach((g, idx) => {
    const parsed = parseSingleRangeExpression(g.expr, totalPages);
    if (parsed.error) {
      errors.push(`Range ${idx + 1}: ${parsed.error}`);
      return;
    }
    for (const pIdx of parsed.indices) {
      if (usedPages.has(pIdx)) {
        overlapSet.add(pIdx + 1);
      } else {
        usedPages.set(pIdx, g.label || `Range ${idx + 1}`);
      }
    }
    const suffix = sanitizeFilename(g.label || `part_${idx + 1}`, `part_${idx + 1}`);
    specs.push({
      id: g.id,
      filename: `${cleanBase}_${suffix}.pdf`,
      pageIndices: parsed.indices,
      pageLabel: formatPageIndicesLabel(parsed.indices),
    });
  });

  const overlapPages = [...overlapSet].sort((a, b) => a - b);
  return {
    specs,
    errors,
    hasOverlap: overlapPages.length > 0,
    overlapPages,
  };
}

/**
 * Distributes pages as evenly as possible into `requestedParts` PDFs.
 */
export function computeEqualPartSpecs(
  totalPages: number,
  requestedParts: number,
  baseFilename: string
): SplitPartSpec[] {
  const parts = Math.max(2, Math.min(totalPages, Math.floor(requestedParts || 2)));
  const cleanBase = sanitizeFilename(baseFilename, 'document');
  const baseCount = Math.floor(totalPages / parts);
  const remainder = totalPages % parts;

  const specs: SplitPartSpec[] = [];
  let cursor = 0;
  for (let i = 0; i < parts; i++) {
    const count = baseCount + (i < remainder ? 1 : 0);
    if (count <= 0) continue;
    const indices: number[] = [];
    for (let k = 0; k < count; k++) indices.push(cursor++);
    specs.push({
      id: createId(),
      filename: `${cleanBase}_part_${i + 1}.pdf`,
      pageIndices: indices,
      pageLabel: formatPageIndicesLabel(indices),
    });
  }
  return specs;
}

/**
 * Converts selected split-point page numbers (1-indexed: split AFTER page N)
 * into consecutive SplitPartSpecs.
 */
export function computeBoundarySpecs(
  totalPages: number,
  splitAfterPages: number[],
  baseFilename: string
): SplitPartSpec[] {
  const cleanBase = sanitizeFilename(baseFilename, 'document');
  const validBreaks = [...new Set(splitAfterPages)]
    .filter((p) => p >= 1 && p < totalPages)
    .sort((a, b) => a - b);

  const specs: SplitPartSpec[] = [];
  let start = 0; // 0-indexed
  let partNum = 1;
  for (const brk of validBreaks) {
    const indices: number[] = [];
    for (let i = start; i < brk; i++) indices.push(i);
    if (indices.length > 0) {
      specs.push({
        id: createId(),
        filename: `${cleanBase}_part_${partNum++}.pdf`,
        pageIndices: indices,
        pageLabel: formatPageIndicesLabel(indices),
      });
    }
    start = brk;
  }
  const tail: number[] = [];
  for (let i = start; i < totalPages; i++) tail.push(i);
  if (tail.length > 0) {
    specs.push({
      id: createId(),
      filename: `${cleanBase}_part_${partNum}.pdf`,
      pageIndices: tail,
      pageLabel: formatPageIndicesLabel(tail),
    });
  }
  return specs;
}

export function computeEveryPageSpecs(
  totalPages: number,
  baseFilename: string
): SplitPartSpec[] {
  const cleanBase = baseFilename.trim()
    ? `${sanitizeFilename(baseFilename, 'page')}_page`
    : 'page';
  return Array.from({ length: totalPages }, (_, idx) => ({
    id: createId(),
    filename: `${cleanBase}_${idx + 1}.pdf`,
    pageIndices: [idx],
    pageLabel: `Page ${idx + 1}`,
  }));
}

export function computeExtractSelectedSpecs(
  selectedPages1Based: number[],
  totalPages: number,
  baseFilename: string
): SplitPartSpec[] {
  const sorted = [...new Set(selectedPages1Based)]
    .filter((p) => p >= 1 && p <= totalPages)
    .sort((a, b) => a - b)
    .map((p) => p - 1);
  if (sorted.length === 0) return [];
  const cleanBase = sanitizeFilename(baseFilename, 'extracted');
  return [
    {
      id: createId(),
      filename: `${cleanBase}_selected.pdf`,
      pageIndices: sorted,
      pageLabel: formatPageIndicesLabel(sorted),
    },
  ];
}

/**
 * Losslessly extracts pages from `sourceBytes` using pdf-lib `copyPages()`.
 * Preserves original text, embedded fonts, images, vector graphics, page
 * dimensions, orientation, hyperlinks, and annotations.
 */
export async function executeSplitPdf(
  sourceDocId: string,
  sourceName: string,
  sourceBytes: Uint8Array,
  specs: SplitPartSpec[],
  onProgress?: (pct: number, currentFile: string) => void
): Promise<SplitOutputFile[]> {
  if (specs.length === 0) return [];
  const srcDoc = await PDFDocument.load(sourceBytes);
  const outputs: SplitOutputFile[] = [];

  for (let i = 0; i < specs.length; i++) {
    const spec = specs[i];
    onProgress?.(Math.round(((i + 0.2) / specs.length) * 100), spec.filename);
    const outDoc = await PDFDocument.create();
    const copied = await outDoc.copyPages(srcDoc, spec.pageIndices);
    for (const p of copied) {
      outDoc.addPage(p);
    }
    const outBytes = await outDoc.save({ useObjectStreams: true });
    const blob = new Blob([outBytes.slice().buffer as ArrayBuffer], {
      type: 'application/pdf',
    });
    outputs.push({
      id: createId(),
      sourceDocId,
      sourceName,
      filename: spec.filename,
      blob,
      size: blob.size,
      pageCount: spec.pageIndices.length,
      pageLabel: spec.pageLabel,
    });
    onProgress?.(Math.round(((i + 1) / specs.length) * 100), spec.filename);
  }

  return outputs;
}

/**
 * Bundles multiple split PDFs into a single ZIP with collision-safe filenames.
 */
export async function packageSplitOutputsAsZip(
  files: SplitOutputFile[],
  folderBySource = false
): Promise<Blob> {
  const zip = new JSZip();
  const usedPaths = new Set<string>();

  for (const f of files) {
    const folder = folderBySource
      ? `${sanitizeFilename(f.sourceName.replace(/\.pdf$/i, ''), 'document')}/`
      : '';
    let candidate = `${folder}${f.filename}`;
    let counter = 2;
    while (usedPaths.has(candidate.toLowerCase())) {
      const stem = f.filename.replace(/\.pdf$/i, '');
      candidate = `${folder}${stem}_${counter++}.pdf`;
    }
    usedPaths.add(candidate.toLowerCase());
    zip.file(candidate, await f.blob.arrayBuffer());
  }

  return zip.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 6 } });
}
