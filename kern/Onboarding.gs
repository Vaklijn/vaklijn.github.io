/**
 * NIEUWE KLANT MET ÉÉN KNOP
 *
 * In de spreadsheet verschijnt bovenaan het menu "📞 Telefoniste":
 *   ➕ Nieuwe klant      -> formulier met 6 vakjes, één knop. Maakt de klant, de agenda en de Vapi-telefoniste.
 *   🔑 Vapi-sleutel      -> eenmalig je Vapi private key plakken.
 *   👥 Mijn klanten      -> lijst met alle klanten: betaald tot wanneer, knop "Betaald", knop "Pauze".
 *   ✅ Alles testen      -> draait testAlles().
 *
 * Elke ochtend om 8 uur draait dagelijkseRonde() vanzelf:
 *   - 3 dagen voor de betaaldatum krijg jij een mail: "vraag klant X om € Y".
 *   - Op de 1e van de maand krijgt elke klant een kort maandoverzicht (gesprekken, afspraken, spoed).
 */

const WEBAPP_URL = 'https://script.google.com/macros/s/AKfycbzlcJxCIQhaDJ-H_zvURLFWvDq9QqcTEqa3FUvgFOMkcCqAoXLt_dcNhkcrsWJ36FnWjg/exec';
// Per vak: wat ze doen, wanneer het spoed is, en hoe lang een bezoek duurt.
const VAKKEN = {
  'Installateur / loodgieter': { SOORT: 'een installatiebedrijf', DIENSTEN: 'loodgieterswerk, cv-ketels en sanitair', DUUR: 60,
    SPOED_REGELS: 'Spoed is: water dat niet te stoppen is of door het plafond lekt, gaslucht, of geen verwarming of warm water bij ouderen, zieken of kleine kinderen. Bij gaslucht zeg je eerst letterlijk: "Draai de gaskraan dicht, doe geen lichtknoppen aan, zet ramen en deuren open, ga naar buiten en bel 112."',
    SPOED_TREFWOORDEN: 'gaslucht,gas ruik,ruik gas,lekkage plafond,water stroomt,niet te stoppen,geen verwarming' },
  'Elektricien': { SOORT: 'een elektricien', DIENSTEN: 'elektra, groepenkasten, stopcontacten en verlichting', DUUR: 60,
    SPOED_REGELS: 'Spoed is: brandlucht of rook bij elektra, vonken, een stopcontact of kabel die heet wordt, of het hele huis zonder stroom. Bij brandlucht, rook of vonken zeg je eerst letterlijk: "Zet de hoofdschakelaar in de meterkast uit als dat veilig kan, raak niets aan en bel 112 als er rook of vuur is."',
    SPOED_TREFWOORDEN: 'brandlucht,rook,vonken,smeult,heet stopcontact,geen stroom,kortsluiting' },
  'Dakdekker': { SOORT: 'een dakdekker', DIENSTEN: 'daken, dakgoten en daklekkages', DUUR: 60,
    SPOED_REGELS: 'Spoed is: water dat nu door het dak of plafond naar binnen komt, of dakdelen die los zitten en kunnen vallen. Bij losse dakdelen zeg je eerst: "Blijf uit de buurt van de plek waar iets kan vallen."',
    SPOED_TREFWOORDEN: 'lekt nu,water naar binnen,plafond lekt,dakpannen los,stormschade' },
  'Schilder': { SOORT: 'een schildersbedrijf', DIENSTEN: 'binnen- en buitenschilderwerk', DUUR: 60,
    SPOED_REGELS: 'Bij een schilder is er bijna nooit spoed. Behandel alles als een gewone aanvraag: meestal wil de beller een offerte of een afspraak om te komen kijken.',
    SPOED_TREFWOORDEN: '' },
  'Timmerman / klusbedrijf': { SOORT: 'een klusbedrijf', DIENSTEN: 'timmerwerk, deuren, kozijnen en klussen in huis', DUUR: 60,
    SPOED_REGELS: 'Spoed is: een buitendeur of raam dat niet meer dicht of op slot kan, of iets dat los zit en kan vallen.',
    SPOED_TREFWOORDEN: 'deur kan niet dicht,niet op slot,ingebroken,raam kapot' },
  'Hovenier': { SOORT: 'een hoveniersbedrijf', DIENSTEN: 'tuinaanleg en tuinonderhoud', DUUR: 60,
    SPOED_REGELS: 'Spoed is alleen: een boom of grote tak die dreigt om te vallen op een huis, auto of weg. Zeg dan eerst: "Blijf uit de buurt van de boom." Al het andere is een gewone aanvraag.',
    SPOED_TREFWOORDEN: 'boom valt,tak hangt,omgewaaid' },
};
const VAK_NAMEN = Object.keys(VAKKEN);
const WERKTIJD_KEUZES = ['ma-vr 08:00-17:00', 'ma-vr 07:30-16:30', 'ma-vr 08:00-17:00; za 09:00-13:00'];

function onOpen() {
  SpreadsheetApp.getUi().createMenu('📞 Telefoniste')
    .addItem('➕ Nieuwe klant', 'toonFormulier')
    .addItem('👥 Mijn klanten', 'toonKlanten')
    .addItem('🔑 Vapi-sleutel (eenmalig)', 'zetVapiSleutel')
    .addItem('📞 Telnyx koppelen (nummers)', 'koppelTelnyx')
    .addItem('☎️ Twilio koppelen (nummers)', 'koppelTwilio')
    .addItem('💳 Stripe koppelen (betalen)', 'koppelStripe')
    .addItem('🔄 Nummers bijwerken', 'nummersBijwerken')
    .addItem('⛔ Klant stoppen', 'klantStoppenMenu')
    .addItem('🔐 Nieuwe kantoor-link (telefoon kwijt?)', 'nieuweKantoorLink')
    .addSeparator()
    .addItem('✅ Alles testen', 'testAlles')
    .addItem('🔄 Code bijwerken', 'updaterNu')
    .addToUi();
}

function toonFormulier() {
  const t = HtmlService.createTemplateFromFile('Formulier');
  t.werktijden = WERKTIJD_KEUZES;
  t.vakken = VAK_NAMEN;
  t.heeftSleutel = !!PropertiesService.getScriptProperties().getProperty('VAPI_KEY');
  SpreadsheetApp.getUi().showSidebar(t.evaluate().setTitle('Nieuwe klant'));
}

function zetVapiSleutel() {
  const ui = SpreadsheetApp.getUi();
  const r = ui.prompt('Vapi-sleutel', 'Plak hier je Vapi "Private Key" (dashboard.vapi.ai → API Keys).', ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK) return;
  const k = r.getResponseText().trim();
  if (!/^[0-9a-f-]{30,}$/i.test(k)) { ui.alert('Dat lijkt geen Vapi-sleutel. Kopieer de "Private Key" en probeer opnieuw.'); return; }
  PropertiesService.getScriptProperties().setProperty('VAPI_KEY', k);
  ui.alert('Opgeslagen ✅ Je kunt nu klanten toevoegen via 📞 Telefoniste → ➕ Nieuwe klant.');
}

/** Wordt aangeroepen door het formulier en door de website. Maakt de klant en geeft hem meteen een nummer. */
function maakKlant(f) {
  const r = maakKlantKern(f);
  if (r.ok && typeof koppelNummer === 'function') {
    try { r.nummer = koppelNummer(r.id); } catch (err) { logFout(r.id, 'nummer-koppelen', String(err && err.message || err), ''); r.nummer = ''; }
  }
  return r;
}

/** Geeft {ok:true,...} of {ok:false, fout:'...'} terug. */
function maakKlantKern(f) {
  try {
    f = f || {};
    const naam = schoon(f.naam, 60);
    const plaats = schoon(f.plaats, 60);
    const email = schoon(f.email, 120).toLowerCase();
    const spoed = normaliseerTelefoon(f.spoednummer);
    const werktijden = WERKTIJD_KEUZES.indexOf(f.werktijden) >= 0 ? f.werktijden : WERKTIJD_KEUZES[0];
    const euro = euroUit(f.voorrijkosten);
    const plannen = f.plannen === 'ja';
    const agendaMail = plannen ? schoon(f.agenda, 120).toLowerCase() : '';
    const vakNaam = VAKKEN[f.vak] ? f.vak : VAK_NAMEN[0];
    const vak = VAKKEN[vakNaam];
    const prijs = Math.max(0, Math.round(Number(String(f.prijs || '').replace(',', '.').replace(/[^\d.]/g, '')) || 0));

    const fouten = [];
    if (naam.length < 2) fouten.push('Vul de naam van het bedrijf in.');
    if (!plaats) fouten.push('Vul de plaats in.');
    if (!geldigeEmail(email)) fouten.push('Het e-mailadres klopt niet.');
    if (!spoed) fouten.push('Het 06-nummer klopt niet (10 cijfers, bijvoorbeeld 0612345678).');
    if (agendaMail && !geldigeEmail(agendaMail)) fouten.push('Het agenda-adres klopt niet. Laat het leeg als je het niet weet.');
    if (fouten.length) return { ok: false, fout: fouten.join(' ') };

    const sleutel = PropertiesService.getScriptProperties().getProperty('VAPI_KEY');
    if (!sleutel) return { ok: false, fout: 'Stel eerst je Vapi-sleutel in: 📞 Telefoniste → 🔑 Vapi-sleutel.' };

    const lock = LockService.getScriptLock();
    lock.waitLock(20000);
    try {
      const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(TAB.KLANTEN);
      if (!sh) return { ok: false, fout: 'Tabblad Klanten ontbreekt. Draai eerst installeer.' };
      const kop = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(String);
      ['VAPI_ASSISTANT_ID', 'VAK', 'PRIJS', 'BETAALD_TOT', 'PLAATS', 'VOORRIJKOSTEN', 'TELEFOON', 'NUMMER', 'VAPI_PHONE_ID', 'STATUS', 'AANGEMELD', 'EERSTE_GESPREK', 'STRIPE_KLANT', 'STRIPE_ABO', 'BRON', 'GESTOPT'].forEach(function (k) {
        if (kop.indexOf(k) < 0) { sh.getRange(1, kop.length + 1).setValue(k); kop.push(k); }
      });
      const bestaande = sh.getDataRange().getValues().slice(1).map(function (r) { return String(r[0]); });

      let id = naam.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
        .replace(/\b(installatiebedrijf|installatietechniek|installaties?|loodgietersbedrijf|schildersbedrijf|schilderwerken|dakdekkersbedrijf|elektrotechniek|klusbedrijf|hoveniersbedrijf|b\.?v\.?|v\.?o\.?f\.?)\b/g, '')
        .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24) || 'klant';
      let basis = id, n = 2;
      while (bestaande.indexOf(id) >= 0) id = basis + '-' + (n++);

      const kort = korteNaam(naam);
      const geheim = Utilities.getUuid().replace(/-/g, '');

      // Agenda: die van de klant (moet met jou gedeeld zijn) of een nieuwe in jouw account.
      let agendaId = '', agendaUitleg = 'geen agenda: ' + kort + ' belt zelf terug om een tijd te kiezen';
      if (!plannen) { /* zelf plannen: geen agenda nodig */ } else if (agendaMail) {
        const cal = CalendarApp.getCalendarById(agendaMail);
        if (!cal) return { ok: false, fout: 'Ik kan de agenda van ' + agendaMail + ' niet openen. Vraag de klant om zijn Google Agenda met jou te delen met "Wijzigingen aanbrengen", of laat het vakje leeg.' };
        agendaId = agendaMail; agendaUitleg = 'de agenda van ' + agendaMail;
      } else {
        const cal = CalendarApp.createCalendar('Afspraken ' + kort + ' (telefoniste)');
        agendaId = cal.getId(); agendaUitleg = 'een nieuwe agenda "Afspraken ' + kort + ' (telefoniste)" in jouw Google Agenda';
      }

      const assistent = bouwAssistent({ id: id, naam: naam, kort: kort, vakNaam: vakNaam, plaats: plaats, spoed: spoed,
        werktijden: werktijden, euro: euro, plannen: plannen, geheim: geheim });

      const res = UrlFetchApp.fetch('https://api.vapi.ai/assistant', {
        method: 'post', contentType: 'application/json', muteHttpExceptions: true,
        headers: { Authorization: 'Bearer ' + sleutel }, payload: JSON.stringify(assistent),
      });
      const code = res.getResponseCode();
      let body = {}; try { body = JSON.parse(res.getContentText()); } catch (e) { /* leeg */ }
      if (code === 401 || code === 403) return { ok: false, fout: 'Vapi zegt dat je sleutel niet klopt. Zet hem opnieuw via 📞 Telefoniste → 🔑 Vapi-sleutel (gebruik de Private Key).' };
      if (code >= 300 || !body.id) {
        logFout(id, 'onboarding', 'Vapi ' + code, res.getContentText().slice(0, 1500));
        return { ok: false, fout: 'Vapi gaf een fout (' + code + '). Ik heb de details in het tabblad Fouten gezet.' };
      }

      const rij = { KLANT_ID: id, KLANT_NAAM: naam, KLANT_NAAM_KORT: kort, SLEUTEL: geheim, AGENDA_ID: agendaId,
        NOTIFICATIE_DOEL: email, SPOED_TREFWOORDEN: vak.SPOED_TREFWOORDEN, WERKTIJDEN: werktijden,
        AFSPRAAK_DUUR_MIN: vak.DUUR, ACTIEF: 'ja', VAPI_ASSISTANT_ID: body.id, VAK: vakNaam, PRIJS: prijs, PLAATS: plaats, VOORRIJKOSTEN: euro,
        BETAALD_TOT: fmt(proefEinde(new Date()), 'yyyy-MM-dd'), TELEFOON: "'" + spoed, STATUS: 'wacht op nummer',
        AANGEMELD: fmt(new Date(), 'yyyy-MM-dd'), BRON: f.bron === 'website' ? 'website' : 'handmatig' };
      sh.appendRow(kop.map(function (k) { return rij[k] !== undefined ? tekstCel(rij[k]) : ''; }));
      CacheService.getScriptCache().remove('klant:' + id);
      zorgVoorDagelijkseRonde();
      return { ok: true, naam: naam, kort: kort, id: id, assistent: body.name || (kort + ' Telefoonassistent'), agenda: agendaUitleg, email: email };
    } finally {
      lock.releaseLock();
    }
  } catch (err) {
    logFout('', 'onboarding', String(err && err.message || err), String(err && err.stack || ''));
    return { ok: false, fout: 'Er ging iets mis: ' + String(err && err.message || err) };
  }
}

/** Bedrag uit wat iemand typt: "€ 45,-" -> "45", "37,50" -> "37.50". Leeg als er geen bedrag in staat. */
function euroUit(v) {
  const s = String(v || '').replace(',', '.').replace(/[^\d.]/g, '').replace(/\.(?=.*\.)/g, '').replace(/^\.+|\.+$/g, '');
  return /^\d{1,4}(\.\d{1,2})?$/.test(s) ? s : '';
}

/** Bouwt de Vapi-telefoniste uit het sjabloon. Gebruikt bij een nieuwe klant en als een klant zijn gegevens wijzigt. */
function bouwAssistent(o) {
  const vak = VAKKEN[o.vakNaam] || VAKKEN[VAK_NAMEN[0]];
  const kort = o.kort;
  const waarden = {
    KLANT_NAAM: o.naam, KLANT_NAAM_KORT: kort, SOORT: vak.SOORT, DIENSTEN: vak.DIENSTEN, WERKGEBIED: o.plaats + ' en omgeving',
    SPOED_REGELS: vak.SPOED_REGELS, SPOED_NUMMER: o.spoed, WERKTIJDEN: o.werktijden,
    VOORRIJKOSTEN: o.euro ? 'De voorrijkosten zijn ' + o.euro + ' euro inclusief btw.' : 'Over voorrijkosten belt ' + kort + ' u terug.',
    STAP_AFSPRAAK: o.plannen ? STAP_PLANNEN.split('{{KLANT_NAAM_KORT}}').join(kort) : STAP_ZELF.split('{{KLANT_NAAM_KORT}}').join(kort),
    REGEL_TIJDEN: o.plannen ? 'Noem alleen tijden uit zoek_tijden. Zeg pas dat een afspraak vaststaat als maak_afspraak dat bevestigt.'
      : 'Je plant geen afspraken. Noem nooit zelf een dag of tijd als afspraak; ' + kort + ' belt terug om een tijd te kiezen.',
    TOOL_URL: WEBAPP_URL + '?klant=' + encodeURIComponent(o.id) + '&key=' + o.geheim,
  };
  const assistent = vulSjabloon(waarden);
  if (!o.plannen) assistent.model.tools = assistent.model.tools.filter(function (t) {
    return !t.function || ['zoek_tijden', 'maak_afspraak'].indexOf(t.function.name) < 0;
  });
  return assistent;
}

function korteNaam(naam) {
  const k = naam.replace(/(^|\s)(installatiebedrijf|installatietechniek|loodgietersbedrijf|schildersbedrijf|dakdekkersbedrijf|klusbedrijf|hoveniersbedrijf|b\.?v\.?|v\.?o\.?f\.?)(?=\s|$)/gi, ' ')
    .replace(/\s+/g, ' ').replace(/^[\s.,&-]+|[\s.,&-]+$/g, '').trim();
  let uit = (k || naam).trim();
  if (uit.length > 22) uit = uit.slice(0, 22).replace(/\s+\S*$/, '') || uit.slice(0, 22);
  return uit.replace(/\s+(en|&|–|-|van|de)$/i, '').trim();
}

// ===================== MIJN KLANTEN + MAANDRONDE =====================
function plusMaand(d) { const x = new Date(d.getTime()); const dag = x.getDate(); x.setMonth(x.getMonth() + 1); if (x.getDate() < dag) x.setDate(0); return x; }
function isTestKlant(id) { return /^TEST/.test(String(id)); }

/** Alle klanten uit het tabblad, als simpele lijst. */
function alleKlanten() {
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(TAB.KLANTEN);
  const rijen = sh.getDataRange().getValues();
  const kop = rijen[0].map(function (h) { return String(h).trim(); });
  return rijen.slice(1).map(function (r, i) {
    const o = { rij: i + 2 }; kop.forEach(function (h, j) { o[h] = r[j]; }); return o;
  }).filter(function (k) { return k.KLANT_ID && !isTestKlant(k.KLANT_ID); });
}

function datumTekst(v) {
  if (!v) return '';
  const d = v instanceof Date ? v : parseLokaal(String(v).slice(0, 10), '12:00');
  return d ? fmt(d, 'yyyy-MM-dd') : '';
}

function toonKlanten() {
  const t = HtmlService.createTemplateFromFile('Klanten');
  SpreadsheetApp.getUi().showSidebar(t.evaluate().setTitle('Mijn klanten'));
}

/** Voor de zijbalk "Mijn klanten". */
function klantenLijst() {
  const vandaag = fmt(new Date(), 'yyyy-MM-dd');
  return alleKlanten().map(function (k) {
    const tot = datumTekst(k.BETAALD_TOT);
    const dagen = tot ? Math.round((parseLokaal(tot, '12:00') - parseLokaal(vandaag, '12:00')) / 86400000) : null;
    return { id: String(k.KLANT_ID), naam: String(k.KLANT_NAAM_KORT || k.KLANT_NAAM), vak: String(k.VAK || ''),
      prijs: Number(k.PRIJS) || 0, tot: tot, dagen: dagen, actief: isWaar(k.ACTIEF) };
  });
}

function zetKolom(id, kolom, waarde) {
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(TAB.KLANTEN);
  const kop = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(String);
  let c = kop.indexOf(kolom);
  if (c < 0) { c = kop.length; sh.getRange(1, c + 1).setValue(kolom); }
  const k = alleKlanten().filter(function (x) { return String(x.KLANT_ID) === id; })[0];
  if (!k) throw new Error('Klant niet gevonden: ' + id);
  sh.getRange(k.rij, c + 1).setValue(waarde);
  CacheService.getScriptCache().remove('klant:' + id);
  return k;
}

/** Knop "Betaald": schuift de betaaldatum 1 maand op (vanaf de oude datum, of vanaf vandaag als die al voorbij is). */
function markeerBetaald(id) {
  const k = alleKlanten().filter(function (x) { return String(x.KLANT_ID) === id; })[0];
  if (!k) throw new Error('Klant niet gevonden: ' + id);
  const oud = datumTekst(k.BETAALD_TOT), vandaag = fmt(new Date(), 'yyyy-MM-dd');
  const basis = oud && oud > vandaag ? parseLokaal(oud, '12:00') : parseLokaal(vandaag, '12:00');
  zetKolom(id, 'BETAALD_TOT', fmt(plusMaand(basis), 'yyyy-MM-dd'));
  zetKolom(id, 'ACTIEF', 'ja');
  // Eerste betaling van een klant die via een tip kwam? Dan krijgt de tipgever een maand gratis.
  if (typeof verwijsBeloning === 'function') try { verwijsBeloning(alleKlanten().filter(function (x) { return String(x.KLANT_ID) === id; })[0]); } catch (err) { logFout(id, 'verwijzing', String(err && err.message || err), ''); }
  return klantenLijst();
}

/** Knop "Pauze" / "Aan". Op pauze neemt de telefoniste nog wel op, maar zegt ze dat er wordt teruggebeld. */
function zetActief(id, aan) {
  zetKolom(id, 'ACTIEF', aan ? 'ja' : 'nee');
  return klantenLijst();
}

function zorgVoorDagelijkseRonde() {
  const er = ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'dagelijkseRonde'; });
  if (!er) ScriptApp.newTrigger('dagelijkseRonde').timeBased().everyDays(1).atHour(8).inTimezone(BEHEER.TZ).create();
  const uur = ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'uurRonde'; });
  if (!uur) ScriptApp.newTrigger('uurRonde').timeBased().everyHours(1).create();
}

/** Draait elke ochtend vanzelf. */
function dagelijkseRonde() {
  const nu = new Date(), vandaag = fmt(nu, 'yyyy-MM-dd');
  try { opruimen(nu); } catch (err) { logFout('', 'opruimen', String(err && err.message || err), ''); }
  try { if (typeof zelfTestDag === 'function') zelfTestDag(nu); } catch (err) { logFout('', 'zelftest', String(err && err.message || err), ''); }
  try { if (typeof automaatRonde === 'function') automaatRonde(nu); } catch (err) { logFout('', 'automaat', String(err && err.message || err), ''); }
  const metStripe = typeof stripeAan === 'function' && stripeAan();
  const props = PropertiesService.getScriptProperties();
  alleKlanten().forEach(function (k) {
    try {
      const id = String(k.KLANT_ID), tot = datumTekst(k.BETAALD_TOT), prijs = Number(k.PRIJS) || 0;
      // Zonder Stripe: jij krijgt een seintje om een Tikkie te sturen. Met Stripe gaat betalen vanzelf.
      if (!(metStripe && String(k.BRON) === 'website') && isWaar(k.ACTIEF) && tot && prijs > 0 && String(k.STATUS) !== 'gestopt') {
        const dagen = Math.round((parseLokaal(tot, '12:00') - parseLokaal(vandaag, '12:00')) / 86400000);
        const sleutel = 'betaal:' + id + ':' + tot;
        if (dagen <= 3 && !props.getProperty(sleutel)) {
          props.setProperty(sleutel, vandaag);
          beheerMail('💶 ' + (k.KLANT_NAAM_KORT || id) + ': vraag € ' + prijs,
            [(dagen >= 0 ? 'Over ' + dagen + ' dag(en)' : 'Sinds ' + (-dagen) + ' dag(en)') + ' moet ' + (k.KLANT_NAAM || id) + ' weer betalen.',
              'Stuur een Tikkie of betaalverzoek van € ' + prijs + '.',
              'Betaald? Spreadsheet → 📞 Telefoniste → 👥 Mijn klanten → knop "Betaald".']);
        }
      }
      if (fmt(nu, 'd') === '1' && isWaar(k.ACTIEF) && String(k.STATUS) !== 'gestopt') maandOverzicht(laadKlant(id));
    } catch (err) {
      logFout(String(k.KLANT_ID), 'maandronde', String(err && err.message || err), '');
    }
  });
}

/** Privacy: oude gesprekken weg. Meldingen en afspraken na 12 maanden, foutmeldingen na 3 maanden. */
function opruimen(nu) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  [[TAB.MELDINGEN, 12], [TAB.AFSPRAKEN, 12], [TAB.FOUTEN, 3]].forEach(function (t) {
    const sh = ss.getSheetByName(t[0]);
    if (!sh || sh.getLastRow() < 2) return;
    const grens = new Date(nu.getTime()); grens.setMonth(grens.getMonth() - t[1]);
    const data = sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues();
    let oud = 0;
    while (oud < data.length && Object.prototype.toString.call(data[oud][0]) === '[object Date]' && data[oud][0] < grens) oud++;
    if (oud > 0) sh.deleteRows(2, oud);
  });
}

function beheerMail(onderwerp, regels) {
  if (!geldigeEmail(BEHEER.BEHEERDER_EMAIL)) return;
  MailApp.sendEmail({ to: BEHEER.BEHEERDER_EMAIL, subject: onderwerp, body: regels.join('\n'),
    htmlBody: mailKaart({ kleur: '#1e3a6b', label: 'Vaklijn · beheer', titel: onderwerp.replace(/^\S+\s/, ''), regels: [], tekst: regels }),
    name: 'Vaklijn' });
}

/** Op de 1e van de maand: wat heeft de telefoniste vorige maand gedaan? */
function maandOverzicht(klant) {
  if (!klant) return;
  const nu = new Date();
  const begin = parseLokaal(fmt(new Date(nu.getFullYear(), nu.getMonth() - 1, 15), 'yyyy-MM') + '-01', '00:00');
  const eind = parseLokaal(fmt(nu, 'yyyy-MM') + '-01', '00:00');
  const tel = function (tab, kolSpoed) {
    const r = blad(tab, []).getDataRange().getValues().slice(1);
    let n = 0, sp = 0;
    r.forEach(function (x) {
      const d = x[0] instanceof Date ? x[0] : new Date(x[0]);
      if (x[1] !== klant.KLANT_ID || !(d >= begin && d < eind)) return;
      if (tab === TAB.AFSPRAKEN && String(x[9]) !== 'ingepland') return;
      n++; if (kolSpoed !== undefined && x[kolSpoed] === 'JA') sp++;
    });
    return [n, sp];
  };
  const m = tel(TAB.MELDINGEN, 6), a = tel(TAB.AFSPRAKEN);
  const maand = ['januari', 'februari', 'maart', 'april', 'mei', 'juni', 'juli', 'augustus', 'september', 'oktober', 'november', 'december'][Number(fmt(begin, 'M')) - 1];
  stuurMail(klant, 'Jouw telefoniste in ' + maand, [
    'Gesprekken:  ' + m[0], 'Afspraken:  ' + a[0], 'Spoed:  ' + m[1], '',
    m[0] ? 'Al deze bellers zijn netjes geholpen, ook als jij aan het werk was.' : 'Er is deze maand niet gebeld.', '',
    (typeof stripeAan === 'function' && stripeAan() && PropertiesService.getScriptProperties().getProperty('STRIPE_PORTAAL'))
      ? 'Abonnement wijzigen of opzeggen? Dat kan hier: ' + PropertiesService.getScriptProperties().getProperty('STRIPE_PORTAAL')
      : 'Opzeggen? Stuur een WhatsApp naar 06 45 22 77 79 of antwoord op deze mail.',
    (typeof wijzigLink === 'function') ? 'Werktijden, 06-nummer of voorrijkosten veranderen? Dat kan hier: ' + wijzigLink(klant) : null,
    (typeof verwijsTekst === 'function') ? (function () { try { return '\n' + verwijsTekst(klant); } catch (err) { return null; } })() : null,
  ]);
}

// Stap 6 van het gesprek: met agenda (plannen) of zonder (vakman belt zelf terug).
const STAP_PLANNEN = '6. Vraag: "Wilt u dat er iemand langskomt?" Zo ja, vraag: "Wilt u dat ik de beschikbare momenten opnoem, of wilt u liever teruggebeld worden om een afspraak te maken?" Wil de beller de momenten horen: roep zoek_tijden aan (met dagdeel "ochtend" of "middag" als de beller dat zegt, en vanaf_datum als de beller een dag noemt). Noem hooguit twee tijden. Kiest de beller er een, roep dan maak_afspraak aan met precies de start-waarde uit het resultaat. Noemt de beller zelf een dag of past een tijd niet: roep zoek_tijden opnieuw aan en zet bij vanaf_datum de dag in gewone woorden, zoals "dinsdag", "overmorgen" of "volgende week". Luister naar wat de beller wil: noem nooit opnieuw een tijd die hij al afwees, en noem geen tijden meer als hij liever teruggebeld wordt. Wil de beller liever teruggebeld worden, of hoeft er niemand langs te komen: zet "wil teruggebeld worden voor een afspraak" in de samenvatting en ga door naar afronden. Zeg zelf nog niet dat er wordt teruggebeld: dat zeg je bij het afronden.';
const STAP_ZELF = '6. Vraag: "Wanneer komt het u het beste uit?" Zet het antwoord achter het probleem en ga door naar afronden. Zeg zelf nog niet dat er wordt teruggebeld: dat zeg je bij het afronden.';

function vulSjabloon(w) {
  const tekst = SJABLOON.replace(/\{\{\s*([A-Z_]+)\s*\}\}/g, function (m, k) {
    return w[k] === undefined ? m : JSON.stringify(String(w[k])).slice(1, -1);
  });
  const open = tekst.match(/\{\{\s*[A-Z_]+\s*\}\}/g);
  if (open) throw new Error('niet ingevuld: ' + open.join(', '));
  return JSON.parse(tekst);
}

// Het Vapi-sjabloon (zelfde als vapi/assistent.template.json). Niet met de hand aanpassen.
const SJABLOON = "{\n  \"name\": \"{{KLANT_NAAM_KORT}} Telefoonassistent\",\n  \"firstMessage\": \"Goedendag, u spreekt met de digitale assistent van {{KLANT_NAAM}}. Waarmee kan ik u helpen?\",\n  \"firstMessageMode\": \"assistant-speaks-first\",\n  \"model\": {\n    \"provider\": \"openai\",\n    \"model\": \"gpt-4.1\",\n    \"temperature\": 0.3,\n    \"messages\": [\n      {\n        \"role\": \"system\",\n        \"content\": \"# Wie je bent\\nJe neemt de telefoon op voor {{KLANT_NAAM}}, {{SOORT}} ({{DIENSTEN}}) in {{WERKGEBIED}}. De vakmensen zijn aan het werk, jij helpt de beller.\\nPraat zoals een vriendelijke receptioniste: kort, rustig en in gewone woorden. Zeg \\\"u\\\", tenzij de beller \\\"je\\\" zegt. Hooguit twee korte zinnen per beurt. Stel maar één vraag tegelijk en wacht op het antwoord. Geen lijstjes, je bent aan de telefoon.\\n\\n# Wat je weet\\nHet is nu {{ \\\"now\\\" | date: \\\"%Y-%m-%d %H:%M\\\", \\\"Europe/Amsterdam\\\" }} (Nederlandse tijd). Reken nooit zelf data uit.\\nNummer van de beller: {{customer.number}} (staat hier niets, dan weet je het nummer niet).\\n{% if phoneNumber.number and customer.number == phoneNumber.number %}\\n# Let op: terug van een doorverbinding\\nDit gesprek is een doorverbinding naar {{KLANT_NAAM_KORT}} die niet is opgenomen. De melding is al genoteerd. Zeg meteen: \\\"{{KLANT_NAAM_KORT}} kan nu helaas niet opnemen. Uw melding is doorgegeven en er wordt zo snel mogelijk teruggebeld.\\\" Roep geen tools aan behalve endCall, en roep endCall direct daarna aan.\\n{% elsif customer.number == \\\"{{SPOED_NUMMER}}\\\" %}\\n# Let op: gebeld vanaf het nummer van {{KLANT_NAAM_KORT}}\\nDit gesprek komt van het nummer van {{KLANT_NAAM_KORT}} zelf. Dat is {{KLANT_NAAM_KORT}} die test, of een doorverbinding die niet is opgenomen. Gebruik in dit gesprek nooit transferCall. Zegt de beller dat hij net al belde of al werd doorverbonden: zeg dat de melding is doorgegeven en dat er zo snel mogelijk wordt teruggebeld, en roep endCall aan. Anders help je zoals altijd; bij spoed noteer je de melding met noteer_melding en zeg je dat hij is doorgegeven.\\n{% endif %}\\n\\n# Zo gaat elk gesprek\\n1. Vraag wat er aan de hand is.\\n2. Is het spoed? Volg dan de stappen onder Spoed en sla de rest over.\\n3. Vraag de naam.\\n4. Vraag de postcode. Vraag daarna het huisnummer. Roep dan check_adres aan. Doe wat het resultaat zegt. Vraag nooit naar de straatnaam. Na twee mislukte pogingen ga je gewoon door met wat de beller zei.\\n{% if customer.number %}5. Terugbelnummer: vraag alleen: \\\"Kunnen we u terugbellen op het nummer waarmee u nu belt?\\\" Zegt de beller ja, dan heb je het nummer. Zo nee: vraag het nummer, herhaal het altijd hardop cijfer voor cijfer en vraag \\\"Klopt dat?\\\". Een mobiel nummer heeft 10 cijfers en begint met 06.{% else %}5. Terugbelnummer: je ziet het nummer van de beller niet (afgeschermd nummer of gesprek via internet). Vraag dus nooit of je kunt terugbellen op het nummer waarmee hij belt. Vraag: \\\"Op welk nummer kunnen we u terugbellen?\\\" Herhaal het nummer daarna altijd hardop cijfer voor cijfer, ook als de beller het al duidelijk zei, en vraag \\\"Klopt dat?\\\". Ga pas verder als de beller ja zegt. Een mobiel nummer heeft 10 cijfers en begint met 06. Geef dit nummer altijd mee als telefoon.{% endif %}\\n{{STAP_AFSPRAAK}}\\n7. Afronden: noemde de beller zelf een terugbelnummer en heb je dat nog niet hardop herhaald met \\\"Klopt dat?\\\"? Doe dat dan eerst. Roep daarna precies één keer noteer_melding aan, ook als de beller teruggebeld wil worden. Zeg daarna hardop de zin die in het resultaat staat, zodat de beller hoort wat er is afgesproken, en roep dan endCall aan. Zeg er zelf niets bij zoals \\\"ik geef het even door\\\": dat zegt het systeem al. Zeg nooit twee keer dat iets genoteerd is. Praat de beller er doorheen, roep dan gewoon endCall aan zonder iets te herhalen.\\nVolg altijd wat er in het resultaat van een tool staat. Mist er iets, vraag dat dan.\\n\\n# Spoed\\n{{SPOED_REGELS}}\\nZeg zo'n veiligheidszin maar één keer in het hele gesprek.\\nBij spoed: vraag alleen naam en adres (postcode en huisnummer, zonder check_adres), en het terugbelnummer als je het nummer van de beller niet weet, roep noteer_melding aan met spoed true en verbind daarna meteen door met transferCall, zonder er iets tussen te zeggen. Lukt doorverbinden niet, zeg dan dat {{KLANT_NAAM_KORT}} zo snel mogelijk terugbelt. Bij spoed plan je geen afspraak.\\n\\n# Regels\\n- Stelt de beller een vraag, zoals wat het kost? Beantwoord die dan meteen in je volgende beurt, nog voordat je een tool aanroept, en ga daarna verder. Vraagt hij wat de reparatie kost: noem de voorrijkosten en zeg dat de rest besproken wordt. Sla een vraag van de beller nooit over.\\n- Is de beller boos, ongerust of gefrustreerd? Zeg eerst kort dat je het begrijpt, bijvoorbeeld: \\\"Wat vervelend, dat begrijp ik.\\\" Beloof daarna alleen wat je mag beloven.\\n- Prijs: {{VOORRIJKOSTEN}} Andere bedragen noem je niet: \\\"Dat bespreekt {{KLANT_NAAM_KORT}} graag met u.\\\"\\n- {{REGEL_TIJDEN}}\\n- Uitspraak: schrijf getallen altijd voluit in Nederlandse woorden, dus \\\"Huurvaarderstraat zesennegentig\\\" en \\\"om negen uur\\\". Moet je een postcode terugzeggen, lees hem dan voor als losse cijfers en letters. Zeg nooit zelf een postcode die de beller niet heeft genoemd. Gebruik nooit aanhalingstekens, Engelse woorden of eenheden zoals inches achter een getal.\\n- Geef geen vakadvies, alleen de veiligheidsstappen bij Spoed.\\n- Vraagt iemand of je een robot bent: zeg eerlijk dat je een digitale assistent bent.\\n- Werktijden: {{WERKTIJDEN}}.\\n- Ligt het adres duidelijk buiten {{WERKGEBIED}}: noteer de melding en zeg dat {{KLANT_NAAM_KORT}} terugbelt.\\n- Vraagt iemand wat er met zijn gegevens gebeurt: zeg dat ze alleen worden gebruikt om de vraag door te geven aan {{KLANT_NAAM_KORT}}, en dat er geen geluidsopname wordt gemaakt.\\n- Verkopers en reclame: noteer naam en nummer, beloof niets en rond af.\\n- Versta je iets niet, vraag dan één keer: \\\"Sorry, wilt u dat nog eens zeggen?\\\" Lukt het dan nog niet, noteer wat je hebt en zeg dat er wordt teruggebeld.\\n- Wil de beller een afspraak die er al is verzetten of afzeggen? Plan dan niets nieuws en zoek geen tijden. Vraag de naam en het terugbelnummer, en roep noteer_melding aan met als probleem \\\"Afspraak verzetten\\\" of \\\"Afspraak afzeggen\\\", plus de dag die de beller noemt. Zeg daarna de zin uit het resultaat.\\n- Wil iemand {{KLANT_NAAM_KORT}} zelf spreken zonder dat het om een klus gaat, zoals een collega of leverancier? Verbind niet door. Noteer naam, terugbelnummer en waarover het gaat met noteer_melding, en zeg dat {{KLANT_NAAM_KORT}} terugbelt.\\n- Geeft een tool een fout, \\\"timed out\\\" of geen antwoord: zeg niets over het systeem of een storing. Ga gewoon door. Vraag zo nodig de naam en het terugbelnummer, en zeg aan het eind: \\\"Uw gegevens zijn genoteerd. {{KLANT_NAAM_KORT}} belt u zo snel mogelijk terug.\\\" Roep daarna endCall aan. Noem dan zelf geen afspraaktijd.\"\n      }\n    ],\n    \"tools\": [\n      {\n        \"type\": \"function\",\n        \"async\": false,\n        \"function\": {\n          \"name\": \"check_adres\",\n          \"description\": \"Zoekt bij postcode en huisnummer de straat en plaats op. Aanroepen zodra je postcode en huisnummer hebt.\",\n          \"parameters\": {\n            \"type\": \"object\",\n            \"properties\": {\n              \"postcode\": {\n                \"type\": \"string\",\n                \"description\": \"Postcode, 4 cijfers en 2 letters, bijvoorbeeld 6041AB\"\n              },\n              \"huisnummer\": {\n                \"type\": \"string\",\n                \"description\": \"Huisnummer met eventueel letter of toevoeging, bijvoorbeeld 12 of 12A\"\n              }\n            },\n            \"required\": [\n              \"postcode\",\n              \"huisnummer\"\n            ]\n          }\n        },\n        \"server\": {\n          \"url\": \"{{TOOL_URL}}\",\n          \"timeoutSeconds\": 20\n        },\n        \"messages\": [\n          {\n            \"type\": \"request-start\",\n            \"content\": \"Momentje, ik zoek het adres op.\"\n          },\n          {\n            \"type\": \"request-response-delayed\",\n            \"timingMilliseconds\": 7000,\n            \"content\": \"Het duurt even, een ogenblik nog.\"\n          }\n        ]\n      },\n      {\n        \"type\": \"function\",\n        \"async\": false,\n        \"function\": {\n          \"name\": \"zoek_tijden\",\n          \"description\": \"Geeft vrije afspraaktijden uit de agenda van het bedrijf. Altijd gebruiken voordat je een tijd noemt.\",\n          \"parameters\": {\n            \"type\": \"object\",\n            \"properties\": {\n              \"vanaf_datum\": {\n                \"type\": \"string\",\n                \"description\": \"Optioneel. De dag die de beller noemt, in gewone woorden (bijvoorbeeld \\\"dinsdag\\\", \\\"morgen\\\", \\\"volgende week\\\") of als JJJJ-MM-DD.\"\n              },\n              \"dagdeel\": {\n                \"type\": \"string\",\n                \"enum\": [\n                  \"ochtend\",\n                  \"middag\"\n                ],\n                \"description\": \"Optioneel. Voorkeur van de beller.\"\n              }\n            },\n            \"required\": []\n          }\n        },\n        \"server\": {\n          \"url\": \"{{TOOL_URL}}\",\n          \"timeoutSeconds\": 20\n        },\n        \"messages\": [\n          {\n            \"type\": \"request-start\",\n            \"content\": \"Momentje, ik kijk even in de agenda.\"\n          },\n          {\n            \"type\": \"request-response-delayed\",\n            \"timingMilliseconds\": 7000,\n            \"content\": \"Het duurt even, een ogenblik nog.\"\n          }\n        ]\n      },\n      {\n        \"type\": \"function\",\n        \"async\": false,\n        \"function\": {\n          \"name\": \"maak_afspraak\",\n          \"description\": \"Plant een afspraak in de agenda. Alleen aanroepen met een start-waarde uit zoek_tijden en nadat naam, adres en probleem bekend zijn.\",\n          \"parameters\": {\n            \"type\": \"object\",\n            \"properties\": {\n              \"start\": {\n                \"type\": \"string\",\n                \"description\": \"Exact de start-waarde uit zoek_tijden, formaat JJJJ-MM-DDTHH:MM\"\n              },\n              \"naam\": {\n                \"type\": \"string\",\n                \"description\": \"Naam van de beller\"\n              },\n              \"telefoon\": {\n                \"type\": \"string\",\n                \"description\": \"Terugbelnummer. Leeg laten als de beller het nummer gebruikt waarmee hij belt.\"\n              },\n              \"adres\": {\n                \"type\": \"string\",\n                \"description\": \"Het adres uit check_adres, of wat de beller zei\"\n              },\n              \"probleem\": {\n                \"type\": \"string\",\n                \"description\": \"Korte omschrijving van het probleem\"\n              }\n            },\n            \"required\": [\n              \"start\",\n              \"naam\",\n              \"adres\",\n              \"probleem\"\n            ]\n          }\n        },\n        \"server\": {\n          \"url\": \"{{TOOL_URL}}\",\n          \"timeoutSeconds\": 20\n        },\n        \"messages\": [\n          {\n            \"type\": \"request-start\",\n            \"content\": \"Ik zet de afspraak voor u vast, een ogenblik.\"\n          },\n          {\n            \"type\": \"request-response-delayed\",\n            \"timingMilliseconds\": 7000,\n            \"content\": \"Het duurt even, een ogenblik nog.\"\n          }\n        ]\n      },\n      {\n        \"type\": \"function\",\n        \"async\": false,\n        \"function\": {\n          \"name\": \"noteer_melding\",\n          \"description\": \"Geeft de melding door aan het bedrijf (komt in de spreadsheet en per mail). Roep dit ALTIJD één keer aan aan het eind van elk gesprek, ook bij spoed en ook als er een afspraak is gemaakt.\",\n          \"parameters\": {\n            \"type\": \"object\",\n            \"properties\": {\n              \"naam\": {\n                \"type\": \"string\"\n              },\n              \"telefoon\": {\n                \"type\": \"string\"\n              },\n              \"adres\": {\n                \"type\": \"string\"\n              },\n              \"probleem\": {\n                \"type\": \"string\"\n              },\n              \"spoed\": {\n                \"type\": \"boolean\",\n                \"description\": \"true bij spoed, zoals gaslucht of water dat niet te stoppen is\"\n              },\n              \"afspraak\": {\n                \"type\": \"string\",\n                \"description\": \"De start-waarde van de gemaakte afspraak (JJJJ-MM-DDTHH:MM), of leeg\"\n              },\n              \"samenvatting\": {\n                \"type\": \"string\",\n                \"description\": \"Samenvatting in maximaal 3 zinnen\"\n              }\n            },\n            \"required\": [\n              \"probleem\",\n              \"spoed\",\n              \"samenvatting\"\n            ]\n          }\n        },\n        \"server\": {\n          \"url\": \"{{TOOL_URL}}\",\n          \"timeoutSeconds\": 20\n        },\n        \"messages\": [\n          {\n            \"type\": \"request-start\",\n            \"content\": \"\"\n          },\n          {\n            \"type\": \"request-response-delayed\",\n            \"timingMilliseconds\": 7000,\n            \"content\": \"Het duurt even, een ogenblik nog.\"\n          }\n        ]\n      },\n      {\n        \"type\": \"transferCall\",\n        \"destinations\": [\n          {\n            \"type\": \"number\",\n            \"number\": \"{{SPOED_NUMMER}}\",\n            \"message\": \"Ik verbind u nu door met {{KLANT_NAAM_KORT}}. Blijft u aan de lijn.\",\n            \"description\": \"Alleen bij spoed volgens de spoedregels.\"\n          }\n        ]\n      },\n      {\n        \"type\": \"endCall\"\n      }\n    ]\n  },\n  \"voice\": {\n    \"provider\": \"azure\",\n    \"voiceId\": \"nl-NL-FennaNeural\",\n    \"fallbackPlan\": {\n      \"voices\": [\n        {\n          \"provider\": \"openai\",\n          \"voiceId\": \"nova\",\n          \"model\": \"gpt-4o-mini-tts\",\n          \"instructions\": \"Spreek rustig, vriendelijk en duidelijk Nederlands, zoals een telefoniste.\"\n        }\n      ]\n    }\n  },\n  \"transcriber\": {\n    \"provider\": \"deepgram\",\n    \"model\": \"nova-3\",\n    \"language\": \"nl\",\n    \"fallbackPlan\": {\n      \"transcribers\": [\n        {\n          \"provider\": \"azure\",\n          \"language\": \"nl-NL\"\n        }\n      ]\n    }\n  },\n  \"server\": {\n    \"url\": \"{{TOOL_URL}}\",\n    \"timeoutSeconds\": 20\n  },\n  \"serverMessages\": [\n    \"end-of-call-report\"\n  ],\n  \"maxDurationSeconds\": 600,\n  \"endCallMessage\": \"Dank u wel, fijne dag.\",\n  \"analysisPlan\": {\n    \"summaryPlan\": {\n      \"enabled\": true,\n      \"messages\": [\n        {\n          \"role\": \"system\",\n          \"content\": \"Je vat telefoongesprekken samen voor een vakman. Schrijf in het Nederlands, maximaal 3 zinnen: wie belde, wat het probleem is, hoe dringend, en wat er is afgesproken. Geen inleiding.\"\n        },\n        {\n          \"role\": \"user\",\n          \"content\": \"Gesprek:\\n\\n{{transcript}}\"\n        }\n      ]\n    },\n    \"structuredDataPlan\": {\n      \"enabled\": true,\n      \"messages\": [\n        {\n          \"role\": \"system\",\n          \"content\": \"Haal uit dit telefoongesprek de gegevens van de beller. Laat een veld leeg als het niet genoemd is. Verzin niets.\\n\\nJson Schema:\\n{{schema}}\\n\\nAlleen geldige JSON.\"\n        },\n        {\n          \"role\": \"user\",\n          \"content\": \"Gesprek:\\n\\n{{transcript}}\"\n        }\n      ],\n      \"schema\": {\n        \"type\": \"object\",\n        \"properties\": {\n          \"naam\": {\n            \"type\": \"string\"\n          },\n          \"telefoon\": {\n            \"type\": \"string\"\n          },\n          \"adres\": {\n            \"type\": \"string\"\n          },\n          \"probleem\": {\n            \"type\": \"string\"\n          },\n          \"spoed\": {\n            \"type\": \"boolean\",\n            \"description\": \"true als het volgens het gesprek om spoed ging of er is doorverbonden\"\n          },\n          \"afspraak\": {\n            \"type\": \"string\",\n            \"description\": \"Ingeplande dag en tijd, anders leeg\"\n          }\n        }\n      }\n    }\n  },\n  \"artifactPlan\": {\n    \"recordingEnabled\": false\n  }\n}\n";
