import { Suspense, lazy, useEffect } from 'react';
import { Loader2 } from 'lucide-react';
import { BrowserRouter, Route, Routes, useLocation } from 'react-router-dom';
import { Footer } from './components/Footer';
import { Navbar } from './components/Navbar';
import { PasswordPromptHost } from './components/PasswordPromptHost';
import { RouteErrorBoundary } from './components/RouteErrorBoundary';
import { pageMeta } from './data/pageMeta';
import { HomePage } from './pages/HomePage';

const PdfToTextPage = lazy(() =>
  import('./pages/PdfToTextPage').then((m) => ({ default: m.PdfToTextPage })),
);
const EditPdfPage = lazy(() =>
  import('./pages/EditPdfPage').then((m) => ({ default: m.EditPdfPage })),
);
const PdfNotesPage = lazy(() =>
  import('./pages/PdfNotesPage').then((m) => ({ default: m.PdfNotesPage })),
);
const MergePdfPage = lazy(() =>
  import('./pages/MergePdfPage').then((m) => ({ default: m.MergePdfPage })),
);
const SplitPdfPage = lazy(() =>
  import('./pages/SplitPdfPage').then((m) => ({ default: m.SplitPdfPage })),
);
const RotatePdfPage = lazy(() =>
  import('./pages/RotatePdfPage').then((m) => ({ default: m.RotatePdfPage })),
);
const RearrangePdfPage = lazy(() =>
  import('./pages/RearrangePdfPage').then((m) => ({ default: m.RearrangePdfPage })),
);
const PageNumbersPdfPage = lazy(() =>
  import('./pages/PageNumbersPdfPage').then((m) => ({ default: m.PageNumbersPdfPage })),
);
const CompressPdfPage = lazy(() =>
  import('./pages/CompressPdfPage').then((m) => ({ default: m.CompressPdfPage })),
);
const PdfToImagesPage = lazy(() =>
  import('./pages/PdfToImagesPage').then((m) => ({ default: m.PdfToImagesPage })),
);
const ImagesToPdfPage = lazy(() =>
  import('./pages/ImagesToPdfPage').then((m) => ({ default: m.ImagesToPdfPage })),
);
const OcrPdfPage = lazy(() =>
  import('./pages/OcrPdfPage').then((m) => ({ default: m.OcrPdfPage })),
);
const WatermarkPdfPage = lazy(() =>
  import('./pages/WatermarkPdfPage').then((m) => ({ default: m.WatermarkPdfPage })),
);
const RemoveWatermarkPdfPage = lazy(() =>
  import('./pages/RemoveWatermarkPdfPage').then((m) => ({ default: m.RemoveWatermarkPdfPage })),
);
const SignPdfPage = lazy(() =>
  import('./pages/SignPdfPage').then((m) => ({ default: m.SignPdfPage })),
);
const ProtectPdfPage = lazy(() =>
  import('./pages/ProtectPdfPage').then((m) => ({ default: m.ProtectPdfPage })),
);
const UnlockPdfPage = lazy(() =>
  import('./pages/UnlockPdfPage').then((m) => ({ default: m.UnlockPdfPage })),
);
const RedactPdfPage = lazy(() =>
  import('./pages/RedactPdfPage').then((m) => ({ default: m.RedactPdfPage })),
);
const ToolPlaceholderPage = lazy(() =>
  import('./pages/ToolPlaceholderPage').then((m) => ({ default: m.ToolPlaceholderPage })),
);

function RoutedPages() {
  const location = useLocation();
  useEffect(() => {
    document.title = pageMeta(location.pathname).title;
  }, [location.pathname]);
  return (
    <RouteErrorBoundary resetKey={location.pathname}>
      <Suspense
        fallback={
          <div className="flex min-h-[50vh] items-center justify-center">
            <Loader2 className="h-7 w-7 animate-spin text-brand" />
          </div>
        }
      >
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/pdf-to-text" element={<PdfToTextPage />} />
          <Route path="/edit-pdf" element={<EditPdfPage />} />
          <Route path="/pdf-notes" element={<PdfNotesPage />} />
          <Route path="/merge-pdf" element={<MergePdfPage />} />
          <Route path="/split-pdf" element={<SplitPdfPage />} />
          <Route path="/rotate-pdf" element={<RotatePdfPage />} />
          <Route path="/rearrange-pdf" element={<RearrangePdfPage />} />
          <Route path="/page-numbers-pdf" element={<PageNumbersPdfPage />} />
          <Route path="/compress-pdf" element={<CompressPdfPage />} />
          <Route path="/pdf-to-images" element={<PdfToImagesPage />} />
          <Route path="/images-to-pdf" element={<ImagesToPdfPage />} />
          <Route path="/ocr-pdf" element={<OcrPdfPage />} />
          <Route path="/watermark-pdf" element={<WatermarkPdfPage />} />
          <Route path="/remove-watermark-pdf" element={<RemoveWatermarkPdfPage />} />
          <Route path="/sign-pdf" element={<SignPdfPage />} />
          <Route path="/protect-pdf" element={<ProtectPdfPage />} />
          <Route path="/unlock-pdf" element={<UnlockPdfPage />} />
          <Route path="/redact-pdf" element={<RedactPdfPage />} />
          <Route path="/:toolSlug" element={<ToolPlaceholderPage />} />
        </Routes>
      </Suspense>
    </RouteErrorBoundary>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <div className="flex min-h-screen flex-col bg-slate-50 text-slate-900">
        <Navbar />
        <main className="flex-1">
          <RoutedPages />
        </main>
        <Footer />
        <PasswordPromptHost />
      </div>
    </BrowserRouter>
  );
}

export default App;
