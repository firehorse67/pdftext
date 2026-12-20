# PDFTEXT.app

**Privacy-first, 100% browser-based PDF tools** with a flagship **PDF to Plain Text & Wiki Markdown** reconstruction engine built for searchable archives, personal wikis, and AI assistants.

Every tool runs locally in browser memory using **PDF.js**, **pdf-lib**, and **Tesseract.js (WebAssembly)** — **zero server uploads, zero cloud storage.**

**Use it online at [pdf.goreyapps.com](https://pdf.goreyapps.com)**, or install it on your computer (below). Online or installed, your files never leave your device. For sensitive documents, use an installed copy: it runs code you control, which changes only when you update it. The online copy counts visits with Google Analytics (through Google Tag Manager), which isn't sent your files or their names; copies you run yourself load nothing from the internet.

![PDFTEXT.app Screenshot](docs/screenshot.jpg)

---

## Highlights

- **Flagship PDF to Plain Text & Wiki Markdown (`/pdf-to-text`)**
  - Reconstructs wrapped sentences into clean paragraphs separated by blank lines, while preserving bullet points and numbered lists on separate lines.
  - Filters chart/graph labels, repeating page headers/footers, and mid-page sub-report banners automatically, with one-click custom strip phrase chips. Tables of figures (statements, invoices, accounts) are recognised by their layout and kept, with each amount beside its label.
  - **Wiki Markdown (`.md`)** mode formats multi-column PDF tables into Markdown pipe tables (`| Col 1 | Col 2 |`) and headings (`##`).
  - **Side-by-Side PDF Page Inspector** displays the rendered PDF page alongside the extracted text with Prev/Next navigation, one-click per-page text filtering, and cursor-to-page sync.
  - **Smart Section / AI Token Chunker** splits large 400+ page reports by headings or token limits (`4k`–`32k`) and exports numbered `.zip` bundles.
  - **Multi-File Batch Queue** exports individual `.txt`/`.md` files inside a `Batch .zip` or a single `Combined Corpus`.
- **18 In-Browser PDF Tools**: Complete Convert, Organize, Optimize, and Security workflows, plus a standalone **PDF Viewer** PWA & default desktop PDF reader.
- **Offline PWA Support**: Registers a local Service Worker and dedicated manifests (`/manifest.webmanifest` for **PDF Tools**, `/manifest-viewer.webmanifest` for **PDF Viewer**) for offline launch and standalone desktop windows.

---

## All 18 Included Tools

| Category | Tools |
| :--- | :--- |
| **Convert** | **PDF to Plain Text / Wiki Markdown**, **PDF to Images** (PNG/JPG), **Images to PDF** (JPG/PNG/WebP), **OCR PDF** (`English`, `French`, `German`, `Spanish` via WebAssembly Tesseract, with page straightening, column and table layout, and rejoined paragraphs) |
| **Organize** | **PDF Viewer & Notes** (fast scroll/single reader, text search, sticky-note annotations saved inside `/Annots`), **Edit PDF** (edit existing text lines, add text boxes, highlights, whiteout, stamps, AcroForm filling), **Merge PDF**, **Split PDF** (ranges or `.zip` per page), **Rotate PDF**, **Rearrange Pages**, **Page Numbers** |
| **Optimize** | **Compress PDF** (Lossless structure optimization, Balanced / Maximum raster compression, metadata stripping) |
| **Security & Signing** | **Sign PDF** (draw/type + click-to-place page preview), **Redact PDF** (interactive box drawing + keyword search + page flattening & metadata scrub), **Watermark PDF**, **Remove Watermark PDF**, **Protect PDF**, **Unlock PDF** |

Read the complete step-by-step guide in the **[User Manual (`docs/USER_MANUAL.md`)](docs/USER_MANUAL.md)**.

---

## Installation & Running Locally

### Prerequisites

- **Node.js 18+** and **npm**
- **Git** (optional, or download the repository ZIP)
- Modern browser (Chrome, Chromium, Edge, Brave, or Firefox)

---

### Linux (Fedora, Ubuntu / Debian, Arch)

1. **Clone, install dependencies, and build:**

   ```bash
   git clone https://github.com/firehorse67/pdftext.git
   cd pdftext
   npm install
   npm run build
   ```

2. **Start the local production preview server:**

   ```bash
   npm run preview -- --host 127.0.0.1 --port 4173
   ```

   Open `http://127.0.0.1:4173` in your browser.

3. **Optional — Install Desktop Icon, App Menu Entry & Standalone Window Launcher (KDE Plasma / GNOME):**

   ```bash
   chmod +x scripts/install-desktop-icon.sh
   bash scripts/install-desktop-icon.sh
   ```

   This installs:
   - `~/.local/bin/pdftext-launch` and `~/.local/bin/pdf-viewer-launch` (automatically start the background `vite preview` server on `127.0.0.1:4173` if needed and open **PDF Tools** or **PDF Viewer & Notes** in a standalone Chrome/Chromium window. If PDF Viewer is installed as a Chrome app, opened `.pdf` files are handed to it directly; otherwise a uniquely named temporary copy is served once and deleted after a minute),
   - `#00bd00` SVG/PNG icons in `~/.local/share/icons/hicolor/`,
   - Desktop and Application Menu shortcuts (`~/Desktop/pdftext.desktop`, `~/.local/share/applications/pdftext.desktop`, `~/Desktop/pdf-viewer.desktop`, and `~/.local/share/applications/pdf-viewer.desktop`), and
   - Registers **PDF Viewer** (`pdf-viewer.desktop`) as the default `application/pdf` handler via `xdg-mime`.

---

### Windows 10 / 11

1. **Install prerequisites** (PowerShell):

   ```powershell
   winget install Git.Git OpenJS.NodeJS.LTS
   ```

   Then open a new PowerShell window. Chrome or Edge is also needed.

2. **Clone, install dependencies and build:**

   ```powershell
   git clone https://github.com/firehorse67/pdftext.git PDFtext
   cd PDFtext
   npm.cmd install
   npm.cmd run build
   ```

   (`npm.cmd` works even when PowerShell's execution policy blocks `npm`. Alternatively run
   `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` once and use `npm`.)

3. **Run the setup script:**

   ```powershell
   powershell -ExecutionPolicy Bypass -File scripts\install-windows.ps1
   ```

   It adds a Startup entry that runs the local server (`127.0.0.1:4173`) hidden at login and
   starts it now. It then opens **PDF Viewer** (at `localhost:4173/pdf-notes`) and **PDF Tools**
   (at `127.0.0.1:4173`) in Chrome/Edge: click the **Install** icon in the address bar in each.
   The two hosts are deliberate: as separate origins they install as separate apps. That creates the Start menu entries, and the
   script adds desktop shortcuts once it sees them. Finally it opens **Settings → Default apps**,
   where you can choose **PDF Viewer** for `.pdf` files. Use `-NoAutostart` to skip the
   Startup entry. Re-running the script is safe; it skips apps that are already installed.

4. **Updating:** run **Update PDFtext** from the Start menu (added by the setup script), or
   `powershell -ExecutionPolicy Bypass -File scripts\install-windows.ps1 -Update`. It stops the
   server, pulls the latest code, installs dependencies exactly as locked (`npm ci`), rebuilds,
   and restarts the server. Then reopen the apps.

---

### Hosting on Cloudflare (iPad, Android and other devices)

The public copy at [pdf.goreyapps.com](https://pdf.goreyapps.com) is hosted on Cloudflare as static files, with no server code. PDFs still never leave the device: Cloudflare only sends the app's code. On that host only, `public/analytics.js` loads Google Tag Manager (`GTM-T686C64L`) for visit statistics, and the Content Security Policy allows Google Tag Manager and Analytics; anywhere else the script does nothing. `wrangler.jsonc` and `public/_headers` hold the settings. To host your own copy:

1. **Connect the repository.** In the Cloudflare dashboard, open **Workers & Pages**, choose **Create**, then **Import a repository**, and connect GitHub. Allow access to this repository only.
2. **Build settings.** Name the project as you like, and set the same name as `name` in `wrangler.jsonc`. Keep the production branch as `main`, the build command as `npm run build` and the deploy command as `npx wrangler deploy`. Each merge to `main` then goes live, and other branches get their own preview addresses.
3. **Keep previews private.** In the Worker's **Access** tab, enable Cloudflare Access with the scope **Previews only**, and a policy that allows only you (such as **Cloudflare account** members). Preview addresses then ask for a sign-in, while the main site stays public. Keep previews switched on under **Domains**, so pull request previews can be opened.
4. **Add your own address (optional).** With the domain's DNS on Cloudflare, open the Worker's **Domains** tab, choose **Add Domain** and enter a subdomain, such as `pdf.example.com`. Cloudflare creates the DNS record and certificate. Choose **Production and Preview**, so each branch also gets a private preview address, such as `my-branch.pdf.example.com`. You can then switch off both `workers.dev` addresses.
5. **Install it.** On an iPad, open the site in Safari and use **Share**, then **Add to Home Screen**; on Android, use Chrome's **Install app**. Do the same at `/pdf-notes` for PDF Viewer. Installed apps work offline once opened.

To make the whole site private instead, choose the scope **All traffic** in step 3. Cloudflare's one-click Access covers the `workers.dev` and preview addresses, but not addresses added in step 4, so protect those with an Access application in **Zero Trust** too, or leave them out.

On tablets and phones, each result has a **Share** button beside **Download**. It opens the device's share sheet, for example to save to Files or Google Drive, AirDrop, or attach to an email. It appears only where the browser can share that kind of file, so it isn't shown on Linux desktops.

## Development & Testing

```bash
npm run dev           # Start Vite development server with HMR (default port 5173)
npm test              # Run the Vitest suite (121 tests: engines, encryption, structure, worker protocol)
npm run lint          # oxlint (correctness, React hooks, TypeScript, import rules)
npm run format        # Prettier (format:check to verify only)
npm run check         # lint + format:check + type-check + tests (what CI runs, minus build/audit)
npm run build         # Type-check with TypeScript 7 and build dist/
```

GitHub Actions runs lint, formatting, type-check, tests, build and `npm audit` on every pull request and push to `main`.

### Architecture notes

- **One engine module per tool** in `src/lib/suite/` (re-exported from `src/lib/pdfSuiteEngine.ts`); PDF encryption lives in `src/lib/pdfEncryption.ts`.
- **Engines run in a Web Worker.** `src/lib/engineClient.ts` exposes the pdf-lib engines and text extraction with their usual signatures but runs them in `src/workers/pdfEngine.worker.ts`, so large PDFs don't freeze the window. Rendering that needs a canvas (thumbnails, page images, flattening) stays on the main thread. Pages import processing functions from `engineClient`, and types and synchronous helpers from the engine modules. Each PDF crosses to the worker once (read straight from the opened file where possible) and is then referenced by id, so large files aren't copied on every operation.
- **Opening files:** entry points pass every opened PDF through `preparePdfForTools()` (`src/lib/pdfAccess.ts`), which decrypts password-protected files after prompting.
- **Open PDFs with `openPdfDocument()`** from `src/lib/pdfWorker.ts` and release them with `loadingTask.destroy()`.
- **Text added to PDFs** goes through `TextFonts` (`src/lib/suite/textFonts.ts`), which embeds extra fonts for text the built-in PDF fonts can't show. Droid Sans Fallback (Apache-2.0) is in `assets/fonts/`; Nanum Gothic (OFL-1.1) comes from npm.
- **Production builds** add a Content Security Policy (inline scripts allowed by hash), copy the OCR engine and language data into `dist/ocr/` and pdf.js decoders, character maps and fonts into `dist/pdfjs/`, and inject the asset list into the service worker for offline use; see `vite.config.ts`.

---

## Privacy & Technical Security Notes

- **Local Processing**: All PDF bytes remain inside browser memory (`ArrayBuffer`). Even the local Node/Vite server only delivers static assets.
- **Content Security Policy**: Production builds only allow scripts and connections to the app itself. OCR's Tesseract engine and English/French/German/Spanish language data are served by the app (copied from npm packages at build time), so nothing is fetched from a CDN.
- **Redact PDF**: Use the default **Secure** output, which flattens every page to an image (choose 100–300 dpi) and scrubs metadata, so the redacted text is destroyed. **Cover only** just draws black boxes and leaves the text underneath extractable; the app labels it as not secure.
- **Protect & Unlock PDF**: Encrypts PDFs with the standard PDF password security handler, so Adobe Acrobat, Okular, Chrome, Firefox, Edge and other viewers prompt for the password on open. **AES-256** (revision 6, any Unicode password) is the default; **RC4 128-bit** is offered for very old readers, but it is weak, so use long passwords with it. The whole document is kept (bookmarks, forms, attachments, metadata unless scrubbing is on). If no separate permissions password is set, a random one is used so print/copy restrictions stay in force; accessibility text extraction is always allowed. **Unlock PDF** decrypts AES-256, AES-128 and RC4 (40/128-bit) PDFs from any app with the user or owner password, including files that use object streams, keeps the full document structure, and still opens legacy `PDFTextLockV1` files. Certificate-secured PDFs (`Adobe.PubSec`) are not supported.

---

## Documentation

- [User Manual (Markdown — ready for Wiki import)](docs/USER_MANUAL.md)
