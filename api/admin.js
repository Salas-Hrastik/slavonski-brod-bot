// Administratorski API za analitiku pitanja (stranica /admin).
// Zaštita (pristup samo vlasniku):
//   - prijava lozinkom iz varijable okoline ADMIN_LOZINKA (postavlja je vlasnik u Vercelu; nigdje drugdje nije zapisana)
//   - nakon prijave sesijski kolačić HttpOnly + Secure + SameSite=Strict, vrijedi 8 sati; lozinka se ne sprema u preglednik
//   - promjena lozinke odmah poništava sve sesije
//   - nakon 5 pogrešnih pokušaja s iste mreže u 15 minuta prijava se blokira (pamti se samo sažetak IP adrese, 24 h)
//   POST ?akcija=prijava {lozinka}   |   POST ?akcija=odjava
//   GET  ?akcija=pregled&od=GGGG-MM-DD&do=GGGG-MM-DD   statistika za razdoblje
//   GET  ?akcija=pitanja&od&do&q&nacin&jezik&kategorija&ishod=bez|djelomicno|odgovoreno&svi=1&stranica=1
//   GET  ?akcija=csv&...                                CSV (Excel, UTF-8 s BOM-om)
//   POST ?akcija=ai   {od, do}                          AI analiza tema i preporuka (troši Anthropic kredit)
import crypto from "node:crypto";
import Anthropic from "@anthropic-ai/sdk";
import { baza, osigurajShemu } from "./_analitika.js";

const TZ = 'Europe/Zagreb';
const hash = s => crypto.createHash('sha256').update(String(s || '')).digest();

const SESIJA_H = 8;
const kljucSesije = () => crypto.createHash('sha256').update('sb-admin-sesija|' + process.env.ADMIN_LOZINKA).digest();
const potpis = exp => crypto.createHmac('sha256', kljucSesije()).update(String(exp)).digest('base64url');
function kolacic(req, ime) {
  const m = (req.headers.cookie || '').split(/;\s*/).find(c => c.startsWith(ime + '='));
  return m ? decodeURIComponent(m.slice(ime.length + 1)) : '';
}
function imaSesiju(req) {
  const [exp, sig] = kolacic(req, 'sb_admin').split('.');
  if (!exp || !sig || Number(exp) < Date.now()) return false;
  const ok = Buffer.from(potpis(exp)), dan = Buffer.from(sig);
  return ok.length === dan.length && crypto.timingSafeEqual(ok, dan);
}
const tocnaLozinka = l => crypto.timingSafeEqual(hash(l), hash(process.env.ADMIN_LOZINKA));
const ipSazetak = req => crypto.createHash('sha256').update('sb-ip|' + (req.headers['x-forwarded-for'] || '').split(',')[0].trim()).digest('hex').slice(0, 32);

async function prijava(sql, req, res, lozinka) {
  await sql`CREATE TABLE IF NOT EXISTS admin_pokusaji (ip text NOT NULL, vrijeme timestamptz NOT NULL DEFAULT now())`;
  await sql`DELETE FROM admin_pokusaji WHERE vrijeme < now() - interval '24 hours'`;
  const ip = ipSazetak(req);
  const [{ n }] = await sql`SELECT count(*)::int AS n FROM admin_pokusaji WHERE ip = ${ip} AND vrijeme > now() - interval '15 minutes'`;
  if (n >= 5) return res.status(429).json({ greska: 'Previše pogrešnih pokušaja. Pokušajte ponovno za 15 minuta.' });
  if (!lozinka || !tocnaLozinka(lozinka)) {
    await sql`INSERT INTO admin_pokusaji (ip) VALUES (${ip})`;
    console.warn('[admin] neuspjela prijava');
    await new Promise(r => setTimeout(r, 800));
    return res.status(401).json({ greska: 'Pogrešna lozinka.' });
  }
  const exp = Date.now() + SESIJA_H * 36e5;
  res.setHeader('Set-Cookie', `sb_admin=${exp}.${potpis(exp)}; Path=/api/admin; Max-Age=${SESIJA_H * 3600}; HttpOnly; Secure; SameSite=Strict`);
  console.log('[admin] prijava uspješna');
  return res.status(200).json({ ok: true });
}

function razdoblje(q) {
  const danas = new Date().toISOString().slice(0, 10);
  const re = /^\d{4}-\d{2}-\d{2}$/;
  const doD = re.test(q.do || '') ? q.do : danas;
  const odD = re.test(q.od || '') ? q.od : new Date(Date.now() - 29 * 864e5).toISOString().slice(0, 10);
  return { od: odD, do: doD };
}

// Stari zapisi (prije 9. 12. 2026., spremala su se samo pitanja bez odgovora) i automatske dnevne
// provjere nemaju način unosa, pa se zadano ne broje; ?svi=1 ih uključuje.
const SAMO_GOSTI = `nacin IS DISTINCT FROM 'nepoznato'`;

// Ishod odgovora: „bez" = bot već na početku odgovora kaže da podatak nema (ili stari zapis bez teksta odgovora),
// „djelomicno" = odgovorio je, ali dio podatka nedostaje
const NEMA = String.raw`\ynemam\y|nije (upisan|naveden|popunjen|dostupn)|nisu (upisan|naveden|popunjen|dostupn)|ne raspolažem|ne mogu (potvrditi|pronaći)|i don'?t have|i do not have|no information (on|about)|not (listed|available) in my|habe (ich )?keine|liegen mir keine|nicht (verfügbar|hinterlegt)`.replace(/'/g, "''");
const ISHOD = `(CASE WHEN NOT bez_podatka THEN 'odgovoreno' WHEN odgovor IS NULL OR left(odgovor, 250) ~* '${NEMA}' THEN 'bez' ELSE 'djelomicno' END)`;

// WHERE za razdoblje i filtre → { where, params }
function filtri(q, { sFiltrima = true } = {}) {
  const { od, do: doD } = razdoblje(q);
  const params = [od, doD];
  const uv = [`vrijeme >= ($1::date)::timestamp AT TIME ZONE '${TZ}'`, `vrijeme < (($2::date) + 1)::timestamp AT TIME ZONE '${TZ}'`];
  if (q.svi !== '1') uv.push(SAMO_GOSTI);
  if (sFiltrima) {
    if (q.q) { params.push(`%${String(q.q).slice(0, 100)}%`); uv.push(`pitanje ILIKE $${params.length}`); }
    for (const k of ['nacin', 'jezik', 'kategorija', 'zemlja', 'uredaj', 'ruta']) {
      if (q[k]) { params.push(String(q[k]).slice(0, 30)); uv.push(`${k} = $${params.length}`); }
    }
    if (['odgovoreno', 'djelomicno', 'bez'].includes(q.ishod)) uv.push(`${ISHOD} = '${q.ishod}'`);
  }
  return { where: uv.join(' AND '), params, od, do: doD };
}

async function pregled(sql, q) {
  const { where, params, od, do: doD } = filtri(q);
  const grupa = (stupac, limit = 20) => sql.query(
    `SELECT COALESCE(${stupac}::text, '—') AS k, count(*)::int AS n FROM pitanja WHERE ${where} GROUP BY 1 ORDER BY 2 DESC LIMIT ${limit}`, params);
  const dana = Math.round((new Date(doD) - new Date(od)) / 864e5) + 1;
  const [ukupno, prethodno, poDanu, nacin, jezik, zemlja, uredaj, kategorija, ruta, objekti, kartice, sati, dani, najcesca, bez, klikovi, klikVrste] = await Promise.all([
    sql.query(`SELECT count(*)::int AS pitanja, count(DISTINCT razgovor)::int AS razgovori,
        count(*) FILTER (WHERE ${ISHOD} = 'bez')::int AS bez_podatka, count(*) FILTER (WHERE ${ISHOD} = 'djelomicno')::int AS djelomicno, count(*) FILTER (WHERE ruta = 'model')::int AS model,
        round(avg(trajanje_ms))::int AS prosjek_ms FROM pitanja WHERE ${where}`, params),
    sql.query(`SELECT count(*)::int AS pitanja FROM pitanja
        WHERE vrijeme >= (($1::date) - ${dana})::timestamp AT TIME ZONE '${TZ}' AND vrijeme < ($1::date)::timestamp AT TIME ZONE '${TZ}'${q.svi === '1' ? '' : ' AND ' + SAMO_GOSTI}`, [od]),
    sql.query(`SELECT to_char(vrijeme AT TIME ZONE '${TZ}', 'YYYY-MM-DD') AS k, count(*)::int AS n FROM pitanja WHERE ${where} GROUP BY 1 ORDER BY 1`, params),
    grupa('nacin'), grupa('jezik'), grupa('zemlja'), grupa('uredaj'), grupa('kategorija'), grupa('ruta'),
    sql.query(`SELECT trim(o) AS k, count(*)::int AS n FROM pitanja, unnest(string_to_array(objekt, ',')) AS o WHERE ${where} AND objekt IS NOT NULL GROUP BY 1 ORDER BY 2 DESC LIMIT 20`, params),
    sql.query(`SELECT c AS k, count(*)::int AS n FROM pitanja, unnest(kartice) AS c WHERE ${where} GROUP BY 1 ORDER BY 2 DESC LIMIT 20`, params),
    sql.query(`SELECT extract(hour FROM vrijeme AT TIME ZONE '${TZ}')::int AS k, count(*)::int AS n FROM pitanja WHERE ${where} GROUP BY 1 ORDER BY 1`, params),
    sql.query(`SELECT extract(isodow FROM vrijeme AT TIME ZONE '${TZ}')::int AS k, count(*)::int AS n FROM pitanja WHERE ${where} GROUP BY 1 ORDER BY 1`, params),
    sql.query(`SELECT min(pitanje) AS k, count(*)::int AS n FROM pitanja WHERE ${where} GROUP BY lower(trim(pitanje)) ORDER BY 2 DESC LIMIT 25`, params),
    sql.query(`SELECT to_char(vrijeme AT TIME ZONE '${TZ}', 'YYYY-MM-DD HH24:MI') AS vrijeme, pitanje, kategorija, jezik, ${ISHOD} AS ishod FROM pitanja WHERE ${where} AND bez_podatka ORDER BY vrijeme DESC LIMIT 50`, params),
    sql.query(`SELECT naziv AS k, count(*)::int AS n, count(*) FILTER (WHERE vrsta='karta')::int AS karta, count(*) FILTER (WHERE vrsta='web')::int AS web, count(*) FILTER (WHERE vrsta='telefon')::int AS telefon
        FROM klikovi WHERE vrijeme >= ($1::date)::timestamp AT TIME ZONE '${TZ}' AND vrijeme < (($2::date) + 1)::timestamp AT TIME ZONE '${TZ}' GROUP BY 1 ORDER BY 2 DESC LIMIT 20`, [od, doD]),
    sql.query(`SELECT vrsta AS k, count(*)::int AS n FROM klikovi WHERE vrijeme >= ($1::date)::timestamp AT TIME ZONE '${TZ}' AND vrijeme < (($2::date) + 1)::timestamp AT TIME ZONE '${TZ}' GROUP BY 1 ORDER BY 2 DESC`, [od, doD]),
  ]);
  return { od, do: doD, dana, ukupno: ukupno[0], prethodno: prethodno[0].pitanja, poDanu, nacin, jezik, zemlja, uredaj, kategorija, ruta, objekti, kartice, sati, dani, najcesca, bez, klikovi, klikVrste };
}

async function pitanja(sql, q) {
  const { where, params } = filtri(q);
  const str = Math.max(1, parseInt(q.stranica || '1', 10));
  const rows = await sql.query(`SELECT to_char(vrijeme AT TIME ZONE '${TZ}', 'YYYY-MM-DD HH24:MI') AS vrijeme, pitanje, nacin, jezik, zemlja, uredaj, kategorija, objekt, ruta, ${ISHOD} AS ishod, kartice, trajanje_ms, redni_broj, odgovor
    FROM pitanja WHERE ${where} ORDER BY id DESC LIMIT 50 OFFSET ${(str - 1) * 50}`, params);
  const [{ n }] = await sql.query(`SELECT count(*)::int AS n FROM pitanja WHERE ${where}`, params);
  return { ukupno: n, stranica: str, stranica_ukupno: Math.max(1, Math.ceil(n / 50)), pitanja: rows };
}

async function csv(sql, q, res) {
  const { where, params, od, do: doD } = filtri(q);
  const rows = await sql.query(`SELECT to_char(vrijeme AT TIME ZONE '${TZ}', 'YYYY-MM-DD HH24:MI') AS vrijeme, pitanje, nacin, jezik, zemlja, uredaj, kategorija, objekt, ruta, ${ISHOD} AS ishod, array_to_string(kartice, ' | ') AS kartice, trajanje_ms, redni_broj
    FROM pitanja WHERE ${where} ORDER BY id LIMIT 100000`, params);
  const stupci = ['vrijeme', 'pitanje', 'nacin', 'jezik', 'zemlja', 'uredaj', 'kategorija', 'objekt', 'ruta', 'ishod', 'kartice', 'trajanje_ms', 'redni_broj'];
  const c = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const tijelo = '﻿' + stupci.join(';') + '\n' + rows.map(r => stupci.map(k => c(r[k] === true ? 'da' : r[k] === false ? 'ne' : r[k])).join(';')).join('\n');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="pitanja-${od}_${doD}.csv"`);
  return res.status(200).send(tijelo);
}

async function aiAnaliza(sql, q) {
  const p = await pregled(sql, q);
  const { where, params } = filtri(q, { sFiltrima: false });
  const uzorak = await sql.query(`SELECT min(pitanje) AS pitanje, count(*)::int AS n, bool_or(${ISHOD} = 'bez') AS bez, bool_or(${ISHOD} = 'djelomicno') AS djelomicno, min(jezik) AS jezik, min(nacin) AS nacin
    FROM pitanja WHERE ${where} GROUP BY lower(trim(pitanje)) ORDER BY 2 DESC, 1 LIMIT 400`, params);
  if (!p.ukupno.pitanja) return { tekst: 'U odabranom razdoblju nema pitanja za analizu.' };
  const statistika = { razdoblje: `${p.od} – ${p.do}`, ukupno: p.ukupno, prethodno_razdoblje: p.prethodno, nacin_unosa: p.nacin, jezik: p.jezik, zemlja: p.zemlja, uredaj: p.uredaj, kategorija: p.kategorija, objekti: p.objekti, klikovi_na_kartice: p.klikovi, sati: p.sati, dani_u_tjednu: p.dani };
  const popis = uzorak.map(r => `${r.n}× [${r.jezik || '?'}${r.nacin === 'glas' ? ', glas' : ''}${r.bez ? ', BEZ PODATKA' : r.djelomicno ? ', DJELOMIČNO' : ''}] ${r.pitanje}`).join('\n');
  const params2 = {
    model: 'claude-sonnet-5-5',
    max_tokens: 6000,
    output_config: { effort: 'medium' },
    system: 'Ti si analitičar za Turističku zajednicu područja „Slavonski Brod-Posavina”. Analiziraš anonimna pitanja koja gosti postavljaju AI turističkom informatoru (chatbotu) i pišeš sažet izvještaj na hrvatskom za donošenje marketinških odluka i unapređenje bota. Oslanjaj se isključivo na priložene brojke i pitanja; ne izmišljaj podatke, a gdje je uzorak premalen za zaključak, to reci. Ne pokušavaj identificirati osobe.',
    messages: [{ role: 'user', content: `STATISTIKA (JSON):\n${JSON.stringify(statistika)}\n\nPITANJA (broj ponavljanja, jezik, način unosa, oznaka BEZ PODATKA ako bot nije znao odgovor ili DJELOMIČNO ako je nedostajao dio podatka):\n${popis}\n\nNapiši izvještaj u Markdownu s ovim dijelovima:\n1. **Ukratko** — 3–5 rečenica: obujam, trend u odnosu na prethodno razdoblje, najvažniji uvid.\n2. **Teme i potrebe gostiju** — glavne teme pitanja s približnim udjelom i primjerima.\n3. **Tko pita** — jezici, zemlje, uređaji, glas naspram tipkanja, kada pitaju (sati/dani).\n4. **Što bot ne zna** — praznine u bazi koje treba dopuniti (konkretni objekti i polja).\n5. **Preporuke za marketing** — 4–6 konkretnih, provedivih preporuka utemeljenih na podacima.\n6. **Preporuke za bota** — 3–5 poboljšanja (sadržaj, prijedlozi pitanja, jezici).` }],
  };
  const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY?.trim() });
  let r;
  try {
    // Ako sigurnosni klasifikator odbije zahtjev, poslužitelj ga sam ponovi na zamjenskom modelu
    r = await client.beta.messages.create({ ...params2, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' });
  } catch (e) {
    if (e?.status !== 400) throw e;
    r = await client.messages.create(params2);
  }
  if (r.stop_reason === 'refusal') return { tekst: 'Model je odbio izraditi analizu za ovo razdoblje. Pokušajte s kraćim razdobljem.' };
  const tekst = (r.content || []).filter(b => b.type === 'text').map(b => b.text).join('');
  console.log(`[admin-ai] ${p.od}–${p.do} pitanja=${p.ukupno.pitanja} in=${r.usage?.input_tokens} out=${r.usage?.output_tokens}`);
  return { tekst, model: r.model, razdoblje: `${p.od} – ${p.do}` };
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!process.env.ADMIN_LOZINKA) return res.status(503).json({ greska: 'Administracija nije uključena.' });
  const sql = baza();
  if (!sql) return res.status(503).json({ greska: 'Baza nije povezana.' });
  const q = { ...(req.query || {}), ...(typeof req.body === 'object' && req.body ? req.body : {}) };
  const akcija = q.akcija || 'pregled';
  try {
    if (akcija === 'prijava' && req.method === 'POST') return await prijava(sql, req, res, String(q.lozinka || ''));
    if (akcija === 'odjava') { res.setHeader('Set-Cookie', 'sb_admin=; Path=/api/admin; Max-Age=0; HttpOnly; Secure; SameSite=Strict'); return res.status(200).json({ ok: true }); }
    if (!imaSesiju(req)) return res.status(401).json({ greska: 'Potrebna je prijava.' });
    await osigurajShemu();
    if (akcija === 'pregled') return res.status(200).json(await pregled(sql, q));
    if (akcija === 'pitanja') return res.status(200).json(await pitanja(sql, q));
    if (akcija === 'csv') return await csv(sql, q, res);
    if (akcija === 'ai' && req.method === 'POST') return res.status(200).json(await aiAnaliza(sql, q));
    return res.status(400).json({ greska: 'Nepoznata akcija.' });
  } catch (e) {
    console.error('[admin]', e?.status, e?.message);
    return res.status(500).json({ greska: 'Greška: ' + String(e?.message || e).slice(0, 200) });
  }
}
