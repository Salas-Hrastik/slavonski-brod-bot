// Mjesečni izvoz pitanja na koja bot nije imao podatak (CSV za Turističku zajednicu).
// Zapisi su anonimni (datum, kategorija, jezik, pitanje bez e-maila i brojeva telefona; bez IP adrese).
//
// Uporaba (iz bilo koje mape):
//   node ~/slavonski-brod-bot/scripts/izvoz-bez-odgovora.mjs 2026-12 > ~/Desktop/bez-odgovora-2026-12.csv
// Token za Blob skripta sama dohvati preko prijavljenog Vercel CLI-ja (vercel env pull u privremenu
// datoteku koja se odmah briše); uzima samo BLOB_READ_WRITE_TOKEN.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { list, get } from '@vercel/blob';

const mjesec = process.argv[2] || new Date().toISOString().slice(0, 7);
if (!/^\d{4}-\d{2}$/.test(mjesec)) { console.error('Mjesec u obliku GGGG-MM, npr. 2026-12'); process.exit(1); }

if (!process.env.BLOB_READ_WRITE_TOKEN) {
  const projekt = join(dirname(fileURLToPath(import.meta.url)), '..');
  const dir = mkdtempSync(join(tmpdir(), 'sb-izvoz-'));
  try {
    execFileSync('vercel', ['env', 'pull', join(dir, '.env'), '--environment', 'production', '--yes'], { cwd: projekt, stdio: 'ignore' });
    const m = readFileSync(join(dir, '.env'), 'utf8').match(/^BLOB_READ_WRITE_TOKEN="?([^"\n]+)"?/m);
    if (m) process.env.BLOB_READ_WRITE_TOKEN = m[1];
  } catch {
    console.error('Vercel CLI nije mogao dohvatiti postavke (jeste li prijavljeni? `vercel login`).');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
if (!process.env.BLOB_READ_WRITE_TOKEN) { console.error('Nedostaje BLOB_READ_WRITE_TOKEN — je li Blob spremište povezano s projektom?'); process.exit(1); }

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
console.log('\ufeff' + ['datum', 'kategorija', 'jezik', 'pitanje'].join(';'));
for (const z of zapisi) console.log([z.datum.slice(0, 16).replace('T', ' '), z.kategorija, z.jezik, z.pitanje].map(csv).join(';'));
console.error(`${zapisi.length} pitanja bez odgovora u ${mjesec}.`);
