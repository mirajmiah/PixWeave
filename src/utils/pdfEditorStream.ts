import {
  PDFArray,
  PDFContext,
  PDFDict,
  PDFName,
  PDFNumber,
  PDFPage,
  PDFRawStream,
  PDFRef,
  decodePDFRawStream,
} from 'pdf-lib';
import type { EditorElement } from '../types/pdfEditor';

/**
 * Pure TypeScript PDF content-stream parser & surgical editor.
 * Supports real removal of image XObject `/ImX Do` calls, native text `Tj`/`TJ`
 * drawing operators, and matching vector path sequences without painting white boxes.
 */

interface Token {
  type: 'num' | 'str' | 'hex' | 'name' | 'array' | 'dict' | 'word';
  raw: string;
  value?: string;
  num?: number;
  items?: Token[];
}

interface Operation {
  operands: Token[];
  op: string;
}

function isWhitespace(ch: string): boolean {
  return ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n' || ch === '\f' || ch === '\0';
}

function isDelimiter(ch: string): boolean {
  return (
    ch === '(' ||
    ch === ')' ||
    ch === '<' ||
    ch === '>' ||
    ch === '[' ||
    ch === ']' ||
    ch === '{' ||
    ch === '}' ||
    ch === '/' ||
    ch === '%'
  );
}

function decodePdfLiteralString(raw: string): string {
  // raw includes surrounding ( )
  let out = '';
  let i = 1;
  const end = raw.length - 1;
  while (i < end) {
    const ch = raw[i];
    if (ch === '\\' && i + 1 < end) {
      const next = raw[i + 1];
      if (next >= '0' && next <= '7') {
        let oct = next;
        i += 2;
        if (i < end && raw[i] >= '0' && raw[i] <= '7') {
          oct += raw[i++];
        }
        if (i < end && raw[i] >= '0' && raw[i] <= '7') {
          oct += raw[i++];
        }
        out += String.fromCharCode(parseInt(oct, 8));
        continue;
      }
      i += 2;
      if (next === 'n') out += '\n';
      else if (next === 'r') out += '\r';
      else if (next === 't') out += '\t';
      else if (next === 'b') out += '\b';
      else if (next === 'f') out += '\f';
      else if (next === '\r') {
        if (i < end && raw[i] === '\n') i++;
      } else if (next === '\n') {
        // escaped newline = line continuation
      } else out += next;
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

function decodePdfHexString(raw: string): string {
  const inner = raw.slice(1, -1).replace(/\s+/g, '');
  const padded = inner.length % 2 === 1 ? `${inner}0` : inner;
  let out = '';
  if (padded.startsWith('FEFF') || padded.startsWith('feff')) {
    for (let i = 4; i + 3 < padded.length; i += 4) {
      out += String.fromCharCode(parseInt(padded.slice(i, i + 4), 16));
    }
    return out;
  }
  for (let i = 0; i + 1 < padded.length; i += 2) {
    const byte = parseInt(padded.slice(i, i + 2), 16);
    if (byte > 0) out += String.fromCharCode(byte);
  }
  return out;
}

function tokenize(src: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  const len = src.length;

  const readToken = (): Token | null => {
    while (i < len) {
      const c = src[i];
      if (isWhitespace(c)) {
        i++;
        continue;
      }
      if (c === '%') {
        while (i < len && src[i] !== '\n' && src[i] !== '\r') i++;
        continue;
      }
      break;
    }
    if (i >= len) return null;
    const ch = src[i];

    // Literal string (...)
    if (ch === '(') {
      const start = i++;
      let depth = 1;
      while (i < len && depth > 0) {
        const c = src[i];
        if (c === '\\') {
          i += 2;
          continue;
        }
        if (c === '(') depth++;
        else if (c === ')') depth--;
        i++;
      }
      const raw = src.slice(start, i);
      return { type: 'str', raw, value: decodePdfLiteralString(raw) };
    }

    // Dict <<...>> or hex string <...>
    if (ch === '<') {
      if (src[i + 1] === '<') {
        const start = i;
        i += 2;
        let depth = 1;
        while (i < len && depth > 0) {
          if (src[i] === '(') {
            i++;
            let sd = 1;
            while (i < len && sd > 0) {
              if (src[i] === '\\') i += 2;
              else {
                if (src[i] === '(') sd++;
                else if (src[i] === ')') sd--;
                i++;
              }
            }
            continue;
          }
          if (src[i] === '<' && src[i + 1] === '<') {
            depth++;
            i += 2;
            continue;
          }
          if (src[i] === '>' && src[i + 1] === '>') {
            depth--;
            i += 2;
            continue;
          }
          i++;
        }
        return { type: 'dict', raw: src.slice(start, i) };
      }
      const start = i++;
      while (i < len && src[i] !== '>') i++;
      if (i < len) i++;
      const raw = src.slice(start, i);
      return { type: 'hex', raw, value: decodePdfHexString(raw) };
    }

    // Array [...]
    if (ch === '[') {
      const start = i++;
      const items: Token[] = [];
      while (i < len) {
        while (i < len && isWhitespace(src[i])) i++;
        if (i >= len || src[i] === ']') {
          i++;
          break;
        }
        const sub = readToken();
        if (sub) items.push(sub);
      }
      return { type: 'array', raw: src.slice(start, i), items };
    }

    // Name /Foo
    if (ch === '/') {
      const start = i++;
      while (i < len && !isWhitespace(src[i]) && !isDelimiter(src[i])) i++;
      const raw = src.slice(start, i);
      return { type: 'name', raw, value: raw.slice(1) };
    }

    // Regular word or number
    const start = i;
    while (i < len && !isWhitespace(src[i]) && !isDelimiter(src[i])) i++;
    const raw = src.slice(start, i);
    if (!raw) {
      i++;
      return null;
    }
    if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(raw)) {
      return { type: 'num', raw, num: parseFloat(raw) };
    }
    return { type: 'word', raw };
  };

  while (i < len) {
    const tok = readToken();
    if (tok) tokens.push(tok);
  }
  return tokens;
}

function parseOperations(src: string): Operation[] | null {
  // Bail out if inline binary image data (BI ... ID ... EI) is present to avoid corrupting binary bytes
  if (/(^|[\s\r\n])BI([\s\r\n])/.test(src) && /([\s\r\n])ID([\s\r\n])/.test(src)) {
    return null;
  }
  const tokens = tokenize(src);
  const ops: Operation[] = [];
  let operands: Token[] = [];
  for (const tok of tokens) {
    if (tok.type === 'word') {
      ops.push({ operands, op: tok.raw });
      operands = [];
    } else {
      operands.push(tok);
    }
  }
  return ops;
}

function serializeOperations(ops: Operation[]): string {
  const lines: string[] = [];
  for (const o of ops) {
    if (o.operands.length === 0) {
      lines.push(o.op);
    } else {
      lines.push(`${o.operands.map((t) => t.raw).join(' ')} ${o.op}`);
    }
  }
  return lines.join('\n');
}

function multiplyMat(m1: number[], m2: number[]): number[] {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

function applyMat(m: number[], x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

function extractTextFromOperand(
  tok: Token | undefined,
  toUnicodeMap?: Map<number, string>
): string {
  if (!tok) return '';
  if (tok.type === 'str') return tok.value ?? '';
  if (tok.type === 'hex') return decodeHexWithCMap(tok.raw, toUnicodeMap);
  if (tok.type === 'array' && tok.items) {
    let out = '';
    for (const item of tok.items) {
      if (item.type === 'str') out += item.value ?? '';
      else if (item.type === 'hex') out += decodeHexWithCMap(item.raw, toUnicodeMap);
      else if (item.type === 'num' && (item.num ?? 0) < -180) out += ' ';
    }
    return out;
  }
  return '';
}

function hexPairToUnicode(hexStr: string): string {
  let out = '';
  for (let i = 0; i + 3 < hexStr.length; i += 4) {
    const code = parseInt(hexStr.slice(i, i + 4), 16);
    if (Number.isFinite(code)) out += String.fromCharCode(code);
  }
  if (!out && hexStr.length === 2) {
    const code = parseInt(hexStr, 16);
    if (Number.isFinite(code)) out += String.fromCharCode(code);
  }
  return out;
}

function decodeHexWithCMap(raw: string, cmap?: Map<number, string>): string {
  if (!cmap || cmap.size === 0) return decodePdfHexString(raw);
  const inner = raw.slice(1, -1).replace(/\s+/g, '');
  if (inner.length === 0) return '';
  // Try 2-byte CID glyph IDs first (standard Identity-H / Word / Chrome PDFs)
  if (inner.length % 4 === 0) {
    let out = '';
    let hits = 0;
    for (let i = 0; i < inner.length; i += 4) {
      const code = parseInt(inner.slice(i, i + 4), 16);
      const mapped = cmap.get(code);
      if (mapped !== undefined) {
        out += mapped;
        hits++;
      }
    }
    if (hits > 0) return out;
  }
  // Fallback 1-byte glyph codes
  let out = '';
  let hits = 0;
  for (let i = 0; i + 1 < inner.length; i += 2) {
    const code = parseInt(inner.slice(i, i + 2), 16);
    const mapped = cmap.get(code);
    if (mapped !== undefined) {
      out += mapped;
      hits++;
    }
  }
  return hits > 0 ? out : decodePdfHexString(raw);
}

function parseToUnicodeCMap(cmapText: string): Map<number, string> {
  const map = new Map<number, string>();

  // beginbfchar ... endbfchar
  const charBlockRe = /beginbfchar([\s\S]*?)endbfchar/g;
  let m: RegExpExecArray | null;
  while ((m = charBlockRe.exec(cmapText)) !== null) {
    const pairRe = /<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g;
    let p: RegExpExecArray | null;
    while ((p = pairRe.exec(m[1])) !== null) {
      const srcCode = parseInt(p[1], 16);
      map.set(srcCode, hexPairToUnicode(p[2]));
    }
  }

  // beginbfrange ... endbfrange
  const rangeBlockRe = /beginbfrange([\s\S]*?)endbfrange/g;
  while ((m = rangeBlockRe.exec(cmapText)) !== null) {
    const lineRe = /<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*(?:<([0-9A-Fa-f]+)>|\[([^\]]+)\])/g;
    let r: RegExpExecArray | null;
    while ((r = lineRe.exec(m[1])) !== null) {
      const start = parseInt(r[1], 16);
      const end = parseInt(r[2], 16);
      if (end - start > 5000) continue;
      if (r[3]) {
        const dstStart = parseInt(r[3], 16);
        for (let code = start; code <= end; code++) {
          map.set(code, String.fromCharCode(dstStart + (code - start)));
        }
      } else if (r[4]) {
        const items = [...r[4].matchAll(/<([0-9A-Fa-f]+)>/g)];
        for (let idx = 0; idx < items.length && start + idx <= end; idx++) {
          map.set(start + idx, hexPairToUnicode(items[idx][1]));
        }
      }
    }
  }

  return map;
}

function getFontToUnicodeMaps(page: PDFPage, context: PDFContext): Map<string, Map<number, string>> {
  const result = new Map<string, Map<number, string>>();
  const res = page.node.Resources();
  if (!res) return result;
  const fontEntry = res.get(PDFName.of('Font'));
  if (!fontEntry) return result;
  const fontDict = fontEntry instanceof PDFRef ? context.lookup(fontEntry) : fontEntry;
  if (!(fontDict instanceof PDFDict)) return result;

  for (const [k, v] of fontDict.entries()) {
    const fObj = v instanceof PDFRef ? context.lookup(v) : v;
    if (!(fObj instanceof PDFDict)) continue;
    const toUni = fObj.get(PDFName.of('ToUnicode'));
    if (!toUni) continue;
    const stream = toUni instanceof PDFRef ? context.lookup(toUni) : toUni;
    if (!(stream instanceof PDFRawStream)) continue;
    try {
      const text = bytesToLatin1(decodePDFRawStream(stream).decode());
      const parsed = parseToUnicodeCMap(text);
      if (parsed.size > 0) result.set(k.decodeText(), parsed);
    } catch {
      // skip unreadable CMap
    }
  }
  return result;
}

function normalizeForMatch(s: string): string {
  return s.replace(/\s+/g, '').replace(/[^\x20-\x7E]/g, '').toLowerCase();
}

function bytesToLatin1(bytes: Uint8Array): string {
  const CHUNK = 0x8000;
  let out = '';
  for (let i = 0; i < bytes.length; i += CHUNK) {
    out += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return out;
}

function latin1ToBytes(str: string): Uint8Array {
  const out = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) {
    out[i] = str.charCodeAt(i) & 0xff;
  }
  return out;
}

async function compressDeflate(bytes: Uint8Array): Promise<{ data: Uint8Array; compressed: boolean }> {
  if (typeof CompressionStream === 'undefined') {
    return { data: bytes, compressed: false };
  }
  try {
    const cs = new CompressionStream('deflate');
    const writer = cs.writable.getWriter();
    await writer.write(bytes.slice().buffer as ArrayBuffer);
    await writer.close();
    const buf = await new Response(cs.readable).arrayBuffer();
    return { data: new Uint8Array(buf), compressed: true };
  } catch {
    return { data: bytes, compressed: false };
  }
}

function getDecodedPageContent(page: PDFPage, context: PDFContext): string | null {
  const contents = page.node.get(PDFName.of('Contents'));
  if (!contents) return null;
  const parts: string[] = [];

  const readOne = (refOrObj: unknown): boolean => {
    const resolved = refOrObj instanceof PDFRef ? context.lookup(refOrObj) : refOrObj;
    if (!(resolved instanceof PDFRawStream)) return false;
    try {
      const decoded = decodePDFRawStream(resolved).decode();
      parts.push(bytesToLatin1(decoded));
      return true;
    } catch {
      return false;
    }
  };

  const top = contents instanceof PDFRef ? context.lookup(contents) : contents;
  if (top instanceof PDFArray) {
    for (let i = 0; i < top.size(); i++) {
      if (!readOne(top.get(i))) return null;
    }
  } else {
    if (!readOne(top)) return null;
  }

  return parts.join('\n');
}

function getPageImageXObjectNames(page: PDFPage, context: PDFContext): string[] {
  const res = page.node.Resources();
  if (!res) return [];
  const xObjEntry = res.get(PDFName.of('XObject'));
  if (!xObjEntry) return [];
  const xObjDict = xObjEntry instanceof PDFRef ? context.lookup(xObjEntry) : xObjEntry;
  if (!(xObjDict instanceof PDFDict)) return [];
  const names: string[] = [];
  for (const [k, v] of xObjDict.entries()) {
    const resolved = v instanceof PDFRef ? context.lookup(v) : v;
    if (resolved instanceof PDFRawStream) {
      const subtype = resolved.dict.get(PDFName.of('Subtype'));
      if (subtype instanceof PDFName && subtype.decodeText() === 'Image') {
        names.push(k.decodeText());
      }
    }
  }
  return names;
}

export interface StreamEditReport {
  removedTextIds: Set<string>;
  removedImageIds: Set<string>;
  removedShapeIds: Set<string>;
}

/**
 * Surgically modifies a PDF page's native content stream to genuinely remove
 * modified/deleted text operators, replaced/deleted image XObjects, and edited
 * vector shapes. Unmatched elements remain in the stream and are reported so
 * the exporter can fall back safely without corrupting the document.
 */
export async function applyContentStreamEdits(
  page: PDFPage,
  context: PDFContext,
  targets: {
    textsToRemove: EditorElement[];
    imagesToRemove: EditorElement[];
    shapesToRemove: EditorElement[];
  }
): Promise<StreamEditReport> {
  const report: StreamEditReport = {
    removedTextIds: new Set(),
    removedImageIds: new Set(),
    removedShapeIds: new Set(),
  };

  if (
    targets.textsToRemove.length === 0 &&
    targets.imagesToRemove.length === 0 &&
    targets.shapesToRemove.length === 0
  ) {
    return report;
  }

  const rawContent = getDecodedPageContent(page, context);
  if (!rawContent) return report;

  const ops = parseOperations(rawContent);
  if (!ops || ops.length === 0) return report;

  const imageXObjNames = new Set(getPageImageXObjectNames(page, context));
  const fontCMaps = getFontToUnicodeMaps(page, context);
  const removeIndices = new Set<number>();

  // Graphics state tracking pass
  let ctm: number[] = [1, 0, 0, 1, 0, 0];
  const ctmStack: number[][] = [];
  let inText = false;
  let curFont = '';
  let tm: number[] = [1, 0, 0, 1, 0, 0];
  let tlm: number[] = [1, 0, 0, 1, 0, 0];
  let leading = 0;

  interface TextOpInfo {
    opIdx: number;
    text: string;
    norm: string;
    tx: number;
    ty: number;
  }

  interface ImageOpInfo {
    opIdx: number;
    name: string;
    minX: number;
    minY: number;
    maxX: number;
    maxY: number;
  }

  interface ShapeOpInfo {
    startIdx: number;
    endIdx: number;
    paintOp: string;
    minX: number;
    minY: number;
    maxX: number;
    maxY: number;
  }

  const textOps: TextOpInfo[] = [];
  const imageOps: ImageOpInfo[] = [];
  const shapeOps: ShapeOpInfo[] = [];

  let pathStartIdx = -1;
  let pathPoints: [number, number][] = [];

  const resetPath = () => {
    pathStartIdx = -1;
    pathPoints = [];
  };

  for (let i = 0; i < ops.length; i++) {
    const { op, operands } = ops[i];

    if (op === 'q') {
      ctmStack.push([...ctm]);
      continue;
    }
    if (op === 'Q') {
      const prev = ctmStack.pop();
      if (prev) ctm = prev;
      continue;
    }
    if (op === 'cm' && operands.length >= 6) {
      const m = operands.slice(-6).map((t) => t.num ?? 0);
      ctm = multiplyMat(ctm, m);
      continue;
    }

    // Text tracking
    if (op === 'BT') {
      inText = true;
      tm = [1, 0, 0, 1, 0, 0];
      tlm = [1, 0, 0, 1, 0, 0];
      continue;
    }
    if (op === 'ET') {
      inText = false;
      continue;
    }
    if (inText) {
      if (op === 'Tf' && operands.length >= 1 && operands[0].type === 'name') {
        curFont = operands[0].value ?? '';
        continue;
      }
      if (op === 'TL' && operands.length >= 1) {
        leading = operands[0].num ?? 0;
        continue;
      }
      if (op === 'Tm' && operands.length >= 6) {
        tm = operands.slice(-6).map((t) => t.num ?? 0);
        tlm = [...tm];
        continue;
      }
      if ((op === 'Td' || op === 'TD') && operands.length >= 2) {
        const tx = operands[0].num ?? 0;
        const ty = operands[1].num ?? 0;
        if (op === 'TD') leading = -ty;
        tlm = multiplyMat(tlm, [1, 0, 0, 1, tx, ty]);
        tm = [...tlm];
        continue;
      }
      if (op === 'T*') {
        tlm = multiplyMat(tlm, [1, 0, 0, 1, 0, -leading]);
        tm = [...tlm];
        continue;
      }
      if (op === 'Tj' || op === 'TJ' || op === "'" || op === '"') {
        if (op === "'") {
          tlm = multiplyMat(tlm, [1, 0, 0, 1, 0, -leading]);
          tm = [...tlm];
        } else if (op === '"' && operands.length >= 3) {
          tlm = multiplyMat(tlm, [1, 0, 0, 1, 0, -leading]);
          tm = [...tlm];
        }
        const textTok = op === '"' ? operands[2] : operands[0];
        const txt = extractTextFromOperand(textTok, fontCMaps.get(curFont));
        const fullMat = multiplyMat(ctm, tm);
        if (txt.trim().length > 0) {
          textOps.push({
            opIdx: i,
            text: txt,
            norm: normalizeForMatch(txt),
            tx: fullMat[4],
            ty: fullMat[5],
          });
        }
        continue;
      }
    }

    // Image XObject Do
    if (op === 'Do' && operands.length >= 1 && operands[0].type === 'name') {
      const name = operands[0].value ?? '';
      if (imageXObjNames.has(name)) {
        const p0 = applyMat(ctm, 0, 0);
        const p1 = applyMat(ctm, 1, 0);
        const p2 = applyMat(ctm, 1, 1);
        const p3 = applyMat(ctm, 0, 1);
        imageOps.push({
          opIdx: i,
          name,
          minX: Math.min(p0[0], p1[0], p2[0], p3[0]),
          minY: Math.min(p0[1], p1[1], p2[1], p3[1]),
          maxX: Math.max(p0[0], p1[0], p2[0], p3[0]),
          maxY: Math.max(p0[1], p1[1], p2[1], p3[1]),
        });
      }
      continue;
    }

    // Path tracking for vector shapes
    if (op === 'm' && operands.length >= 2) {
      if (pathStartIdx < 0) pathStartIdx = i;
      pathPoints.push(applyMat(ctm, operands[0].num ?? 0, operands[1].num ?? 0));
      continue;
    }
    if (op === 'l' && operands.length >= 2) {
      if (pathStartIdx < 0) pathStartIdx = i;
      pathPoints.push(applyMat(ctm, operands[0].num ?? 0, operands[1].num ?? 0));
      continue;
    }
    if (op === 'c' && operands.length >= 6) {
      if (pathStartIdx < 0) pathStartIdx = i;
      pathPoints.push(applyMat(ctm, operands[0].num ?? 0, operands[1].num ?? 0));
      pathPoints.push(applyMat(ctm, operands[2].num ?? 0, operands[3].num ?? 0));
      pathPoints.push(applyMat(ctm, operands[4].num ?? 0, operands[5].num ?? 0));
      continue;
    }
    if (op === 're' && operands.length >= 4) {
      if (pathStartIdx < 0) pathStartIdx = i;
      const rx = operands[0].num ?? 0;
      const ry = operands[1].num ?? 0;
      const rw = operands[2].num ?? 0;
      const rh = operands[3].num ?? 0;
      pathPoints.push(applyMat(ctm, rx, ry));
      pathPoints.push(applyMat(ctm, rx + rw, ry));
      pathPoints.push(applyMat(ctm, rx + rw, ry + rh));
      pathPoints.push(applyMat(ctm, rx, ry + rh));
      continue;
    }
    if (op === 'h') continue;
    if (op === 'W' || op === 'W*' || op === 'n') {
      resetPath();
      continue;
    }
    if (
      op === 'S' ||
      op === 's' ||
      op === 'f' ||
      op === 'F' ||
      op === 'f*' ||
      op === 'B' ||
      op === 'B*' ||
      op === 'b' ||
      op === 'b*'
    ) {
      if (pathStartIdx >= 0 && pathPoints.length >= 2) {
        const xs = pathPoints.map((p) => p[0]);
        const ys = pathPoints.map((p) => p[1]);
        shapeOps.push({
          startIdx: pathStartIdx,
          endIdx: i,
          paintOp: op,
          minX: Math.min(...xs),
          minY: Math.min(...ys),
          maxX: Math.max(...xs),
          maxY: Math.max(...ys),
        });
      }
      resetPath();
    }
  }

  // 1. Match images to remove (exact bounding-box match in PDF user space)
  const usedImgOps = new Set<number>();
  for (const el of targets.imagesToRemove) {
    const orig = el.original;
    if (!orig) continue;
    const oMinX = orig.pdfX;
    const oMinY = orig.pdfY;
    const oMaxX = orig.pdfX + orig.pdfW;
    const oMaxY = orig.pdfY + orig.pdfH;

    let best: ImageOpInfo | null = null;
    let bestErr = Infinity;
    for (const imgOp of imageOps) {
      if (usedImgOps.has(imgOp.opIdx)) continue;
      if (orig.xObjectName && imgOp.name !== orig.xObjectName) continue;
      const err =
        Math.abs(imgOp.minX - oMinX) +
        Math.abs(imgOp.minY - oMinY) +
        Math.abs(imgOp.maxX - oMaxX) +
        Math.abs(imgOp.maxY - oMaxY);
      if (err < bestErr) {
        bestErr = err;
        best = imgOp;
      }
    }

    if (best && bestErr < 36) {
      usedImgOps.add(best.opIdx);
      removeIndices.add(best.opIdx);
      report.removedImageIds.add(el.id);
    }
  }

  // 2. Match text operators to remove (both single-op exact match & grouped line ops)
  const usedTextOps = new Set<number>();
  for (const el of targets.textsToRemove) {
    const orig = el.original;
    if (!orig || !orig.text) continue;
    const targetNorm = normalizeForMatch(orig.text);
    if (!targetNorm) continue;

    // Candidate text ops whose Y baseline matches the element's baseline closely
    const yTol = Math.max(2.5, Math.min(5, orig.pdfH * 0.35));
    const xTol = Math.max(12, orig.pdfW * 0.35);
    const yMin = orig.pdfY - yTol;
    const yMax = orig.pdfY + yTol;
    const xMin = orig.pdfX - xTol;
    const xMax = orig.pdfX + orig.pdfW + xTol;

    const lineCands = textOps.filter(
      (to) =>
        !usedTextOps.has(to.opIdx) &&
        to.ty >= yMin &&
        to.ty <= yMax &&
        to.tx >= xMin &&
        to.tx <= xMax &&
        to.norm.length > 0
    );

    if (lineCands.length === 0) continue;

    // First try single op exact match
    const exactSingle = lineCands.find((c) => c.norm === targetNorm);
    if (exactSingle) {
      usedTextOps.add(exactSingle.opIdx);
      removeIndices.add(exactSingle.opIdx);
      report.removedTextIds.add(el.id);
      continue;
    }

    // Try matching contiguous ops on the same baseline whose combined text equals target
    const matched = lineCands.filter((c) => targetNorm.includes(c.norm));
    const matchedNorm = matched.map((c) => c.norm).join('');
    if (
      matched.length > 0 &&
      (matchedNorm === targetNorm ||
        (matchedNorm.length >= targetNorm.length * 0.85 &&
          matchedNorm.length <= targetNorm.length * 1.15))
    ) {
      matched.forEach((m) => {
        usedTextOps.add(m.opIdx);
        removeIndices.add(m.opIdx);
      });
      report.removedTextIds.add(el.id);
    }
  }

  // 3. Match vector shapes to remove
  const usedShapeStarts = new Set<number>();
  for (const el of targets.shapesToRemove) {
    const orig = el.original;
    if (!orig) continue;
    const oMinX = orig.pdfX;
    const oMinY = orig.pdfY;
    const oMaxX = orig.pdfX + orig.pdfW;
    const oMaxY = orig.pdfY + orig.pdfH;

    let best: ShapeOpInfo | null = null;
    let bestErr = Infinity;
    for (const sOp of shapeOps) {
      if (usedShapeStarts.has(sOp.startIdx)) continue;
      const err =
        Math.abs(sOp.minX - oMinX) +
        Math.abs(sOp.minY - oMinY) +
        Math.abs(sOp.maxX - oMaxX) +
        Math.abs(sOp.maxY - oMaxY);
      if (err < bestErr) {
        bestErr = err;
        best = sOp;
      }
    }

    if (best && bestErr < 14) {
      usedShapeStarts.add(best.startIdx);
      for (let k = best.startIdx; k <= best.endIdx; k++) {
        removeIndices.add(k);
      }
      report.removedShapeIds.add(el.id);
    }
  }

  if (removeIndices.size === 0) return report;

  // Rebuild stream carefully: preserve BT/ET matrix flow by replacing removed `'`/`"` with `T*`,
  // and removing pure `Tj`/`TJ`/`Do`/shape ops cleanly.
  const newOps: Operation[] = [];
  for (let i = 0; i < ops.length; i++) {
    if (removeIndices.has(i)) {
      const o = ops[i];
      if (o.op === "'" || o.op === '"') {
        newOps.push({ operands: [], op: 'T*' });
      }
      continue;
    }
    newOps.push(ops[i]);
  }

  const rebuiltStr = serializeOperations(newOps);
  const rawBytes = latin1ToBytes(rebuiltStr);
  const { data, compressed } = await compressDeflate(rawBytes);

  const dict = context.obj({});
  dict.set(PDFName.of('Length'), PDFNumber.of(data.length));
  if (compressed) {
    dict.set(PDFName.of('Filter'), PDFName.of('FlateDecode'));
  }
  const newStream = PDFRawStream.of(dict, data);
  const newRef = context.register(newStream);
  page.node.set(PDFName.of('Contents'), newRef);

  return report;
}
