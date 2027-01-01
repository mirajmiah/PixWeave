import { Link } from 'react-router-dom';
import {
  Maximize2,
  Crop,
  FileText,
  FileDown,
  Wand2,
  LayoutGrid,
  FileImage,
  ScanText,
  Camera,
  FilePlus2,
  Scissors,
  FileType2,
  PenLine,
  FolderArchive,
  FolderPlus,
  QrCode,
  ArrowRight,
  ShieldCheck,
  Zap,
  Sparkles,
} from 'lucide-react';

export function HomePage() {
  return (
    <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6 sm:py-20">
      {/* Calm, direct hero */}
      <div className="mx-auto max-w-2xl text-center">
        <h1 className="text-3xl font-extrabold tracking-tight text-slate-900 sm:text-5xl">
          Free &amp; Easy-to-Use Tools
        </h1>
        <p className="mt-4 text-base text-slate-600 sm:text-lg">
          Resize, optimize, and convert your images with ease. Combine multiple pictures into a
          single PDF, all with simple and powerful tools in one place.
        </p>
      </div>

      {/* All 15 tool cards in a responsive grid */}
      <div className="mt-12 grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
        <Link
          to="/cropper"
          className="group flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-7 shadow-2xs transition hover:border-pink-300 hover:shadow-lg"
        >
          <div>
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-pink-600 text-white">
              <Crop className="h-6 w-6" />
            </div>
            <h2 className="mt-5 text-xl font-bold text-slate-900">Image Cropper</h2>
            <p className="mt-2 text-sm leading-relaxed text-slate-600">
              Crop with draggable handles, aspect ratio &amp; social presets, rotate, flip, adjust
              colors &amp; batch export as ZIP.
            </p>
          </div>
          <div className="mt-6 inline-flex w-fit items-center gap-2 rounded-xl bg-pink-600 px-5 py-2.5 text-sm font-semibold text-white transition group-hover:bg-pink-700">
            Crop Images
            <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
          </div>
        </Link>

        <Link
          to="/resizer"
          className="group flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-7 shadow-2xs transition hover:border-indigo-300 hover:shadow-lg"
        >
          <div>
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-indigo-600 text-white">
              <Maximize2 className="h-6 w-6" />
            </div>
            <h2 className="mt-5 text-xl font-bold text-slate-900">Image Resizer</h2>
            <p className="mt-2 text-sm leading-relaxed text-slate-600">
              Change photo size, fit KB/MB limits, or switch between JPG, PNG, and WEBP. Download
              one or many as a ZIP.
            </p>
          </div>
          <div className="mt-6 inline-flex w-fit items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white transition group-hover:bg-indigo-700">
            Resize Images
            <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
          </div>
        </Link>

        <Link
          to="/image-to-pdf"
          className="group flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-7 shadow-2xs transition hover:border-violet-300 hover:shadow-lg"
        >
          <div>
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-violet-600 text-white">
              <FileText className="h-6 w-6" />
            </div>
            <h2 className="mt-5 text-xl font-bold text-slate-900">Image to PDF</h2>
            <p className="mt-2 text-sm leading-relaxed text-slate-600">
              Combine your photos into one single multi-page PDF. Drag to change page order, rotate
              any picture, and pick your page size.
            </p>
          </div>
          <div className="mt-6 inline-flex w-fit items-center gap-2 rounded-xl bg-violet-600 px-5 py-2.5 text-sm font-semibold text-white transition group-hover:bg-violet-700">
            Create a PDF
            <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
          </div>
        </Link>

        <Link
          to="/pdf-compressor"
          className="group flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-7 shadow-2xs transition hover:border-emerald-300 hover:shadow-lg"
        >
          <div>
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-emerald-600 text-white">
              <FileDown className="h-6 w-6" />
            </div>
            <h2 className="mt-5 text-xl font-bold text-slate-900">PDF Compressor</h2>
            <p className="mt-2 text-sm leading-relaxed text-slate-600">
              Reduce PDF file size without blurring text. Choose smart presets, exact KB/MB targets
              &amp; batch export as ZIP.
            </p>
          </div>
          <div className="mt-6 inline-flex w-fit items-center gap-2 rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white transition group-hover:bg-emerald-700">
            Compress PDF
            <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
          </div>
        </Link>

        <Link
          to="/bg-remover"
          className="group flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-7 shadow-2xs transition hover:border-fuchsia-300 hover:shadow-lg"
        >
          <div>
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-fuchsia-600 text-white">
              <Wand2 className="h-6 w-6" />
            </div>
            <h2 className="mt-5 text-xl font-bold text-slate-900">Background Remover</h2>
            <p className="mt-2 text-sm leading-relaxed text-slate-600">
              Remove image backgrounds in one click and add transparent or passport-photo colors
              (white, blue, red &amp; custom).
            </p>
          </div>
          <div className="mt-6 inline-flex w-fit items-center gap-2 rounded-xl bg-fuchsia-600 px-5 py-2.5 text-sm font-semibold text-white transition group-hover:bg-fuchsia-700">
            Remove Background
            <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
          </div>
        </Link>

        <Link
          to="/collage-maker"
          className="group flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-7 shadow-2xs transition hover:border-sky-300 hover:shadow-lg"
        >
          <div>
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-sky-600 text-white">
              <LayoutGrid className="h-6 w-6" />
            </div>
            <h2 className="mt-5 text-xl font-bold text-slate-900">Image Collage Maker</h2>
            <p className="mt-2 text-sm leading-relaxed text-slate-600">
              Arrange 2 to 9+ photos in stylish grids, swap cells by dragging, tweak spacing &amp;
              export in high quality.
            </p>
          </div>
          <div className="mt-6 inline-flex w-fit items-center gap-2 rounded-xl bg-sky-600 px-5 py-2.5 text-sm font-semibold text-white transition group-hover:bg-sky-700">
            Make Collage
            <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
          </div>
        </Link>

        <Link
          to="/pdf-to-image"
          className="group flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-7 shadow-2xs transition hover:border-amber-300 hover:shadow-lg"
        >
          <div>
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-amber-600 text-white">
              <FileImage className="h-6 w-6" />
            </div>
            <h2 className="mt-5 text-xl font-bold text-slate-900">PDF to JPG / PNG</h2>
            <p className="mt-2 text-sm leading-relaxed text-slate-600">
              Turn every PDF page into a separate JPG or PNG image with custom DPI, page ranges
              &amp; ZIP download.
            </p>
          </div>
          <div className="mt-6 inline-flex w-fit items-center gap-2 rounded-xl bg-amber-600 px-5 py-2.5 text-sm font-semibold text-white transition group-hover:bg-amber-700">
            Convert PDF
            <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
          </div>
        </Link>

        <Link
          to="/ocr"
          className="group flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-7 shadow-2xs transition hover:border-teal-300 hover:shadow-lg"
        >
          <div>
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-teal-600 text-white">
              <ScanText className="h-6 w-6" />
            </div>
            <h2 className="mt-5 text-xl font-bold text-slate-900">Image to Text</h2>
            <p className="mt-2 text-sm leading-relaxed text-slate-600">
              Extract text from photos &amp; screenshots in English, Hindi, Bengali &amp; more.
              Export as TXT, DOCX, or PDF.
            </p>
          </div>
          <div className="mt-6 inline-flex w-fit items-center gap-2 rounded-xl bg-teal-600 px-5 py-2.5 text-sm font-semibold text-white transition group-hover:bg-teal-700">
            Extract Text
            <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
          </div>
        </Link>

        <Link
          to="/document-scanner"
          className="group flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-7 shadow-2xs transition hover:border-rose-300 hover:shadow-lg"
        >
          <div>
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-rose-600 text-white">
              <Camera className="h-6 w-6" />
            </div>
            <h2 className="mt-5 text-xl font-bold text-slate-900">Document Scanner</h2>
            <p className="mt-2 text-sm leading-relaxed text-slate-600">
              Scan pages with your camera or photos, auto-straighten edges, apply clean filters
              &amp; export one PDF.
            </p>
          </div>
          <div className="mt-6 inline-flex w-fit items-center gap-2 rounded-xl bg-rose-600 px-5 py-2.5 text-sm font-semibold text-white transition group-hover:bg-rose-700">
            Scan Document
            <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
          </div>
        </Link>

        <Link
          to="/merge-pdf"
          className="group flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-7 shadow-2xs transition hover:border-cyan-300 hover:shadow-lg"
        >
          <div>
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-cyan-600 text-white">
              <FilePlus2 className="h-6 w-6" />
            </div>
            <h2 className="mt-5 text-xl font-bold text-slate-900">Merge PDF</h2>
            <p className="mt-2 text-sm leading-relaxed text-slate-600">
              Combine multiple PDFs into one lossless file. Reorder documents or pages, pick
              ranges, rotate &amp; add bookmarks.
            </p>
          </div>
          <div className="mt-6 inline-flex w-fit items-center gap-2 rounded-xl bg-cyan-600 px-5 py-2.5 text-sm font-semibold text-white transition group-hover:bg-cyan-700">
            Merge PDFs
            <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
          </div>
        </Link>

        <Link
          to="/split-pdf"
          className="group flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-7 shadow-2xs transition hover:border-orange-300 hover:shadow-lg"
        >
          <div>
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-orange-600 text-white">
              <Scissors className="h-6 w-6" />
            </div>
            <h2 className="mt-5 text-xl font-bold text-slate-900">Split PDF</h2>
            <p className="mt-2 text-sm leading-relaxed text-slate-600">
              Split PDFs by page ranges, extract every page, divide into equal parts, or pick
              exact pages — losslessly with ZIP export.
            </p>
          </div>
          <div className="mt-6 inline-flex w-fit items-center gap-2 rounded-xl bg-orange-600 px-5 py-2.5 text-sm font-semibold text-white transition group-hover:bg-orange-700">
            Split PDF
            <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
          </div>
        </Link>

        <Link
          to="/pdf-to-word"
          className="group flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-7 shadow-2xs transition hover:border-blue-300 hover:shadow-lg"
        >
          <div>
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-blue-600 text-white">
              <FileType2 className="h-6 w-6" />
            </div>
            <h2 className="mt-5 text-xl font-bold text-slate-900">PDF to Word</h2>
            <p className="mt-2 text-sm leading-relaxed text-slate-600">
              Convert PDFs into editable .DOCX documents keeping page sizes, columns, tables &amp;
              alignment.
            </p>
          </div>
          <div className="mt-6 inline-flex w-fit items-center gap-2 rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white transition group-hover:bg-blue-700">
            Convert to Word
            <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
          </div>
        </Link>

        <Link
          to="/word-to-pdf"
          className="group flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-7 shadow-2xs transition hover:border-indigo-300 hover:shadow-lg"
        >
          <div>
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-slate-800 text-white">
              <FileText className="h-6 w-6" />
            </div>
            <h2 className="mt-5 text-xl font-bold text-slate-900">Word to PDF</h2>
            <p className="mt-2 text-sm leading-relaxed text-slate-600">
              Convert .DOC / .DOCX files into selectable-text PDFs with tables, images &amp; page
              numbers.
            </p>
          </div>
          <div className="mt-6 inline-flex w-fit items-center gap-2 rounded-xl bg-slate-800 px-5 py-2.5 text-sm font-semibold text-white transition group-hover:bg-slate-900">
            Convert to PDF
            <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
          </div>
        </Link>

        <Link
          to="/edit-pdf"
          className="group flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-7 shadow-2xs transition hover:border-purple-300 hover:shadow-lg"
        >
          <div>
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-purple-600 text-white">
              <PenLine className="h-6 w-6" />
            </div>
            <h2 className="mt-5 text-xl font-bold text-slate-900">Edit PDF</h2>
            <p className="mt-2 text-sm leading-relaxed text-slate-600">
              Add text, images, shapes, highlights, stamps &amp; signatures — reorder, rotate or
              delete pages.
            </p>
          </div>
          <div className="mt-6 inline-flex w-fit items-center gap-2 rounded-xl bg-purple-600 px-5 py-2.5 text-sm font-semibold text-white transition group-hover:bg-purple-700">
            Edit PDF
            <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
          </div>
        </Link>

        <Link
          to="/zip-extractor"
          className="group flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-7 shadow-2xs transition hover:border-orange-300 hover:shadow-lg"
        >
          <div>
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-orange-600 text-white">
              <FolderArchive className="h-6 w-6" />
            </div>
            <h2 className="mt-5 text-xl font-bold text-slate-900">ZIP Extractor</h2>
            <p className="mt-2 text-sm leading-relaxed text-slate-600">
              Preview nested folders, search files, and safely extract all or selected files right
              in your browser.
            </p>
          </div>
          <div className="mt-6 inline-flex w-fit items-center gap-2 rounded-xl bg-orange-600 px-5 py-2.5 text-sm font-semibold text-white transition group-hover:bg-orange-700">
            Extract ZIP
            <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
          </div>
        </Link>

        <Link
          to="/zip-creator"
          className="group flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-7 shadow-2xs transition hover:border-lime-300 hover:shadow-lg"
        >
          <div>
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-lime-600 text-white">
              <FolderPlus className="h-6 w-6" />
            </div>
            <h2 className="mt-5 text-xl font-bold text-slate-900">ZIP Creator</h2>
            <p className="mt-2 text-sm leading-relaxed text-slate-600">
              Combine files and folders into one custom ZIP archive with folder management &amp;
              DEFLATE compression levels.
            </p>
          </div>
          <div className="mt-6 inline-flex w-fit items-center gap-2 rounded-xl bg-lime-600 px-5 py-2.5 text-sm font-semibold text-white transition group-hover:bg-lime-700">
            Create ZIP
            <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
          </div>
        </Link>

        <Link
          to="/qr-generator"
          className="group flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-7 shadow-2xs transition hover:border-emerald-300 hover:shadow-lg"
        >
          <div>
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-emerald-600 text-white">
              <QrCode className="h-6 w-6" />
            </div>
            <h2 className="mt-5 text-xl font-bold text-slate-900">QR Code Generator</h2>
            <p className="mt-2 text-sm leading-relaxed text-slate-600">
              Create HD vector SVG &amp; PNG QR codes for Links, WiFi networks, UPI payments &amp;
              plain text with custom colors and center logo.
            </p>
          </div>
          <div className="mt-6 inline-flex w-fit items-center gap-2 rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white transition group-hover:bg-emerald-700">
            Generate QR
            <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
          </div>
        </Link>
      </div>

      {/* Simple 3-item trust strip */}
      <div className="mt-14 grid grid-cols-1 gap-6 border-t border-slate-200 pt-10 text-center sm:grid-cols-3">
        <div className="flex flex-col items-center">
          <ShieldCheck className="h-6 w-6 text-emerald-600" />
          <h3 className="mt-2.5 text-sm font-semibold text-slate-900">Private on your device</h3>
          <p className="mt-1 text-xs text-slate-500">Your files never leave your computer or phone.</p>
        </div>
        <div className="flex flex-col items-center">
          <Zap className="h-6 w-6 text-indigo-600" />
          <h3 className="mt-2.5 text-sm font-semibold text-slate-900">Fast &amp; easy</h3>
          <p className="mt-1 text-xs text-slate-500">Drop your photos, pick options, and download.</p>
        </div>
        <div className="flex flex-col items-center">
          <Sparkles className="h-6 w-6 text-violet-600" />
          <h3 className="mt-2.5 text-sm font-semibold text-slate-900">No account needed</h3>
          <p className="mt-1 text-xs text-slate-500">Works immediately with images, PDF, Word &amp; ZIP files.</p>
        </div>
      </div>
    </div>
  );
}
