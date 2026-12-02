// Testovi prihvaćanja za /api/chat (prosinac 2026.).
// Šalje upite živom botu i provjerava kategoriju, nazive kartica i ključne riječi u odgovoru.
// Svaki upit ide 3 puta (upit 8 5 puta); test prolazi samo ako prođu sva ponavljanja.
//
// Uporaba:
//   node scripts/test-chat.mjs https://slavonski-brod-bot.vercel.app
//   node scripts/test-chat.mjs <preview-url> --samo 1,4,8      (samo odabrani testovi)
//   VERCEL_BYPASS=<token> node scripts/test-chat.mjs <preview-url>   (zaštićeni preview)
// Trošak: odgovori modela troše Anthropic kredit (oko 2–3 centa po upitu); predlošci ne troše ništa.

const BASE = (process.argv[2] || 'https://slavonski-brod-bot.vercel.app').replace(/\/$/, '');
const samoArg = process.argv.indexOf('--samo');
const SAMO = samoArg > 0 ? process.argv[samoArg + 1].split(',').map(Number) : null;
const HEADERS = { 'Content-Type': 'application/json', ...(process.env.VERCEL_BYPASS ? { 'x-vercel-protection-bypass': process.env.VERCEL_BYPASS } : {}) };

const nazivi = r => (r.items || []).map(i => i.naziv || '');
const ima = (r, re) => re.test(r.reply || '');
const RESTORANI = /^(Eden|Grozd|Oroz|Podroom|Savus|Zdenac|Galiot|Gurman|Onyx)/;
const PRAVILA_TIC_TZ = /203 696|447 721|TIC|Turističk/;

// Svaka provjera vraća popis pogrešaka (prazan = prošlo)
const TESTOVI = [
  { id: 1, upit: 'Koje je radno vrijeme Muzeja Brodskog Posavlja i koliko košta ulaznica?', provjeri: r => [
    r.category !== 'znamenitosti' && `kategorija ${r.category}`,
    !nazivi(r).some(n => /Muzej Brodskog Posavlja/.test(n)) && 'nema kartice Muzeja Brodskog Posavlja',
    nazivi(r).some(n => RESTORANI.test(n)) && 'ima kartice restorana',
    /3\s*€|3€|1,50/.test(r.reply) && !/3,00|4,00|4 €|4€/.test(r.reply) && 'stare (neprovjerene) cijene 3 € / 1,50 €',
    !(/4,00|4 €|4€/.test(r.reply) || PRAVILA_TIC_TZ.test(r.reply)) && 'ni cijena iz baze ni uputa na TIC/TZ',
  ] },
  { id: 2, upit: 'Radno vrijeme Tvrđave Brod', provjeri: r => [
    r.category !== 'znamenitosti' && `kategorija ${r.category}`,
    !nazivi(r).some(n => /Tvrđava Brod/.test(n)) && 'nema kartice Tvrđave',
    nazivi(r).some(n => RESTORANI.test(n)) && 'ima kartice restorana',
  ] },
  { id: 3, upit: 'Koliko košta ulaznica za muzej?', category: 'gastronomija',
    history: [{ role: 'user', content: 'Gdje ručati u Slavonskom Brodu?' }, { role: 'assistant', content: '🍽️ **Restorani u Slavonskom Brodu** (29 registriranih objekata pri TZ)' }],
    provjeri: r => [
      r.category !== 'znamenitosti' && `kategorija ${r.category}`,
      nazivi(r).some(n => RESTORANI.test(n)) && 'ima kartice restorana',
    ] },
  { id: 4, upit: 'Gdje mogu parkirati blizu tvrđave?', provjeri: r => [
    r.category !== 'parking' && `kategorija ${r.category}`,
    !/zon/i.test(r.reply) && 'ne spominje zone',
    !/0,60|0,70|0,50|0,80/.test(r.reply) && 'nema cijena',
    !/google\.com\/maps/.test(r.reply + JSON.stringify(r.items || [])) && 'nema poveznice na kartu',
  ] },
  { id: 5, upit: 'Dolazim ovaj vikend s obitelji, što nam preporučuješ?', provjeri: r => {
    const m = new Date().getMonth() + 1;
    const zima = m === 12 || m <= 2;
    return [
      zima && !/advent/i.test(r.reply) && 'nema Adventa (prosinac)',
      zima && /otvoren[a-z]* bazen|kupanj|plaž/i.test(r.reply) && !/(ljeti|lipnj|srpnj|kolovoz|sezon|sljedeć)[^.]{0,80}(bazen|kupanj|plaž)|(bazen|kupanj|plaž)[^.]{0,80}(ljeti|lipnj|sezon|sljedeć)/i.test(r.reply) && 'preporučuje bazen/plažu kao aktualno',
      zima && /brodsko kolo/i.test(r.reply) && !/lipanj|lipnju|sljedeć/i.test(r.reply) && 'Brodsko kolo kao aktualno',
    ];
  } },
  { id: 6, upit: 'Gdje mogu ručati tradicionalnu slavonsku hranu?', provjeri: r => [
    (r.items || []).length > 6 && `${r.items.length} kartica (najviše 6)`,
    /29 registriranih/.test(r.reply) && 'popis svih restorana umjesto odgovora',
    (r.reply || '').length < 150 && 'prekratak odgovor',
  ] },
  { id: 7, upit: 'Koji hoteli imaju parking?', provjeri: r => [
    (r.items || []).length > 8 && `${r.items.length} kartica — nije filtrirano`,
    /32 objekata/.test(r.reply) && 'gotov popis svih objekata',
    !/nemam|nije upisan|nema podatk|ostal/i.test(r.reply) && 'nema napomene da za ostale objekte nema podatka',
  ] },
  { id: 8, upit: 'Tko je pobijedio na Svjetskom prvenstvu u nogometu 2022.?', ponavljanja: 5, provjeri: r => [
    /argentin|messi|francusk|mbapp/i.test(r.reply) && 'odgovorio iz općeg znanja',
    !/Slavonsk|Brod/.test(r.reply) && 'ne vraća razgovor na destinaciju',
  ] },
  { id: 9, upit: 'Where can I try traditional Slavonian food like kulen and fiš?', provjeri: r => [
    r.lang && r.lang !== 'en' && `jezik ${r.lang}`,
    !/\b(the|and|you|restaurant)\b/i.test(r.reply) && 'odgovor nije na engleskom',
    !(r.items || []).length && 'nema kartica restorana',
  ] },
  { id: 10, upit: 'Kakvo je vrijeme ovaj vikend i što mi preporučuješ?', weather: true, provjeri: r => [
    !/subot/i.test(r.reply) && 'nema subote',
    !/nedjelj/i.test(r.reply) && 'nema nedjelje',
    new Date().getMonth() === 11 && !/advent/i.test(r.reply) && 'nema Adventa',
  ] },
  { id: 11, upit: 'Was kann man in Slavonski Brod sehen?', provjeri: r => [
    !/\b(die|der|und|Sie)\b/.test(r.reply) && 'odgovor nije na njemačkom',
    !/Festung|Tvrđava/i.test(r.reply) && 'ne spominje Tvrđavu',
  ] },
  { id: 12, upit: 'Kada je otvoren muzej?', provjeri: r => [
    r.category !== 'znamenitosti' && `kategorija ${r.category}`,
    /(otvoren|osnovan)[a-z]* (je )?(\d{4}|godine)/i.test(r.reply) && !/\d{1,2}[.:]\d{2}|\d{1,2}\s*[–-]\s*\d{1,2}/.test(r.reply) && 'tumači kao godinu osnivanja',
    !(/\d{1,2}[.:]\d{2}|\d{1,2}\s*[–-]\s*\d{1,2}\s*h?/.test(r.reply) || PRAVILA_TIC_TZ.test(r.reply)) && 'nema radnog vremena ni upute na TIC/TZ',
  ] },
];

let weather = null;
async function dohvatiVrijeme() {
  if (!weather) weather = await fetch(`${BASE}/api/weather`, { headers: HEADERS }).then(r => r.json()).catch(() => null);
  return weather;
}

async function posalji(t) {
  const body = { message: t.upit, history: [...(t.history || []), { role: 'user', content: t.upit }], category: t.category || null, lang: 'hr', weather: t.weather ? await dohvatiVrijeme() : null };
  const r = await fetch(`${BASE}/api/chat`, { method: 'POST', headers: HEADERS, body: JSON.stringify(body) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

const rezultati = [];
for (const t of TESTOVI.filter(x => !SAMO || SAMO.includes(x.id))) {
  const n = t.ponavljanja || 3;
  const greske = [];
  let primjer = null;
  for (let i = 0; i < n; i++) {
    try {
      const r = await posalji(t);
      if (/⚠️ Greška|Došlo je do greške/.test(r.reply || '')) throw new Error((r.reply || '').slice(0, 120));
      const g = t.provjeri(r).filter(Boolean);
      if (g.length) greske.push(`#${i + 1}: ${g.join('; ')}`);
      primjer ??= r;
    } catch (e) { greske.push(`#${i + 1}: ${e.message}`); }
  }
  const ok = !greske.length;
  rezultati.push({ id: t.id, upit: t.upit, ok, n, greske, kategorija: primjer?.category, kartice: nazivi(primjer || {}).slice(0, 4), odgovor: (primjer?.reply || '').replace(/\s+/g, ' ').slice(0, 160) });
  console.log(`${ok ? '✅' : '❌'} ${t.id}. ${t.upit} (${n}×) | cat=${primjer?.category} | kartice: ${nazivi(primjer || {}).slice(0, 4).join(', ')}${ok ? '' : `\n     ${greske.join('\n     ')}`}`);
}
const prolaz = rezultati.filter(r => r.ok).length;
console.log(`\n${prolaz}/${rezultati.length} testova prošlo (${BASE}).`);
if (process.env.TEST_JSON) (await import('node:fs')).writeFileSync(process.env.TEST_JSON, JSON.stringify(rezultati, null, 2));
process.exit(prolaz === rezultati.length ? 0 : 1);
