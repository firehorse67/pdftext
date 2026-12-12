# PDFTEXT.app User Manual

**PDFTEXT.app** is a privacy-first, 100% browser-based PDF toolkit modeled for fast local workflows. Every conversion, redaction, signature, merge, split, OCR pass, and text extraction executes directly inside your browser's memory via **PDF.js**, **pdf-lib**, and **Tesseract.js (WebAssembly)** — your PDF files never leave your computer.

---

## Table of Contents

1. [Privacy & Architecture](#1-privacy--architecture)
2. [Installation & Desktop App Setup (Linux & Windows)](#2-installation--desktop-app-setup-linux--windows)
3. [PDF to Plain Text & Wiki Markdown (Flagship Tool)](#3-pdf-to-plain-text--wiki-markdown-flagship-tool)
4. [All 18 PDF Tools Reference](#4-all-18-pdf-tools-reference)
5. [Tips & Troubleshooting](#5-tips--troubleshooting)

---

## 1. Privacy & Architecture

- **Zero Server Uploads**: Dropping or selecting PDFs loads the bytes into local browser memory (`ArrayBuffer`). Even when running locally on `http://127.0.0.1:4173`, the lightweight Vite server only serves the static HTML/JS/WASM bundle; no PDF contents are transmitted over HTTP.
- **Offline PWA Support**: Once visited, the production build registers a Service Worker (`/sw.js`) that caches the application shell and downloaded Tesseract OCR language data so PDFTEXT.app keeps working offline.
- **Standalone Desktop Window**: On both Linux and Windows, PDFTEXT.app can be opened in Chrome/Chromium/Edge `--app` mode or installed as a Progressive Web App (PWA) so it behaves like a native desktop utility without browser tab clutter.

---

## 2. Installation & Desktop App Setup (Linux & Windows)

### Prerequisites

- **Node.js 18+** and **npm** (included with Node.js)
- **Git** (optional, if cloning rather than downloading the ZIP)
- **Modern Chromium-based browser or Firefox** (Google Chrome, Chromium, Microsoft Edge, Brave, or Firefox)

---

### Linux (Fedora, Ubuntu/Debian, Arch)

#### 1. Clone, Install Dependencies, and Build

```bash
git clone https://github.com/firehorse67/pdftext.git
cd pdftext
npm install
npm run build
```

#### 2. Run Locally

For everyday use, serve the optimized production build locally:

```bash
npm run preview -- --host 127.0.0.1 --port 4173
```

Then open `http://127.0.0.1:4173` in your browser. *(For active code development with hot reload, run `npm run dev` on port `5173` instead.)*

#### 3. Install Desktop Shortcuts, PDF Viewer App & Default PDF Handler

The repository includes an installer script that sets up:
- `~/.local/bin/pdftext-launch` and `~/.local/bin/pdf-viewer-launch` (automatically start the background `vite preview` server on `127.0.0.1:4173` if not already running, then launch **PDF Tools** or **PDF Viewer** in a standalone Chrome/Chromium window; `pdf-viewer-launch %f` stages any double-clicked `.pdf` locally and opens it directly in `/pdf-notes`),
- `#00bd00` SVG/PNG icons in `~/.local/share/icons/hicolor/`,
- Desktop and Application Menu entries (`pdftext.desktop` and `pdf-viewer.desktop` in `~/.local/share/applications/` and `~/Desktop/` for KDE Plasma / GNOME), and
- Sets **PDF Viewer** (`pdf-viewer.desktop`) as the default desktop handler for `application/pdf` via `xdg-mime`.

```bash
chmod +x scripts/install-desktop-icon.sh
bash scripts/install-desktop-icon.sh
```

> **Tip (Standalone Chrome PWAs):** Opening `http://127.0.0.1:4173` offers installing **PDFtext** (`/manifest.webmanifest`), while opening `http://127.0.0.1:4173/pdf-notes` offers installing **PDF Viewer** (`/manifest-viewer.webmanifest`) as its own standalone PWA with `file_handlers` support. Re-running `bash scripts/install-desktop-icon.sh` automatically links both desktop launchers to any installed Chrome App IDs.

#### 4. Restarting the Background Preview Server (after `git pull` / rebuild)

```bash
cd /path/to/pdftext
fuser -k 4173/tcp 2>/dev/null || true
npm run build
~/.local/bin/pdftext-launch
```

---

### Windows 10 / 11

#### 1. Install Prerequisites

1. Download and install **Node.js LTS** from [nodejs.org](https://nodejs.org/).
2. Install **Git for Windows** from [git-scm.com](https://git-scm.com/) (or download the repository ZIP from GitHub and extract it).

#### 2. Clone, Install, and Build (PowerShell)

```powershell
git clone https://github.com/firehorse67/pdftext.git
cd pdftext
npm install
npm run build
```

#### 3. Start the Local Server

```powershell
npm run preview -- --host 127.0.0.1 --port 4173
```

Open `http://127.0.0.1:4173` in **Microsoft Edge** or **Google Chrome**.

#### 4. Install as a Windows Desktop Web App

- **Google Chrome**: Visit `http://127.0.0.1:4173`, click the **Install PDFtext** icon in the address bar (or **Menu -> Cast, save, and share -> Install page as app...**), and pin it to the Start Menu or Desktop.
- **Microsoft Edge**: Visit `http://127.0.0.1:4173`, click **Settings and more (`...`) -> Apps -> Install this site as an app**.

#### 5. Optional One-Click Windows Launcher (`pdftext-launch.bat`)

Create a `pdftext-launch.bat` file in your `pdftext` folder (or point a Desktop shortcut to it with a custom `.ico`) so double-clicking starts the server silently in the background and opens an Edge/Chrome app window:

```bat
@echo off
cd /d "%~dp0"
powershell -NoProfile -Command "if (-not (Test-NetConnection -ComputerName 127.0.0.1 -Port 4173 -InformationLevel Quiet)) { Start-Process -WindowStyle Hidden -FilePath 'cmd.exe' -ArgumentList '/c npm run preview -- --host 127.0.0.1 --port 4173' ; Start-Sleep -Seconds 2 }"
if exist "%ProgramFiles%\Google\Chrome\Application\chrome.exe" (
  start "" "%ProgramFiles%\Google\Chrome\Application\chrome.exe" --app=http://127.0.0.1:4173
) else (
  start "" msedge --app=http://127.0.0.1:4173
)
```

---

## 3. PDF to Plain Text & Wiki Markdown (Flagship Tool)

Route: **`/pdf-to-text`**

Designed specifically to convert lengthy reports, agendas, manuals, and policy PDFs (including documents of 400+ pages and 60+ MB with embedded tables and charts) into clean, searchable text for **online storage, personal Wikis, and AI Assistants**.

### Step-by-Step Workflow

1. **Load One or Multiple PDFs**:
   - Drag and drop one or more `.pdf` files onto the drop zone, click **Choose PDF Files**, or click **Try Sample PDF** to test on a built-in multi-page report.
   - Multi-file uploads populate a **Batch Queue** in the left sidebar so you can switch between documents or export the whole batch at once.
2. **Choose Output Format**:
   - **Plain Text (`.txt`)**: Outputs clean paragraphs separated by blank lines, preserved bullets, and optional section spacing.
   - **Wiki Markdown (`.md`)**: Formats detected headings (`##`), preserves bullet points, formats multi-column tables as Markdown pipe tables (`| Col 1 | Col 2 |`), and uses HTML page comments (`<!-- Page X -->`) when page markers are enabled.
3. **Tune Reconstruction Options**:
   - **Reconstruct paragraphs**: Unwraps hard PDF line breaks so wrapped sentences flow cleanly with a blank line (`\n\n`) between paragraphs.
   - **Preserve bullet points on separate lines**: Keeps bulleted and numbered list items on individual lines while joining wrapped continuation lines.
   - **Preserve section headings**: Separates larger or bold headings with blank lines (`##` in Markdown).
   - **Skip chart & graph labels**: Filters rotated axis text, numeric tick marks, and text fragments sitting inside graphical plot boxes. Tables of figures, such as statements and invoices, are recognised by their layout and kept, whether plain, ruled or shaded. If a chart looks like a table, some of its labels may be kept too.
   - **Strip headers, footers & page numbers**: Automatically removes repeating top/bottom margin text across pages.
   - **Strip repeated mid-page banners**: Detects sub-report banners or headers that repeat once per page inside multi-page table sections and strips them without deleting genuine recurring cell labels.
   - **De-hyphenate line wraps**: Rejoins words hyphenated across line endings while keeping genuine compound hyphens intact.
   - **Insert page break dividers**: Inserts `--- Page X ---` (Plain Text) or `<!-- Page X -->` (Markdown) markers between pages.
   - **Page Range (optional)**: Restrict extraction to specific pages (e.g., `1-5, 8`).
   - **Custom phrases to strip**: Enter comma- or line-separated boilerplate phrases to exclude anywhere in the output. Any **auto-detected repeating banners** appear as one-click chips right below this box.
4. **Inspect Live Stats & Verify Side-by-Side**:
   - **Document Stats** displays **Pages**, **Paragraphs**, **Words**, **Est. AI Tokens**, **Characters**, and **Noise Stripped**.
   - Click **Side-by-Side** in the reader toolbar to open the **PDF Page Inspector** right next to the text editor:
     - Step through pages with **Previous / Next** buttons.
     - Click **Filter to Page X** (or **Show All Pages**) to isolate the text from the currently viewed PDF page.
     - When **Insert page break dividers** is enabled, clicking inside the text automatically jumps the image preview to that page.
5. **Search, Split into Chunks, and Export**:
   - Use **Find in extracted text...** for instant match counting, **Sans / Mono** to toggle typography, **Copy** to copy directly to the clipboard, or edit the text directly in-place (with **Reset edits** to revert).
   - Use **Split for Wiki / AI Chunks** to break large outputs by **Section Headings** or **Token Limit** (`4,000`, `8,000`, `16,000`, or `32,000` tokens) and click **Download N Chunks (.zip)**.
   - For multi-file uploads, use **Batch .zip** (one `.txt`/`.md` per PDF) or **Combined Corpus** (a single concatenated file separated by document headers).

> **Scanned PDFs**: If a document has no selectable text layer, PDFTEXT.app shows an alert banner linking directly to the client-side **OCR PDF** tool (`/ocr-pdf`).

---

## 4. All 18 PDF Tools Reference

### Convert Tools

| Tool | Route | What It Does |
| :--- | :--- | :--- |
| **PDF to Plain Text** | `/pdf-to-text` | Reconstruct paragraphs, Wiki Markdown tables, batch corpus, AI chunks, and inspect pages side-by-side. |
| **PDF to Images** | `/pdf-to-images` | Render every PDF page (or selected range) to crisp **PNG** or **JPG** images and download individually or as a `.zip`. |
| **Images to PDF** | `/images-to-pdf` | Combine JPG, PNG, and WebP images with custom ordering, page size (`Fit`, `A4`, `Letter`), orientation, and margins. |
| **OCR PDF** | `/ocr-pdf` | Run client-side **Tesseract.js (WebAssembly)** text recognition on scanned/image PDFs (`English`, `French`, `German`, `Spanish`), copy the recognized paragraphs, or download them as `.txt` or Markdown. Tilted, sideways and upside-down pages are corrected, columns and tables are read in order, and wrapped lines are rejoined. Words and pages it is unsure of are listed so you can check them. Scans at 300 dpi by default; use **Fine Print** for very small text. Handwriting and faint or shadowed photos may still need tidying. |

### Organize Tools

| Tool | Route | What It Does |
| :--- | :--- | :--- |
| **PDF Viewer & Notes** | `/pdf-notes` | Standalone PDF reader & sticky-note annotator (Scroll or Single-page modes, thumbnail rail, zoom, document text search, collapsible note sidebar). Reads and writes ISO 32000 `/Subtype /Text` `/Annots` comments readable in Okular, Acrobat, Chrome, and Master PDF Editor, with optional visible pin badges and Markdown/Plain-Text digest export. Comments attached to other markup, such as highlights, are shown read-only and kept as they are. Asks before discarding notes you haven't downloaded. |
| **Edit PDF** | `/edit-pdf` | Click-to-edit existing text lines ("whiteout & replace"), add custom text boxes, draw translucent highlights or solid whiteout patches, stamp checkmarks/badges/images, and fill or flatten embedded PDF forms. New text can use Latin, Greek, Cyrillic, Chinese, Japanese and Korean characters (also in Watermark and Sign); unsupported ones, such as Arabic, Hebrew, Thai or emoji, are reported instead of being dropped. |
| **Merge PDF** | `/merge-pdf` | Combine multiple PDFs in custom order with page counts and preview cards. Form fields stay fillable; if two files use the same field name, the second is renamed (e.g. `name_2`) so each keeps its own value. |
| **Split PDF** | `/split-pdf` | Extract specific page ranges (e.g., `1-3, 7`) into one PDF, or split every page into separate `.pdf` files inside a `.zip`. Form fields stay fillable, and nothing from the pages you leave out (text, form values) stays in the new file. |
| **Rotate PDF** | `/rotate-pdf` | Permanently rotate all pages or individually selected thumbnails by `90 deg`, `180 deg`, or `270 deg`. |
| **Rearrange Pages** | `/rearrange-pdf` | Visually reorder pages (drag/move controls) and delete unwanted pages from a document before saving. Deleted pages' text and form values are removed from the file; bookmark titles and attachments are kept. |
| **Page Numbers** | `/page-numbers-pdf` | Stamp custom page numbers (`1`, `Page 1`, `Page 1 of N`) with position (`top/bottom` left/center/right), start number, font size, and optional cover-page skip. |

### Optimize Tools

| Tool | Route | What It Does |
| :--- | :--- | :--- |
| **Compress PDF** | `/compress-pdf` | Reduce PDF file size via `Lossless Structure Optimization`, `Balanced Size & Quality` (`1.4x` JPEG), or `Maximum Compression` (`1.0x` JPEG), keeping the original page size, with optional metadata stripping and before/after savings stats. |

### Security & Signing Tools

| Tool | Route | What It Does |
| :--- | :--- | :--- |
| **Sign PDF** | `/sign-pdf` | Draw a freehand signature or type a signature with stylized preview, then click anywhere on the interactive page preview to place it (or use quick corner presets) with optional signer name & date footer. |
| **Redact PDF** | `/redact-pdf` | Click-and-drag custom redaction boxes directly over rendered PDF pages and/or list confidential keywords for automatic detection in page text and form fields, including phrases that wrap across lines. Keywords that aren't found are listed after redacting; text inside scanned images isn't searched, so draw boxes over it. The default **Secure** output flattens pages into images at a resolution you choose (100–300 dpi, original page size kept) and scrubs metadata, so redacted text cannot be recovered. **Cover only** draws black boxes (removing any form fields, links and notes under them) but leaves the text underneath extractable, and is labelled as not secure. |
| **Watermark PDF** | `/watermark-pdf` | Stamp custom text or transparent PNG logo watermarks across PDF pages with configurable opacity, rotation angle, color, and placement/tiling controls. |
| **Remove Watermark PDF** | `/remove-watermark-pdf` | Detect and strip text-based watermarks, matching pattern phrases, and watermark/stamp PDF annotations. Links, form fields and comments are kept. |
| **Protect PDF** | `/protect-pdf` | Encrypt a PDF with standard PDF password encryption — **AES-256** by default, or **RC4 128-bit** for very old readers — so Adobe Acrobat, Okular, Chrome, and Edge prompt for the password on open (`Standard Password Encryption`), optionally with a separate permissions password (a random one is used if left blank, so print/copy limits apply), or open without a password but with print/copy permission limits (`Owner Permissions & Metadata Shield`). Bookmarks, forms, and attachments are kept. RC4 passwords may use printable ASCII and accented Latin letters; AES-256 accepts any characters. |
| **Unlock PDF** | `/unlock-pdf` | Decrypt AES-256, AES-128, or RC4 (40/128-bit) password-protected PDFs from any app (user or owner password) while keeping bookmarks, forms, and metadata, unlock legacy `PDFTextLockV1` envelopes, or strip owner copy/print restrictions from PDFs you own. |

---

## 5. Tips & Troubleshooting

- **Saving on an iPad or Android tablet:** use the **Share** button beside **Download**, then choose **Save to Files**, Google Drive, AirDrop, Mail or another app. **PDF to Images** and **Split** have **Share All**, which sends every page or part at once. Text from PDF to Text and OCR is shared as a plain-text file, keeping its `.md` or `.txt` name. The button only appears where the browser can share files, so it isn't shown on Linux desktops.
- **Large Documents (400+ pages / 60+ MB)**: Extraction runs incrementally page-by-page with a live progress bar so browser memory stays responsive. Unchecking unused options or filtering **Page Range** re-formats the already-extracted layout instantaneously without re-parsing the PDF binary.
- **Line Wraps & Multi-Column Tables**: In **PDF to Plain Text**, toggling **Wiki Markdown (.md)** automatically formats multi-column layouts into aligned Markdown tables. For messy repeating sub-headers across table pages, enable **Strip repeated mid-page banners** and click any auto-detected banner chip to add it to **Custom phrases to strip**.
- **Refreshing After Updates**: Because PDFTEXT.app registers an offline PWA Service Worker (`/sw.js`), press **`Ctrl+Shift+R`** (`Cmd+Shift+R` on macOS) once after rebuilding `npm run build` so the browser activates the latest cached bundle.
- **Testing & Quality**: You can verify all three core engines anytime by running `npx vitest run` inside the project directory.
