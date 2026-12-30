/**
 * scrape-brod.js
 * Scraper za slavonski-brod.hr (RSS) i tzgsb.hr (WordPress API + HTML)
 * Output: api/_scraped_content.js
 *
 * Što se skrapa:
 *   - Vijesti s Grada Slavonski Brod (RSS feed)
 *   - S nove stranice TZ (WordPress, vidi _tzgsb.js): manifestacije, restorani, smještaj,
 *     konferencijske dvorane, dokumenti, tekstovi "O nama" te slike baštine i atrakcija
 */

import { writeFileSync, readFileSync } from 'fs';
import { pathToFileURL } from 'url';
import { resolve } from 'path';
import { parse } from 'node-html-parser';
import {
  TZ, tekst, kljucNaziva, dohvatiVrstu, slikaStavke, kontaktIzPopisa, tablica, dohvatiSmjestaj, uskladiSPrethodnim,
} from './_tzgsb.js';

const HEADERS = {
  'User-Agent': 'SlavBrodChatbotScraper/1.0 (tourist-info-bot)',
  'Accept-Language': 'hr,en;q=0.8',
  'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
};

// Anti-bot / verifikacijske stranice (npr. "One moment, please... your request
// is being verified"). Takav odgovor NIJE sadržaj — tretira se kao neuspjeh,
// inače bi smeće završilo u bazi, a prazne sekcije pregazile dobre podatke.
function isBotCheckPage(text) {
  const head = text.slice(0, 4000);
  return /one moment, please|request is being verified|verifying you are human|just a moment|checking your browser|cf-challenge/i.test(head);
}

async function fetchHtml(url) {
  try {
    const res = await fetch(url, {
      headers: HEADERS,
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await res.text();
    if (isBotCheckPage(text)) {
      console.warn(`⚠️  ${url}: stranica vratila anti-bot provjeru — preskačem (nije pravi sadržaj)`);
      return null;
    }
    return text;
  } catch (e) {
    console.warn(`⚠️  Nije moguće dohvatiti ${url}: ${e.message}`);
    return null;
  }
}

// ─── Vijesti s Grada (Joomla RSS) ──────────────────────────────────────────

async function scrapeVijesti() {
  const xml = await fetchHtml('https://www.slavonski-brod.hr/vijesti?format=feed&type=rss');
  if (!xml) return [];

  const items = [];
  const entries = xml.split('<item>').slice(1);
  const skipWords = /natječaj|javna nabava|zakon|pravilnik|javni poziv za dostav|natječaj za zakup|javni natječ/i;

  for (const entry of entries.slice(0, 15)) {
    const titleRaw = (
      entry.match(/<title><!\[CDATA\[([^\]]+)\]\]><\/title>/) ||
      entry.match(/<title>([^<]+)<\/title>/)
    )?.[1]?.trim() || '';
    const link   = entry.match(/<link>([^<]+)<\/link>/)?.[1]?.trim() || '';
    const dateRaw = entry.match(/<pubDate>([^<]+)<\/pubDate>/)?.[1]?.trim() || '';
    const descRaw = (
      entry.match(/<description><!\[CDATA\[([\s\S]*?)\]\]><\/description>/) ||
      entry.match(/<description>([^<]+)<\/description>/)
    )?.[1] || '';

    if (!titleRaw || skipWords.test(titleRaw)) continue;

    // Izvuci tekst opisa (bez HTML tagova)
    const descText = descRaw
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .replace(/\{gallery[^}]*\}/g, '')
      .trim()
      .substring(0, 300);

    // Izvuci prvu sliku iz opisa
    const imgMatch = descRaw.match(/<img[^>]+src="([^"]+)"/i);
    const imgUrl = imgMatch?.[1] || '';

    // Formatiraj datum
    const d = new Date(dateRaw);
    const dateFormatted = isNaN(d) ? dateRaw.substring(0, 16) :
      d.toLocaleDateString('hr-HR', { day: '2-digit', month: '2-digit', year: 'numeric' });

    items.push({
      naslov: titleRaw.substring(0, 120),
      datum: dateFormatted,
      kratki_opis: descText,
      link,
      IMAGE_URL: imgUrl,
    });
  }

  console.log(`✅ Vijesti Grad: ${items.length} stavki`);
  return items;
}

// ─── Manifestacije s TZ (po mjesecima) ─────────────────────────────────────

const MONTH_HR = {
  1:'Siječanj', 2:'Veljača', 3:'Ožujak', 4:'Travanj', 5:'Svibanj', 6:'Lipanj',
  7:'Srpanj', 8:'Kolovoz', 9:'Rujan', 10:'Listopad', 11:'Studeni', 12:'Prosinac',
};

async function scrapeManifestacije() {
  const stavke = await dohvatiVrstu('dogadanje', fetchHtml);
  const mjeseci = x => (x._embedded?.['wp:term'] || []).flat().map(t => tekst(t.name));
  const thisMonth = new Date().getMonth() + 1;
  // Ovaj i sljedeća 3 mjeseca (ciklički)
  const allEvents = [];
  const seen = new Set();
  for (const offset of [0, 1, 2, 3]) {
    const mjesec = MONTH_HR[((thisMonth - 1 + offset) % 12) + 1];
    for (const x of stavke) {
      if (seen.has(x.id) || !mjeseci(x).includes(mjesec)) continue;
      seen.add(x.id);
      allEvents.push({
        naziv: tekst(x.title.rendered),
        datum: mjesec,
        opis: tekst(x.content.rendered).substring(0, 400),
        link: x.link,
        slika: slikaStavke(x),
      });
    }
  }
  console.log(`✅ Manifestacije TZ: ${allEvents.length} stavki`);
  return allEvents;
}

// ─── Restorani (TZ) ────────────────────────────────────────────

// Neispravne web adrese iz TZ popisa (provjereno 9.11.2026.) — ne nudimo ih korisnicima:
// krcma-eden.com preusmjerava na kockarsku stranicu; onyx/uno/gurman domene ne postoje
// (NXDOMAIN); zdenac.hr vraća 404. Ukloni domenu s popisa kad stranica ponovno proradi.
const NEISPRAVNI_WEBOVI = ['krcma-eden.com', 'onyx-restaurant-pizzeria.com', 'uno-brod.hr', 'gurmansb.com', 'zdenac.hr'];
// Zastarjele web adrese u TZ podacima → ispravna nova adresa (provjereno 9.11.2026.).
const ISPRAVCI_WEBA = {
  'art-hotel.hr': 'https://www.art-hotel.eu',   // Hotel Art / restoran Zrinski — stara domena ne radi
};
const cistiWeb = url => {
  if (!url) return url;
  const u = url.toLowerCase();
  if (NEISPRAVNI_WEBOVI.some(d => u.includes(d))) return '';
  const zamjena = Object.entries(ISPRAVCI_WEBA).find(([d]) => u.includes(d));
  return zamjena ? zamjena[1] : url;
};

// Ispravci popisa konferencijskih dvorana TZ-a prema službenim stranicama objekata.
// TZ za Hotel Art navodi jednu dvoranu za 80 osoba; art-hotel.eu (9.11.2026.) navodi
// 3 kongresne dvorane (100, 50, 30 mjesta, s informatičkom opremom) i restoran
// Vidikovac na 5. katu za događanja do 150 osoba.
const ISPRAVCI_DVORANA = {
  'Art Hotel': {
    izvor: 'https://www.art-hotel.eu',
    email: 'info@art-hotel.eu',
    web: 'https://www.art-hotel.eu',
    dvorane: [
      { dvorana: 'Kongresna dvorana (100 mjesta)', kapacitet: 100, napomena: 'informatička oprema' },
      { dvorana: 'Kongresna dvorana (50 mjesta)', kapacitet: 50, napomena: 'informatička oprema' },
      { dvorana: 'Kongresna dvorana (30 mjesta)', kapacitet: 30, napomena: 'informatička oprema' },
      { dvorana: 'Restoran Vidikovac (5. kat, pogled na grad)', kapacitet: 150, napomena: 'poslovni ručkovi, sastanci, team building, svadbe i proslave' },
    ],
  },
};
function primijeniIspravkeDvorana(lista) {
  const out = [];
  const obradeni = new Set();
  for (const d of lista) {
    const isp = ISPRAVCI_DVORANA[d.objekt];
    if (!isp) { out.push(d); continue; }
    if (obradeni.has(d.objekt)) continue;
    obradeni.add(d.objekt);
    for (const x of isp.dvorane) out.push({ ...d, ...x, email: isp.email || d.email, web: isp.web || d.web, izvor: isp.izvor });
  }
  return out;
}

const kartaZa = upit => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(upit)}`;

async function scrapeRestorani(stari) {
  const nove = (await dohvatiVrstu('restorani', fetchHtml)).map(x => {
    const naziv = tekst(x.title.rendered);
    const k = kontaktIzPopisa(parse(x.content.rendered));
    return {
      naziv, adresa: k.adresa, telefon: k.telefon, web: cistiWeb(k.web),
      slika: slikaStavke(x), karta: kartaZa(naziv + ' Slavonski Brod'),
    };
  });
  const result = uskladiSPrethodnim(nove, stari);
  console.log(`✅ Restorani TZ: ${result.length} stavki`);
  return result;
}

// ─── Konferencijske dvorane (TZ) ───────────────────────────────

// Više dvorana istog objekta na novoj stranici ima isti naslov — nazivi po oznaci stavke (slug).
const NAZIVI_DVORANA = {
  'tvrdava-brod-zapadni-dio-kavalira':     'Kuća tambure',
  'tvrdava-brod-zapadni-dio-kavalira-2':   'Tradicijska kuhinja s vinotekom',
  'tvrdava-brod-sjeverni-dio-kavalira':    'Edukacijsko-multimedijalni centar - Dvorana 1',
  'tvrdava-brod-sjeverni-dio-kavalira-2':  'Edukacijsko-multimedijalni centar - Dvorana 2',
  'tvrdava-brod-sjeverni-dio-kavalira-3':  'Edukacijsko-multimedijalni centar - Dvorana 3',
  'tvrdava-brod-sjeverni-dio-kavalira-4':  'Edukacijsko-multimedijalni centar - Dvorana 4',
  'kazalisno-koncertna-dvorana-ivana-brlic-mazuranic': 'Amfiteatar',
};

async function scrapeKonferencijskeDvorane() {
  const stavke = await dohvatiVrstu('dvorane', fetchHtml);
  let vrste = [];
  try { vrste = JSON.parse(await fetchHtml(`${TZ}/wp-json/wp/v2/kategorija_dvorana?per_page=100`)) || []; } catch { /* bez vrsta */ }
  const istih = n => stavke.filter(x => tekst(x.title.rendered) === n).length;
  const result = stavke.map(x => {
    const naslov = tekst(x.title.rendered);
    // "Hotel Park - Anex dvorana" → objekt + dvorana; inače vrsta dvorane kad ih objekt ima više
    const [, hotel, dv] = naslov.match(/^(Hotel [^-]+) - (.+)$/) || [];
    const objekt = hotel || naslov;
    const vrsta = tekst(vrste.find(v => x.kategorija_dvorana?.includes(v.id))?.name);
    const t = tablica(x.content.rendered);
    return {
      objekt,
      dvorana: dv || NAZIVI_DVORANA[x.slug] || (istih(naslov) > 1 ? vrsta : ''),
      kapacitet: parseInt(t.kapacitet?.[0], 10) || null,   // broj sjedećih mjesta
      adresa: (t.adresa || []).join(', '),
      telefon: (t.telefon || []).join(', '),
      email: (t.email || []).join(', '),
      web: cistiWeb(t.web?.[0] || ''),
      slika: slikaStavke(x),
      karta: kartaZa(`${objekt} ${(t.adresa || []).join(' ')}`),
    };
  }).filter(d => d.kapacitet)
    .sort((a, b) => a.objekt.localeCompare(b.objekt, 'hr') || a.dvorana.localeCompare(b.dvorana, 'hr'));

  const ispravljeno = primijeniIspravkeDvorana(result);
  console.log(`✅ Konferencijske dvorane TZ: ${result.length} stavki (nakon ispravaka: ${ispravljeno.length})`);
  return ispravljeno;
}

// ─── Smještaj (TZ) ─────────────────────────────────────────────

async function scrapeSmjestaj(prev) {
  const hotelTypes = new Set(['HOTEL', 'HOSTEL', 'HOSTERLY', 'PANSION']);
  const sve = (await dohvatiSmjestaj(fetchHtml)).map(({ naziv, tip, adresa, telefon, web, slika }) => ({
    naziv, tip, adresa, telefon, web: cistiWeb(web), slika,
    karta: kartaZa(naziv.replace(/\s*★+$/, '') + ' Slavonski Brod'),
  }));
  const hoteli = uskladiSPrethodnim(sve.filter(r => hotelTypes.has(r.tip)), prev?.smjestaj_hoteli);
  const apartmani = uskladiSPrethodnim(sve.filter(r => !hotelTypes.has(r.tip)), prev?.smjestaj_apartmani);
  console.log(`✅ Smještaj TZ: ${hoteli.length} hoteli/hosteli/pansioni + ${apartmani.length} apartmani/sobe/vile`);
  return { hoteli, apartmani };
}

// ─── Kulturna baština (TZ stranice) ─────────────────────────────────────────

// Popis prema primjedbama TZ Slavonski Brod-Posavina (srpanj 2026.) i TZ
// podstranici "kulturna baština". NE vraćati: Living History (program, ne
// znamenitost), Gajnu i Petnju (nisu u destinaciji), etno-selo Crljen
// (zatvoreno), Katarinski sajam (sajam — pripada Događanjima, vidi _database.js).
// Opisi su uređeni ovdje; sa stranice TZ dolazi samo slika, prema `link`.
const BASTINA_PAGES = [
  {
    naziv: 'Tvrđava Brod',
    tip: 'Povijesna tvrđava',
    link: 'https://tzgsb.hr/bastina/tvrdava-brod/',
    adresa: 'Trg Ivane Brlić-Mažuranić, 35000 Slavonski Brod',
    karta: 'https://www.google.com/maps/search/?api=1&query=Tvrdava+Brod+Slavonski+Brod',
    opis: 'Impresivna barokna tvrđava iz 18. stoljeća, jedna od najvećih i najočuvanijih u jugoistočnoj Europi. Gradila se od 1715. do 1780. po nalogu Habsburga; tlocrt je zvjezdastog oblika s opkopima i bastionima. Danas je kulturno središte grada — prostor festivala, koncerata i izložbi. Vanjski prostori dostupni su besplatno cijele godine.',
  },
  {
    naziv: 'Kuća Brlićevih — Interpretacijski centar Ivane Brlić-Mažuranić',
    tip: 'Spomen-kuća / Interpretacijski centar',
    link: 'https://tzgsb.hr/bastina/kuca-brlicevih/',
    karta: 'https://www.google.com/maps/search/?api=1&query=Kuca+Brlicevih+Slavonski+Brod',
    opis: 'Obiteljska kuća Brlić na glavnom gradskom trgu — neoklasicistička jednokatnica iz 1885., podignuta na mjestu starije kuće stradale u požaru 1882. Dom obitelji Brlić u kojem je stvarala Ivana Brlić-Mažuranić; danas spomenik kulture i interpretacijski centar posvećen slavnoj spisateljici.',
  },
  {
    naziv: 'Muzej tambura',
    tip: 'Muzej',
    link: 'https://tzgsb.hr/turisticke-atrakcije/muzej-tambura/',
    adresa: 'Vukovarska 1, 35000 Slavonski Brod (zapadna kurtina Tvrđave Brod)',
    telefon: '+385 98 226 707',
    email: 'but@but.hr',
    web: 'https://www.but.hr',
    karta: 'https://www.google.com/maps/search/?api=1&query=Muzej+tambura+Slavonski+Brod',
    opis: 'Prvi svjetski muzej tambura, smješten u obnovljenom kazamatu zapadne kurtine Tvrđave Brod. Više od 60 ručno izrađenih eksponata, kreativne radionice izrade žičanih instrumenata i multimedijske prezentacije. Vodi ga Brodska udruga tamburaša.',
  },
  {
    naziv: 'Franjevački samostan i crkva sv. Trojstva',
    tip: 'Sakralni objekt',
    link: 'https://tzgsb.hr/bastina/franjevacki-samostan/',
    adresa: 'Franjevačka ul. 12, 35000 Slavonski Brod',
    karta: 'https://www.google.com/maps/search/?api=1&query=Franjevacki+samostan+Slavonski+Brod',
    opis: 'Franjevački samostan osnovan 1727. godine, smješten neposredno uz Tvrđavu Brod. Barokna crkva sv. Trojstva s bogatim unutarnjim uređenjem. Jedan od najstarijih i najvažnijih samostana u Slavoniji.',
  },
  {
    naziv: 'Crkve u općini Podcrkavlje',
    tip: 'Sakralna baština',
    link: 'https://tzgsb.hr/bastina/crkve-u-opcini-podcrkavlje/',
    karta: 'https://www.google.com/maps/search/?api=1&query=Podcrkavlje',
    opis: 'Sakralna baština općine Podcrkavlje na obroncima Dilj gore, sjeverno od Slavonskog Broda — povijesne crkve među kojima se ističe crkva sv. Petra. Dio kulturne baštine destinacije Slavonski Brod-Posavina.',
  },
];

/** Naslovne slike stavki TZ-a: adresa stranice → slika. */
async function dohvatiSlikeTz() {
  const sve = (await Promise.all(['bastina', 'turisticke-atrakcije', 'aktivnosti'].map(v => dohvatiVrstu(v, fetchHtml)))).flat();
  return new Map(sve.map(x => [x.link, slikaStavke(x)]));
}

/** Dodaje slike uređenim popisima; ako dohvat zakaže, zadržava prethodnu sliku. */
function sSlikama(popis, slike, prethodni = []) {
  const s = popis.map(o => ({ ...o, slika: slike.get(o.link) || prethodni.find(p => p.naziv === o.naziv)?.slika || '' }));
  const bez = s.filter(o => !o.slika).map(o => o.naziv);
  if (bez.length) console.log(`  🖼️  Bez slike: ${bez.join(', ')}`);
  return s;
}

// ─── O nama (TZ "O nama" sekcija) ────────────────────────────────────────────

const O_NAMA_PAGES = {
  grad_opis: 'slavonski-brod-i-okolica',
  zupanija: 'zupanija',
  rijec_gradonacelnika: 'rijec-gradonacelnika',
  kontakti: 'kontakti',
  tic: 'centar-za-posjetitelje',
  turisticke_agencije: 'turisticke-agencije',
};

/** Sadržaj WordPress stranice (HTML) ili '' ako dohvat zakaže. */
async function sadrzajStranice(slug) {
  const t = await fetchHtml(`${TZ}/wp-json/wp/v2/pages?slug=${slug}`);
  try { return JSON.parse(t)?.[0]?.content?.rendered || ''; } catch { return ''; }
}

async function scrapeONama() {
  const parovi = await Promise.all(Object.entries(O_NAMA_PAGES).map(async ([kljuc, slug]) =>
    [kljuc, tekst(await sadrzajStranice(slug))
      .replace(/ s \d+\.\d+ stanovnika/, '')   // broj s popisa 2011.; chatbot navodi noviji
      .substring(0, 1500)]));
  const result = Object.fromEntries(parovi);
  console.log(`✅ O nama: ${Object.values(result).filter(Boolean).length} sekcija`);
  return result;
}

// ─── Točke od interesa — OpenStreetMap Overpass API ─────────────────────────

const OVERPASS_URL = 'https://overpass-api.de/api/interpreter';
const SB_BBOX = '45.13,17.97,45.19,18.08';

async function overpassQuery(ql) {
  const body = `[out:json][timeout:60];(${ql});out center;`;
  try {
    const res = await fetch(OVERPASS_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `data=${encodeURIComponent(body)}`,
      signal: AbortSignal.timeout(70000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } catch (e) {
    console.warn(`⚠️  Overpass API greška: ${e.message}`);
    return null;
  }
}

function mapPOI(el) {
  const t = el.tags || {};
  const lat = el.lat ?? el.center?.lat;
  const lon = el.lon ?? el.center?.lon;
  const street = [t['addr:street'], t['addr:housenumber']].filter(Boolean).join(' ');
  const city   = t['addr:city'] || '';
  const adresa = [street, city].filter(Boolean).join(', ');
  return {
    naziv: t.name || t['name:hr'] || '',
    adresa,
    telefon: t.phone || t['contact:phone'] || '',
    web: t.website || t['contact:website'] || t.url || '',
    radno_vrijeme: t.opening_hours || '',
    karta: lat && lon ? `https://www.google.com/maps?q=${lat},${lon}` : '',
  };
}

function filterPOI(elements) {
  return elements
    .map(mapPOI)
    .filter(p => p.naziv)
    .sort((a, b) => a.naziv.localeCompare(b.naziv, 'hr'));
}

async function scrapePOI() {
  const bb = SB_BBOX;
  const ql = `
    node[tourism=museum](${bb});way[tourism=museum](${bb});
    node[amenity=pharmacy](${bb});
    node[amenity=hospital](${bb});node[amenity=clinic](${bb});node[amenity=doctors](${bb});
    node[highway=bus_stop](${bb});
    node[shop=car_repair](${bb});way[shop=car_repair](${bb});
    node[shop=mall](${bb});way[shop=mall](${bb});
    node[shop=supermarket](${bb});way[shop=supermarket](${bb});
    node[amenity=parking](${bb});way[amenity=parking](${bb});
    node[shop=hairdresser](${bb});
    node[amenity=cafe](${bb});
    node[amenity=bar](${bb});
    node[amenity=fuel](${bb});
    node[amenity=bank](${bb});node[amenity=atm](${bb});
    node[amenity=post_office](${bb});
  `;

  const data = await overpassQuery(ql);
  if (!data) return {};

  const byType = {};
  for (const el of data.elements) {
    const t = el.tags || {};
    const tip = t.amenity || t.shop || t.tourism || t.highway;
    if (!byType[tip]) byType[tip] = [];
    byType[tip].push(el);
  }

  const kategorije = {
    muzeji:            filterPOI([...(byType.museum||[])]),
    ljekarne:          filterPOI(byType.pharmacy||[]),
    lijecnici:         filterPOI([...(byType.hospital||[]),...(byType.clinic||[]),...(byType.doctors||[])]),
    javni_prijevoz:    filterPOI(byType.bus_stop||[]),
    auto_servisi:      filterPOI(byType.car_repair||[]),
    trgovacki_centri:  filterPOI([...(byType.mall||[]),...(byType.supermarket||[])]),
    parkinzi:          filterPOI(byType.parking||[]),
    frizerski_saloni:  filterPOI(byType.hairdresser||[]),
    caffe_barovi:      filterPOI([...(byType.cafe||[]),...(byType.bar||[])]),
    benzinske:         filterPOI(byType.fuel||[]),
    banke_bankomati:   filterPOI([...(byType.bank||[]),...(byType.atm||[])]),
    posta:             filterPOI(byType.post_office||[]),
  };

  const totals = Object.entries(kategorije).map(([k,v]) => `${k}:${v.length}`).join(' | ');
  console.log(`✅ OSM POI: ${totals}`);
  return kategorije;
}

// ─── Dokumenti TZ (strategije i ostali) ──────────────────────────────────────

// Ključne riječi za kategorizaciju dokumenata
const STRATEGIJE_KLJUCNE = [
  'strateg', 'plan upravljanja', 'master plan', 'marketinški plan',
  'akcijski plan', 'smjernice', 'analiza', 'priručnik', 'razvoj turizma',
];
const OSTALI_KLJUCNE = [
  'statut', 'poslovnik', 'pravilnik', 'odluka', 'program rada',
  'izvješ', 'izvješće', 'zapisnik', 'nadzor', 'pristojb', 'revizij',
];

function kategorizirajDokument(naziv) {
  const n = naziv.toLowerCase();
  if (STRATEGIJE_KLJUCNE.some(k => n.includes(k))) return 'strategije';
  if (OSTALI_KLJUCNE.some(k => n.includes(k))) return 'ostali';
  return null;
}

async function scrapeDokumenti() {
  const strategije = [];
  const ostali = [];
  const seen = new Set();
  for (const a of parse(await sadrzajStranice('informacije-i-zastita-podataka')).querySelectorAll('a')) {
    const url = a.getAttribute('href') || '';
    if (!/\.pdf$/i.test(url) || seen.has(url)) continue;
    seen.add(url);
    // Cijela rečenica oko poveznice kad je sam tekst poveznice neodređen ("neslužbeno pročišćeni tekst")
    let naslov = tekst(a.innerHTML);
    if (!kategorizirajDokument(naslov)) naslov = tekst(a.parentNode?.innerHTML).substring(0, 200) || naslov;
    naslov = naslov.replace(/\s*\(više\)$/i, '');
    const kategorija = kategorizirajDokument(naslov);
    if (kategorija) (kategorija === 'strategije' ? strategije : ostali).push({ naslov, url });
  }
  console.log(`✅ Dokumenti TZ: ${strategije.length} strategija + ${ostali.length} ostalih`);
  return { strategije, ostali };
}

// ─── Turističke atrakcije ────────────────────────────────────────────────────

// Uređene atrakcije; sa stranice TZ dolazi slika, prema `link`
const ATRAKCIJE_STATIC = [
  {
    naziv: 'Sportsko-rekreacijska zona Vijuš',
    tip: 'Rekreacija',
    opis: 'Sportska dvorana kapaciteta 2.200 mjesta, kuglana, bazeni, nogometni stadion, 3D mural (1.300 m²) — jedan od najvećih u regiji, fitness park i biciklističke staze.',
    link: 'https://tzgsb.hr/aktivnosti/sportsko-rekreacijska-zona-vijus/',
    karta: 'https://www.google.com/maps/search/?api=1&query=Vijus+Slavonski+Brod',
  },
  {
    naziv: 'Rekreacijski centar Poloj',
    tip: 'Rekreacija / Plaža',
    opis: '3 km nizvodno od centra grada uz Savu. Pješčana riječna plaža, sportski tereni, piknik prostori i parking. Omiljeno ljetno odredište Broðana.',
    link: 'https://tzgsb.hr/aktivnosti/sportsko-rekreacijski-centar-poloj/',
    karta: 'https://www.google.com/maps/search/?api=1&query=Poloj+Slavonski+Brod',
  },
  {
    naziv: 'Dilj gora — rekreacija i priroda',
    tip: 'Priroda / Planinarenje',
    opis: 'Geološki lokalitet Pljuskara, jezero Ljeskove vode, Planinski dom Đuro Pilar i rekreacijska šuma Striborova u podnožju Dilj gore sjeverno od grada.',
    link: 'https://tzgsb.hr/aktivnosti/obronci-dilj-gore/',
    karta: 'https://www.google.com/maps/search/?api=1&query=Dilj+gora+Slavonski+Brod',
  },
  {
    naziv: 'Malena i Klepetan — Priča o rodama',
    tip: 'Jedinstvena turistička priča',
    opis: 'Svjetski poznata priča o rodi Maleni koja zbog oštećenih krila ne može letjeti, te njezinom partneru Klepetanu koji se svake godine vraća iz Afrike u Brodsku Posavinu. Priča je obišla cijeli svijet i postala simbol odanosti.',
    lokacija: 'Slavonski Kobaš (15 km od Slavonskog Broda)',
    karta: 'https://www.google.com/maps/search/?api=1&query=Slavonski+Kobas+rode',
    link: 'https://tzgsb.hr/',
  },
  {
    naziv: 'Spomen dom Dragutina Tadijanovića',
    tip: 'Memorijalna kuća / Muzej',
    opis: 'Spomen dom posvećen Dragutinu Tadijanoviću (1905.–2007.), jednom od najznačajnijih hrvatskih pjesnika 20. st. Rodio se u Rastušju kraj Slavonskog Broda. Dom čuva osobne predmete, rukopise i fotografije. TZ organizira susrete s "likom" pjesnika u okviru Living History programa.',
    lokacija: 'Rastušje, okolica Slavonskog Broda',
    karta: 'https://www.google.com/maps/search/?api=1&query=Spomen+dom+Tadijanovic+Slavonski+Brod',
    link: 'https://tzgsb.hr/turisticke-atrakcije/spomen-dom-dragutina-tadijanovica/',
  },
  {
    naziv: 'Turističko-industrijski park "Đuro Đaković"',
    tip: 'Industrijska baština / Park',
    opis: 'Park s izloženim željezničkim vagonima, cisternama i industrijskim strojevima slavne brodske tvornice Đuro Đaković. Jedinstven industrijski muzej na otvorenom koji prikazuje 100+ godina slavonske industrije.',
    adresa: 'Slavonski Brod',
    karta: 'https://www.google.com/maps/search/?api=1&query=Djuro+Djakovic+Slavonski+Brod',
    link: 'https://tzgsb.hr/turisticke-atrakcije/turisticko-industrijski-park-duro-dakovic/',
  },
  {
    naziv: 'Lovački muzej',
    tip: 'Muzej',
    opis: 'Muzej s bogatom zbirkom lovačkih trofeja, oružja i opreme karakteristične za Brodsko-posavsku županiju i posavske lovišta.',
    adresa: 'Slavonski Brod',
    karta: 'https://www.google.com/maps/search/?api=1&query=Lovacki+muzej+Slavonski+Brod',
    link: 'https://tzgsb.hr/turisticke-atrakcije/lovacki-muzej/',
  },
  {
    naziv: 'Posavska biciklistička ruta',
    tip: 'Aktivni turizam / Biciklizam',
    opis: 'Ravninska biciklistička ruta koja prolazi uz Savu kroz Brodsko-posavsku županiju. Dio međunarodne EuroVelo mreže. Lako vozna, prolazi uz rijeku i kroz posavska sela.',
    link: 'https://tzgsb.hr/aktivnosti/',
    karta: 'https://www.google.com/maps/search/?api=1&query=Posavska+biciklisticka+ruta',
  },
  {
    naziv: 'Ribolov na rijeci Savi',
    tip: 'Ribolov',
    opis: 'Sava je jedno od najbogatijih ribolovnih područja u Hrvatskoj. Ulovite šarana, soma, štuku, smuđa, linjaka i klena. Ribolovna dozvola nabavlja se kod lokalnih ribolovačkih udruga (Ribolovna udruga "Sava" Slavonski Brod). Sezona: cijela godina, uz godišnju dozvolu. Ribolov uz lijevu obalu Save i na mrtvajama oko Slavonskog Broda.',
    link: 'https://tzgsb.hr/aktivnosti/ribolov/',
    karta: 'https://www.google.com/maps/search/?api=1&query=ribolov+Sava+Slavonski+Brod',
  },
  {
    naziv: 'Lov u Brodsko-posavskoj županiji',
    tip: 'Lov',
    opis: 'Brodsko-posavska županija ima bogata lovišta s jelenima, srnama, divljim svinjama, fazanima i zejevima. Lov je organiziran putem lovačkih udruga i Lovačkog saveza Brodsko-posavske županije. Za strane lovce potrebna je lovačka dozvola i privremena dozvola za lov u RH. Lovišta su u posavskim šumama i na obroncima Dilj gore.',
    link: 'https://tzgsb.hr/aktivnosti/lov/',
    karta: 'https://www.google.com/maps/search/?api=1&query=loviste+Brodsko+posavska+zupanija',
  },
];

// ─── Zapis rezultata ─────────────────────────────────────────────────────────

function writeOutput(data) {
  const ts = new Date().toISOString().replace('T', ' ').substring(0, 16);
  const output = `// AUTO-GENERATED — ne editiraj ručno!
// Zadnje skrapanje: ${ts} UTC
// Izvor: slavonski-brod.hr (RSS), tzgsb.hr (WordPress API + HTML)
// GitHub Actions job: scrape-brod (dnevno u 06:00 UTC)

export const scrapedContent = ${JSON.stringify(data, null, 2)};
`;
  writeFileSync('api/_scraped_content.js', output, 'utf8');
  console.log('✅ Zapisano: api/_scraped_content.js');
}

// ─── Main ────────────────────────────────────────────────────────────────────

async function main() {
  console.log('🔍 Pokrećem scraping za Slavonski Brod...\n');

  const prev = await loadPreviousContent();
  const [vijesti, manifestacije, restorani, smjestajData, slike, dokumenti, onama, poi, dvorane] = await Promise.all([
    scrapeVijesti(),
    scrapeManifestacije(),
    scrapeRestorani(prev?.restorani_tz),
    scrapeSmjestaj(prev),
    dohvatiSlikeTz(),
    scrapeDokumenti(),
    scrapeONama(),
    scrapePOI(),
    scrapeKonferencijskeDvorane(),
  ]);
  const bastina = sSlikama(BASTINA_PAGES, slike, prev?.kulturna_bastina);
  const atrakcije = sSlikama(ATRAKCIJE_STATIC, slike, prev?.atrakcije_tz);

  const data = {
    meta: {
      zadnje_azuriranje: new Date().toISOString(),
      izvori: [
        'https://www.slavonski-brod.hr/vijesti?format=feed&type=rss',
        ...['restorani', 'smjestaj', 'konferencijske-dvorane', 'dogadanja', 'bastina', 'turisticke-atrakcije', 'aktivnosti',
          'informacije-i-zastita-podataka'].map(s => `${TZ}/${s}/`),
      ],
    },
    novosti_grad: vijesti,
    manifestacije_aktualne: manifestacije,
    restorani_tz: restorani,
    konferencijske_dvorane: dvorane,
    smjestaj_hoteli: smjestajData.hoteli || [],
    smjestaj_apartmani: smjestajData.apartmani || [],
    kulturna_bastina: bastina,
    atrakcije_tz: atrakcije,
    dokumenti_strategije: dokumenti.strategije,
    dokumenti_ostali: dokumenti.ostali,
    o_nama: onama,
    poi: poi,
  };

  const total = vijesti.length + manifestacije.length + restorani.length + dvorane.length +
    (smjestajData.hoteli?.length || 0) + (smjestajData.apartmani?.length || 0) +
    bastina.length + atrakcije.length +
    dokumenti.strategije.length + dokumenti.ostali.length;

  if (total === 0) {
    console.warn('⚠️  Nije dohvaćen nikakav sadržaj. Provjeri dostupnost web stranica.');
    process.exit(0);
  }

  // ── ZAŠTITA PODATAKA ────────────────────────────────────────────────────
  // Kad izvor privremeno zakaže (mreža, anti-bot provjera…), njegova sekcija
  // dođe PRAZNA. Prazna sekcija NE SMIJE pregaziti postojeće dobre podatke —
  // zadržavamo prethodni sadržaj te sekcije (7.7.2026. su tako izbrisani svi
  // restorani, smještaj i novosti kad je tzgsb.hr uveo bot-provjeru).
  const zakazalo = slike.size ? [] : ['slike baštine i atrakcija'];
  if (prev) {
    const LIST_KEYS = [
      'novosti_grad', 'manifestacije_aktualne', 'restorani_tz',
      'smjestaj_hoteli', 'smjestaj_apartmani', 'kulturna_bastina',
      'atrakcije_tz', 'dokumenti_strategije', 'dokumenti_ostali', 'konferencijske_dvorane',
    ];
    for (const key of LIST_KEYS) {
      const novo = data[key];
      const staro = prev[key];
      // Velik popis koji se naglo prepolovi znak je promjene stranice, a ne stvarnog stanja
      const sumnjivo = staro?.length >= 20 && novo?.length < staro.length / 2;
      if (Array.isArray(novo) && Array.isArray(staro) && staro.length > 0 && (novo.length === 0 || sumnjivo)) {
        console.warn(`⚠️  ${key}: novi dohvat ${novo.length || 'prazan'} — zadržavam ${staro.length} postojećih stavki`);
        data[key] = staro;
        if (key !== 'novosti_grad') zakazalo.push(key);   // gradski RSS povremeno kasni i sam se oporavi
      }
    }
    // Objektne sekcije: o_nama (tekstovi) i poi (OSM točke po kategorijama)
    const onamaEmpty = Object.values(data.o_nama || {}).every(v => !v);
    if (onamaEmpty && prev.o_nama && Object.values(prev.o_nama).some(v => v)) {
      console.warn('⚠️  o_nama: novi dohvat prazan — zadržavam postojeći sadržaj');
      data.o_nama = prev.o_nama;
      zakazalo.push('o_nama');
    }
    const poiCount = obj => Object.values(obj || {}).reduce((s, v) => s + (v?.length || 0), 0);
    if (poiCount(data.poi) === 0 && poiCount(prev.poi) > 0) {
      console.warn('⚠️  poi: novi dohvat prazan — zadržavam postojeće točke');
      data.poi = prev.poi;
    }
  }

  writeOutput(data);
  // Radni tijek nakon spremanja javlja grešku (GitHub šalje e-mail), da zastarjeli podaci ne prođu nezapaženo
  if (zakazalo.length) writeFileSync('scrape-zakazalo.txt', zakazalo.join('\n') + '\n', 'utf8');
  console.log(`\n✅ Ukupno scraped:`);
  console.log('  📰 Vijesti:', vijesti.length);
  console.log('  📅 Manifestacije:', manifestacije.length);
  console.log('  🍽️  Restorani:', restorani.length);
  console.log('  🎤  Konferencijske dvorane:', dvorane.length);
  console.log('  🏨 Hoteli/hosteli/pansioni:', smjestajData.hoteli?.length || 0);
  console.log('  🏠 Apartmani/sobe/vile:', smjestajData.apartmani?.length || 0);
  console.log('  🏛️  Kulturna baština:', bastina.length);
  console.log('  🎯 Turističke atrakcije:', atrakcije.length);
  console.log('  📄 Dokumenti — strategije:', dokumenti.strategije.length);
  console.log('  📄 Dokumenti — ostali:', dokumenti.ostali.length);
  console.log('  ℹ️  O nama sekcije:', Object.keys(onama).length);
  const poiTotal = Object.values(poi).reduce((s,v) => s + v.length, 0);
  console.log(`  📍 OSM točke od interesa: ${poiTotal} ukupno`);
}

// Učitaj postojeći api/_scraped_content.js (za zadržavanje sekcija čiji dohvat zakaže).
async function loadPreviousContent() {
  try {
    const mod = await import(pathToFileURL(resolve('api/_scraped_content.js')).href);
    return mod.scrapedContent || null;
  } catch (e) {
    console.warn('⚠️  Ne mogu učitati postojeći _scraped_content.js:', e.message);
    return null;
  }
}

main().catch(err => {
  console.error('❌ Scraping neuspješan:', err);
  process.exit(1);
});
