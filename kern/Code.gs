/**
 * AI-TELEFONISTE KERN  (systeemlogica — niet per klant aanpassen)
 *
 * Eén Google Apps Script-webapp voor ALLE klanten.
 *   Vapi tool-calls  -> zoek_tijden / maak_afspraak  -> Google Agenda van de klant
 *   Vapi end-of-call -> rij in "Meldingen" + e-mail naar de klant (SPOED bovenaan)
 * Klantdata staat NIET in deze code maar in het tabblad "Klanten".
 * Elke klant heeft een eigen URL:  <webapp-url>?klant={{KLANT_ID}}&key={{SLEUTEL}}
 *
 * Vangnetten: elk verzoek krijgt altijd HTTP 200 + geldig JSON-antwoord, ook bij fouten.
 * Fouten -> tabblad "Fouten" + (max 1x per 10 min per soort) e-mail naar BEHEERDER.
 */

// ===== Instellingen voor jou als beheerder (eenmalig) =====
const BEHEER = {
  BEHEERDER_EMAIL: 'info.vaklijn@gmail.com', // jouw adres: hier komen foutmeldingen en meldingen van de automaat
  ANTWOORD_EMAIL: 'info.vaklijn@gmail.com', // antwoordt een vakman op een mail, dan komt het hier
  TZ: 'Europe/Amsterdam',
  MIN_VOORLOOP_MIN: 120,                     // eerste afspraak minimaal 2 uur vanaf nu
  DAGEN_VOORUIT: 14,                         // zo ver vooruit zoeken naar vrije tijden
  MAX_VOORSTELLEN: 3,
};

const TAB = { KLANTEN: 'Klanten', MELDINGEN: 'Meldingen', FOUTEN: 'Fouten', AFSPRAKEN: 'Afspraken' };
const KOP_MELDINGEN = ['Ontvangen', 'Klant', 'Naam', 'Telefoon', 'Adres', 'Probleem', 'Spoed', 'Afspraak', 'Samenvatting', 'Controle nodig', 'Einde gesprek', 'Call ID', 'Transcript'];
const KOP_AFSPRAKEN = ['Gemaakt', 'Klant', 'Call ID', 'Start', 'Naam', 'Telefoon', 'Adres', 'Probleem', 'Event ID', 'Status'];
const KOP_FOUTEN = ['Tijd', 'Klant', 'Soort', 'Melding', 'Details'];
const DAGNAMEN = ['', 'maandag', 'dinsdag', 'woensdag', 'donderdag', 'vrijdag', 'zaterdag', 'zondag'];
const MAANDEN = ['januari', 'februari', 'maart', 'april', 'mei', 'juni', 'juli', 'augustus', 'september', 'oktober', 'november', 'december'];
const DAGAFK = { ma: 1, di: 2, wo: 3, do: 4, vr: 5, za: 6, zo: 7 };

const TERUGBEL_ZIN = 'Zeg tegen de beller dat de gegevens zijn genoteerd en dat {{NAAM}} zo snel mogelijk, uiterlijk de volgende werkdag, terugbelt om de afspraak te bevestigen. Beloof geen tijd.';

/** Laatste dag dat de vakman weg is (vakantie), of '' als hij er gewoon is. */
function afwezigTot(klant) {
  const t = String((klant && klant.AFWEZIG_TOT) || '');
  return /^\d{4}-\d{2}-\d{2}$/.test(t) && t >= fmt(new Date(), 'yyyy-MM-dd') ? t : '';
}
/** "maandag 5 januari" */
function dagWoorden(dagStr) {
  const d = parseLokaal(dagStr, '12:00');
  return DAGNAMEN[Number(fmt(d, 'u'))] + ' ' + Number(fmt(d, 'd')) + ' ' + MAANDEN[Number(fmt(d, 'M')) - 1];
}
/** Instructie voor de AI als er wordt teruggebeld. Op vakantie: eerlijk zeggen tot wanneer. */
function terugbelZin(klant) {
  const naam = klant ? klant.KLANT_NAAM : 'het bedrijf', weg = afwezigTot(klant);
  if (weg) return 'Zeg tegen de beller dat de gegevens zijn genoteerd, dat ' + naam + ' afwezig is tot en met ' + dagWoorden(weg) + ' en daarna zo snel mogelijk terugbelt. Beloof geen tijd.';
  return TERUGBEL_ZIN.replace('{{NAAM}}', naam);
}

// ===================== INGANG =====================
function doPost(e) {
  let klantId = '';
  try {
    const p = (e && e.parameter) || {};
    klantId = String(p.klant || '');
    let body = null;
    try { body = JSON.parse((e && e.postData && e.postData.contents) || ''); } catch (err) { body = null; }
    // Aanmelden via de website en Stripe-betalingen gaan naar Automaat.gs
    if (p.actie && typeof automaatPost === 'function') return json(automaatPost(String(p.actie), p, body));
    return json(verwerkVerzoek(klantId, String(p.key || ''), body));
  } catch (err) {
    logFout(klantId, 'onverwacht', String(err && err.message || err), String(err && err.stack || ''));
    return json({ ok: false });
  }
}

function doGet(e) {
  const p = (e && e.parameter) || {};
  if (p.actie === 'demofout') { demoFout(p.r); return json({ ok: true }); }
  if (p.actie && typeof automaatGet === 'function') {
    try { const r = automaatGet(p); if (r) return r; }
    catch (err) { logFout('', 'pagina', String(err && err.message || err), String(err && err.stack || '')); }
  }
  // Alleen tijden en 'ok'/'fout': geen details naar buiten. De waakhond bij GitHub leest dit elk uur.
  let versie = 'handmatig', rook = '', ronde = '', updater = '', zelftest = '', tegoed = '';
  try {
    const pr = PropertiesService.getScriptProperties(); versie = pr.getProperty('CODE_VERSIE') || 'handmatig'; rook = pr.getProperty('ROOK') || '';
    ronde = pr.getProperty('HARTSLAG') || ''; updater = pr.getProperty('UPDATER_HARTSLAG') || ''; zelftest = pr.getProperty('ZELFTEST') || ''; tegoed = pr.getProperty('VAPI_TEGOED_STAAT') || '';
  } catch (err) { /* geen versie is ook goed */ }
  return json({ ok: true, dienst: 'ai-telefoniste-kern', versie: versie, rooktest: rook, ronde: ronde, updater: updater, zelftest: zelftest, tegoed: tegoed });
}

/**
 * De demo op de website kon niet starten (bijvoorbeeld Vapi-tegoed op). Dan zie je het meteen, niet pas als een lead klaagt.
 * Iedereen kan deze link aanroepen, dus hooguit 1 mail per uur.
 */
function demoFout(reden) {
  try {
    const r = String(reden || '').replace(/[^\w .:,()'\-\/]/g, '').slice(0, 200);
    const c = CacheService.getScriptCache();
    if (c.get('alarm:demo')) return false;
    c.put('alarm:demo', '1', 3600);
    if (geldigeEmail(BEHEER.BEHEERDER_EMAIL)) MailApp.sendEmail(BEHEER.BEHEERDER_EMAIL, '⚠️ Demo op vaklijn.com startte niet',
      'Een bezoeker probeerde de demo, maar die startte niet.\nReden volgens de browser: ' + (r || 'onbekend') + '\n\n' +
      'Meestal is je Vapi-tegoed op. Kijk op dashboard.vapi.ai bij Billing en zet auto-reload aan.\nKomt het door de microfoon van de bezoeker, dan hoef je niks te doen.');
    return true;
  } catch (err) { return false; }
}

/** Demo op de website: de telefoniste gebruikt de bedrijfsnaam die de bezoeker intypte, nooit "Testbedrijf". */
function demoNaam(klant, msg) {
  if (!klant || String(klant.KLANT_ID) !== 'TEST') return klant;
  const call = (msg && msg.call) || {};
  const vv = (call.assistantOverrides && call.assistantOverrides.variableValues) || (msg && msg.assistantOverrides && msg.assistantOverrides.variableValues) || {};
  const naam = schoon(vv.bedrijf, 60) || 'Installatiebedrijf Demo';
  return Object.assign({}, klant, { KLANT_NAAM: naam, KLANT_NAAM_KORT: naam });
}

/** Pure verwerking, los van HTTP: ook gebruikt door de tests. Gooit nooit een fout. */
function verwerkVerzoek(klantId, sleutel, body) {
  const msg = body && body.message;
  const toolCalls = haalToolCalls(msg);
  let klant = null;
  try { klant = laadKlant(klantId); } catch (err) { logFout(klantId, 'klantprofiel', String(err.message || err), ''); }

  // Gepauzeerd (ACTIEF nee) is NIET geweigerd: de telefoniste belooft dan terugbellen, dus de melding moet de vakman wel bereiken.
  const geweigerd = !klant || klant.GESTOPT || !sleutel || sleutel !== klant.SLEUTEL;
  if (geweigerd) {
    if (klantId || sleutel) logFout(klantId, 'toegang', !klant ? 'onbekende klant' : klant.GESTOPT ? 'klant is gestopt' : 'verkeerde sleutel', '');
    if (toolCalls.length) return toolAntwoord(toolCalls.map(function (tc) { return { id: tc.id, tekst: veiligTerugbellen(null) }; }));
    return { ok: false, fout: 'geen toegang' };
  }
  if (!msg || !msg.type) {
    logFout(klant.KLANT_ID, 'payload', 'leeg of geen geldige JSON', '');
    return { ok: false, fout: 'ongeldig verzoek' };
  }

  if (msg.type === 'tool-calls') {
    klant = demoNaam(klant, msg);
    return toolAntwoord(toolCalls.map(function (tc) {
      let tekst;
      try {
        if (!klant.ACTIEF && (tc.naam === 'zoek_tijden' || tc.naam === 'maak_afspraak')) tekst = 'Afspraken plannen kan nu niet. ' + terugbelZin(klant);
        else if (tc.naam === 'zoek_tijden') tekst = zoekTijden(klant, tc.args);
        else if (tc.naam === 'maak_afspraak') tekst = maakAfspraak(klant, tc.args, msg);
        else if (tc.naam === 'noteer_melding') tekst = noteerMelding(klant, tc.args, msg);
        else if (tc.naam === 'check_adres') tekst = checkAdres(klant, tc.args);
        else { logFout(klant.KLANT_ID, 'tool', 'onbekende tool ' + tc.naam, ''); tekst = veiligTerugbellen(klant); }
      } catch (err) {
        logFout(klant.KLANT_ID, 'tool:' + tc.naam, String(err.message || err), JSON.stringify(tc.args));
        tekst = veiligTerugbellen(klant);
      }
      return { id: tc.id, tekst: tekst };
    }));
  }

  if (msg.type === 'end-of-call-report') {
    try { verwerkEindrapport(klant, msg); }
    catch (err) { logFout(klant.KLANT_ID, 'eindrapport', String(err.message || err), String(err.stack || '')); }
    return { ok: true };
  }
  return { ok: true, genegeerd: msg.type };
}

// ===================== TOOLS =====================
/** zoek_tijden({vanaf_datum?: 'YYYY-MM-DD', dagdeel?: 'ochtend'|'middag'}) */
function zoekTijden(klant, args) {
  const cal = haalAgenda(klant);
  if (!cal) return veiligTerugbellen(klant);
  const vanaf = geldigeDatum(args && args.vanaf_datum);
  const dagdeel = String((args && args.dagdeel) || '').toLowerCase();
  const tijden = vrijeTijden(klant, cal, vanaf, dagdeel, BEHEER.MAX_VOORSTELLEN);
  if (!tijden.length) {
    return 'Er zijn de komende ' + BEHEER.DAGEN_VOORUIT + ' dagen geen vrije tijden' + (dagdeel ? ' in de ' + dagdeel : '') +
      '. ' + terugbelZin(klant);
  }
  return 'Vrije tijden (noem er maximaal twee tegelijk, gebruik bij maak_afspraak exact de waarde achter "start="): ' +
    tijden.map(function (t) { return uitspreken(t, true) + ' (start=' + fmt(t, "yyyy-MM-dd'T'HH:mm") + ')'; }).join('; ') + '. ' +
    'Past geen van deze tijden, of noemt de beller zelf een dag: roep zoek_tijden opnieuw aan met die dag als vanaf_datum. Noem een tijd die de beller al afwees nooit opnieuw.';
}

/** maak_afspraak({start, naam, telefoon?, adres, probleem}) */
function maakAfspraak(klant, args, msg) {
  args = args || {};
  const naam = schoon(args.naam, 80);
  const adres = schoon(args.adres, 160);
  const probleem = schoon(args.probleem, 300);
  const ontbreekt = [];
  if (!naam) ontbreekt.push('naam');
  if (!adres) ontbreekt.push('adres met postcode');
  if (!probleem) ontbreekt.push('korte omschrijving van het probleem');

  const belNummer = (msg && ((msg.customer && msg.customer.number) || (msg.call && msg.call.customer && msg.call.customer.number))) || '';
  let telefoon = normaliseerTelefoon(args.telefoon);
  if (!telefoon && args.telefoon) return 'Het telefoonnummer "' + schoon(args.telefoon, 30) + '" lijkt niet te kloppen. Vraag het nummer opnieuw, cijfer voor cijfer, en herhaal het ter controle.';
  if (!telefoon) telefoon = normaliseerTelefoon(belNummer);
  if (!telefoon) ontbreekt.push('telefoonnummer');
  if (ontbreekt.length) return 'Nog niet ingepland. Vraag eerst: ' + ontbreekt.join(', ') + '. Roep daarna maak_afspraak opnieuw aan.';

  const start = parseStart(args.start);
  const duurMs = klant.AFSPRAAK_DUUR_MIN * 60000;
  if (!start) return 'De starttijd is onduidelijk. Roep eerst zoek_tijden aan en gebruik exact een "start=" waarde uit het resultaat.';

  const callId = String((msg && msg.call && msg.call.id) || '');
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) { logFout(klant.KLANT_ID, 'lock', 'drukte, afspraak niet gezet', JSON.stringify(args)); return meldTerugbellen(klant, naam, telefoon, adres, probleem, callId, 'drukte bij inplannen'); }
  try {
    // Zelfde gesprek, zelfde tijd al ingepland? Dan niet dubbel (AI probeert soms opnieuw).
    const bestaand = zoekAfspraak(klant.KLANT_ID, callId, start);
    if (bestaand) return 'Afspraak staat al vast: ' + uitspreken(start, true) + '. Bevestig dit aan de beller.';

    const cal = haalAgenda(klant);
    if (!cal) return meldTerugbellen(klant, naam, telefoon, adres, probleem, callId, 'agenda niet bereikbaar');
    const eind = new Date(start.getTime() + duurMs);
    const reden = slotOngeldig(klant, cal, start, eind);
    if (reden) {
      const alt = vrijeTijden(klant, cal, fmt(start, 'yyyy-MM-dd'), '', 2);
      return 'Dat tijdstip kan niet (' + reden + '). ' + (alt.length
        ? 'Stel voor: ' + alt.map(function (t) { return uitspreken(t, true) + ' (start=' + fmt(t, "yyyy-MM-dd'T'HH:mm") + ')'; }).join(' of ') + '.'
        : terugbelZin(klant));
    }
    let ev;
    try {
      ev = cal.createEvent(naam + ' – ' + probleem.slice(0, 60), start, eind, {
        location: adres,
        description: 'Telefoon: ' + telefoon + '\nAdres: ' + adres + '\nProbleem: ' + probleem + '\n\nIngepland door de telefoniste.' + (callId ? '\nGesprek: ' + callId : ''),
      });
    } catch (err) {
      logFout(klant.KLANT_ID, 'agenda', 'createEvent mislukt: ' + (err.message || err), JSON.stringify(args));
      return meldTerugbellen(klant, naam, telefoon, adres, probleem, callId, 'agenda gaf een fout');
    }
    // Vanaf hier staat de afspraak echt in de agenda: een fout in de administratie mag de beller nooit iets anders laten horen.
    try { blad(TAB.AFSPRAKEN, KOP_AFSPRAKEN).appendRow([new Date(), klant.KLANT_ID, callId, start, tekstCel(naam), "'" + telefoon, tekstCel(adres), tekstCel(probleem), ev.getId(), 'ingepland']); }
    catch (err) { logFout(klant.KLANT_ID, 'afspraken-tab', 'afspraak staat in agenda, rij schrijven mislukt: ' + (err.message || err), callId); }
    stuurMail(klant, 'Nieuwe afspraak ' + uitspreken(start) + ': ' + naam,
      ['Wanneer:  ' + uitspreken(start), 'Naam:     ' + naam, 'Telefoon: ' + telefoon, 'Adres:    ' + adres, 'Probleem: ' + probleem, '',
        'Staat al in je agenda.']);
    return 'Afspraak ingepland: ' + uitspreken(start, true) + '. Zeg tegen de beller dat er dan iemand van ' + klant.KLANT_NAAM_KORT + ' langskomt.';
  } finally {
    lock.releaseLock();
  }
}

/**
 * noteer_melding({naam, telefoon, adres, probleem, spoed, afspraak, samenvatting})
 * De assistent roept dit aan het eind van elk gesprek aan. Zo komt elke melding in het tabblad
 * Meldingen + mail, ook zonder end-of-call-webhook. Zelfde Call ID wordt maar 1x verwerkt.
 */
function noteerMelding(klant, args, msg) {
  args = args || {};
  const echtId = String((msg && msg.call && msg.call.id) || '');
  const callId = echtId || ('melding-' + Utilities.getUuid());
  // De AI roept dit soms 2 of 3 keer aan. De eerste keer telt; daarna alleen: stop en hang op.
  if (echtId) {
    const c = CacheService.getScriptCache();
    if (c.get('gemeld:' + echtId)) return 'Deze melding is al genoteerd. Zeg daar niets meer over en roep nu endCall aan.';
    c.put('gemeld:' + echtId, '1', 3600);
  }
  // Alleen een afspraak bevestigen die echt in de agenda staat. Anders is het een wens en wordt er teruggebeld.
  const echteAfspraak = afspraakIsEcht(klant, args.afspraak, echtId);
  const wens = !echteAfspraak && String(args.afspraak || '').trim() ? 'ja' : '';
  if (wens) {
    args = Object.assign({}, args, { probleem: schoon(String(args.probleem || '') + ' (wens van de beller: ' + schoon(args.afspraak, 80) + ', nog niet ingepland)', 500), afspraak: '' });
  }
  verwerkEindrapport(klant, {
    type: 'end-of-call-report', endedReason: 'gemeld tijdens gesprek', call: { id: callId, type: String((msg && msg.call && msg.call.type) || '') },
    customer: (msg && (msg.customer || (msg.call && msg.call.customer))) || {},
    analysis: { summary: schoon(args.samenvatting, 2000), structuredData: args },
    artifact: { transcript: '' },
  });
  if (isWaar(args.spoed)) return 'Spoedmelding is genoteerd. Verbind nu meteen door met transferCall, zonder iets te zeggen. Mag of lukt doorverbinden niet in dit gesprek: zeg dan alleen dat ' + klant.KLANT_NAAM_KORT + ' zo snel mogelijk terugbelt en roep endCall aan.';
  return 'Melding is genoteerd. Zeg nu eerst hardop deze zin tegen de beller: "' + afsluitZin(klant, args.afspraak, wens) +
    '" Roep pas daarna endCall aan. Zeg niet dat je iets doorgeeft of noteert.';
}

/** De zin waarmee de assistent afsluit, zodat de beller altijd hoort wat er is afgesproken. */
function afspraakIsEcht(klant, afspraak, callId) {
  const a = String(afspraak || '').trim();
  if (!a || !/\d/.test(a) || !klant.AGENDA_ID) return false;
  if (!callId) return true; // geen gesprek-id (oude koppeling): vertrouw de agenda-klant
  const rijen = blad(TAB.AFSPRAKEN, KOP_AFSPRAKEN).getDataRange().getValues();
  for (let i = 1; i < rijen.length; i++) if (rijen[i][1] === klant.KLANT_ID && String(rijen[i][2]) === callId) return true;
  return false;
}

function afsluitZin(klant, afspraak, wens) {
  // De beller wilde een vaste tijd, maar die staat niet in de agenda: eerlijk zeggen, zodat hij niet denkt dat het vaststaat.
  const weg = afwezigTot(klant);
  const terug = weg ? klant.KLANT_NAAM_KORT + ' is afwezig tot en met ' + dagWoorden(weg) + ' en belt u daarna zo snel mogelijk terug'
    : klant.KLANT_NAAM_KORT + ' belt u zo snel mogelijk terug, uiterlijk de volgende werkdag';
  if (wens) return 'Een vaste tijd kan ik zelf niet vastleggen. Uw voorkeur is doorgegeven. ' + terug + ', om een tijd af te spreken.';
  const a = String(afspraak || '').trim();
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})$/.exec(a);
  const d = m ? parseLokaal(m[1], m[2]) : null;
  if (d) return 'Uw afspraak staat op ' + uitspreken(d) + '.';
  if (a && /\d/.test(a)) return 'Uw afspraak staat op ' + schoon(a, 80) + '.';
  return terug + '.';
}

/**
 * check_adres({postcode, huisnummer}) -> zoekt straat en plaats op bij het Kadaster (PDOK, gratis, geen sleutel).
 * Zo hoeft de beller geen straatnaam te spellen. Lukt het opzoeken niet, dan gaat het gesprek gewoon door.
 */
function checkAdres(klant, args) {
  args = args || {};
  const pc = String(args.postcode || '').toUpperCase().replace(/[^0-9A-Z]/g, '');
  const hn = String(args.huisnummer || '').trim().toUpperCase();
  const m = hn.match(/^(\d{1,5})\s*-?\s*([A-Z]?)\s*-?\s*([0-9A-Z]{0,4})$/);
  if (!/^[1-9]\d{3}[A-Z]{2}$/.test(pc)) return 'Die postcode klopt niet. Een postcode is 4 cijfers en 2 letters. Vraag de postcode nog één keer, rustig.';
  if (!m) return 'Dat huisnummer klopt niet. Vraag het huisnummer nog één keer.';
  const nr = Number(m[1]), letter = m[2], toev = m[3];
  const pcMooi = pc.slice(0, 4) + ' ' + pc.slice(4);
  const terugval = pcMooi + ', huisnummer ' + hn;
  const c = CacheService.getScriptCache();
  const sleutel = 'adres:' + pc + ':' + hn;
  let gevonden = c.get(sleutel);
  if (!gevonden) {
    let docs;
    try {
      const url = 'https://api.pdok.nl/bzk/locatieserver/search/v3_1/free?q=' + encodeURIComponent(pc + ' ' + nr) +
        '&fq=' + encodeURIComponent('type:adres') + '&fq=' + encodeURIComponent('postcode:' + pc) + '&rows=20' +
        '&fl=' + encodeURIComponent('straatnaam,huisnummer,huisletter,huisnummertoevoeging,woonplaatsnaam,postcode');
      const res = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
      if (res.getResponseCode() !== 200) throw new Error('PDOK ' + res.getResponseCode());
      docs = ((JSON.parse(res.getContentText()).response || {}).docs) || [];
    } catch (err) {
      logFout(klant.KLANT_ID, 'adres', 'adres opzoeken mislukt: ' + (err.message || err), pc + ' ' + hn);
      return 'Ik kan het adres nu niet controleren. Gebruik als adres: ' + terugval + '. Ga gewoon verder.';
    }
    const zelfdeNr = docs.filter(function (x) { return Number(x.huisnummer) === nr; });
    const best = zelfdeNr.filter(function (x) {
      return String(x.huisletter || '').toUpperCase() === letter && String(x.huisnummertoevoeging || '').toUpperCase() === toev;
    })[0] || zelfdeNr.filter(function (x) { return String(x.huisletter || '').toUpperCase() === letter; })[0] || zelfdeNr[0];
    if (!best) {
      if (docs.length) return 'Bij postcode ' + pcMooi + ' hoort geen huisnummer ' + hn + '. Vraag postcode en huisnummer nog één keer. Lukt het weer niet, gebruik dan als adres: ' + terugval + ' en ga verder.';
      return 'Postcode ' + pcMooi + ' bestaat niet. Vraag de postcode nog één keer, cijfer voor cijfer. Lukt het weer niet, gebruik dan als adres: ' + terugval + ' en ga verder.';
    }
    gevonden = JSON.stringify({ straat: best.straatnaam, nr: hn, plaats: best.woonplaatsnaam, pc: pcMooi });
    c.put(sleutel, gevonden, 21600);
  }
  const a = JSON.parse(gevonden);
  return 'Gevonden: ' + a.straat + ' ' + a.nr + ' in ' + a.plaats + '. Vraag: "Is dat ' + a.straat + ' ' + a.nr + ' in ' + a.plaats + '?" ' +
    'Klopt het, gebruik dan als adres: ' + a.straat + ' ' + a.nr + ', ' + a.pc + ' ' + a.plaats + '. Klopt het niet, vraag postcode en huisnummer opnieuw.';
}

/** Is er in dit gesprek al een afspraak ingepland (en dus gemaild)? */
function afspraakAlGemaild(klantId, callId, naam, start) {
  const rijen = blad(TAB.AFSPRAKEN, KOP_AFSPRAKEN).getDataRange().getValues();
  for (let i = rijen.length - 1; i >= 1 && i >= rijen.length - 200; i--) {
    const r = rijen[i];
    if (r[1] !== klantId || String(r[9]) !== 'ingepland') continue;
    if (callId && String(r[2]) === callId) return true;
    if (start && naam && String(r[4]).toLowerCase() === naam.toLowerCase() && new Date(r[3]).getTime() === start.getTime()) return true;
  }
  return false;
}

// ===================== EINDRAPPORT =====================
function verwerkEindrapport(klant, msg) {
  const callId = String((msg.call && msg.call.id) || '');
  vapiAlarm(klant, String(msg.endedReason || ''));
  const lock = LockService.getScriptLock();
  // Lukt het slot niet binnen 25 sec, dan tóch verwerken: een melding mag nooit verloren gaan.
  const metSlot = lock.tryLock(25000);
  if (!metSlot) logFout(klant.KLANT_ID, 'lock', 'drukte: melding zonder slot verwerkt', callId);
  try {
    let sh = null;
    try { sh = blad(TAB.MELDINGEN, KOP_MELDINGEN); } catch (err) { logFout(klant.KLANT_ID, 'meldingen-tab', 'tabblad niet bereikbaar: ' + (err.message || err), callId); }
    if (sh && callId && sh.createTextFinder(callId).matchEntireCell(true).findNext()) return; // al verwerkt
    if (!sh) sh = { appendRow: function () { throw new Error('tabblad Meldingen niet bereikbaar'); } };

    const a = msg.analysis || {};
    const d = {};
    vul(d, a.structuredData);
    const so = (msg.artifact && msg.artifact.structuredOutputs) || {};
    Object.keys(so).forEach(function (k) { if (so[k] && typeof so[k].result === 'object') vul(d, so[k].result); });

    const beller = (msg.customer && msg.customer.number) || (msg.call && msg.call.customer && msg.call.customer.number) || '';
    try { belRem(klant, normaliseerTelefoon(beller) || schoon(beller, 30)); } catch (err) { /* de rem mag een melding nooit tegenhouden */ }
    const telefoon = normaliseerTelefoon(d.telefoon) || normaliseerTelefoon(beller) || schoon(d.telefoon || beller, 30);
    const spoed = isWaar(d.spoed) || spoedWoord(klant, (d.probleem || '') + ' ' + (a.summary || ''));
    const samenvatting = schoon(a.summary, 2000);
    const transcript = String((msg.artifact && msg.artifact.transcript) || msg.transcript || '').slice(0, 45000);
    const naam = schoon(d.naam, 80), adres = schoon(d.adres, 160), probleem = schoon(d.probleem, 300);
    const afspraakStart = parseStart(d.afspraak);
    // Alleen een echte tijd telt als afspraak. Losse tekst ("kan elke dag") is een voorkeur van de beller.
    const afspraak = afspraakStart ? uitspreken(afspraakStart) : '';
    const voorkeur = afspraakStart ? '' : schoon(d.afspraak, 120);

    const controle = [];
    if (!naam) controle.push('naam ontbreekt');
    if (!normaliseerTelefoon(telefoon)) controle.push('geen geldig telefoonnummer');
    if (!probleem && !samenvatting) controle.push('geen inhoud, lees transcript');
    const leeg = !naam && !probleem && !samenvatting && transcript.length < 40;
    const eerder = leeg ? '' : eerderGebeld(sh, klant.KLANT_ID, telefoon, callId);

    try { sh.appendRow([new Date(), klant.KLANT_ID, tekstCel(naam), "'" + telefoon, tekstCel(adres), tekstCel(probleem), spoed ? 'JA' : 'nee',
      tekstCel(afspraak || (voorkeur ? 'voorkeur: ' + voorkeur : '')), tekstCel(samenvatting), controle.join('; '), schoon(msg.endedReason, 60), callId, tekstCel(transcript)]); }
    catch (err) { logFout(klant.KLANT_ID, 'meldingen-tab', 'rij schrijven mislukt, mail gaat wel: ' + (err.message || err), callId); }

    // Eerste gesprek ooit voor deze klant? Dan werkt het doorschakelen (Automaat.gs).
    // Alleen echte telefoontjes tellen (geen testgesprek in het Vapi-dashboard of op de website).
    const echtGesprek = !msg.call || !msg.call.type || msg.call.type === 'inboundPhoneCall';
    if (echtGesprek && typeof naGesprek === 'function') { try { naGesprek(klant.KLANT_ID); } catch (err) { logFout(klant.KLANT_ID, 'live-check', String(err && err.message || err), ''); } }

    // Spoed doorverbonden maar niet opgenomen? Dan komt het gesprek terug van het eigen Vaklijn-nummer. Die melding is al gemaild.
    const eigenNummer = normaliseerTelefoon(String(klant.NUMMER || '').replace(/^'/, ''));
    if (eigenNummer && normaliseerTelefoon(beller) === eigenNummer) return;
    if (leeg) {
      // Opgehangen zonder iets te zeggen. Bij een echt telefoontje met nummer is dat vaak een klant die liever een mens wil: kort seintje.
      const nr = normaliseerTelefoon(beller);
      const echtBellen = msg.call && msg.call.type === 'inboundPhoneCall';
      if (echtBellen && nr) {
        const cache = CacheService.getScriptCache(), sleutel = 'opgehangen:' + klant.KLANT_ID + ':' + nr;
        if (!cache.get(sleutel)) {
          cache.put(sleutel, '1', 21600);
          stuurMail(klant, 'Gemist: ' + nr + ' hing op', ['Iemand belde en hing op voordat hij iets zei.', 'Telefoon:  ' + nr,
            'Misschien een klant die liever een mens spreekt. Even terugbellen kan een klus opleveren.']);
        }
      }
      return;
    }
    // Afspraak al gemaild en niks bijzonders? Dan geen tweede mail: de klant heeft alles al.
    if (!spoed && !controle.length && afspraakAlGemaild(klant.KLANT_ID, callId, naam, afspraakStart)) return;
    const onderwerp = (spoed ? 'SPOED: ' : '') + (controle.length ? '[CONTROLEER] ' : '') + (eerder ? '2e keer: ' : '') + 'Melding ' + (naam || telefoon || 'onbekende beller');
    stuurMail(klant, onderwerp, [
      spoed ? '!!! SPOED: bel deze klant direct terug !!!' : (afspraak ? 'Er is een afspraak gemaakt.' : 'Bel deze klant terug.'),
      'Naam:      ' + (naam || 'onbekend'), 'Telefoon:  ' + (telefoon || '-'),
      'Wanneer:   ' + (afspraak || (voorkeur ? 'nog geen afspraak (beller: ' + voorkeur + ')' : 'nog geen afspraak')), 'Adres:     ' + (adres || '-'), 'Probleem:  ' + (probleem || '-'),
      controle.length ? 'Let op:    ' + controle.join('; ') : null,
      eerder ? 'Belde al eerder vandaag om ' + eerder + '. Deze beller wacht dus al: bel hem als eerste terug.' : null,
      samenvatting ? 'Samenvatting:' : null, samenvatting || null,
    ]);
  } finally {
    lock.releaseLock();
  }
}

/** Belde dit nummer de afgelopen 24 uur al eens voor deze klant? Geeft de tijd ("09:41") of ''. */
function eerderGebeld(sh, klantId, telefoon, callId) {
  try {
    const nr = normaliseerTelefoon(telefoon);
    if (!nr || !sh || !sh.getLastRow) return '';
    const laatste = sh.getLastRow();
    if (laatste < 2) return '';
    const n = Math.min(300, laatste - 1), grens = Date.now() - 86400000;
    const rijen = sh.getRange(laatste - n + 1, 1, n, 12).getValues();
    for (let i = rijen.length - 1; i >= 0; i--) {
      const r = rijen[i], t = r[0] instanceof Date ? r[0] : new Date(r[0]);
      if (isNaN(t.getTime()) || t.getTime() < grens) continue;
      if (String(r[1]) !== String(klantId) || (callId && String(r[11]) === callId)) continue;
      if (normaliseerTelefoon(String(r[3]).replace(/^'/, '')) === nr) return fmt(t, 'HH:mm');
    }
  } catch (err) { /* nooit de melding tegenhouden */ }
  return '';
}

// ===================== AGENDA-LOGICA =====================
function vrijeTijden(klant, cal, vanafDatum, dagdeel, max) {
  const nu = new Date();
  const vroegst = new Date(nu.getTime() + BEHEER.MIN_VOORLOOP_MIN * 60000);
  const duurMs = klant.AFSPRAAK_DUUR_MIN * 60000;
  const vandaag = fmt(nu, 'yyyy-MM-dd');
  let dag = vanafDatum && vanafDatum > vandaag ? vanafDatum : vandaag;
  const weg = afwezigTot(klant);
  if (weg && dag <= weg) dag = volgendeDag(weg);
  const uit = [];
  for (let i = 0; i <= BEHEER.DAGEN_VOORUIT && uit.length < max; i++) {
    const ankers = openingVoorDag(klant, dag);
    // Eén agenda-opvraag per dag (snel genoeg voor de tool-timeout van Vapi), daarna in geheugen vergelijken.
    const bezet = ankers.length ? cal.getEvents(parseLokaal(dag, '00:00'), parseLokaal(volgendeDag(dag), '00:00'))
      .filter(blokkeert)
      .map(function (ev) { return [ev.getStartTime().getTime(), ev.getEndTime().getTime()]; }) : [];
    ankers.forEach(function (blok) {
      let s = parseLokaal(dag, blok.van);
      const sluit = parseLokaal(dag, blok.tot);
      while (s && sluit && s.getTime() + duurMs <= sluit.getTime() && uit.length < max) {
        const e = new Date(s.getTime() + duurMs);
        const uur = Number(fmt(s, 'HH'));
        const pastDagdeel = !dagdeel || (dagdeel === 'ochtend' && uur < 12) || (dagdeel === 'middag' && uur >= 12);
        const vrij = !bezet.some(function (b) { return b[0] < e.getTime() && b[1] > s.getTime(); });
        if (s >= vroegst && pastDagdeel && vrij) uit.push(s);
        s = e;
      }
    });
    dag = volgendeDag(dag);
  }
  return uit;
}

function slotOngeldig(klant, cal, start, eind) {
  if (start.getTime() < Date.now() + BEHEER.MIN_VOORLOOP_MIN * 60000) return 'te snel of in het verleden';
  const dag = fmt(start, 'yyyy-MM-dd');
  const binnen = openingVoorDag(klant, dag).some(function (b) {
    const v = parseLokaal(dag, b.van), t = parseLokaal(dag, b.tot);
    return v && t && start >= v && eind <= t;
  });
  if (feestdag(dag)) return 'een feestdag (' + feestdag(dag) + ')';
  if (afwezigTot(klant) && dag <= afwezigTot(klant)) return 'tijdens de vakantie van ' + klant.KLANT_NAAM_KORT;
  if (!binnen) return 'buiten de werktijden';
  if (!agendaVrij(cal, start, eind)) return 'al bezet';
  return '';
}

function agendaVrij(cal, s, e) {
  return cal.getEvents(s, e).filter(blokkeert).length === 0;
}

/** WERKTIJDEN zoals "ma-vr 07:30-12:00,12:30-17:00; za 09:00-13:00" */
/**
 * Telt een agenda-item als "bezet"? Gewone afspraken altijd. Hele-dag-items (vakantie, cursus, ziek) ook:
 * die blokkeren de hele dag. Alleen verjaardagen en andere herinneringen tellen niet.
 */
function blokkeert(ev) {
  if (!ev.isAllDayEvent()) return true;
  return !/verjaardag|jarig|birthday|herinnering|reminder/i.test(String(ev.getTitle ? ev.getTitle() : ''));
}

/** Nederlandse feestdagen waarop vakmensen meestal vrij zijn. Geeft de naam, of '' op een gewone dag. */
function feestdag(dagStr) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dagStr || ''));
  if (!m) return '';
  const j = Number(m[1]), md = m[2] + '-' + m[3];
  const vast = { '01-01': 'Nieuwjaarsdag', '12-25': 'Eerste Kerstdag', '12-26': 'Tweede Kerstdag' };
  if (vast[md]) return vast[md];
  // Koningsdag: 27 april, of 26 april als 27 april op zondag valt.
  const kd = new Date(Date.UTC(j, 3, 27)).getUTCDay() === 0 ? '04-26' : '04-27';
  if (md === kd) return 'Koningsdag';
  if (md === '05-05' && j % 5 === 0) return 'Bevrijdingsdag';
  // Pasen (Gregoriaanse rekenregel), daarna Hemelvaart en Pinksteren.
  const a = j % 19, b = Math.floor(j / 100), c = j % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, mm = Math.floor((a + 11 * h + 22 * l) / 451);
  const pMaand = Math.floor((h + l - 7 * mm + 114) / 31), pDag = ((h + l - 7 * mm + 114) % 31) + 1;
  const pasen = Date.UTC(j, pMaand - 1, pDag), dit = Date.UTC(j, Number(m[2]) - 1, Number(m[3]));
  const na = Math.round((dit - pasen) / 86400000);
  return { 0: 'Eerste Paasdag', 1: 'Tweede Paasdag', 39: 'Hemelvaartsdag', 49: 'Eerste Pinksterdag', 50: 'Tweede Pinksterdag' }[na] || '';
}

function openingVoorDag(klant, dagStr) {
  if (feestdag(dagStr)) return [];
  const wd = Number(fmt(parseLokaal(dagStr, '12:00'), 'u'));
  const uit = [];
  String(klant.WERKTIJDEN || '').split(';').forEach(function (deel) {
    const m = deel.trim().match(/^([a-z]{2})(?:\s*-\s*([a-z]{2}))?\s+(.+)$/i);
    if (!m) return;
    const van = DAGAFK[m[1].toLowerCase()], tot = DAGAFK[(m[2] || m[1]).toLowerCase()];
    if (!van || !tot || wd < van || wd > tot) return;
    m[3].split(',').forEach(function (r) {
      const t = r.trim().match(/^(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})$/);
      if (t) uit.push({ van: pad(t[1]) + ':' + t[2], tot: pad(t[3]) + ':' + t[4] });
    });
  });
  return uit;
}

function haalAgenda(klant) {
  try {
    const id = String(klant.AGENDA_ID || '').trim();
    const cal = (!id || id === 'primary') ? CalendarApp.getDefaultCalendar() : CalendarApp.getCalendarById(id);
    if (!cal) logFout(klant.KLANT_ID, 'agenda', 'agenda niet gevonden of niet gedeeld: ' + id, '');
    return cal || null;
  } catch (err) {
    logFout(klant.KLANT_ID, 'agenda', 'agenda openen mislukt: ' + (err.message || err), '');
    return null;
  }
}

function zoekAfspraak(klantId, callId, start) {
  if (!callId) return null;
  const rijen = blad(TAB.AFSPRAKEN, KOP_AFSPRAKEN).getDataRange().getValues();
  for (let i = 1; i < rijen.length; i++) {
    const r = rijen[i];
    if (r[1] === klantId && String(r[2]) === callId && new Date(r[3]).getTime() === start.getTime()) return r;
  }
  return null;
}

// ===================== VANGNETTEN =====================
function veiligTerugbellen(klant) {
  return terugbelZin(klant);
}

/** Agenda faalt -> melding gaat alsnog per mail naar de klant, beller krijgt terugbelbelofte. */
function meldTerugbellen(klant, naam, telefoon, adres, probleem, callId, reden) {
  try {
    blad(TAB.AFSPRAKEN, KOP_AFSPRAKEN).appendRow([new Date(), klant.KLANT_ID, callId, '', tekstCel(naam), "'" + telefoon, tekstCel(adres), tekstCel(probleem), '', 'NIET ingepland: ' + reden]);
    stuurMail(klant, '[ACTIE] Bel terug voor een afspraak: ' + naam,
      ['Deze beller wil een afspraak. Dat lukte niet vanzelf, dus bel even terug om een tijd te kiezen.',
        'Naam:     ' + naam, 'Telefoon: ' + telefoon, 'Adres:    ' + adres, 'Probleem: ' + probleem]);
  } catch (err) { logFout(klant.KLANT_ID, 'terugbel-melding', String(err.message || err), ''); }
  return veiligTerugbellen(klant);
}

function stuurMail(klant, onderwerp, regels) {
  const naar = String(klant.NOTIFICATIE_DOEL || '').split(',').map(function (s) { return s.trim(); }).filter(geldigeEmail).join(',');
  if (!naar) { logFout(klant.KLANT_ID, 'melding', 'geen geldig NOTIFICATIE_DOEL', onderwerp); return false; }
  try {
    const schoneRegels = regels.filter(function (r) { return r !== null; });
    MailApp.sendEmail({ to: naar, subject: '[' + klant.KLANT_NAAM_KORT + '] ' + onderwerp, body: schoneRegels.join('\n'),
      htmlBody: mailHtml(klant, onderwerp, schoneRegels), name: klant.KLANT_NAAM_KORT + ' · Vaklijn',
      replyTo: geldigeEmail(BEHEER.ANTWOORD_EMAIL) ? BEHEER.ANTWOORD_EMAIL : undefined });
    mailQuotumCheck();
    return true;
  } catch (err) {
    logFout(klant.KLANT_ID, 'melding', 'e-mail mislukt, staat in de wachtrij: ' + (err.message || err), onderwerp);
    mailInWachtrij(klant.KLANT_ID, onderwerp, regels);
    return false;
  }
}

/**
 * Mail lukte niet (bijvoorbeeld dagelijkse limiet op)? Dan bewaren en elk uur opnieuw proberen.
 * Zo krijgt de vakman zijn melding altijd, hooguit wat later. Bewaart de laatste 50, maximaal 3 dagen.
 */
function mailInWachtrij(klantId, onderwerp, regels) {
  try {
    const lock = LockService.getScriptLock(); const slot = lock.tryLock(5000);
    try {
      const p = PropertiesService.getScriptProperties();
      let rij = []; try { rij = JSON.parse(p.getProperty('MAIL_WACHTRIJ') || '[]'); } catch (e) { rij = []; }
      rij.push({ k: String(klantId), o: String(onderwerp).slice(0, 200), r: (regels || []).filter(function (x) { return x !== null; }).map(function (x) { return String(x).slice(0, 2100); }), t: Date.now() });
      while (rij.length > 50 || JSON.stringify(rij).length > 8500) rij.shift();
      p.setProperty('MAIL_WACHTRIJ', JSON.stringify(rij));
    } finally { if (slot) lock.releaseLock(); }
  } catch (err) { /* wachtrij mag nooit zelf crashen */ }
}

/** Uur-ronde: mails uit de wachtrij opnieuw sturen. Geeft het aantal verstuurde mails terug. */
function mailWachtrijVersturen() {
  const p = PropertiesService.getScriptProperties();
  let rij = []; try { rij = JSON.parse(p.getProperty('MAIL_WACHTRIJ') || '[]'); } catch (e) { rij = []; }
  if (!rij.length) return 0;
  if (MailApp.getRemainingDailyQuota && MailApp.getRemainingDailyQuota() < 1) return 0; // nog steeds op: volgend uur weer
  p.deleteProperty('MAIL_WACHTRIJ'); // stuurMail zet mislukte mails zelf weer terug in de rij
  let gestuurd = 0;
  rij.forEach(function (m) {
    if (Date.now() - m.t > 3 * 86400000) { logFout(m.k, 'melding', 'mail na 3 dagen opgegeven', m.o); return; }
    const k = laadKlant(m.k);
    if (!k) return;
    const r = m.r.slice(); r.push('', '(Deze melding komt later dan normaal: de mail lukte eerst niet.)');
    if (stuurMail(k, m.o, r)) gestuurd++;
  });
  return gestuurd;
}

/** Google stuurt maar een beperkt aantal mails per dag. Bijna op? Dan 1 waarschuwing per dag, zodat er geen meldingen verloren gaan. */
function mailQuotumCheck() {
  if (!MailApp.getRemainingDailyQuota) return;
  const over = MailApp.getRemainingDailyQuota();
  if (over > 20) return;
  const p = PropertiesService.getScriptProperties(), sl = 'quotum:' + Utilities.formatDate(new Date(), 'Europe/Amsterdam', 'yyyy-MM-dd');
  if (p.getProperty(sl)) return;
  p.setProperty(sl, '1');
  if (geldigeEmail(BEHEER.BEHEERDER_EMAIL)) MailApp.sendEmail(BEHEER.BEHEERDER_EMAIL, '📮 Bijna geen mails meer over vandaag (' + over + ')',
    'Google laat je vandaag nog maar ' + over + ' mails sturen. Daarna krijgen klanten hun meldingen niet meer per mail (ze staan wel in het spreadsheet).\n' +
    'Oplossing: Google Workspace (ongeveer 7 euro per maand) geeft 1500 mails per dag.');
}

/** Simpele, rustige mail: kleurstreep, grote titel, belknop, een paar regels. */
function mailHtml(klant, onderwerp, regels) {
  const spoed = /^SPOED/.test(onderwerp) || regels.some(function (r) { return /^!!! SPOED/.test(r); });
  const actie = /^\[ACTIE\]/.test(onderwerp) || /\[CONTROLEER\]/.test(onderwerp);
  const velden = [], tekst = [];
  let telefoon = '', titel = onderwerp.replace(/^(SPOED: |\[ACTIE\] |\[CONTROLEER\] )+/, '');
  regels.forEach(function (r) {
    const s = String(r);
    if (/^!!! SPOED/.test(s) || /^Samenvatting:$/.test(s)) return;
    const m = s.match(/^([A-Za-z ]{3,12}):\s+(.*)$/);
    if (!m) { if (s) tekst.push(s); return; }
    const k = m[1].trim(), v = m[2].trim();
    if (k === 'Telefoon') { telefoon = v; return; }
    if (k === 'Naam') { titel = (spoed ? 'Spoed: ' : '') + v; return; }
    if (v && v !== '-') velden.push([k, v]);
  });
  return mailKaart({
    kleur: spoed ? '#c62828' : actie ? '#b26a00' : '#1e3a6b',
    label: spoed ? 'SPOED · bel direct terug' : actie ? 'Even regelen' : /^Jouw telefoniste/.test(onderwerp) ? 'Maandoverzicht'
      : /^Nieuwe afspraak/.test(onderwerp) ? 'Nieuwe afspraak' : 'Bel terug',
    titel: titel, telefoon: telefoon, regels: velden, tekst: tekst,
    voet: 'Opgenomen door de telefoniste van ' + klant.KLANT_NAAM,
  });
}

function mailKaart(o) {
  const e = function (s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); };
  const tel = /^\+\d{8,15}$/.test(o.telefoon || '') ? o.telefoon : '';
  const telMooi = tel.replace(/^\+31(6)(\d{4})(\d{4})$/, '0$1 $2 $3').replace(/^\+31(\d{2,3})(\d{6,7})$/, '0$1 $2');
  let rijen = '';
  (o.regels || []).forEach(function (r) {
    rijen += '<tr><td style="padding:10px 0;border-top:1px solid #eef1f5;color:#6b7684;font-size:14px;width:90px;vertical-align:top">' + e(r[0]) +
      '</td><td style="padding:10px 0;border-top:1px solid #eef1f5;color:#18212c;font-size:15px">' + e(r[1]) + '</td></tr>';
  });
  const tekst = (o.tekst || []).map(function (t) { return '<p style="margin:0 0 10px;color:#3d4753;font-size:15px">' + e(t) + '</p>'; }).join('');
  return '<div style="background:#f4f6f9;padding:28px 12px;font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;line-height:1.5">' +
    '<div style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:14px;overflow:hidden;border:1px solid #e3e8ee">' +
    '<div style="height:5px;background:' + o.kleur + '"></div><div style="padding:24px 24px 8px">' +
    '<div style="font-size:12px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:' + o.kleur + '">' + e(o.label) + '</div>' +
    '<div style="font-size:24px;font-weight:700;color:#18212c;margin:6px 0 16px">' + e(o.titel) + '</div>' +
    (o.telefoon ? (tel ? '<a href="tel:' + tel + '" style="display:block;text-align:center;background:' + o.kleur + ';color:#ffffff;text-decoration:none;font-size:17px;font-weight:700;padding:14px;border-radius:10px;margin-bottom:18px">&#9742;&nbsp; Bel ' + e(telMooi) + '</a>'
      : '<div style="font-size:16px;margin-bottom:18px">Telefoon: <b>' + e(o.telefoon) + '</b></div>') : '') +
    (o.knop && /^https:\/\//.test(o.knop.url) ? '<a href="' + e(o.knop.url) + '" style="display:block;text-align:center;background:' + o.kleur + ';color:#ffffff;text-decoration:none;font-size:17px;font-weight:700;padding:14px;border-radius:10px;margin-bottom:18px">' + e(o.knop.tekst) + '</a>' : '') +
    (rijen ? '<table style="border-collapse:collapse;width:100%;margin-bottom:14px">' + rijen + '</table>' : '') + tekst +
    (o.link && /^https:\/\//.test(o.link.url) ? '<p style="margin:4px 0 14px;font-size:14px"><a href="' + e(o.link.url) + '" style="color:' + o.kleur + '">' + e(o.link.tekst) + '</a></p>' : '') +
    '</div>' + (o.voet ? '<div style="padding:14px 24px;font-size:12px;color:#97a1ad">' + e(o.voet) + '</div>' : '') + '</div></div>';
}

/** Vapi-tegoed op of abonnement bevroren? Dan neemt geen enkele telefoniste meer op: meteen alarm (hooguit 1x per uur). */
function vapiAlarm(klant, reden) {
  if (!/^call\.start\.error-subscription|insufficient-credits|wallet/.test(reden)) return false;
  try {
    logFout(klant && klant.KLANT_ID, 'vapi-tegoed', reden, '');
    const c = CacheService.getScriptCache();
    if (c.get('alarm:vapi')) return true;
    c.put('alarm:vapi', '1', 3600);
    if (geldigeEmail(BEHEER.BEHEERDER_EMAIL)) MailApp.sendEmail(BEHEER.BEHEERDER_EMAIL, '🚨 Vapi-tegoed op: telefonistes nemen NIET op',
      'Een gesprek kon niet starten (' + reden + ').\n\nDit betekent meestal dat je Vapi-tegoed op is. Zolang dat zo is, neemt geen enkele telefoniste op.\n\n' +
      'Zo los je het op (2 minuten):\n1. Ga naar dashboard.vapi.ai\n2. Billing → tegoed toevoegen\n3. Zet auto-reload aan, dan gebeurt dit nooit meer.');
  } catch (err) { /* alarm mag nooit de verwerking stoppen */ }
  return true;
}

function logFout(klantId, soort, melding, details) {
  try {
    blad(TAB.FOUTEN, KOP_FOUTEN).appendRow([new Date(), klantId || '', soort, tekstCel(melding), tekstCel(String(details || '').slice(0, 5000))]);
    const c = CacheService.getScriptCache();
    const k = 'fout:' + klantId + ':' + soort;
    if (!c.get(k) && geldigeEmail(BEHEER.BEHEERDER_EMAIL)) {
      c.put(k, '1', 600);
      MailApp.sendEmail(BEHEER.BEHEERDER_EMAIL, '[Telefoniste FOUT] ' + (klantId || '?') + ' - ' + soort, melding + '\n\n' + String(details || '').slice(0, 2000));
    }
  } catch (err) { /* loggen mag nooit zelf crashen */ }
}

// ===================== KLANTPROFIEL =====================
function laadKlant(klantId) {
  if (!klantId) return null;
  const c = CacheService.getScriptCache();
  const cached = c.get('klant:' + klantId);
  if (cached) return JSON.parse(cached);
  const rijen = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(TAB.KLANTEN).getDataRange().getValues();
  const kop = rijen[0].map(function (h) { return String(h).trim(); });
  for (let i = 1; i < rijen.length; i++) {
    const r = {};
    kop.forEach(function (h, j) { r[h] = rijen[i][j]; });
    if (String(r.KLANT_ID).trim() !== klantId) continue;
    const k = {
      KLANT_ID: klantId,
      KLANT_NAAM: String(r.KLANT_NAAM || '').trim() || 'het bedrijf',
      KLANT_NAAM_KORT: String(r.KLANT_NAAM_KORT || r.KLANT_NAAM || klantId).trim(),
      SLEUTEL: String(r.SLEUTEL || '').trim(),
      AGENDA_ID: String(r.AGENDA_ID || '').trim(),
      NOTIFICATIE_DOEL: String(r.NOTIFICATIE_DOEL || '').trim(),
      SPOED_TREFWOORDEN: String(r.SPOED_TREFWOORDEN || '').trim(),
      WERKTIJDEN: String(r.WERKTIJDEN || 'ma-vr 08:00-17:00').trim(),
      AFSPRAAK_DUUR_MIN: Math.max(15, Math.min(480, Number(r.AFSPRAAK_DUUR_MIN) || 60)),
      ACTIEF: isWaar(r.ACTIEF),
      GESTOPT: String(r.STATUS || '').trim() === 'gestopt',
      NUMMER: String(r.NUMMER || '').replace(/^'/, '').trim(),
      AFWEZIG_TOT: r.AFWEZIG_TOT instanceof Date ? fmt(r.AFWEZIG_TOT, 'yyyy-MM-dd') : (/^\d{4}-\d{2}-\d{2}$/.test(String(r.AFWEZIG_TOT || '').trim()) ? String(r.AFWEZIG_TOT).trim() : ''),
    };
    c.put('klant:' + klantId, JSON.stringify(k), 300);
    return k;
  }
  return null;
}

// ===================== HULPFUNCTIES =====================
function haalToolCalls(msg) {
  if (!msg) return [];
  const lijst = msg.toolCallList || (msg.toolWithToolCallList || []).map(function (t) { return t.toolCall; }) || [];
  return lijst.filter(Boolean).map(function (tc) {
    const f = tc.function || {};
    let args = f.arguments !== undefined ? f.arguments : tc.arguments;
    if (typeof args === 'string') { try { args = JSON.parse(args); } catch (e) { args = {}; } }
    return { id: String(tc.id || ''), naam: String(f.name || tc.name || ''), args: args || {} };
  });
}

function toolAntwoord(items) { return { results: items.map(function (i) { return { toolCallId: i.id, result: i.tekst }; }) }; }

function normaliseerTelefoon(v) {
  if (v === null || v === undefined) return '';
  let s = String(v).trim();
  if (!s) return '';
  s = s.replace(/[^\d+]/g, '');
  if (s.indexOf('00') === 0) s = '+' + s.slice(2);
  if (/^\+310\d{9}$/.test(s)) s = '+31' + s.slice(4); // "+31 (0)6 ..." of "0031 06 ..."
  if (/^0\d{9}$/.test(s)) s = '+31' + s.slice(1);
  if (/^\+31\d{9}$/.test(s)) return s;
  if (/^\+(?!31)[1-9]\d{7,14}$/.test(s)) return s;
  return '';
}

function parseStart(v) {
  const s = String(v || '').trim().replace(' ', 'T').slice(0, 16);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(s)) return null;
  const d = parseLokaal(s.slice(0, 10), s.slice(11));
  if (!d || fmt(d, "yyyy-MM-dd'T'HH:mm") !== s) return null; // vangt 31 februari en 25:00
  return d;
}

function parseLokaal(dag, hhmm) {
  try { return Utilities.parseDate(dag + ' ' + hhmm, BEHEER.TZ, 'yyyy-MM-dd HH:mm'); } catch (e) { return null; }
}

function geldigeDatum(v) {
  const s = String(v || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return datumUitWoorden(s);
  const d = parseLokaal(s, '12:00');
  return d && fmt(d, 'yyyy-MM-dd') === s ? s : '';
}

/** "dinsdag", "morgen", "volgende week donderdag" -> JJJJ-MM-DD. Zo hoeft de AI zelf nooit te rekenen. */
function datumUitWoorden(s) {
  const t = String(s || '').toLowerCase();
  if (!t) return '';
  const nu = fmt(new Date(), 'yyyy-MM-dd');
  const plus = function (n) { let d = nu; for (let i = 0; i < n; i++) d = volgendeDag(d); return d; };
  const vandaagNr = Number(fmt(parseLokaal(nu, '12:00'), 'u'));
  const volgendeWeek = /(volgende|komende) week/.test(t);
  const naarMaandag = 8 - vandaagNr; // dagen tot maandag volgende week
  for (let w = 1; w <= 7; w++) {
    if (t.indexOf(DAGNAMEN[w]) >= 0) return plus(volgendeWeek ? naarMaandag + w - 1 : ((w - vandaagNr + 7) % 7 || 7));
  }
  if (t.indexOf('overmorgen') >= 0) return plus(2);
  if (t.indexOf('morgen') >= 0) return plus(1);
  if (t.indexOf('vandaag') >= 0) return nu;
  if (volgendeWeek) return plus(naarMaandag);
  return '';
}

function volgendeDag(dag) { return fmt(new Date(parseLokaal(dag, '12:00').getTime() + 86400000), 'yyyy-MM-dd'); }
function fmt(d, p) { return Utilities.formatDate(d, BEHEER.TZ, p); }
function pad(n) { return ('0' + n).slice(-2); }

function uitspreken(d, metVandaag) {
  if (metVandaag) {
    const dag = fmt(d, 'yyyy-MM-dd'), nu = fmt(new Date(), 'yyyy-MM-dd');
    const woord = dag === nu ? 'vandaag' : dag === volgendeDag(nu) ? 'morgen' : '';
    if (woord) return woord + ', ' + uitspreken(d);
  }
  return DAGNAMEN[Number(fmt(d, 'u'))] + ' ' + Number(fmt(d, 'd')) + ' ' + MAANDEN[Number(fmt(d, 'M')) - 1] + ' om ' + fmt(d, 'HH:mm');
}

function spoedWoord(klant, tekst) {
  const t = String(tekst || '').toLowerCase();
  return String(klant.SPOED_TREFWOORDEN || '').split(',').map(function (w) { return w.trim().toLowerCase(); })
    .filter(Boolean).some(function (w) { return t.indexOf(w) >= 0; });
}

function isWaar(v) { return v === true || /^(true|ja|j|yes|1|x)$/i.test(String(v === undefined || v === null ? '' : v).trim()); }
function geldigeEmail(s) { return /^[^\s@{}]+@[^\s@{}]+\.[^\s@{}]+$/.test(String(s || '')); }
function vul(doel, bron) { if (bron && typeof bron === 'object') Object.keys(bron).forEach(function (k) { const v = bron[k]; if (v !== null && v !== undefined && v !== '' && doel[k] === undefined) doel[k] = v; }); }
function schoon(v, max) { return (v === null || v === undefined) ? '' : String(v).replace(/\s+/g, ' ').trim().slice(0, max); }
function tekstCel(v) { const s = String(v === undefined || v === null ? '' : v); return /^[=+\-@]/.test(s) ? "'" + s : s; }
function json(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

function blad(naam, kop) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(naam);
  if (!sh) sh = ss.insertSheet(naam);
  if (sh.getLastRow() === 0) { sh.appendRow(kop); sh.setFrozenRows(1); }
  return sh;
}

// ===================== ZELF BIJWERKEN =====================
// De nieuwste code staat op GitHub (map kern/). Elke 10 minuten kijkt het script of er een nieuwe versie is.
// Zo ja: alle bestanden vervangen, nieuwe versie maken en de web-app daarop zetten. Nooit meer plakken.
// Eenmalig nodig: Apps Script API aan (script.google.com/home/usersettings) en één keer updaterInstalleren uitvoeren.
const UPDATE = {
  BRON: 'https://raw.githubusercontent.com/Vaklijn/vaklijn.github.io/main/kern/',
  DEPLOYMENT_ID: 'AKfycbzlcJxCIQhaDJ-H_zvURLFWvDq9QqcTEqa3FUvgFOMkcCqAoXLt_dcNhkcrsWJ36FnWjg',
  API: 'https://script.googleapis.com/v1/projects/',
};

function updaterInstalleren() {
  ScriptApp.getProjectTriggers().filter(function (t) { return t.getHandlerFunction() === 'updaterCheck'; })
    .forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('updaterCheck').timeBased().everyMinutes(10).create();
  const r = updaterCheck(true);
  Logger.log(r);
  return r;
}

/** Menu: 🔄 Code bijwerken. */
function updaterNu() {
  const r = updaterCheck(true);
  try { SpreadsheetApp.getUi().alert(r); } catch (e) { Logger.log(r); }
  return r;
}

function updaterCheck(forceer) {
  try { PropertiesService.getScriptProperties().setProperty('UPDATER_HARTSLAG', new Date().toISOString()); } catch (err) { /* niet erg */ }
  // Nieuwe tegoed-check nog nooit gedraaid? Dan meteen (niet wachten op de uurronde). Daarna doet de uurronde het.
  try { if (!PropertiesService.getScriptProperties().getProperty('VAPI_TEGOED_STAAT') && typeof vapiTegoedCheck === 'function') vapiTegoedCheck(); } catch (err) { /* uurronde probeert het opnieuw */ }
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return 'Er loopt al een update.';
  try {
    const props = PropertiesService.getScriptProperties();
    const man = JSON.parse(updaterHaal('versie.json'));
    if (!man || !man.versie || !Array.isArray(man.bestanden) || !man.bestanden.length) throw new Error('versie.json klopt niet');
    if (forceer !== true && man.versie === props.getProperty('CODE_VERSIE')) return 'Al de nieuwste versie (' + man.versie + ').';
    if (forceer !== true && man.versie === props.getProperty('AFGEKEURD')) return 'Versie ' + man.versie + ' is afgekeurd door de rooktest; wacht op een nieuwe.';
    const files = man.bestanden.map(function (b) {
      const bron = updaterHaal(b.pad);
      if (bron.length < 20) throw new Error('Bestand leeg: ' + b.pad);
      return { name: b.naam, type: b.type, source: bron };
    });
    const namen = files.map(function (f) { return f.name; });
    if (namen.indexOf('appsscript') < 0 || namen.indexOf('Code') < 0) throw new Error('appsscript of Code ontbreekt in versie.json');
    const id = ScriptApp.getScriptId();
    updaterApi('put', id + '/content', { files: files });
    const v = updaterApi('post', id + '/versions', { description: 'auto ' + man.versie });
    updaterApi('put', id + '/deployments/' + UPDATE.DEPLOYMENT_ID,
      { deploymentConfig: { versionNumber: v.versionNumber, manifestFileName: 'appsscript', description: 'auto ' + man.versie } });
    // Rooktest: werkt de nieuwe versie echt? Zo niet, meteen terug naar de vorige, zodat de telefonistes blijven werken.
    const fout = rookTest();
    props.setProperty('ROOK', fout ? 'fout ' + man.versie + ': ' + fout.slice(0, 120) : 'ok ' + man.versie);
    if (fout) {
      const vorige = Number(props.getProperty('GOEDE_VERSIE_NR') || 0);
      let terug = false;
      if (vorige) {
        try { updaterApi('put', id + '/deployments/' + UPDATE.DEPLOYMENT_ID, { deploymentConfig: { versionNumber: vorige, manifestFileName: 'appsscript', description: 'terug na rooktest ' + man.versie } }); terug = true; }
        catch (e) { /* hieronder gemeld */ }
      }
      props.setProperty('AFGEKEURD', man.versie);
      if (!terug) props.setProperty('CODE_VERSIE', man.versie); // er is geen vorige om naar terug te gaan: de nieuwe draait dus echt
      if (geldigeEmail(BEHEER.BEHEERDER_EMAIL)) MailApp.sendEmail(BEHEER.BEHEERDER_EMAIL, terug ? '🛟 Update teruggedraaid: telefonistes werken gewoon' : '🚨 Update faalt de rooktest',
        'Nieuwe code ' + man.versie + ' werkte niet goed: ' + fout + '\n\n' + (terug ? 'De vorige versie staat weer aan. Bellers merken niks.' : 'Terugzetten lukte niet. Kijk meteen op script.google.com (Implementaties beheren).'));
      return 'Rooktest mislukt (' + fout + '), ' + (terug ? 'vorige versie ' + vorige + ' teruggezet.' : 'terugzetten lukte niet.');
    }
    props.setProperty('CODE_VERSIE', man.versie);
    props.setProperty('GOEDE_VERSIE_NR', String(v.versionNumber));
    try { versieAlarm(id, v.versionNumber); } catch (e) { /* alleen een waarschuwing */ }
    return 'Bijgewerkt naar versie ' + man.versie + ' (Apps Script versie ' + v.versionNumber + ').';
  } catch (err) {
    const m = String(err && err.message || err);
    const k = 'updatefout:' + m.slice(0, 60);
    const c = CacheService.getScriptCache();
    if (!c.get(k)) { c.put(k, '1', 21600); logFout('', 'updater', m, ''); } // hooguit 1 mail per 6 uur per fout
    return 'Bijwerken mislukt: ' + m;
  } finally {
    lock.releaseLock();
  }
}

/**
 * Test de web-app van buitenaf, precies zoals Vapi hem aanroept. Geeft '' als alles werkt, anders de reden.
 * Doet een gewone opvraag en een echte tool-aanroep (adrescontrole met een foute postcode: geen mail, geen kosten).
 */
/**
 * Kostenrem: elk gesprek kost Vapi-tegoed. Belt één nummer heel vaak (robot, grap) of krijgt één klant
 * ineens extreem veel gesprekken, dan krijg jij 1 mail. De gesprekken zelf gaan gewoon door.
 */
const REM = { NUMMER: 6, KLANT: 40 }; // per dag
function belRem(klant, nummer) {
  const id = String(klant.KLANT_ID || '');
  if (!id || id === 'TEST' || !geldigeEmail(BEHEER.BEHEERDER_EMAIL)) return '';
  const c = CacheService.getScriptCache(), dag = fmt(new Date(), 'yyyyMMdd');
  const tel = function (k) { const n = (Number(c.get(k)) || 0) + 1; c.put(k, String(n), 21600); return n; };
  const naam = klant.KLANT_NAAM_KORT || klant.KLANT_NAAM || id;
  const meld = function (sl, onderwerp, regels) {
    if (c.get(sl)) return ''; c.put(sl, '1', 21600);
    MailApp.sendEmail(BEHEER.BEHEERDER_EMAIL, onderwerp, regels.concat(['', 'Elk gesprek kost Vapi-tegoed. De telefoniste blijft gewoon opnemen.']).join('\n'));
    return onderwerp;
  };
  const perKlant = tel('rem:k:' + id + ':' + dag);
  if (perKlant >= REM.KLANT) return meld('rem:km:' + id + ':' + dag, '⚠️ Heel veel gesprekken bij ' + naam,
    [naam + ' heeft vandaag al ' + perKlant + ' gesprekken gehad. Dat is veel meer dan normaal.',
      'Kijk in de kantoor-app of het echte klanten zijn. Zo niet: bel de vakman even.']);
  if (!nummer) return '';
  const perNr = tel('rem:n:' + id + ':' + nummer + ':' + dag);
  if (perNr >= REM.NUMMER) return meld('rem:nm:' + id + ':' + nummer + ':' + dag, '⚠️ Eén nummer belt heel vaak naar ' + naam,
    ['Het nummer ' + nummer + ' belde vandaag al ' + perNr + ' keer naar ' + naam + '.',
      'Misschien een robot of een grap. Of iemand die echt dringend hulp nodig heeft: kijk even in de meldingen.']);
  return '';
}

/**
 * Elke dag een nep-telefoontje als zelftest (kost niets bij Vapi: alleen ons eigen adres-hulpje).
 * Mislukt? Dan krijg jij een mail. Na de eerste mail niet elke dag opnieuw: pas weer als het tussendoor goed ging.
 */
function zelfTestDag(nu) {
  const props = PropertiesService.getScriptProperties(), dag = fmt(nu || new Date(), 'yyyy-MM-dd');
  const fout = rookTest(), vorige = props.getProperty('ZELFTEST') || '';
  props.setProperty('ZELFTEST', (fout ? 'fout ' : 'ok ') + dag);
  if (fout && vorige.indexOf('fout') !== 0 && geldigeEmail(BEHEER.BEHEERDER_EMAIL))
    MailApp.sendEmail(BEHEER.BEHEERDER_EMAIL, '🚨 Zelftest mislukt: de telefoniste werkt misschien niet',
      ['De dagelijkse zelftest belde het systeem na, maar kreeg geen goed antwoord.', 'Wat er misging: ' + fout, '',
        'Wat je kunt doen: open de spreadsheet → 📞 Telefoniste → kijk in het tabblad Fouten.', 'Morgen test het systeem zichzelf opnieuw.'].join('\n'));
  return fout;
}

function rookTest() {
  const url = 'https://script.google.com/macros/s/' + UPDATE.DEPLOYMENT_ID + '/exec';
  let reden = '';
  for (let poging = 0; poging < 3; poging++) {
    Utilities.sleep(poging ? 8000 : 4000);
    try {
      const g = UrlFetchApp.fetch(url + '?rook=' + Date.now(), { muteHttpExceptions: true, followRedirects: true });
      let gj = null; try { gj = JSON.parse(g.getContentText()); } catch (e) { gj = null; }
      if (g.getResponseCode() !== 200 || !gj || gj.ok !== true) { reden = 'web-app antwoordt niet goed (code ' + g.getResponseCode() + ')'; continue; }
      const t = laadKlant('TEST');
      if (!t || !t.ACTIEF || !t.SLEUTEL) return '';
      const body = { message: { type: 'tool-calls', toolCallList: [{ id: 'rook', type: 'function', function: { name: 'check_adres', arguments: { postcode: '12', huisnummer: '1' } } }] } };
      const r = UrlFetchApp.fetch(url + '?klant=TEST&key=' + encodeURIComponent(t.SLEUTEL), { method: 'post', contentType: 'application/json', payload: JSON.stringify(body), muteHttpExceptions: true, followRedirects: true });
      let rj = null; try { rj = JSON.parse(r.getContentText()); } catch (e) { rj = null; }
      const res = rj && rj.results && rj.results[0];
      if (res && res.toolCallId === 'rook' && /postcode/i.test(String(res.result))) return '';
      reden = 'tool-aanroep gaf geen goed antwoord: ' + String(r.getContentText()).slice(0, 120);
    } catch (err) { reden = String(err && err.message || err).slice(0, 150); }
  }
  return reden;
}

/**
 * Google staat maar 200 versies per project toe en heeft geen knop in de API om oude te wissen.
 * Bij 170 of meer krijg je 1 keer per dag een mail met precies wat je moet klikken, anders stoppen de updates.
 */
const VERSIE_UITLEG = ['Google bewaart maximaal 200 oude versies van je code. Daarna stoppen de automatische updates.',
  'Zo maak je ruimte (1 minuut):', '1. Open script.google.com en klik op je project.', '2. Klik links op het klokje (Projectgeschiedenis).',
  '3. Klik op "Versies bulksgewijs verwijderen", vink alle oude versies aan (niet de bovenste) en bevestig.'];
function versieAlarm(id, nummer) {
  if (!(Number(nummer) >= 170)) return 0;
  let aantal = 0, token = '', paginas = 0;
  do {
    const r = updaterApi('get', id + '/versions?pageSize=50' + (token ? '&pageToken=' + encodeURIComponent(token) : ''));
    aantal += (r.versions || []).length;
    token = r.nextPageToken || '';
  } while (token && paginas++ < 10);
  const sl = 'versiealarm:' + Utilities.formatDate(new Date(), 'Europe/Amsterdam', 'yyyy-MM-dd');
  const p = PropertiesService.getScriptProperties();
  if (aantal >= 170 && !p.getProperty(sl)) {
    p.setProperty(sl, '1');
    if (geldigeEmail(BEHEER.BEHEERDER_EMAIL)) MailApp.sendEmail(BEHEER.BEHEERDER_EMAIL, '🧹 Ruim oude versies op (' + aantal + ' van 200)', VERSIE_UITLEG.join('\n'));
  }
  return aantal;
}

function updaterHaal(pad) {
  const r = UrlFetchApp.fetch(UPDATE.BRON + pad + '?t=' + Date.now(), { muteHttpExceptions: true, followRedirects: true });
  if (r.getResponseCode() !== 200) throw new Error('GitHub gaf ' + r.getResponseCode() + ' voor ' + pad);
  return r.getContentText('UTF-8');
}

function updaterApi(methode, pad, body) {
  const r = UrlFetchApp.fetch(UPDATE.API + pad, {
    method: methode, contentType: 'application/json', payload: JSON.stringify(body), muteHttpExceptions: true,
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() },
  });
  const code = r.getResponseCode(), tekst = r.getContentText();
  if (code >= 300) {
    if (/has not been used|disabled|PERMISSION_DENIED/i.test(tekst)) throw new Error('Apps Script API weigert (' + code + '). Staat de API aan op script.google.com/home/usersettings en staat stuk 3 (appsscript.json) erin? Google zegt: ' + tekst.replace(/\s+/g, ' ').slice(0, 250));
    if (/version/i.test(tekst) && /(limit|maximum|exceed|200)/i.test(tekst)) throw new Error('Te veel oude versies (max 200). ' + VERSIE_UITLEG.slice(1).join(' '));
    throw new Error('Apps Script API ' + code + ': ' + tekst.slice(0, 300));
  }
  return JSON.parse(tekst || '{}');
}
