import QRCode from 'qrcode';

export type QrMode = 'link' | 'wifi' | 'upi' | 'text';
export type WifiSecurity = 'WPA' | 'WEP' | 'nopass';
export type QrErrorLevel = 'L' | 'M' | 'Q' | 'H';

export interface QrPayloadResult {
  payload: string;
  valid: boolean;
  error?: string;
}

function escapeWifiField(val: string): string {
  // ZXing WiFi QR spec requires escaping \, ;, ,, :, "
  return val.replace(/([\\;,:"])/g, '\\$1');
}

export function buildLinkPayload(rawUrl: string): QrPayloadResult {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { payload: '', valid: false, error: 'Enter a website URL to generate a QR code.' };
  }
  const normalized = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(normalized);
    if (!parsed.hostname || !parsed.hostname.includes('.')) {
      return { payload: '', valid: false, error: 'Enter a valid domain (e.g. https://example.com).' };
    }
    return { payload: normalized, valid: true };
  } catch {
    return { payload: '', valid: false, error: 'Enter a valid URL (e.g. https://example.com).' };
  }
}

export function buildWifiPayload(
  ssid: string,
  password: string,
  security: WifiSecurity,
  hidden: boolean
): QrPayloadResult {
  const cleanSsid = ssid.trim();
  if (!cleanSsid) {
    return { payload: '', valid: false, error: 'Enter the WiFi network name (SSID).' };
  }
  if (security !== 'nopass' && !password) {
    return { payload: '', valid: false, error: 'Enter the WiFi password or select None (Open).' };
  }
  const escapedSsid = escapeWifiField(cleanSsid);
  const escapedPass = security === 'nopass' ? '' : escapeWifiField(password);
  const payload = `WIFI:T:${security};S:${escapedSsid};P:${escapedPass};${hidden ? 'H:true;' : ''};`;
  return { payload, valid: true };
}

export function buildUpiPayload(
  upiId: string,
  payeeName: string,
  amount: string,
  note: string
): QrPayloadResult {
  const pa = upiId.trim();
  if (!pa) {
    return { payload: '', valid: false, error: 'Enter a UPI ID (e.g. name@okaxis or 9876543210@ybl).' };
  }
  if (!/^[a-zA-Z0-9._-]+@[a-zA-Z0-9._-]+$/.test(pa)) {
    return { payload: '', valid: false, error: 'UPI ID format should look like name@bank.' };
  }
  const parts: string[] = [`pa=${pa}`];
  if (payeeName.trim()) parts.push(`pn=${encodeURIComponent(payeeName.trim())}`);
  const amtNum = amount.trim() ? Number(amount.trim()) : 0;
  if (amount.trim()) {
    if (!Number.isFinite(amtNum) || amtNum <= 0) {
      return { payload: '', valid: false, error: 'Amount must be a positive number.' };
    }
    parts.push(`am=${amtNum.toFixed(2)}`);
  }
  parts.push('cu=INR');
  if (note.trim()) parts.push(`tn=${encodeURIComponent(note.trim())}`);
  return { payload: `upi://pay?${parts.join('&')}`, valid: true };
}

export function buildTextPayload(rawText: string): QrPayloadResult {
  if (!rawText.trim()) {
    return { payload: '', valid: false, error: 'Enter any text to encode into a QR code.' };
  }
  return { payload: rawText, valid: true };
}

function hexLuminance(hex: string): number {
  const clean = (hex || '#000000').replace('#', '');
  if (clean.length !== 6) return 0;
  const toLinear = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  const r = toLinear(parseInt(clean.slice(0, 2), 16));
  const g = toLinear(parseInt(clean.slice(2, 4), 16));
  const b = toLinear(parseInt(clean.slice(4, 6), 16));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(fgHex: string, bgHex: string): number {
  const l1 = hexLuminance(fgHex);
  const l2 = hexLuminance(bgHex);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

export async function generateQrSvg(
  payload: string,
  opts: {
    fgColor: string;
    bgColor: string;
    margin: number;
    errorLevel: QrErrorLevel;
  }
): Promise<string> {
  return QRCode.toString(payload, {
    type: 'svg',
    errorCorrectionLevel: opts.errorLevel,
    margin: opts.margin,
    color: {
      dark: opts.fgColor,
      light: opts.bgColor,
    },
  });
}

export async function renderQrCanvasBlob(
  payload: string,
  opts: {
    size: number;
    fgColor: string;
    bgColor: string;
    margin: number;
    errorLevel: QrErrorLevel;
    logoDataUrl?: string | null;
    caption?: string;
    format: 'image/png' | 'image/jpeg';
  }
): Promise<Blob> {
  const captionText = (opts.caption || '').trim();
  const captionHeight = captionText ? Math.round(opts.size * 0.1) : 0;

  const qrCanvas = document.createElement('canvas');
  await QRCode.toCanvas(qrCanvas, payload, {
    width: opts.size,
    margin: opts.margin,
    errorCorrectionLevel: opts.logoDataUrl ? 'H' : opts.errorLevel,
    color: {
      dark: opts.fgColor,
      light: opts.bgColor,
    },
  });

  const outCanvas = document.createElement('canvas');
  outCanvas.width = opts.size;
  outCanvas.height = opts.size + captionHeight;
  const ctx = outCanvas.getContext('2d')!;
  ctx.fillStyle = opts.bgColor;
  ctx.fillRect(0, 0, outCanvas.width, outCanvas.height);
  ctx.drawImage(qrCanvas, 0, 0);

  if (opts.logoDataUrl) {
    await new Promise<void>((resolve) => {
      const img = new Image();
      img.onload = () => {
        const boxSize = Math.round(opts.size * 0.22);
        const pad = Math.round(boxSize * 0.14);
        const bx = Math.round((opts.size - boxSize) / 2);
        const by = Math.round((opts.size - boxSize) / 2);
        // Clean rounded background behind logo for instant scannability
        ctx.fillStyle = opts.bgColor;
        const r = Math.round(boxSize * 0.18);
        ctx.beginPath();
        ctx.moveTo(bx + r, by);
        ctx.arcTo(bx + boxSize, by, bx + boxSize, by + boxSize, r);
        ctx.arcTo(bx + boxSize, by + boxSize, bx, by + boxSize, r);
        ctx.arcTo(bx, by + boxSize, bx, by, r);
        ctx.arcTo(bx, by, bx + boxSize, by, r);
        ctx.closePath();
        ctx.fill();

        const inner = boxSize - pad * 2;
        const scale = Math.min(inner / img.naturalWidth, inner / img.naturalHeight);
        const dw = img.naturalWidth * scale;
        const dh = img.naturalHeight * scale;
        ctx.drawImage(img, bx + (boxSize - dw) / 2, by + (boxSize - dh) / 2, dw, dh);
        resolve();
      };
      img.onerror = () => resolve();
      img.src = opts.logoDataUrl!;
    });
  }

  if (captionText) {
    ctx.fillStyle = opts.fgColor;
    ctx.font = `600 ${Math.max(16, Math.round(opts.size * 0.036))}px Inter, system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(captionText, outCanvas.width / 2, opts.size + captionHeight / 2 - 4, opts.size - 40);
  }

  const blob = await new Promise<Blob | null>((resolve) =>
    outCanvas.toBlob(resolve, opts.format, 0.96)
  );
  qrCanvas.width = 0;
  qrCanvas.height = 0;
  outCanvas.width = 0;
  outCanvas.height = 0;

  if (!blob) throw new Error('Failed to export QR code image.');
  return blob;
}
