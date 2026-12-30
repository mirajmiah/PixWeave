import { ShieldCheck } from 'lucide-react';

export function PrivacyPage() {
  return (
    <div className="mx-auto max-w-4xl px-4 py-12 sm:px-6 sm:py-16 lg:px-8">
      <div className="rounded-2xl border border-slate-200 bg-white p-8 shadow-sm sm:p-12">
        <div className="inline-flex items-center gap-2 rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700">
          <ShieldCheck className="h-3.5 w-3.5" />
          Privacy Policy
        </div>
        <h1 className="mt-4 text-3xl font-extrabold tracking-tight text-slate-900">
          Your files stay strictly on your device
        </h1>
        <p className="mt-2 text-xs text-slate-500">Last updated: December 30, 2026</p>

        <div className="mt-8 space-y-6 text-sm leading-relaxed text-slate-600">
          <section>
            <h2 className="text-base font-bold text-slate-900">1. Local Browser Processing</h2>
            <p className="mt-2">
              PixWeave processes all uploaded images directly in your web browser using the
              HTML5 Canvas API, pdf-lib, and JSZip. Your images, resized outputs, and generated PDF
              documents are never transmitted to or stored on our servers.
            </p>
          </section>

          <section>
            <h2 className="text-base font-bold text-slate-900">2. Data Collection</h2>
            <p className="mt-2">
              We do not require account registration and we do not collect personal files, image
              metadata, or document contents. When you close or refresh the browser tab, all
              temporary object URLs and in-memory image buffers are automatically released.
            </p>
          </section>

          <section>
            <h2 className="text-base font-bold text-slate-900">3. Temporary Memory Usage</h2>
            <p className="mt-2">
              To display previews and allow instant downloads, PixWeave creates temporary browser
              object URLs (`URL.createObjectURL`). These URLs exist only inside your current browser
              session and are revoked when images are removed or cleared.
            </p>
          </section>

          <section>
            <h2 className="text-base font-bold text-slate-900">4. Contact Form</h2>
            <p className="mt-2">
              Any details entered in the Contact page are used solely to help you prepare a message
              and are not automatically transmitted to third-party marketing services.
            </p>
          </section>

          <section>
            <h2 className="text-base font-bold text-slate-900">5. Policy Updates</h2>
            <p className="mt-2">
              If we introduce new features or update our privacy practices, we will revise this page
              and update the date listed above.
            </p>
          </section>
        </div>
      </div>
    </div>
  );
}
