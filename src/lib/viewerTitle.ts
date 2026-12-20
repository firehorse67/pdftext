/**
 * Window title for the PDF Viewer. Google Analytics records page titles, so a file's name may only
 * appear in the title of copies that don't load it. public/analytics.js runs before the app and
 * defines `window.gtag` on the hosted site alone.
 */
export function viewerTitle(fileName: string | undefined, hasAnalytics: boolean): string {
  return fileName && !hasAnalytics ? `${fileName} — PDF Viewer` : 'PDF Viewer';
}

export function analyticsLoaded(scope: object = window): boolean {
  return 'gtag' in scope;
}
