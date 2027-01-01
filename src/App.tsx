import { useCallback, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { Analytics } from '@vercel/analytics/react';
import { useEffect } from 'react';
import { Layout } from './components/Layout';
import { ToastContainer } from './components/Toast';
import { ToastMessage } from './types/image';
import { createId } from './utils/format';
import { HomePage } from './pages/HomePage';
import { ResizerPage } from './pages/ResizerPage';
import { PdfConverterPage } from './pages/PdfConverterPage';
import { PdfCompressorPage } from './pages/PdfCompressorPage';
import { BgRemoverPage } from './pages/BgRemoverPage';
import { CollageMakerPage } from './pages/CollageMakerPage';
import { PdfToImagePage } from './pages/PdfToImagePage';
import { OcrPage } from './pages/OcrPage';
import { DocumentScannerPage } from './pages/DocumentScannerPage';
import { MergePdfPage } from './pages/MergePdfPage';
import { SplitPdfPage } from './pages/SplitPdfPage';
import { PdfToWordPage } from './pages/PdfToWordPage';
import { WordToPdfPage } from './pages/WordToPdfPage';
import { EditPdfPage } from './pages/EditPdfPage';
import { ZipExtractorPage } from './pages/ZipExtractorPage';
import { ZipCreatorPage } from './pages/ZipCreatorPage';
import { ImageCropperPage } from './pages/ImageCropperPage';
import { QrGeneratorPage } from './pages/QrGeneratorPage';
import { AboutPage } from './pages/AboutPage';
import { PrivacyPage } from './pages/PrivacyPage';
import { TermsPage } from './pages/TermsPage';
import { ContactPage } from './pages/ContactPage';

function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, [pathname]);
  return null;
}

export function App() {
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const handleNotify = useCallback(
    (type: ToastMessage['type'], title: string, description?: string) => {
      const id = createId();
      setToasts((prev) => [...prev.slice(-3), { id, type, title, description }]);
    },
    []
  );

  const handleDismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  return (
    <BrowserRouter>
      <ScrollToTop />
      <Layout>
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/resizer" element={<ResizerPage onNotify={handleNotify} />} />
          <Route path="/image-to-pdf" element={<PdfConverterPage onNotify={handleNotify} />} />
          <Route path="/pdf-compressor" element={<PdfCompressorPage onNotify={handleNotify} />} />
          <Route path="/pdf-resizer" element={<Navigate to="/pdf-compressor" replace />} />
          <Route path="/bg-remover" element={<BgRemoverPage onNotify={handleNotify} />} />
          <Route path="/collage-maker" element={<CollageMakerPage onNotify={handleNotify} />} />
          <Route path="/pdf-to-image" element={<PdfToImagePage onNotify={handleNotify} />} />
          <Route path="/ocr" element={<OcrPage onNotify={handleNotify} />} />
          <Route path="/document-scanner" element={<DocumentScannerPage onNotify={handleNotify} />} />
          <Route path="/merge-pdf" element={<MergePdfPage onNotify={handleNotify} />} />
          <Route path="/split-pdf" element={<SplitPdfPage onNotify={handleNotify} />} />
          <Route path="/pdf-to-word" element={<PdfToWordPage onNotify={handleNotify} />} />
          <Route path="/word-to-pdf" element={<WordToPdfPage onNotify={handleNotify} />} />
          <Route path="/edit-pdf" element={<EditPdfPage onNotify={handleNotify} />} />
          <Route path="/zip-extractor" element={<ZipExtractorPage onNotify={handleNotify} />} />
          <Route path="/zip-creator" element={<ZipCreatorPage onNotify={handleNotify} />} />
          <Route path="/cropper" element={<ImageCropperPage onNotify={handleNotify} />} />
          <Route path="/qr-generator" element={<QrGeneratorPage onNotify={handleNotify} />} />
          <Route path="/about" element={<AboutPage />} />
          <Route path="/privacy" element={<PrivacyPage />} />
          <Route path="/terms" element={<TermsPage />} />
          <Route path="/contact" element={<ContactPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Layout>
      <ToastContainer toasts={toasts} onDismiss={handleDismissToast} />
      <Analytics />
    </BrowserRouter>
  );
}

export default App;
