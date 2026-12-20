import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ALL_PAGES, applyPageMeta, pageMeta } from '../../data/pageMeta';
import { PDF_TOOLS } from '../../data/tools';

const indexHtml = new TextDecoder().decode(readFileSync('index.html'));

describe('pageMeta', () => {
  it('gives every page its own title and description', () => {
    expect(ALL_PAGES).toHaveLength(PDF_TOOLS.length + 1);
    expect(new Set(ALL_PAGES.map((page) => page.title)).size).toBe(ALL_PAGES.length);
    expect(new Set(ALL_PAGES.map((page) => page.description)).size).toBe(ALL_PAGES.length);
  });

  it('ignores a trailing slash, and uses the home page for unknown addresses', () => {
    expect(pageMeta('/merge-pdf/').title).toBe('Merge PDF — free and private | PDFtext');
    expect(pageMeta('/nope').path).toBe('/');
    expect(pageMeta('/').path).toBe('/');
  });

  it('matches the title and description in index.html, which the dev server uses', () => {
    expect(indexHtml).toContain(`<title>${pageMeta('/').title}</title>`);
    expect(indexHtml).toContain(`content="${pageMeta('/').description}"`);
  });

  it('writes one set of tags into the page, with text escaped', () => {
    const html = applyPageMeta(indexHtml, {
      path: '/merge-pdf',
      title: 'A & B "$&"',
      description: 'C < D',
    });
    expect(html.match(/<title>/g)).toHaveLength(1);
    expect(html.match(/name="description"/g)).toHaveLength(1);
    expect(html).toContain('<title>A &amp; B &quot;$&amp;&quot;</title>');
    expect(html).toContain('property="og:description" content="C &lt; D"');
    expect(html).toContain('rel="canonical" href="https://pdf.goreyapps.com/merge-pdf"');
  });
});
