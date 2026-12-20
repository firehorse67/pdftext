// Google Tag Manager (GTM-T686C64L), for visit statistics on the hosted copy at goreyapps.com
// only. Local and self-hosted copies load nothing and make no outside requests.
// Analytics records page addresses and titles, so never put a file's name or contents in either
// (see src/lib/viewerTitle.ts).
(function () {
  if (!/(^|\.)goreyapps\.com$/.test(location.hostname)) return;
  window.dataLayer = window.dataLayer || [];
  window.gtag = function () {
    window.dataLayer.push(arguments);
  };
  window.gtag('js', new Date());
  window.dataLayer.push({ 'gtm.start': new Date().getTime(), event: 'gtm.js' });
  var s = document.createElement('script');
  s.async = true;
  s.src = 'https://www.googletagmanager.com/gtm.js?id=GTM-T686C64L';
  document.head.appendChild(s);
})();
