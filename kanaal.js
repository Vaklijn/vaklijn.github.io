/* Vaklijn: onthoud via welke weg iemand op de site kwam (flyer, Google, persoonlijke demo, vak-pagina).
   Blijft alleen in deze browser en gaat alleen mee als iemand zich aanmeldt. Geen cookies, geen andere partijen. */
(function () {
  try {
    if (localStorage.getItem('vaklijn-kanaal')) return; // het eerste kanaal telt
    var q = new URLSearchParams(location.search), k = '';
    if (q.get('bron')) k = q.get('bron');
    else if (q.get('b')) k = 'persoonlijke-demo';
    else if (/(^|\.)google\./.test((document.referrer.match(/^https?:\/\/([^\/]+)/) || [])[1] || '')) k = 'google';
    else if (/\/(loodgieter|elektricien|dakdekker|schilder|timmerman|hovenier)\.html$/.test(location.pathname)) k = 'vakpagina';
    k = String(k).toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 30);
    if (k) localStorage.setItem('vaklijn-kanaal', k);
  } catch (e) { /* geen opslag: niet erg */ }
})();
