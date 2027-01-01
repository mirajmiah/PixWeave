import { Link } from 'react-router-dom';
import { ShieldCheck } from 'lucide-react';
import { BrandLogo } from './BrandLogo';
import { SocialLinks } from './SocialLinks';

export function Footer() {
  const year = new Date().getFullYear();

  return (
    <footer className="border-t border-slate-200 bg-white">
      <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 gap-8 md:grid-cols-4">
          <div className="md:col-span-2">
            <Link to="/" className="inline-flex items-center" aria-label="PixWeave Home">
              <BrandLogo size="sm" />
            </Link>
            <p className="mt-3 max-w-md text-sm leading-relaxed text-slate-500">
              Resize, crop, compress, scan, extract text, and convert images, PDFs, Word docs &amp;
              ZIP archives — directly in your browser with zero server uploads.
            </p>
            <div className="mt-4 inline-flex items-center gap-2 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-medium text-emerald-700">
              <ShieldCheck className="h-3.5 w-3.5" />
              100% Local &amp; Private Processing
            </div>
            <div className="mt-5">
              <SocialLinks size="sm" />
            </div>
          </div>

          <div>
            <h3 className="text-xs font-semibold tracking-wider text-slate-900 uppercase">
              Tools
            </h3>
            <ul className="mt-4 grid grid-cols-2 gap-x-4 gap-y-2 text-xs sm:text-sm">
              <li>
                <Link to="/resizer" className="text-slate-600 transition hover:text-indigo-600">
                  Image Resizer
                </Link>
              </li>
              <li>
                <Link to="/cropper" className="text-slate-600 transition hover:text-indigo-600">
                  Image Cropper
                </Link>
              </li>
              <li>
                <Link to="/image-to-pdf" className="text-slate-600 transition hover:text-indigo-600">
                  Image to PDF Converter
                </Link>
              </li>
              <li>
                <Link to="/pdf-compressor" className="text-slate-600 transition hover:text-indigo-600">
                  PDF Compressor
                </Link>
              </li>
              <li>
                <Link to="/bg-remover" className="text-slate-600 transition hover:text-indigo-600">
                  Background Remover
                </Link>
              </li>
              <li>
                <Link to="/collage-maker" className="text-slate-600 transition hover:text-indigo-600">
                  Image Collage Maker
                </Link>
              </li>
              <li>
                <Link to="/pdf-to-image" className="text-slate-600 transition hover:text-indigo-600">
                  PDF to JPG / PNG
                </Link>
              </li>
              <li>
                <Link to="/ocr" className="text-slate-600 transition hover:text-indigo-600">
                  Image to Text (OCR)
                </Link>
              </li>
              <li>
                <Link to="/document-scanner" className="text-slate-600 transition hover:text-indigo-600">
                  Document Scanner
                </Link>
              </li>
              <li>
                <Link to="/merge-pdf" className="text-slate-600 transition hover:text-indigo-600">
                  Merge PDF
                </Link>
              </li>
              <li>
                <Link to="/split-pdf" className="text-slate-600 transition hover:text-indigo-600">
                  Split PDF
                </Link>
              </li>
              <li>
                <Link to="/pdf-to-word" className="text-slate-600 transition hover:text-indigo-600">
                  PDF to Word
                </Link>
              </li>
              <li>
                <Link to="/word-to-pdf" className="text-slate-600 transition hover:text-indigo-600">
                  Word to PDF
                </Link>
              </li>
              <li>
                <Link to="/edit-pdf" className="text-slate-600 transition hover:text-indigo-600">
                  Edit PDF
                </Link>
              </li>
              <li>
                <Link to="/zip-extractor" className="text-slate-600 transition hover:text-indigo-600">
                  ZIP Extractor
                </Link>
              </li>
              <li>
                <Link to="/zip-creator" className="text-slate-600 transition hover:text-indigo-600">
                  ZIP Creator
                </Link>
              </li>
              <li>
                <Link to="/qr-generator" className="text-slate-600 transition hover:text-indigo-600">
                  QR Code Generator
                </Link>
              </li>
              <li>
                <Link to="/" className="text-slate-600 transition hover:text-indigo-600">
                  Home
                </Link>
              </li>
            </ul>
          </div>

          <div>
            <h3 className="text-xs font-semibold tracking-wider text-slate-900 uppercase">
              Company &amp; Legal
            </h3>
            <ul className="mt-4 space-y-2.5 text-sm">
              <li>
                <Link to="/about" className="text-slate-600 transition hover:text-indigo-600">
                  About Us
                </Link>
              </li>
              <li>
                <Link to="/privacy" className="text-slate-600 transition hover:text-indigo-600">
                  Privacy Policy
                </Link>
              </li>
              <li>
                <Link to="/terms" className="text-slate-600 transition hover:text-indigo-600">
                  Terms of Service
                </Link>
              </li>
              <li>
                <Link to="/contact" className="text-slate-600 transition hover:text-indigo-600">
                  Contact
                </Link>
              </li>
            </ul>
          </div>
        </div>

        <div className="mt-10 flex flex-col items-center justify-between gap-4 border-t border-slate-100 pt-6 text-xs text-slate-500 sm:flex-row">
          <p>&copy; {year} PixWeave. All rights reserved.</p>
          <p>Fast, private, browser-based image &amp; PDF tools.</p>
        </div>
      </div>
    </footer>
  );
}
