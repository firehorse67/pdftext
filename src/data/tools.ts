export type ToolCategory = 'convert' | 'organize' | 'security' | 'optimize';

export interface PdfToolMeta {
  id: string;
  name: string;
  slug: string;
  category: ToolCategory;
  description: string;
  iconName:
    | 'FileText'
    | 'Layers'
    | 'Scissors'
    | 'RotateCw'
    | 'ArrowUpDown'
    | 'Hash'
    | 'Minimize2'
    | 'Image'
    | 'FileImage'
    | 'ScanText'
    | 'Stamp'
    | 'Eraser'
    | 'PenTool'
    | 'SquarePen'
    | 'MessageSquareText'
    | 'Lock'
    | 'Unlock'
    | 'ShieldAlert';
  isReady: boolean;
  isFeatured?: boolean;
}

export const CATEGORY_LABELS: Record<'all' | ToolCategory, string> = {
  all: 'All Tools',
  convert: 'Convert',
  organize: 'Organize',
  security: 'Security',
  optimize: 'Optimize',
};

export const PDF_TOOLS: PdfToolMeta[] = [
  {
    id: 'pdf-to-text',
    name: 'PDF to Plain Text',
    slug: '/pdf-to-text',
    category: 'convert',
    description:
      'Convert text-based PDFs (even with charts and figures) into clean, readable plain text with reconstructed paragraphs and bullet lists.',
    iconName: 'FileText',
    isReady: true,
    isFeatured: true,
  },
  {
    id: 'edit-pdf',
    name: 'Edit PDF',
    slug: '/edit-pdf',
    category: 'organize',
    description:
      'Edit existing text lines, add text boxes, highlight, whiteout, stamp checkmarks, or fill PDF forms.',
    iconName: 'SquarePen',
    isReady: true,
  },
  {
    id: 'pdf-notes',
    name: 'PDF Viewer & Notes',
    slug: '/pdf-notes',
    category: 'organize',
    description:
      'View PDFs, drop cross-app sticky notes saved in standard PDF annotations, and export Markdown note digests.',
    iconName: 'MessageSquareText',
    isReady: true,
  },
  {
    id: 'merge-pdf',
    name: 'Merge PDF',
    slug: '/merge-pdf',
    category: 'organize',
    description: 'Combine multiple PDF files into one ordered document in seconds.',
    iconName: 'Layers',
    isReady: true,
  },
  {
    id: 'split-pdf',
    name: 'Split PDF',
    slug: '/split-pdf',
    category: 'organize',
    description: 'Extract specific page ranges or save every page as an individual PDF.',
    iconName: 'Scissors',
    isReady: true,
  },
  {
    id: 'rotate-pdf',
    name: 'Rotate PDF',
    slug: '/rotate-pdf',
    category: 'organize',
    description: 'Rotate upside-down pages permanently. Select single pages or all at once.',
    iconName: 'RotateCw',
    isReady: true,
  },
  {
    id: 'rearrange-pdf',
    name: 'Rearrange Pages',
    slug: '/rearrange-pdf',
    category: 'organize',
    description: 'Drag and drop PDF pages to reorder, delete, or organize your document.',
    iconName: 'ArrowUpDown',
    isReady: true,
  },
  {
    id: 'page-numbers-pdf',
    name: 'Page Numbers',
    slug: '/page-numbers-pdf',
    category: 'organize',
    description: 'Add custom page numbers to your document with position and font controls.',
    iconName: 'Hash',
    isReady: true,
  },
  {
    id: 'compress-pdf',
    name: 'Compress PDF',
    slug: '/compress-pdf',
    category: 'optimize',
    description: 'Reduce PDF file size while keeping text and layout clear.',
    iconName: 'Minimize2',
    isReady: true,
  },
  {
    id: 'pdf-to-images',
    name: 'PDF to Images',
    slug: '/pdf-to-images',
    category: 'convert',
    description: 'Convert each PDF page into high-quality JPG or PNG images.',
    iconName: 'Image',
    isReady: true,
  },
  {
    id: 'images-to-pdf',
    name: 'Images to PDF',
    slug: '/images-to-pdf',
    category: 'convert',
    description: 'Convert JPG, PNG, and WebP images into a single clean PDF document.',
    iconName: 'FileImage',
    isReady: true,
  },
  {
    id: 'ocr-pdf',
    name: 'OCR PDF',
    slug: '/ocr-pdf',
    category: 'convert',
    description:
      'Extract selectable, searchable text from scanned documents using client-side OCR.',
    iconName: 'ScanText',
    isReady: true,
  },
  {
    id: 'watermark-pdf',
    name: 'Watermark PDF',
    slug: '/watermark-pdf',
    category: 'security',
    description: 'Apply custom text or logo watermarks over your PDF pages with opacity controls.',
    iconName: 'Stamp',
    isReady: true,
  },
  {
    id: 'remove-watermark-pdf',
    name: 'Remove Watermark PDF',
    slug: '/remove-watermark-pdf',
    category: 'security',
    description: 'Detect and remove text, stamp, and annotation watermarks from your PDF.',
    iconName: 'Eraser',
    isReady: true,
  },
  {
    id: 'sign-pdf',
    name: 'Sign PDF',
    slug: '/sign-pdf',
    category: 'security',
    description: 'Draw or insert your signature to sign contracts and forms.',
    iconName: 'PenTool',
    isReady: true,
  },
  {
    id: 'protect-pdf',
    name: 'Protect PDF',
    slug: '/protect-pdf',
    category: 'security',
    description: 'Encrypt your document with password protection using standard encryption.',
    iconName: 'Lock',
    isReady: true,
  },
  {
    id: 'unlock-pdf',
    name: 'Unlock PDF',
    slug: '/unlock-pdf',
    category: 'security',
    description: 'Remove restrictions or unlock a password-protected PDF that you own.',
    iconName: 'Unlock',
    isReady: true,
  },
  {
    id: 'redact-pdf',
    name: 'Redact PDF',
    slug: '/redact-pdf',
    category: 'security',
    description: 'Black out sensitive text and scrub document metadata via page flattening.',
    iconName: 'ShieldAlert',
    isReady: true,
  },
];

export function getToolBySlug(slug: string): PdfToolMeta | undefined {
  const normalized = slug.startsWith('/') ? slug : `/${slug}`;
  return PDF_TOOLS.find((tool) => tool.slug === normalized);
}
