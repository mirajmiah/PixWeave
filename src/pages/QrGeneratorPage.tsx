import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Link2,
  Wifi,
  IndianRupee,
  FileText,
  Download,
  Copy,
  Eye,
  EyeOff,
  ImagePlus,
  Trash2,
  AlertTriangle,
  QrCode,
  Check,
  Code2,
} from 'lucide-react';
import {
  QrErrorLevel,
  QrMode,
  WifiSecurity,
  buildLinkPayload,
  buildTextPayload,
  buildUpiPayload,
  buildWifiPayload,
  contrastRatio,
  generateQrSvg,
  renderQrCanvasBlob,
} from '../utils/qrUtils';
import { formatBytes, sanitizeFilename, triggerBlobDownload } from '../utils/format';

interface QrGeneratorPageProps {
  onNotify: (
    type: 'success' | 'error' | 'info' | 'warning',
    title: string,
    description?: string
  ) => void;
}

const TEMPLATES: {
  id: QrMode;
  label: string;
  subtitle: string;
  icon: typeof Link2;
}[] = [
  { id: 'link', label: 'Link', subtitle: 'Website', icon: Link2 },
  { id: 'wifi', label: 'WiFi', subtitle: 'Auto Connect', icon: Wifi },
  { id: 'upi', label: 'UPI', subtitle: 'Payments', icon: IndianRupee },
  { id: 'text', label: 'Text', subtitle: 'Plain', icon: FileText },
];

const COLOR_PRESETS = [
  { name: 'Classic', fg: '#0f172a', bg: '#ffffff' },
  { name: 'Black', fg: '#000000', bg: '#ffffff' },
  { name: 'Indigo', fg: '#3730a3', bg: '#ffffff' },
  { name: 'Emerald', fg: '#065f46', bg: '#ffffff' },
  { name: 'Rose', fg: '#9f1239', bg: '#ffffff' },
  { name: 'Inverted', fg: '#ffffff', bg: '#0f172a' },
];

export function QrGeneratorPage({ onNotify }: QrGeneratorPageProps) {
  const [mode, setMode] = useState<QrMode>('link');

  // Link fields
  const [url, setUrl] = useState('https://pix-weave.vercel.app');

  // WiFi fields
  const [ssid, setSsid] = useState('My_WiFi_Network');
  const [wifiPassword, setWifiPassword] = useState('');
  const [wifiSecurity, setWifiSecurity] = useState<WifiSecurity>('WPA');
  const [wifiHidden, setWifiHidden] = useState(false);
  const [showWifiPassword, setShowWifiPassword] = useState(false);

  // UPI fields
  const [upiId, setUpiId] = useState('');
  const [payeeName, setPayeeName] = useState('');
  const [upiAmount, setUpiAmount] = useState('');
  const [upiNote, setUpiNote] = useState('');

  // Text field
  const [plainText, setPlainText] = useState('Hello from PixWeave!');

  // Styling & export options
  const [fgColor, setFgColor] = useState('#0f172a');
  const [bgColor, setBgColor] = useState('#ffffff');
  const [margin, setMargin] = useState(2);
  const [errorLevel, setErrorLevel] = useState<QrErrorLevel>('M');
  const [exportSize, setExportSize] = useState<512 | 1024 | 2048>(1024);
  const [caption, setCaption] = useState('');
  const [filename, setFilename] = useState('pixweave-qr');
  const [logoDataUrl, setLogoDataUrl] = useState<string | null>(null);

  const [svgMarkup, setSvgMarkup] = useState<string>('');
  const [isExporting, setIsExporting] = useState(false);
  const [copiedPayload, setCopiedPayload] = useState(false);
  const logoInputRef = useRef<HTMLInputElement | null>(null);

  const payloadResult = useMemo(() => {
    if (mode === 'link') return buildLinkPayload(url);
    if (mode === 'wifi') return buildWifiPayload(ssid, wifiPassword, wifiSecurity, wifiHidden);
    if (mode === 'upi') return buildUpiPayload(upiId, payeeName, upiAmount, upiNote);
    return buildTextPayload(plainText);
  }, [mode, url, ssid, wifiPassword, wifiSecurity, wifiHidden, upiId, payeeName, upiAmount, upiNote, plainText]);

  const effectiveErrorLevel: QrErrorLevel = logoDataUrl ? 'H' : errorLevel;
  const contrast = useMemo(() => contrastRatio(fgColor, bgColor), [fgColor, bgColor]);

  useEffect(() => {
    let cancelled = false;
    if (!payloadResult.valid || !payloadResult.payload) {
      setSvgMarkup('');
      return;
    }
    (async () => {
      try {
        const svg = await generateQrSvg(payloadResult.payload, {
          fgColor,
          bgColor,
          margin,
          errorLevel: effectiveErrorLevel,
        });
        if (!cancelled) setSvgMarkup(svg);
      } catch {
        if (!cancelled) setSvgMarkup('');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [payloadResult, fgColor, bgColor, margin, effectiveErrorLevel]);

  const handleUploadLogo = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      onNotify('warning', 'Unsupported file', 'Please select a PNG, JPG, or WebP logo image.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setLogoDataUrl(String(reader.result || ''));
      onNotify('info', 'Logo added', 'Error correction automatically raised to High (H) for reliable scanning.');
    };
    reader.readAsDataURL(file);
  };

  const handleDownloadRaster = async (format: 'image/png' | 'image/jpeg') => {
    if (!payloadResult.valid) return;
    setIsExporting(true);
    try {
      const blob = await renderQrCanvasBlob(payloadResult.payload, {
        size: exportSize,
        fgColor,
        bgColor,
        margin,
        errorLevel: effectiveErrorLevel,
        logoDataUrl,
        caption,
        format,
      });
      const ext = format === 'image/png' ? 'png' : 'jpg';
      const outName = `${sanitizeFilename(filename, 'qr-code')}.${ext}`;
      triggerBlobDownload(blob, outName);
      onNotify('success', `${ext.toUpperCase()} downloaded`, `${outName} • ${formatBytes(blob.size)}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Export failed.';
      onNotify('error', 'Download failed', msg);
    } finally {
      setIsExporting(false);
    }
  };

  const handleDownloadSvg = () => {
    if (!svgMarkup || !payloadResult.valid) return;
    const blob = new Blob([svgMarkup], { type: 'image/svg+xml;charset=utf-8' });
    const outName = `${sanitizeFilename(filename, 'qr-code')}.svg`;
    triggerBlobDownload(blob, outName);
    onNotify('success', 'SVG downloaded', `${outName} • ${formatBytes(blob.size)}`);
  };

  const handleCopyImage = async () => {
    if (!payloadResult.valid) return;
    try {
      const blob = await renderQrCanvasBlob(payloadResult.payload, {
        size: 1024,
        fgColor,
        bgColor,
        margin,
        errorLevel: effectiveErrorLevel,
        logoDataUrl,
        caption,
        format: 'image/png',
      });
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      onNotify('success', 'QR image copied', 'Ready to paste into WhatsApp, Word, or Docs.');
    } catch {
      onNotify('warning', 'Copy not supported', 'Use Download PNG instead on this browser.');
    }
  };

  const handleCopyPayload = async () => {
    if (!payloadResult.payload) return;
    try {
      await navigator.clipboard.writeText(payloadResult.payload);
      setCopiedPayload(true);
      setTimeout(() => setCopiedPayload(false), 1800);
      onNotify('success', 'Encoded data copied');
    } catch {
      onNotify('error', 'Could not copy');
    }
  };

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 sm:py-10 lg:px-8">
      <input
        ref={logoInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/svg+xml"
        onChange={handleUploadLogo}
        className="sr-only"
      />

      {/* Page Header */}
      <div className="mb-8">
        <div className="mb-2 inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700">
          <QrCode className="h-3.5 w-3.5" />
          100% Local • Crisp Vector SVG &amp; HD PNG
        </div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
          QR Code Generator
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Generate scannable QR codes for Links, WiFi networks, UPI payments, and plain text with
          optional logo &amp; custom colors.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left Form Column */}
        <div className="space-y-5 lg:col-span-7">
          {/* Template Selector Card */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <p className="mb-3 text-[11px] font-bold tracking-wider text-slate-400 uppercase">
              QR Type &amp; Template
            </p>
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              {TEMPLATES.map((t) => {
                const Icon = t.icon;
                const active = mode === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => {
                      setMode(t.id);
                      setFilename(`pixweave-${t.id}-qr`);
                    }}
                    className={`flex flex-col items-center justify-center rounded-xl border px-3 py-3 text-center transition ${
                      active
                        ? 'border-emerald-500 bg-emerald-50 text-emerald-800 ring-1 ring-emerald-500'
                        : 'border-slate-200 bg-slate-50/70 text-slate-700 hover:border-slate-300 hover:bg-slate-100'
                    }`}
                  >
                    <Icon className={`h-4.5 w-4.5 ${active ? 'text-emerald-600' : 'text-slate-500'}`} />
                    <span className="mt-1 text-xs font-bold">{t.label}</span>
                    <span className="text-[10px] text-slate-500">{t.subtitle}</span>
                  </button>
                );
              })}
            </div>

            {/* Dynamic Inputs */}
            <div className="mt-5 space-y-4">
              {mode === 'link' && (
                <label className="block space-y-1.5">
                  <span className="text-xs font-semibold text-slate-700">Website URL</span>
                  <input
                    type="url"
                    value={url}
                    onChange={(e) => setUrl(e.target.value)}
                    placeholder="https://example.com"
                    className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/15"
                  />
                  <span className="block text-[11px] text-slate-500">
                    https:// is added automatically if omitted.
                  </span>
                </label>
              )}

              {mode === 'wifi' && (
                <div className="space-y-4">
                  <label className="block space-y-1.5">
                    <span className="text-xs font-semibold text-slate-700">
                      Network SSID (WiFi Name)
                    </span>
                    <input
                      type="text"
                      value={ssid}
                      onChange={(e) => setSsid(e.target.value)}
                      placeholder="Office_Guest_WiFi"
                      className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/15"
                    />
                  </label>
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <label className="block space-y-1.5">
                      <span className="text-xs font-semibold text-slate-700">Password</span>
                      <div className="relative">
                        <input
                          type={showWifiPassword ? 'text' : 'password'}
                          value={wifiPassword}
                          disabled={wifiSecurity === 'nopass'}
                          onChange={(e) => setWifiPassword(e.target.value)}
                          placeholder={wifiSecurity === 'nopass' ? 'No password' : 'Enter WiFi password'}
                          className="w-full rounded-xl border border-slate-300 py-2.5 pr-10 pl-3.5 text-sm outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/15 disabled:opacity-50"
                        />
                        {wifiSecurity !== 'nopass' && (
                          <button
                            type="button"
                            onClick={() => setShowWifiPassword((s) => !s)}
                            aria-label={showWifiPassword ? 'Hide password' : 'Show password'}
                            className="absolute top-1/2 right-2.5 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                          >
                            {showWifiPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                          </button>
                        )}
                      </div>
                    </label>
                    <label className="block space-y-1.5">
                      <span className="text-xs font-semibold text-slate-700">Security Type</span>
                      <select
                        value={wifiSecurity}
                        onChange={(e) => setWifiSecurity(e.target.value as WifiSecurity)}
                        className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm outline-none focus:border-emerald-500"
                      >
                        <option value="WPA">WPA / WPA2 / WPA3 (Standard)</option>
                        <option value="WEP">WEP (Legacy)</option>
                        <option value="nopass">None (Open Network)</option>
                      </select>
                    </label>
                  </div>
                  <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700">
                    <input
                      type="checkbox"
                      checked={wifiHidden}
                      onChange={(e) => setWifiHidden(e.target.checked)}
                      className="h-4 w-4 rounded accent-emerald-600"
                    />
                    Hidden WiFi network
                  </label>
                </div>
              )}

              {mode === 'upi' && (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <label className="block space-y-1.5">
                      <span className="text-xs font-semibold text-slate-700">
                        UPI ID (VPA) <span className="text-rose-500">*</span>
                      </span>
                      <input
                        type="text"
                        value={upiId}
                        onChange={(e) => setUpiId(e.target.value)}
                        placeholder="name@okaxis"
                        className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/15"
                      />
                    </label>
                    <label className="block space-y-1.5">
                      <span className="text-xs font-semibold text-slate-700">Payee Name</span>
                      <input
                        type="text"
                        value={payeeName}
                        onChange={(e) => setPayeeName(e.target.value)}
                        placeholder="Your Name or Shop"
                        className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/15"
                      />
                    </label>
                  </div>
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <label className="block space-y-1.5">
                      <span className="text-xs font-semibold text-slate-700">
                        Amount in ₹ (Optional)
                      </span>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={upiAmount}
                        onChange={(e) => setUpiAmount(e.target.value)}
                        placeholder="Leave empty for any amount"
                        className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/15"
                      />
                    </label>
                    <label className="block space-y-1.5">
                      <span className="text-xs font-semibold text-slate-700">
                        Payment Note (Optional)
                      </span>
                      <input
                        type="text"
                        value={upiNote}
                        onChange={(e) => setUpiNote(e.target.value)}
                        placeholder="Invoice #104"
                        className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/15"
                      />
                    </label>
                  </div>
                  <p className="text-[11px] text-slate-500">
                    Works with GPay, PhonePe, Paytm, BHIM, Amazon Pay, and all UPI apps.
                  </p>
                </div>
              )}

              {mode === 'text' && (
                <label className="block space-y-1.5">
                  <span className="flex items-center justify-between text-xs font-semibold text-slate-700">
                    <span>Text Payload</span>
                    <span className="font-normal text-slate-400">{plainText.length} chars</span>
                  </span>
                  <textarea
                    rows={4}
                    value={plainText}
                    onChange={(e) => setPlainText(e.target.value)}
                    placeholder="Type or paste any text, note, code, or message…"
                    className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/15"
                  />
                </label>
              )}
            </div>
          </div>

          {/* Style & Customization Card */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <p className="mb-3 text-[11px] font-bold tracking-wider text-slate-400 uppercase">
              Customize &amp; Logo
            </p>

            <div className="mb-4 flex flex-wrap gap-1.5">
              {COLOR_PRESETS.map((p) => (
                <button
                  key={p.name}
                  type="button"
                  onClick={() => {
                    setFgColor(p.fg);
                    setBgColor(p.bg);
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition ${
                    fgColor.toLowerCase() === p.fg && bgColor.toLowerCase() === p.bg
                      ? 'border-emerald-500 bg-emerald-50 text-emerald-800'
                      : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  <span
                    className="h-3 w-3 rounded-full border border-slate-300"
                    style={{ backgroundColor: p.fg }}
                  />
                  {p.name}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <label className="block space-y-1">
                <span className="text-xs font-semibold text-slate-700">Foreground (Dots)</span>
                <input
                  type="color"
                  value={fgColor}
                  onChange={(e) => setFgColor(e.target.value)}
                  className="h-9 w-full cursor-pointer rounded-lg border border-slate-300"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-semibold text-slate-700">Background</span>
                <input
                  type="color"
                  value={bgColor}
                  onChange={(e) => setBgColor(e.target.value)}
                  className="h-9 w-full cursor-pointer rounded-lg border border-slate-300"
                />
              </label>
            </div>

            {contrast < 3 && (
              <div className="mt-3 flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-900">
                <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
                Low contrast ({contrast.toFixed(1)}:1) — some phones may struggle to scan this QR
                code. Darker dots on a lighter background scan best.
              </div>
            )}

            <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-3">
              <label className="block space-y-1">
                <span className="flex justify-between text-xs font-semibold text-slate-700">
                  <span>Quiet Zone</span>
                  <span>{margin}</span>
                </span>
                <input
                  type="range"
                  min={1}
                  max={8}
                  value={margin}
                  onChange={(e) => setMargin(Number(e.target.value))}
                  className="w-full accent-emerald-600"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-semibold text-slate-700">Error Correction</span>
                <select
                  value={effectiveErrorLevel}
                  disabled={Boolean(logoDataUrl)}
                  onChange={(e) => setErrorLevel(e.target.value as QrErrorLevel)}
                  className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs outline-none disabled:opacity-60"
                >
                  <option value="L">L (7% — Smallest)</option>
                  <option value="M">M (15% — Balanced)</option>
                  <option value="Q">Q (25% — Good)</option>
                  <option value="H">H (30% — Best / Logo)</option>
                </select>
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-semibold text-slate-700">PNG / JPG Size</span>
                <select
                  value={exportSize}
                  onChange={(e) => setExportSize(Number(e.target.value) as 512 | 1024 | 2048)}
                  className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs outline-none"
                >
                  <option value={512}>512 × 512 px</option>
                  <option value={1024}>1024 × 1024 px (HD)</option>
                  <option value={2048}>2048 × 2048 px (Print)</option>
                </select>
              </label>
            </div>

            <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
              <label className="block space-y-1">
                <span className="text-xs font-semibold text-slate-700">
                  Bottom Label (Optional PNG/JPG)
                </span>
                <input
                  type="text"
                  value={caption}
                  onChange={(e) => setCaption(e.target.value)}
                  placeholder="Scan Me / Pay via UPI"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs outline-none focus:border-emerald-500"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-semibold text-slate-700">Output Filename</span>
                <input
                  type="text"
                  value={filename}
                  onChange={(e) => setFilename(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs outline-none focus:border-emerald-500"
                />
              </label>
            </div>

            <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-4">
              <button
                type="button"
                onClick={() => logoInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
              >
                <ImagePlus className="h-3.5 w-3.5" />
                {logoDataUrl ? 'Replace Center Logo' : 'Add Center Logo'}
              </button>
              {logoDataUrl && (
                <button
                  type="button"
                  onClick={() => setLogoDataUrl(null)}
                  className="inline-flex items-center gap-1 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Remove Logo
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Right Sticky Preview Column */}
        <div className="lg:col-span-5">
          <div className="sticky top-20 space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex items-center justify-between">
              <p className="text-[11px] font-bold tracking-wider text-slate-400 uppercase">
                QR Code Preview
              </p>
              <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[10px] font-semibold text-emerald-700">
                HD Vector Output
              </span>
            </div>

            <div
              className="paper-white relative mx-auto flex aspect-square max-w-[320px] flex-col items-center justify-center overflow-hidden rounded-2xl border border-slate-200 p-4 shadow-inner"
              style={{ backgroundColor: bgColor }}
            >
              {payloadResult.valid && svgMarkup ? (
                <>
                  <div className="relative h-full w-full">
                    <div
                      className="h-full w-full [&>svg]:h-full [&>svg]:w-full"
                      dangerouslySetInnerHTML={{ __html: svgMarkup }}
                    />
                    {logoDataUrl && (
                      <div
                        className="absolute top-1/2 left-1/2 flex h-[22%] w-[22%] -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-xl p-1 shadow-xs"
                        style={{ backgroundColor: bgColor }}
                      >
                        <img
                          src={logoDataUrl}
                          alt="Center logo"
                          className="h-full w-full object-contain"
                        />
                      </div>
                    )}
                  </div>
                  {caption.trim() && (
                    <p
                      className="mt-1 truncate text-center text-xs font-semibold"
                      style={{ color: fgColor }}
                    >
                      {caption.trim()}
                    </p>
                  )}
                </>
              ) : (
                <div className="px-4 text-center">
                  <QrCode className="mx-auto h-10 w-10 text-slate-300" />
                  <p className="mt-2 text-xs font-medium text-slate-500">
                    {payloadResult.error || 'Enter details to preview your QR code.'}
                  </p>
                </div>
              )}
            </div>

            {/* Encoded Payload */}
            {payloadResult.valid && (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-2.5">
                <div className="mb-1 flex items-center justify-between">
                  <span className="text-[10px] font-bold tracking-wider text-slate-400 uppercase">
                    Encoded Data
                  </span>
                  <button
                    type="button"
                    onClick={handleCopyPayload}
                    className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-700 hover:underline"
                  >
                    {copiedPayload ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                    {copiedPayload ? 'Copied' : 'Copy'}
                  </button>
                </div>
                <p className="break-all font-mono text-[11px] text-slate-600">
                  {payloadResult.payload}
                </p>
              </div>
            )}

            {/* Download Buttons */}
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={!payloadResult.valid || isExporting}
                onClick={() => void handleDownloadRaster('image/png')}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 py-2.5 text-xs font-semibold text-white shadow-xs hover:bg-emerald-700 disabled:opacity-50"
              >
                <Download className="h-4 w-4" />
                Download PNG
              </button>
              <button
                type="button"
                disabled={!payloadResult.valid || isExporting}
                onClick={handleDownloadSvg}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-emerald-300 bg-emerald-50 py-2.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50"
              >
                <Code2 className="h-4 w-4" />
                Download SVG
              </button>
              <button
                type="button"
                disabled={!payloadResult.valid || isExporting}
                onClick={() => void handleDownloadRaster('image/jpeg')}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
              >
                <Download className="h-3.5 w-3.5" />
                Download JPG
              </button>
              <button
                type="button"
                disabled={!payloadResult.valid || isExporting}
                onClick={() => void handleCopyImage()}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
              >
                <Copy className="h-3.5 w-3.5" />
                Copy Image
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
