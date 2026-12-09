// Analitika pitanja (prosinac 2026.): svako pitanje botu (pisano ili izgovoreno) sprema se u
// Postgres (Neon, Frankfurt) s anonimnim obilježjima, za administratorsku stranicu /admin.
// Ne sprema se IP adresa ni grad; e-mail i brojevi telefona brišu se iz teksta pitanja.
// Zapisi stariji od 13 mjeseci brišu se automatski. Datoteka s _ nije zasebna API ruta.
import { neon } from "@neondatabase/serverless";
import { waitUntil } from "@vercel/functions";
import { anonimiziraj } from "./_usmjerivac.js";

export const CUVANJE_MJESECI = 13;

let _sql = null;
export function baza() {
  const url = process.env.DATABASE_URL || process.env.POSTGRES_URL;
  if (!url) return null;
  if (!_sql) _sql = neon(url);
  return _sql;
}

let _shema = null;
export function osigurajShemu() {
  const sql = baza();
  if (!sql) return Promise.resolve(false);
  _shema ??= (async () => {
    await sql`CREATE TABLE IF NOT EXISTS pitanja (
      id            bigserial PRIMARY KEY,
      vrijeme       timestamptz NOT NULL DEFAULT now(),
      pitanje       text NOT NULL,
      nacin         text,          -- glas | tekst | kategorija | prijedlog | nepoznato
      jezik         text,          -- jezik odgovora (hr/en/de)
      jezik_sucelja text,
      zemlja        text,          -- ISO kod države iz mreže (bez IP adrese i grada)
      uredaj        text,          -- mobitel | tablet | racunalo
      kategorija    text,
      objekt        text,          -- imenovani objekt u pitanju (npr. Tvrđava Brod)
      ruta          text,          -- model | popis | predlozak | izvan_teme | vrijeme
      kartice       text[],
      bez_podatka   boolean NOT NULL DEFAULT false,
      trajanje_ms   integer,
      razgovor      text,          -- slučajna oznaka kartice preglednika (ne prati osobu)
      redni_broj    integer,       -- koje je to pitanje u razgovoru
      odgovor       text           -- početak odgovora (za provjeru kvalitete)
    )`;
    await sql`CREATE INDEX IF NOT EXISTS pitanja_vrijeme ON pitanja (vrijeme)`;
    await sql`CREATE TABLE IF NOT EXISTS klikovi (
      id        bigserial PRIMARY KEY,
      vrijeme   timestamptz NOT NULL DEFAULT now(),
      naziv     text NOT NULL,     -- naziv kartice (objekta)
      vrsta     text NOT NULL,     -- karta | web | telefon | recenzija
      kategorija text,
      razgovor  text,
      zemlja    text,
      uredaj    text
    )`;
    await sql`CREATE INDEX IF NOT EXISTS klikovi_vrijeme ON klikovi (vrijeme)`;
    return true;
  })().catch(e => { _shema = null; throw e; });
  return _shema;
}

export function uredajIz(ua = '') {
  if (/iPad|Tablet|SM-T|Tab\b/i.test(ua)) return 'tablet';
  if (/Mobi|iPhone|Android/i.test(ua)) return 'mobitel';
  return ua ? 'racunalo' : null;
}
const kratko = (v, n) => (v == null ? null : String(v).slice(0, n));
const NACINI = new Set(['glas', 'tekst', 'kategorija', 'prijedlog']);

// Prati jedan zahtjev na /api/chat: presreće odgovor (JSON ili završni NDJSON redak)
// i nakon slanja gostu sprema zapis. chat.js puni `meta` (ruta, objekt, bez_podatka).
export function pratiPitanje(req, res) {
  const t0 = Date.now();
  const b = req.body || {};
  const meta = { ruta: 'predlozak', objekt: null, bez_podatka: false };
  if (!baza() || !b.message || b.message === '__warmup__') return meta;

  let spremljeno = false;
  const spremi = payload => {
    if (spremljeno || !payload) return;
    spremljeno = true;
    const h = req.headers || {};
    const zapis = {
      pitanje: anonimiziraj(b.message).slice(0, 1000),
      nacin: NACINI.has(b.izvor) ? b.izvor : 'nepoznato',
      jezik: kratko(payload.lang || b.lang, 5),
      jezik_sucelja: kratko(b.lang, 5),
      zemlja: kratko(h['x-vercel-ip-country'], 2),
      uredaj: uredajIz(h['user-agent']),
      kategorija: kratko(payload.category, 30),
      objekt: kratko(meta.objekt, 120),
      ruta: meta.ruta,
      kartice: (payload.items || []).map(i => kratko(i.naziv, 120)).filter(Boolean).slice(0, 40),
      bez_podatka: !!meta.bez_podatka,
      trajanje_ms: Date.now() - t0,
      razgovor: kratko(b.razgovor, 40),
      redni_broj: Array.isArray(b.history) ? b.history.filter(m => m?.role === 'user').length || 1 : 1,
      odgovor: kratko(payload.reply, 600),
    };
    waitUntil(upisi(zapis).catch(e => console.error('[analitika] zapis nije spremljen:', e?.message)));
  };

  const json = res.json.bind(res);
  res.json = o => { spremi(o); return json(o); };
  const write = res.write.bind(res);
  res.write = (chunk, ...r) => {
    const s = typeof chunk === 'string' ? chunk : '';
    if (s.startsWith('{"type":"done"')) { try { spremi(JSON.parse(s)); } catch {} }
    return write(chunk, ...r);
  };
  return meta;
}

async function upisi(z) {
  const sql = baza();
  await osigurajShemu();
  await sql`INSERT INTO pitanja (pitanje, nacin, jezik, jezik_sucelja, zemlja, uredaj, kategorija, objekt, ruta, kartice, bez_podatka, trajanje_ms, razgovor, redni_broj, odgovor)
    VALUES (${z.pitanje}, ${z.nacin}, ${z.jezik}, ${z.jezik_sucelja}, ${z.zemlja}, ${z.uredaj}, ${z.kategorija}, ${z.objekt}, ${z.ruta}, ${z.kartice}, ${z.bez_podatka}, ${z.trajanje_ms}, ${z.razgovor}, ${z.redni_broj}, ${z.odgovor})`;
  // Otprilike jednom u 200 zapisa obriši zapise starije od roka čuvanja
  if (Math.random() < 0.005) {
    await sql.query(`DELETE FROM pitanja WHERE vrijeme < now() - interval '${CUVANJE_MJESECI} months'`);
    await sql.query(`DELETE FROM klikovi WHERE vrijeme < now() - interval '${CUVANJE_MJESECI} months'`);
  }
}

export async function upisiKlik(req, k) {
  const sql = baza();
  if (!sql) return;
  await osigurajShemu();
  const h = req.headers || {};
  await sql`INSERT INTO klikovi (naziv, vrsta, kategorija, razgovor, zemlja, uredaj)
    VALUES (${kratko(k.naziv, 120)}, ${kratko(k.vrsta, 12)}, ${kratko(k.kategorija, 30)}, ${kratko(k.razgovor, 40)}, ${kratko(h['x-vercel-ip-country'], 2)}, ${uredajIz(h['user-agent'])})`;
}
