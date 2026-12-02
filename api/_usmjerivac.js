// Pomoćne funkcije usmjerivača (prosinac 2026.): prepoznavanje imenovanih objekata,
// pitanja izvan teme, sezonski kontekst, filtri po svojstvima, parkiranje i bilježenje
// pitanja bez odgovora. chat.js ih poziva; datoteka s _ nije zasebna API ruta.
import { db } from "./_database.js";
import { scrapedContent } from "./_scraped_content.js";

const norm = s => (s || '').toLowerCase();

// ─── 1. Imenovani objekti (znamenitosti, ustanove kulture, atrakcije) ────────
// Svaki objekt: naziv u bazi, kategorija i uzorak koji ga prepoznaje u pitanju
// (padeži: "Tvrđave", "Muzeja Brodskog Posavlja", "u Galeriji Ružić"...).
const OBJEKTI = [
  { naziv: 'Tvrđava Brod', cat: 'znamenitosti', re: /tvrđav|tvrdjav|tvrdav|fortress|festung/ },
  { naziv: 'Muzej Brodskog Posavlja', cat: 'znamenitosti', re: /muzej[a-z]*\s+brodsk|brodsk[a-z]*\s+posavl|museum of brod|muzejbp/ },
  { naziv: 'Galerija Ružić', cat: 'znamenitosti', re: /ružić|ruzic/ },
  { naziv: 'Galerija umjetnina grada Slavonskog Broda', cat: 'znamenitosti', re: /galerij[a-z]*\s+umjetnin/ },
  { naziv: 'Kazališno-koncertna dvorana Ivana Brlić-Mažuranić (KKD)', cat: 'znamenitosti', re: /\bkkd\b|kazališ|kazalis|koncertn[a-z]*\s+dvoran|theat(?:er|re)|konzerthalle/ },
  { naziv: 'Gradska knjižnica Slavonski Brod', cat: 'znamenitosti', re: /knjižnic|knjiznic|\blibrary\b|bibliothek/ },
  { naziv: 'Franjevački samostan i crkva sv. Trojstva', cat: 'znamenitosti', re: /franjevač|franjevac|samostan|monastery|kloster/ },
  { naziv: 'Kuća Brlićevih — Interpretacijski centar Ivane Brlić-Mažuranić', cat: 'znamenitosti', re: /kuć[a-z]*\s+brlić|kuc[a-z]*\s+brlic|brlićev|brlicev|interpretacijsk|house brli/ },
  { naziv: 'Muzej tambura', cat: 'znamenitosti', re: /tambur/ },
  { naziv: 'Spomen-park Domovinskog rata', cat: 'znamenitosti', re: /spomen[- ]park/ },
  { naziv: 'Kej — šetalište uz Savu', cat: 'znamenitosti', re: /\bkej\b|\bkeju\b|\bkeja\b|šetališt[a-z]*\s+uz\s+savu/ },
  { naziv: 'Rekreacijski centar Poloj', cat: 'priroda', re: /poloj/ },
  { naziv: 'Sportsko-rekreacijska zona Vijuš', cat: 'sport', re: /vijuš|vijus/ },
  { naziv: 'Dilj gora — rekreacija i priroda', cat: 'priroda', re: /dilj/ },
  { naziv: 'Lovački muzej', cat: 'znamenitosti', re: /lovačk[a-z]*\s+muzej|lovack[a-z]*\s+muzej|hunting museum/ },
  { naziv: 'Spomen dom Dragutina Tadijanovića', cat: 'znamenitosti', re: /tadijanovi/ },
];
// Općenito "muzej"/"galerija" bez imena → znamenitosti s glavnim objektima te vrste
const GENERICKI = [
  { re: /\bmuzej|\bmuseum|\bmuseen/, nazivi: ['Muzej Brodskog Posavlja', 'Muzej tambura'] },
  { re: /\bgalerij|\bgallery|\bgalerie/, nazivi: ['Galerija Ružić', 'Galerija umjetnina grada Slavonskog Broda'] },
];

// Nalazi zapis objekta: db.znamenitosti (podaci) + kartica s tzgsb.hr / atrakcija (slika)
function zapisObjekta(naziv) {
  const s = scrapedContent || {};
  const kljuc = norm(naziv).split(/[\s—\-(]+/).filter(w => w.length > 3)[0] || norm(naziv);
  const dbRec = (db.znamenitosti || []).find(z => z.naziv === naziv)
    || (db.znamenitosti || []).find(z => norm(z.naziv).startsWith(kljuc));
  const karta = [...(s.kulturna_bastina || []), ...(s.atrakcije_tz || [])]
    .find(z => z.naziv === naziv || norm(z.naziv).startsWith(kljuc));
  return { dbRec, karta };
}

export function karticaObjekta(naziv, extra = {}) {
  const { dbRec, karta } = zapisObjekta(naziv);
  const o = { ...(karta || {}), ...(dbRec || {}) };
  if (!dbRec && !karta) return null;
  return {
    naziv: o.naziv || naziv, slika: karta?.slika || o.slika || '', adresa: o.adresa || '',
    telefon: o.telefon || '', web: o.web || '', karta: o.karta || '',
    radno_vrijeme: o.radno_vrijeme || '', opis: o.opis || '',
    recenzija: '', ocjena: '', recenzija_izvor: '', recenzija_url: '', ...extra,
  };
}

// Vraća { cat, nazivi[] } ako pitanje imenuje objekt (ili općenito muzej/galeriju), inače null
export function findNamedObject(msgLower) {
  const pogodci = OBJEKTI.filter(o => o.re.test(msgLower));
  if (pogodci.length) {
    // "Muzej Brodskog Posavlja" ne smije dodatno okinuti generički "muzej"
    return { cat: pogodci[0].cat, nazivi: [...new Set(pogodci.map(o => o.naziv))].slice(0, 3), genericki: false };
  }
  const g = GENERICKI.find(x => x.re.test(msgLower));
  if (g) return { cat: 'znamenitosti', nazivi: g.nazivi, genericki: true };
  return null;
}

// Restoran imenovan u pitanju ("Radno vrijeme Oroza") → gastronomija
const COMMON_REST = new Set(['slavonski', 'brod', 'restoran', 'pizzeria', 'caffe', 'bistro', 'konoba', 'savus', 'grozd']);
export function findNamedRestaurant(msgLower) {
  return (scrapedContent?.restorani_tz || []).find(r => {
    const w = norm(r.naziv).split(/[\s\-—/()]+/).filter(x => x.length >= 4 && !COMMON_REST.has(x))[0];
    return w && new RegExp(`(^|[^\\p{L}])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'iu').test(msgLower);
  }) || null;
}

// Pitanje s namjerom usluge (parking, smještaj, hrana, kafić) — ta namjera ima prednost
// pred imenovanim objektom koji je samo lokacija ("parking blizu tvrđave").
export function serviceIntent(msgLower) {
  if (/smješt|smjest|hotel|hostel|pansion|apartman|noćen|nocen|prenoć|accommodation|unterkunft|zimmer/.test(msgLower)) return 'smjestaj';
  if (/parkir|parking|parken|parkplatz/.test(msgLower)) return 'parking';
  if (/\bbar(ovi|ova|u|a|om)?\b|kafić|kafic|kavan|caffe|\bcafe\b|na kavu|na piće|na pice|pivnic|\bpub\b|coffee|kneipe|\bkaffee/.test(msgLower)) return 'gastronomija';
  if (/restoran|ručat|rucat|ručak|rucak|večerat|vecerat|jesti|\bhrana|\bhranu|\bfood\b|\beat\b|dinner|lunch|\bessen\b|restaurant/.test(msgLower)) return 'gastronomija';
  return null;
}

// Nastavno pitanje bez vlastite teme ("a koji rade nedjeljom?") smije naslijediti prethodnu kategoriju
export function isFollowUp(msgLower) {
  const n = msgLower.split(/\s+/).filter(Boolean).length;
  return n <= 6 || /^(a|i|pa|još|jos|and|what about|und|und was)\b/.test(msgLower.trim());
}

// ─── 2. Pitanja izvan teme ─────────────────────────────────────────────────────
const IZVAN_TEME = /svjetsk[a-z]*\s+prvenstv|europsk[a-z]*\s+prvenstv|world cup|weltmeister|olimpijsk|olympi|tko je (pobijedio|osvojio)|who won|wer hat (gewonnen|die)|champions league|liga prvaka|formul[ae] ?1|predsjednik (sad|amerik|rusij|kine)|bitcoin|kriptovalut|dionic|burz|programir|python|javascript|napiši (mi )?(pjesmu|esej|kod|program)|write (me )?(a )?(poem|essay|code|program)|izračunaj|calculate|riješi (jednadžb|zadatak)|matematik|kvantn|horoskop|recept za (?!slavon|kulen|fiš|čobanac)/;
const LOKALNO = /slavonsk|brod|posavin|posavl|sava|savi|savu|tvrđav|korzo|dilj/;
export function isOffTopic(msgLower) {
  return IZVAN_TEME.test(msgLower) && !LOKALNO.test(msgLower);
}
export function offTopicReply(lang) {
  return {
    hr: 'Ja sam turistički informator za Slavonski Brod i okolicu, pa na to pitanje ne mogu odgovoriti. 🙂\n\nRado ću pomoći oko znamenitosti, događanja, smještaja, restorana, parkiranja ili prijevoza u Slavonskom Brodu. Što vas zanima?',
    en: "I'm the tourist guide for Slavonski Brod and its surroundings, so I can't answer that question. 🙂\n\nI'm happy to help with sights, events, accommodation, restaurants, parking or transport in Slavonski Brod. What would you like to know?",
    de: 'Ich bin der Reiseführer für Slavonski Brod und Umgebung und kann diese Frage leider nicht beantworten. 🙂\n\nGerne helfe ich bei Sehenswürdigkeiten, Veranstaltungen, Unterkunft, Restaurants, Parken oder Verkehr in Slavonski Brod. Was möchten Sie wissen?',
  }[lang] || '';
}

// ─── 3. Sezonski kontekst (manifestacije po mjesecima) ─────────────────────────
const MJ = ['siječanj', 'veljača', 'ožujak', 'travanj', 'svibanj', 'lipanj', 'srpanj', 'kolovoz', 'rujan', 'listopad', 'studeni', 'prosinac'];
export function buildSezonaSection(now = new Date()) {
  const m = now.getMonth() + 1;
  const sljedeci = m === 12 ? 1 : m + 1;
  const ev = db.dogadanja || [];
  const fmt = d => `• ${d.naziv} — ${d.datum}${d.lokacija ? ` (${d.lokacija})` : ''}`;
  const sad = ev.filter(d => (d.mjeseci || []).includes(m));
  const uskoro = ev.filter(d => !(d.mjeseci || []).includes(m) && (d.mjeseci || []).includes(sljedeci));
  const kasnije = ev.filter(d => !(d.mjeseci || []).includes(m) && !(d.mjeseci || []).includes(sljedeci));
  const ljeto = m >= 6 && m <= 9;
  return `\n\nSEZONA I MANIFESTACIJE (izračunato iz baze za ${MJ[m - 1]}):`
    + `\nAKTUALNO OVAJ MJESEC:\n${sad.map(fmt).join('\n') || '• (nema upisanih manifestacija)'}`
    + (uskoro.length ? `\nSLJEDEĆI MJESEC (${MJ[sljedeci - 1]}):\n${uskoro.map(fmt).join('\n')}` : '')
    + `\nNIJE AKTUALNO (održava se u drugim mjesecima — NE preporučuj kao aktualno; smiješ spomenuti samo kao „sljedeće godine u <mjesec>”): ${kasnije.map(d => `${d.naziv} (${d.datum})`).join('; ')}`
    + (ljeto ? '' : `\nIZVAN SEZONE KUPANJA (sada nije lipanj–rujan): NE preporučuj kupanje ni plažu na Poloju, otvoreni gradski bazen ni druge ljetne sadržaje na otvorenom kao aktualne. Za obitelji zimi predloži sadržaje u zatvorenom (muzeji, galerije, Kuća Brlić, Muzej tambura) i aktualne manifestacije.`);
}

// Sezonski filtar za gotove predloške: stavka s mjesecima prikazuje se samo u tim mjesecima
export function uSezoni(mjeseci, now = new Date()) {
  return !mjeseci || mjeseci.includes(now.getMonth() + 1);
}

// ─── 4. Filtri po svojstvima (parking, ljubimci, pristupačnost, djeca) ─────────
const SVOJSTVA = [
  { kljuc: 'parking', re: /parkir|parking|parken|parkplatz/, hr: 'parkiralištu', en: 'parking', de: 'Parkplätze' },
  { kljuc: 'ljubimci', re: /ljubim|kućn[a-z]*\s+ljub|\bpas\b|\bpsa\b|\bpse\b|\bpsi\b|\bpsom\b|mačk|mack|\bcats?\b|\bpets?\b|\bdogs?\b|haustier|\bhund/, hr: 'kućnim ljubimcima', en: 'pets', de: 'Haustiere' },
  { kljuc: 'pristupacnost', re: /invalid|pristupačn|pristupacn|kolic|wheelchair|accessib|barrierefrei|rollstuhl/, hr: 'pristupačnosti osobama s invaliditetom', en: 'accessibility', de: 'Barrierefreiheit' },
  { kljuc: 'djeca', re: /djec|dijete|djetet|\bkids?\b|child|kinder|familienfreundlich/, hr: 'prilagođenosti djeci', en: 'facilities for children', de: 'Kinderfreundlichkeit' },
];
export function svojstvoUpit(msgLower, intent) {
  if (intent !== 'smjestaj') return null;
  const sv = SVOJSTVA.find(x => x.re.test(msgLower));
  return sv || null;
}
// Sekcija za model + kartice objekata koji imaju svojstvo
export function buildSvojstvoSection(sv) {
  const S = db.smjestaj?.svojstva || { objekti: {} };
  const hoteli = scrapedContent?.smjestaj_hoteli || [];
  const apt = scrapedContent?.smjestaj_apartmani || [];
  const ukupno = hoteli.length + apt.length;
  const sa = Object.entries(S.objekti).filter(([, v]) => v[sv.kljuc]).map(([k, v]) => ({ k, opis: v[sv.kljuc] }));
  const kartice = sa.map(({ k }) => hoteli.find(h => norm(h.naziv).startsWith(norm(k)))).filter(Boolean);
  const lines = [`\n\nFILTAR PO SVOJSTVU: ${sv.kljuc} (izračunato iz baze; izvor: ${S.izvor})`];
  if (sa.length) {
    lines.push(`Objekti s POTVRĐENIM podatkom (${sa.length}):`);
    sa.forEach(({ k, opis }) => {
      const h = hoteli.find(x => norm(x.naziv).startsWith(norm(k)));
      lines.push(`• ${h?.naziv || k}${h?.adresa ? ` — ${h.adresa}` : ''}${h?.telefon ? ` | ${h.telefon}` : ''}: ${opis}`);
    });
  } else {
    lines.push(`NIJEDAN objekt u bazi nema upisan podatak o ovom svojstvu.`);
  }
  lines.push(`Za ostalih ${ukupno - sa.length} smještajnih objekata u bazi podatak o ovom svojstvu NIJE upisan — reci to iskreno („za ostale objekte nemam podatak o …”), NE nabrajaj ih i ne nagađaj; preporuči da gost provjeri izravno s objektom ili u TIC-u (+385 35 203 696).`);
  return { section: lines.join('\n'), kartice };
}

// ─── 5. Parkiranje (db.parking) ────────────────────────────────────────────────
export function buildParkingSection(blizu) {
  const P = db.parking;
  if (!P) return { section: '', items: [] };
  const L = [`\n\nPARKIRANJE U SLAVONSKOM BRODU — ${P.izvor}. ${P.napomena}`];
  const u = P.upravitelj;
  L.push(`Upravitelj: ${u.naziv}, ${u.adresa} | ured ${u.radno_vrijeme_ureda} | tel. ${u.telefon}, mob. ${u.mobitel} | kvar automata ${u.kvar_automata} | ${u.email} | ${u.web}`);
  L.push(`Plaćanje: ${P.placanje.join('; ')}. Tolerancija: ${P.tolerancija}.`);
  P.zone.forEach(z => L.push(`• ${z.zona}: ${z.cijena_sat}/sat, naplata ${z.naplata}. ${z.namjena}.${z.ulice ? ` Ulice: ${z.ulice.join(', ')}.` : ''}${z.lokacije ? ` Lokacije: ${z.lokacije.map(l => `${l.naziv} (${l.adresa})`).join('; ')}.` : ''} [karta: ${z.karta || z.lokacije?.[0]?.karta || ''}]`));
  P.naplatna_parkiralista.forEach(p => L.push(`• ${p.naziv} — ${p.adresa}: ${p.cijena || 'cijena nije navedena'}; ${p.naplata}${p.napomena ? `; ${p.napomena}` : ''} [karta: ${p.karta}]`));
  L.push(`Besplatna parkirališta:`);
  P.besplatna_parkiralista.forEach(p => L.push(`• ${p.naziv} — ${p.adresa}; ${p.vrijeme}${p.napomena ? `; ${p.napomena}` : ''} [karta: ${p.karta}]`));
  L.push(`Besplatno u zonama: ${P.besplatno_u_zonama}.`);
  L.push(`Povlaštene karte: ${P.povlastene_karte.map(k => `${k.vrsta}: ${k.cijena} (${k.uvjeti})`).join('; ')}.`);
  if (blizu) L.push(`Gost traži parkiranje u blizini: ${blizu}. Tvrđava Brod i Korzo su u I. zoni (Vukovarska ulica, Trg I. B. Mažuranić, Šetalište braće Radić); ured UZGSO je u Vukovarskoj 1 kod Tvrđave.`);
  L.push(`PRAVILA ZA PARKIRANJE: navodi zone, cijene, naplatno vrijeme i parkirališta SAMO iz ovog odjeljka, uz poveznicu na kartu ([Karta](url)). Napomeni da su cijene prema podacima UZGSO-a (Odluka GV, na snazi od 2026.) i da ih treba provjeriti na uzgso.hr/parking-2.`);
  // Kartice: zona I (centar), parking KKD, najbliža besplatna
  const items = [
    { naziv: 'I. zona (centar) — 0,60 €/sat', adresa: 'Korzo, Starčevićeva, Vukovarska, Trg pobjede…', karta: P.zone[1].karta, radno_vrijeme: P.zone[1].naplata },
    { naziv: P.naplatna_parkiralista[0].naziv, adresa: P.naplatna_parkiralista[0].adresa, karta: P.naplatna_parkiralista[0].karta, radno_vrijeme: P.naplatna_parkiralista[0].naplata },
    ...P.besplatna_parkiralista.slice(0, 2).map(p => ({ naziv: `${p.naziv} (besplatno)`, adresa: p.adresa, karta: p.karta, radno_vrijeme: p.vrijeme })),
    { naziv: 'UZGSO — parking informacije', adresa: u.adresa, telefon: u.telefon, web: u.web, karta: u.karta },
  ].map(x => ({ slika: '', telefon: '', web: '', opis: '', recenzija: '', ocjena: '', recenzija_izvor: '', recenzija_url: '', ...x }));
  return { section: L.join('\n'), items };
}

// ─── 6. Pitanja bez odgovora (anonimno) ────────────────────────────────────────
const BEZ_PODATKA = /nemam (taj |tog |točan |tocan |točnog |aktualn[a-z]* |podatak|podatke|informacij|upisan)|nemam podatak|ne raspolažem|nije (upisan|naveden)|nije dostupn[a-z]* u (bazi|mojim)|i don'?t have (that|this|the|any|information|data|details)|i do not have|no information (on|about)|habe (ich )?keine (informationen|angaben|daten)|liegen mir keine/i;
export function isBezPodatka(reply) { return BEZ_PODATKA.test(reply || ''); }

// Briše osobne podatke iz pitanja prije zapisa (e-mail, telefon, dugi brojevi)
export function anonimiziraj(t) {
  return (t || '').replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '[email]')
    .replace(/\+?\d[\d\s/.-]{6,}\d/g, '[broj]').slice(0, 300);
}

export async function zabiljeziBezOdgovora({ pitanje, kategorija, jezik }) {
  const zapis = { datum: new Date().toISOString(), kategorija: kategorija || '', jezik: jezik || '', pitanje: anonimiziraj(pitanje) };
  console.log('[bez-podatka]', JSON.stringify(zapis));
  // Trajni zapis za mjesečni izvoz: Vercel Blob (samo ako je spremište povezano s projektom)
  if (!process.env.BLOB_READ_WRITE_TOKEN) return;
  try {
    const { put } = await import('@vercel/blob');
    const mj = zapis.datum.slice(0, 7);
    await put(`bez-odgovora/${mj}/${zapis.datum.replace(/[:.]/g, '-')}.json`, JSON.stringify(zapis), {
      access: 'private', addRandomSuffix: true, contentType: 'application/json',
    });
  } catch (e) {
    console.error('[bez-podatka] zapis nije spremljen:', e?.message);
  }
}
