import { Link } from 'react-router-dom';
import { ShieldCheck, Cpu, Layers, Code2, ArrowRight } from 'lucide-react';
import { SocialLinks } from '../components/SocialLinks';

export function AboutPage() {
  return (
    <div className="mx-auto max-w-4xl px-4 py-12 sm:px-6 sm:py-16 lg:px-8">
      <div className="rounded-2xl border border-slate-200 bg-white p-8 shadow-sm sm:p-12">
        <span className="inline-flex items-center rounded-full bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-700">
          About Us
        </span>
        <h1 className="mt-4 text-3xl font-extrabold tracking-tight text-slate-900 sm:text-4xl">
          Fast, private image utilities built for everyone
        </h1>
        <p className="mt-4 text-base leading-relaxed text-slate-600">
          PixWeave was created with a simple goal: make everyday image resizing, compression,
          and PDF creation effortless, accurate, and completely private. Most online converters
          force you to upload personal photos or sensitive documents to remote servers. We do the
          opposite — every pixel is processed right inside your own web browser.
        </p>

        <div className="mt-10 grid grid-cols-1 gap-5 sm:grid-cols-2">
          <div className="rounded-xl border border-slate-100 bg-slate-50 p-5">
            <ShieldCheck className="h-6 w-6 text-emerald-600" />
            <h2 className="mt-3 text-sm font-bold text-slate-900">Privacy First</h2>
            <p className="mt-1 text-xs leading-relaxed text-slate-600">
              No cloud uploads, no tracking pixels, and no stored copies of your files.
            </p>
          </div>
          <div className="rounded-xl border border-slate-100 bg-slate-50 p-5">
            <Cpu className="h-6 w-6 text-indigo-600" />
            <h2 className="mt-3 text-sm font-bold text-slate-900">Modern Engine</h2>
            <p className="mt-1 text-xs leading-relaxed text-slate-600">
              Powered by HTML5 Canvas API, pdf-lib for real PDF generation, and JSZip for batch
              exports.
            </p>
          </div>
          <div className="rounded-xl border border-slate-100 bg-slate-50 p-5">
            <Layers className="h-6 w-6 text-violet-600" />
            <h2 className="mt-3 text-sm font-bold text-slate-900">No Hidden Limits</h2>
            <p className="mt-1 text-xs leading-relaxed text-slate-600">
              Combine multiple images into a single multi-page PDF without watermarks or accounts.
            </p>
          </div>
          <div className="rounded-xl border border-slate-100 bg-slate-50 p-5">
            <Code2 className="h-6 w-6 text-fuchsia-600" />
            <h2 className="mt-3 text-sm font-bold text-slate-900">Built by Miraj</h2>
            <p className="mt-1 text-xs leading-relaxed text-slate-600">
              Developed by Miraj, a Computer Science student &amp; developer focused on building
              fast, simple, and useful web tools.
            </p>
            <SocialLinks size="sm" showLabels className="mt-3" />
          </div>
        </div>

        <div className="mt-10 border-t border-slate-100 pt-8">
          <h2 className="text-lg font-bold text-slate-900">What you can do with PixWeave</h2>
          <ul className="mt-4 list-inside list-disc space-y-2 text-sm text-slate-600">
            <li>Resize, crop, collage &amp; convert photos across JPG, PNG, WEBP, GIF &amp; BMP with exact KB/MB targeting.</li>
            <li>Remove image backgrounds cleanly and export transparent or passport-sized color photos.</li>
            <li>Compress PDFs without blurring selectable text, merge multiple PDFs, or edit &amp; annotate pages directly.</li>
            <li>Convert PDF to editable Word (.DOCX), Word (.DOC/.DOCX) to PDF, and PDF pages to JPG/PNG images.</li>
            <li>Extract text from images (OCR in English, Hindi, Bengali &amp; more) and scan documents with auto-perspective correction.</li>
            <li>Create custom ZIP archives or safely preview and extract files from existing ZIP archives locally.</li>
          </ul>
        </div>

        <div className="mt-8 flex flex-wrap gap-3">
          <Link
            to="/resizer"
            className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-700"
          >
            Try Image Resizer
            <ArrowRight className="h-4 w-4" />
          </Link>
          <Link
            to="/pdf-compressor"
            className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-5 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"
          >
            Try PDF Compressor
          </Link>
        </div>
      </div>
    </div>
  );
}
