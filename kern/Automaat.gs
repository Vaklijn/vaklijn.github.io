/**
 * AUTOMAAT: alles wat vroeger met de hand moest.
 *
 *  1. Aanmelden    website-formulier -> bevestigmail -> klik -> telefoniste staat aan
 *  2. Nummer       pakt vanzelf een vrij nummer (tabblad Nummers), koppelt het in Vapi, mailt doorschakel-uitleg
 *  3. Live         eerste gesprek binnen? -> "Het werkt!"-mail. Na 2 dagen niks? -> herinnering
 *  4. Betalen      Stripe (als gekoppeld): elk uur kijkt het systeem zelf bij Stripe. Betaald -> BETAALD_TOT schuift op. Opgezegd/niet betaald -> stoppen
 *  5. Stoppen      nummer los, 30 dagen afkoelen, daarna weer vrij voor een nieuwe klant
 *  6. Controles    elke ochtend: werkt alles? Zo niet -> mail naar jou. Maandag: weekoverzicht
 *
 * Instellingen (Script Properties, via het menu 📞 Telefoniste):
 *   VAPI_KEY                verplicht
 *   TELNYX_SLEUTEL          nummers vanuit Telnyx vanzelf in Vapi zetten (gewone 0475/085-nummers)
 *   TWILIO_SID/TWILIO_TOKEN nummers vanuit Twilio vanzelf in Vapi zetten
 *   TWILIO_BUNDLE/TWILIO_ADRES + AUTO_KOPEN=ja   nummers vanzelf bijkopen als de voorraad laag is
 *   STRIPE_SLEUTEL, STRIPE_BETAALLINK, STRIPE_PORTAAL   automatisch betalen (geen webhook nodig)
 */

const AUTO = {
  PRIJS: 99,              // euro per maand voor aanmeldingen via de website
  VOORRAAD_MIN: 2,        // zoveel vrije nummers wil je altijd klaar hebben
  AFKOEL_DAGEN: 30,       // een gestopt nummer gaat pas na zoveel dagen naar een nieuwe klant
  HERINNER_UUR: 48,       // na zoveel uur zonder gesprek: herinnering doorschakelen
  RESPIJT_DAGEN: 7,
  PROEF_ZONDER_KAART_DAGEN: 7, // met Stripe aan: zoveel dagen om je betaling klaar te zetten, daarna stopt Vaklijn (de gratis maand blijft gratis)
  MAX_MIN_MAAND: 300,     // eerlijk gebruik: zoveel belminuten per klant per maand. Daarboven krijg jij een mail (de klant wordt niet afgesneden)
  VAPI_MIN_TEGOED: 5,      // onder dit bedrag (dollar) aan Vapi-tegoed krijg je een mail: daarna nemen de telefonistes niet meer op
  TELNYX_MIN_TEGOED: 10,   // onder dit bedrag (in de munt van je Telnyx-account) krijg je een mail om bij te storten       // zoveel dagen na de betaaldatum zonder betaling -> stoppen (alleen met Stripe)
  MAX_PER_UUR: 15,        // maximaal zoveel aanmeldingen per uur (tegen spam)
  SITE: 'https://vaklijn.com',
  CONTACT: 'info.vaklijn@gmail.com',
  DEMO_ASSISTENT: '34b64977-52dc-4f16-8d70-347c81d185c9', // de demo op de website
  PUBLIEKE_SLEUTEL: '74bd4e58-833d-467f-ab82-dae702c2cfa4', // staat in de website-code
};
const KOP_NUMMERS = ['Nummer', 'Vapi ID', 'Status', 'Klant', 'Sinds'];
const TAB_NUMMERS = 'Nummers';
const EXTRA_KOLOMMEN = ['PLAATS', 'VOORRIJKOSTEN', 'WIJZIG_SLEUTEL', 'TELEFOON', 'NUMMER', 'VAPI_PHONE_ID', 'STATUS', 'AANGEMELD', 'EERSTE_GESPREK', 'STRIPE_KLANT', 'STRIPE_ABO', 'BRON', 'GESTOPT', 'AFWEZIG_TOT', 'KANAAL'];

function prop(k) { return PropertiesService.getScriptProperties().getProperty(k) || ''; }
function zetProp(k, v) { PropertiesService.getScriptProperties().setProperty(k, String(v)); }
function wisProp(k) { const p = PropertiesService.getScriptProperties(); if (p.deleteProperty) p.deleteProperty(k); else p.setProperty(k, ''); }
function stripeAan() { return !!prop('STRIPE_SLEUTEL'); }
function vandaagTekst() { return fmt(new Date(), 'yyyy-MM-dd'); }
function nationaal(n) { const s = String(n || '').replace(/^'/, ''); return /^\+31\d{9}$/.test(s) ? '0' + s.slice(3) : s; }
function mooiNummer(n) {
  const s = String(n || '');
  if (/^\+316\d{8}$/.test(s)) return s.replace(/^\+31(6)(\d{4})(\d{4})$/, '0$1 $2 $3');
  if (/^\+31(85|88|97)\d{7}$/.test(s)) return s.replace(/^\+31(\d{2})(\d{3})(\d{4})$/, '0$1 $2 $3');
  // Netnummers met 2 cijfers (010, 020, 043...). Alle andere netnummers hebben er 3 (0475, 0478...).
  const kort = ['10', '13', '15', '20', '23', '24', '26', '30', '33', '35', '36', '38', '40', '43', '45', '46', '50', '53', '55', '58', '70', '71', '72', '73', '74', '75', '76', '77', '78', '79'];
  if (/^\+31\d{9}$/.test(s)) return kort.indexOf(s.slice(3, 5)) >= 0 ? s.replace(/^\+31(\d{2})(\d{3})(\d{4})$/, '0$1 $2 $3') : s.replace(/^\+31(\d{3})(\d{3})(\d{3})$/, '0$1 $2 $3');
  return s;
}

// ===================== INGANG (vanuit doPost / doGet in Code.gs) =====================
function automaatPost(actie, p, body) {
  if (actie === 'aanmelden') return aanmelden(body || {});
  if (actie === 'bevestig') return bevestig(String((body && body.t) || ''));
  if (actie === 'gegevens') return gegevens(body || {});
  if (actie === 'wijzig') return wijzig(body || {});
  return { ok: false, fout: 'onbekende actie' };
}

function automaatGet(p) {
  if (p.actie === 'bevestig') return pagina(bevestig(String(p.t || '')));
  // De wijzig-pagina op de website haalt en stuurt gegevens met een <script>-tag (werkt ook in Safari).
  if (p.actie === 'gegevens' || p.actie === 'wijzig' || p.actie === 'afwezig') {
    let d = {};
    try { d = JSON.parse(String(p.d || '{}')) || {}; } catch (err) { d = {}; }
    d.k = p.k; d.s = p.s;
    const r = p.actie === 'gegevens' ? gegevens(d) : p.actie === 'afwezig' ? afwezigViaLink(d) : wijzig(d);
    const cb = /^[A-Za-z_$][\w$]{0,40}$/.test(String(p.cb || '')) ? String(p.cb) : '';
    return ContentService.createTextOutput(cb ? cb + '(' + JSON.stringify(r) + ');' : JSON.stringify(r))
      .setMimeType(cb ? ContentService.MimeType.JAVASCRIPT : ContentService.MimeType.JSON);
  }
  if (p.actie === 'kantoor') return kantoorApi(p);
  if (p.actie === 'dashboard') return pagina({ ok: false, titel: 'Je dashboard is verhuisd', tekst: ['Open de nieuwste mail "Je Vaklijn-kantoor staat klaar" en gebruik die link.'] });
  return null;
}

/**
 * Simpele tekstpagina (bijvoorbeeld als de bevestig-link zonder de website wordt geopend).
 * Bewust GEEN HtmlService: een HTML-pagina van deze web-app geeft bezoekers via google.script.run
 * toegang tot alle functies van het script. Met platte tekst kan dat niet.
 */
function pagina(r) {
  const regels = ['VAKLIJN', '', String(r.titel || '')].concat(r.tekst || []).concat(['', 'Vragen? ' + AUTO.CONTACT]);
  return ContentService.createTextOutput(regels.join('\n')).setMimeType(ContentService.MimeType.TEXT);
}

// ===================== DASHBOARD (voor op je telefoon) =====================
/** Geheime link voor je kantoor-app op vaklijn.com. De sleutel staat achter # en gaat dus nooit naar GitHub. */
function dashboardLink() { return AUTO.SITE + '/kantoor.html#k=' + prop('DASH_SLEUTEL'); }
function dashboardKlaarzetten() {
  if (!prop('DASH_SLEUTEL')) zetProp('DASH_SLEUTEL', Utilities.getUuid().replace(/-/g, ''));
  if (prop('DASH_MAIL') === '2') return 'al klaar';
  zetProp('DASH_MAIL', '2');
  beheerMail('📱 Je Vaklijn-kantoor staat klaar', ['Dit is je eigen kantoor-app. Open deze link op je iPhone in Safari:', dashboardLink(),
    'Zet hem op je beginscherm: deelknop (vierkantje met pijl) → "Zet op beginscherm". Dan staat Vaklijn als app tussen je apps.',
    'Deel deze link met niemand: wie hem heeft, kan je klanten zien en aanpassen.']);
  return 'gemaild';
}

/** Telefoon kwijt of link per ongeluk gedeeld? Nieuwe sleutel: de oude link werkt meteen niet meer. */
function nieuweKantoorLink(stil) {
  zetProp('DASH_SLEUTEL', Utilities.getUuid().replace(/-/g, '') );
  zetProp('DASH_MAIL', '');
  const r = dashboardKlaarzetten();
  if (stil !== true) try { SpreadsheetApp.getUi().alert('Klaar', 'De oude kantoor-link werkt niet meer. De nieuwe link staat in je mail. Open die op je telefoon en zet hem opnieuw op je beginscherm.', SpreadsheetApp.getUi().ButtonSet.OK); } catch (err) { /* geen scherm: ook goed */ }
  return r;
}

/** Waar kwam een klant vandaan? Alleen korte, veilige woorden (flyer, google, persoonlijke-demo, ...). */
const KANAAL_NAMEN = { flyer: 'flyer', google: 'Google', 'persoonlijke-demo': 'persoonlijke demo-link', vakpagina: 'vak-pagina op de site', 'via-via': 'via-via', verwijzing: 'tip van een klant' };
function kanaalVan(v) { return String(v || '').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 30); }

/** Kantoor-app: alles via één geheime sleutel. Antwoordt als JSONP (werkt ook in Safari). */
function kantoorApi(p) {
  const sleutel = prop('DASH_SLEUTEL'), k = String(p.k || '');
  let r;
  if (!sleutel || k.length < 16 || k !== sleutel) r = { ok: false, fout: 'geen toegang' };
  else {
    let d = {}; try { d = JSON.parse(String(p.d || '{}')) || {}; } catch (err) { d = {}; }
    try { r = kantoorDoe(String(p.wat || 'overzicht'), d); }
    catch (err) { logFout('', 'kantoor', String(err && err.message || err), String(p.wat)); r = { ok: false, fout: 'Er ging iets mis: ' + String(err && err.message || err) }; }
  }
  const cb = /^[A-Za-z_$][\w$]{0,40}$/.test(String(p.cb || '')) ? String(p.cb) : '';
  return ContentService.createTextOutput(cb ? cb + '(' + JSON.stringify(r) + ');' : JSON.stringify(r))
    .setMimeType(cb ? ContentService.MimeType.JAVASCRIPT : ContentService.MimeType.JSON);
}

function kantoorDoe(wat, d) {
  const id = String(d.id || '');
  const bestaat = function () { return alleKlanten().some(function (k) { return String(k.KLANT_ID) === id; }); };
  if (wat === 'overzicht') return { ok: true, data: dashboardGegevens(new Date()) };
  if (wat === 'tegoed') return vapiTegoedInvullen(d.usd, d.autoReload === true || d.autoReload === 'ja');
  if (wat === 'betaald') { if (!bestaat()) return { ok: false, fout: 'Klant niet gevonden' }; markeerBetaald(id); return { ok: true, melding: 'Betaald gezet: een maand erbij.' }; }
  if (wat === 'pauze' || wat === 'aan') { if (!bestaat()) return { ok: false, fout: 'Klant niet gevonden' }; zetActief(id, wat === 'aan');
    return { ok: true, melding: wat === 'aan' ? 'Staat weer aan.' : 'Gepauzeerd: de telefoniste neemt op en zegt dat er wordt teruggebeld.' }; }
  if (wat === 'stop') { if (!bestaat()) return { ok: false, fout: 'Klant niet gevonden' };
    return afsluiten(id, 'gestopt door Vaklijn') ? { ok: true, melding: 'Gestopt. De klant krijgt een mail met uitleg.' } : { ok: false, fout: 'Was al gestopt.' }; }
  if (wat === 'nieuw') {
    const email = schoon(d.email, 120).toLowerCase();
    if (!geldigeEmail(email)) return { ok: false, fout: 'Het e-mailadres klopt niet.' };
    if (!normaliseerTelefoon(d.spoednummer)) return { ok: false, fout: 'Het 06-nummer klopt niet (10 cijfers, bijvoorbeeld 0612345678).' };
    if (!VAKKEN[d.vak]) return { ok: false, fout: 'Kies een vak.' };
    if (alleKlanten().some(function (k) { return String(k.NOTIFICATIE_DOEL).toLowerCase() === email && String(k.STATUS) !== 'gestopt'; }))
      return { ok: false, fout: 'Met dit e-mailadres is al een klant actief.' };
    const r = maakKlant({ naam: d.naam, plaats: d.plaats, email: email, spoednummer: d.spoednummer, vak: d.vak,
      werktijden: WERKTIJD_KEUZES.indexOf(d.werktijden) >= 0 ? d.werktijden : WERKTIJD_KEUZES[0], voorrijkosten: d.voorrijkosten,
      plannen: 'nee', prijs: d.prijs !== undefined && d.prijs !== '' ? d.prijs : AUTO.PRIJS, bron: 'kantoor' });
    if (!r.ok) return { ok: false, fout: r.fout };
    return { ok: true, melding: r.nummer ? 'Klant staat erin! Nummer: ' + mooiNummer(r.nummer) + '. Hij krijgt de uitleg per mail.'
      : 'Klant staat erin! Er is nog geen vrij nummer: koop er een bij Telnyx, de rest gaat vanzelf.' };
  }
  if (wat === 'uitleg') {
    const k = alleKlanten().filter(function (x) { return String(x.KLANT_ID) === id; })[0];
    if (!k) return { ok: false, fout: 'Klant niet gevonden' };
    const nr = String(k.NUMMER || '').replace(/^'/, '');
    if (!nr) return { ok: false, fout: 'Deze klant heeft nog geen nummer.' };
    if (String(k.STATUS) === 'gestopt') return { ok: false, fout: 'Deze klant is gestopt.' };
    const c = CacheService.getScriptCache(), sl = 'uitleg:' + id;
    if (c.get(sl)) return { ok: false, fout: 'Net al gestuurd. Probeer het over 10 minuten opnieuw.' };
    if (!welkomstMail(k, nr)) return { ok: false, fout: 'Deze klant heeft geen geldig e-mailadres.' };
    c.put(sl, '1', 600);
    return { ok: true, melding: 'Uitleg-mail opnieuw gestuurd naar ' + String(k.NOTIFICATIE_DOEL || '').split(',')[0] + '.' };
  }
  if (wat === 'afwezig') { if (!bestaat()) return { ok: false, fout: 'Klant niet gevonden' }; return zetAfwezig(id, d.tot, 'hij'); }
  if (wat === 'keuzes') return { ok: true, vakken: VAK_NAMEN, werktijden: WERKTIJD_KEUZES, prijs: AUTO.PRIJS };
  return { ok: false, fout: 'Onbekende actie' };
}

function dashboardGegevens(nu) {
  const vandaag = fmt(nu, 'yyyy-MM-dd'), weekGrens = new Date(nu.getTime() - 7 * 86400000), dagGrens = new Date(nu.getTime() - 86400000);
  const d = { waarschuwingen: [], klanten: [], meldingen: [], fouten: [], vandaag: 0, spoedVandaag: 0, week: 0, telnyx: '-', mailOver: '-', nu: fmt(nu, 'HH:mm'), versie: prop('CODE_VERSIE') };
  const perKlant = {}, namen = {};
  let kostenMaand = {}; try { kostenMaand = JSON.parse(prop('KOSTEN_' + fmt(nu, 'yyyy-MM')) || '{}') || {}; } catch (err) { kostenMaand = {}; }
  d.kosten = { maand: ['januari', 'februari', 'maart', 'april', 'mei', 'juni', 'juli', 'augustus', 'september', 'oktober', 'november', 'december'][Number(fmt(nu, 'M')) - 1], totaal: 0, demo: (kostenMaand.DEMO && kostenMaand.DEMO.usd) || 0 };
  Object.keys(kostenMaand).forEach(function (k) { d.kosten.totaal += Number(kostenMaand[k].usd) || 0; });
  d.kosten.totaal = Math.round(d.kosten.totaal * 100) / 100;
  const klanten = alleKlanten();
  klanten.forEach(function (k) { namen[String(k.KLANT_ID)] = String(k.KLANT_NAAM_KORT || k.KLANT_NAAM || k.KLANT_ID); });
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const ms = ss.getSheetByName(TAB.MELDINGEN);
  if (ms && ms.getLastRow() > 1) {
    const n = Math.min(500, ms.getLastRow() - 1);
    const rijen = ms.getRange(ms.getLastRow() - n + 1, 1, n, 9).getValues();
    for (let i = rijen.length - 1; i >= 0; i--) {
      const r = rijen[i], t = r[0] instanceof Date ? r[0] : new Date(r[0]), id = String(r[1]);
      if (id === 'TEST' || isNaN(t.getTime())) continue;
      const spoed = String(r[6]) === 'JA';
      if (t >= weekGrens) { d.week++; perKlant[id] = (perKlant[id] || 0) + 1; }
      if (fmt(t, 'yyyy-MM-dd') === vandaag) { d.vandaag++; if (spoed) d.spoedVandaag++; }
      if (d.meldingen.length < 30) d.meldingen.push({ tijd: fmt(t, fmt(t, 'yyyy-MM-dd') === vandaag ? 'HH:mm' : 'd MMM HH:mm'), kid: id, klant: namen[id] || id, naam: String(r[2] || ''),
        telefoon: String(r[3] || '').replace(/^'/, ''), adres: String(r[4] || ''), probleem: String(r[5] || ''), afspraak: String(r[7] || ''), samenvatting: String(r[8] || '').slice(0, 400), spoed: spoed, vandaag: fmt(t, 'yyyy-MM-dd') === vandaag });
    }
  }
  klanten.forEach(function (k) {
    const id = String(k.KLANT_ID);
    if (id === 'TEST' || /^TEST\b/.test(String(k.KLANT_NAAM || ''))) return;
    const status = String(k.STATUS || (String(k.ACTIEF) === 'ja' ? 'actief' : 'pauze'));
    const tot = datumTekst(k.BETAALD_TOT);
    const dagen = tot ? Math.round((parseLokaal(tot, '12:00') - parseLokaal(vandaag, '12:00')) / 86400000) : null;
    d.klanten.push({ id: id, actief: String(k.ACTIEF) === 'ja', email: String(k.NOTIFICATIE_DOEL || ''), telefoon: String(k.TELEFOON || '').replace(/^'/, ''), plaats: String(k.PLAATS || ''), vak: String(k.VAK || ''), prijs: Number(k.PRIJS) || 0, naam: namen[id], status: status, nummer: k.NUMMER ? mooiNummer(String(k.NUMMER).replace(/^'/, '')) : '', tot: tot, dagen: status === 'gestopt' ? null : dagen, gesprekken: perKlant[id] || 0, kosten: kostenMaand[id] || null, kanaal: KANAAL_NAMEN[String(k.KANAAL || '')] || String(k.KANAAL || ''), verwezen: k.VERWEZEN_DOOR ? (namen[String(k.VERWEZEN_DOOR)] || String(k.VERWEZEN_DOOR)) : '', tiplink: status === 'gestopt' ? '' : (function () { try { return verwijsLink(k); } catch (err) { return ''; } })(), afwezig: (function () { const a = datumTekst(k.AFWEZIG_TOT); return a && a >= vandaag ? a : ''; })() });
    if (status === 'wacht op nummer') d.waarschuwingen.push(namen[id] + ' wacht op een nummer: koop er een bij Telnyx');
    if (status !== 'gestopt' && dagen != null && dagen < 0) d.waarschuwingen.push(namen[id] + ' moet nog betalen: stuur een Tikkie');
    const kk = kostenMaand[id], pr = Number(k.PRIJS) || 0;
    if (status !== 'gestopt' && kk && Number(kk.min) > AUTO.MAX_MIN_MAAND)
      d.waarschuwingen.push(namen[id] + ' belt veel: ' + Math.round(kk.min) + ' minuten deze maand (afgesproken: ongeveer ' + AUTO.MAX_MIN_MAAND + '). Bel hem en praat over een hogere prijs.');
    if (status !== 'gestopt' && kk && pr > 0 && Number(kk.usd) > pr * 0.6)
      d.waarschuwingen.push(namen[id] + ' kost deze maand al ongeveer $ ' + Math.round(kk.usd) + ' aan gesprekken, terwijl je € ' + pr + ' vraagt. Kijk of dat klopt (veel spam of lange gesprekken?)');
  });
  const fs = ss.getSheetByName(TAB.FOUTEN);
  if (fs && fs.getLastRow() > 1) {
    const n = Math.min(200, fs.getLastRow() - 1);
    fs.getRange(fs.getLastRow() - n + 1, 1, n, 4).getValues().reverse().forEach(function (r) {
      const t = r[0] instanceof Date ? r[0] : new Date(r[0]);
      if (!isNaN(t.getTime()) && t >= dagGrens) d.fouten.push({ tijd: fmt(t, 'HH:mm'), soort: String(r[2]), melding: String(r[3]).slice(0, 120) });
    });
  }
  const volg = { 'wacht op nummer': 0, doorschakelen: 1, live: 2, actief: 2, pauze: 3, gestopt: 9 };
  d.klanten.sort(function (a, b) { return (volg[a.status] != null ? volg[a.status] : 5) - (volg[b.status] != null ? volg[b.status] : 5); });
  try { // is het systeem zelf gezond? (zelfde gegevens als de waakhond bij GitHub)
    const minuten = function (k) { const t = Date.parse(prop(k)); return isNaN(t) ? null : Math.max(0, Math.round((nu.getTime() - t) / 60000)); };
    const r = minuten('HARTSLAG'), u = minuten('UPDATER_HARTSLAG'), z = prop('ZELFTEST');
    d.systeem = { ronde: r, updater: u, zelftest: z };
    if (r !== null && r > 180) d.waarschuwingen.push('De uurronde draait al ' + Math.round(r / 60) + ' uur niet. Open de spreadsheet: vraagt Google om toestemming, klik dan op Toestaan');
    if (u !== null && u > 60) d.waarschuwingen.push('De automatische updates draaien al ' + u + ' minuten niet. Open de spreadsheet: vraagt Google om toestemming, klik dan op Toestaan');
    if (/^fout/.test(z)) d.waarschuwingen.push('De zelftest van vandaag is mislukt. Kijk hieronder bij Problemen wat er misging');
  } catch (err) { /* geen systeeminfo: ook goed */ }
  try { const w = JSON.parse(prop('MAIL_WACHTRIJ') || '[]').length; if (w) d.waarschuwingen.push(w + (w === 1 ? ' melding wacht' : ' meldingen wachten') + ' op een mail (limiet op): gaat vanzelf elk uur opnieuw'); } catch (err) { /* lege rij */ }
  if (d.fouten.length >= 5) d.waarschuwingen.push(d.fouten.length + ' problemen in de laatste 24 uur: kijk bij Systeem');
  try {
    const v = JSON.parse(prop('VAPI_TEGOED') || 'null');
    if (!v) d.waarschuwingen.push('Vul je Vapi-tegoed in (tab Systeem), dan waarschuwt het systeem je voordat het op is');
    if (v && isFinite(v.usd)) {
      d.vapi = { usd: v.usd, autoReload: !!v.autoReload, status: v.status || '', tijd: v.tijd || '', geschat: !!v.geschat };
      if (v.status && v.status !== 'active') d.waarschuwingen.push('Je Vapi-account staat op ' + v.status + ': telefonistes nemen niet op. Ga naar dashboard.vapi.ai → Billing');
      else if (v.usd < AUTO.VAPI_MIN_TEGOED && !(v.geschat && v.autoReload)) d.waarschuwingen.push('Vapi-tegoed bijna op ($ ' + Number(v.usd).toFixed(2) + '): stort bij op dashboard.vapi.ai → Billing');
      else if (!v.autoReload && v.usd < 20) d.waarschuwingen.push('Zet auto-reload aan bij Vapi (dashboard.vapi.ai → Billing), anders stopt alles als het tegoed op is');
    }
  } catch (err) { /* tegoed is extra */ }
  try {
    const b = telnyx('get', '/balance'), bd = b.body && b.body.data;
    if (b.code === 200 && bd) {
      const v = Number(bd.available_credit != null ? bd.available_credit : bd.balance);
      d.telnyx = v.toFixed(2) + ' ' + String(bd.currency || '');
      if (v < AUTO.TELNYX_MIN_TEGOED) d.waarschuwingen.push('Telnyx-tegoed bijna op: stort bij op portal.telnyx.com');
    } else if (!prop('TELNYX_SLEUTEL')) d.telnyx = 'nog niet gekoppeld';
  } catch (err) { /* tegoed is extra */ }
  try {
    const over = MailApp.getRemainingDailyQuota(); d.mailOver = over;
    if (over <= 20) d.waarschuwingen.push('Bijna geen mails meer over vandaag (' + over + ')');
  } catch (err) { /* geen quotum */ }
  return d;
}

// ===================== 1. AANMELDEN =====================
/** Formulier op de website. Maakt nog niks aan: eerst moet de vakman zijn e-mail bevestigen. */
function aanmelden(d) {
  try {
    if (schoon(d.website, 200)) return { ok: true }; // onzichtbaar vakje: alleen robots vullen dit in
    const email = schoon(d.email, 120).toLowerCase();
    const naam = schoon(d.naam, 60), plaats = schoon(d.plaats, 60);
    const fouten = [];
    if (naam.length < 2) fouten.push('Vul de naam van je bedrijf in.');
    if (plaats.length < 2) fouten.push('Vul je plaats in.');
    if (!geldigeEmail(email)) fouten.push('Je e-mailadres klopt niet.');
    if (!normaliseerTelefoon(d.spoednummer)) fouten.push('Je 06-nummer klopt niet (10 cijfers, bijvoorbeeld 0612345678).');
    if (!VAKKEN[d.vak]) fouten.push('Kies je vak.');
    if (d.akkoord !== true && d.akkoord !== 'ja') fouten.push('Vink aan dat je akkoord gaat met de voorwaarden.');
    if (fouten.length) return { ok: false, fout: fouten.join(' ') };

    const dubbel = alleKlanten().some(function (k) {
      return String(k.NOTIFICATIE_DOEL).toLowerCase() === email && String(k.STATUS) !== 'gestopt';
    });
    if (dubbel) return { ok: false, fout: 'Met dit e-mailadres is al een Vaklijn actief. Kijk in je mail, of mail ' + AUTO.CONTACT + '.' };

    const c = CacheService.getScriptCache();
    if (c.get('aanm:' + email)) return { ok: true, al: true };
    const uur = Number(c.get('aanm:uur') || 0);
    if (uur >= AUTO.MAX_PER_UUR) return { ok: false, fout: 'Het is even erg druk. Probeer het over een uur opnieuw, of mail ' + AUTO.CONTACT + '.' };

    const token = Utilities.getUuid().replace(/-/g, '');
    zetProp('bev:' + token, JSON.stringify({ t: Date.now(), naam: naam, plaats: plaats, email: email, spoednummer: String(d.spoednummer),
      vak: d.vak, werktijden: WERKTIJD_KEUZES.indexOf(d.werktijden) >= 0 ? d.werktijden : WERKTIJD_KEUZES[0],
      voorrijkosten: schoon(d.voorrijkosten, 10), kanaal: kanaalVan(d.kanaal) }));
    c.put('aanm:' + email, '1', 600);
    c.put('aanm:uur', String(uur + 1), 3600);

    const link = AUTO.SITE + '/bevestig.html?t=' + token;
    MailApp.sendEmail({ to: email, subject: 'Bevestig je aanmelding bij Vaklijn', name: 'Vaklijn', replyTo: AUTO.CONTACT,
      body: 'Hoi! Klik op deze link om je telefoniste aan te zetten:\n' + link + '\n\nHeb jij je niet aangemeld? Dan kun je deze mail negeren.',
      htmlBody: mailKaart({ kleur: '#1b355f', label: 'Vaklijn', titel: 'Nog één klik', knop: { url: link, tekst: 'Zet mijn telefoniste aan' },
        tekst: ['Hoi! Je hebt je aangemeld voor Vaklijn met ' + naam + '.', 'Klik op de knop. Daarna zetten we je telefoniste voor je klaar en krijg je je eigen nummer, meestal binnen 1 werkdag.',
          'Heb jij je niet aangemeld? Dan kun je deze mail negeren.'], voet: 'Vaklijn · ' + AUTO.CONTACT }) });
    return { ok: true };
  } catch (err) {
    logFout('', 'aanmelden', String(err && err.message || err), String(err && err.stack || ''));
    return { ok: false, fout: 'Er ging iets mis. Mail ' + AUTO.CONTACT + ', dan regelen we het meteen.' };
  }
}

/** Klik op de link in de bevestigmail. */
function bevestig(token) {
  if (!/^[0-9a-f]{32}$/.test(token)) return { ok: false, titel: 'Deze link klopt niet', tekst: ['Kopieer de hele link uit de mail, of meld je opnieuw aan op ' + AUTO.SITE + '.'] };
  const klaar = prop('bev-klaar:' + token);
  if (klaar) return { ok: true, titel: 'Je telefoniste staat al aan', tekst: ['Kijk in je mail voor je nummer en de uitleg.'] };
  const ruw = prop('bev:' + token);
  if (!ruw) return { ok: false, titel: 'Deze link is verlopen', tekst: ['Meld je opnieuw aan op ' + AUTO.SITE + '. Dat duurt 1 minuut.'] };

  const lock = LockService.getScriptLock();
  lock.waitLock(25000);
  let d;
  try {
    if (prop('bev-klaar:' + token)) return { ok: true, titel: 'Je telefoniste staat al aan', tekst: ['Kijk in je mail voor je nummer en de uitleg.'] };
    d = JSON.parse(ruw);
    // Twee keer aangemeld en op beide links geklikt? Dan maar één telefoniste.
    const mail = String(d.email || '').trim().toLowerCase();
    if (mail && alleKlanten().some(function (k) { return String(k.NOTIFICATIE_DOEL || '').trim().toLowerCase() === mail && String(k.STATUS) !== 'gestopt'; })) {
      zetProp('bev-klaar:' + token, JSON.stringify({ t: Date.now(), dubbel: true }));
      wisProp('bev:' + token);
      return { ok: true, titel: 'Je telefoniste staat al aan', tekst: ['Je had je al aangemeld met dit e-mailadres. Kijk in je mail voor je nummer en de uitleg.'] };
    }
    zetProp('bev-klaar:' + token, JSON.stringify({ t: Date.now(), bezig: true }));
  } finally { lock.releaseLock(); }

  const r = maakKlant({ naam: d.naam, plaats: d.plaats, email: d.email, spoednummer: d.spoednummer, vak: d.vak, werktijden: d.werktijden,
    voorrijkosten: d.voorrijkosten, plannen: 'nee', prijs: AUTO.PRIJS, bron: 'website' });
  if (!r.ok) {
    wisProp('bev-klaar:' + token); // nog een keer klikken mag
    logFout('', 'bevestigen', r.fout, JSON.stringify(d));
    beheerMail('⚠️ Aanmelding lukte niet: ' + d.naam, ['Fout: ' + r.fout, 'E-mail: ' + d.email, 'Telefoon: ' + d.spoednummer,
      'De vakman kan nog een keer op de link klikken. Lukt het niet? Neem contact met hem op.']);
    return { ok: false, titel: 'Bijna gelukt', tekst: ['Er ging iets mis aan onze kant. We hebben een melding gekregen en lossen het vandaag op.', 'Je kunt het over een paar minuten nog een keer proberen met dezelfde link.'] };
  }
  zetProp('bev-klaar:' + token, JSON.stringify({ t: Date.now(), id: r.id }));
  wisProp('bev:' + token);
  let kanaal = kanaalVan(d.kanaal), verwijzer = null;
  try { verwijzer = verwijsAanmelding(r.id, kanaal, d.email); if (verwijzer) kanaal = 'verwijzing'; } catch (err) { logFout(r.id || '', 'verwijzing', String(err && err.message || err), kanaal); }
  if (/^ref-/.test(kanaal)) kanaal = 'via-via'; // onbekende of eigen code: wel via-via, geen beloning
  if (kanaal) try { zetKolom(r.id, 'KANAAL', kanaal); } catch (err) { logFout(r.id || '', 'kanaal', String(err && err.message || err), kanaal); }
  try { beheerMail('🆕 Nieuwe klant: ' + d.naam, ['Plaats: ' + d.plaats, 'Vak: ' + d.vak, 'E-mail: ' + d.email, 'Telefoon: ' + mooiNummer(normaliseerTelefoon(d.spoednummer)),
    'Kwam via: ' + (KANAAL_NAMEN[kanaal] || kanaal || 'onbekend') + (verwijzer ? ' (' + (verwijzer.KLANT_NAAM_KORT || verwijzer.KLANT_ID) + ')' : ''),
    r.nummer ? 'Nummer gekoppeld: ' + mooiNummer(r.nummer) : 'Nog geen nummer: de voorraad is leeg. Koop een nummer bij Telnyx, de rest gaat vanzelf.',
    'Je hoeft niks te doen.']); } catch (err) { logFout(r.id || '', 'mail', String(err && err.message || err), ''); }
  return { ok: true, titel: 'Gelukt! Je telefoniste staat aan',
    tekst: r.nummer ? ['Je eigen Vaklijn-nummer is ' + mooiNummer(r.nummer) + '.', 'We hebben je een mail gestuurd met nog één stap van 1 minuut: je telefoon doorschakelen.']
      : ['We zoeken nu een eigen nummer voor je uit. Je krijgt het binnen 1 werkdag per mail, met de uitleg erbij.'] };
}

// ===================== 2. NUMMERS =====================
function vapi(methode, pad, body) {
  const sleutel = prop('VAPI_KEY');
  if (!sleutel) return { code: 0, body: null };
  const opt = { method: methode, muteHttpExceptions: true, headers: { Authorization: 'Bearer ' + sleutel } };
  if (body !== undefined) { opt.contentType = 'application/json'; opt.payload = JSON.stringify(body); }
  const res = UrlFetchApp.fetch('https://api.vapi.ai' + pad, opt);
  let b = null; try { b = JSON.parse(res.getContentText()); } catch (e) { b = null; }
  return { code: res.getResponseCode(), body: b };
}

function twilio(methode, pad, form) {
  const sid = prop('TWILIO_SID'), tok = prop('TWILIO_TOKEN');
  if (!sid || !tok) return { code: 0, body: null };
  const opt = { method: methode, muteHttpExceptions: true, headers: { Authorization: 'Basic ' + Utilities.base64Encode(sid + ':' + tok) } };
  if (form) opt.payload = form;
  const res = UrlFetchApp.fetch('https://api.twilio.com/2010-04-01/Accounts/' + sid + pad, opt);
  let b = null; try { b = JSON.parse(res.getContentText()); } catch (e) { b = null; }
  return { code: res.getResponseCode(), body: b };
}

function telnyx(methode, pad, body) {
  const sleutel = prop('TELNYX_SLEUTEL');
  if (!sleutel) return { code: 0, body: null };
  const opt = { method: methode, muteHttpExceptions: true, headers: { Authorization: 'Bearer ' + sleutel } };
  if (body !== undefined) { opt.contentType = 'application/json'; opt.payload = JSON.stringify(body); }
  const res = UrlFetchApp.fetch('https://api.telnyx.com/v2' + pad, opt);
  let b = null; try { b = JSON.parse(res.getContentText()); } catch (e) { b = null; }
  return { code: res.getResponseCode(), body: b };
}

/** Alle actieve nummers in je Telnyx-account (in +31...-vorm). */
function telnyxNummers() {
  const uit = [];
  for (let pagina = 1; pagina <= 10; pagina++) {
    const r = telnyx('get', '/phone_numbers?page%5Bsize%5D=250&page%5Bnumber%5D=' + pagina);
    if (r.code !== 200 || !r.body || !Array.isArray(r.body.data)) return pagina === 1 ? null : uit;
    r.body.data.forEach(function (n) { if (n && n.phone_number && (!n.status || n.status === 'active')) uit.push(String(n.phone_number)); });
    const meta = r.body.meta || {};
    if (!meta.total_pages || pagina >= meta.total_pages) break;
  }
  return uit;
}

/**
 * Doorverbinden bij spoed gaat via Telnyx naar het 06 van de vakman. Telnyx belt standaard alleen naar de VS en Canada.
 * Dit zet bellen naar Nederland aan en koppelt het uitgaande profiel aan de verbinding van de nummers. Elke ochtend, tot het klaar is.
 */
function telnyxUitgaandRegelen() {
  if (!prop('TELNYX_SLEUTEL') || prop('TELNYX_UIT_OK')) return 'niets te doen';
  const nr = telnyx('get', '/phone_numbers?page%5Bsize%5D=250');
  if (nr.code !== 200 || !nr.body || !Array.isArray(nr.body.data)) return 'nummers ophalen mislukt';
  const verbindingen = [];
  nr.body.data.forEach(function (n) { if (n && n.connection_id && verbindingen.indexOf(String(n.connection_id)) < 0) verbindingen.push(String(n.connection_id)); });
  if (!verbindingen.length) return 'nog geen gekoppeld nummer'; // eerst importeert Vapi het nummer, dan pas is er een verbinding
  const fouten = [];
  const metNL = function (p) {
    const lijst = (p.whitelisted_destinations || ['US', 'CA']).slice();
    if (lijst.indexOf('NL') >= 0) return true;
    lijst.push('NL');
    const r = telnyx('patch', '/outbound_voice_profiles/' + p.id, { name: p.name, whitelisted_destinations: lijst });
    if (r.code >= 300) { fouten.push('Bellen naar Nederland aanzetten lukte niet (' + r.code + '): ' + JSON.stringify(r.body).slice(0, 300)); return false; }
    return true;
  };
  const pr = telnyx('get', '/outbound_voice_profiles?page%5Bsize%5D=250');
  const profielen = (pr.body && pr.body.data) || [];
  let eigen = profielen.filter(function (p) { return p.name === 'Vaklijn'; })[0] || null;
  verbindingen.forEach(function (cid) {
    const c = telnyx('get', '/connections/' + encodeURIComponent(cid));
    const d = c.body && c.body.data;
    if (c.code !== 200 || !d) { fouten.push('Verbinding ' + cid + ' niet gevonden (' + c.code + ').'); return; }
    if (d.outbound_voice_profile_id) {
      const p = profielen.filter(function (x) { return String(x.id) === String(d.outbound_voice_profile_id); })[0];
      if (p) metNL(p); else fouten.push('Uitgaand profiel ' + d.outbound_voice_profile_id + ' niet gevonden.');
      return;
    }
    if (!eigen) {
      const n = telnyx('post', '/outbound_voice_profiles', { name: 'Vaklijn', whitelisted_destinations: ['NL'] });
      if (n.code >= 300 || !n.body || !n.body.data) { fouten.push('Uitgaand profiel maken lukte niet (' + n.code + '): ' + JSON.stringify(n.body).slice(0, 300)); return; }
      eigen = n.body.data;
    } else if (!metNL(eigen)) return;
    const soort = String(d.record_type || '');
    let r;
    if (soort === 'fqdn_connection') r = telnyx('patch', '/fqdn_connections/' + cid, { outbound: { outbound_voice_profile_id: String(eigen.id) } });
    else if (soort === 'credential_connection') r = telnyx('patch', '/credential_connections/' + cid, { outbound: { outbound_voice_profile_id: String(eigen.id) } });
    else if (soort === 'call_control_application') r = telnyx('patch', '/call_control_applications/' + cid, { application_name: d.connection_name, webhook_event_url: d.webhook_event_url, outbound: { outbound_voice_profile_id: String(eigen.id) } });
    else { fouten.push('Onbekende soort verbinding: ' + soort); return; }
    if (r.code >= 300) fouten.push('Profiel koppelen lukte niet (' + r.code + '): ' + JSON.stringify(r.body).slice(0, 300));
  });
  if (!fouten.length) {
    zetProp('TELNYX_UIT_OK', vandaagTekst());
    beheerMail('✅ Doorverbinden bij spoed staat klaar', ['Telnyx mag nu naar Nederlandse nummers bellen. Bij spoed kan de telefoniste doorverbinden naar het 06 van de vakman.']);
    return 'klaar';
  }
  const sl = 'telnyxuit:' + vandaagTekst();
  if (!prop(sl)) {
    zetProp(sl, '1');
    beheerMail('⚠️ Doorverbinden bij spoed werkt nog niet', ['Bij spoed moet Telnyx naar het 06 van de vakman bellen. Dat kon ik niet helemaal zelf aanzetten.',
      'Doe dit 1 keer in Telnyx (portal.telnyx.com):', '1. Voice → Outbound Voice Profiles → open het profiel (of maak "Vaklijn").',
      '2. Zet bij Destinations ook Netherlands aan.', '3. Klik "Add connections/apps to profile", kies Vapi en sla op.',
      'Vraagt Telnyx om "Level 2 verification"? Doe die (Account → Verifications). Daarna gaat de rest vanzelf.', '', 'Wat Telnyx zei:'].concat(fouten));
  }
  return 'fout: ' + fouten.join(' | ');
}

/**
 * De demo op de website gebruikt een openbare Vapi-sleutel. Zonder afscherming kan iedereen die sleutel kopiëren
 * en op jouw kosten eigen gesprekken voeren. Dit zet elke openbare sleutel vast op alleen de demo-telefoniste,
 * en de website-sleutel ook nog op alleen vaklijn.com.
 */
function publiekeSleutelsAfschermen() {
  if (prop('PUBLIEK_OK') === AUTO.PUBLIEKE_SLEUTEL + '|' + AUTO.DEMO_ASSISTENT) return 'niets te doen';
  const r = vapi('get', '/token?limit=100');
  const lijst = Array.isArray(r.body) ? r.body : ((r.body && r.body.results) || []);
  if (r.code !== 200) return 'ophalen mislukt (' + r.code + ')';
  let site = false, mis = 0;
  lijst.filter(function (t) { return t && t.tag === 'public'; }).forEach(function (t) {
    const isSite = t.id === AUTO.PUBLIEKE_SLEUTEL || t.value === AUTO.PUBLIEKE_SLEUTEL;
    const regels = { enabled: true, allowedAssistantIds: [AUTO.DEMO_ASSISTENT], allowTransientAssistant: false };
    if (isSite) { regels.allowedOrigins = ['https://vaklijn.com', 'https://www.vaklijn.com', 'https://vaklijn.github.io']; site = true; }
    const p = vapi('patch', '/token/' + encodeURIComponent(t.id), { restrictions: regels });
    if (p.code >= 300) { mis++; logFout('', 'sleutel-afschermen', 'Vapi ' + p.code, JSON.stringify(p.body).slice(0, 500)); }
  });
  if (site && !mis) { zetProp('PUBLIEK_OK', AUTO.PUBLIEKE_SLEUTEL + '|' + AUTO.DEMO_ASSISTENT); return 'klaar'; }
  return site ? 'deels mislukt' : 'website-sleutel niet gevonden';
}

/** Privacy: op de site beloven we dat er geen geluidsopnames worden bewaard. Ook de demo-telefoniste moet dus niet opnemen. */
function demoOpnameUit() {
  // v2: ook een tijdslimiet. Een demo hoeft niet langer dan 5 minuten; zegt een bezoeker 20 seconden niks, dan hangt ze op.
  const KLAAR = AUTO.DEMO_ASSISTENT + ':v2';
  if (prop('DEMO_OPNAME_UIT') === KLAAR) return 'niets te doen';
  const r = vapi('get', '/assistant/' + AUTO.DEMO_ASSISTENT);
  if (r.code !== 200 || !r.body) return 'ophalen mislukt (' + r.code + ')';
  const plan = r.body.artifactPlan || {}, wijzig = {};
  if (plan.recordingEnabled !== false || plan.videoRecordingEnabled) wijzig.artifactPlan = Object.assign({}, plan, { recordingEnabled: false, videoRecordingEnabled: false });
  if (!(Number(r.body.maxDurationSeconds) > 0 && Number(r.body.maxDurationSeconds) <= 300)) wijzig.maxDurationSeconds = 300;
  if (!(Number(r.body.silenceTimeoutSeconds) >= 10 && Number(r.body.silenceTimeoutSeconds) <= 20)) wijzig.silenceTimeoutSeconds = 20;
  if (Object.keys(wijzig).length) {
    const p = vapi('patch', '/assistant/' + AUTO.DEMO_ASSISTENT, wijzig);
    if (p.code >= 300) { logFout('', 'demo-opname', 'Vapi ' + p.code, JSON.stringify(p.body).slice(0, 500)); return 'mislukt'; }
  }
  zetProp('DEMO_OPNAME_UIT', KLAAR);
  return 'klaar';
}

/**
 * Privacy: op de site staat dat gesprekken na 12 maanden weg zijn. In de spreadsheet gebeurt dat al (opruimen);
 * dit wist ook de kopie bij Vapi. Elke dag hooguit 100, dus een achterstand loopt vanzelf in.
 */
function vapiGesprekkenOpruimen(nu) {
  const grens = new Date((nu || new Date()).getTime()); grens.setMonth(grens.getMonth() - 12);
  const r = vapi('get', '/call?limit=100&createdAtLt=' + encodeURIComponent(grens.toISOString()));
  if (r.code !== 200) return -1;
  const lijst = Array.isArray(r.body) ? r.body : ((r.body && r.body.results) || []);
  let weg = 0;
  lijst.forEach(function (c) {
    if (!c || !c.id || (c.createdAt && new Date(c.createdAt) >= grens)) return;
    const d = vapi('delete', '/call/' + encodeURIComponent(c.id));
    if (d.code < 300) weg++; else logFout('', 'vapi-opruimen', 'Vapi ' + d.code, String(c.id));
  });
  return weg;
}

/**
 * Vangnet: elk uur alle gesprekken van het laatste etmaal bij Vapi nalopen.
 * Kwam een melding niet binnen (server even plat, webhook mislukt), dan wordt hij alsnog verwerkt en gemaild.
 * Dubbel kan niet: verwerkEindrapport slaat een gesprek over dat al in Meldingen staat.
 */
function gesprekkenNalopen(nu) {
  nu = nu || new Date();
  const lijst = vapiGesprekken(new Date(nu.getTime() - 26 * 3600000), nu);
  if (!lijst) return -1;
  const perAssistent = {};
  // Niet voor gestopte klanten: die krijgen via de gewone weg ook geen meldingen meer. Gepauzeerd telt wel mee.
  alleKlanten().forEach(function (k) { if (k.VAPI_ASSISTANT_ID && String(k.KLANT_ID) !== 'TEST' && String(k.STATUS) !== 'gestopt') perAssistent[String(k.VAPI_ASSISTANT_ID)] = String(k.KLANT_ID); });
  let sh = null; try { sh = blad(TAB.MELDINGEN, KOP_MELDINGEN); } catch (err) { return -1; }
  let gered = 0;
  lijst.forEach(function (c) {
    if (!c || !c.id || c.status !== 'ended') return;
    const id = perAssistent[String(c.assistantId || '')];
    if (!id) return;
    const klaar = new Date(c.endedAt || c.updatedAt || c.createdAt);
    if (isNaN(klaar.getTime()) || nu.getTime() - klaar.getTime() < 10 * 60000) return; // webhook krijgt eerst 10 minuten
    if (sh.createTextFinder(String(c.id)).matchEntireCell(true).findNext()) return;
    const klant = laadKlant(id);
    if (!klant) return;
    try {
      verwerkEindrapport(klant, { type: 'end-of-call-report', endedReason: String(c.endedReason || 'nagelopen'), call: { id: String(c.id), type: String(c.type || '') },
        customer: c.customer || {}, analysis: c.analysis || {}, artifact: c.artifact || {}, transcript: c.transcript || '' });
      gered++;
    } catch (err) { logFout(id, 'nalopen', String(err && err.message || err), String(c.id)); }
  });
  if (gered) logFout('', 'nagelopen', gered + (gered === 1 ? ' gesprek' : ' gesprekken') + ' kwam niet vanzelf binnen en is alsnog verwerkt en gemaild', '');
  return gered;
}

/**
 * Alle gesprekken tussen twee tijden, ook als het er meer dan 100 zijn (Vapi geeft er max 100 per keer).
 * Geeft null als Vapi niet goed antwoordt.
 */
function vapiGesprekken(van, tot) {
  const alles = [], gezien = {};
  let grens = tot;
  for (let pagina = 0; pagina < 30; pagina++) {
    const r = vapi('get', '/call?limit=100&createdAtGe=' + encodeURIComponent(van.toISOString()) + '&createdAtLt=' + encodeURIComponent(grens.toISOString()));
    if (r.code !== 200) return pagina ? alles : null;
    const lijst = Array.isArray(r.body) ? r.body : ((r.body && r.body.results) || []);
    let oudste = null;
    lijst.forEach(function (c) {
      if (!c || !c.id || gezien[c.id]) return; gezien[c.id] = 1; alles.push(c);
      const t = new Date(c.createdAt); if (!isNaN(t.getTime()) && (!oudste || t < oudste)) oudste = t;
    });
    if (lijst.length < 100 || !oudste || oudste >= grens) break;
    grens = oudste;
  }
  return alles;
}

/**
 * Wat kosten de gesprekken per klant? Elke dag de kosten van gisteren optellen (Vapi rekent in dollars).
 * Zo zie je in de kantoor-app of een klant winst oplevert. Lukt het niet, dan het volgende uur opnieuw.
 */
/** Eerlijk gebruik: boven AUTO.MAX_MIN_MAAND belminuten krijgt Rayan 1 mail per klant per maand. De klant wordt NIET afgesneden. */
function eerlijkGebruikCheck(maandTekst, maand) {
  const namen = {};
  alleKlanten().forEach(function (k) { namen[String(k.KLANT_ID)] = String(k.KLANT_NAAM_KORT || k.KLANT_NAAM || k.KLANT_ID); });
  Object.keys(maand).forEach(function (id) {
    if (!namen[id]) return;
    const m = maand[id];
    if (!(Number(m.min) > AUTO.MAX_MIN_MAAND)) return;
    const sl = 'eerlijk:' + id + ':' + maandTekst;
    if (prop(sl)) return;
    zetProp(sl, maandTekst + '-01');
    beheerMail('📞 ' + namen[id] + ' belt veel: ' + Math.round(m.min) + ' minuten deze maand',
      ['Afspraak in de voorwaarden: ongeveer ' + AUTO.MAX_MIN_MAAND + ' belminuten per maand zit erbij.', 'Deze klant zit nu op ' + Math.round(m.min) + ' minuten (' + m.n + ' gesprekken, kosten ongeveer $ ' + (Number(m.usd) || 0).toFixed(2) + ').',
       'Je hoeft niks te doen. Wordt het structureel veel, bel de klant en spreek een hogere prijs af. Controleer ook of het geen spam of een vastlopend gesprek is.']);
  });
}

function kostenBijhouden(nu) {
  nu = nu || new Date();
  const gisteren = fmt(new Date(nu.getTime() - 86400000), 'yyyy-MM-dd');
  const laatste = prop('KOSTEN_DAG');
  if (laatste >= gisteren) return 'al gedaan';
  // Eerste keer: vanaf de 1e van deze maand. Een gemiste dag (Vapi plat) wordt later alsnog geteld.
  let dag = laatste ? fmt(new Date(parseLokaal(laatste, '12:00').getTime() + 86400000), 'yyyy-MM-dd') : gisteren.slice(0, 8) + '01';
  const perAssistent = {};
  alleKlanten().forEach(function (k) { if (k.VAPI_ASSISTANT_ID) perAssistent[String(k.VAPI_ASSISTANT_ID)] = String(k.KLANT_ID); });
  perAssistent[AUTO.DEMO_ASSISTENT] = 'DEMO';
  let geteld = 0;
  for (let i = 0; i < 40 && dag <= gisteren; i++) {
    const volgende = fmt(new Date(parseLokaal(dag, '12:00').getTime() + 86400000), 'yyyy-MM-dd');
    const lijst = vapiGesprekken(parseLokaal(dag, '00:00'), parseLokaal(volgende, '00:00'));
    if (!lijst) return geteld ? geteld + ' gesprekken geteld, rest later' : 'Vapi antwoordt niet';
    const sleutel = 'KOSTEN_' + dag.slice(0, 7);
    let maand = {}; try { maand = JSON.parse(prop(sleutel) || '{}') || {}; } catch (err) { maand = {}; }
    lijst.forEach(function (c) {
      const id = perAssistent[String(c.assistantId || '')] || 'OVERIG';
      const m = maand[id] || (maand[id] = { usd: 0, min: 0, n: 0 });
      m.usd = Math.round((m.usd + (Number(c.cost) || 0)) * 10000) / 10000;
      const duur = (new Date(c.endedAt) - new Date(c.startedAt)) / 60000;
      if (duur > 0 && duur < 120) m.min = Math.round((m.min + duur) * 10) / 10;
      m.n++;
    });
    zetProp(sleutel, JSON.stringify(maand));
    try { eerlijkGebruikCheck(dag.slice(0, 7), maand); } catch (err) { logFout('', 'eerlijk-gebruik', String(err && err.message || err), ''); }
    zetProp('KOSTEN_DAG', dag);
    geteld += lijst.length;
    dag = volgende;
  }
  return geteld + ' gesprekken geteld';
}

/**
 * Vapi-tegoed VOORDAT het op is. Vapi zet het tegoed in het organisatie-object (subscription.credits).
 * We bewaren alleen het bedrag, auto-reload aan/uit en de status; de rest (geheimen) raken we niet aan.
 */
function vapiTegoedOphalen() {
  const pak = function (o) {
    if (!o) return null;
    if (o.subscription && o.subscription.credits != null) return o.subscription;
    return o.credits != null && o.status ? o : null; // /subscription geeft het abonnement zelf
  };
  const codes = [];
  let sub = null, id = '';
  const probeer = function (pad) {
    const r = vapi('get', pad); codes.push(pad.replace(/\/[0-9a-f-]{20,}$/, '/id') + ':' + r.code);
    if (r.code !== 200 || !r.body) return;
    const lijst = Array.isArray(r.body) ? r.body : [r.body];
    for (let i = 0; i < lijst.length && !sub; i++) { sub = pak(lijst[i]); if (!id && lijst[i] && lijst[i].orgId) id = String(lijst[i].orgId); if (!id && pad === '/org' && lijst[i] && lijst[i].id) id = String(lijst[i].id); }
  };
  probeer('/org');
  if (!sub && !id) probeer('/call?limit=1'); // elk gesprek kent het organisatie-nummer
  if (!sub && id) probeer('/org/' + encodeURIComponent(id));
  if (!sub) probeer('/subscription');
  if (!sub) return { fout: codes.join(' ') };
  const usd = Number(sub.credits);
  if (!isFinite(usd)) return { fout: 'onleesbaar' };
  const ar = sub.autoReloadPlan;
  return { usd: usd, autoReload: !!(ar && Number(ar.credits) > 0), status: String(sub.status || '') };
}
/**
 * Vapi geeft het tegoed niet aan onze sleutel (401). Daarom: jij vult het bedrag 1 keer in (kantoor-app, tab Systeem),
 * en elk uur trekt het systeem de kosten van alle gesprekken sinds dat moment eraf. Zo weet je het vóórdat het op is.
 */
function vapiTegoedSchatting() {
  let h = null; try { h = JSON.parse(prop('VAPI_TEGOED_HAND') || 'null'); } catch (err) { h = null; }
  if (!h || !isFinite(Number(h.usd)) || !h.tijd) return null;
  const sinds = new Date(h.tijd), lijst = vapiGesprekken(sinds, new Date());
  if (lijst === null) return { fout: 'gesprekken ophalen mislukt' };
  let kosten = 0;
  lijst.forEach(function (c) { if (Date.parse(c.createdAt) >= sinds.getTime()) kosten += Number(c.cost) || 0; });
  return { usd: Number(h.usd) - kosten, autoReload: !!h.autoReload, status: 'active', geschat: true, kosten: kosten };
}
function vapiTegoedInvullen(usd, autoReload) {
  const v = Number(String(usd).replace(',', '.'));
  if (!isFinite(v) || v < 0 || v > 100000) return { ok: false, fout: 'Vul een bedrag in, bijvoorbeeld 12.50' };
  zetProp('VAPI_TEGOED_HAND', JSON.stringify({ usd: Math.round(v * 100) / 100, autoReload: !!autoReload, tijd: new Date().toISOString() }));
  wisProp('vapi-tegoed:' + vandaagTekst()); // nieuw bedrag: mag vandaag weer waarschuwen als het tóch laag is
  try { vapiTegoedCheck(); } catch (err) { logFout('', 'vapi-tegoed', String(err && err.message || err), ''); }
  return { ok: true, melding: 'Opgeslagen. Het systeem trekt vanaf nu de kosten van elk gesprek eraf en waarschuwt je op tijd.' };
}
function vapiTegoedCheck() {
  if (!prop('VAPI_KEY')) return 'geen sleutel';
  const dag = vandaagTekst();
  let t = null;
  // Rechtstreeks bij Vapi vragen: hooguit 1 keer per dag (onze sleutel mag het meestal niet zien)
  if (prop('VAPI_TEGOED_API') !== dag) {
    const api = vapiTegoedOphalen();
    zetProp('VAPI_TEGOED_STAAT', (api.fout ? 'fout ' + api.fout : 'gelezen') + ' ' + new Date().toISOString().slice(0, 16));
    if (api.fout) zetProp('VAPI_TEGOED_API', dag); else t = api;
  }
  if (!t) {
    const s = vapiTegoedSchatting();
    if (!s) { zetProp('VAPI_TEGOED', ''); return 'onbekend: vul je tegoed in'; }
    if (s.fout) { if (prop('VAPI_TEGOED_FOUT') !== dag) { zetProp('VAPI_TEGOED_FOUT', dag); logFout('', 'vapi-tegoed', s.fout, ''); } return 'onbekend (' + s.fout + ')'; }
    t = s;
    zetProp('VAPI_TEGOED_STAAT', 'geschat ' + new Date().toISOString().slice(0, 16));
  }
  zetProp('VAPI_TEGOED', JSON.stringify({ usd: Math.round(t.usd * 100) / 100, autoReload: t.autoReload, status: t.status, geschat: !!t.geschat, tijd: new Date().toISOString() }));
  const bevroren = t.status && t.status !== 'active';
  if (!bevroren && (t.usd >= AUTO.VAPI_MIN_TEGOED || (t.geschat && t.autoReload))) return 'ok';
  const sleutel = 'vapi-tegoed:' + dag;
  if (prop(sleutel)) return 'al gemaild';
  zetProp(sleutel, '1');
  beheerMail(bevroren ? '🚨 Vapi-account staat op ' + t.status + ': telefonistes nemen NIET op' : '🚨 Vapi-tegoed bijna op (' + (t.geschat ? 'ongeveer ' : '') + '$ ' + Math.max(0, t.usd).toFixed(2) + ')', [
    bevroren ? 'Vapi heeft je account geblokkeerd (meestal een mislukte betaling).' : 'Is het tegoed op, dan neemt geen enkele telefoniste meer op. Ook de demo op de site werkt dan niet.',
    'Zo los je het op (2 minuten):', '1. Ga naar dashboard.vapi.ai en log in', '2. Billing → tegoed toevoegen (bijvoorbeeld $ 20)',
    t.autoReload ? '3. Auto-reload staat al aan: kijk of je betaalkaart nog werkt.' : '3. Zet auto-reload aan, dan gebeurt dit nooit meer.',
    t.geschat ? '4. Vul daarna het nieuwe bedrag in je kantoor-app in (tab Systeem → Vapi-tegoed).' : '']);
  return 'gemaild';
}

/** Telnyx-tegoed op = alle nummers dood. Elk uur kijken; te laag -> 1 mail per dag. */
function telnyxTegoedCheck() {
  if (!prop('TELNYX_SLEUTEL')) return 'geen sleutel';
  const r = telnyx('get', '/balance');
  const d = r.body && r.body.data;
  if (r.code !== 200 || !d) return 'ophalen mislukt (' + r.code + ')';
  const vrij = Number(d.available_credit != null ? d.available_credit : d.balance);
  if (!isFinite(vrij) || vrij >= AUTO.TELNYX_MIN_TEGOED) return 'ok';
  const sleutel = 'telnyx-tegoed:' + fmt(new Date(), 'yyyy-MM-dd');
  if (prop(sleutel)) return 'al gemaild';
  zetProp(sleutel, '1');
  const munt = String(d.currency || '');
  beheerMail('🚨 Telnyx-tegoed bijna op (' + vrij.toFixed(2) + ' ' + munt + ')', [
    'Is het tegoed op, dan werken alle telefoonnummers van je klanten niet meer.',
    'Zo los je het op (2 minuten):', '1. Ga naar portal.telnyx.com en log in', '2. Billing → Add funds (stort bijvoorbeeld 25)',
    '3. Zet Auto Recharge aan, dan gebeurt dit nooit meer.']);
  return 'gemaild';
}

function nummerRijen() {
  const sh = blad(TAB_NUMMERS, KOP_NUMMERS);
  return sh.getDataRange().getValues().slice(1).map(function (r, i) {
    return { rij: i + 2, nummer: String(r[0]).replace(/^'/, ''), id: String(r[1]), status: String(r[2]), klant: String(r[3]), sinds: r[4] };
  }).filter(function (x) { return x.id; });
}
function zetNummerRij(rij, status, klant) {
  blad(TAB_NUMMERS, KOP_NUMMERS).getRange(rij, 3, 1, 3).setValues([[status, klant || '', new Date()]]);
}

/** Nummerwerk heeft een eigen slot (los van gesprekken), zodat meldingen nooit hoeven te wachten op nummers. */
function nummerSlot() { return LockService.getDocumentLock ? LockService.getDocumentLock() : LockService.getScriptLock(); }

/** Zet nieuwe nummers (uit Telnyx, Twilio en Vapi) in het tabblad Nummers. Veilig om tegelijk aan te roepen. */
function synchroniseerNummers() {
  const lock = nummerSlot();
  if (!lock.tryLock(25000)) return { ok: false, druk: true };
  try { return synchroniseerNummersZonderSlot(); } finally { lock.releaseLock(); }
}

/** Nummers die al aan iets hangen (zoals je demo) blijven buiten. Alleen aanroepen terwijl je het nummerslot hebt. */
function synchroniseerNummersZonderSlot() {
  const v = vapi('get', '/phone-number?limit=100');
  if (v.code !== 200 || !Array.isArray(v.body)) return { ok: false };
  const inVapi = v.body.slice();
  const tw = twilio('get', '/IncomingPhoneNumbers.json?PageSize=100');
  if (tw.code === 200 && tw.body && Array.isArray(tw.body.incoming_phone_numbers)) {
    tw.body.incoming_phone_numbers.forEach(function (n) {
      if (inVapi.some(function (x) { return x.number === n.phone_number; })) return;
      const r = vapi('post', '/phone-number', { provider: 'twilio', number: n.phone_number, twilioAccountSid: prop('TWILIO_SID'),
        twilioAuthToken: prop('TWILIO_TOKEN'), name: 'Vaklijn ' + n.phone_number });
      if (r.code < 300 && r.body && r.body.id) inVapi.push(r.body);
      else logFout('', 'nummer-import', 'Twilio-nummer ' + n.phone_number + ' kon niet in Vapi: ' + r.code, JSON.stringify(r.body).slice(0, 800));
    });
  }
  if (prop('TELNYX_SLEUTEL')) {
    const tx = telnyxNummers();
    const nieuw = (tx || []).filter(function (nr) { return !inVapi.some(function (x) { return x.number === nr; }); });
    // Vapi kan de Telnyx-sleutel niet via de API opslaan. Het eerste nummer importeer je daarom 1 keer zelf in Vapi;
    // daarna hergebruikt het systeem die koppeling voor elk nieuw nummer.
    const metCred = inVapi.filter(function (x) { return x.provider === 'telnyx' && x.credentialId; })[0];
    const cred = metCred ? metCred.credentialId : prop('TELNYX_CRED');
    if (metCred && prop('TELNYX_CRED') !== cred) zetProp('TELNYX_CRED', cred);
    if (nieuw.length && !cred) {
      const sl = 'telnyxcred:' + vandaagTekst();
      if (!prop(sl)) {
        zetProp(sl, '1');
        beheerMail('☎️ Nog 1 handeling voor je Telnyx-nummer', ['Je hebt een nummer bij Telnyx: ' + mooiNummer(nieuw[0]) + '.',
          'Zet dit eerste nummer 1 keer zelf in Vapi: Vapi → Phone Numbers → Create Phone Number → Import Telnyx. Plak daar je Telnyx API-sleutel.',
          'Kies GEEN assistent. Daarna doet het systeem alle volgende nummers zelf.']);
      }
    }
    if (cred) nieuw.forEach(function (nr) {
      const r = vapi('post', '/phone-number', { provider: 'telnyx', number: nr, credentialId: cred, name: 'Vaklijn ' + nr });
      if (r.code < 300 && r.body && r.body.id) inVapi.push(r.body);
      else logFout('', 'nummer-import', 'Telnyx-nummer ' + nr + ' kon niet in Vapi: ' + r.code, JSON.stringify(r.body).slice(0, 800));
    });
  }
  const bekend = nummerRijen().map(function (x) { return x.id; });
  const sh = blad(TAB_NUMMERS, KOP_NUMMERS);
  inVapi.forEach(function (n) {
    if (!n.id || bekend.indexOf(n.id) >= 0) return;
    if (n.assistantId || n.squadId || n.workflowId) return; // hangt al ergens aan (bijv. demo): niet aankomen
    sh.appendRow(["'" + (n.number || n.sipUri || ''), n.id, 'vrij', '', new Date()]);
  });
  return { ok: true };
}

/** Gestopte nummers na de afkoeltijd weer vrijgeven. */
function afkoelenKlaar() {
  const grens = Date.now() - AUTO.AFKOEL_DAGEN * 86400000;
  nummerRijen().forEach(function (n) {
    if (n.status === 'afkoelen' && n.sinds && new Date(n.sinds).getTime() < grens) zetNummerRij(n.rij, 'vrij', '');
  });
}

function vrijeNummers() {
  // Staat hetzelfde nummer er per ongeluk twee keer in? Dan telt het alleen als vrij als geen enkele rij het al gebruikt.
  const rijen = nummerRijen(), gezien = {};
  const bezet = {}; rijen.forEach(function (n) { if (n.status !== 'vrij') bezet[n.id] = true; });
  return rijen.filter(function (n) {
    if (n.status !== 'vrij' || bezet[n.id] || gezien[n.id]) return false;
    gezien[n.id] = true; return true;
  });
}

/** Voorraad te laag en automatisch kopen staat aan? Koop 1 nummer per dag (kostenrem). */
function bijkopen() {
  if (prop('AUTO_KOPEN') !== 'ja' || !prop('TWILIO_BUNDLE')) return false;
  if (vrijeNummers().length >= AUTO.VOORRAAD_MIN) return false;
  const sleutel = 'gekocht:' + vandaagTekst();
  if (prop(sleutel)) return false;
  zetProp(sleutel, '1');
  let zoek = {}, lijst = null;
  ['National', 'Local'].some(function (soort) {
    zoek = twilio('get', '/AvailablePhoneNumbers/NL/' + soort + '.json?PageSize=5&VoiceEnabled=true');
    lijst = zoek.body && zoek.body.available_phone_numbers;
    return zoek.code === 200 && lijst && lijst.length;
  });
  if (!lijst || !lijst.length) { logFout('', 'nummer-kopen', 'geen nummer te koop bij Twilio (' + zoek.code + ')', ''); return false; }
  const form = { PhoneNumber: lijst[0].phone_number, BundleSid: prop('TWILIO_BUNDLE') };
  if (prop('TWILIO_ADRES')) form.AddressSid = prop('TWILIO_ADRES');
  const koop = twilio('post', '/IncomingPhoneNumbers.json', form);
  if (koop.code >= 300) { logFout('', 'nummer-kopen', 'kopen mislukt (' + koop.code + ')', JSON.stringify(koop.body).slice(0, 800)); return false; }
  beheerMail('☎️ Nummer bijgekocht', ['Nieuw nummer: ' + mooiNummer(lijst[0].phone_number), 'De voorraad was bijna op. Je hoeft niks te doen.']);
  synchroniseerNummersZonderSlot();
  return true;
}

/** Zet een nummer in Vapi op een andere telefoniste. Vapi wil daarbij weten van welke aanbieder het nummer is. */
function zetNummerAssistent(phoneId, assistentId, alleenAlsVrij) {
  const nu = vapi('get', '/phone-number/' + phoneId);
  if (nu.code !== 200 || !nu.body) return { code: nu.code || 500, body: nu.body };
  const huidig = nu.body.assistantId || nu.body.squadId || nu.body.workflowId || '';
  if (alleenAlsVrij && huidig && huidig !== assistentId && huidig !== prop('GESTOPT_ASSISTENT_ID'))
    return { code: 409, body: { bericht: 'hangt al aan iets anders in Vapi (' + huidig + ')' } };
  return vapi('patch', '/phone-number/' + phoneId, { provider: nu.body.provider, assistantId: assistentId });
}

function vindKlant(id) { return alleKlanten().filter(function (x) { return String(x.KLANT_ID) === id; })[0] || null; }

/** Geef klant een nummer, koppel het aan zijn telefoniste en mail de uitleg. Geeft het nummer terug, of '' als er (nog) geen is. */
function koppelNummer(id) {
  const lock = nummerSlot();
  if (!lock.tryLock(25000)) return ''; // druk: het volgende uur gewoon opnieuw
  try {
    const k = vindKlant(id);
    if (!k) return '';
    if (k.NUMMER) return String(k.NUMMER).replace(/^'/, '');
    if (!k.VAPI_ASSISTANT_ID) return '';
    // Testaanmelding (naam begint met TEST): nooit een echt nummer weggeven.
    if (/^TEST\b/.test(String(k.KLANT_NAAM || ''))) { zetKolom(id, 'STATUS', 'test (geen nummer)'); return ''; }
    try { synchroniseerNummersZonderSlot(); afkoelenKlaar(); bijkopen(); } catch (err) { logFout(id, 'nummers', String(err && err.message || err), ''); }
    const vrij = vrijeNummers();
    let tijdelijk = false;
    for (let i = 0; i < vrij.length; i++) {
      const n = vrij[i];
      const r = zetNummerAssistent(n.id, String(k.VAPI_ASSISTANT_ID), true);
      if (r.code >= 300) {
        logFout(id, 'nummer-koppelen', 'Vapi ' + r.code + ' bij ' + n.nummer, JSON.stringify(r.body).slice(0, 800));
        // Alleen een echte fout maakt een nummer 'kapot'. Even druk of storing bij Vapi (429, 5xx)? Dan later opnieuw.
        if (r.code === 409 || (r.code >= 400 && r.code < 500 && r.code !== 429)) { zetNummerRij(n.rij, 'kapot', ''); continue; }
        tijdelijk = true; break;
      }
      zetNummerRij(n.rij, 'in gebruik', id);
      zetKolom(id, 'NUMMER', "'" + n.nummer);
      zetKolom(id, 'VAPI_PHONE_ID', n.id);
      zetKolom(id, 'STATUS', 'doorschakelen');
      // De gratis maand telt pas vanaf het moment dat hij een nummer heeft (wachten kost hem geen dagen).
      if (!k.STRIPE_ABO) {
        const nieuwTot = fmt(plusMaand(new Date()), 'yyyy-MM-dd');
        if (!datumTekst(k.BETAALD_TOT) || datumTekst(k.BETAALD_TOT) < nieuwTot) zetKolom(id, 'BETAALD_TOT', nieuwTot);
      }
      try { welkomstMail(vindKlant(id), n.nummer); }
      catch (err) { logFout(id, 'welkomstmail', String(err && err.message || err), ''); zetProp('welkom-mislukt:' + id, '1'); }
      return n.nummer;
    }
    zetKolom(id, 'STATUS', 'wacht op nummer');
    if (!prop('wacht-mail:' + id)) {
      zetProp('wacht-mail:' + id, '1');
      try {
        klantMail(k, 'Je Vaklijn-telefoniste wordt klaargezet', { kleur: '#1b355f', label: 'Bijna klaar', titel: 'Je aanmelding is gelukt',
          tekst: ['Je telefoniste is al gemaakt. We regelen nu nog een eigen telefoonnummer voor je.',
            'Binnen 1 werkdag krijg je een mail met dat nummer en hoe je je telefoon instelt. Dat duurt 1 minuut.',
            'Je hoeft nu niks te doen. Je gratis maand begint pas als je nummer werkt.'] });
      } catch (err) { logFout(id, 'wachtmail', String(err && err.message || err), ''); }
    }
    if (tijdelijk) return ''; // Vapi had even een storing: het volgende uur vanzelf opnieuw
    const sl = 'leeg:' + vandaagTekst();
    if (!prop(sl)) {
      zetProp(sl, '1');
      beheerMail('☎️ Nummervoorraad is op', ['Er wacht een klant op een nummer: ' + (k.KLANT_NAAM || id) + '.',
        'Koop een Nederlands nummer bij Telnyx (Numbers → Search & Buy, Netherlands, Local). Binnen een uur koppelt het systeem het vanzelf en krijgt de klant zijn mail.']);
    }
    return '';
  } finally { lock.releaseLock(); }
}

function doorschakelUitleg(nummer) {
  return ['Zet je telefoon zo dat gemiste oproepen naar Vaklijn gaan. Dat doe je 1 keer en duurt 1 minuut:',
    '1. Open de Telefoon-app op je mobiel.',
    '2. Typ precies dit:  **004*' + nationaal(nummer) + '#  en druk op de groene belknop.',
    '3. Je ziet een melding dat het gelukt is. Klaar!',
    'Testen: laat iemand je bellen en neem niet op. Na ongeveer 20 seconden neemt je telefoniste op, en jij krijgt meteen een mail.',
    'Werkt het niet, of wil je het stap voor stap zien? Kijk hier: https://vaklijn.com/doorschakelen.html?n=' + encodeURIComponent(nationaal(nummer)),
    'Ooit uitzetten? Typ  ##004#  en druk op bellen.'];
}

function klantMail(k, onderwerp, o) {
  const naar = String(k.NOTIFICATIE_DOEL || '').split(',').map(function (s) { return s.trim(); }).filter(geldigeEmail).join(',');
  if (!naar) { logFout(String(k.KLANT_ID || ''), 'melding', 'geen geldig e-mailadres', onderwerp); return false; }
  o.voet = o.voet || 'Vaklijn · ' + AUTO.CONTACT;
  MailApp.sendEmail({ to: naar, subject: onderwerp, name: 'Vaklijn', replyTo: AUTO.CONTACT,
    body: [o.titel].concat((o.regels || []).map(function (r) { return r[0] + ': ' + r[1]; }), o.tekst || [], o.knop ? [o.knop.tekst + ': ' + o.knop.url] : [], o.link && o.link.url ? [o.link.tekst + ' ' + o.link.url] : []).join('\n'),
    htmlBody: mailKaart(o) });
  return true;
}

function welkomstMail(k, nummer) {
  const tekst = doorschakelUitleg(nummer);
  const o = { kleur: '#1b355f', label: 'Welkom bij Vaklijn', titel: 'Je telefoniste staat klaar', regels: [['Jouw nummer', mooiNummer(nummer)]], tekst: tekst };
  if (stripeAan() && prop('STRIPE_BETAALLINK')) {
    o.tekst = tekst.concat(['Zet binnen ' + AUTO.PROEF_ZONDER_KAART_DAGEN + ' dagen je betaling klaar. Daarmee houd je de eerste maand gratis: je betaalt pas na die maand, en je kunt elke maand opzeggen. Zet je niks klaar, dan stopt je telefoniste na ' + AUTO.PROEF_ZONDER_KAART_DAGEN + ' dagen.']);
    o.knop = { url: betaalLink(k), tekst: 'Betaling klaarzetten (eerste maand gratis)' };
  }
  try { o.link = { url: wijzigLink(k), tekst: 'Op vakantie, of werktijden, 06-nummer of voorrijkosten veranderen? Klik hier.' }; } catch (err) { /* zonder link is ook goed */ }
  return klantMail(k, 'Je Vaklijn-nummer: ' + mooiNummer(nummer), o);
}

/** Tot wanneer loopt de proef bij aanmelden? Met Stripe aan: 7 dagen om je betaling klaar te zetten. Zonder Stripe: de hele gratis maand. */
function proefEinde(nu) {
  nu = nu || new Date();
  if (stripeAan() && prop('STRIPE_BETAALLINK')) return new Date(nu.getTime() + AUTO.PROEF_ZONDER_KAART_DAGEN * 86400000);
  return plusMaand(nu);
}

function betaalLink(k) {
  const l = prop('STRIPE_BETAALLINK');
  return l + (l.indexOf('?') >= 0 ? '&' : '?') + 'client_reference_id=' + encodeURIComponent(String(k.KLANT_ID)) +
    '&prefilled_email=' + encodeURIComponent(String(k.NOTIFICATIE_DOEL).split(',')[0].trim());
}

// ===================== 7. ZELF GEGEVENS WIJZIGEN =====================
/** Geheime link voor de klant. Wordt 1 keer gemaakt en blijft daarna hetzelfde. */
function wijzigLink(k) {
  if (!k || !k.KLANT_ID) return '';
  let s = String(k.WIJZIG_SLEUTEL || '');
  if (!/^[0-9a-f]{32}$/.test(s)) {
    s = Utilities.getUuid().replace(/-/g, '');
    zetKolom(String(k.KLANT_ID), 'WIJZIG_SLEUTEL', s);
    k.WIJZIG_SLEUTEL = s;
  }
  return AUTO.SITE + '/wijzig.html?k=' + encodeURIComponent(String(k.KLANT_ID)) + '&s=' + s;
}

function klantVanLink(d) {
  const id = String(d.k || ''), s = String(d.s || '');
  if (!id || !/^[0-9a-f]{32}$/.test(s)) return null;
  const k = vindKlant(id);
  if (!k || String(k.WIJZIG_SLEUTEL || '') !== s || String(k.STATUS) === 'gestopt') return null;
  return k;
}

const LINK_KAPOT = 'Deze link werkt niet (meer). Gebruik de link uit je nieuwste Vaklijn-mail, of mail ' + AUTO.CONTACT + '.';

function werktijdKeuzes(k) {
  const lijst = WERKTIJD_KEUZES.slice(), nu = String(k.WERKTIJDEN || '');
  if (nu && lijst.indexOf(nu) < 0) lijst.push(nu);
  return lijst;
}

/**
 * Vakantie aan of uit. tot = laatste dag weg (JJJJ-MM-DD) of '' = weer terug.
 * Gebruikt door de kantoor-app (wie = 'hij') en de wijzig-pagina van de vakman zelf (wie = 'je').
 */
function zetAfwezig(id, totIn, wie) {
  const tot = String(totIn || '').trim();
  if (tot && (!/^\d{4}-\d{2}-\d{2}$/.test(tot) || !parseLokaal(tot, '12:00') || fmt(parseLokaal(tot, '12:00'), 'yyyy-MM-dd') !== tot)) return { ok: false, fout: 'Kies een datum.' };
  const vandaag = fmt(new Date(), 'yyyy-MM-dd');
  if (tot && tot < vandaag) return { ok: false, fout: 'Die datum is al voorbij.' };
  if (tot && tot > fmt(new Date(Date.now() + 120 * 86400000), 'yyyy-MM-dd')) return { ok: false, fout: 'Maximaal 4 maanden vooruit.' };
  zetKolom(id, 'AFWEZIG_TOT', tot);
  const zin = wie === 'je' ? 'je er tot en met ' + dagWoorden(tot || vandaag) + ' niet bent' : 'hij er tot en met ' + dagWoorden(tot || vandaag) + ' niet is';
  return { ok: true, afwezig: tot, melding: tot ? 'Opgeslagen. De telefoniste zegt tegen bellers dat ' + zin + ', en plant in die dagen niks in.'
    : 'Vakantie uitgezet: alles werkt weer normaal.' };
}

/** Vakman zet zelf zijn vakantie aan of uit via de link uit zijn mail. */
function afwezigViaLink(d) {
  try {
    const k = klantVanLink(d || {});
    if (!k) return { ok: false, fout: LINK_KAPOT };
    const c = CacheService.getScriptCache(), teller = 'afw:' + k.KLANT_ID, keer = Number(c.get(teller) || 0);
    if (keer >= 20) return { ok: false, fout: 'Je hebt het al vaak aangepast. Probeer het over een uur opnieuw.' };
    const r = zetAfwezig(String(k.KLANT_ID), d.tot, 'je');
    if (!r.ok) return r;
    c.put(teller, String(keer + 1), 3600);
    try {
      klantMail(k, r.afwezig ? 'Vakantie staat aan' : 'Vakantie staat uit', { kleur: '#1b355f', label: 'Vaklijn', titel: r.afwezig ? 'Fijne vakantie!' : 'Welkom terug',
        tekst: [r.melding, 'Heb jij dit niet gedaan? Antwoord dan meteen op deze mail.'] });
    } catch (err) { logFout(String(k.KLANT_ID), 'mail', String(err && err.message || err), 'afwezig-bevestiging'); }
    return r;
  } catch (err) {
    logFout(String((d && d.k) || ''), 'afwezig', String(err && err.message || err), String(err && err.stack || ''));
    return { ok: false, fout: 'Er ging iets mis. Er is niks veranderd. Mail ' + AUTO.CONTACT + ', dan regelen we het.' };
  }
}

/** Wat de wijzig-pagina laat zien. */
function gegevens(d) {
  const k = klantVanLink(d || {});
  if (!k) return { ok: false, fout: LINK_KAPOT };
  return { ok: true, naam: String(k.KLANT_NAAM || ''), nummer: k.NUMMER ? mooiNummer(String(k.NUMMER).replace(/^'/, '')) : '',
    plaats: String(k.PLAATS || ''), vak: VAKKEN[k.VAK] ? String(k.VAK) : VAK_NAMEN[0], werktijden: String(k.WERKTIJDEN || WERKTIJD_KEUZES[0]),
    voorrijkosten: String(k.VOORRIJKOSTEN || ''), spoednummer: nationaal(spoedVan(k)), email: String(k.NOTIFICATIE_DOEL || ''),
    vakken: VAK_NAMEN, tijden: werktijdKeuzes(k), afwezig: (function () { const a = datumTekst(k.AFWEZIG_TOT); return a && a >= fmt(new Date(), 'yyyy-MM-dd') ? a : ''; })() };
}

/** Klant slaat de wijzig-pagina op: eerst de telefoniste in Vapi bijwerken, pas daarna het spreadsheet. */
function wijzig(d) {
  try {
    d = d || {};
    const k = klantVanLink(d);
    if (!k) return { ok: false, fout: LINK_KAPOT };
    const c = CacheService.getScriptCache(), teller = 'wijz:' + k.KLANT_ID, keer = Number(c.get(teller) || 0);
    if (keer >= 10) return { ok: false, fout: 'Je hebt het al vaak aangepast. Probeer het over een uur opnieuw.' };

    const plaats = schoon(d.plaats, 60);
    const vakNaam = VAKKEN[d.vak] ? String(d.vak) : '';
    const tijden = String(d.werktijden || '');
    const euroTekst = schoon(d.voorrijkosten, 12), euro = euroUit(euroTekst);
    const spoed = normaliseerTelefoon(d.spoednummer);
    const mails = schoon(d.email, 200).toLowerCase().split(/[,;\s]+/).filter(function (x) { return x; });
    const fouten = [];
    if (plaats.length < 2) fouten.push('Vul je plaats in.');
    if (!vakNaam) fouten.push('Kies je vak.');
    if (werktijdKeuzes(k).indexOf(tijden) < 0) fouten.push('Kies je werktijden.');
    if (euroTekst && (!euro || Number(euro) > 500)) fouten.push('Vul de voorrijkosten in als bedrag, bijvoorbeeld 45. Weet je het niet? Laat het leeg.');
    if (!spoed) fouten.push('Je 06-nummer klopt niet (10 cijfers, bijvoorbeeld 0612345678).');
    if (!mails.length || mails.length > 3 || !mails.every(geldigeEmail)) fouten.push('Je e-mailadres klopt niet.');
    if (!fouten.length && alleKlanten().some(function (x) {
      return String(x.KLANT_ID) !== String(k.KLANT_ID) && String(x.STATUS) !== 'gestopt' &&
        String(x.NOTIFICATIE_DOEL || '').toLowerCase().split(/[,;\s]+/).indexOf(mails[0]) >= 0;
    })) fouten.push('Dit e-mailadres hoort al bij een andere Vaklijn. Kies een ander adres, of mail ' + AUTO.CONTACT + '.');
    if (fouten.length) return { ok: false, fout: fouten.join(' ') };
    if (!k.VAPI_ASSISTANT_ID) return { ok: false, fout: 'Je telefoniste is nog niet klaar. Probeer het later, of mail ' + AUTO.CONTACT + '.' };

    const oud = { plaats: String(k.PLAATS || ''), vak: String(k.VAK || ''), tijden: String(k.WERKTIJDEN || ''), euro: String(k.VOORRIJKOSTEN || ''),
      spoed: spoedVan(k), email: String(k.NOTIFICATIE_DOEL || '') };
    const nieuwMail = mails.join(', ');
    if (oud.plaats === plaats && oud.vak === vakNaam && oud.tijden === tijden && oud.euro === euro && oud.spoed === spoed && oud.email === nieuwMail) {
      return { ok: true, niks: true };
    }

    const lock = LockService.getScriptLock();
    if (!lock.tryLock(20000)) return { ok: false, fout: 'Het is even druk. Probeer het over een minuut opnieuw. Er is nog niks veranderd.' };
    try {
      const assistent = bouwAssistent({ id: String(k.KLANT_ID), naam: String(k.KLANT_NAAM), kort: String(k.KLANT_NAAM_KORT), vakNaam: vakNaam,
        plaats: plaats, spoed: spoed, werktijden: tijden, euro: euro, plannen: !!k.AGENDA_ID, geheim: String(k.SLEUTEL) });
      const r = vapi('patch', '/assistant/' + encodeURIComponent(String(k.VAPI_ASSISTANT_ID)), assistent);
      if (r.code < 200 || r.code >= 300) {
        logFout(String(k.KLANT_ID), 'wijzigen', 'Vapi ' + r.code, JSON.stringify(r.body).slice(0, 1500));
        return { ok: false, fout: 'Opslaan lukte nu even niet. Er is nog niks veranderd. Probeer het over een paar minuten opnieuw.' };
      }
      const id = String(k.KLANT_ID), vak = VAKKEN[vakNaam];
      zetKolom(id, 'PLAATS', plaats);
      zetKolom(id, 'VAK', vakNaam);
      zetKolom(id, 'SPOED_TREFWOORDEN', vak.SPOED_TREFWOORDEN);
      zetKolom(id, 'WERKTIJDEN', tijden);
      zetKolom(id, 'VOORRIJKOSTEN', euro);
      zetKolom(id, 'TELEFOON', "'" + spoed);
      zetKolom(id, 'NOTIFICATIE_DOEL', nieuwMail);
    } finally { lock.releaseLock(); }
    c.put(teller, String(keer + 1), 3600);

    // Bevestiging naar het oude én het nieuwe adres: zo merkt de klant het altijd als iemand anders iets verandert.
    try {
      const naar = oud.email.split(/[,;\s]+/).concat(mails).filter(function (x, i, a) { return x && a.indexOf(x) === i; }).join(', ');
      klantMail({ KLANT_ID: k.KLANT_ID, NOTIFICATIE_DOEL: naar }, 'Je Vaklijn-gegevens zijn aangepast', { kleur: '#1b355f', label: 'Vaklijn', titel: 'Opgeslagen',
        regels: [['Plaats', plaats], ['Vak', vakNaam], ['Werktijden', tijden], ['Voorrijkosten', euro ? euro + ' euro' : 'niet ingevuld'],
          ['06-nummer', mooiNummer(spoed)], ['E-mail', nieuwMail]],
        tekst: ['Je telefoniste gebruikt deze gegevens vanaf nu.', 'Heb jij dit niet gedaan? Antwoord dan meteen op deze mail.'] });
    } catch (err) { logFout(String(k.KLANT_ID), 'mail', String(err && err.message || err), 'wijzig-bevestiging'); }
    return { ok: true };
  } catch (err) {
    logFout(String((d && d.k) || ''), 'wijzigen', String(err && err.message || err), String(err && err.stack || ''));
    return { ok: false, fout: 'Er ging iets mis. Er is niks veranderd. Mail ' + AUTO.CONTACT + ', dan regelen we het.' };
  }
}

// ===================== 3. LIVE =====================
/** Code.gs roept dit aan na elk gesprek. Eerste gesprek ooit? Dan werkt het doorschakelen. */
function naGesprek(klantId) {
  if (!klantId || isTestKlant(klantId) || prop('live:' + klantId)) return;
  const k = vindKlant(klantId);
  if (!k) return;
  zetProp('live:' + klantId, vandaagTekst());
  if (k.EERSTE_GESPREK) return;
  zetKolom(klantId, 'EERSTE_GESPREK', fmt(new Date(), 'yyyy-MM-dd HH:mm'));
  if (String(k.STATUS) !== 'gestopt') zetKolom(klantId, 'STATUS', 'live');
  klantMail(k, 'Het werkt! Je eerste gesprek is binnen', { kleur: '#2e7d32', label: 'Gelukt', titel: 'Je telefoniste werkt',
    tekst: ['Net kwam het eerste gesprek binnen. Vanaf nu neemt je telefoniste op als jij het druk hebt.', 'Na elk gesprek krijg je een mail met wie er belde en wat er aan de hand is.'].concat((function () { try { return [verwijsTekst(k)]; } catch (err) { return []; } })()) });
  beheerMail('🎉 ' + (k.KLANT_NAAM_KORT || klantId) + ' is live', ['Het eerste gesprek is binnen. Het doorschakelen werkt.']);
}

// ===================== KLANT WERFT KLANT =====================
/**
 * Elke klant krijgt een eigen link (vaklijn.com/?ref=abc123). Meldt een collega zich daarmee aan en betaalt hij
 * voor het eerst echt (niet de gratis maand), dan krijgt de klant die hem stuurde 1 maand gratis. Vanzelf, 1 keer per collega.
 */
function verwijsCode(k) {
  const oud = String(k.VERWIJS_CODE || '');
  if (/^[a-z0-9]{6}$/.test(oud)) return oud;
  let c = '';
  const bezet = {}; alleKlanten().forEach(function (x) { bezet[String(x.VERWIJS_CODE || '')] = 1; });
  do { c = Utilities.getUuid().replace(/[^a-z0-9]/gi, '').toLowerCase().slice(0, 6); } while (bezet[c]);
  zetKolom(String(k.KLANT_ID), 'VERWIJS_CODE', c);
  return c;
}
function verwijsLink(k) { return 'https://vaklijn.com/?ref=' + verwijsCode(k); }
function verwijsTekst(k) {
  return 'Ken je een collega die ook telefoontjes mist? Stuur hem jouw link: ' + verwijsLink(k) + ' . Wordt hij klant, dan is jouw volgende maand gratis.';
}
/** Bij aanmelden: hoort de code bij een bestaande klant (en niet bij hemzelf)? Dan onthouden wie hem stuurde. */
function verwijsAanmelding(nieuwId, kanaal, email) {
  const m = /^ref-([a-z0-9]{6})$/.exec(String(kanaal || ''));
  if (!m) return null;
  const v = alleKlanten().filter(function (x) { return String(x.VERWIJS_CODE || '') === m[1]; })[0];
  if (!v || String(v.KLANT_ID) === String(nieuwId) || String(v.STATUS) === 'gestopt') return null;
  const zelfde = String(v.NOTIFICATIE_DOEL || '').toLowerCase().split(',').map(function (s) { return s.trim(); }).indexOf(String(email || '').toLowerCase().trim()) >= 0;
  if (zelfde) return null; // jezelf aanbevelen telt niet
  zetKolom(String(nieuwId), 'VERWEZEN_DOOR', String(v.KLANT_ID));
  try {
    const nieuw = vindKlant(String(nieuwId));
    klantMail(v, 'Bedankt voor je tip!', { kleur: '#2e7d32', label: 'Bedankt', titel: 'Je collega heeft zich aangemeld',
      tekst: [(nieuw && (nieuw.KLANT_NAAM_KORT || nieuw.KLANT_NAAM) || 'Een collega') + ' heeft zich via jouw link aangemeld.',
        'Betaalt hij na zijn gratis maand, dan krijg jij automatisch een maand gratis. Je hoeft niks te doen.'] });
  } catch (err) { logFout(String(v.KLANT_ID), 'verwijzing', 'bedankmail: ' + String(err && err.message || err), ''); }
  return v;
}
/** Nieuwe klant betaalt voor het eerst: beloon wie hem stuurde (1 keer). */
function verwijsBeloning(k) {
  if (!k || !k.VERWEZEN_DOOR || String(k.VERWIJS_BELOOND || '')) return 'niets';
  zetKolom(String(k.KLANT_ID), 'VERWIJS_BELOOND', vandaagTekst()); // eerst noteren: zo nooit 2x
  const v = vindKlant(String(k.VERWEZEN_DOOR)), naam = k.KLANT_NAAM_KORT || k.KLANT_NAAM || k.KLANT_ID;
  if (!v || String(v.STATUS) === 'gestopt') { beheerMail('ℹ️ Verwijzing zonder beloning', [naam + ' betaalt nu, maar de klant die hem stuurde is gestopt. Er is niks gegeven.']); return 'verwijzer weg'; }
  const prijs = Number(v.PRIJS) || AUTO.PRIJS;
  let hoe = '';
  if (stripeAan() && v.STRIPE_KLANT) {
    const res = UrlFetchApp.fetch('https://api.stripe.com/v1/customers/' + encodeURIComponent(String(v.STRIPE_KLANT)) + '/balance_transactions', {
      method: 'post', muteHttpExceptions: true, headers: { Authorization: 'Bearer ' + prop('STRIPE_SLEUTEL') },
      payload: { amount: String(-Math.round(prijs * 100)), currency: 'eur', description: 'Vaklijn: maand gratis, bedankt voor de tip (' + naam + ')' } });
    if (res.getResponseCode() === 200) hoe = 'Stripe-tegoed van € ' + prijs + ' (de volgende rekening is € 0)';
    else logFout(String(v.KLANT_ID), 'verwijzing', 'Stripe-tegoed mislukt: ' + res.getResponseCode(), res.getContentText().slice(0, 300));
  }
  if (!hoe) {
    const oud = datumTekst(v.BETAALD_TOT), vandaag = vandaagTekst();
    const basis = parseLokaal(oud && oud > vandaag ? oud : vandaag, '12:00');
    const nieuw = fmt(plusMaand(basis), 'yyyy-MM-dd');
    zetKolom(String(v.KLANT_ID), 'BETAALD_TOT', nieuw);
    hoe = 'betaald tot ' + nieuw + (stripeAan() && v.STRIPE_KLANT ? ' (let op: Stripe lukte niet, geef hem zelf € ' + prijs + ' korting in Stripe)' : '');
  }
  klantMail(v, 'Je volgende maand is gratis!', { kleur: '#2e7d32', label: 'Cadeautje', titel: 'Bedankt voor je tip',
    tekst: [naam + ' is via jou klant geworden. Daarom is jouw volgende maand Vaklijn gratis. Je hoeft niks te doen.',
      'Nog een collega? Elke collega die klant wordt, levert je weer een gratis maand op: ' + verwijsLink(v)] });
  beheerMail('🎁 Maand gratis voor ' + (v.KLANT_NAAM_KORT || v.KLANT_ID), [naam + ' kwam via zijn tip en betaalt nu.', 'Gegeven: ' + hoe]);
  return 'beloond';
}

// ===================== 4. BETALEN (Stripe) =====================
/**
 * Elk uur: haal nieuwe gebeurtenissen op bij Stripe (betaald, mislukt, opgezegd).
 * Geen webhook nodig: Google kan Stripe-berichten niet goed beantwoorden, ophalen werkt altijd.
 */
const STRIPE_SOORTEN = ['checkout.session.completed', 'invoice.paid', 'invoice.payment_failed', 'customer.subscription.deleted'];
function stripePollen() {
  if (!stripeAan()) return 0;
  const vanaf = Number(prop('STRIPE_VANAF')) || Math.floor(Date.now() / 1000) - 3600;
  const nieuw = [];
  let na = '', meer = true, paginas = 0, hoogste = vanaf;
  while (meer && paginas++ < 10) {
    const url = 'https://api.stripe.com/v1/events?limit=100&created%5Bgte%5D=' + vanaf + STRIPE_SOORTEN.map(function (t) { return '&types%5B%5D=' + t; }).join('') + (na ? '&starting_after=' + na : '');
    const res = UrlFetchApp.fetch(url, { muteHttpExceptions: true, headers: { Authorization: 'Bearer ' + prop('STRIPE_SLEUTEL') } });
    if (res.getResponseCode() !== 200) { logFout('', 'stripe', 'Stripe ophalen mislukt: ' + res.getResponseCode(), res.getContentText().slice(0, 500)); return 0; }
    const b = JSON.parse(res.getContentText());
    (b.data || []).forEach(function (e) { nieuw.push(e); if (e.created > hoogste) hoogste = e.created; });
    meer = !!b.has_more && (b.data || []).length > 0;
    na = meer ? b.data[b.data.length - 1].id : '';
  }
  nieuw.sort(function (x, y) { return x.created - y.created; }); // oudste eerst
  let n = 0;
  nieuw.forEach(function (evt) {
    if (prop('stripe:' + evt.id)) return;
    zetProp('stripe:' + evt.id, vandaagTekst());
    try { verwerkStripe(evt.type, (evt.data && evt.data.object) || {}); n++; }
    catch (err) { logFout('', 'stripe', evt.type + ': ' + String(err && err.message || err), String(err && err.stack || '')); }
  });
  // Iets terug in de tijd blijven kijken: dubbel verwerken kan niet (stripe:<id>), missen wel.
  zetProp('STRIPE_VANAF', String(Math.max(vanaf, hoogste - 300)));
  return n;
}

function klantBijStripe(veld, waarde) {
  if (!waarde) return null;
  return alleKlanten().filter(function (k) { return String(k[veld]) === String(waarde); })[0] || null;
}

/** Betaling klaargezet: de hele gratis maand (gerekend vanaf aanmelden) is nu zeker. */
function gratisMaandVastzetten(k) {
  const aangemeld = datumTekst(k.AANGEMELD);
  if (!aangemeld) return;
  const eind = fmt(plusMaand(parseLokaal(aangemeld, '12:00')), 'yyyy-MM-dd');
  const nu = datumTekst(vindKlant(String(k.KLANT_ID)).BETAALD_TOT);
  if (!nu || nu < eind) zetKolom(String(k.KLANT_ID), 'BETAALD_TOT', eind);
}

function verwerkStripe(type, o) {
  if (type === 'checkout.session.completed') {
    const k = vindKlant(String(o.client_reference_id || ''));
    if (!k) { logFout('', 'stripe', 'betaling zonder bekende klant', JSON.stringify({ ref: o.client_reference_id, mail: o.customer_details && o.customer_details.email })); return; }
    zetKolom(k.KLANT_ID, 'STRIPE_KLANT', String(o.customer || ''));
    zetKolom(k.KLANT_ID, 'STRIPE_ABO', String(o.subscription || ''));
    const wacht = prop('stripe-wacht:' + o.customer);
    if (wacht) { zetKolom(k.KLANT_ID, 'BETAALD_TOT', wacht); wisProp('stripe-wacht:' + o.customer); }
    gratisMaandVastzetten(k);
    klantMail(k, 'Je betaling staat klaar', { kleur: '#1b355f', label: 'Bedankt', titel: 'Alles is geregeld',
      tekst: ['Je betaling staat klaar. Je hoeft verder niks te doen: elke maand gaat het vanzelf.', 'Opzeggen kan altijd, via de link onderaan elke maandmail.'] });
    beheerMail('💳 ' + (k.KLANT_NAAM_KORT || k.KLANT_ID) + ' betaalt automatisch', ['Stripe is gekoppeld voor deze klant.']);
    return;
  }
  if (type === 'invoice.paid') {
    const lijn = o.lines && o.lines.data && o.lines.data[0];
    const eind = lijn && lijn.period && lijn.period.end;
    if (!eind) return;
    const tot = fmt(new Date(eind * 1000), 'yyyy-MM-dd');
    const k = klantBijStripe('STRIPE_KLANT', o.customer) || klantBijStripe('STRIPE_ABO', o.subscription);
    if (!k) { zetProp('stripe-wacht:' + o.customer, tot); return; } // betaling kwam eerder binnen dan de koppeling
    zetKolom(k.KLANT_ID, 'BETAALD_TOT', tot);
    if (String(k.STATUS) !== 'gestopt') zetKolom(k.KLANT_ID, 'ACTIEF', 'ja');
    if (Number(o.amount_paid) > 0) try { verwijsBeloning(vindKlant(String(k.KLANT_ID))); } catch (err) { logFout(String(k.KLANT_ID), 'verwijzing', String(err && err.message || err), ''); }
    return;
  }
  if (type === 'invoice.payment_failed') {
    const k = klantBijStripe('STRIPE_KLANT', o.customer);
    if (!k) return;
    const o2 = { kleur: '#b26a00', label: 'Even regelen', titel: 'Je betaling is niet gelukt',
      tekst: ['De betaling voor Vaklijn is niet gelukt. Geen paniek: we proberen het de komende dagen nog een paar keer.', 'Is je rekening of pas veranderd? Pas het hier aan, dan blijft je telefoniste gewoon werken.'] };
    if (prop('STRIPE_PORTAAL')) o2.knop = { url: prop('STRIPE_PORTAAL'), tekst: 'Betaalgegevens aanpassen' };
    klantMail(k, 'Je Vaklijn-betaling is niet gelukt', o2);
    beheerMail('⚠️ Betaling mislukt: ' + (k.KLANT_NAAM_KORT || k.KLANT_ID), ['Stripe probeert het vanzelf opnieuw. Lukt het nooit, dan stopt het abonnement en zet het systeem alles vanzelf uit.']);
    return;
  }
  if (type === 'customer.subscription.deleted') {
    const k = klantBijStripe('STRIPE_ABO', o.id) || klantBijStripe('STRIPE_KLANT', o.customer);
    if (k) afsluiten(String(k.KLANT_ID), 'abonnement gestopt');
  }
}

// ===================== 5. STOPPEN =====================
/** Eén assistent voor alle gestopte nummers: zegt kort dat het nummer niet meer in gebruik is. */
function gestoptAssistent() {
  const bestaand = prop('GESTOPT_ASSISTENT_ID');
  if (bestaand) return bestaand;
  const s = JSON.parse(SJABLOON.replace(/\{\{\s*[A-Z_]+\s*\}\}/g, 'x'));
  const r = vapi('post', '/assistant', { name: 'Vaklijn - nummer niet in gebruik', voice: s.voice, transcriber: s.transcriber,
    firstMessage: 'Dit nummer is niet meer in gebruik. Probeer het bedrijf later opnieuw te bellen. Fijne dag.',
    model: { provider: s.model.provider, model: s.model.model, messages: [{ role: 'system', content: 'Zeg alleen de openingszin. Beantwoord geen vragen.' }] },
    endCallMessage: 'Fijne dag.', maxDurationSeconds: 20, artifactPlan: { recordingEnabled: false } });
  if (r.code >= 300 || !r.body || !r.body.id) throw new Error('stop-assistent maken mislukt: ' + r.code);
  zetProp('GESTOPT_ASSISTENT_ID', r.body.id);
  return r.body.id;
}

function afsluiten(id, reden) {
  const k = vindKlant(id);
  if (!k || String(k.STATUS) === 'gestopt') return false;
  zetKolom(id, 'ACTIEF', 'nee');
  zetKolom(id, 'STATUS', 'gestopt');
  zetKolom(id, 'GESTOPT', vandaagTekst() + ' (' + reden + ')');
  const phoneId = String(k.VAPI_PHONE_ID || '');
  if (phoneId) {
    try {
      const r = zetNummerAssistent(phoneId, gestoptAssistent());
      if (r.code >= 300) throw new Error('Vapi ' + r.code);
    } catch (err) { logFout(id, 'stoppen', 'nummer loskoppelen mislukt: ' + (err.message || err), phoneId); }
    nummerRijen().forEach(function (n) { if (n.id === phoneId) zetNummerRij(n.rij, 'afkoelen', ''); });
  }
  klantMail(k, 'Je Vaklijn is gestopt', { kleur: '#1b355f', label: 'Vaklijn', titel: 'Je telefoniste is gestopt',
    tekst: ['Je Vaklijn is gestopt (' + reden + ').', 'Belangrijk: haal het doorschakelen weg. Typ  ##004#  op je mobiel en druk op bellen. Anders komen gemiste oproepen nergens meer uit.',
      'Toch weer willen? Meld je gewoon opnieuw aan op ' + AUTO.SITE + '.'] });
  beheerMail('👋 ' + (k.KLANT_NAAM_KORT || id) + ' is gestopt', ['Reden: ' + reden, 'Het nummer gaat ' + AUTO.AFKOEL_DAGEN + ' dagen afkoelen en komt daarna vanzelf terug in de voorraad.']);
  return true;
}

function klantStoppenMenu() {
  const ui = SpreadsheetApp.getUi();
  const r = ui.prompt('Klant stoppen', 'Typ de KLANT_ID (eerste kolom in Klanten). Het nummer wordt losgekoppeld en de klant krijgt een mail.', ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK) return;
  const id = r.getResponseText().trim();
  ui.alert(afsluiten(id, 'gestopt door Vaklijn') ? 'Gestopt ✅' : 'Niet gevonden of al gestopt: ' + id);
}

// ===================== 6. CONTROLES =====================
/** Draait elke ochtend (vanuit dagelijkseRonde). */
function automaatRonde(nu) {
  const vandaag = fmt(nu, 'yyyy-MM-dd');
  try { synchroniseerNummers(); afkoelenKlaar(); bijkopen(); } catch (err) { logFout('', 'nummers', String(err && err.message || err), ''); }
  try { telnyxUitgaandRegelen(); } catch (err) { logFout('', 'telnyx-uitgaand', String(err && err.message || err), ''); }
  try { vapiGesprekkenOpruimen(nu); } catch (err) { logFout('', 'vapi-opruimen', String(err && err.message || err), ''); }
  alleKlanten().forEach(function (k) {
    const id = String(k.KLANT_ID);
    try {
      const status = String(k.STATUS || '');
      if (status === 'wacht op nummer') koppelNummer(id);
      if (prop('welkom-mislukt:' + id) && k.NUMMER) {
        try { welkomstMail(k, String(k.NUMMER).replace(/^'/, '')); wisProp('welkom-mislukt:' + id); }
        catch (err) { logFout(id, 'welkomstmail', 'opnieuw mislukt: ' + String(err && err.message || err), ''); }
      }
      const aangemeld = datumTekst(k.AANGEMELD);
      if (status === 'doorschakelen' && !k.EERSTE_GESPREK && aangemeld) {
        const rij = nummerRijen().filter(function (n) { return n.klant === id && n.status === 'in gebruik'; })[0];
        const vanaf = rij && rij.sinds && !isNaN(new Date(rij.sinds).getTime()) ? new Date(rij.sinds) : parseLokaal(aangemeld, '12:00');
        const uren = (nu.getTime() - vanaf.getTime()) / 3600000;
        if (uren >= AUTO.HERINNER_UUR && !prop('herinner:' + id)) {
          zetProp('herinner:' + id, vandaag);
          klantMail(k, 'Nog 1 stapje voor je telefoniste', { kleur: '#b26a00', label: 'Bijna klaar', titel: 'Je doorschakeling staat nog niet aan',
            regels: [['Jouw nummer', mooiNummer(String(k.NUMMER).replace(/^\'/, ''))]], tekst: ['Je telefoniste heeft nog geen gesprek gehad. Waarschijnlijk staat het doorschakelen nog niet aan.']
              .concat(doorschakelUitleg(String(k.NUMMER).replace(/^\'/, ''))).concat(['Lukt het niet? Antwoord op deze mail, dan helpen we je.']) });
          beheerMail('⏰ ' + (k.KLANT_NAAM_KORT || id) + ' heeft nog niet doorgeschakeld', ['De klant heeft vanzelf een herinnering gekregen.', 'Over een paar dagen nog niks? Bel hem even: ' + mooiNummer(normaliseerTelefoon(spoedVan(k)))]);
        }
      }
      if (stripeAan() && isWaar(k.ACTIEF) && !k.STRIPE_ABO && status !== 'gestopt' && String(k.BRON) === 'website' && Number(k.PRIJS) > 0) {
        const tot = datumTekst(k.BETAALD_TOT);
        if (tot) {
          const dagen = Math.round((parseLokaal(tot, '12:00') - parseLokaal(vandaag, '12:00')) / 86400000);
          const aang = datumTekst(k.AANGEMELD);
          const kortProef = !!aang && Math.round((parseLokaal(tot, '12:00') - parseLokaal(aang, '12:00')) / 86400000) <= AUTO.PROEF_ZONDER_KAART_DAGEN + 1;
          const herinnerDagen = kortProef ? (dagen === 4 || dagen === 1) : (dagen === 7 || dagen === 1);
          if (herinnerDagen && !prop('betaalherinner:' + id + ':' + dagen)) {
            zetProp('betaalherinner:' + id + ':' + dagen, vandaag);
            const prijsTxt = 'Je betaalt pas na de gratis maand, dan € ' + (Number(k.PRIJS) || AUTO.PRIJS) + ' per maand. Je kunt elke maand opzeggen.';
            klantMail(k, kortProef ? (dagen === 1 ? 'Morgen stopt je telefoniste' : 'Zet je betaling klaar') : (dagen === 1 ? 'Morgen stopt je gratis maand' : 'Nog een week gratis'), { kleur: '#1b355f', label: 'Betaling', titel: 'Zet je betaling klaar',
              tekst: kortProef ? ['Je hebt je betaling nog niet klaargezet. Doe dat binnen ' + dagen + (dagen === 1 ? ' dag' : ' dagen') + ', dan houd je je gratis maand en blijft je telefoniste opnemen.', prijsTxt]
                : ['Je gratis maand loopt bijna af. Zet je betaling klaar, dan blijft je telefoniste gewoon opnemen.', prijsTxt],
              knop: { url: betaalLink(k), tekst: 'Betaling klaarzetten' } });
          }
          if (dagen <= -AUTO.RESPIJT_DAGEN) afsluiten(id, 'niet betaald');
        }
      }
    } catch (err) { logFout(id, 'automaat', String(err && err.message || err), ''); }
  });
  try { gezondheid(nu); } catch (err) { logFout('', 'gezondheid', String(err && err.message || err), ''); }
  try { if (fmt(nu, 'u') === '1') weekOverzicht(nu); } catch (err) { logFout('', 'weekoverzicht', String(err && err.message || err), ''); }
  try { oudePropsOpruimen(nu); } catch (err) { /* niet erg */ }
}

function spoedVan(k) { return String(k.TELEFOON || '').replace(/^'/, ''); }

/** Elk uur: klanten die op een nummer wachten meteen helpen zodra er een nummer is. */
function uurRonde() {
  try { gesprekkenNalopen(new Date()); } catch (err) { logFout('', 'nalopen', String(err && err.message || err), ''); }
  try { kostenBijhouden(new Date()); } catch (err) { logFout('', 'kosten', String(err && err.message || err), ''); }
  try { mailWachtrijVersturen(); } catch (err) { logFout('', 'mail-wachtrij', String(err && err.message || err), ''); }
  try { stripePollen(); } catch (err) { logFout('', 'stripe', String(err && err.message || err), ''); }
  try { assistentenBijwerken(false); } catch (err) { logFout('', 'assistenten-bijwerken', String(err && err.message || err), ''); }
  try { telnyxUitgaandRegelen(); } catch (err) { logFout('', 'telnyx-uitgaand', String(err && err.message || err), ''); }
  try { publiekeSleutelsAfschermen(); } catch (err) { logFout('', 'sleutel-afschermen', String(err && err.message || err), ''); }
  try { demoOpnameUit(); } catch (err) { logFout('', 'demo-opname', String(err && err.message || err), ''); }
  try { vapiTegoedCheck(); } catch (err) { logFout('', 'vapi-tegoed', String(err && err.message || err), ''); }
  try { telnyxTegoedCheck(); } catch (err) { logFout('', 'telnyx-tegoed', String(err && err.message || err), ''); }
  try { dashboardKlaarzetten(); } catch (err) { logFout('', 'dashboard', String(err && err.message || err), ''); }
  try {
    alleKlanten().filter(function (k) { return String(k.STATUS) === 'wacht op nummer'; })
      .forEach(function (k) { koppelNummer(String(k.KLANT_ID)); });
  } catch (err) { logFout('', 'uurronde', String(err && err.message || err), ''); }
  // Hartslag: de waakhond bij GitHub ziet zo dat de uurronde echt draait.
  try { zetProp('HARTSLAG', new Date().toISOString()); } catch (err) { /* niet erg */ }
}

/**
 * Is de tekst van de telefoniste verbeterd (via een update)? Dan krijgen alle bestaande klanten die verbetering ook.
 * Draait elk uur, maar doet alleen iets als de tekst echt is veranderd.
 */
function assistentenBijwerken(forceer) {
  const tekst = SJABLOON + STAP_ZELF + STAP_PLANNEN;
  let h = 0;
  for (let i = 0; i < tekst.length; i++) h = (h * 31 + tekst.charCodeAt(i)) | 0;
  const versie = tekst.length + '-' + (h >>> 0).toString(36);
  if (forceer !== true && prop('ASSISTENT_VERSIE') === versie) return 'Alle telefonistes zijn al bij.';
  let goed = 0, mis = 0;
  alleKlanten().filter(function (k) { return k.VAPI_ASSISTANT_ID && String(k.STATUS) !== 'gestopt' && String(k.PLAATS || '').trim(); }).forEach(function (k) {
    try {
      const a = bouwAssistent({ id: String(k.KLANT_ID), naam: String(k.KLANT_NAAM), kort: String(k.KLANT_NAAM_KORT || k.KLANT_NAAM), vakNaam: String(k.VAK || ''),
        plaats: String(k.PLAATS), spoed: spoedVan(k), werktijden: String(k.WERKTIJDEN || ''), euro: String(k.VOORRIJKOSTEN || ''), plannen: !!k.AGENDA_ID, geheim: String(k.SLEUTEL) });
      const r = vapi('patch', '/assistant/' + encodeURIComponent(String(k.VAPI_ASSISTANT_ID)), a);
      if (r.code >= 200 && r.code < 300) goed++;
      else { mis++; logFout(String(k.KLANT_ID), 'assistent-bijwerken', 'Vapi ' + r.code, JSON.stringify(r.body).slice(0, 800)); }
    } catch (err) { mis++; logFout(String(k.KLANT_ID), 'assistent-bijwerken', String(err && err.message || err), ''); }
  });
  if (!mis) zetProp('ASSISTENT_VERSIE', versie);
  return goed + ' telefonistes bijgewerkt' + (mis ? ', ' + mis + ' mislukt (zie tabblad Fouten)' : '') + '.';
}

/** Werkt alles? Alleen bij een probleem krijg je een mail. Kleine dingen worden vanzelf hersteld. */
function gezondheid(nu) {
  const p = [], hersteld = [];
  if (MailApp.getRemainingDailyQuota && MailApp.getRemainingDailyQuota() < 25) p.push('Je kunt vandaag nog maar ' + MailApp.getRemainingDailyQuota() + ' mails sturen. Tijd voor Google Workspace (1500 mails per dag).');
  const test = vapi('get', '/assistant?limit=1');
  if (test.code === 401 || test.code === 403) p.push('Je Vapi-sleutel werkt niet meer. Zet hem opnieuw via 📞 Telefoniste → 🔑 Vapi-sleutel.');
  else if (test.code !== 200) p.push('Vapi reageert niet goed (code ' + test.code + ').');
  else {
    alleKlanten().forEach(function (k) {
      if (!isWaar(k.ACTIEF) || !k.VAPI_PHONE_ID || String(k.STATUS) === 'gestopt') return;
      const n = vapi('get', '/phone-number/' + k.VAPI_PHONE_ID);
      if (n.code === 404) { p.push((k.KLANT_NAAM_KORT || k.KLANT_ID) + ': het nummer bestaat niet meer in Vapi.'); return; }
      if (n.code === 200 && n.body && n.body.assistantId !== String(k.VAPI_ASSISTANT_ID)) {
        const r = vapi('patch', '/phone-number/' + k.VAPI_PHONE_ID, { provider: n.body.provider, assistantId: String(k.VAPI_ASSISTANT_ID) });
        if (r.code < 300) hersteld.push((k.KLANT_NAAM_KORT || k.KLANT_ID) + ': nummer was losgeraakt, weer vastgezet.');
        else p.push((k.KLANT_NAAM_KORT || k.KLANT_ID) + ': nummer hangt niet aan de telefoniste en vastzetten lukte niet.');
      }
    });
  }
  const vrij = vrijeNummers().length;
  const wachten = alleKlanten().filter(function (k) { return String(k.STATUS) === 'wacht op nummer'; }).length;
  if (vrij < AUTO.VOORRAAD_MIN && prop('AUTO_KOPEN') !== 'ja') p.push('Nog maar ' + vrij + ' vrij(e) nummer(s). Koop er een bij Telnyx, zodat nieuwe klanten meteen starten.');
  if (wachten) p.push(wachten + ' klant(en) wachten op een nummer.');
  const kapot = nummerRijen().filter(function (n) { return n.status === 'kapot'; });
  if (kapot.length) p.push('Deze nummers lieten zich niet koppelen in Vapi: ' + kapot.map(function (n) { return mooiNummer(n.nummer); }).join(', ') +
    '. Kijk in Vapi of ze nog werken. Werkt het weer? Zet in het tabblad Nummers de status op "vrij".');
  if (prop('TWILIO_SID')) {
    const b = twilio('get', '/Balance.json');
    if (b.code === 200 && b.body && Number(b.body.balance) < 10) p.push('Je Twilio-tegoed is laag: ' + b.body.balance + ' ' + (b.body.currency || '') + '. Zet automatisch opwaarderen aan.');
  }
  if (prop('TELNYX_SLEUTEL')) {
    const t = telnyx('get', '/balance');
    const d = t.body && t.body.data;
    if (t.code === 401 || t.code === 403) p.push('Je Telnyx-sleutel werkt niet meer. Zet hem opnieuw via 📞 Telefoniste → 📞 Telnyx koppelen.');
    else if (t.code === 200 && d && Number(d.available_credit !== undefined ? d.available_credit : d.balance) < 10)
      p.push('Je Telnyx-tegoed is laag: ' + (d.available_credit !== undefined ? d.available_credit : d.balance) + ' ' + (d.currency || '') + '. Zet automatisch opwaarderen aan (Billing → Auto-recharge).');
  }
  const gisteren = nu.getTime() - 86400000;
  const fouten = blad(TAB.FOUTEN, KOP_FOUTEN).getDataRange().getValues().slice(1).filter(function (r) {
    return Object.prototype.toString.call(r[0]) === '[object Date]' && r[0].getTime() > gisteren && !/^TEST/.test(String(r[1]));
  });
  if (fouten.length) p.push(fouten.length + ' foutmelding(en) in de afgelopen 24 uur. Kijk in het tabblad Fouten.');
  zetProp('LAATSTE_CONTROLE', fmt(nu, 'yyyy-MM-dd HH:mm'));
  if (p.length || hersteld.length) beheerMail(p.length ? '🩺 Controle: ' + p.length + ' ding(en) om naar te kijken' : '🩺 Controle: alles hersteld',
    p.concat(hersteld.length ? ['Vanzelf opgelost:'].concat(hersteld) : []));
  return { problemen: p, hersteld: hersteld };
}

function weekOverzicht(nu) {
  const kl = alleKlanten();
  const tel = function (s) { return kl.filter(function (k) { return String(k.STATUS || (isWaar(k.ACTIEF) ? 'live' : '')) === s; }).length; };
  const betalend = kl.filter(function (k) { return String(k.STATUS) !== 'gestopt' && isWaar(k.ACTIEF) && (stripeAan() ? !!k.STRIPE_ABO : Number(k.PRIJS) > 0); });
  const omzet = betalend.reduce(function (s, k) { return s + (Number(k.PRIJS) || 0); }, 0);
  const week = nu.getTime() - 7 * 86400000;
  const gesprekken = blad(TAB.MELDINGEN, KOP_MELDINGEN).getDataRange().getValues().slice(1).filter(function (r) {
    return Object.prototype.toString.call(r[0]) === '[object Date]' && r[0].getTime() > week && !/^TEST/.test(String(r[1]));
  });
  beheerMail('📊 Vaklijn deze week', ['Klanten live: ' + tel('live'), 'Nog doorschakelen: ' + tel('doorschakelen'), 'Wachten op nummer: ' + tel('wacht op nummer'),
    'Betalende klanten: ' + betalend.length, 'Inkomen per maand: € ' + omzet, '',
    'Gesprekken deze week: ' + gesprekken.length, 'Spoed: ' + gesprekken.filter(function (r) { return r[6] === 'JA'; }).length,
    'Vrije nummers: ' + vrijeNummers().length, '',
    'Waar komen klanten vandaan: ' + (function () {
      const t = {}; kl.forEach(function (k) { if (String(k.STATUS) === 'gestopt' || String(k.KLANT_ID) === 'TEST') return; const n = KANAAL_NAMEN[String(k.KANAAL || '')] || String(k.KANAAL || '') || 'onbekend'; t[n] = (t[n] || 0) + 1; });
      return Object.keys(t).map(function (n) { return n + ' ' + t[n]; }).join(', ') || 'nog niemand';
    })(),
    'Vapi-kosten deze maand: $ ' + (function () { let s = 0; try { const m = JSON.parse(prop('KOSTEN_' + fmt(nu, 'yyyy-MM')) || '{}'); Object.keys(m).forEach(function (k) { s += Number(m[k].usd) || 0; }); } catch (err) { /* nog niks */ } return s.toFixed(2); })(),
    (function () { try { const v = JSON.parse(prop('VAPI_TEGOED') || 'null'); return v && isFinite(v.usd) ? 'Vapi-tegoed nu: $ ' + Number(v.usd).toFixed(2) + (v.autoReload ? ' (auto-reload aan)' : ' (auto-reload UIT: zet hem aan op dashboard.vapi.ai → Billing)') : 'Vapi-tegoed: nog niet uitgelezen'; } catch (err) { return 'Vapi-tegoed: nog niet uitgelezen'; } })()]);
}

function oudePropsOpruimen(nu) {
  const p = PropertiesService.getScriptProperties();
  if (!p.getProperties) return;
  const alles = p.getProperties();
  Object.keys(alles).forEach(function (k) {
    const v = alles[k];
    let t = 0;
    if (/^(bev|bev-klaar):/.test(k)) { try { t = JSON.parse(v).t; } catch (e) { t = 0; } if (t && nu.getTime() - t > 7 * 86400000) wisProp(k); }
    if (/^(stripe|gekocht|leeg|telnyxcred):/.test(k)) { const d = /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : k.split(':').pop(); if (/^\d{4}-\d{2}-\d{2}$/.test(d) && nu.getTime() - parseLokaal(d, '12:00').getTime() > 31 * 86400000) wisProp(k); }
  });
}

// ===================== INSTELLINGEN (menu) =====================
function vraagInstelling(titel, uitleg, sleutel, controle) {
  const ui = SpreadsheetApp.getUi();
  const r = ui.prompt(titel, uitleg + (prop(sleutel) ? '\n\n(Er staat al iets. Laat leeg om het zo te laten.)' : ''), ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK) return false;
  const v = r.getResponseText().trim();
  if (!v) return !!prop(sleutel);
  if (controle && !controle.test(v)) { ui.alert('Dat klopt niet helemaal. Kopieer het nog een keer precies.'); return false; }
  zetProp(sleutel, v);
  return true;
}

function koppelStripe() {
  const ui = SpreadsheetApp.getUi();
  if (!vraagInstelling('Stripe 1/3', 'Plak je Stripe "restricted key" (rk_live_...). Die key mag alleen Events lezen.', 'STRIPE_SLEUTEL', /^rk_(live|test)_\w+$/)) return;
  if (!vraagInstelling('Stripe 2/3', 'Plak je Stripe-betaallink (https://buy.stripe.com/...). Let op: zet in Stripe bij deze link een proefperiode van 30 dagen aan, dan betaalt de klant pas na de gratis maand.', 'STRIPE_BETAALLINK', /^https:\/\/buy\.stripe\.com\/\S+$/)) return;
  if (!vraagInstelling('Stripe 3/3', 'Plak de link van je klantenportaal (https://billing.stripe.com/p/login/...).', 'STRIPE_PORTAAL', /^https:\/\/billing\.stripe\.com\/\S+$/)) return;
  if (!prop('STRIPE_VANAF')) zetProp('STRIPE_VANAF', String(Math.floor(Date.now() / 1000) - 3600));
  zorgVoorDagelijkseRonde();
  const res = UrlFetchApp.fetch('https://api.stripe.com/v1/events?limit=1', { muteHttpExceptions: true, headers: { Authorization: 'Bearer ' + prop('STRIPE_SLEUTEL') } });
  ui.alert(res.getResponseCode() === 200 ? 'Stripe gekoppeld ✅ Vanaf nu kijkt het systeem elk uur zelf bij Stripe.'
    : 'Opgeslagen, maar Stripe zegt nee (code ' + res.getResponseCode() + '). Heeft je key leesrecht op "Events"?');
}

function koppelTwilio() {
  const ui = SpreadsheetApp.getUi();
  if (!vraagInstelling('Twilio 1/2', 'Plak je Twilio Account SID (begint met AC).', 'TWILIO_SID', /^AC[0-9a-f]{32}$/)) return;
  if (!vraagInstelling('Twilio 2/2', 'Plak je Twilio Auth Token.', 'TWILIO_TOKEN', /^[0-9a-f]{32}$/)) return;
  const a = ui.alert('Automatisch bijkopen?', 'Wil je dat het systeem zelf een nummer koopt als er minder dan ' + AUTO.VOORRAAD_MIN + ' vrij zijn? (max 1 per dag)', ui.ButtonSet.YES_NO);
  if (a === ui.Button.YES) {
    if (!vraagInstelling('Bundle', 'Plak je goedgekeurde Twilio Regulatory Bundle SID (begint met BU).', 'TWILIO_BUNDLE', /^BU[0-9a-f]{32}$/)) return;
    vraagInstelling('Adres', 'Plak je Twilio Address SID (begint met AD).', 'TWILIO_ADRES', /^AD[0-9a-f]{32}$/);
    zetProp('AUTO_KOPEN', 'ja');
  } else zetProp('AUTO_KOPEN', 'nee');
  const s = synchroniseerNummers();
  ui.alert(s.ok ? 'Gekoppeld ✅ Vrije nummers: ' + vrijeNummers().length : 'Opgeslagen, maar Vapi gaf geen antwoord. Staat je Vapi-sleutel goed?');
}

function koppelTelnyx() {
  const ui = SpreadsheetApp.getUi();
  if (!vraagInstelling('Telnyx', 'Plak je Telnyx API-sleutel (begint met KEY). Die vind je bij Telnyx onder "API Keys".', 'TELNYX_SLEUTEL', /^KEY[0-9A-Za-z_\-]{20,}$/)) return;
  const t = telnyx('get', '/phone_numbers?page%5Bsize%5D=1');
  if (t.code !== 200) { ui.alert('Opgeslagen, maar Telnyx zegt nee (code ' + t.code + '). Kopieer de sleutel nog een keer helemaal.'); return; }
  zorgVoorDagelijkseRonde();
  const s = synchroniseerNummers();
  ui.alert(s.ok ? 'Telnyx gekoppeld ✅ Vrije nummers: ' + vrijeNummers().length + '\n\nKoop je een nummer bij Telnyx, dan zet het systeem het binnen een uur vanzelf klaar.'
    : 'Telnyx werkt, maar Vapi gaf geen antwoord. Staat je Vapi-sleutel goed?');
}

function nummersBijwerken() {
  const s = synchroniseerNummers(); afkoelenKlaar(); uurRonde();
  SpreadsheetApp.getUi().alert(s.ok ? 'Klaar ✅ Vrije nummers: ' + vrijeNummers().length : 'Vapi gaf geen antwoord. Staat je Vapi-sleutel goed?');
}
