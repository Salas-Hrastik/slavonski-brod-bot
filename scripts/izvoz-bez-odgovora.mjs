// Mjesečni izvoz pitanja na koja bot nije imao podatak (CSV za Turističku zajednicu).
// Isto se može preuzeti i na stranici /admin (filtar „samo bez podatka” → Preuzmi CSV).
//
// Uporaba (iz bilo koje mape):
//   node ~/slavonski-brod-bot/scripts/izvoz-bez-odgovora.mjs 2026-12 > ~/Desktop/bez-odgovora-2026-12.csv
// Adresu baze skripta sama dohvati preko prijavljenog Vercel CLI-ja (privremena datoteka se odmah briše).
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { neon } from '@neondatabase/serverless';

const mjesec = process.argv[2] || new Date().toISOString().slice(0, 7);
if (!/^\d{4}-\d{2}$/.test(mjesec)) { console.error('Mjesec u obliku GGGG-MM, npr. 2026-12'); process.exit(1); }

if (!process.env.DATABASE_URL) {
  const projekt = join(dirname(fileURLToPath(import.meta.url)), '..');
  const dir = mkdtempSync(join(tmpdir(), 'sb-izvoz-'));
  try {
    execFileSync('vercel', ['env', 'pull', join(dir, '.env'), '--environment', 'production', '--yes'], { cwd: projekt, stdio: 'ignore' });
    const m = readFileSync(join(dir, '.env'), 'utf8').match(/^DATABASE_URL="?([^"\n]+)"?/m);
    if (m) process.env.DATABASE_URL = m[1];
  } catch {
    console.error('Vercel CLI nije mogao dohvatiti postavke (jeste li prijavljeni? `vercel login`).');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
if (!process.env.DATABASE_URL) { console.error('Nedostaje DATABASE_URL — je li baza povezana s projektom?'); process.exit(1); }

const sql = neon(process.env.DATABASE_URL);
const zapisi = await sql.query(`SELECT to_char(vrijeme AT TIME ZONE 'Europe/Zagreb', 'YYYY-MM-DD HH24:MI') AS datum, kategorija, jezik, nacin, pitanje
  FROM pitanja WHERE bez_podatka AND to_char(vrijeme AT TIME ZONE 'Europe/Zagreb', 'YYYY-MM') = $1 ORDER BY vrijeme`, [mjesec]);
const csv = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
console.log('﻿' + ['datum', 'kategorija', 'jezik', 'način unosa', 'pitanje'].join(';'));
for (const z of zapisi) console.log([z.datum, z.kategorija, z.jezik, z.nacin, z.pitanje].map(csv).join(';'));
console.error(`${zapisi.length} pitanja bez odgovora u ${mjesec}.`);
