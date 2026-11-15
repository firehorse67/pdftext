import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { Footer } from './components/Footer';
import { Navbar } from './components/Navbar';
import { CompressPdfPage } from './pages/CompressPdfPage';
import { EditPdfPage } from './pages/EditPdfPage';
import { HomePage } from './pages/HomePage';
import { ImagesToPdfPage } from './pages/ImagesToPdfPage';
import { MergePdfPage } from './pages/MergePdfPage';
import { OcrPdfPage } from './pages/OcrPdfPage';
import { PageNumbersPdfPage } from './pages/PageNumbersPdfPage';
import { PdfNotesPage } from './pages/PdfNotesPage';
import { PdfToImagesPage } from './pages/PdfToImagesPage';
import { PdfToTextPage } from './pages/PdfToTextPage';
import { ProtectPdfPage } from './pages/ProtectPdfPage';
import { RearrangePdfPage } from './pages/RearrangePdfPage';
import { RedactPdfPage } from './pages/RedactPdfPage';
import { RemoveWatermarkPdfPage } from './pages/RemoveWatermarkPdfPage';
import { RotatePdfPage } from './pages/RotatePdfPage';
import { SignPdfPage } from './pages/SignPdfPage';
import { SplitPdfPage } from './pages/SplitPdfPage';
import { ToolPlaceholderPage } from './pages/ToolPlaceholderPage';
import { UnlockPdfPage } from './pages/UnlockPdfPage';
import { WatermarkPdfPage } from './pages/WatermarkPdfPage';

export function App() {
  return (
    <BrowserRouter>
      <div className="flex min-h-screen flex-col bg-slate-50 text-slate-900">
        <Navbar />
        <main className="flex-1">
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
        </main>
        <Footer />
      </div>
    </BrowserRouter>
  );
}

export default App;
