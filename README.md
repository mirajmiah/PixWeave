# PixWeave

**Free & Easy-to-Use Browser-Based Image, PDF, OCR & Archive Tools.**

PixWeave runs 100% locally in your web browser — your photos, documents, and archives are processed on your device with no server uploads required.

---

## Included Tools

### Image Tools
- **Image Resizer** — Resize by custom pixels, percentage, or presets; lock/unlock aspect ratio; compress by quality (`1%–100%`) or **target file size (KB / MB)**; export JPG, PNG, or WEBP; before/after slider comparison; batch ZIP download.
- **Background Remover** — Local AI background removal (`isnet` model), **Erase Spots** & **Restore** cleanup brushes, **Crop** sliders, passport photo presets, and instant solid/transparent background colors.
- **Image Collage Maker** — Ready-made layouts (2–9 images + custom grid), drag-and-drop swapping, zoom/pan per cell, spacing, borders, corner radius, social/print canvas presets, and high-res export.
- **Image to Text (OCR)** — Extract editable text in English, Hindi, Bengali, and 13+ more languages (`tesseract.js`) with pre-OCR crop, rotate, brightness, contrast & grayscale; export as **TXT**, **DOCX**, or **PDF**.

### PDF Tools
- **Image to PDF** — Combine multiple images into **one single multi-page PDF** with drag-and-drop reordering, rotation, page sizes (`A4`, `A3`, `A5`, `Letter`, `Legal`, `Original`, `Custom`), orientation, margins, placement modes & live preview.
- **PDF Compressor** — Smart vector-preserving PDF optimizer (metadata stripping, stream deflate, duplicate image deduplication, Flate/JPEG image compression) with Recommended/High/Extreme/Custom presets, exact **Target KB / MB** sizing, Before/After visual compare, and batch ZIP export.
- **PDF to JPG / PNG** — Convert all, selected, or custom page ranges to separate high-resolution JPG/PNG images (`72–600 DPI`) with individual or Download All export.
- **Merge PDF** — Losslessly combine multiple PDFs into one document using `copyPages()`, reorder files or individual pages, select ranges, rotate, preserve metadata & add PDF bookmarks.
- **PDF to Word (.DOCX)** — Convert PDFs into editable `.docx` files with page size, multi-column detection, table detection, and formatting preservation.
- **Word to PDF** — Convert `.DOC` / `.DOCX` files into selectable-text PDFs with customizable page size, orientation, margins, headers/footers & page numbers.
- **Edit PDF** — Add text, images, shapes, arrows, highlights, freehand drawings, sticky notes, stamps, and drawn signatures; reorder, rotate, duplicate, or delete pages with undo/redo & lossless export.
- **Document Scanner** — Camera capture (front/rear) or upload, auto 4-corner detection & manual perspective correction, 6 scan filters, multi-page session, and single PDF or JPG/PNG ZIP export.

### Archive Tools
- **ZIP Creator** — Combine files and nested folders (including empty folders) with rename/move/create folder controls, duplicate handling, and `STORE` / `DEFLATE` compression levels.
- **ZIP Extractor** — Browse nested folders, search archive entries, protect against path traversal & oversized entries, and extract separately, to a chosen folder, or as a new ZIP.

---

## Local Development

```bash
npm install
npm run dev
```

## Production Build

```bash
npm run build
npm run preview
```

## Deployment

Preconfigured for **Vercel** (`vercel.json`) and **Netlify / Cloudflare Pages** (`public/_redirects`) with SPA fallback routing for all client-side routes.

---

## Author

Built by **Miraj** — Computer Science student & developer.
