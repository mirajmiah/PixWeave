import { FileCheck } from 'lucide-react';

export function TermsPage() {
  return (
    <div className="mx-auto max-w-4xl px-4 py-12 sm:px-6 sm:py-16 lg:px-8">
      <div className="rounded-2xl border border-slate-200 bg-white p-8 shadow-sm sm:p-12">
        <div className="inline-flex items-center gap-2 rounded-full bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-700">
          <FileCheck className="h-3.5 w-3.5" />
          Terms of Service
        </div>
        <h1 className="mt-4 text-3xl font-extrabold tracking-tight text-slate-900">
          Terms of Service
        </h1>
        <p className="mt-2 text-xs text-slate-500">Last updated: December 30, 2026</p>

        <div className="mt-8 space-y-6 text-sm leading-relaxed text-slate-600">
          <section>
            <h2 className="text-base font-bold text-slate-900">1. Acceptance of Terms</h2>
            <p className="mt-2">
              By accessing and using PixWeave, you agree to be bound by these Terms of Service.
              If you do not agree with any part of these terms, please do not use the application.
            </p>
          </section>

          <section>
            <h2 className="text-base font-bold text-slate-900">2. Use of Tools</h2>
            <p className="mt-2">
              PixWeave is provided free of charge for lawful personal and commercial image
              resizing, compression, format conversion, and PDF document creation. You are solely
              responsible for ensuring that you have the right to process and distribute any images
              you load into the application.
            </p>
          </section>

          <section>
            <h2 className="text-base font-bold text-slate-900">3. Ownership of Content</h2>
            <p className="mt-2">
              You retain 100% ownership and copyright of all images and PDF documents you create
              with PixWeave. Because processing happens locally in your browser, we never claim
              any license or access to your files.
            </p>
          </section>

          <section>
            <h2 className="text-base font-bold text-slate-900">4. Browser Limitations &amp; Warranty</h2>
            <p className="mt-2">
              The application is provided &ldquo;as is&rdquo; without warranties of any kind.
              Performance and maximum image dimensions depend on your device memory and browser
              capabilities. Always verify critical output files before discarding your originals.
            </p>
          </section>

          <section>
            <h2 className="text-base font-bold text-slate-900">5. Changes to Service</h2>
            <p className="mt-2">
              We may improve, modify, or discontinue features at any time without prior notice.
            </p>
          </section>
        </div>
      </div>
    </div>
  );
}
