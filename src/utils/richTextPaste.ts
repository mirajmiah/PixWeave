import { EditorFontFamily, RichParagraph, RichTextSpan, TextAlign } from '../types/pdfEditor';

function parseCssColorToHex(raw: string): string | undefined {
  const s = (raw || '').trim().toLowerCase();
  if (!s || s === 'inherit' || s === 'initial' || s === 'transparent') return undefined;
  if (/^#[0-9a-f]{6}$/.test(s)) return s;
  if (/^#[0-9a-f]{3}$/.test(s)) {
    return `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`;
  }
  const rgbMatch = s.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
  if (rgbMatch) {
    const toH = (v: string) => Math.min(255, Math.max(0, parseInt(v, 10))).toString(16).padStart(2, '0');
    return `#${toH(rgbMatch[1])}${toH(rgbMatch[2])}${toH(rgbMatch[3])}`;
  }
  const named: Record<string, string> = {
    black: '#000000',
    white: '#ffffff',
    red: '#dc2626',
    blue: '#1d4ed8',
    green: '#16a34a',
    gray: '#475569',
    grey: '#475569',
    navy: '#1e3a8a',
    purple: '#7c3aed',
    orange: '#ea580c',
  };
  return named[s];
}

function parseFontFamily(raw: string): EditorFontFamily | undefined {
  const f = (raw || '').toLowerCase();
  if (!f) return undefined;
  if (/courier|mono|consolas|menlo|monaco|fira\s*code|source\s*code/.test(f)) return 'Courier';
  if (/times|georgia|garamond|cambria|palatino|serif/.test(f) && !/sans-serif/.test(f)) return 'TimesRoman';
  if (/arial|helvetica|calibri|aptos|inter|roboto|verdana|tahoma|sans/.test(f)) return 'Helvetica';
  return undefined;
}

function parseFontSizePt(raw: string): number | undefined {
  const s = (raw || '').trim().toLowerCase();
  const ptMatch = s.match(/^([\d.]+)\s*pt$/);
  if (ptMatch) return Math.max(6, Math.min(72, Math.round(parseFloat(ptMatch[1]) * 10) / 10));
  const pxMatch = s.match(/^([\d.]+)\s*px$/);
  if (pxMatch) return Math.max(6, Math.min(72, Math.round(parseFloat(pxMatch[1]) * 0.75 * 10) / 10));
  const emMatch = s.match(/^([\d.]+)\s*r?em$/);
  if (emMatch) return Math.max(6, Math.min(72, Math.round(parseFloat(emMatch[1]) * 12 * 10) / 10));
  return undefined;
}

function parseAlign(raw: string): TextAlign | undefined {
  const s = (raw || '').trim().toLowerCase();
  if (s === 'center' || s === 'right' || s === 'left') return s;
  return undefined;
}

function isNearWhiteOnDarkBg(hex: string | undefined): boolean {
  if (!hex) return false;
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return false;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return r >= 235 && g >= 235 && b >= 235;
}

interface InheritedStyle {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  color?: string;
  fontSize?: number;
  fontFamily?: EditorFontFamily;
  align?: TextAlign;
}

/**
 * Safely parses clipboard HTML (from Word, Google Docs, ChatGPT, websites, etc.)
 * into structured RichParagraph[] preserving bold, italic, underline, colors,
 * headings, lists, font family, font size, alignment, and blank lines — with zero XSS risk.
 */
export function parseClipboardHtmlToRichParagraphs(
  html: string,
  baseStyle: { color: string; fontSize: number; fontFamily: EditorFontFamily }
): { paragraphs: RichParagraph[]; plainText: string } | null {
  if (!html || typeof DOMParser === 'undefined') return null;

  const doc = new DOMParser().parseFromString(html, 'text/html');
  // Strip unsafe tags entirely
  doc.querySelectorAll('script,style,meta,link,iframe,object,embed,svg,noscript').forEach((n) => n.remove());

  const paragraphs: RichParagraph[] = [];
  let currentSpans: RichTextSpan[] = [];
  let currentAlign: TextAlign | undefined;
  let currentListPrefix: string | undefined;
  let currentIndentPt = 0;

  const flushParagraph = (spaceAfterPt = 4, forceEmpty = false) => {
    const cleanedSpans = currentSpans.filter((s) => s.text.length > 0);
    const hasText = cleanedSpans.some((s) => s.text.trim().length > 0);
    if (hasText || forceEmpty) {
      paragraphs.push({
        spans: hasText ? cleanedSpans : [{ text: '' }],
        align: currentAlign,
        spaceAfterPt,
        listPrefix: hasText ? currentListPrefix : undefined,
        indentPt: hasText ? currentIndentPt : 0,
      });
    }
    currentSpans = [];
    currentAlign = undefined;
    currentListPrefix = undefined;
    currentIndentPt = 0;
  };

  const pushText = (text: string, style: InheritedStyle) => {
    if (!text) return;
    // Normalize runs of HTML whitespace while preserving intentional spaces/tabs
    const normalized = text.replace(/\r\n/g, '\n').replace(/\u00a0/g, ' ');
    const last = currentSpans[currentSpans.length - 1];
    const resolvedColor = isNearWhiteOnDarkBg(style.color) ? baseStyle.color : style.color;

    if (
      last &&
      last.bold === style.bold &&
      last.italic === style.italic &&
      last.underline === style.underline &&
      last.color === resolvedColor &&
      last.fontSize === style.fontSize &&
      last.fontFamily === style.fontFamily
    ) {
      last.text += normalized;
      return;
    }

    currentSpans.push({
      text: normalized,
      bold: style.bold,
      italic: style.italic,
      underline: style.underline,
      color: resolvedColor,
      fontSize: style.fontSize,
      fontFamily: style.fontFamily,
    });
  };

  const walk = (node: Node, style: InheritedStyle, listState?: { ordered: boolean; index: number; depth: number }) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const val = node.textContent || '';
      if (val.replace(/\s+/g, '') === '' && currentSpans.length === 0) return;
      pushText(val.replace(/[\r\n\t]+/g, ' '), style);
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;

    const el = node as HTMLElement;
    const tag = el.tagName.toLowerCase();

    if (tag === 'br') {
      flushParagraph(1, true);
      return;
    }

    // Derive inherited inline style safely from tag + inline style
    const next: InheritedStyle = { ...style };
    const st = el.style;

    if (tag === 'b' || tag === 'strong') next.bold = true;
    if (tag === 'i' || tag === 'em') next.italic = true;
    if (tag === 'u') next.underline = true;
    if (tag === 'code' || tag === 'pre') next.fontFamily = 'Courier';

    if (tag === 'h1') {
      next.bold = true;
      next.fontSize = Math.round(baseStyle.fontSize * 1.6);
    } else if (tag === 'h2') {
      next.bold = true;
      next.fontSize = Math.round(baseStyle.fontSize * 1.38);
    } else if (tag === 'h3') {
      next.bold = true;
      next.fontSize = Math.round(baseStyle.fontSize * 1.2);
    } else if (tag === 'h4' || tag === 'h5' || tag === 'h6') {
      next.bold = true;
      next.fontSize = Math.round(baseStyle.fontSize * 1.08);
    }

    if (st) {
      if (st.fontWeight && (/bold|[6-9]00/.test(st.fontWeight))) next.bold = true;
      if (st.fontStyle === 'italic' || st.fontStyle === 'oblique') next.italic = true;
      if (st.textDecoration && st.textDecoration.includes('underline')) next.underline = true;
      const col = parseCssColorToHex(st.color);
      if (col) next.color = col;
      const fam = parseFontFamily(st.fontFamily);
      if (fam) next.fontFamily = fam;
      const sz = parseFontSizePt(st.fontSize);
      if (sz) next.fontSize = sz;
      const al = parseAlign(st.textAlign);
      if (al) next.align = al;
    }

    if (tag === 'font') {
      const fColor = el.getAttribute('color');
      if (fColor) {
        const col = parseCssColorToHex(fColor);
        if (col) next.color = col;
      }
      const fFace = el.getAttribute('face');
      if (fFace) {
        const fam = parseFontFamily(fFace);
        if (fam) next.fontFamily = fam;
      }
    }

    const isBlock =
      tag === 'p' ||
      tag === 'div' ||
      tag === 'li' ||
      tag === 'tr' ||
      tag === 'blockquote' ||
      /^h[1-6]$/.test(tag);

    if (tag === 'ul' || tag === 'ol') {
      flushParagraph(4);
      const depth = listState ? listState.depth + 1 : 0;
      const ordered = tag === 'ol';
      let counter = 1;
      for (const child of Array.from(el.childNodes)) {
        if (child.nodeType === Node.ELEMENT_NODE && (child as HTMLElement).tagName.toLowerCase() === 'li') {
          walk(child, next, { ordered, index: counter++, depth });
        } else {
          walk(child, next, { ordered, index: counter, depth });
        }
      }
      flushParagraph(5);
      return;
    }

    if (isBlock) {
      flushParagraph(tag === 'div' ? 2 : 5);
      currentAlign = next.align;
      if (tag === 'li' && listState) {
        currentListPrefix = listState.ordered ? `${listState.index}. ` : '• ';
        currentIndentPt = 12 + listState.depth * 12;
      } else if (tag === 'blockquote') {
        currentIndentPt = 14;
      }
      if (tag === 'pre') {
        // Preserve raw newlines inside <pre>
        const preLines = (el.textContent || '').split(/\r?\n/);
        preLines.forEach((pl, i) => {
          pushText(pl, next);
          if (i < preLines.length - 1) flushParagraph(1, true);
        });
        flushParagraph(5);
        return;
      }
      for (const child of Array.from(el.childNodes)) {
        walk(child, next, listState);
      }
      flushParagraph(/^h[1-6]$/.test(tag) ? 6 : tag === 'li' ? 2 : 5);
      return;
    }

    for (const child of Array.from(el.childNodes)) {
      walk(child, next, listState);
    }
  };

  walk(doc.body, {});
  flushParagraph(0);

  if (paragraphs.length === 0) return null;

  const plainText = paragraphs
    .map((p) => `${p.listPrefix ?? ''}${p.spans.map((s) => s.text).join('')}`)
    .join('\n')
    .trimEnd();

  if (!plainText.trim()) return null;

  return { paragraphs, plainText };
}
