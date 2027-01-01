import {
  PDFDocument,
  PDFFont,
  PDFPage,
  StandardFonts,
  degrees,
  rgb,
} from 'pdf-lib';
import {
  EditorElement,
  EditorFontFamily,
  EditorPage,
  ExportStats,
} from '../types/pdfEditor';
import { applyContentStreamEdits } from './pdfEditorStream';

function hexToRgb(hex: string) {
  const clean = (hex || '#0f172a').replace('#', '');
  if (clean.length !== 6) return rgb(0.06, 0.09, 0.16);
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  return rgb(
    Number.isFinite(r) ? r : 0,
    Number.isFinite(g) ? g : 0,
    Number.isFinite(b) ? b : 0
  );
}

function sanitizePdfText(str: string): string {
  // pdf-lib StandardFonts use WinAnsi (Windows-1252) encoding, which natively supports
  // bullets (•), em/en dashes, curly quotes, ellipsis, ©/®/™, °, ±, ×, ÷, € and Latin-1!
  return (str || '')
    .replace(/[\u2018\u2019]/g, '\u2019')
    .replace(/[\u201C\u201D]/g, (c) => c)
    .replace(/\u00A0/g, ' ')
    .replace(
      /[^\x09\x0A\x0D\x20-\x7E\xA0-\xFF\u2013\u2014\u2018\u2019\u201A\u201C\u201D\u201E\u2022\u2026\u20AC\u2122]/g,
      '?'
    );
}

function wrapTextLines(
  text: string,
  font: PDFFont,
  fontSize: number,
  maxWidth: number
): string[] {
  const paragraphs = sanitizePdfText(text).split(/\r?\n/);
  const lines: string[] = [];
  for (const para of paragraphs) {
    if (!para.trim()) {
      lines.push('');
      continue;
    }
    const words = para.split(/\s+/);
    let current = '';
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      let w = 0;
      try {
        w = font.widthOfTextAtSize(candidate, fontSize);
      } catch {
        w = candidate.length * fontSize * 0.55;
      }
      if (w <= maxWidth || !current) {
        current = candidate;
      } else {
        lines.push(current);
        current = word;
      }
    }
    if (current) lines.push(current);
  }
  return lines.length > 0 ? lines : [''];
}

function measureWithSpacing(
  line: string,
  font: PDFFont,
  fontSize: number,
  letterSpacing: number
): number {
  if (!letterSpacing) {
    return font.widthOfTextAtSize(line, fontSize);
  }
  let total = 0;
  for (let i = 0; i < line.length; i++) {
    total += font.widthOfTextAtSize(line[i], fontSize);
    if (i < line.length - 1) total += letterSpacing;
  }
  return total;
}

function drawTextWithSpacing(
  page: PDFPage,
  line: string,
  opts: {
    x: number;
    y: number;
    font: PDFFont;
    size: number;
    color: ReturnType<typeof rgb>;
    opacity: number;
    letterSpacing: number;
    rotate?: ReturnType<typeof degrees>;
  }
) {
  if (!opts.letterSpacing || Math.abs(opts.letterSpacing) < 0.05) {
    page.drawText(line, {
      x: opts.x,
      y: opts.y,
      font: opts.font,
      size: opts.size,
      color: opts.color,
      opacity: opts.opacity,
      rotate: opts.rotate,
    });
    return;
  }
  let cursorX = opts.x;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    page.drawText(ch, {
      x: cursorX,
      y: opts.y,
      font: opts.font,
      size: opts.size,
      color: opts.color,
      opacity: opts.opacity,
      rotate: opts.rotate,
    });
    cursorX += opts.font.widthOfTextAtSize(ch, opts.size) + opts.letterSpacing;
  }
}

async function prepareImageBytesForPdf(
  el: EditorElement
): Promise<{ bytes: Uint8Array; isPng: boolean } | null> {
  if (!el.imageUrl) return null;
  const needsCanvas =
    Boolean(el.flipX || el.flipY) ||
    Boolean(el.crop && (el.crop.x > 0 || el.crop.y > 0 || el.crop.w < 1 || el.crop.h < 1)) ||
    Boolean(el.imageType && !el.imageType.includes('png') && !el.imageType.includes('jpeg') && !el.imageType.includes('jpg'));

  if (!needsCanvas) {
    const resp = await fetch(el.imageUrl);
    const arr = new Uint8Array(await resp.arrayBuffer());
    const isPng =
      Boolean(el.imageType?.includes('png')) ||
      el.imageUrl.startsWith('data:image/png') ||
      (arr.length >= 4 && arr[0] === 0x89 && arr[1] === 0x50 && arr[2] === 0x4e && arr[3] === 0x47);
    return { bytes: arr, isPng };
  }

  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const crop = el.crop ?? { x: 0, y: 0, w: 1, h: 1 };
      const sx = Math.max(0, Math.round(crop.x * img.naturalWidth));
      const sy = Math.max(0, Math.round(crop.y * img.naturalHeight));
      const sw = Math.max(1, Math.min(img.naturalWidth - sx, Math.round(crop.w * img.naturalWidth)));
      const sh = Math.max(1, Math.min(img.naturalHeight - sy, Math.round(crop.h * img.naturalHeight)));
      const c = document.createElement('canvas');
      c.width = sw;
      c.height = sh;
      const ctx = c.getContext('2d');
      if (!ctx) {
        resolve(null);
        return;
      }
      ctx.save();
      ctx.translate(el.flipX ? sw : 0, el.flipY ? sh : 0);
      ctx.scale(el.flipX ? -1 : 1, el.flipY ? -1 : 1);
      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
      ctx.restore();
      const mime = el.imageType?.includes('jpeg') || el.imageType?.includes('jpg') ? 'image/jpeg' : 'image/png';
      c.toBlob(
        async (blob) => {
          c.width = 0;
          c.height = 0;
          if (!blob) {
            resolve(null);
            return;
          }
          resolve({
            bytes: new Uint8Array(await blob.arrayBuffer()),
            isPng: mime === 'image/png',
          });
        },
        mime,
        0.92
      );
    };
    img.onerror = () => resolve(null);
    img.src = el.imageUrl!;
  });
}

function regularPolygonPoints(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  kind: 'triangle' | 'diamond' | 'star'
): { x: number; y: number }[] {
  if (kind === 'triangle') {
    return [
      { x: cx, y: cy + ry },
      { x: cx + rx, y: cy - ry },
      { x: cx - rx, y: cy - ry },
    ];
  }
  if (kind === 'diamond') {
    return [
      { x: cx, y: cy + ry },
      { x: cx + rx, y: cy },
      { x: cx, y: cy - ry },
      { x: cx - rx, y: cy },
    ];
  }
  // 5-point star
  const pts: { x: number; y: number }[] = [];
  for (let i = 0; i < 10; i++) {
    const angle = (Math.PI / 2) + (i * Math.PI) / 5;
    const scale = i % 2 === 0 ? 1 : 0.45;
    pts.push({
      x: cx + Math.cos(angle) * rx * scale,
      y: cy + Math.sin(angle) * ry * scale,
    });
  }
  return pts;
}

export async function buildEditedPdf(
  sources: Record<string, Uint8Array>,
  pages: EditorPage[],
  elements: EditorElement[]
): Promise<{ blob: Blob; stats: ExportStats }> {
  const outDoc = await PDFDocument.create();
  const loadedSrcDocs = new Map<string, PDFDocument>();

  const fonts: Record<EditorFontFamily, { r: PDFFont; b: PDFFont; i: PDFFont; bi: PDFFont }> = {
    Helvetica: {
      r: await outDoc.embedFont(StandardFonts.Helvetica),
      b: await outDoc.embedFont(StandardFonts.HelveticaBold),
      i: await outDoc.embedFont(StandardFonts.HelveticaOblique),
      bi: await outDoc.embedFont(StandardFonts.HelveticaBoldOblique),
    },
    TimesRoman: {
      r: await outDoc.embedFont(StandardFonts.TimesRoman),
      b: await outDoc.embedFont(StandardFonts.TimesRomanBold),
      i: await outDoc.embedFont(StandardFonts.TimesRomanItalic),
      bi: await outDoc.embedFont(StandardFonts.TimesRomanBoldItalic),
    },
    Courier: {
      r: await outDoc.embedFont(StandardFonts.Courier),
      b: await outDoc.embedFont(StandardFonts.CourierBold),
      i: await outDoc.embedFont(StandardFonts.CourierOblique),
      bi: await outDoc.embedFont(StandardFonts.CourierBoldOblique),
    },
  };

  const pickFont = (family: EditorFontFamily = 'Helvetica', bold?: boolean, italic?: boolean): PDFFont => {
    const group = fonts[family] ?? fonts.Helvetica;
    if (bold && italic) return group.bi;
    if (bold) return group.b;
    if (italic) return group.i;
    return group.r;
  };

  const stats: ExportStats = {
    streamTextRemoved: 0,
    streamTextFallback: 0,
    streamImagesRemoved: 0,
    streamShapesRemoved: 0,
    addedOrUpdated: 0,
  };

  for (const ep of pages) {
    let page: PDFPage;
    if (ep.sourceId === 'blank' || ep.srcPageIndex < 0) {
      page = outDoc.addPage([ep.widthPt, ep.heightPt]);
      if (ep.bgColor && ep.bgColor.toLowerCase() !== '#ffffff') {
        page.drawRectangle({
          x: 0,
          y: 0,
          width: ep.widthPt,
          height: ep.heightPt,
          color: hexToRgb(ep.bgColor),
        });
      }
      if (ep.rotation) {
        page.setRotation(degrees(((ep.rotation % 360) + 360) % 360));
      }
    } else {
      let srcDoc = loadedSrcDocs.get(ep.sourceId);
      if (!srcDoc) {
        const rawBytes = sources[ep.sourceId];
        if (!rawBytes) continue;
        srcDoc = await PDFDocument.load(rawBytes);
        loadedSrcDocs.set(ep.sourceId, srcDoc);
      }
      const [copied] = await outDoc.copyPages(srcDoc, [ep.srcPageIndex]);
      if (ep.rotation !== 0) {
        const origAngle = copied.getRotation().angle || 0;
        copied.setRotation(degrees((((origAngle + ep.rotation) % 360) + 360) % 360));
      }
      page = outDoc.addPage(copied);
    }

    const { width: pW, height: pH } = page.getSize();
    const pageEls = elements.filter((el) => el.pageId === ep.id);

    // 1. Real content-stream removal for modified/deleted native elements
    const textsToRemove = pageEls.filter(
      (el) => el.source === 'native' && el.kind === 'text' && (el.modified || el.deleted)
    );
    const imagesToRemove = pageEls.filter(
      (el) => el.source === 'native' && el.kind === 'image' && (el.modified || el.deleted)
    );
    const shapesToRemove = pageEls.filter(
      (el) =>
        el.source === 'native' &&
        (el.kind === 'rect' || el.kind === 'highlight') &&
        (el.modified || el.deleted)
    );

    const streamReport =
      ep.sourceId !== 'blank'
        ? await applyContentStreamEdits(page, outDoc.context, {
            textsToRemove,
            imagesToRemove,
            shapesToRemove,
          })
        : {
            removedTextIds: new Set<string>(),
            removedImageIds: new Set<string>(),
            removedShapeIds: new Set<string>(),
          };

    stats.streamTextRemoved += streamReport.removedTextIds.size;
    stats.streamImagesRemoved += streamReport.removedImageIds.size;
    stats.streamShapesRemoved += streamReport.removedShapeIds.size;

    // 2. Safe background-matched mask ONLY when native text stream removal couldn't match
    //    (e.g. CID Identity-H font) or when an OCR line on a scanned image was edited/deleted
    for (const el of pageEls) {
      const needsSafeMask =
        (el.source === 'native' &&
          el.kind === 'text' &&
          (el.modified || el.deleted) &&
          !streamReport.removedTextIds.has(el.id)) ||
        (el.source === 'ocr' && el.kind === 'text' && (el.modified || el.deleted));

      if (needsSafeMask && el.original) {
        if (el.source === 'native') stats.streamTextFallback++;
        const bgCol = hexToRgb(el.original.bgSampleHex || '#ffffff');
        const maskX = el.original.x * pW - 1;
        const maskH = el.original.h * pH + 2;
        const maskY = pH - el.original.y * pH - maskH + 1;
        page.drawRectangle({
          x: Math.max(0, maskX),
          y: Math.max(0, maskY),
          width: el.original.w * pW + 3,
          height: maskH,
          color: bgCol,
          borderWidth: 0,
        });
      }

      // If an image wasn't matched in stream (rare Form XObject nesting), mask with sampled bg on delete/replace
      if (
        el.source === 'native' &&
        el.kind === 'image' &&
        (el.modified || el.deleted) &&
        !streamReport.removedImageIds.has(el.id) &&
        el.original
      ) {
        page.drawRectangle({
          x: el.original.x * pW,
          y: pH - el.original.y * pH - el.original.h * pH,
          width: el.original.w * pW,
          height: el.original.h * pH,
          color: rgb(1, 1, 1),
          borderWidth: 0,
        });
      }
    }

    // 3. Draw every visible element that is either user-created OR modified
    for (const el of pageEls) {
      if (el.deleted || el.hidden) continue;
      if (el.source !== 'user' && !el.modified) continue;
      stats.addedOrUpdated++;

      const xPt = el.x * pW;
      const yTopPt = el.y * pH;
      const wPt = el.w * pW;
      const hPt = el.h * pH;
      const yPt = pH - yTopPt - hPt;
      const col = hexToRgb(el.color);
      const op = Math.min(1, Math.max(0.05, el.opacity ?? 1));
      const rot = el.rotation ? degrees(-el.rotation) : undefined;

      if (el.kind === 'text' || el.kind === 'stamp') {
        const fnt = pickFont(el.fontFamily, el.kind === 'stamp' ? true : el.bold, el.italic);
        const fSize = Math.max(4, el.fontSize ?? 14);
        const lHeight = fSize * (el.lineHeight ?? 1.2);
        const lSpacing = el.letterSpacing ?? 0;

        if (el.kind === 'stamp') {
          page.drawRectangle({
            x: xPt,
            y: yPt,
            width: wPt,
            height: hPt,
            borderColor: col,
            borderWidth: 2,
            opacity: op,
            rotate: rot,
          });
          const label = sanitizePdfText(el.text || 'STAMP');
          const tw = fnt.widthOfTextAtSize(label, fSize);
          page.drawText(label, {
            x: xPt + Math.max(4, (wPt - tw) / 2),
            y: yPt + Math.max(3, (hPt - fSize * 0.72) / 2),
            size: fSize,
            font: fnt,
            color: col,
            opacity: op,
            rotate: rot,
          });
          continue;
        }

        // Rich-formatted paragraphs pasted from Word, Docs, ChatGPT, or web pages
        if (el.richParagraphs && el.richParagraphs.length > 0) {
          let cursorY = pH - yTopPt;
          const baseSize = Math.max(4, el.fontSize ?? 12);
          const baseFam = el.fontFamily ?? 'Helvetica';
          const baseLH = el.lineHeight ?? 1.25;

          interface StyledToken {
            text: string;
            font: PDFFont;
            size: number;
            color: ReturnType<typeof rgb>;
            underline: boolean;
            width: number;
          }

          for (const para of el.richParagraphs) {
            const indent = para.indentPt ?? 0;
            const maxW = Math.max(20, wPt - indent);
            const pAlign = para.align ?? el.align ?? 'left';
            const prefix = para.listPrefix ? sanitizePdfText(para.listPrefix) : '';
            const firstSpanSize = para.spans[0]?.fontSize ?? baseSize;
            const pFontSize = Math.max(4, firstSpanSize);

            // Empty blank line
            if (para.spans.every((s) => !s.text.trim()) && !prefix) {
              cursorY -= pFontSize * baseLH * 0.7;
              continue;
            }

            // Break paragraph spans into word tokens (preserving inline bold/italic/underline/color/size!)
            const tokens: StyledToken[] = [];
            if (prefix) {
              const pf = pickFont(baseFam, el.bold, el.italic);
              tokens.push({
                text: prefix,
                font: pf,
                size: pFontSize,
                color: hexToRgb(el.color),
                underline: false,
                width: pf.widthOfTextAtSize(prefix, pFontSize),
              });
            }

            for (const sp of para.spans) {
              const fam = sp.fontFamily ?? baseFam;
              const fntSpan = pickFont(fam, sp.bold ?? el.bold, sp.italic ?? el.italic);
              const sz = Math.max(4, sp.fontSize ?? baseSize);
              const c = hexToRgb(sp.color ?? el.color);
              const pieces = sanitizePdfText(sp.text).split(/(\s+)/);
              for (const piece of pieces) {
                if (!piece) continue;
                let w = 0;
                try {
                  w = fntSpan.widthOfTextAtSize(piece, sz);
                } catch {
                  w = piece.length * sz * 0.55;
                }
                tokens.push({
                  text: piece,
                  font: fntSpan,
                  size: sz,
                  color: c,
                  underline: Boolean(sp.underline ?? el.underline),
                  width: w,
                });
              }
            }

            // Wrap tokens into visual lines
            const visualLines: { items: StyledToken[]; width: number; maxSize: number }[] = [];
            let cur: StyledToken[] = [];
            let curW = 0;
            let curMaxSz = pFontSize;

            for (const tk of tokens) {
              const isWs = /^\s+$/.test(tk.text);
              if (cur.length === 0 && isWs) continue;
              if (curW + tk.width > maxW && cur.length > 0 && !isWs) {
                while (cur.length > 0 && /^\s+$/.test(cur[cur.length - 1].text)) {
                  curW -= cur.pop()!.width;
                }
                visualLines.push({ items: cur, width: curW, maxSize: curMaxSz });
                cur = [tk];
                curW = tk.width;
                curMaxSz = tk.size;
              } else {
                cur.push(tk);
                curW += tk.width;
                if (tk.size > curMaxSz) curMaxSz = tk.size;
              }
            }
            if (cur.length > 0) {
              visualLines.push({ items: cur, width: curW, maxSize: curMaxSz });
            }

            for (const vl of visualLines) {
              const baselineY = cursorY - vl.maxSize;
              let drawX = xPt + indent;
              if (pAlign === 'center') drawX = xPt + indent + Math.max(0, (maxW - vl.width) / 2);
              else if (pAlign === 'right') drawX = xPt + indent + Math.max(0, maxW - vl.width);

              for (const tk of vl.items) {
                if (!/^\s+$/.test(tk.text)) {
                  page.drawText(tk.text, {
                    x: drawX,
                    y: baselineY,
                    font: tk.font,
                    size: tk.size,
                    color: tk.color,
                    opacity: op,
                    rotate: rot,
                  });
                }
                if (tk.underline && tk.text.trim()) {
                  page.drawLine({
                    start: { x: drawX, y: baselineY - Math.max(1, tk.size * 0.1) },
                    end: { x: drawX + tk.width, y: baselineY - Math.max(1, tk.size * 0.1) },
                    thickness: Math.max(0.6, tk.size * 0.06),
                    color: tk.color,
                    opacity: op,
                  });
                }
                drawX += tk.width;
              }
              cursorY -= vl.maxSize * baseLH;
            }
            cursorY -= para.spaceAfterPt ?? 4;
          }
          continue;
        }

        const lines = wrapTextLines(el.text || '', fnt, fSize, Math.max(20, wPt));
        let lineY = pH - yTopPt - fSize;
        for (const line of lines) {
          const lineW = measureWithSpacing(line, fnt, fSize, lSpacing);
          let lineX = xPt;
          if (el.align === 'center') lineX = xPt + Math.max(0, (wPt - lineW) / 2);
          else if (el.align === 'right') lineX = xPt + Math.max(0, wPt - lineW);

          drawTextWithSpacing(page, line, {
            x: lineX,
            y: lineY,
            font: fnt,
            size: fSize,
            color: col,
            opacity: op,
            letterSpacing: lSpacing,
            rotate: rot,
          });

          if (el.underline && line.trim()) {
            page.drawLine({
              start: { x: lineX, y: lineY - Math.max(1, fSize * 0.1) },
              end: { x: lineX + lineW, y: lineY - Math.max(1, fSize * 0.1) },
              thickness: Math.max(0.6, fSize * 0.06),
              color: col,
              opacity: op,
            });
          }
          lineY -= lHeight;
        }
      } else if (el.kind === 'note') {
        page.drawRectangle({
          x: xPt,
          y: yPt,
          width: wPt,
          height: hPt,
          color: hexToRgb(el.fillColor || '#fef08a'),
          borderColor: hexToRgb('#eab308'),
          borderWidth: 1,
          opacity: op,
        });
        const fnt = fonts.Helvetica.r;
        const lines = wrapTextLines(el.text || '', fnt, 9.5, Math.max(20, wPt - 10));
        let ly = pH - yTopPt - 13;
        for (const line of lines) {
          if (ly < yPt + 4) break;
          page.drawText(line, {
            x: xPt + 5,
            y: ly,
            size: 9.5,
            font: fnt,
            color: rgb(0.12, 0.12, 0.12),
            opacity: op,
          });
          ly -= 12;
        }
      } else if (el.kind === 'highlight') {
        page.drawRectangle({
          x: xPt,
          y: yPt,
          width: wPt,
          height: hPt,
          color: hexToRgb(el.fillColor || el.color || '#facc15'),
          opacity: el.opacity ?? 0.36,
          rotate: rot,
        });
      } else if (el.kind === 'rect') {
        const hasFill = Boolean(el.fillColor && el.fillColor !== 'transparent');
        const hasStroke = Boolean(el.strokeColor !== 'transparent' && (el.strokeWidth ?? 2) > 0);
        page.drawRectangle({
          x: xPt,
          y: yPt,
          width: wPt,
          height: hPt,
          color: hasFill ? hexToRgb(el.fillColor!) : undefined,
          borderColor: hasStroke ? hexToRgb(el.strokeColor || el.color) : undefined,
          borderWidth: hasStroke ? el.strokeWidth ?? 2 : 0,
          opacity: op,
          rotate: rot,
        });
      } else if (el.kind === 'circle') {
        const hasFill = Boolean(el.fillColor && el.fillColor !== 'transparent');
        const hasStroke = Boolean(el.strokeColor !== 'transparent' && (el.strokeWidth ?? 2) > 0);
        page.drawEllipse({
          x: xPt + wPt / 2,
          y: yPt + hPt / 2,
          xScale: Math.max(1, wPt / 2),
          yScale: Math.max(1, hPt / 2),
          color: hasFill ? hexToRgb(el.fillColor!) : undefined,
          borderColor: hasStroke ? hexToRgb(el.strokeColor || el.color) : undefined,
          borderWidth: hasStroke ? el.strokeWidth ?? 2 : 0,
          opacity: op,
        });
      } else if (el.kind === 'triangle' || el.kind === 'diamond' || el.kind === 'star') {
        const pts = regularPolygonPoints(xPt + wPt / 2, yPt + hPt / 2, wPt / 2, hPt / 2, el.kind);
        const strokeCol = hexToRgb(el.strokeColor || el.color);
        const thick = el.strokeWidth ?? 2;
        for (let i = 0; i < pts.length; i++) {
          const a = pts[i];
          const b = pts[(i + 1) % pts.length];
          page.drawLine({
            start: a,
            end: b,
            thickness: thick,
            color: strokeCol,
            opacity: op,
          });
        }
      } else if (el.kind === 'line' || el.kind === 'arrow') {
        const yMid = pH - yTopPt - hPt / 2;
        const thick = el.strokeWidth ?? 2;
        const endX = xPt + wPt;
        const strokeCol = hexToRgb(el.strokeColor || el.color);
        page.drawLine({
          start: { x: xPt, y: yMid },
          end: { x: endX, y: yMid },
          thickness: thick,
          color: strokeCol,
          opacity: op,
        });
        if (el.kind === 'arrow') {
          const head = Math.max(6, thick * 3);
          page.drawLine({
            start: { x: endX, y: yMid },
            end: { x: endX - head, y: yMid + head * 0.55 },
            thickness: thick,
            color: strokeCol,
            opacity: op,
          });
          page.drawLine({
            start: { x: endX, y: yMid },
            end: { x: endX - head, y: yMid - head * 0.55 },
            thickness: thick,
            color: strokeCol,
            opacity: op,
          });
        }
      } else if (el.kind === 'draw' && el.points && el.points.length > 1) {
        const thick = el.strokeWidth ?? 2;
        const strokeCol = hexToRgb(el.strokeColor || el.color);
        for (let k = 1; k < el.points.length; k++) {
          page.drawLine({
            start: { x: el.points[k - 1].x * pW, y: pH - el.points[k - 1].y * pH },
            end: { x: el.points[k].x * pW, y: pH - el.points[k].y * pH },
            thickness: thick,
            color: strokeCol,
            opacity: op,
          });
        }
      } else if (el.kind === 'image') {
        try {
          const prepared = await prepareImageBytesForPdf(el);
          if (!prepared) continue;
          const embedded = prepared.isPng
            ? await outDoc.embedPng(prepared.bytes)
            : await outDoc.embedJpg(prepared.bytes);
          page.drawImage(embedded, {
            x: xPt,
            y: yPt,
            width: wPt,
            height: hPt,
            opacity: op,
            rotate: rot,
          });
        } catch {
          // skip unreadable image safely
        }
      } else if (el.kind === 'table' && el.table) {
        const tbl = el.table;
        // White backing when editing a detected table over original PDF
        if (el.source === 'native' && el.original) {
          page.drawRectangle({
            x: el.original.x * pW - 1,
            y: pH - el.original.y * pH - el.original.h * pH - 1,
            width: el.original.w * pW + 2,
            height: el.original.h * pH + 2,
            color: rgb(1, 1, 1),
          });
        }
        const bCol = hexToRgb(tbl.borderColor || '#64748b');
        const bWidth = Math.max(0.5, tbl.borderWidth || 0.8);
        let curTop = pH - yTopPt;
        for (let r = 0; r < tbl.rows; r++) {
          const rh = (tbl.rowHeights[r] ?? 1 / tbl.rows) * hPt;
          const rowY = curTop - rh;
          let curX = xPt;
          for (let c = 0; c < tbl.cols; c++) {
            const cw = (tbl.colWidths[c] ?? 1 / tbl.cols) * wPt;
            const cell = tbl.cells[r]?.[c] ?? {
              text: '',
              color: '#0f172a',
              bgColor: 'transparent',
              fontSize: 9.5,
            };
            const hasBg = Boolean(cell.bgColor && cell.bgColor !== 'transparent');
            page.drawRectangle({
              x: curX,
              y: rowY,
              width: cw,
              height: rh,
              color: hasBg ? hexToRgb(cell.bgColor) : undefined,
              borderColor: bCol,
              borderWidth: bWidth,
              opacity: op,
            });
            const fnt = pickFont('Helvetica', cell.bold);
            const fSize = Math.max(6, Math.min(20, cell.fontSize || 9.5));
            const lines = wrapTextLines(cell.text || '', fnt, fSize, Math.max(8, cw - 8));
            let ly = curTop - fSize - 4;
            for (const line of lines) {
              if (ly < rowY + 2) break;
              const tw = fnt.widthOfTextAtSize(line, fSize);
              let lx = curX + 4;
              if (cell.align === 'center') lx = curX + Math.max(2, (cw - tw) / 2);
              else if (cell.align === 'right') lx = curX + Math.max(2, cw - tw - 4);
              page.drawText(line, {
                x: lx,
                y: ly,
                size: fSize,
                font: fnt,
                color: hexToRgb(cell.color || '#0f172a'),
                opacity: op,
              });
              ly -= fSize * 1.15;
            }
            curX += cw;
          }
          curTop = rowY;
        }
      }
    }
  }

  const outBytes = await outDoc.save({ useObjectStreams: true });
  return {
    blob: new Blob([outBytes.slice().buffer as ArrayBuffer], { type: 'application/pdf' }),
    stats,
  };
}

export async function extractSelectedPagesPdf(
  sources: Record<string, Uint8Array>,
  pages: EditorPage[],
  selectedIndices: number[],
  elements: EditorElement[]
): Promise<Blob> {
  const subset = selectedIndices.map((idx) => pages[idx]).filter(Boolean);
  const { blob } = await buildEditedPdf(sources, subset, elements);
  return blob;
}
