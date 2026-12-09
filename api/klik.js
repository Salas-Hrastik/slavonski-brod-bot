// Bilježenje klika na karticu (Karta / Web / Telefon / Recenzija) — anonimno, za analitiku interesa.
import { upisiKlik } from "./_analitika.js";

const VRSTE = new Set(['karta', 'web', 'telefon', 'recenzija']);

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).end();
  try {
    const b = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    if (b.naziv && VRSTE.has(b.vrsta)) await upisiKlik(req, b);
  } catch (e) {
    console.error('[klik]', e?.message);
  }
  return res.status(204).end();
}
