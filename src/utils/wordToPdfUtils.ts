import mammoth from 'mammoth';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { sanitizeFilename, stripExtension } from './format';
import { MM_TO_PT, PAGE_SIZE_DIMENSIONS_MM } from './pdfUtils';

export type WordPdfPageSize = 'A4' | 'A3' | 'A5' | 'Letter' | 'Legal';

export interface WordToPdfOptions {
  pageSize: WordPdfPageSize;
  orientation: 'portrait' | 'landscape';
  marginMm: number;
  includeHeaderFooter: boolean;
  includePageNumbers: boolean;
  includeBackground: boolean;
  backgroundColor: string;
}

export interface WordToPdfResult {
  blob: Blob;
  url: string;
  filename: string;
  pageCount: number;
  size: number;
}

/**
 * Sanitizes parsed Word HTML using DOMParser before previewing in the browser.
 * Removes dangerous tags, inline event handlers, and javascript:/vbscript: URLs.
 */
export function sanitizePreviewHtml(rawHtml: string): string {
  const parser = new DOMParser();
  const doc = parser.parseFromString(rawHtml, 'text/html');

  const blockedTags = ['script', 'style', 'iframe', 'object', 'embed', 'link', 'meta', 'base', 'form'];
  for (const tag of blockedTags) {
    doc.querySelectorAll(tag).forEach((el) => el.remove());
  }

  doc.querySelectorAll('*').forEach((el) => {
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase();
      const val = attr.value.trim().toLowerCase();
      if (name.startsWith('on')) {
        el.removeAttribute(attr.name);
      } else if ((name === 'href' || name === 'src') && /^(javascript|vbscript):/i.test(val)) {
        el.removeAttribute(attr.name);
      }
    }
  });

  return doc.body.innerHTML;
}

export async function parseWordDocument(file: File): Promise<{
  name: string;
  size: number;
  html: string;
  warnings: string[];
}> {
  const lower = file.name.toLowerCase();
  if (!lower.endsWith('.docx') && !lower.endsWith('.doc')) {
    throw new Error(`"${file.name}" is not a Word document (.doc or .docx).`);
  }
  if (file.size === 0) {
    throw new Error(`"${file.name}" is empty (0 bytes).`);
  }

  const buffer = await file.arrayBuffer();
  try {
    const res = await mammoth.convertToHtml({ arrayBuffer: buffer });
    return {
      name: file.name,
      size: file.size,
      html: sanitizePreviewHtml(res.value),
      warnings: res.messages.map((m) => m.message),
    };
  } catch {
    throw new Error(
      `Could not parse "${file.name}". Please ensure it is a valid, unencrypted .docx file (legacy binary .doc files may need to be re-saved as .docx).`
    );
  }
}

function wrapText(
  text: string,
  maxWidth: number,
  font: Awaited<ReturnType<PDFDocument['embedFont']>>,
  fontSize: number
): string[] {
  const clean = text.replace(/[^\x00-\x7F]/g, '?');
  const words = clean.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    const test = cur ? `${cur} ${w}` : w;
    if (font.widthOfTextAtSize(test, fontSize) <= maxWidth) {
      cur = test;
    } else {
      if (cur) lines.push(cur);
      cur = w;
    }
  }
  if (cur) lines.push(cur);
  return lines.length > 0 ? lines : [''];
}

/**
 * Converts parsed Word HTML into a genuine multi-page selectable-text PDF via pdf-lib,
 * preserving headings, paragraphs, lists, tables, page sizes, margins, headers/footers & page numbers.
 */
export async function convertWordHtmlToPdf(
  docName: string,
  html: string,
  options: WordToPdfOptions
): Promise<WordToPdfResult> {
  const pdfDoc = await PDFDocument.create();
  const dim = PAGE_SIZE_DIMENSIONS_MM[options.pageSize];
  const shortPt = Math.min(dim.width, dim.height) * MM_TO_PT;
  const longPt = Math.max(dim.width, dim.height) * MM_TO_PT;
  const pageW = options.orientation === 'landscape' ? longPt : shortPt;
  const pageH = options.orientation === 'landscape' ? shortPt : longPt;
  const margin = Math.max(10, options.marginMm * MM_TO_PT);
  const usableW = Math.max(80, pageW - margin * 2);

  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const parseBg = (hex: string) => {
    const clean = hex.replace('#', '');
    const r = parseInt(clean.slice(0, 2), 16) / 255 || 1;
    const g = parseInt(clean.slice(2, 4), 16) / 255 || 1;
    const b = parseInt(clean.slice(4, 6), 16) / 255 || 1;
    return rgb(r, g, b);
  };

  const addNewPage = () => {
    const p = pdfDoc.addPage([pageW, pageH]);
    if (options.includeBackground && options.backgroundColor !== '#ffffff') {
      p.drawRectangle({
        x: 0,
        y: 0,
        width: pageW,
        height: pageH,
        color: parseBg(options.backgroundColor),
      });
    }
    return p;
  };

  let page = addNewPage();
  let y = pageH - margin;
  const ensureSpace = (needed: number) => {
    if (y - needed < margin + (options.includePageNumbers ? 18 : 0)) {
      page = addNewPage();
      y = pageH - margin;
    }
  };

  const parser = new DOMParser();
  const dom = parser.parseFromString(html, 'text/html');
  const blocks = Array.from(dom.body.children);

  for (const el of blocks) {
    const tag = el.tagName.toLowerCase();

    if (tag === 'h1' || tag === 'h2' || tag === 'h3' || tag === 'h4') {
      const size = tag === 'h1' ? 20 : tag === 'h2' ? 16 : tag === 'h3' ? 13 : 12;
      const lh = size * 1.4;
      const lines = wrapText(el.textContent || '', usableW, fontBold, size);
      y -= 6;
      for (const line of lines) {
        ensureSpace(lh);
        page.drawText(line, { x: margin, y: y - size, size, font: fontBold, color: rgb(0.06, 0.09, 0.16) });
        y -= lh;
      }
      y -= 6;
    } else if (tag === 'table') {
      const rows = Array.from(el.querySelectorAll('tr'));
      for (const tr of rows) {
        const cells = Array.from(tr.querySelectorAll('th, td'));
        if (cells.length === 0) continue;
        const colW = usableW / cells.length;
        const isHeader = cells.some((c) => c.tagName.toLowerCase() === 'th');
        const cellFont = isHeader ? fontBold : fontRegular;
        const fontSize = 10;
        const rowH = 22;
        ensureSpace(rowH);

        cells.forEach((cell, idx) => {
          const cx = margin + idx * colW;
          page.drawRectangle({
            x: cx,
            y: y - rowH,
            width: colW,
            height: rowH,
            borderColor: rgb(0.8, 0.84, 0.88),
            borderWidth: 0.75,
            color: isHeader ? rgb(0.94, 0.96, 0.98) : undefined,
          });
          const text = (cell.textContent || '').replace(/\s+/g, ' ').trim();
          const line = wrapText(text, colW - 8, cellFont, fontSize)[0] || '';
          page.drawText(line, {
            x: cx + 4,
            y: y - rowH + 7,
            size: fontSize,
            font: cellFont,
            color: rgb(0.08, 0.1, 0.16),
          });
        });
        y -= rowH;
      }
      y -= 10;
    } else if (tag === 'ul' || tag === 'ol') {
      const items = Array.from(el.querySelectorAll('li'));
      items.forEach((li, idx) => {
        const bullet = tag === 'ol' ? `${idx + 1}. ` : '• ';
        const lines = wrapText(`${bullet}${li.textContent || ''}`, usableW - 14, fontRegular, 11);
        for (const line of lines) {
          ensureSpace(16);
          page.drawText(line, {
            x: margin + 10,
            y: y - 11,
            size: 11,
            font: fontRegular,
            color: rgb(0.12, 0.16, 0.23),
          });
          y -= 16;
        }
      });
      y -= 6;
    } else {
      // Paragraph or generic block; also handle embedded images
      const imgs = Array.from(el.querySelectorAll('img'));
      for (const imgEl of imgs) {
        const src = imgEl.getAttribute('src') || '';
        if (src.startsWith('data:image/')) {
          try {
            const resp = await fetch(src);
            const bytes = new Uint8Array(await resp.arrayBuffer());
            const embedded = src.includes('png')
              ? await pdfDoc.embedPng(bytes)
              : await pdfDoc.embedJpg(bytes);
            const scale = Math.min(1, usableW / embedded.width, 320 / embedded.height);
            const dw = embedded.width * scale;
            const dh = embedded.height * scale;
            ensureSpace(dh + 8);
            page.drawImage(embedded, { x: margin, y: y - dh, width: dw, height: dh });
            y -= dh + 10;
          } catch {
            // ignore unsupported image
          }
        }
      }

      const text = (el.textContent || '').trim();
      if (text) {
        const lines = wrapText(text, usableW, fontRegular, 11);
        for (const line of lines) {
          ensureSpace(16);
          page.drawText(line, {
            x: margin,
            y: y - 11,
            size: 11,
            font: fontRegular,
            color: rgb(0.12, 0.16, 0.23),
          });
          y -= 16;
        }
        y -= 6;
      }
    }
  }

  // Add headers, footers & page numbers
  const totalPages = pdfDoc.getPageCount();
  const baseTitle = stripExtension(docName);
  for (let i = 0; i < totalPages; i++) {
    const p = pdfDoc.getPage(i);
    if (options.includeHeaderFooter) {
      p.drawText(baseTitle.slice(0, 60), {
        x: margin,
        y: pageH - margin / 2,
        size: 8.5,
        font: fontRegular,
        color: rgb(0.45, 0.5, 0.58),
      });
    }
    if (options.includePageNumbers) {
      const label = `Page ${i + 1} of ${totalPages}`;
      const lw = fontRegular.widthOfTextAtSize(label, 8.5);
      p.drawText(label, {
        x: (pageW - lw) / 2,
        y: margin / 2 - 4,
        size: 8.5,
        font: fontRegular,
        color: rgb(0.45, 0.5, 0.58),
      });
    }
  }

  const outBytes = await pdfDoc.save({ useObjectStreams: true });
  const filename = `${sanitizeFilename(baseTitle, 'document')}.pdf`;
  const blob = new Blob([outBytes.slice().buffer as ArrayBuffer], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);

  return { blob, url, filename, pageCount: totalPages, size: blob.size };
}
