import { PDF_TOOLS, getToolBySlug } from './tools';

/** Where the public copy lives: link previews and canonical addresses must be absolute. */
const SITE_URL = 'https://pdf.goreyapps.com';

export interface PageMeta {
  path: string;
  title: string;
  description: string;
}

const HOME: PageMeta = {
  path: '/',
  title: 'PDFtext — Every PDF tool you need. Built with privacy in mind.',
  description:
    'Browser-first PDF suite and plain-text converter. Process PDFs privately on your device.',
};

/** Clearer names for search results where the tool's short name doesn't stand on its own. */
const SEARCH_NAMES: Record<string, string> = {
  'rearrange-pdf': 'Rearrange PDF Pages',
  'page-numbers-pdf': 'Add Page Numbers to PDF',
  'remove-watermark-pdf': 'Remove Watermark from PDF',
};

/** Title and description for an address; unknown addresses get the home page's. */
export function pageMeta(pathname: string): PageMeta {
  const tool = getToolBySlug(pathname.replace(/\/+$/, ''));
  if (!tool) return HOME;
  return {
    path: tool.slug,
    // PDF Viewer installs as its own app, whose window shows this title.
    title:
      tool.id === 'pdf-notes'
        ? 'PDF Viewer'
        : `${SEARCH_NAMES[tool.id] ?? tool.name} — free and private | PDFtext`,
    description: `${tool.description} Free, and your files never leave your device.`,
  };
}

export const ALL_PAGES: PageMeta[] = [HOME, ...PDF_TOOLS.map((tool) => pageMeta(tool.slug))];

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

/**
 * Writes a page's title, description, canonical address and link-preview tags into the built
 * index.html. Done at build time because the sites that show link previews don't run JavaScript.
 */
export function applyPageMeta(html: string, meta: PageMeta): string {
  const title = escapeHtml(meta.title);
  const description = escapeHtml(meta.description);
  const tags = [
    `<title>${title}</title>`,
    `<meta name="description" content="${description}" />`,
    `<link rel="canonical" href="${SITE_URL}${meta.path}" />`,
    '<meta property="og:type" content="website" />',
    '<meta property="og:site_name" content="PDFtext" />',
    `<meta property="og:title" content="${title}" />`,
    `<meta property="og:description" content="${description}" />`,
    `<meta property="og:url" content="${SITE_URL}${meta.path}" />`,
    `<meta property="og:image" content="${SITE_URL}/social-preview.png" />`,
    '<meta property="og:image:width" content="1200" />',
    '<meta property="og:image:height" content="630" />',
    '<meta property="og:image:alt" content="PDFtext: private PDF tools that run in your browser" />',
    '<meta name="twitter:card" content="summary_large_image" />',
  ].join('\n    ');
  const withoutDescription = html.replace(/\s*<meta\s+name="description"[^>]*>/, '');
  const titleTag = /<title>[^<]*<\/title>/;
  if (withoutDescription === html || !titleTag.test(html)) {
    throw new Error('index.html is missing its title or description.');
  }
  return withoutDescription.replace(titleTag, () => tags);
}
