import Anthropic from "@anthropic-ai/sdk";
import { db } from "./_database.js";
import { scrapedContent } from "./_scraped_content.js";
import { cjenici } from "./_cjenici.js";
import { hoteliWeb } from "./_hoteli.js";
import {
  findNamedObject, findNamedRestaurant, serviceIntent, isFollowUp, karticaObjekta,
  isOffTopic, offTopicReply, buildSezonaSection, uSezoni, svojstvoUpit, buildSvojstvoSection,
  buildParkingSection, isBezPodatka,
} from "./_usmjerivac.js";
import { pratiPitanje } from "./_analitika.js";

const anthropic = new Anthropic({
  apiKey: process.env.ANTHROPIC_API_KEY?.trim()
});

// ===== DOPUNSKE SLIKE za atrakcije/sport (nije u scrapedContent) =====
const ATRAKCIJE_SLIKE = {
  'Sportsko-rekreacijska zona Vijuš':  'https://www.tzgsb.hr/static/images/srz_vijus.png',
  'Rekreacijski centar Poloj':         'https://www.tzgsb.hr/static/images/poloj170x120-2.jpg',
  'Dilj gora — rekreacija i priroda':  'https://www.tzgsb.hr/static/images/obronci_dilj_gore_170.png',
  'Lov u Brodsko-posavskoj županiji':  'https://www.tzgsb.hr/static/images/lov170-1.jpg',
  'Ribolov na rijeci Savi':            'https://www.tzgsb.hr/static/images/ribic170-2.jpg',
  'Posavska biciklistička ruta':       'https://www.tzgsb.hr/static/images/brodici_1.png',
};

// ===== RECENZIJE — prikupljene s Google Maps, TripAdvisor i Booking.com =====
const RECENZIJE = {
  // Restorani
  'Eden':          { tekst: '"Nevjerojatna hrana, ugodna atmosfera i izvrsna usluga. Brza priprema jela po pristupačnim cijenama."', ocjena: '4.6', izvor: 'TripAdvisor', url: 'https://www.tripadvisor.com/Restaurant_Review-g303835-d6611503-Reviews-Krcma_Eden-Slavonski_Brod_Brod_Posavina_County_Slavonia.html' },
  'Grozd':         { tekst: '"Pravi dragulj Slavonskog Broda! Obilna domaća hrana, jednostavno servirana od izvrsnog osoblja."', ocjena: '4.6', izvor: 'TripAdvisor', url: 'https://www.tripadvisor.com/Restaurant_Review-g303835-d10535237-Reviews-Restoran_Grozd-Slavonski_Brod_Brod_Posavina_County_Slavonia.html' },
  'Oroz':          { tekst: '"Posjetili smo dva puta i apsolutno preporučujemo — ukusna hrana, ljubazno osoblje, lijepi interijer."', ocjena: '4.4', izvor: 'TripAdvisor', url: 'https://www.tripadvisor.com/Restaurant_Review-g303835-d21036528-Reviews-Restoran_Oroz-Slavonski_Brod_Brod_Posavina_County_Slavonia.html' },
  'Onyx':          { tekst: '"Ugodan ambijent, preljubazno osoblje i fantastičan okus hrane — definitivno preporuka!"', ocjena: '4.1', izvor: 'Google', url: 'https://www.google.com/maps/search/?api=1&query=Onyx+Slavonski+Brod' },
  'Podroom Grill': { tekst: null, ocjena: '4.7', izvor: 'TripAdvisor (#1 u gradu)', url: 'https://www.tripadvisor.com/Restaurant_Review-g303835-d11894149-Reviews-Podroom_Grill-Slavonski_Brod_Brod_Posavina_County_Slavonia.html' },
  'Zdenac':        { tekst: '"Hrana je pravo umjetničko djelo — vizualno savršena i ukusna. Profesionalno i ljubazno osoblje."', ocjena: '5.0', izvor: 'TripAdvisor', url: 'https://www.tripadvisor.com/Restaurant_Review-g303835-d14037151-Reviews-Restoran_Zdenac-Slavonski_Brod_Brod_Posavina_County_Slavonia.html' },
  'Gurman':        { tekst: '"Jako ukusna hrana u mirnom ambijentu — odlično za svaku prigodu."', ocjena: '4.0', izvor: 'TripAdvisor', url: 'https://www.tripadvisor.com/Restaurant_Review-g303835-d25175959-Reviews-Restoran_Gurman-Slavonski_Brod_Brod_Posavina_County_Slavonia.html' },
  'Galiot':        { tekst: '"Stvarno dobar restoran — preporučujem svakome tko posjeti Slavonski Brod!"', ocjena: '4.0', izvor: 'TripAdvisor', url: 'https://www.tripadvisor.com/Restaurant_Review-g303835-d18154023-Reviews-Pizzeria_Galiot-Slavonski_Brod_Brod_Posavina_County_Slavonia.html' },
  // Hoteli
  'Savus ★★★★':    { tekst: '"Sjajno! Mali hotel u srcu grada — ugodan s ljubaznim osobljem i odličnom lokacijom."', ocjena: '4.5', izvor: 'TripAdvisor', url: 'https://www.tripadvisor.com/Hotel_Review-g303835-d1832491-Reviews-Hotel_Savus-Slavonski_Brod_Brod_Posavina_County_Slavonia.html' },
  'Art ★★★★':      { tekst: '"Osoblje iznimno ljubazno — restoran na vrhu s pogledom na grad odličan za poslovne putnike."', ocjena: '8.2/10', izvor: 'Booking.com', url: 'https://www.booking.com/hotel/hr/art.html' },
  'Garten':        { tekst: '"Kao kod kuće čim uđete — toplo osoblje, savršena čistoća i fantastičan wellness!"', ocjena: '8.0/10', izvor: 'Expedia', url: 'https://www.tripadvisor.com/Hotel_Review-g303835-d1808833-Reviews-Hotel_Garten-Slavonski_Brod_Brod_Posavina_County_Slavonia.html' },
};

function stripImages(data) {
  if (Array.isArray(data)) return data.map(stripImages);
  if (data && typeof data === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(data)) {
      if (k === 'IMAGE_URL') continue;
      out[k] = stripImages(v);
    }
    return out;
  }
  return data;
}

function getCategoryItems(category) {
  const s = scrapedContent;
  if (!s) return [];

  function item(o, extra) {
    const rev = RECENZIJE[o.naziv];
    return { naziv: o.naziv || '', slika: o.slika || '', adresa: o.adresa || '',
             telefon: o.telefon || '', web: o.web || '', karta: o.karta || '',
             recenzija: rev?.tekst || '', ocjena: rev?.ocjena || '',
             recenzija_izvor: rev?.izvor || '', recenzija_url: rev?.url || '',
             ...extra };
  }

  if (category === 'barovi') {
    // Kafići i barovi — fotografije, ocjene i linkovi s Google Mapsa (db.gastronomija.kafici_barovi)
    const ocj = b => {
      const m = (b.google_ocjena || '').match(/([\d,]+)\s*\(([\d.]+)\)/);
      if (!m) return 0;
      const r = parseFloat(m[1].replace(',', '.')), n = parseInt(m[2].replace(/\./g, ''), 10);
      return (r * n + 4.3 * 30) / (n + 30);
    };
    return [...(db.gastronomija?.kafici_barovi || [])].sort((a, b) => ocj(b) - ocj(a)).map(b => ({
      naziv: b.naziv, slika: b.slika || '', adresa: b.adresa || '', telefon: b.telefon || '',
      web: b.web || '', karta: b.karta || '', radno_vrijeme: b.radno_vrijeme || '',
      ocjena: b.google_ocjena ? `${b.google_ocjena} na Google Mapsu` : '',
      recenzija: '', recenzija_izvor: '', recenzija_url: '',
    }));
  }
  if (category === 'gastronomija') {
    // Svi restorani s TZ popisa — bez rezanja (TZ primjedba: moraju biti navedeni svi)
    return (s.restorani_tz || []).map(r => item(r));
  }
  if (category === 'smjestaj') {
    const hoteli = (s.smjestaj_hoteli || []).map(h => item(h));
    const apartmani = (s.smjestaj_apartmani || [])
      .filter(a => a.slika)
      .slice(0, 20)
      .map(a => item(a));
    return [...hoteli, ...apartmani];
  }
  if (category === 'znamenitosti') {
    // Kartice s tzgsb.hr + ustanove kulture iz baze kojih tamo nema (Muzej Brodskog Posavlja, galerije, KKD…)
    const tz = (s.kulturna_bastina || []).map(b => item(b, { opis: b.opis || '' }));
    const prvaRijec = n => (n || '').toLowerCase().split(/[\s—\-(]+/).filter(w => w.length > 2).slice(0, 2).join(' ');
    const dodatne = (db.znamenitosti || [])
      .filter(z => !tz.some(k => prvaRijec(k.naziv) === prvaRijec(z.naziv)))
      .map(z => item(z, { opis: z.opis || '', radno_vrijeme: z.radno_vrijeme || '' }));
    return [...tz, ...dodatne];
  }
  if (category === 'priroda' || category === 'sport') {
    return (s.atrakcije_tz || []).map(a => item(
      { ...a, slika: a.slika || ATRAKCIJE_SLIKE[a.naziv] || '' },
      { opis: a.opis || '' }
    ));
  }
  // okolica — strukturirani izleti iz db.okolica.izleti s web + karta linkovima
  if (category === 'okolica') {
    return (db.okolica?.izleti || []).map(iz => ({
      naziv:   iz.naziv || '',
      slika:   iz.slika || '',
      adresa:  iz.udaljenost ? `🚗 ${iz.udaljenost} od Slavonskog Broda` : '',
      telefon: '',
      web:     iz.web || '',
      karta:   iz.karta || '',
      opis:    iz.opis || '',
      recenzija: '', ocjena: '', recenzija_izvor: '', recenzija_url: ''
    }));
  }
  return [];
}

// Vizualne kategorije — uvijek prikazuju minijature
const VISUAL_CATS = ['gastronomija', 'smjestaj', 'znamenitosti', 'priroda', 'sport'];

// Vraća stavke sa slikom za kategoriju — uvijek, bez obzira na kontekst pitanja
function getItemsForCategory(category, limit = 8) {
  const s = scrapedContent;
  if (!s) return [];

  function item(o) {
    const rev = RECENZIJE[o.naziv];
    return { naziv: o.naziv || '', slika: o.slika || '', adresa: o.adresa || '',
             telefon: o.telefon || '', web: o.web || '', karta: o.karta || '',
             recenzija: rev?.tekst || '', ocjena: rev?.ocjena || '',
             recenzija_izvor: rev?.izvor || '', recenzija_url: rev?.url || '' };
  }

  if (category === 'gastronomija') {
    return (s.restorani_tz || []).filter(o => o.slika).slice(0, limit).map(item);
  }
  if (category === 'smjestaj') {
    const hoteli = (s.smjestaj_hoteli || []).filter(o => o.slika).map(item);
    const apartmani = (s.smjestaj_apartmani || []).filter(o => o.slika).slice(0, limit - hoteli.length).map(item);
    return [...hoteli, ...apartmani].slice(0, limit);
  }
  if (category === 'znamenitosti') {
    return (s.kulturna_bastina || []).filter(o => o.slika).slice(0, limit).map(item);
  }
  if (category === 'priroda' || category === 'sport') {
    return (s.atrakcije_tz || [])
      .map(o => ({ ...o, slika: o.slika || ATRAKCIJE_SLIKE[o.naziv] || '' }))
      .filter(o => o.slika)
      .slice(0, limit)
      .map(item);
  }
  return [];
}

// Traži stavke sa slikom koje odgovaraju ključnim riječima u tekstu (za AI odgovore)
// Ako nema dovoljno matcheva, dopuni s kategorijskim stavkama
function findRelevantItems(text, category) {
  const s = scrapedContent;
  if (!s) return [];
  const t = text.toLowerCase();

  function item(o) {
    const rev = RECENZIJE[o.naziv];
    return { naziv: o.naziv || '', slika: o.slika || '', adresa: o.adresa || '',
             telefon: o.telefon || '', web: o.web || '', karta: o.karta || '',
             recenzija: rev?.tekst || '', ocjena: rev?.ocjena || '',
             recenzija_izvor: rev?.izvor || '', recenzija_url: rev?.url || '' };
  }

  // Odaberi pool prema kategoriji
  let pool;
  if (category === 'gastronomija') pool = s.restorani_tz || [];
  else if (category === 'smjestaj') pool = [...(s.smjestaj_hoteli || []), ...(s.smjestaj_apartmani || [])];
  else if (category === 'znamenitosti') pool = s.kulturna_bastina || [];
  else if (category === 'priroda' || category === 'sport') pool = s.atrakcije_tz || [];
  else pool = [...(s.kulturna_bastina || []), ...(s.restorani_tz || []), ...(s.smjestaj_hoteli || [])];

  const matched = pool.filter(o => {
    if (!o.slika) return false;
    const name = (o.naziv || '').toLowerCase();
    const words = name.split(/[\s\-—/]+/).filter(w => w.length > 3);
    // Riječ mora počinjati na granici riječi ("Orozu" da, "sjedenje" ≠ "Eden")
    return words.some(w => new RegExp(`(^|[^\\p{L}])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'iu').test(t));
  });

  // Kafići i barovi spomenuti u pitanju ili odgovoru → kartice s fotografijom s Google Mapsa
  // Kratki ili česti nazivi (Lipa, Arena, City, Rupa…) broje se samo ako je napisan puni naziv lokala.
  const GENERIC = /\b(caffe|cafe|bar|kavana|gradska|klub|buffet|rock|i sala)\b|\([^)]*\)|[()'’]/g;
  const COMMON = new Set(['lipa', 'arena', 'city', 'rupa', 'sens', 'elite', 'royal', 'virus', 'sport', 'rondo', 'kum', 'as', 'antonio', 'odeon', 'imperia', 'kristian', 'navigator', 'stars', 'sofa', 'derby', 'green park', 'stil', 'square']);
  const rijec = k => new RegExp(`(^|[^\\p{L}])${k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^\\p{L}]|$)`, 'iu');
  const barovi = getCategoryItems('barovi').filter(b => {
    const pun = b.naziv.toLowerCase().replace(/\s*\([^)]*\)/g, '').trim();
    const kljuc = b.naziv.toLowerCase().replace(GENERIC, ' ').replace(/\s+/g, ' ').trim();
    const kljucevi = [pun];
    if (kljuc.length >= 4 && !COMMON.has(kljuc)) kljucevi.push(kljuc);
    if (/kuća piva/i.test(b.naziv)) kljucevi.push('kuća piva', 'kuca piva', 'beer house');
    if (/zodato/i.test(b.naziv)) kljucevi.push('zodato');
    if (/disco club alfa/i.test(b.naziv)) kljucevi.push('club alfa', 'klub alfa', 'alfa club', 'alfa klub');
    if (/^square bar$/i.test(b.naziv)) kljucevi.push('square bar');
    return kljucevi.some(k => rijec(k).test(t));
  }).filter((b, _, sve) => {
    // Isti naziv na dvije lokacije (Green Park): ako tekst navodi lokaciju iz zagrade, zadrži samo nju
    const loc = (b.naziv.match(/\(([^)]+)\)/) || [])[1]?.toLowerCase();
    const bratski = sve.filter(x => x !== b && x.naziv.replace(/\s*\(.*\)/, '') === b.naziv.replace(/\s*\(.*\)/, ''));
    if (!loc || !bratski.length) return true;
    const navedenaNeka = [b, ...bratski].some(x => t.includes(((x.naziv.match(/\(([^)]+)\)/) || [])[1] || '§').toLowerCase()));
    return !navedenaNeka || t.includes(loc);
  });

  return [...barovi, ...matched.map(item)].slice(0, 6);
}

// ─── Cjenici jela (scripts/scrape-cjenici.js → api/_cjenici.js) ─────────────
// Dodaje se u kontekst samo kad je pitanje o hrani/cijenama ili spominje
// restoran/jelo s cjenika (~10k znakova — ne šaljemo ga uz svaki upit).
const PRICE_WORDS = ['cijen', 'cjen', 'košta', 'kosta', 'koštaju', 'koliko je', 'koliko su', 'koliko plać', 'skup', 'jeftin', 'povolj', '€', 'eur', 'jelovnik', 'meni', 'menu', 'price', 'cost', 'how much', 'cheap', 'expensive', 'preis', 'kostet', 'wie viel', 'speisekarte', 'billig', 'teuer'];
const CJENIK_TERMS = (() => {
  const t = new Set();
  for (const [ime, r] of Object.entries(cjenici?.restorani || {})) {
    t.add(ime.toLowerCase().split(' ')[0]);
    r.kategorije.forEach(k => k.stavke.forEach(s =>
      s.naziv.toLowerCase().split(/[\s,()/]+/).filter(w => w.length >= 5 && !/^\d/.test(w)).forEach(w => t.add(w))));
  }
  ['kom.', 'osobe', 'umaku', 'sirom', 'žaru', 'pommes'].forEach(w => t.delete(w));
  return [...t];
})();

const FOOD_DRINK_WORDS = ['jel', 'hran', 'piz', 'pić', 'pic', 'piv', 'vin', 'kav', 'sok', 'food', 'dish', 'drink', 'beer', 'wine', 'coffee', 'essen', 'gericht', 'getränk', 'bier', 'wein', 'kaffee'];
function isPriceQuestion(msgLower) {
  return PRICE_WORDS.some(w => msgLower.includes(w))
    && (CJENIK_TERMS.some(w => msgLower.includes(w)) || FOOD_DRINK_WORDS.some(w => msgLower.includes(w)));
}

function wantsCjenik(msgLower, category) {
  if (!cjenici?.restorani) return false;
  if (category === 'gastronomija') return true;
  return isPriceQuestion(msgLower)
    || CJENIK_TERMS.some(w => w.length >= 6 && msgLower.includes(w)) && /koliko|cijen|price|preis|kost/.test(msgLower);
}

// ─── Podaci s web stranica hotela (scripts/scrape-hoteli.js → api/_hoteli.js) ──
const SMJESTAJ_WORDS = ['smješt', 'smjest', 'noćen', 'nocen', 'noćenj', 'prenoć', 'soba', 'sobe', 'sobu', 'apartman', 'hotel', 'hostel', 'pansion', 'doručak', 'polupansion', 'puni pansion', 'boravišn', 'pristojb', 'wellness', 'saun', 'masaž', 'kupk', 'parking', 'parkir', 'check-in', 'prijava', 'odjava', 'ljubim', 'kućni', 'accommodation', 'room', 'night', 'stay', 'breakfast', 'unterkunft', 'zimmer', 'übernacht', 'frühstück'];
function spomenutiHoteli(msgLower) {
  return Object.entries(hoteliWeb?.hoteli || {})
    .filter(([, h]) => (h.kljucevi || []).some(k => msgLower.includes(k)))
    .map(([ime]) => ime);
}
function isHotelPriceQuestion(msgLower) {
  return PRICE_WORDS.some(w => msgLower.includes(w)) && SMJESTAJ_WORDS.some(w => msgLower.includes(w));
}
function buildHoteliSection(msgLower, category) {
  if (!hoteliWeb?.hoteli) return '';
  const spomenuti = spomenutiHoteli(msgLower);
  const cjenovno = isHotelPriceQuestion(msgLower);
  if (!spomenuti.length && !cjenovno && category !== 'smjestaj') return '';
  const lines = [`\nPODACI SA SLUŽBENIH WEB STRANICA SMJEŠTAJNIH OBJEKATA (cjenici, sobe, sadržaji):`];
  const hoteliZaIspis = spomenuti.length ? spomenuti : Object.keys(hoteliWeb.hoteli);
  for (const ime of hoteliZaIspis) {
    const h = hoteliWeb.hoteli[ime];
    // Spomenuti hotel → sve stranice; općenito pitanje → samo stranica s cjenikom (prva)
    const stranice = spomenuti.length ? h.stranice : h.stranice.slice(0, 1);
    lines.push(`\n### ${ime} — ${h.web} (preuzeto ${h.preuzeto})`);
    (h.napomene || []).forEach(n => lines.push(`⚠️ ${n}`));
    stranice.forEach(st => lines.push(`[${st.tema}] ${st.url}\n${st.tekst}`));
  }
  if (hoteliWeb.nedostupni?.length)
    lines.push(`\nBez dostupne web stranice (nema online cjenika): ${hoteliWeb.nedostupni.map(n => `${n.naziv} (${n.razlog})`).join(', ')}.`);
  lines.push(`PRAVILA ZA SMJEŠTAJ: cijene i podatke o sobama/sadržajima navodi SAMO iz ovih tekstova, točno kako pišu, uz naziv objekta i napomenu da su prema web stranici objekta (datum preuzimanja) te da se za rezervaciju i potvrdu cijene treba javiti objektu. Pazi što je uključeno (doručak, PDV, boravišna pristojba) — to navedi. Poštuj ⚠️ napomene. Ne izmišljaj cijene ni sadržaje kojih nema u tekstu.`);
  let out = lines.join('\n');
  const MAX = 24000;
  if (out.length > MAX) out = out.slice(0, MAX) + '\n… (skraćeno)';
  return out;
}

function cutToLastSentence(text) {
  const m = text.match(/^[\s\S]*[.!?…)](?=\s|$)/);
  return m && m[0].length > text.length / 2 ? m[0].trim() : text.trim() + '…';
}

// Kafići i barovi (db.gastronomija.kafici_barovi) — jedan redak po lokalu, sortirano po ocjeni
function buildBaroviSection() {
  const b = getCategoryItems('barovi');
  if (!b.length) return '';
  const src = Object.fromEntries((db.gastronomija?.kafici_barovi || []).map(x => [x.naziv, x]));
  const lines = b.map(x => {
    const o = src[x.naziv] || {};
    return `• **${x.naziv}** (${o.tip || 'kafić'}) — ${x.adresa}${x.telefon ? ` | ${x.telefon}` : ''}`
      + `${x.radno_vrijeme ? ` | 🕐 ${x.radno_vrijeme}` : ''} | ⭐ ${o.google_ocjena || '-'}${o.napomena ? ` | ${o.napomena}` : ''}`;
  });
  return `\n\nKAFIĆI I BAROVI (${b.length}, Google Maps, studeni 2026., sortirano po ocjeni):\n${lines.join('\n')}\n`
    + `Pravila: preporučuj samo kafiće s ovog popisa; radno vrijeme navodi točno kako piše; lokali u Podvinju, Brodskom Varošu i Vinogorju su izvan centra — reci to. `
    + `Kad se pita koji radi određeni dan ili do kasno: za svaki lokal pročitaj vrijeme za taj dan (pon, uto, sri, čet, pet, sub, ned), poredaj ih od najkasnijeg zatvaranja (01 i 02 su kasnije od 24) i ne tvrdi ništa što se kosi s tim redoslijedom.`;
}

function buildCjenikSection() {
  const fmt = n => n.toFixed(2).replace('.', ',') + ' €';
  const lines = [`\nCJENICI JELA (s web stranica restorana; ${cjenici.napomena})`];
  for (const [ime, r] of Object.entries(cjenici.restorani)) {
    const kljuc = ime.toLowerCase().split(' ')[0];
    const info = (db.gastronomija?.restorani || []).find(x => x.naziv.toLowerCase().includes(kljuc));
    const kontakt = info ? ` | ${info.adresa}${info.telefon ? ` | Tel: ${info.telefon}` : ''}${info.mobitel ? ` | Mob: ${info.mobitel}` : ''}` : '';
    lines.push(`\n## ${ime}${kontakt} — cjenik preuzet ${r.preuzeto} s ${r.izvor}${r.napomena ? ` (${r.napomena})` : ''}`);
    for (const k of r.kategorije) {
      lines.push(`${k.kategorija}: ` + k.stavke.map(s => {
        let t = s.naziv + (s.opis ? ` (${s.opis})` : '');
        if (s.cijena != null) t += ` ${fmt(s.cijena)}`;
        if (s.varijante) t += ` [${s.varijante.map(v => `${v.naziv} ${fmt(v.cijena)}`).join(' / ')}]`;
        if (s.cijena_referentna != null) t += ` (ref. ${fmt(s.cijena_referentna)})`;
        return t;
      }).join('; '));
    }
  }
  lines.push(`\nRestorani BEZ online cjenika: ${cjenici.bez_online_cjenika.join(', ')}. Karte pića nijedan restoran ne objavljuje online.`);
  lines.push(`PRAVILA ZA CIJENE: navodi samo cijene iz ovog popisa, točno kako pišu, uz naziv restorana; NIKAD ne izmišljaj ni procjenjuj cijene (ni pića). Ako stavka ili restoran nema cijenu, reci to i uputi na telefon restorana. Kod cijena s [Normal/Jumbo/Velika] navedi veličine. Dodaj kratku napomenu da su cijene informativne (prema web stranici restorana, datum preuzimanja).`);
  return lines.join('\n');
}

function buildScrapedSection(category, message = '') {
  const s = scrapedContent;
  if (!s) return '';
  const lines = [];
  const ts = s.meta?.zadnje_azuriranje?.substring(0, 10) || '';

  function poiLines(lista, max = 30) {
    return (lista || []).slice(0, max).map(x => {
      const adr = x.adresa ? ` — ${x.adresa}` : '';
      const tel = x.telefon ? ` | ${x.telefon}` : '';
      const rw  = x.radno_vrijeme ? ` | ${x.radno_vrijeme}` : '';
      return `• **${x.naziv}**${adr}${tel}${rw}`;
    });
  }

  if (category === 'opcenito') {
    const o = s.o_nama || {};
    if (o.grad_opis) lines.push(`\nO gradu:\n${o.grad_opis.substring(0, 600)}`);
    if (o.rijec_gradonacelnika) lines.push(`\nRijec gradonacelnika:\n${o.rijec_gradonacelnika.substring(0, 400)}`);
    if (s.novosti_grad?.length) {
      lines.push(`\nNajnovije vijesti (${ts}):`);
      s.novosti_grad.slice(0, 5).forEach(n => lines.push(`• [${n.datum}] ${n.naslov}`));
    }
  }

  if (category === 'smjestaj') {
    if (s.smjestaj_hoteli?.length) {
      lines.push(`\nHoteli, hosteli i pansioni (${s.smjestaj_hoteli.length}):`);
      s.smjestaj_hoteli.forEach(h => {
        const tel = h.telefon ? ` | Tel: ${h.telefon}` : '';
        const web = h.web ? ` | ${h.web}` : '';
        lines.push(`• **${h.naziv}** [${h.tip}] — ${h.adresa}${tel}${web}`);
      });
    }
    if (s.smjestaj_apartmani?.length) {
      lines.push(`\nApartmani, sobe i vile (${s.smjestaj_apartmani.length} ukupno — prvih 30):`);
      s.smjestaj_apartmani.slice(0, 30).forEach(a => {
        const tel = a.telefon ? ` | Tel: ${a.telefon}` : '';
        const web = a.web ? ` | ${a.web}` : '';
        lines.push(`• **${a.naziv}** [${a.tip}] — ${a.adresa}${tel}${web}`);
      });
      if (s.smjestaj_apartmani.length > 30)
        lines.push(`  ... i jos ${s.smjestaj_apartmani.length - 30} objekata: https://www.tzgsb.hr/index.php?page=smjestaj`);
    }
  }

  if (category === 'gastronomija') {
    if (s.restorani_tz?.length) {
      lines.push(`\nRestorani registrirani pri TZ (${s.restorani_tz.length}):`);
      s.restorani_tz.forEach(r => {
        const tel = r.telefon ? ` | Tel: ${r.telefon}` : '';
        const web = r.web ? ` | ${r.web}` : '';
        lines.push(`• **${r.naziv}** — ${r.adresa}${tel}${web}`);
      });
    }
    if (s.poi?.caffe_barovi?.length) {
      lines.push(`\nCaffe barovi i kafici (${s.poi.caffe_barovi.length}):`);
      lines.push(...poiLines(s.poi.caffe_barovi, 25));
    }
  }

  if (category === 'konferencije' && s.konferencijske_dvorane?.length) {
    const dv = s.konferencijske_dvorane;
    const uGradu = d => /35 000 Slavonski Brod|35000 Slavonski Brod/.test(d.adresa || '');
    const opisDv = d => `${d.dvorana ? d.dvorana + ': ' : ''}do ${d.kapacitet} osoba${d.napomena ? ` (${d.napomena})` : ''}`;
    const kontakt = d => `${d.adresa}${d.telefon ? ` | Tel: ${d.telefon}` : ''}${d.email ? ` | ${d.email}` : ''}${d.web ? ` | ${d.web}` : ''}`;
    lines.push(`\nKONFERENCIJSKE DVORANE I PROSTORI ZA DOGAĐANJA — službeni popis TZ (tzgsb.hr/index.php?page=konferencijske_dvorane), ${dv.length} dvorana:`);
    const poObjektu = new Map();
    dv.forEach(d => { if (!poObjektu.has(d.objekt)) poObjektu.set(d.objekt, []); poObjektu.get(d.objekt).push(d); });
    for (const [objekt, ds] of poObjektu) {
      lines.push(`• **${objekt}**${uGradu(ds[0]) ? '' : ' [IZVAN GRADA]'} — ${ds.map(opisDv).join('; ')} | ${kontakt(ds[0])}`);
    }

    // Broj sudionika iz upita → odgovarajuće dvorane izračunate u kodu (model ih ne smije preskočiti)
    const m = (message || '').toLowerCase().match(/(\d{1,4})\s*(?:\+\s*)?(osob|ljud|gost|sudion|uzvan|mjest|people|person|guest|participant|attendee|seat|pax|leute|gäst|teilnehm|personen)/)
      || (message || '').toLowerCase().match(/\bza\s+(\d{2,4})\b|\bfor\s+(\d{2,4})\b|\bfür\s+(\d{2,4})\b/);
    const n = m ? parseInt(m[1] || m[2] || m[3], 10) : null;
    if (n) {
      const svecano = /svadb|vjenčanj|wedding|hochzeit|proslav|svečan|rođendan|krstitk|krizm|pričest|domjen/.test((message || '').toLowerCase());
      const ok = dv.filter(d => d.kapacitet >= n).sort((a, b) => a.kapacitet - b.kapacitet);
      const grad = ok.filter(uGradu), izvan = ok.filter(d => !uGradu(d));
      const red = svecano ? ok : [...grad, ...izvan];
      const MAX = 10;
      const prikaz = red.slice(0, MAX);
      lines.push(`\nODGOVARAJUĆE DVORANE ZA ${n} OSOBA (izračunato iz popisa, kapacitet ≥ ${n}) — navedi IH SVE, ovim redom:`);
      prikaz.forEach((d, i) => lines.push(`${i + 1}. ${d.objekt} — ${opisDv(d)}${uGradu(d) ? '' : ' [IZVAN GRADA]'} | ${kontakt(d)}`));
      if (red.length > MAX) lines.push(`(+ još ${red.length - MAX} dvorana većeg kapaciteta — spomeni da postoje i ponudi ih na upit, NE nabrajaj ih.)`);
      if (!red.length) lines.push(`(Nijedna dvorana s popisa nema kapacitet za ${n} osoba — reci to i navedi najveće dvorane.)`);
    }

    lines.push(`PRAVILA ZA DVORANE (STROGO):
- Kapacitet je najveći broj osoba po dvorani. Ako postoji popis "ODGOVARAJUĆE DVORANE", navedi SVE dvorane s njega, TOČNO tim redom, bez preskakanja i bez dodavanja dvorana manjeg kapaciteta. Dvorane označene [IZVAN GRADA] navedi u zasebnom odlomku "Izvan grada", uz napomenu da su prvenstveno svečane dvorane (svadbe, proslave) — osim ako je upit upravo o svadbi/proslavi.
- Navodi SAMO podatke iz popisa: naziv, dvoranu, kapacitet, adresu, telefon, e-mail, web i napomenu u zagradi (ako postoji). NE izmišljaj i NE pretpostavljaj opremu, catering, tehničku podršku, parking, cijene ni slobodne termine — za to uputi na kontakt objekta. Jedina poznata cijena: Hotel Savus — najam dvorane za sastanke s opremom 65,00 €/sat.
- Ne piši uvodne rečenice o sezoni ili vremenu kod pitanja o dvoranama — odmah navedi dvorane.
- Sažet zapis: po dvorani najviše DVA retka — 1) ikona + **naziv** — kapacitet (napomena); 2) 📍 adresa · 📞 telefon · ✉️ e-mail (web samo ako nije Facebook).`);
  }


  if (category === 'dogadanja') {
    if (s.manifestacije_aktualne?.length) {
      lines.push('\nManifestacije kroz godinu (mjesec održavanja u zagradi — što je AKTUALNO, vidi odjeljak SEZONA):');
      s.manifestacije_aktualne.forEach(m => {
        lines.push(`• ${m.naziv} (${m.datum})`);
        if (m.opis) lines.push(`  ${m.opis.substring(0, 200)}`);
      });
    }
  }

  if (category === 'znamenitosti') {
    if (s.kulturna_bastina?.length) {
      lines.push(`\nKulturna bastina (${s.kulturna_bastina.length} lokacija):`);
      s.kulturna_bastina.forEach(b => {
        const adr = b.adresa ? ` | ${b.adresa}` : '';
        const tel = b.telefon ? ` | Tel: ${b.telefon}` : '';
        const web = b.web ? ` | ${b.web}` : '';
        lines.push(`• **${b.naziv}** [${b.tip}]${adr}${tel}${web}`);
        if (b.opis) lines.push(`  ${b.opis.substring(0, 250)}`);
      });
    }
    if (s.poi?.muzeji?.length) {
      lines.push(`\nMuzeji (OSM):`);
      lines.push(...poiLines(s.poi.muzeji));
    }
  }

  if (category === 'priroda' || category === 'sport') {
    if (s.atrakcije_tz?.length) {
      lines.push(`\nTuristicke atrakcije i rekreacija:`);
      s.atrakcije_tz.forEach(a => {
        const lok = a.lokacija ? ` | ${a.lokacija}` : (a.adresa ? ` | ${a.adresa}` : '');
        lines.push(`• **${a.naziv}** [${a.tip}]${lok}`);
        if (a.opis) lines.push(`  ${a.opis.substring(0, 180)}`);
      });
    }
  }

  if (category === 'usluge') {
    const o = s.o_nama || {};
    if (o.kontakti) lines.push(`\nKontakti i vazni brojevi:\n${o.kontakti.substring(0, 700)}`);
    if (o.tic) lines.push(`\nTuristicko-informativni centar:\n${o.tic.substring(0, 350)}`);
    if (o.turisticke_agencije) lines.push(`\nTuristicke agencije:\n${o.turisticke_agencije.substring(0, 500)}`);
    const p = s.poi || {};
    if (p.ljekarne?.length)        { lines.push(`\nLjekarne (${p.ljekarne.length}):`);          lines.push(...poiLines(p.ljekarne)); }
    if (p.lijecnici?.length)       { lines.push(`\nLijecnici/klinike (${p.lijecnici.length}):`); lines.push(...poiLines(p.lijecnici)); }
    if (p.banke_bankomati?.length) { lines.push(`\nBanke i bankomati (${p.banke_bankomati.length}):`); lines.push(...poiLines(p.banke_bankomati, 20)); }
    if (p.posta?.length)           { lines.push(`\nPosta (${p.posta.length}):`);               lines.push(...poiLines(p.posta)); }
    if (p.auto_servisi?.length)    { lines.push(`\nAuto servisi (${p.auto_servisi.length}):`);  lines.push(...poiLines(p.auto_servisi)); }
    if (p.javni_prijevoz?.length)  { lines.push(`\nStanice javnog prijevoza (${p.javni_prijevoz.length}):`); lines.push(...poiLines(p.javni_prijevoz, 20)); }
  }

  if (category === 'benzinske') {
    if (s.poi?.benzinske?.length) {
      lines.push(`\nBenzinske postaje (${s.poi.benzinske.length}):`);
      lines.push(...poiLines(s.poi.benzinske));
    }
  }

  if (category === 'parking') {
    if (s.poi?.parkinzi?.length) {
      lines.push(`\nParkiralista (${s.poi.parkinzi.length}):`);
      lines.push(...poiLines(s.poi.parkinzi));
    }
  }

  if (category === 'kupovina') {
    const p = s.poi || {};
    if (p.trgovacki_centri?.length) { lines.push(`\nTrgvacki centri i supermarketi (${p.trgovacki_centri.length}):`); lines.push(...poiLines(p.trgovacki_centri)); }
    if (p.frizerski_saloni?.length) { lines.push(`\nFrizerski saloni (${p.frizerski_saloni.length}):`); lines.push(...poiLines(p.frizerski_saloni, 20)); }
  }

  if (category === 'okolica') {
    if (s.atrakcije_tz?.length && false) { // disabled — okolica sada iz db.okolica.izleti
      const prirodne = s.atrakcije_tz.filter(a => a.tip?.includes('Priroda') || a.tip?.includes('Izletiste') || a.lokacija);
      if (prirodne.length) {
        lines.push(`\nIzletista i priroda u okolici:`);
        prirodne.forEach(a => {
          const lok = a.lokacija ? ` | ${a.lokacija}` : '';
          lines.push(`• **${a.naziv}** [${a.tip}]${lok}`);
          if (a.opis) lines.push(`  ${a.opis.substring(0, 150)}`);
        });
      }
    }
  }

  if (category === 'dokumenti') {
    if (s.dokumenti_strategije?.length) {
      lines.push(`\nStrategije i planovi razvoja turizma (${s.dokumenti_strategije.length}):`);
      s.dokumenti_strategije.forEach(d => { lines.push(`• ${d.naslov}`); lines.push(`  ${d.url}`); });
    }
    if (s.dokumenti_ostali?.length) {
      lines.push(`\nOstali dokumenti TZ (${s.dokumenti_ostali.length}):`);
      s.dokumenti_ostali.slice(0, 15).forEach(d => { lines.push(`• ${d.naslov}`); lines.push(`  ${d.url}`); });
      if (s.dokumenti_ostali.length > 15)
        lines.push(`  ... i jos ${s.dokumenti_ostali.length - 15}: https://www.tzgsb.hr/index.php?page=opceinformacije`);
    }
  }

  return lines.length ? lines.join('\n') : '';
}

const CATEGORY_CONTEXTS = {
  smjestaj:     (db) => ({ grad: db.grad }),
  gastronomija: (db) => ({ grad: db.grad, lokalna_kuhinja: db.lokalna_kuhinja }),
  dogadanja:    (db) => ({ grad: db.grad, dogadanja: db.dogadanja }),
  znamenitosti: (db) => ({ grad: db.grad, znamenitosti: db.znamenitosti }),
  sport:        (db) => ({ grad: db.grad, sport: db.sport }),
  kupovina:     (db) => ({ grad: db.grad, kupovina: db.kupovina }),
  opcenito:     (db) => ({ grad: db.grad, opcenito: db.opcenito }),
  benzinske:    (db) => ({ grad: db.grad }),
  parking:      (db) => ({ grad: db.grad }),   // podaci o parkiranju idu kroz buildParkingSection (db.parking)
  usluge:       (db) => ({ grad: db.grad }),
  priroda:      (db) => ({ grad: db.grad, priroda: db.priroda }),
  okolica:      (db) => ({ grad: db.grad, okolica: db.okolica }),
  dokumenti:    (db) => ({ grad: db.grad }),
  konferencije: (db) => ({ grad: db.grad }),
};

function detectLang(msg) {
  const words = msg.toLowerCase().split(/[\s,?.!;:()\-]+/).filter(Boolean);
  const count = (list) => words.filter(w => list.includes(w)).length;
  // Bodovanje umjesto prvog pogotka: "do" je i hrvatski ("do kasno", "do centra") pa ne odlučuje sam.
  const hr = count(['koji','koja','koje','gdje','kako','kada','što','sto','ima','li','je','su','na','za','iz','uz','od','se','mi','me','mogu','može','radi','rade','kafić','kafic','grad','gradu'])
    + (/[čćžšđ]/i.test(msg) ? 2 : 0);
  const en = count(['what','where','how','which','when','is','are','can','have','show','find','tell','give','any','some','the','and','but','not','open','map','near','best','visit','see','eat','drink','stay','sleep','book','ticket','price','time','hour','i','a','to','in','need','want','there']);
  const de = count(['was','wo','wie','welche','wann','ist','sind','kann','haben','zeig','gibt','bitte','ich','ein','eine','der','die','das','und','oder','nicht','hier','mit','für','von','nach','beim','zum','zur','man']);
  if (en > hr && en >= de) return 'en';
  if (de > hr && de > en) return 'de';
  return 'hr';
}

const TR = {
  hr: {
    map:        'Otvori na karti',
    more:       'Više informacija',
    tzMore:     'Više informacija na TZ Slavonski Brod',
    web:        'Web stranica',
    inCity:     'u Slavonskom Brodu',
    free:       'Besplatno',
    contact:    'Kontakt',
    upcoming:   'Predstojeće manifestacije u Slavonskom Brodu',
    noEvents:   'Trenutno nema predstojećih manifestacija. Pratite TZ Slavonski Brod za najave!',
    allAccom:   'Evo svih smještajnih opcija u Slavonskom Brodu:',
    hotels:     'Hoteli',
    apts:       'Apartmani',
    pensions:   'Prenoćišta',
    dining:     'Restorani i mjesta za objedovanje u Slavonskom Brodu:',
    cafes:      'Caffe barovi i kavane u Slavonskom Brodu:',
    allGastro:  'Slavonski Brod ima bogatu ugostiteljsku ponudu. Evo pregleda:',
    rests:      'Restorani',
    fastfood:   'Brza hrana i pizzerije',
    cafesH:     'Caffe barovi i kavane',
    health:     '🏥 Zdravstvene ustanove i ljekarne:',
    atm:        '🏧 Banke i bankomati:',
    banks:      '🏦 Banke i pošta:',
    taxi:       '🚕 Taksi prijevoz:',
    bus:        '🚌 Autobusni prijevoz:',
    fuel:       '⛽ Benzinske stanice:',
    parking:    '🅿️ Parkirališta u Slavonskom Brodu:',
    svcOverview:'Pregled usluga dostupnih u Slavonskom Brodu:',
    askMore:    'Pitajte za detalje o bilo kojoj kategoriji!',
    excursions: 'Preporučeni izleti iz Slavonskog Broda — od najbližeg prema daljem:',
  },
  en: {
    map:        'Open on map',
    more:       'More information',
    tzMore:     'More information at TZ Slavonski Brod',
    web:        'Website',
    inCity:     'in Slavonski Brod',
    free:       'Free',
    contact:    'Contact',
    upcoming:   'Upcoming events in Slavonski Brod',
    noEvents:   'No upcoming events at this time. Follow TZ Slavonski Brod for announcements!',
    allAccom:   'Here are all accommodation options in Slavonski Brod:',
    hotels:     'Hotels',
    apts:       'Apartments',
    pensions:   'Guesthouses',
    dining:     'Restaurants and dining in Slavonski Brod:',
    cafes:      'Cafés in Slavonski Brod:',
    allGastro:  'Slavonski Brod has a rich culinary offer. Here is an overview:',
    rests:      'Restaurants',
    fastfood:   'Fast food & pizzerias',
    cafesH:     'Cafés & coffee bars',
    health:     '🏥 Healthcare & pharmacies:',
    atm:        '🏧 ATMs & banks:',
    banks:      '🏦 Banks & post office:',
    taxi:       '🚕 Taxi services:',
    bus:        '🚌 Bus transport:',
    fuel:       '⛽ Petrol stations:',
    parking:    '🅿️ Parking in Slavonski Brod:',
    svcOverview:'Services available in Slavonski Brod:',
    askMore:    'Ask for details on any category!',
    excursions: 'Recommended day trips from Slavonski Brod — nearest to farthest:',
  },
  de: {
    map:        'Auf der Karte öffnen',
    more:       'Mehr Informationen',
    tzMore:     'Mehr Informationen – TZ Slavonski Brod',
    web:        'Webseite',
    inCity:     'in Slavonski Brod',
    free:       'Kostenlos',
    contact:    'Kontakt',
    upcoming:   'Bevorstehende Veranstaltungen in Slavonski Brod',
    noEvents:   'Derzeit keine bevorstehenden Veranstaltungen. Folgen Sie TZ Slavonski Brod!',
    allAccom:   'Hier sind alle Unterkunftsmöglichkeiten in Slavonski Brod:',
    hotels:     'Hotels',
    apts:       'Apartments',
    pensions:   'Pensionen',
    dining:     'Restaurants und Gastronomie in Slavonski Brod:',
    cafes:      'Cafés in Slavonski Brod:',
    allGastro:  'Slavonski Brod bietet ein reiches kulinarisches Angebot. Hier ein Überblick:',
    rests:      'Restaurants',
    fastfood:   'Schnellimbiss & Pizzerien',
    cafesH:     'Cafés & Kaffeebars',
    health:     '🏥 Gesundheit & Apotheken:',
    atm:        '🏧 Geldautomaten & Banken:',
    banks:      '🏦 Banken & Post:',
    taxi:       '🚕 Taxiservice:',
    bus:        '🚌 Busverbindungen:',
    fuel:       '⛽ Tankstellen:',
    parking:    '🅿️ Parkplätze in Slavonski Brod:',
    svcOverview:'Verfügbare Dienstleistungen in Slavonski Brod:',
    askMore:    'Fragen Sie nach Details zu einer beliebigen Kategorie!',
    excursions: 'Empfohlene Ausflüge ab Slavonski Brod — vom nächsten zum weitesten:',
  },
};

function getRelevantContext(message, db, lastCategory) {
  const msg = message.toLowerCase();


  // Konferencijske dvorane / prostori za događanja (TZ popis) — prije smještaja,
  // da "hotel s konferencijskom dvoranom" ne završi kao pitanje o smještaju.
  const dvoranaUpit = /dvoran|\bsala\b|\bsale\b|saal|säle|venue|hall\b/.test(msg) && !/sportsk|vijuš|vijus|teretan|bazen|sports hall|sporthalle|program|predstav|repertoar|ulaznic|koncert u|koncertn|kazališ|kazalis|što se igra/.test(msg);
  if (/konferenc|kongres|seminar|simpozij|sastan|poslovn[a-z]* (skup|događ|event)|predavanj|domjen|prezentacij|meeting|conference|congress|workshop|radionic|konferenz|tagung|besprechung|svečan[a-z]* dvoran|proslav|svadb|vjenčanj|wedding|hochzeit/.test(msg) || dvoranaUpit)
    return { context: CATEGORY_CONTEXTS.konferencije(db), category: 'konferencije' };

  // 1) Imenovani objekt ili namjera usluge imaju prednost pred ključnim riječima.
  //    "Radno vrijeme Tvrđave" → znamenitosti; "parking blizu tvrđave" → parking (tvrđava je samo lokacija).
  const intent = serviceIntent(msg);
  const named = findNamedObject(msg);
  if (intent) {
    return { context: CATEGORY_CONTEXTS[intent](db), category: intent, named: named && named.cat !== intent ? null : named, blizu: named?.nazivi?.[0] || null, intent };
  }
  if (named) return { context: CATEGORY_CONTEXTS[named.cat](db), category: named.cat, named };
  if (findNamedRestaurant(msg)) return { context: CATEGORY_CONTEXTS.gastronomija(db), category: 'gastronomija' };

  if (msg.includes('povijest') || msg.includes('histori') || msg.includes('osnovan') || msg.includes('općenito') || msg.includes('o gradu') || msg.includes('o slavonskom') || msg.includes('o brodu') || msg.includes('stanovic') || msg.includes('stanovništv') || msg.includes('geografij') || msg.includes('gospodarsk') || msg.includes('industrij') || msg.includes('poznat') || msg.includes('zanimljiv') || msg.includes('marsonia') || msg.includes('đuro đaković') || msg.includes('duro dakovic') || msg.includes('rimsk') || msg.includes('osmansk') || msg.includes('gradonačelnik') || msg.includes('udaljenost') || msg.includes('vojnokrajiš') || msg.includes('vojna krajina') || msg.includes('domovinski rat') || msg.includes('brodogradnja')
    || msg.includes('history') || msg.includes('about') || msg.includes('general') || msg.includes('population') || msg.includes('founded') || msg.includes('economy') || msg.includes('industry') || msg.includes('famous')
    || msg.includes('geschichte') || msg.includes('über') || msg.includes('einwohner') || msg.includes('wirtschaft'))
    return { context: CATEGORY_CONTEXTS.opcenito(db), category: 'opcenito' };

  if (msg.includes('smještaj') || msg.includes('smjestaj') || msg.includes('hotel') || msg.includes('noćen') || msg.includes('nocen') || msg.includes('apartman') || msg.includes('sobe') || msg.includes('soba') || msg.includes('prenoćiš') || msg.includes('prenocis') || msg.includes('iznajm')
    || msg.includes('accommodation') || msg.includes('sleep') || msg.includes('stay') || msg.includes('room') || msg.includes('bed') || msg.includes('lodge') || msg.includes('hostel')
    || msg.includes('unterkunft') || msg.includes('schlafen') || msg.includes('übernacht') || msg.includes('zimmer'))
    return { context: CATEGORY_CONTEXTS.smjestaj(db), category: 'smjestaj' };

  if (msg.includes('jelo') || msg.includes('restoran') || msg.includes('hrana') || msg.includes('pizza') || msg.includes('jesti') || msg.includes('ručati') || msg.includes('ručak') || msg.includes('večer') || msg.includes('objedovati') || msg.includes('doručak') || msg.includes('kafi') || msg.includes('kav') || msg.includes('bar') || msg.includes('ugostit') || msg.includes('popiti') || msg.includes('napit')
    || msg.includes('restaurant') || msg.includes('food') || msg.includes('eat') || msg.includes('dinner') || msg.includes('lunch') || msg.includes('breakfast') || msg.includes('cafe') || msg.includes('coffee') || msg.includes('drink') || msg.includes('where to eat')
    || msg.includes('essen') || msg.includes('speise') || msg.includes('trinken') || msg.includes('café') || msg.includes('mittagessen'))
    return { context: CATEGORY_CONTEXTS.gastronomija(db), category: 'gastronomija' };

  if (msg.includes('događ') || msg.includes('dogad') || msg.includes('festival') || msg.includes('manifestac') || msg.includes('advent') || msg.includes('program') || msg.includes('što se dešava') || msg.includes('što se događa') || msg.includes('uskoro')
    || msg.includes('brodsko kolo') || msg.includes('brod brodilica') || msg.includes('brodski advent') || msg.includes('festival posavine') || msg.includes('dan grada')
    || msg.includes('event') || msg.includes('events') || msg.includes('carnival') || msg.includes('celebration') || msg.includes('upcoming') || msg.includes('what\'s on')
    || msg.includes('veranstaltung') || msg.includes('fest') || msg.includes('feier'))
    return { context: CATEGORY_CONTEXTS.dogadanja(db), category: 'dogadanja' };

  if (msg.includes('znamenitost') || msg.includes('tvrđava') || msg.includes('tvrdava') || msg.includes('muzej') || msg.includes('crkv') || msg.includes('posjet') || msg.includes('vidjeti') || msg.includes('vidjet') || msg.includes('razgled') || msg.includes('što ima') || msg.includes('sto ima') || msg.includes('galerij') || msg.includes('ivana brlić') || msg.includes('ivana brlic') || msg.includes('ivo andrić') || msg.includes('ivo andric') || msg.includes('spomen') || msg.includes('šetalište') || msg.includes('setaliste')
    || msg.includes('attraction') || msg.includes('sightseeing') || msg.includes('castle') || msg.includes('fortress') || msg.includes('museum') || msg.includes('monument') || msg.includes('visit') || msg.includes('landmark') || msg.includes('what to see')
    || msg.includes('sehenswürdigkeit') || msg.includes('burg') || msg.includes('festung') || msg.includes('besichtigung') || /\bsehen\b|\bbesuchen\b/.test(msg))
    return { context: CATEGORY_CONTEXTS.znamenitosti(db), category: 'znamenitosti' };

  if (msg.includes('sport') || msg.includes('tenis') || msg.includes('nogomet') || msg.includes('rukomet') || msg.includes('košark') || msg.includes('veslanje') || msg.includes('fitness') || msg.includes('teretana') || msg.includes('stadion') || msg.includes('klub') || msg.includes('bazen') || msg.includes('bicikl') || msg.includes('ribolov') || msg.includes('trčan') || msg.includes('rekreacij')
    || msg.includes('tennis') || msg.includes('football') || msg.includes('soccer') || msg.includes('handball') || msg.includes('gym') || msg.includes('stadium') || msg.includes('swimming') || msg.includes('cycling') || msg.includes('fishing')
    || msg.includes('fußball') || msg.includes('fitnessstudio') || msg.includes('angeln'))
    return { context: CATEGORY_CONTEXTS.sport(db), category: 'sport' };

  if (msg.includes('kupov') || msg.includes('kupnja') || msg.includes('kupnj') || msg.includes('kupin') || msg.includes('kupovat') || msg.includes('shopping') || msg.includes('trgovin') || msg.includes('supermarket') || msg.includes('dućan') || msg.includes('suveniri') || msg.includes('tržnic') || msg.includes('city colos') || msg.includes('supernov') || msg.includes('kaufland')
    || msg.includes('shop') || msg.includes('store') || msg.includes('buy') || msg.includes('souvenir') || msg.includes('market') || msg.includes('mall') || msg.includes('grocery')
    || msg.includes('einkaufen') || msg.includes('laden') || msg.includes('markt'))
    return { context: CATEGORY_CONTEXTS.kupovina(db), category: 'kupovina' };

  if (msg.includes('benzin') || msg.includes('goriv') || msg.includes('pumpa')
    || msg.includes('gas station') || msg.includes('petrol') || msg.includes('fuel')
    || msg.includes('tankstelle'))
    return { context: CATEGORY_CONTEXTS.benzinske(db), category: 'benzinske' };

  if (msg.includes('parking') || msg.includes('parkir')
    || msg.includes('parken') || msg.includes('parkplatz'))
    return { context: CATEGORY_CONTEXTS.parking(db), category: 'parking' };

  if (msg.includes('ljekar') || msg.includes('banka') || msg.includes('bankomat') || msg.includes('taksi') || msg.includes('taxi') || msg.includes('autobus') || msg.includes('uslug') || msg.includes('bolnic') || msg.includes('liječnik') || msg.includes('ljekarna') || msg.includes('pošta') || msg.includes('auto servis') || msg.includes('mehanik')
    || msg.includes('doctor') || msg.includes('pharmacy') || msg.includes('hospital') || msg.includes('bank') || msg.includes('atm') || msg.includes('bus') || msg.includes('service') || msg.includes('post office')
    || msg.includes('arzt') || msg.includes('apotheke') || msg.includes('krankenhaus') || msg.includes('post'))
    return { context: CATEGORY_CONTEXTS.usluge(db), category: 'usluge' };

  if (msg.includes('šetn') || msg.includes('park') || msg.includes('priroda') || msg.includes('ribolov') || msg.includes('sava') || msg.includes('šuma') || msg.includes('poloj') || msg.includes('bicikl') || msg.includes('riva') || msg.includes('posavina') || msg.includes('posavsk')
    || msg.includes('walk') || msg.includes('hiking') || msg.includes('cycling') || msg.includes('nature') || msg.includes('fishing') || msg.includes('river') || msg.includes('forest') || msg.includes('outdoor')
    || msg.includes('wandern') || msg.includes('radfahren') || msg.includes('natur') || msg.includes('fluss') || msg.includes('wald'))
    return { context: CATEGORY_CONTEXTS.priroda(db), category: 'priroda' };

  if (msg.includes('izlet') || msg.includes('okolica') || msg.includes('blizin') || msg.includes('đakovo') || msg.includes('dakovo') || msg.includes('osijek') || msg.includes('požega') || msg.includes('pozega') || msg.includes('vinkovci') || msg.includes('kutjevo') || msg.includes('bosanski brod') || msg.includes('kozara')
    || msg.includes('trip') || msg.includes('excursion') || msg.includes('nearby') || msg.includes('surroundings') || msg.includes('day trip') || msg.includes('wine')
    || msg.includes('ausflug') || msg.includes('umgebung') || msg.includes('in der nähe') || msg.includes('wein'))
    return { context: CATEGORY_CONTEXTS.okolica(db), category: 'okolica' };

  if (msg.includes('dokument') || msg.includes('strateg') || msg.includes('plan razvoja') || msg.includes('akcijski plan') || msg.includes('master plan') || msg.includes('marketinški plan') || msg.includes('turistička pristojba') || msg.includes('turisticka pristojba') || msg.includes('statut') || msg.includes('pravilnik') || msg.includes('izvješće tz') || msg.includes('program rada')
    || msg.includes('document') || msg.includes('strategy') || msg.includes('development plan') || msg.includes('tourist tax')
    || msg.includes('strategie') || msg.includes('entwicklungsplan'))
    return { context: CATEGORY_CONTEXTS.dokumenti(db), category: 'dokumenti' };

  // Prethodna kategorija samo za kratka nastavna pitanja bez vlastite teme ("a koji rade nedjeljom?")
  if (lastCategory && CATEGORY_CONTEXTS[lastCategory] && isFollowUp(msg))
    return { context: CATEGORY_CONTEXTS[lastCategory](db), category: lastCategory, matched: false };

  return { context: db, category: null, matched: false };
}

function getSuggestions(category) {
  const map = {
    konferencije: ['🎤 Dvorana za 100+ osoba?', '🏨 Smještaj za sudionike?', '🍽️ Restorani za domjenak?'],
    smjestaj:     ['🍽️ Gdje ručati?', '🏰 Tvrđava Brod?', '🅿️ Parkiranje?'],
    gastronomija: ['🏨 Smještaj u gradu?', '🏰 Što vidjeti?', '📅 Događaji?'],
    barovi:       ['🍺 Gdje na craft pivo?', '☕ Kavana na Korzu?', '🍽️ Gdje večerati?'],
    dogadanja:    ['🏨 Smještaj za tu noć?', '🍽️ Gdje ručati?', '🏰 Što vidjeti?'],
    znamenitosti: ['🍽️ Gdje ručati?', '🏨 Smještaj?', '📅 Događaji?'],
    sport:        ['🍽️ Gdje ručati?', '🌿 Priroda i šetnice?', '🏨 Smještaj?'],
    kupovina:     ['🍽️ Gdje ručati?', '🅿️ Parkiranje?', '🏰 Što vidjeti?'],
    priroda:      ['🍽️ Gdje ručati?', '🚴 Sport i rekreacija?', '🏨 Smještaj?'],
    okolica:      ['🏨 Smještaj?', '🍽️ Gdje ručati?', '📅 Događaji?'],
    opcenito:     ['🏰 Tvrđava Brod?', '🍽️ Gdje ručati?', '🏨 Smještaj?'],
    benzinske:    ['🅿️ Parkiranje?', '🍽️ Gdje ručati?', '🏨 Smještaj?'],
    parking:      ['🍽️ Gdje ručati?', '🏰 Što vidjeti?', '🏨 Smještaj?'],
    usluge:       ['🍽️ Gdje ručati?', '🏨 Smještaj?', '🏰 Što vidjeti?'],
  };
  return map[category] || ['🏰 Tvrđava Brod?', '🍽️ Gdje ručati?', '🏨 Smještaj?'];
}

export default async function handler(req, res) {

  if (req.method !== "POST") {
    return res.status(405).json({ reply: "Method not allowed" });
  }

  try {
    const { message, history, category: lastCategory, weather, lang: clientLang, stream: wantsStream } = req.body;

    if (!message) {
      return res.status(400).json({ reply: "Poruka je prazna." });
    }

    // Warmup ping — odmah vrati, ne zovi OpenAI
    if (message === '__warmup__') {
      return res.status(200).json({ reply: '', category: null, suggestions: [], items: [], images: [] });
    }

    // Analitika: svako pitanje se nakon odgovora sprema u bazu (api/_analitika.js); meta puni handler
    const meta = pratiPitanje(req, res);

    const { context, category, matched = true, named, blizu, intent } = getRelevantContext(message, db, lastCategory);
    meta.objekt = named?.nazivi?.join(', ') || blizu || null;
    const msgLower = message.toLowerCase();
    // Jezik odgovora: ako je poruka JASNO na stranom jeziku (EN/DE), poštuj detekciju
    // (prebacivanje jezikom unosa). Inače koristi jezik sučelja koji je klijent poslao
    // (npr. odabran zastavom), a tek onda default hrvatski.
    const detected = detectLang(message);
    const lang = detected !== 'hr'
      ? detected
      : (['hr', 'en', 'de'].includes(clientLang) ? clientLang : 'hr');
    const t = TR[lang] || TR.hr;

    // Pitanja izvan teme (sport u svijetu, politika, programiranje…) — dosljedno odbijanje bez modela
    if (isOffTopic(msgLower)) {
      meta.ruta = 'izvan_teme';
      return res.status(200).json({ reply: offTopicReply(lang), category: null, suggestions: lang === 'hr' ? getSuggestions(null) : [], items: [], images: [], lang });
    }

    // Vremenski upit
    const isWeatherQuery = ['prognoz', 'forecast', 'wetter', 'vremensku prognozu'].some(k => msgLower.includes(k))
      || (['kakvo', 'kako', 'hoće', 'biti', 'temperatura'].filter(k => msgLower.includes(k)).length >= 2 && ['vrij', 'tempera', 'kišno', 'sunčano'].some(k => msgLower.includes(k)));
    if (isWeatherQuery && lang === 'hr') {
      let reply;
      if (weather && weather.temperature != null) {
        // Bot IMA vrijeme uživo (Open-Meteo, /api/weather) — odgovori stvarnim podacima
        reply = `${weather.icon || '🌡️'} Trenutno u Slavonskom Brodu: **${weather.temperature}°C**`
          + (weather.opis ? `, ${weather.opis}` : '')
          + (weather.windspeed != null ? `, vjetar ${weather.windspeed} km/h` : '') + '.';
        if (Array.isArray(weather.forecast) && weather.forecast.length) {
          reply += `\n\n**Prognoza za sljedeće dane:**`;
          weather.forecast.slice(0, 5).forEach(f => {
            reply += `\n${f.icon || ''} ${f.dan} (${f.datum}): ${f.tmin}–${f.tmax}°C, ${f.opis}`
              + (f.kisa ? `, kiša ${f.kisa}%` : '');
          });
        }
        reply += `\n\nℹ️ Izvor: Open-Meteo. Za detaljnu prognozu: [meteo.hr](https://meteo.hr).`;
      } else {
        reply = `Trenutačno nemam dohvaćene vremenske podatke. Za prognozu:\n🌤️ [meteo.hr](https://meteo.hr) — Državni hidrometeorološki zavod\n🌡️ [Weather.com Slavonski Brod](https://weather.com/hr-HR/weather/today/l/Slavonski+Brod)`;
      }
      meta.ruta = 'vrijeme';
      return res.status(200).json({ reply, category: lastCategory || null, suggestions: getSuggestions(lastCategory), images: [] });
    }

    const isRecommendationQuery = ['preporuč', 'savjetuješ', 'savjet', 'što bi', 'sto bi', 'koji bi', 'predloži', 'predlaž', 'predlož', 'preporuk', 'recommend', 'suggest', 'advice', 'what would you', 'empfehl', 'vorschlag'].some(k => msgLower.includes(k));
    const isDetailQuery = ['zanima me više', 'reci mi više', 'više o', 'više informacij', 'detaljn', 'tko je', 'što je to', 'govori mi o', 'ispričaj mi', 'objasni mi', 'tell me more', 'more about', 'details about', 'who is', 'what is', 'explain', 'erzähl mir mehr', 'mehr über'].some(k => msgLower.includes(k));

    // Direktno listanje (tabovi, brzi gumbi) → uvijek template s karticama
    // Cijeli popis kategorije samo na klik kategorije (točan tekst taba) ili izričit zahtjev za svim objektima.
    // Konkretno pitanje ("Gdje ručati tradicionalnu slavonsku hranu?") ide modelu s najviše 6 kartica.
    const TAB_TEKSTOVI = [
      'što vidjeti u slavonskom brodu?', 'gdje ručati u slavonskom brodu?', 'koja događanja se održavaju?',
      'smještaj u slavonskom brodu', 'izleti iz slavonskog broda', 'sport i rekreacija u slavonskom brodu',
      'kupovina u slavonskom brodu', 'korisne informacije o slavonskom brodu',
    ];
    const isTabRequest = TAB_TEKSTOVI.includes(msgLower.trim());
    const isDirectListingRequest = isTabRequest || /\b(svi|sve|svih|popis|pregled svih|nabroji)\s+(restoran|hotel|smješt|smjest|objekt|znamenitost|lokal|apartman)|show me all|list all|all restaurants|all hotels|alle restaurants|alle hotels/.test(msgLower);

    // Pitanja o uvjetima, aktivnostima, vremenu → uvijek AI (s vremenskim kontekstom)
    const isActivityQuery = [
      'mogu li', 'da li', 'je li', 'hoće li', 'može li', 'vrijedi li', 'isplati li',
      'što raditi', 'što posjetiti', 'što preporučuješ', 'za vikend', 'sutra', 'ovaj tjedan',
      'can i', 'is it', 'will it', 'should i', 'worth it', 'what to do',
      // Planiranje dana/večeri i budžet → AI (ne instant popis)
      'večeras', 'veceras', 'noćas', 'nocas', 'danas', 'aktivnost', 'izać', 'izlaz', 'zabav',
      'razumn', 'povolj', 'jeftin', 'budžet', 'budzet', 'tonight', 'today', 'cheap', 'budget',
      'heute', 'günstig', 'guenstig'
    ].some(k => msgLower.includes(k));

    const conversationHistory = Array.isArray(history) ? history : [];
    // Konverzacijski mod: history >= 2 ILI activity pitanje — ali NE ako je direktno listanje
    // Pitanje o cijeni jela (npr. "Koliko košta pizza u Orozu?") mora ići AI-ju s cjenikom,
    // ne na instant popis svih restorana.
    const isPriceQuery = isPriceQuestion(msgLower) || isHotelPriceQuestion(msgLower);
    // Pitanje o konkretnom hotelu (npr. "Ima li Hotel Central parking?") → AI s podacima s weba hotela
    const isHotelDetailQuery = spomenutiHoteli(msgLower).length > 0;
    // Slobodno napisano, složeno pitanje (npr. "Koju aktivnost predlažeš za večeras i gdje da večeram
    // po razumnoj cijeni?") traži odgovor, ne popis — čak i kad je kategorija ostala aktivna od klika na tab.
    const isFreeFormQuestion = msgLower.split(/\s+/).filter(Boolean).length >= 7;
    const isConversationalMode = (conversationHistory.length >= 2 || isActivityQuery || isRecommendationQuery || isFreeFormQuestion || isPriceQuery || isHotelDetailQuery) && !isDirectListingRequest;
    // Planiranje posjeta (vikend, obitelj, preporuka) → model s datumom i sezonom, ne gotov predložak
    const isPlanningQuery = isRecommendationQuery || isActivityQuery || /vikend|weekend|wochenende|dolazim|dolazimo|planiram|planiramo|we are coming|i'?m coming|wir kommen/.test(msgLower);
    // Filtar po svojstvu (parking, ljubimci, pristupačnost, djeca) uz smještaj
    const svojstvo = svojstvoUpit(msgLower, intent || category);

    const isGeneralKnowledgeQuery = ['kako se priprema', 'kako se kuha', 'recept', 'recepti', 'sastojci', 'kultura', 'tradicija', 'običaj', 'folklor', 'porijeklo', 'legenda', 'kako doći', 'how to make', 'how to cook', 'recipe', 'ingredients', 'tradition', 'culture', 'how to get', 'wie macht man', 'wie kommt man', 'rezept', 'klima', 'valuta', 'govore li', 'koji jezik', 'vegetar', 'vegan'].some(k => msgLower.includes(k));

    // Kafići i barovi → instant popis s fotografijama s Google Mapsa
    // (složena/konverzacijska pitanja, npr. "koji kafić blizu Tvrđave radi nedjeljom", idu AI-ju)
    const isBarQuery = /\bbar(ovi|ova|u|a|om)?\b|kafić|kafic|kavan|caffe|\bcafe\b|kafe\b|na kavu|na kavicu|na piće|na pice|pivnic|\bpub\b|craft|coffee|\bbars?\b|kneipe|\bkaffee/.test(msgLower);
    // Pitanje s uvjetom (lokacija, radno vrijeme, terasa…) traži izbor, ne cijeli popis → AI s popisom kafića
    const isBarFilterQuery = /uz savu|savu|korz|\bkej|blizu|u blizini|centr|tvrđav|tvrdav|do kasno|kasno|radi |rade |otvoren|nedjelj|subot|petk|teras|djec|podvinj|varoš|vinogor|utakmic|prijenos|kuglan|pikado|rock|kviz|mirn|tih/.test(msgLower);
    if (isBarQuery && !isBarFilterQuery && !isConversationalMode && !isPriceQuery && lang === 'hr') {
      const sviBarovi = getCategoryItems('barovi');
      meta.ruta = 'popis';
      const items = sviBarovi.slice(0, 15);
      if (items.length) {
        return res.status(200).json({
          reply: `☕🍺 **Kafići i barovi u Slavonskom Brodu**\n\n${items.length} najbolje ocijenjenih na Google Mapsu (od ${sviBarovi.length} u bazi) — s radnim vremenom. Kliknite 🗺 Karta za navigaciju.\n\nTražite nešto određeno? Pitajte npr. *„kafić na Korzu“*, *„gdje do kasno subotom“* ili *„kafić uz Savu“*.`,
          category: 'gastronomija',
          suggestions: getSuggestions('barovi'),
          items,
          images: []
        });
      }
    }

    // FAQ pre-gen blokovi (preskaču se za pitanja o cijenama jela/pića — njih odgovara AI s cjenikom)
    // Imenovani objekt, filtar po svojstvu i parking idu modelu s podacima iz baze (ne gotovom tekstu)
    if (!isPriceQuery && !isHotelDetailQuery && !named && !svojstvo && intent !== 'parking') {
      const ml = msgLower;
      const ljeto = uSezoni([6, 7, 8, 9]);
      let faqReply = null;

      // 1. TURISTIČKA ZAJEDNICA / TIC
      if (!faqReply && (ml.includes('turistič') || ml.includes('info centar') || ml.includes('info punkt') || ml.includes('tourist info') || ml.includes('tz slavonski') || ml.includes('tz brod') || ml.includes('turistički ured') || ml.includes('tic '))) {
        faqReply =
          '🏢 **Turistička zajednica Grada Slavonskog Broda**\n\n' +
          '📍 Trg pobjede 28/I, 35000 Slavonski Brod\n' +
          '📞 +385 35 447 721\n' +
          '✉️ info@tzgsb.hr\n' +
          '[Otvori na karti](https://www.google.com/maps/search/?api=1&query=Turisticka+zajednica+Slavonski+Brod)\n' +
          '[Više informacija](https://www.tzgsb.hr)\n\n' +
          '---\n\n' +
          '🗺️ **Turistički informativni centar (TIC)**\n\n' +
          '📍 Trg Ivane Brlić Mažuranić 7a, 35000 Slavonski Brod\n' +
          '🕐 Radno vrijeme: **svaki dan 10:00–17:00**\n' +
          '📞 +385 35 203 696\n' +
          '✉️ tic@tzgsb.hr\n' +
          '[Otvori na karti](https://www.google.com/maps/search/?api=1&query=Turisticki+informativni+centar+Slavonski+Brod+Trg+Ivane+Brlic+Mazuranic)';
      }

      // 2. TVRĐAVA BROD
      if (!faqReply && (ml.includes('tvrđava') || ml.includes('tvrdava') || ml.includes('fortress') || ml.includes('festung') || ml.includes('tvrdjava'))) {
        faqReply =
          '🏰 **Tvrđava Brod — Slavonski Brod**\n\n' +
          'Jedna od najvećih i najočuvanijih baroknih tvrđava u jugoistočnoj Europi! Izgrađena po nalogu Habsburga 1715.–1780. godine.\n\n' +
          '📍 Trg Ivane Brlić-Mažuranić, 35000 Slavonski Brod\n' +
          '🕐 Vanjski prostori dostupni cijele godine\n' +
          '💶 Vanjske površine — **besplatno**\n' +
          '[Otvori na karti](https://www.google.com/maps/search/?api=1&query=Tvrdava+Brod+Slavonski+Brod)\n\n' +
          '🎭 Svake godine u tvrđavi se održava **Brodsko kolo** — najdugovječnija smotra folklora u Hrvatskoj!';
      }

      // 3. BRODSKO KOLO
      if (!faqReply && (ml.includes('brodsko kolo') || ml.includes('kolo') && ml.includes('brod') || ml.includes('smotra folklora') || ml.includes('folklor'))) {
        faqReply =
          '🎭 **Brodsko kolo — Slavonski Brod**\n\n' +
          'Najdugovječnija smotra folklora u Republici Hrvatskoj — od **1966. godine**!\n\n' +
          '📅 Svake godine u **lipnju** (tradicionalno treći vikend)\n' +
          '📍 Tvrđava Brod i centar Slavonskog Broda\n\n' +
          '🌍 Više od **5.000 folkloraša** iz cijelog svijeta nastupa na pozornicama tvrđave.\n' +
          'Spektakularan festival pod zvjezdanim nebom!\n\n' +
          '[Više informacija](https://www.tzgsb.hr)';
      }

      // 4. BESPLATNO
      if (!faqReply && (ml.includes('besplatno') || ml.includes('besplatn') || ml.includes('bez naplate') || ml.includes('što ne košta') || (ml.includes('free') && (ml.includes('brod') || ml.includes('što') || ml.includes('sto'))))) {
        faqReply =
          '🎁 Besplatni sadržaji u Slavonskom Brodu:\n\n' +
          '🏰 **Tvrđava Brod** — Vanjske površine otvorene cijele godine, besplatno\n' +
          '[Otvori na karti](https://www.google.com/maps/search/?api=1&query=Tvrdava+Brod+Slavonski+Brod)\n\n' +
          '🚶 **Kej (Šetalište uz Savu)** — 3+ km uređene šetnice uz rijeku, besplatno\n\n' +
          (ljeto ? '🏖️ **Poloj** — Riječna plaža uz Savu s piknik mjestima, besplatno\n\n' : '') +
          '🅿️ **Parkiranje** — u I. zoni (centar, oko Tvrđave) nedjeljom i blagdanima besplatno; besplatna parkirališta: Borovska ul. (uz Dom zdravlja), Andrije Štampara 25 (uz bolnicu)\n\n' +
          'ℹ️ Za ulaznice u Muzej Brodskog Posavlja obratite se:\n📞 +385 35 447 721 | [tzgsb.hr](https://www.tzgsb.hr)';
      }

      // 5. ZA DJECU / OBITELJ
      // Planiranje ("dolazim ovaj vikend s obitelji, što preporučuješ?") ide modelu s datumom i sezonom
      if (!faqReply && !isPlanningQuery && (ml.includes('djec') || ml.includes('dijete') || ml.includes('obitelj') || ml.includes('kids') || ml.includes('children') || ml.includes('family') || ml.includes('kinder') || ml.includes('s djecom'))) {
        // Svaka stavka nosi mjesece u kojima je aktualna (prosinac ≠ bazen, plaža, Brodsko kolo)
        const stavke = [
          ['🏰 **Tvrđava Brod** — Ogroman prostor za istraživanje, bastioni i hodnici, djeci jako zanimljivo!', null],
          ['🎄 **Advent u Slavonskom Brodu** — Kuća Djeda Božićnjaka i klizalište u Tvrđavi, program za djecu na Korzu', [12]],
          ['🏊 **Gradski bazen** — Otvoreni bazen ljeti za sve uzraste', [6, 7, 8]],
          ['🏖️ **Poloj** — Riječna plaža uz Savu, dječja igrališta i atletska staza', [6, 7, 8, 9]],
          ['🚴 **Kej (Šetalište uz Savu)** — Bicikliranje i šetnja uz rijeku (3+ km)', [4, 5, 6, 7, 8, 9, 10]],
          ['🎭 **Brodsko kolo (lipanj)** — Međunarodni folklor — djeca obožavaju!', [5, 6]],
          ['📚 **Muzej Brodskog Posavlja** — Edukativno za sve uzraste', null],
          ['🎻 **Muzej tambura** u Tvrđavi — glazbene radionice i instrumenti', null],
        ].filter(([, mj]) => uSezoni(mj)).map(([txt]) => txt);
        faqReply =
          '👨‍👩‍👧 Slavonski Brod s djecom i obitelju:\n\n' + stavke.join('\n\n');
      }

      // 6. PLAN POSJETA / KOLIKO DUGO
      if (!faqReply && (ml.includes('koliko dugo') || ml.includes('koliko vremena') || ml.includes('koliko sati') || ml.includes('how long') || ml.includes('wie lange') || ml.includes('plan posjeta') || ml.includes('vikend plan') || ml.includes('jednodnevni') || (ml.includes('koliko') && (ml.includes('sati') || ml.includes('dana'))))) {
        faqReply =
          '🗺️ Preporučeni plan obilaska Slavonskog Broda:\n\n' +
          '⏱️ **Poludnevni posjet (3–4 sata):**\n' +
          '✅ Tvrđava Brod — obilazak i fotografiranje\n' +
          '✅ Kej (Šetalište uz Savu)\n' +
          '✅ Centar — Trg Ivane Brlić Mažuranić, kavane i Korzo\n\n' +
          '☀️ **Cijeli dan (6–8 sati):**\n' +
          '✅ Sve gore + Muzej Brodskog Posavlja\n' +
          '✅ Ručak s fiš-paprikašem u restoranu uz Savu\n' +
          (ljeto ? '✅ Poloj (riječna plaža) ili bicikliranje uz Kej\n\n' : '✅ Šetnja Kejom uz Savu\n\n') +
          '🏕️ **Vikend u Slavonskom Brodu:**\n' +
          '✅ Sve gore + Đakovo (35 km) — katedrala i lipicaneri\n\n' +
          '💡 Više informacija: [tzgsb.hr](https://www.tzgsb.hr)';
      }

      // 7. SUVENIRI
      if (!faqReply && (ml.includes('suvenir') || ml.includes('souvenir') || ml.includes('poklon') || ml.includes('gift') || ml.includes('lokalni proizvod') || ml.includes('suvenirnic'))) {
        faqReply =
          '🎁 Suveniri i lokalni proizvodi iz Slavonskog Broda:\n\n' +
          '🗺️ **Turističko-informativni centar (TIC)**\n' +
          '📍 Trg Ivane Brlić Mažuranić 7a, 35000 Slavonski Brod\n' +
          'Suveniri s motivima Tvrđave Brod i Brodskog kola mogu se kupiti u TIC-u.\n\n' +
          '🌿 **Gradska tržnica** — Domaći OPG proizvodi:\n' +
          'Med, sir, sezonsko voće i povrće, jaja\n\n' +
          '🥩 **Slavonski kulen** — Zaštićena oznaka izvornosti, savršen poklon!\n' +
          '🍷 **Kutjevačka vina** — Graševina i rizling iz Kutjeva (50 km)\n' +
          '🥃 **Domaća rakija** — Šljivovica iz posavskih domaćinstava';
      }

      // 8. VLAK / KOLODVOR
      if (!faqReply && (ml.includes('vlak') || ml.includes('train') || ml.includes('zug') || ml.includes('željeznic') || ml.includes('zeleznic') || ml.includes('kolodvor') || ml.includes('hž') || ml.includes('hz') || ml.includes('hžpp') || ml.includes('hzpp'))) {
        faqReply =
          '🚂 **Vlak iz Slavonskog Broda**\n\n' +
          '📍 **Kolodvor Slavonski Brod**\n' +
          'Trg Josipa Langa 1, 35000 Slavonski Brod\n' +
          '[Otvori na karti](https://www.google.com/maps/search/?api=1&query=Zeljeznicki+kolodvor+Slavonski+Brod)\n\n' +
          '🗺️ **Glavne linije:**\n' +
          '• **Slavonski Brod → Zagreb** — direktna linija, ~2h 30min\n' +
          '• **Slavonski Brod → Osijek** — direktna linija, ~2h\n' +
          '• **Slavonski Brod → Split** — s presedom u Zagrebu\n\n' +
          '📅 Vozni red i karte: [hzpp.hr](https://www.hzpp.hr)\n' +
          '📞 HŽ info: **060 333 444**';
      }

      // 9. AUTOBUS / BUS STANICA
      if (!faqReply && (ml.includes('autobus') || ml.includes('autobusn') || ml.includes('bus stanica') || ml.includes('autobusna stanica') || ml.includes('akz') || (ml.includes('bus') && !ml.includes('vlak')))) {
        faqReply =
          '🚌 **Autobusni prijevoz iz Slavonskog Broda**\n\n' +
          '📍 **Autobusni kolodvor Slavonski Brod**\n' +
          'Petra Krešimira IV, 35000 Slavonski Brod\n' +
          '[Otvori na karti](https://www.google.com/maps/search/?api=1&query=Autobusni+kolodvor+Slavonski+Brod)\n\n' +
          '🗺️ **Linije:**\n' +
          '• Zagreb, Osijek, Đakovo, Vinkovci, Split i ostali gradovi\n' +
          '• Lokalne linije po Brodsko-posavskoj županiji\n\n' +
          '📅 Vozni red: [akz.hr](https://www.akz.hr) ili [getbybus.com](https://getbybus.com)\n' +
          '📞 Kolodvor: **035 280 824**';
      }

      // 11. KONTAKT / OPĆE
      if (!faqReply && (ml.includes('kontakt') || ml.includes('contact') || ml.includes('telefon tz') || ml.includes('email tz') || ml.includes('info o brodu') || ml.includes('informacije o brodu'))) {
        faqReply =
          'ℹ️ Kontakt i informacije o Slavonskom Brodu:\n\n' +
          '🏢 **Turistička zajednica Grada Slavonskog Broda**\n' +
          '📍 Trg pobjede 28/I, 35000 Slavonski Brod\n' +
          '📞 +385 35 447 721\n' +
          '✉️ info@tzgsb.hr\n' +
          '[Više informacija](https://www.tzgsb.hr)';
      }

      // 12. NOĆNI ŽIVOT — barovi i klubovi
      if (!faqReply && (ml.includes('noćni') || ml.includes('nocni') || ml.includes('klub') || ml.includes('izlaz') || ml.includes('provod') || ml.includes('party') || ml.includes('nightlife') || ml.includes('disco') || ml.includes('cocktail') || ml.includes('kokteli'))) {
        faqReply =
          '🍺 **Noćni život u Slavonskom Brodu**\n\n' +
          '**Barovi do kasno:**\n' +
          '🍺 Beer House (Kuća Piva) — Ul. Ante Starčevića 17, pet–sub do 03 h\n' +
          '🍻 Pipabar (craft pivo) — Ul. Petra Krešimira IV 12, pet–sub do 01 h\n' +
          '🍸 Soho bar — Trg I. B. Mažuranić 3, subotom do 02 h\n' +
          '⚓ Navigator — Trg I. B. Mažuranić 13Z, pet–sub do 01 h\n\n' +
          '**Noćni klubovi:**\n' +
          '🎭 Disco Club Alfa — Ul. Ante Starčevića 19, čet–sub do 05 h\n' +
          '💥 BoomBar — Ul. Ivana Filipovića 8, pet–sub do 02 h\n' +
          '🌙 Sens — Trg I. B. Mažuranić 3 (Korzo), pet–sub do 04 h\n' +
          '🎶 Klub Rupa — Trg I. B. Mažuranić 5 (Korzo), pet–sub do 02 h\n' +
          '💃 HedonicCLUB — Ul. Matije Mesića 8\n' +
          '🎪 Central Club\n\n' +
          'Za aktualni program pratite stranice klubova na društvenim mrežama ili upitajte TIC:\n' +
          '📞 +385 35 203 696 | tic@tzgsb.hr';
      }

      // 13. PRISTUPAČNOST
      if (!faqReply && (ml.includes('invalid') || ml.includes('pristupačn') || ml.includes('kolica') || ml.includes('wheelchair') || ml.includes('accessible') || ml.includes('hendikep'))) {
        faqReply =
          '♿ Pristupačnost u Slavonskom Brodu:\n\n' +
          '✅ **Kej (Šetalište uz Savu)** — Ravna, asfaltirana staza, pogodna za kolica\n' +
          '✅ **City Colosseum** — Tržni centar, lift i parking za invalide\n' +
          '✅ **Supernova** — Moderni tržni centar, potpuno pristupačan\n' +
          '✅ **Trg Ivane Brlić Mažuranić** — Središnji gradski trg, bez prepreka\n\n' +
          'Za detalje o pristupačnosti Tvrđave i muzeja:\n' +
          '📞 **+385 35 447 721**\n' +
          '✉️ info@tzgsb.hr | [tzgsb.hr](https://www.tzgsb.hr)';
      }

      if (faqReply && lang === 'hr') {
        return res.status(200).json({
          reply: faqReply,
          category: category || 'opcenito',
          suggestions: getSuggestions(category || 'opcenito'),
          images: []
        });
      }
    }

    // === Strukturirani odgovor (bez AI — brzo) ===
    // Prethodna kategorija već je uzeta u getRelevantContext samo za nastavna pitanja bez vlastite teme
    const resolvedCat = category;

    // O gradu — template bez AI (samo hrvatski; za EN/DE ide na AI koji odgovara na tom jeziku)
    if (resolvedCat === 'opcenito' && !isConversationalMode && !isDetailQuery && lang === 'hr') {
      const s = scrapedContent || {};
      const o = s.o_nama || {};
      const gradOpis = o.grad_opis ? o.grad_opis.substring(0, 500) : '';
      const reply =
        `🏙️ **Slavonski Brod — O gradu**\n\n` +
        `📍 Grad na lijevoj obali rijeke Save, uz granicu s Bosnom i Hercegovinom\n` +
        `👥 Oko 44.000 stanovnika | Brodsko-posavska županija\n` +
        `🗺️ 200 km od Zagreba | 100 km od Osijeka\n\n` +
        (gradOpis ? `${gradOpis}\n\n` : '') +
        `**Kontakt i informacije:**\n` +
        `🏢 Turistička zajednica Grada Slavonskog Broda\n` +
        `📍 Trg pobjede 28/I, 35000 Slavonski Brod\n` +
        `📞 [+385 35 447 721](tel:+38535447721)\n` +
        `✉️ info@tzgsb.hr\n` +
        `🌐 [tzgsb.hr](https://www.tzgsb.hr)\n\n` +
        `🏛️ Grad osnovan u rimsko doba (Marsonia), danas poznat po **Tvrđavi Brod** i **Brodskom kolu** — najdugovječnijoj smotri folklora u Hrvatskoj.`;
      return res.status(200).json({
        reply,
        category: 'opcenito',
        suggestions: ['🏰 Tvrđava Brod?', '🍽️ Gdje ručati?', '🎭 Brodsko kolo — kada?'],
        items: [],
        images: []
      });
    }

    const items = getCategoryItems(resolvedCat);

    if (items.length > 0 && isDirectListingRequest && !named && !svojstvo && !(isBarQuery && isBarFilterQuery) && !isGeneralKnowledgeQuery && lang === 'hr') {
      const intros = {
        gastronomija: `🍽️ **Restorani u Slavonskom Brodu** (${items.length} registriranih objekata pri TZ)\n\nSlavonski Brod poznata je po bogatoj slavonskoj kuhinji — kulenu, čobancu i fiš-paprikašu. Evo svih restorana:`,
        smjestaj:     `🏨 **Smještaj u Slavonskom Brodu** (${items.length} objekata)\n\nHoteli, pansioni i apartmani registrirani pri Turističkoj zajednici — s fotografijama:`,
        znamenitosti: `🏛️ **Kulturna baština Slavonskog Broda** (${items.length} lokacija)\n\nGlavna atrakcija je **Tvrđava Brod** — jedna od najvećih baroknih tvrđava u ovom dijelu Europe. Evo svih lokacija:`,
        priroda:      `🌿 **Turističke atrakcije i rekreacija** (${items.length} lokacija)\n\nSlavonski Brod nudi raznovrsne mogućnosti za aktivan odmor uz rijeku Savu i u okolnoj prirodi:`,
        sport:        `🏃 **Sport i rekreacija u Slavonskom Brodu** (${items.length} lokacija):`,
        okolica:      `🗺️ **Izleti iz Slavonskog Broda** (${items.length} preporučenih destinacija)\n\nSlavonski Brod idealno je polazište za jednodnevne izlete. Kliknite na 🌐 Web za više informacija ili 🗺 Karta za navigaciju:`,
      };
      const intro = intros[resolvedCat] || `📍 **${items.length} lokacija** u Slavonskom Brodu:`;

      const suggPool = {
        gastronomija: ['Koji restoran ima slavonski kulen?', 'Gdje je fiš-paprikaš?', 'Terasa uz Savu?', 'Preporuka za večeru?', 'Gdje ručati s djecom?', 'Koji restorani rade nedjeljom?'],
        smjestaj:     ['Koji hotel je najbliži centru?', 'Ima li apartmana uz Savu?', 'Parkiranje uz hotel?', 'Najbliži hotel Tvrđavi?', 'Ima li hostela u gradu?', 'Jeftiniji smještaj?'],
        znamenitosti: ['Radno vrijeme Tvrđave?', 'Što je Living History?', 'Kuća Brlićevih — info?', 'Gdje kupiti ulaznice?', 'Muzej tambure — gdje?', 'Vođene ture po gradu?'],
        priroda:      ['Biciklistička staza uz Savu?', 'Gdje ići ribolovom?', 'Poloj — šetnica uz Savu?', 'Dilj gora — planinarenje?', 'Posavska biciklistička ruta?', 'Lov u BPŽ?'],
        sport:        ['Teniski tereni u gradu?', 'Sportska dvorana Vijuš?', 'Plivanje — bazeni?', 'Jogging staze?', 'Sportski centri?'],
        okolica:      ['Kako do Đakova?', 'Vinkovci — što posjetiti?', 'Osijek od Broda?', 'Kutjevo vina — izlet?', 'Bosanski Brod — prijelaz?', 'Dilj gora — planinarenje?'],
      };
      const pool = suggPool[resolvedCat] || getSuggestions(resolvedCat);
      // Odaberi 3 sugestije na temelju duljine poruke kao pseudo-randomizator
      const offset = message.length % Math.max(1, pool.length - 2);
      meta.ruta = 'popis';
      const suggestions = pool.slice(offset, offset + 3).concat(pool.slice(0, Math.max(0, 3 - (pool.length - offset)))).slice(0, 3);

      return res.status(200).json({
        reply: intro,
        category: resolvedCat,
        suggestions,
        items,
        images: []
      });
    }

    // === AI odgovor (za konverzacijska i složena pitanja) ===
    // OPTIMIZACIJA konteksta: prije se u razgovornom/općem modu slala CIJELA baza
    // (velik, spor i skup zahtjev → rizik od timeouta/504). Sada šaljemo samo
    // ciljani kontekst kategorije + bazne gradske podatke, uz gornju granicu.
    let contextData = (resolvedCat && CATEGORY_CONTEXTS[resolvedCat])
      ? CATEGORY_CONTEXTS[resolvedCat](db)
      : { grad: db.grad, opcenito: db.opcenito };
    if (isGeneralKnowledgeQuery) {
      contextData = { ...contextData, opcenito: db.opcenito, lokalna_kuhinja: db.lokalna_kuhinja };
    }
    let contextStr = JSON.stringify(stripImages(contextData), null, 1);
    const MAX_CTX_CHARS = 9000;
    if (contextStr.length > MAX_CTX_CHARS) {
      contextStr = contextStr.slice(0, MAX_CTX_CHARS) + '\n… (skraćeno radi brzine)';
    }
    const parkingInfo = resolvedCat === 'parking' ? buildParkingSection(blizu) : { section: '', items: [] };
    const svojstvoInfo = svojstvo ? buildSvojstvoSection(svojstvo) : null;
    const scrapedSection = buildScrapedSection(resolvedCat, message)
      + (wantsCjenik(message.toLowerCase(), resolvedCat) && !isHotelPriceQuestion(message.toLowerCase()) ? buildCjenikSection() : '')
      + buildHoteliSection(message.toLowerCase(), resolvedCat)
      + ((resolvedCat === 'gastronomija' || isBarQuery || isActivityQuery) ? buildBaroviSection() : '')
      // Planiranje večeri/dana uz drugu kategoriju (npr. večera) → dodaj i aktualna događanja
      + (resolvedCat !== 'dogadanja' && /večeras|veceras|noćas|nocas|danas|sutra|vikend|aktivnost|izać|izlaz|zabav|tonight|today|weekend|heute|wochenende/.test(message.toLowerCase())
          ? buildScrapedSection('dogadanja', message) : '')
      // Imenovani objekt: puni zapis iz baze (radno vrijeme, ulaznice, kontakt, oznaka "provjeriti")
      + (named ? `\n\nTRAŽENI OBJEKT${named.nazivi.length > 1 ? 'I' : ''} (zapis iz baze — jedini dopušteni izvor za radno vrijeme, ulaznice i kontakt):\n`
          + named.nazivi.map(n => JSON.stringify((db.znamenitosti || []).find(z => z.naziv === n) || karticaObjekta(n) || { naziv: n, napomena: 'nema zapisa u bazi' })).join('\n')
          + (named.genericki ? `\n(Gost nije naveo koji ${/galerij|gallery|galerie/.test(msgLower) ? 'galeriju' : 'muzej'} — odgovori za glavni (prvi) i spomeni ostale.)` : '') : '')
      + (resolvedCat === 'parking' ? parkingInfo.section : '')
      + (svojstvoInfo ? svojstvoInfo.section : '')
      // Planiranje posjeta / događanja: što je aktualno ovaj mjesec, što nije (bez ljetnih sadržaja zimi)
      + ((isPlanningQuery || resolvedCat === 'dogadanja' || !resolvedCat) ? buildSezonaSection() : '')
      + ((isPlanningQuery && !resolvedCat) ? `\n\nZNAMENITOSTI I USTANOVE KULTURE (iz baze):\n${(db.znamenitosti || []).map(z => `• ${z.naziv}${z.adresa ? ` — ${z.adresa}` : ''}`).join('\n')}` : '');

    const langInstruction = lang === 'en'
      ? 'The user is writing in English. Respond in English.'
      : lang === 'de'
      ? 'Der Benutzer schreibt auf Deutsch. Antworte auf Deutsch.'
      : 'Korisnik piše na hrvatskom. Odgovaraj na hrvatskom.';

    // Pripremi weather/datum kontekst za AI
    const now = new Date();
    const MONTHS = ['siječanj','veljača','ožujak','travanj','svibanj','lipanj','srpanj','kolovoz','rujan','listopad','studeni','prosinac'];
    const DAYS   = ['nedjelja','ponedjeljak','utorak','srijeda','četvrtak','petak','subota'];
    const datumStr = weather?.datum || `${now.getDate()}. ${MONTHS[now.getMonth()]} ${now.getFullYear()}.`;
    const danStr   = weather?.dan   || DAYS[now.getDay()];

    let weatherCtx = `\nTrenutni datum: ${danStr}, ${datumStr}\nSezona: ${['prosinac','siječanj','veljača'].includes(MONTHS[now.getMonth()]) ? 'zima' : ['ožujak','travanj','svibanj'].includes(MONTHS[now.getMonth()]) ? 'proljeće' : ['lipanj','srpanj','kolovoz'].includes(MONTHS[now.getMonth()]) ? 'ljeto' : 'jesen'}`;
    if(weather?.temperature != null){
      weatherCtx += `\nAktualno vrijeme u Slavonskom Brodu: ${weather.icon||''} ${weather.temperature}°C, ${weather.opis||''}, vjetar ${weather.windspeed} km/h`;
    }
    if(weather?.forecast?.length){
      weatherCtx += `\nPrognoza za sljedećih dana:`;
      weather.forecast.slice(0,5).forEach(f => {
        weatherCtx += `\n  ${f.dan} (${f.datum}): ${f.icon} ${f.tmin}–${f.tmax}°C, ${f.opis}${f.kisa ? `, kiša ${f.kisa}%` : ''}`;
      });
    }

    // Sistemski prompt u DVA bloka radi prompt cachinga:
    //  1) STABILNI blok (persona + stroge činjenice + pravila) — bajt-identičan u
    //     svakom upitu → Anthropic ga kešira (cache_control), pa se na sljedećim
    //     upitima naplaćuje ~10x jeftinije i brže obradi.
    //  2) DINAMIČKI blok (vrijeme, jezik, kontekst kategorije) — mijenja se po upitu,
    //     zato ide NAKON keširanog bloka (cache je prefiks-podudaranje).
    const systemStable = `Ti si stručni turistički asistent za grad Slavonski Brod (Hrvatska). Pomažeš posjetiteljima pronaći informacije o znamenitostima, gastronomiji, smještaju, događanjima i svemu što Slavonski Brod nudi.

Činjenice uzimaš isključivo iz podataka koje dobiješ u ovom upitu (baza i odjeljci ispod). Opće znanje smiješ koristiti samo za opise, povijest i kulturu — nikad za radna vremena, cijene, telefone, adrese ni datume. Budi prijateljski, topao i informativan. Koristi markdown (bold, bullet točke, linkovi na Google Maps).

STROGI FAKTOGRAFSKI PODACI — NIKAD NE IZMIŠLJAJ, KORISTI SAMO OVO:

🔴 ZABRANJENO (ne postoji ili je pogrešno — NIKAD ne koristi):
- "Avenue Mall" — NE POSTOJI u Slavonskom Brodu
- "City Club" — NE POSTOJI u Slavonskom Brodu
- "Crljenka" — NE POSTOJI; "Etno-selo Crljen" (Podvinje) je TRAJNO ZATVORENO — NE preporučuj posjet
- "Jezero Petnja" i "Prirodni rezervat Gajna" — NISU u destinaciji Slavonski Brod-Posavina — NE preporučuj ih
- "Brodska Brodilica", "Festival Posavine", "Slavonska fešta" — te manifestacije NE POSTOJE / ne održavaju se
- "Župna crkva Presvetog Srca Isusova" — NE POSTOJI u SB
- "Brodska riva" — pogrešan naziv, ispravno je "Kej"
- "Šuma Poloj" — Poloj je RIJEČNA PLAŽA, ne šuma
- "Trg pobjede je središnji gradski trg" — POGREŠNO; središnji trg je Trg Ivane Brlić Mažuranić
- "Korzo na Trgu pobjede" — POGREŠNO; Korzo je na Trgu Ivane Brlić Mažuranić
- Na Trgu pobjede nema restorana (samo jedan kafić u sklopu hotela Park)

✅ ISPRAVNI NAZIVI I ČINJENICE:
- **TIC** (Turistički informativni centar): Trg Ivane Brlić Mažuranić 7a | tel. +385 35 203 696 | tic@tzgsb.hr | radi svaki dan 10:00–17:00. OVDJE se kupuju SUVENIRI (s motivima Tvrđave Brod i Brodskog kola).
- **TZ** (Turistička zajednica područja „Slavonski Brod-Posavina"): Trg pobjede 28/I | tel. +385 35 447 721 | info@tzgsb.hr — SJEDIŠTE turističke zajednice (administracija), NIJE prodajno mjesto suvenira ni info šalter.
- **Palača Horvat**: Ulica Ante Starčevića 8 (prizemlje) — kulturno-povijesna zgrada u centru SB
- **Kej** = Šetalište uz rijeku Savu (ne "Brodska riva")
- **Poloj** = riječna plaža uz Savu, s piknik mjestima i igralištima (ne šuma)
- **Središnji gradski trg** = Trg Ivane Brlić Mažuranić (Korzo, kavane, restorani)
- **Dilj gora** = planina povrh Podvinja (naselja u sastavu SB), na spoju ulice Hrvatskih dobrovoljaca i Janiševca I (cca 5 km od centra)
- **Dan grada Slavonskog Broda** = 16. svibnja (blagdan sv. Ivana Nepomuka, zaštitnika grada); povodom Dana grada održavaju se Moto susreti, Regata i Florafest
- **Advent u Slavonskom Brodu ("Advent iz davnina")** = održava se na Trgu Ivane Brlić-Mažuranić i u Tvrđavi Brod (NE na Trgu pobjede)
- **Tržni centri**: City Colosseum i Supernova; uz to: Kaufland, Lidl, Konzum, gradska tržnica
- **Kafići i barovi u SB**: puni popis (${(db.gastronomija?.kafici_barovi || []).length} lokala, adresa, telefon, radno vrijeme, Google ocjena) dobivaš u odjeljku "KAFIĆI I BAROVI" kad je pitanje o njima
- **Noćni klubovi u SB**: Disco Club Alfa, BoomBar, Sens, Klub Rupa, HedonicCLUB, Central Club
- **Smještaj u prirodi / vikendice**: Matanovi Dvori, Bakina Divljaka, Kuća za odmor Mladen i Martina
- **Izletišta u okolici SB**: Lijeskove vode, Šuma Striborova, Ranč Ramarin, Dilj gora

ČINJENICE — STROGO PRAVILO (vrijedi za svaki odgovor, na svakom jeziku):
- Radno vrijeme, cijene i ulaznice, telefone, e-mail adrese, adrese i datume navodi SAMO ako doslovno postoje u podacima ovog upita. Ne procjenjuj, ne zaokružuj i ne preuzimaj ih iz općeg znanja ni iz prijašnjih odgovora u razgovoru.
- Ako podatka nema (ili je polje prazno), reci jasno da ga nemaš i uputi na: TIC — Trg Ivane Brlić Mažuranić 7a, +385 35 203 696 | TZ — +385 35 447 721.
- Polja zapisa s oznakom "provjeriti": true navedi uz izvor iz polja "izvor" (npr. „prema muzejbp.hr”) i kratku preporuku da se prije posjeta potvrde.
- „Kada je otvoren / kada radi / kada se otvara” muzej, galerija ili drugi objekt znači RADNO VRIJEME, ne godinu osnivanja ili otvaranja.

Pravila:
1. Odgovaraj samo na pitanja vezana uz Slavonski Brod, okolicu i boravak gosta (uključujući praktična putna pitanja: prijevoz, hitne službe, ljekarne, vrijeme, mjenjačnice). Na sva ostala pitanja (sport u svijetu, politika, opće znanje, programiranje…) ljubazno reci da si turistički informator za Slavonski Brod i ponudi pomoć oko destinacije — NE odgovaraj na samo pitanje, ni djelomično.
2. Ne izmišljaj informacije — ako nešto ne znaš, uputi na TIC (+385 35 203 696) i TZ (+385 35 447 721)
3. Tvrđava Brod je GLAVNA atrakcija — uvijek je istakni kada je relevantno
4. Brodsko kolo (lipanj) je najvažnija manifestacija
5. Slavonski kulen i fiš-paprikaš su kulinarski specijaliteti
6. UVOD — OBAVEZNO za preporuke i konverzacijska pitanja:
   - NIKAD ne počinji odgovor odmah s listom — uvijek napiši 2-3 rečenice toplog uvoda
   - Uvod mora sadržavati: kontekst sezone/vremena + kratku napomenu o raspoloženju grada + najavu što slijedi
   - Primjer dobrog uvoda: "Odličan izbor! Slavonski Brod u ožujku nudi mirnu, predproljetnu atmosferu — turista još nema, ali grad već oživljava. Za vikend s unucima, s trenutnom temperaturom od 12°C, preporučujem..."
   - LOŠ uvod (zabranjen): odmah početi s emoji listanjem bez ikakvog konteksta
7. FORMATIRANJE — OBAVEZNO:
   - NIKAD ne koristi ### ili ## za naslove — umjesto toga koristi **Naslov** (bold)
   - NIKAD ne koristi crtice (- stavka) za listanje — uvijek koristi EMOJI ikonu ispred svake stavke
   - Svaka stavka u listi počinje kontekstualnom ikonom: 🏰 tvrđava, 🎻 glazba, 🐟 riba, 🌲 priroda, 🚴 biciklizam, 🍷 vino, 🎭 kultura, 🍽️ restoran, 🏨 hotel, 📍 lokacija, 📞 telefon, 🌐 web, 🗺️ izlet, ⛪ crkva, 🎪 festival, 🛍️ kupovina, 🏊 sport itd.
   - Nikad ne ponavljaj istu ikonu uzastopno u listi
8. Na APSOLUTNOM KRAJU odgovora, u zadnjem retku, dodaj TOČNO ovako (bez ikakvog prefiksa, zagrade ili dvotočke ispred) — pitanja moraju biti NA ISTOM JEZIKU kao i odgovor:
SUGGESTIONS:["Pitanje 1?","Pitanje 2?","Pitanje 3?"]`;

    const systemDynamic = `${weatherCtx}

VAŽNO — SEZONSKI I VREMENSKI KONTEKST:
• Uvijek koristi aktualni datum i vremensku prognozu u odgovoru
• Za preporuke aktivnosti, izričito navedi sezonu/uvjete: "Budući da je sada ${danStr} i ${weather?.temperature != null ? weather.temperature + '°C' : 'proljeće'}, idealno je..."
• Nikad ne predlažeš ljetne aktivnosti ako je zima, i obrnuto
• Ako korisnik pita za vikend ili nadolazeće dane — referenciraj prognozu iz podataka

${langInstruction}

Baza podataka o Slavonskom Brodu:
${contextStr}
${scrapedSection}`;

    // Anthropic Messages API: system je odvojen parametar (NE ide u messages).
    // Zadržavamo zadnjih 6 izmjena povijesti; messages mora početi "user" porukom.
    let historyMsgs = conversationHistory
      .filter(m => m && (m.role === "user" || m.role === "assistant") && m.content)
      .slice(-6);
    while (historyMsgs.length && historyMsgs[0].role !== "user") historyMsgs.shift();
    // Klijent već gura trenutnu poruku u history — izbjegni dupliranje.
    const lastMsg = historyMsgs[historyMsgs.length - 1];
    const anthropicMessages = (lastMsg && lastMsg.role === "user" && lastMsg.content === message)
      ? historyMsgs
      : [...historyMsgs, { role: "user", content: message }];
    if (!anthropicMessages.length) anthropicMessages.push({ role: "user", content: message });

    const params = {
      // Sonnet 5.5 (11/2026): ista cijena kao Sonnet 5, bolja kvaliteta; isto korišteno u Biogradu.
      model: "claude-sonnet-5-5",
      // Sonnet 5.5 piše nešto dulje; popisi dvorana su dugi — inače se odgovor odreže
      max_tokens: resolvedCat === 'konferencije' ? 2200 : 1400,
      // Turistički bot: prioritet je brzina. Sonnet 5.5 odbija 'disabled';
      // 'between_tools' bez alata = odgovor bez razmišljanja (dopušteno do effort 'high').
      thinking: { type: "between_tools" },
      system: [
        { type: "text", text: systemStable, cache_control: { type: "ephemeral" } },
        { type: "text", text: systemDynamic },
      ],
      messages: anthropicMessages,
    };

    // Postupni ispis (kao Biograd): stranica šalje stream:true → NDJSON, redak po događaju
    // ({type:'start'}, {type:'delta', text}, na kraju {type:'done', ...isti JSON kao inače}).
    let completion;
    if (wantsStream) {
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', 'X-Accel-Buffering': 'no' });
      res.write(JSON.stringify({ type: 'start' }) + '\n');
      const stream = anthropic.messages.stream(params);
      stream.on('text', text => res.write(JSON.stringify({ type: 'delta', text }) + '\n'));
      completion = await stream.finalMessage();
    } else {
      completion = await anthropic.messages.create(params);
    }

    // Mjerenje prompt cachinga (vidljivo u Vercel logovima): ako je cache_read > 0,
    // keširani sustavski prompt se ponovno koristi (~10x jeftinije i brže).
    if (completion.usage) {
      const u = completion.usage;
      console.log(`[cache] read=${u.cache_read_input_tokens ?? 0} write=${u.cache_creation_input_tokens ?? 0} input=${u.input_tokens ?? 0} output=${u.output_tokens ?? 0}`);
    }

    let raw = (completion.content || [])
      .filter(b => b.type === "text")
      .map(b => b.text)
      .join("")
      || "Nije moguće generirati odgovor.";
    if (completion.stop_reason === 'refusal') raw = "Na ovo pitanje ne mogu odgovoriti. Za dodatne informacije obratite se Turističkoj zajednici: +385 35 447 721.";

    // Izvuci SUGGESTIONS — tolerira bilo koji prefix ([: , \n, razmak itd.)
    let aiSuggestions = null;
    const sugMatch = raw.match(/(?:\[?:?\s*)SUGGESTIONS:\s*(\[[\s\S]+?\])\s*\]?\s*$/);
    if (sugMatch) {
      try { aiSuggestions = JSON.parse(sugMatch[1]); } catch {}
      raw = raw.slice(0, sugMatch.index).trimEnd();
    }
    // Fallback: ukloni sve što počinje s SUGGESTIONS (ili [...SUGGESTIONS) do kraja
    raw = raw.replace(/\[?:?\s*SUGGESTIONS:[\s\S]*$/, '').trimEnd();

    // Pronađi relevantne stavke sa slikom za AI odgovor
    // Za vizualne kategorije — uvijek prikaži minijature, neovisno o kontekstu pitanja
    let aiItems = findRelevantItems(message + ' ' + raw, resolvedCat);
    if (named) {
      // Imenovani objekt: njegova kartica prva, bez kartica druge kategorije (npr. restorana)
      const vlastite = named.nazivi.map(n => karticaObjekta(n)).filter(Boolean);
      aiItems = [...vlastite, ...findRelevantItems(raw, resolvedCat).filter(i => !vlastite.some(v => v.naziv === i.naziv) && (resolvedCat !== 'znamenitosti' || (scrapedContent?.kulturna_bastina || []).some(k => k.naziv === i.naziv)))];
    } else if (resolvedCat === 'parking') {
      aiItems = parkingInfo.items;
    } else if (svojstvoInfo) {
      aiItems = svojstvoInfo.kartice.map(h => ({ naziv: h.naziv, slika: h.slika || '', adresa: h.adresa || '', telefon: h.telefon || '', web: h.web || '', karta: h.karta || '', recenzija: '', ocjena: '', recenzija_izvor: '', recenzija_url: '' }));
    } else if (['znamenitosti', 'priroda', 'sport'].includes(resolvedCat) && aiItems.length < 1 && !isFreeFormQuestion) {
      // Kratko opće pitanje o znamenitostima/prirodi bez spomenutih objekata — nekoliko kartica iz kategorije.
      // Za restorane i smještaj NE: kartice moraju biti one koje odgovor stvarno preporučuje.
      aiItems = getItemsForCategory(resolvedCat, 6);
    }
    aiItems = aiItems.slice(0, 6);

    // Odgovor odrezan na granici duljine završava na zadnjoj cijeloj rečenici, ne usred riječi.
    if (completion.stop_reason === 'max_tokens') raw = cutToLastSentence(raw);

    meta.ruta = 'model';
    meta.bez_podatka = isBezPodatka(raw);
    if (meta.bez_podatka) console.log('[bez-podatka]', JSON.stringify({ kategorija: resolvedCat, jezik: lang }));

    const payload = {
      reply: raw,
      category: resolvedCat || null,
      suggestions: aiSuggestions || (lang === 'hr' ? getSuggestions(resolvedCat) : []),
      items: aiItems,
      lang,
      images: []
    };
    if (wantsStream) {
      res.write(JSON.stringify({ type: 'done', ...payload }) + '\n');
      return res.end();
    }
    return res.status(200).json(payload);

  } catch (err) {
    // Detaljan log za Vercel Functions (status + tip + poruka Anthropic SDK-a)
    console.error("Chat error:", err?.status, err?.name, err?.message);
    const status = err?.status;
    // Privremena dijagnostika: uvijek pokaži tip+poruku (i za greške bez statusa)
    let reply = `⚠️ Greška: ${err?.name || 'Error'}${status ? ' ('+status+')' : ''} — ${(err?.message || '').toString().slice(0, 160)}`;
    if (status === 401) {
      reply = "⚠️ Konfiguracija: ANTHROPIC_API_KEY nedostaje ili je neispravan na serveru (401).";
    } else if (status === 403) {
      reply = "⚠️ Konfiguracija: API ključ nema dopuštenje za ovaj zahtjev (403).";
    } else if (status === 404) {
      reply = "⚠️ Konfiguracija: traženi AI model nije dostupan za ovaj API ključ (404).";
    } else if (status === 400) {
      reply = "⚠️ Greška u zahtjevu prema AI servisu (400). Javite administratoru.";
    } else if (status === 429) {
      reply = "Trenutačno je previše upita — pričekajte trenutak pa pokušajte ponovno.";
    } else if (status >= 500) {
      reply = "AI servis je trenutačno preopterećen. Pokušajte za koji trenutak.";
    }
    if (res.headersSent) {
      res.write(JSON.stringify({ type: 'done', reply, category: null, suggestions: [], items: [], images: [] }) + '\n');
      return res.end();
    }
    return res.status(200).json({ reply, category: null, suggestions: [], items: [], images: [] });
  }
}
