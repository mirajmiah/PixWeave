import type { IncomingMessage, ServerResponse } from 'http';
import { deflateSync, inflateSync } from 'zlib';
import { PDFArray, PDFDocument, PDFName, PDFNumber, PDFRawStream, PDFRef } from 'pdf-lib';
import { initWGhostscript } from '@wasmedia/wghostscript';

type WGsInstance = Awaited<ReturnType<typeof initWGhostscript>>;

interface VercelResponse extends ServerResponse {
  status: (code: number) => VercelResponse;
  json: (data: unknown) => void;
  setHeader: (name: string, value: string | number | readonly string[]) => this;
  send: (body: Buffer | string) => void;
}

const MAX_UPLOAD_BYTES = 4_400_000; // safely below Vercel's 4.5 MB request body limit
const PASSWORD_ERROR = /requires a password|Password did not work|Cannot decrypt/;
const UNREADABLE_INPUT = /Couldn't initialise file/;
const PDF_OPENED = /^Processing pages \d+ through \d+\./m;
const PAGE_LOST = /Couldn't get page info|page not found|Page drawing error occurred|page will be missing/;

// Reuse Ghostscript WASM instance across warm serverless invocations
let gsPromise: Promise<WGsInstance> | null = null;
function getGhostscript(): Promise<WGsInstance> {
  if (!gsPromise) {
    gsPromise = initWGhostscript().catch((err) => {
      gsPromise = null;
      throw err;
    });
  }
  return gsPromise;
}

async function readRawBody(req: IncomingMessage): Promise<Uint8Array> {
  const maybeReq = req as IncomingMessage & { body?: unknown };
  if (maybeReq.body instanceof Buffer) {
    return new Uint8Array(maybeReq.body);
  }
  if (maybeReq.body instanceof Uint8Array) {
    return maybeReq.body;
  }

  return new Promise<Uint8Array>((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer | string) => {
      const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
      total += buf.length;
      if (total > MAX_UPLOAD_BYTES) {
        reject(new Error('PAYLOAD_TOO_LARGE'));
        req.destroy();
        return;
      }
      chunks.push(buf);
    });
    req.on('end', () => resolve(new Uint8Array(Buffer.concat(chunks))));
    req.on('error', reject);
  });
}

function parseQueryParams(urlStr: string | undefined): URLSearchParams {
  if (!urlStr) return new URLSearchParams();
  const qIdx = urlStr.indexOf('?');
  return new URLSearchParams(qIdx >= 0 ? urlStr.slice(qIdx + 1) : '');
}

function checkGsResult(result: { exitCode: number; stdout: string; stderr: string }): void {
  const combined = `${result.stderr}\n${result.stdout}`;
  if (PASSWORD_ERROR.test(combined)) {
    throw new Error('ENCRYPTED_PDF');
  }
  if (result.exitCode !== 0 || UNREADABLE_INPUT.test(combined)) {
    throw new Error(`Ghostscript failed (exit ${result.exitCode}).`);
  }
  if (!PDF_OPENED.test(result.stdout)) {
    throw new Error('INVALID_PDF');
  }
  if (PAGE_LOST.test(combined)) {
    throw new Error('Ghostscript could not process every page cleanly.');
  }
}

interface GsRunOptions {
  preset: 'prepress' | 'printer' | 'ebook' | 'screen';
  dpi?: number | null;
  jpegQ?: number | null;
  downsample: boolean;
  grayscale: boolean;
  removeMetadata: boolean;
}

const META_STRIP_PS = Buffer.from(
  `[ /Title () /Author () /Subject () /Keywords () /Creator () /Producer () /CreationDate () /ModDate () /DOCINFO pdfmark\n`,
  'utf8'
);

async function runGhostscriptPdfwrite(
  gs: WGsInstance,
  inputBytes: Uint8Array,
  opts: GsRunOptions
): Promise<Uint8Array> {
  // Keep Ghostscript's native CompatibilityLevel for each preset so PDF 1.5+/object streams stay enabled
  const args: string[] = [
    '-dNOPAUSE',
    '-dBATCH',
    '-dSAFER',
    '-sDEVICE=pdfwrite',
    `-dPDFSETTINGS=/${opts.preset}`,
    '-dSubsetFonts=true',
    '-dEmbedAllFonts=true',
    '-dCompressFonts=true',
    '-dCompressPages=true',
    '-dUseFlateCompression=true',
    '-dDetectDuplicateImages=true',
    '-dAutoRotatePages=/None',
  ];

  if (opts.downsample && opts.dpi && opts.dpi >= 40 && opts.dpi <= 600) {
    args.push(
      '-dDownsampleColorImages=true',
      `-dColorImageResolution=${opts.dpi}`,
      '-dColorImageDownsampleThreshold=1.0',
      '-dDownsampleGrayImages=true',
      `-dGrayImageResolution=${opts.dpi}`,
      '-dGrayImageDownsampleThreshold=1.0',
      '-dDownsampleMonoImages=true',
      `-dMonoImageResolution=${Math.max(opts.dpi, 150)}`
    );
  } else if (!opts.downsample) {
    args.push(
      '-dDownsampleColorImages=false',
      '-dDownsampleGrayImages=false',
      '-dDownsampleMonoImages=false'
    );
  }

  if (opts.jpegQ && opts.jpegQ >= 10 && opts.jpegQ <= 100) {
    args.push(`-dJPEGQ=${Math.round(opts.jpegQ)}`);
  }

  if (opts.grayscale) {
    args.push(
      '-sColorConversionStrategy=Gray',
      '-dProcessColorModel=/DeviceGray'
    );
  }

  const inputMap = new Map<string, Uint8Array>([['input.pdf', inputBytes]]);
  args.push('-o', 'out.pdf', 'input.pdf');
  if (opts.removeMetadata) {
    inputMap.set('strip_meta.ps', new Uint8Array(META_STRIP_PS));
    args.push('strip_meta.ps');
  }

  const result = await gs.execute(args, inputMap);
  checkGsResult(result);

  const out = result.outputFiles.get('out.pdf');
  if (!out || out.byteLength === 0) {
    throw new Error('Ghostscript produced an empty output.');
  }
  return out;
}

/**
 * Safely compacts a Ghostscript page content stream outside literal (...) strings,
 * hex <...> strings, <<...>> dicts, and % comments:
 * - Strips redundant marked-content tags (/Span ... BDC, BMC, EMC) when removeMetadata is true
 * - Rounds TJ kerning offsets (1/1000 em) to nearest integer (<0.001px diff, restores clean kerning)
 * - Rounds other 3+ decimal floats to 2dp while preserving Tc/Tw/Tz/Tf/w/d/color operators verbatim
 * Skips any stream containing inline images (BI ... ID ... EI).
 */
function compactContentStream(rawBuf: Buffer, stripMarkedContent: boolean): Buffer {
  const raw = rawBuf.toString('latin1');
  if (/\bBI\s/.test(raw) && /\sID\s/.test(raw) && /\sEI\b/.test(raw)) {
    return rawBuf;
  }

  let out = '';
  let i = 0;
  let inArray = 0;

  while (i < raw.length) {
    const ch = raw[i];
    if (ch === '%') {
      const nl = raw.indexOf('\n', i + 1);
      if (nl === -1) break;
      i = nl + 1;
      out += '\n';
      continue;
    }
    if (ch === '(') {
      let j = i + 1;
      let depth = 1;
      while (j < raw.length && depth > 0) {
        if (raw[j] === '\\') {
          j += 2;
          continue;
        }
        if (raw[j] === '(') depth++;
        else if (raw[j] === ')') depth--;
        j++;
      }
      out += raw.slice(i, j);
      i = j;
      continue;
    }
    if (ch === '<') {
      if (raw[i + 1] === '<') {
        const dictEnd = raw.indexOf('>>', i + 2);
        if (dictEnd === -1) {
          out += raw.slice(i);
          break;
        }
        out += raw.slice(i, dictEnd + 2);
        i = dictEnd + 2;
        continue;
      }
      const hexEnd = raw.indexOf('>', i + 1);
      if (hexEnd === -1) {
        out += raw.slice(i);
        break;
      }
      out += raw.slice(i, hexEnd + 1);
      i = hexEnd + 1;
      continue;
    }

    let next = raw.length;
    const np = raw.indexOf('(', i);
    const nh = raw.indexOf('<', i);
    const nc = raw.indexOf('%', i);
    if (np !== -1 && np < next) next = np;
    if (nh !== -1 && nh < next) next = nh;
    if (nc !== -1 && nc < next) next = nc;

    let seg = raw.slice(i, next);
    if (stripMarkedContent) {
      seg = seg
        .replace(/\/(?:Span|P|Artifact|Tag)\s*(?:\/R\d+|<<[^>]*>>)?\s*BDC\s*/g, '')
        .replace(/\bBMC\s*/g, '')
        .replace(/\bEMC\b\s*/g, '');
    }

    seg = seg.replace(/(\[|\]|-?\d+\.\d{2,})/g, (tok, _g, off, str) => {
      if (tok === '[') {
        inArray++;
        return tok;
      }
      if (tok === ']') {
        inArray = Math.max(0, inArray - 1);
        return tok;
      }
      const tail = str.slice(off + tok.length, off + tok.length + 10);
      if (/^\s*(?:Tc|Tw|Tz|Tf|w|d|rg|RG|k|K|g|G|sc|SC|scn|SCN)\b/.test(tail)) return tok;
      const n = Number(tok);
      if (!Number.isFinite(n)) return tok;
      if (inArray > 0) return String(Math.round(n));
      return String(Number(n.toFixed(2)));
    });

    seg = seg.replace(/[ \t]+/g, ' ').replace(/\r?\n+/g, '\n');
    out += seg;
    i = next;
  }

  return Buffer.from(out, 'latin1');
}

/**
 * Post-processes Ghostscript output safely: strips leftover XML metadata/tag trees (if enabled),
 * compacts page content-stream TJ kerning & verbose float noise, re-deflates Flate streams at
 * level 9, and packs indirect objects into PDF 1.5 object streams. Never touches fonts or text.
 */
async function postCompactGhostscriptPdf(
  gsBytes: Uint8Array,
  expectedPages: number,
  removeMetadata: boolean,
  compactStreams: boolean
): Promise<Uint8Array> {
  try {
    const doc = await PDFDocument.load(gsBytes);
    if (removeMetadata) {
      for (const k of ['Metadata', 'StructTreeRoot', 'MarkInfo', 'PieceInfo']) {
        const ref = doc.catalog.get(PDFName.of(k));
        if (ref instanceof PDFRef) doc.context.delete(ref);
        doc.catalog.delete(PDFName.of(k));
      }
      if (doc.context.trailerInfo.Info instanceof PDFRef) {
        doc.context.delete(doc.context.trailerInfo.Info);
        delete doc.context.trailerInfo.Info;
      }
    }

    const pageContentRefs = new Set<PDFRef>();
    for (const page of doc.getPages()) {
      const c = page.node.get(PDFName.of('Contents'));
      if (c instanceof PDFRef) {
        pageContentRefs.add(c);
        const resolved = doc.context.lookup(c);
        if (resolved instanceof PDFArray) {
          for (let j = 0; j < resolved.size(); j++) {
            const it = resolved.get(j);
            if (it instanceof PDFRef) pageContentRefs.add(it);
          }
        }
      } else if (c instanceof PDFArray) {
        for (let j = 0; j < c.size(); j++) {
          const it = c.get(j);
          if (it instanceof PDFRef) pageContentRefs.add(it);
        }
      }
    }

    for (const [ref, obj] of doc.context.enumerateIndirectObjects()) {
      if (!(obj instanceof PDFRawStream)) continue;
      if (obj.dict.get(PDFName.of('Filter')) !== PDFName.of('FlateDecode')) continue;
      if (obj.dict.get(PDFName.of('Subtype')) === PDFName.of('Image')) continue;
      if (obj.dict.has(PDFName.of('DecodeParms'))) continue;
      if (obj.contents.length < 256) continue;

      try {
        const inf = inflateSync(Buffer.from(obj.contents));
        const processed =
          compactStreams && pageContentRefs.has(ref)
            ? compactContentStream(inf, removeMetadata)
            : inf;
        const comp = deflateSync(processed, { level: 9, memLevel: 9 });
        if (comp.length < obj.contents.length) {
          const nd = obj.dict.clone(doc.context);
          nd.set(PDFName.of('Length'), PDFNumber.of(comp.length));
          doc.context.assign(ref, PDFRawStream.of(nd, new Uint8Array(comp)));
        }
      } catch {
        // skip unreadable stream safely
      }
    }

    const out = await doc.save({ useObjectStreams: true });
    const verify = await PDFDocument.load(out);
    if (verify.getPageCount() !== expectedPages) return gsBytes;
    return out.byteLength < gsBytes.byteLength ? out : gsBytes;
  } catch {
    return gsBytes;
  }
}

function sendJson(res: VercelResponse, code: number, payload: unknown): void {
  if (typeof res.status === 'function' && typeof res.json === 'function') {
    res.status(code).json(payload);
    return;
  }
  res.statusCode = code;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(payload));
}

function sendBinary(res: VercelResponse, bytes: Uint8Array, headers: Record<string, string>): void {
  res.statusCode = 200;
  for (const [k, v] of Object.entries(headers)) {
    res.setHeader(k, v);
  }
  const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (typeof res.send === 'function') {
    res.send(buf);
  } else {
    res.end(buf);
  }
}

export default async function handler(req: IncomingMessage, res: VercelResponse): Promise<void> {
  if (req.method !== 'POST') {
    sendJson(res, 405, { success: false, message: 'Method not allowed.' });
    return;
  }

  try {
    const params = parseQueryParams(req.url);
    const mode = (params.get('mode') || 'recommended').toLowerCase();
    const dpiRaw = params.get('dpi');
    const parsedDpi =
      dpiRaw && dpiRaw !== 'original' && !Number.isNaN(Number(dpiRaw)) ? Number(dpiRaw) : null;
    const qualityRaw = Number(params.get('quality') || '78');
    const quality = Number.isFinite(qualityRaw) ? Math.min(100, Math.max(10, qualityRaw)) : 78;
    const downsample = params.get('downsample') !== 'false';
    const grayscale = params.get('grayscale') === 'true';
    const removeMetadata = params.get('removeMetadata') !== 'false';
    const targetRaw = Number(params.get('targetBytes') || '0');
    const targetBytes = Number.isFinite(targetRaw) && targetRaw > 0 ? Math.round(targetRaw) : 0;

    let inputBytes: Uint8Array;
    try {
      inputBytes = await readRawBody(req);
    } catch (err) {
      if (err instanceof Error && err.message === 'PAYLOAD_TOO_LARGE') {
        sendJson(res, 413, {
          success: false,
          message: 'PDF exceeds the 4.2 MB server compression limit.',
        });
        return;
      }
      throw err;
    }

    if (inputBytes.byteLength === 0) {
      sendJson(res, 400, { success: false, message: 'Empty PDF payload.' });
      return;
    }

    // Validate original PDF before running Ghostscript
    let origPageCount = 0;
    try {
      const origDoc = await PDFDocument.load(inputBytes);
      origPageCount = origDoc.getPageCount();
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.toLowerCase().includes('encrypt')) {
        sendJson(res, 422, {
          success: false,
          message: 'This PDF is password-protected. Please unlock it first.',
        });
        return;
      }
      sendJson(res, 400, {
        success: false,
        message: 'Invalid or corrupted PDF file.',
      });
      return;
    }

    if (origPageCount === 0) {
      sendJson(res, 400, { success: false, message: 'PDF contains no pages.' });
      return;
    }

    // Already under target size: return original bytes untouched for maximum sharpness
    if (targetBytes > 0 && inputBytes.byteLength <= targetBytes) {
      sendBinary(res, inputBytes, {
        'Content-Type': 'application/pdf',
        'Cache-Control': 'no-store',
        'X-Compression-Engine': 'Ghostscript',
        'X-Gs-Preset': 'original',
        'X-Original-Size': String(inputBytes.byteLength),
        'X-Compressed-Size': String(inputBytes.byteLength),
        'X-Original-Pages': String(origPageCount),
        'X-Final-Pages': String(origPageCount),
        'X-Target-Status': 'already-under',
      });
      return;
    }

    const gs = await getGhostscript();

    let bestBytes: Uint8Array = inputBytes;
    let bestLabel = 'original';
    let targetStatus: 'none' | 'reached' | 'not-reached' | 'already-under' = 'none';

    const tryCandidate = async (
      opts: GsRunOptions,
      label: string,
      compactStreams = true
    ): Promise<Uint8Array | null> => {
      try {
        const gsRaw = await runGhostscriptPdfwrite(gs, inputBytes, opts);
        const candidate = await postCompactGhostscriptPdf(
          gsRaw,
          origPageCount,
          opts.removeMetadata,
          compactStreams
        );
        const checkDoc = await PDFDocument.load(candidate);
        if (checkDoc.getPageCount() !== origPageCount) {
          return null;
        }
        if (candidate.byteLength < bestBytes.byteLength) {
          bestBytes = candidate;
          bestLabel = label;
        }
        return candidate;
      } catch {
        return null;
      }
    };

    if (mode === 'custom' && targetBytes > 0) {
      // Progressive Ghostscript passes: highest quality first until target is met cleanly
      const passes: { opts: GsRunOptions; label: string }[] = [
        {
          opts: { preset: 'prepress', dpi: null, downsample: true, grayscale, removeMetadata },
          label: '/prepress',
        },
        {
          opts: { preset: 'ebook', dpi: null, downsample: true, grayscale, removeMetadata },
          label: '/ebook',
        },
        {
          opts: { preset: 'screen', dpi: null, downsample: true, grayscale, removeMetadata },
          label: '/screen',
        },
      ];
      if (downsample) {
        passes.push({
          opts: { preset: 'screen', dpi: 72, jpegQ: 35, downsample: true, grayscale, removeMetadata },
          label: '/screen (72 DPI)',
        });
      }

      for (const pass of passes) {
        const cand = await tryCandidate(pass.opts, pass.label);
        if (cand && cand.byteLength <= targetBytes) {
          bestBytes = cand;
          bestLabel = pass.label;
          targetStatus = 'reached';
          break;
        }
      }

      if (targetStatus !== 'reached') {
        targetStatus = bestBytes.byteLength <= targetBytes ? 'reached' : 'not-reached';
      }
    } else if (mode === 'less' || mode === 'prepress') {
      await tryCandidate(
        { preset: 'prepress', dpi: null, downsample: false, grayscale: false, removeMetadata },
        '/prepress'
      );
    } else if (mode === 'recommended') {
      await tryCandidate(
        { preset: 'ebook', dpi: null, downsample: true, grayscale: false, removeMetadata },
        '/ebook'
      );
    } else if (mode === 'high') {
      await tryCandidate(
        { preset: 'ebook', dpi: 110, jpegQ: 60, downsample: true, grayscale: false, removeMetadata },
        '/ebook (110 DPI)'
      );
    } else if (mode === 'extreme') {
      await tryCandidate(
        { preset: 'screen', dpi: 72, jpegQ: 45, downsample: true, grayscale: false, removeMetadata },
        '/screen (72 DPI)'
      );
    } else {
      // Custom quality/DPI mode without target size
      const preset: GsRunOptions['preset'] =
        quality >= 85 ? 'prepress' : quality >= 55 ? 'ebook' : 'screen';
      await tryCandidate(
        {
          preset,
          dpi: parsedDpi,
          jpegQ: quality,
          downsample,
          grayscale,
          removeMetadata,
        },
        `/${preset}${parsedDpi && downsample ? ` (${parsedDpi} DPI)` : ''}`
      );
    }

    sendBinary(res, bestBytes, {
      'Content-Type': 'application/pdf',
      'Cache-Control': 'no-store',
      'X-Compression-Engine': 'Ghostscript',
      'X-Gs-Preset': bestLabel,
      'X-Original-Size': String(inputBytes.byteLength),
      'X-Compressed-Size': String(bestBytes.byteLength),
      'X-Original-Pages': String(origPageCount),
      'X-Final-Pages': String(origPageCount),
      'X-Target-Status': targetStatus,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Server compression error.';
    if (msg === 'ENCRYPTED_PDF') {
      sendJson(res, 422, {
        success: false,
        message: 'This PDF is password-protected. Please unlock it first.',
      });
      return;
    }
    if (msg === 'INVALID_PDF') {
      sendJson(res, 400, { success: false, message: 'Invalid or corrupted PDF file.' });
      return;
    }
    console.error('[compress-pdf]', msg);
    sendJson(res, 500, {
      success: false,
      message: `Ghostscript compression failed: ${msg}`,
    });
  }
}
