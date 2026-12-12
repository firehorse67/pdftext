// Google Tag Manager (GTM-T686C64L), for visit statistics on the hosted copy at goreyapps.com
// only. Local and self-hosted copies load nothing and make no outside requests. Tag Manager
// sees page visits, never the files you open: they are processed in the browser and not sent.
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
