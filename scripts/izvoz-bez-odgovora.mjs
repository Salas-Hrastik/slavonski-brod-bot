// Mjesečni izvoz pitanja na koja bot nije imao podatak (CSV za Turističku zajednicu).
// Zapisi su anonimni (datum, kategorija, jezik, pitanje bez e-maila i brojeva telefona; bez IP adrese).
//
// Uporaba:
//   BLOB_READ_WRITE_TOKEN=... node scripts/izvoz-bez-odgovora.mjs 2026-12  > bez-odgovora-2026-12.csv
// Token se dobije s `vercel env pull` nakon što se Blob spremište poveže s projektom
// (Vercel → Storage → Blob → Connect to Project).
import { list, get } from '@vercel/blob';

const mjesec = process.argv[2] || new Date().toISOString().slice(0, 7);
if (!/^\d{4}-\d{2}$/.test(mjesec)) { console.error('Mjesec u obliku GGGG-MM, npr. 2026-12'); process.exit(1); }
if (!process.env.BLOB_READ_WRITE_TOKEN) { console.error('Nedostaje BLOB_READ_WRITE_TOKEN (vercel env pull).'); process.exit(1); }

const zapisi = [];
let cursor;
do {
  const r = await list({ prefix: `bez-odgovora/${mjesec}/`, cursor, limit: 1000 });
  for (const b of r.blobs) {
    const g = await get(b.pathname, { access: 'private' });
    if (!g || g.statusCode !== 200) continue;
    zapisi.push(JSON.parse(await new Response(g.stream).text()));
  }
  cursor = r.hasMore ? r.cursor : undefined;
} while (cursor);

zapisi.sort((a, b) => a.datum.localeCompare(b.datum));
const csv = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
console.log(['datum', 'kategorija', 'jezik', 'pitanje'].join(';'));
for (const z of zapisi) console.log([z.datum.slice(0, 16).replace('T', ' '), z.kategorija, z.jezik, z.pitanje].map(csv).join(';'));
console.error(`${zapisi.length} pitanja bez odgovora u ${mjesec}.`);
