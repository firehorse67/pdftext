import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { analyticsLoaded, viewerTitle } from '../viewerTitle';

/** Runs the real public/analytics.js as if the app were served from `hostname`. */
function loadAnalytics(hostname: string): object {
  const scope = {};
  const document = { createElement: () => ({}), head: { appendChild: () => undefined } };
  const source = new TextDecoder().decode(readFileSync('public/analytics.js'));
  new Function('window', 'document', 'location', source)(scope, document, { hostname });
  return scope;
}

describe('viewerTitle', () => {
  it('keeps the file name out of the title where Google Analytics can read it', () => {
    const hosted = loadAnalytics('pdf.goreyapps.com');
    expect(viewerTitle('payslip.pdf', analyticsLoaded(hosted))).toBe('PDF Viewer');
  });

  it('shows the file name in local copies, which load no analytics', () => {
    const local = loadAnalytics('127.0.0.1');
    expect(viewerTitle('payslip.pdf', analyticsLoaded(local))).toBe('payslip.pdf — PDF Viewer');
    expect(viewerTitle(undefined, analyticsLoaded(local))).toBe('PDF Viewer');
  });
});
