/**
 * Dohvat podataka i slika s nove stranice Turističke zajednice (tzgsb.hr, WordPress, od studenoga 2026.).
 *
 * Stara stranica imala je popise u static/json/*.json i slike u static/images/. Nova ih nudi preko
 * WordPressova REST API-ja (wp-json/wp/v2/<vrsta>), svaka stavka s vlastitom naslovnom slikom.
 * Vrsta i broj zvjezdica smještaja nisu u API-ju, pa se smještaj čita sa samih stranica popisa.
 */
import { parse } from 'node-html-parser';

export const TZ = 'https://tzgsb.hr';

const ENTITETI = { amp: '&', quot: '"', apos: "'", nbsp: ' ', lt: '<', gt: '>', hellip: '…', ndash: '–', mdash: '—' };
/** HTML → čist tekst, s ravnim navodnicima i crticama (nazivi se uspoređuju s bazom). */
export function tekst(html) {
  return String(html || '')
    .replace(/<br\s*\/?>/gi, ', ')
    .replace(/<\/(p|li|h\d|tr|div)>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/&#x([\da-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d))
    .replace(/&([a-z]+);/gi, (m, e) => ENTITETI[e.toLowerCase()] ?? m)
    .replace(/[“”„]/g, '"').replace(/[‘’]/g, "'").replace(/\s–\s/g, ' - ')
    .replace(/\s+/g, ' ').trim();
}

/** Usporedivi oblik naziva: bez zvjezdica, dijakritike, interpunkcije i razlike u velikim slovima. */
export const kljucNaziva = n => tekst(n).toLowerCase().replace(/đ/g, 'd')
  .normalize('NFD').replace(/[^\p{L}\p{N}]+/gu, '');

/** Sve hrvatske stavke jedne vrste (API vraća i engleske i njemačke prijevode). */
export async function dohvatiVrstu(vrsta, dohvati) {
  const sve = [];
  for (let str = 1; str <= 20; str++) {
    const t = await dohvati(`${TZ}/wp-json/wp/v2/${vrsta}?per_page=100&page=${str}&_embed=wp:featuredmedia,wp:term`);
    if (!t) return [];
    let dio;
    try { dio = JSON.parse(t); } catch { return []; }
    if (!Array.isArray(dio)) return [];
    sve.push(...dio);
    if (dio.length < 100) break;
  }
  return sve.filter(x => !/tzgsb\.hr\/(en|de)\//.test(x.link));
}

/** Minijatura (640 px) naslovne slike, ili izvornik ako minijature nema. */
export function slikaStavke(x) {
  const m = x?._embedded?.['wp:featuredmedia']?.[0];
  return m?.media_details?.sizes?.thumbnail?.source_url || m?.source_url || '';
}

/** Kontakt iz popisa <li>: poštanska adresa, telefon, e-mail i web. */
export function kontaktIzPopisa(cvor) {
  const adresa = [];
  let telefon = '', email = '', web = '';
  for (const li of cvor.querySelectorAll('li')) {
    const href = li.querySelector('a')?.getAttribute('href') || '';
    const t = tekst(li.innerHTML);
    if (!t) continue;
    if (href.startsWith('tel:')) telefon ||= t;
    else if (href.startsWith('mailto:')) email ||= t;
    else if (/^https?:/.test(href)) web ||= href;
    else if (/^\+?\d[\d\s/()-]{6,}$/.test(t)) telefon ||= t;
    else adresa.push(t);
  }
  return { adresa: adresa.join(', '), telefon, email, web };
}

/** Tablica dvorane: retci „Oznaka: | vrijednost”, a prazna oznaka nastavlja prethodnu. */
export function tablica(html) {
  const polja = {};
  let oznaka = '';
  for (const tr of parse(html || '').querySelectorAll('tr')) {
    const [a, b] = tr.querySelectorAll('td,th');
    if (!b) continue;
    oznaka = tekst(a.innerHTML).replace(/:$/, '').toLowerCase() || oznaka;
    const href = b.querySelector('a')?.getAttribute('href') || '';
    (polja[oznaka] ||= []).push(/^https?:/.test(href) ? href : tekst(b.innerHTML));
  }
  return polja;
}

const TIP_SMJESTAJA = {
  'hotel': 'HOTEL', 'hostel': 'HOSTEL', 'pansion': 'PANSION', 'prenoćište': 'HOSTERLY',
  'sobe': 'ROOMS', 'apartman': 'APARTMENT', 'apartmani': 'APARTMENTS', 'studio apartman': 'STUDIO_APARTMENT',
  'vila': 'VILLA', 'kuća za odmor': 'HOLIDAY_HOME',
};

/** Smještaj sa stranica popisa. Ako ijedna stranica zakaže, vraća [] (ostaju prethodni podaci). */
export async function dohvatiSmjestaj(dohvati) {
  const sve = [];
  for (let str = 1; str <= 30; str++) {
    const html = await dohvati(`${TZ}/smjestaj/${str > 1 ? `page/${str}/` : ''}`);
    if (!html) return [];
    const dok = parse(html);
    for (const e of dok.querySelectorAll('.ungrouped-item')) {
      const naziv = tekst(e.querySelector('.ungrouped-title')?.innerHTML);
      if (!naziv) continue;
      const img = e.querySelector('.ungrouped-image img');
      const mala = (img?.getAttribute('srcset') || '').split(',').map(s => s.trim()).find(s => / 640w$/.test(s));
      const zvjezdica = parseInt(e.querySelector('.star-rating')?.getAttribute('aria-label') || '0', 10) || 0;
      sve.push({
        naziv: naziv + (zvjezdica ? ` ${'★'.repeat(Math.min(zvjezdica, 5))}` : ''),
        tip: TIP_SMJESTAJA[tekst(e.querySelector('.badge')?.innerHTML).toLowerCase()] || 'OSTALO',
        ...kontaktIzPopisa(e.querySelector('.ungrouped-content') || e),
        slika: mala?.split(' ')[0] || img?.getAttribute('src') || '',
      });
    }
    if (!dok.querySelector('.pagination-next')) break;
  }
  return sve;
}

const domena = u => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };

/**
 * Zadržava dosadašnji redoslijed popisa (nove stavke idu na kraj) i dosadašnju web adresu kad je na
 * novoj stranici nema ili je to ista domena (dosadašnje su provjerene i https, pa rade u prozoru kartice).
 */
export function uskladiSPrethodnim(nove, stare = []) {
  const kljuc = o => `${kljucNaziva(o.naziv)}|${o.tip || ''}`;
  const mjesto = new Map(stare.map((o, i) => [kljuc(o), i]).reverse());
  return nove
    .map((o, i) => ({ o, i, m: mjesto.get(kljuc(o)) ?? Infinity }))
    .sort((a, b) => (a.m === b.m ? a.i - b.i : a.m - b.m))
    .map(({ o, m }) => {
      const stari = stare[m]?.web || '';
      const ista = stari && (!o.web || `.${domena(o.web)}`.endsWith(`.${domena(stari)}`));
      return ista ? { ...o, web: stari } : o;
    });
}
