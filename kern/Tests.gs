/**
 * INSTALLATIE + TESTS  (zonder te bellen)
 *
 * installeer()  -> maakt de tabbladen, een aparte testagenda en 2 testklanten (TEST, TEST_KAPOT).
 * testAlles()   -> draait 27 scenario's tegen de echte Google-diensten, schrijft de uitkomst naar
 *                  tabblad "Testresultaten" en ruimt de test-afspraken daarna op.
 *                  Je krijgt een paar testmails op je eigen adres: dat hoort zo.
 */

function installeer() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const kop = ['KLANT_ID', 'KLANT_NAAM', 'KLANT_NAAM_KORT', 'SLEUTEL', 'AGENDA_ID', 'NOTIFICATIE_DOEL', 'SPOED_TREFWOORDEN', 'WERKTIJDEN', 'AFSPRAAK_DUUR_MIN', 'ACTIEF'];
  let sh = ss.getSheetByName(TAB.KLANTEN);
  if (!sh) sh = ss.insertSheet(TAB.KLANTEN);
  if (sh.getLastRow() === 0) { sh.appendRow(kop); sh.setFrozenRows(1); }
  blad(TAB.MELDINGEN, KOP_MELDINGEN); blad(TAB.AFSPRAKEN, KOP_AFSPRAKEN); blad(TAB.FOUTEN, KOP_FOUTEN);

  const rijen = sh.getDataRange().getValues();
  const heeft = function (id) { return rijen.some(function (r) { return r[0] === id; }); };
  const mij = Session.getActiveUser().getEmail();
  if (!heeft('TEST')) {
    const cal = CalendarApp.createCalendar('Telefoniste TEST (mag weg)');
    sh.appendRow(['TEST', 'Testbedrijf Installaties', 'Testbedrijf', nieuweSleutel(), cal.getId(), mij,
      'gaslucht,gas ruik,lekkage plafond,water stroomt,geen verwarming', 'ma-vr 08:00-17:00; za 09:00-13:00', 60, 'ja']);
  }
  if (!heeft('TEST_KAPOT')) {
    sh.appendRow(['TEST_KAPOT', 'Kapotte Agenda BV', 'KapotTest', nieuweSleutel(), 'bestaat-niet@group.calendar.google.com', mij, '', 'ma-zo 00:00-23:59', 60, 'ja']);
  }
  CacheService.getScriptCache().removeAll(['klant:TEST', 'klant:TEST_KAPOT']);
  return 'Installatie klaar';
}

function nieuweSleutel() { return Utilities.getUuid().replace(/-/g, ''); }

function testAlles() {
  CacheService.getScriptCache().removeAll(['klant:TEST', 'klant:TEST_KAPOT']);
  const K = laadKlant('TEST'), KK = laadKlant('TEST_KAPOT');
  if (!K || !KK) throw new Error('Draai eerst installeer()');
  const r = [];
  const t = function (naam, ok, detail) { r.push([naam, ok ? 'GOED' : 'FOUT', String(detail).slice(0, 300)]); };
  const tool = function (klant, sleutel, naam, args, call) {
    const res = verwerkVerzoek(klant, sleutel, { message: { type: 'tool-calls', call: call || { id: 'test-call-1' },
      toolCallList: [{ id: 'tc1', type: 'function', function: { name: naam, arguments: args } }] } });
    return (res.results && res.results[0] && res.results[0].result) || JSON.stringify(res);
  };
  const eind = function (klant, sleutel, msg) { return verwerkVerzoek(klant, sleutel, { message: msg }); };
  const startUit = function (s) { const m = /start=([0-9T:\-]+)/.exec(s); return m ? m[1] : ''; };
  const run = 'run-' + Date.now();
  const rijen = function (tab) { return blad(tab, []).getLastRow(); };

  // --- zoek_tijden
  const z = tool('TEST', K.SLEUTEL, 'zoek_tijden', {});
  const slot = startUit(z);
  t('01 zoek_tijden geeft vrije tijden', !!slot, z);
  const zo = tool('TEST', K.SLEUTEL, 'zoek_tijden', { dagdeel: 'middag' });
  t('02 dagdeel middag geeft alleen tijden vanaf 12:00', /T1[2-6]:/.test(startUit(zo)), zo);

  // --- maak_afspraak
  const goed = { start: slot, naam: 'Jan Test', telefoon: '06-12345678', adres: 'Teststraat 1, 6041 AA Roermond', probleem: 'Lekkende kraan' };
  const a1 = tool('TEST', K.SLEUTEL, 'maak_afspraak', goed, { id: run + '-a' });
  t('03 geldige afspraak wordt ingepland', /ingepland/.test(a1), a1);
  const a2 = tool('TEST', K.SLEUTEL, 'maak_afspraak', goed, { id: run + '-a' });
  t('04 zelfde gesprek opnieuw: geen dubbele afspraak', /al vast/.test(a2), a2);
  const a3 = tool('TEST', K.SLEUTEL, 'maak_afspraak', goed, { id: run + '-b' });
  t('05 bezet tijdstip: alternatieven', /al bezet/.test(a3) && /start=/.test(a3), a3);
  const a4 = tool('TEST', K.SLEUTEL, 'maak_afspraak', Object.assign({}, goed, { start: '2020-01-06T10:00' }), { id: run + '-c' });
  t('06 datum in het verleden geweigerd', /kan niet/.test(a4), a4);
  const a5 = tool('TEST', K.SLEUTEL, 'maak_afspraak', Object.assign({}, goed, { start: 'morgen ochtend' }), { id: run + '-d' });
  t('07 onduidelijke datum: eerst zoek_tijden', /onduidelijk/.test(a5), a5);
  const a6 = tool('TEST', K.SLEUTEL, 'maak_afspraak', Object.assign({}, goed, { start: '2031-02-31T10:00' }), { id: run + '-e' });
  t('08 niet-bestaande datum (31 feb) geweigerd', /onduidelijk/.test(a6), a6);
  const avond = werkdagOver(K, 3) + 'T22:00';
  const a7 = tool('TEST', K.SLEUTEL, 'maak_afspraak', Object.assign({}, goed, { start: avond }), { id: run + '-f' });
  t('09 buiten werktijd geweigerd', /buiten de werktijden/.test(a7), a7);
  const a8 = tool('TEST', K.SLEUTEL, 'maak_afspraak', Object.assign({}, goed, { telefoon: '' }), { id: run + '-g' });
  t('10 geen telefoon en geen nummerherkenning: vraagt nummer', /telefoonnummer/.test(a8), a8);
  const a9 = tool('TEST', K.SLEUTEL, 'maak_afspraak', Object.assign({}, goed, { telefoon: '123' }), { id: run + '-h' });
  t('11 ongeldig nummer: vraagt opnieuw', /lijkt niet te kloppen/.test(a9), a9);
  const a10 = tool('TEST', K.SLEUTEL, 'maak_afspraak', { start: slot }, { id: run + '-i' });
  t('12 lege velden: vraagt naam, adres, probleem', /naam/.test(a10) && /adres/.test(a10) && /probleem/.test(a10), a10);
  const slot2 = startUit(a3);
  const a11 = verwerkVerzoek('TEST', K.SLEUTEL, { message: { type: 'tool-calls', call: { id: run + '-j', customer: { number: '+31687654321' } },
    toolCallList: [{ id: 'tc9', function: { name: 'maak_afspraak', arguments: JSON.stringify(Object.assign({}, goed, { start: slot2, telefoon: '' })) } }] } });
  const a11t = a11.results[0].result;
  t('13 nummerherkenning + arguments als tekst: ingepland', /ingepland/.test(a11t) && a11.results[0].toolCallId === 'tc9', a11t);

  // --- toegang en rommel
  t('14 verkeerde sleutel: veilige zin', /terugbelt/.test(tool('TEST', 'fout', 'zoek_tijden', {})), 'ok');
  t('15 onbekende klant: veilige zin', /terugbelt/.test(tool('BESTAATNIET', 'x', 'zoek_tijden', {})), 'ok');
  t('16 onbekende tool: veilige zin', /terugbelt/.test(tool('TEST', K.SLEUTEL, 'iets_anders', {})), 'ok');
  let crash = '';
  try { verwerkVerzoek('TEST', K.SLEUTEL, null); verwerkVerzoek('TEST', K.SLEUTEL, { message: {} }); verwerkVerzoek('', '', 'onzin'); } catch (e) { crash = e.message; }
  t('17 lege of kapotte payload crasht niet', !crash, crash || 'ok');

  // --- kapotte agenda
  const k1 = tool('TEST_KAPOT', KK.SLEUTEL, 'zoek_tijden', {});
  t('18 agenda onbereikbaar bij zoeken: terugbelbelofte', /terugbelt/.test(k1), k1);
  const k2 = tool('TEST_KAPOT', KK.SLEUTEL, 'maak_afspraak', Object.assign({}, goed, { start: werkdagOver(KK, 3) + 'T10:00' }), { id: run + '-k' });
  t('19 agenda onbereikbaar bij afspraak: terugbelbelofte + actiemail', /terugbelt/.test(k2), k2);

  // --- eindrapport
  const m0 = rijen(TAB.MELDINGEN);
  eind('TEST', K.SLEUTEL, { type: 'end-of-call-report', endedReason: 'customer-ended-call', call: { id: run + '-e1' }, customer: { number: '+31611111111' },
    analysis: { summary: 'Beller ruikt gas in de keuken.', structuredData: { naam: 'Piet Spoed', adres: 'Gasweg 2 Roermond', probleem: 'Ik ruik gaslucht', spoed: false } },
    artifact: { transcript: 'AI: Goedemiddag\nUser: Ik ruik gaslucht in de keuken, wat moet ik doen?' } });
  t('20 eindrapport: rij toegevoegd (spoed via trefwoord)', rijen(TAB.MELDINGEN) === m0 + 1, 'rijen ' + m0 + ' -> ' + rijen(TAB.MELDINGEN));
  eind('TEST', K.SLEUTEL, { type: 'end-of-call-report', call: { id: run + '-e1' }, analysis: { summary: 'dubbel' } });
  t('21 dubbel eindrapport wordt overgeslagen', rijen(TAB.MELDINGEN) === m0 + 1, 'rijen ' + rijen(TAB.MELDINGEN));
  eind('TEST', K.SLEUTEL, { type: 'end-of-call-report', endedReason: 'customer-ended-call', call: { id: run + '-e2' }, artifact: { transcript: '' } });
  t('22 leeg gesprek (opgehangen): wel gelogd, geen crash', rijen(TAB.MELDINGEN) === m0 + 2, 'rijen ' + rijen(TAB.MELDINGEN));

  // --- melding via tool (werkt ook zonder webhook)
  const n1 = tool('TEST', K.SLEUTEL, 'noteer_melding', { naam: 'Fatima Test', telefoon: '0698765432', adres: 'Hamstraat 5 Roermond', probleem: 'gaslucht in keuken', spoed: true, samenvatting: 'Ruikt gas.' }, { id: run + '-n1' });
  t('24 noteer_melding spoed: rij + spoedantwoord', /Spoedmelding/.test(n1) && rijen(TAB.MELDINGEN) === m0 + 3, n1);
  tool('TEST', K.SLEUTEL, 'noteer_melding', { naam: 'Fatima Test', spoed: true }, { id: run + '-n1' });
  t('25 noteer_melding dubbel in zelfde gesprek: 1 rij', rijen(TAB.MELDINGEN) === m0 + 3, 'rijen ' + rijen(TAB.MELDINGEN));

  // --- volle dag wordt overgeslagen
  const dagVol = String(slot).slice(0, 10);
  const blok = CalendarApp.getCalendarById(K.AGENDA_ID).createEvent('TEST volle dag', parseLokaal(dagVol, '00:00'), parseLokaal(volgendeDag(dagVol), '00:00'));
  const zv = tool('TEST', K.SLEUTEL, 'zoek_tijden', {});
  t('23 volgeboekte dag wordt overgeslagen', !!startUit(zv) && startUit(zv).slice(0, 10) !== dagVol, zv);

  // --- check_adres (echt Kadaster-adres: Rijksmuseum)
  const ad = tool('TEST', K.SLEUTEL, 'check_adres', { postcode: '1071 xx', huisnummer: '1' });
  t('26 check_adres vindt straat bij postcode', /Museumstraat 1 in Amsterdam/.test(ad), ad);
  const adFout = tool('TEST', K.SLEUTEL, 'check_adres', { postcode: '9999ZZ', huisnummer: '1' });
  t('27 check_adres: onbekende postcode -> nog 1 keer vragen', /bestaat niet|hoort geen/.test(adFout), adFout);
  blok.deleteEvent();

  // --- opruimen testafspraken
  try {
    const cal = CalendarApp.getCalendarById(K.AGENDA_ID);
    const nu = new Date();
    cal.getEvents(new Date(nu.getTime() - 86400000), new Date(nu.getTime() + 30 * 86400000)).forEach(function (ev) { ev.deleteEvent(); });
  } catch (e) { /* testagenda mag ook leeg blijven */ }

  const sh = blad('Testresultaten', ['Test', 'Uitkomst', 'Detail']);
  sh.appendRow(['--- ' + new Date() + ' ---', '', '']);
  r.forEach(function (x) { sh.appendRow(x); });
  const fout = r.filter(function (x) { return x[1] !== 'GOED'; });
  const samen = (r.length - fout.length) + '/' + r.length + ' GOED' + (fout.length ? ' — FOUT: ' + fout.map(function (x) { return x[0]; }).join(', ') : '');
  Logger.log(samen);
  return { samenvatting: samen, resultaten: r };
}

/** Eerste werkdag (volgens WERKTIJDEN) minstens n dagen vooruit, als 'yyyy-MM-dd'. */
function werkdagOver(klant, n) {
  let d = fmt(new Date(Date.now() + n * 86400000), 'yyyy-MM-dd');
  for (let i = 0; i < 10 && !openingVoorDag(klant, d).length; i++) d = volgendeDag(d);
  return d;
}
