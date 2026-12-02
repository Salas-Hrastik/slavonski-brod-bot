// Lokalni test usmjerivača bez troška: poziv modelu je lažiran, provjerava se samo
// kamo pitanje ode (kategorija, predložak ili model, kartice, odjeljci podataka za model).
// Uporaba: node scripts/test-usmjerivac.mjs
const pozivi = [];
const pravi = globalThis.fetch;
globalThis.fetch = async (url, opts) => {
  if (String(url).includes('anthropic')) {
    pozivi.push(JSON.parse(opts.body));
    return new Response(JSON.stringify({ id: 'x', type: 'message', role: 'assistant', model: 'm', content: [{ type: 'text', text: 'Odgovor.' }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } }), { status: 200, headers: { 'content-type': 'application/json' } });
  }
  return pravi(url, opts);
};
process.env.ANTHROPIC_API_KEY = 'test';
console.log = (orig => (...a) => { if (!String(a[0]).startsWith('[cache]') && !String(a[0]).startsWith('[bez-podatka]')) orig(...a); })(console.log);
const { default: handler } = await import(new URL('../api/chat.js', import.meta.url));

async function pitaj(message, category = null, history = []) {
  pozivi.length = 0;
  let out;
  const res = { status() { return this; }, json(o) { out = o; return this; }, setHeader() {}, writeHead() {}, write() {}, end() {} };
  await handler({ method: 'POST', body: { message, history, category }, headers: {} }, res);
  const sys = pozivi[0]?.system?.map(s => s.text).join('\n') || '';
  return { ...out, model: pozivi.length > 0, sys, nazivi: (out?.items || []).map(i => i.naziv) };
}

const T = [
  ['Koje je radno vrijeme Muzeja Brodskog Posavlja i koliko košta ulaznica?', null, r => r.category === 'znamenitosti' && r.nazivi[0] === 'Muzej Brodskog Posavlja' && r.sys.includes('TRAŽENI OBJEKT')],
  ['Radno vrijeme Tvrđave Brod', null, r => r.category === 'znamenitosti' && r.nazivi.includes('Tvrđava Brod')],
  ['Koliko košta ulaznica za muzej?', 'gastronomija', r => r.category === 'znamenitosti'],
  ['Gdje mogu parkirati blizu tvrđave?', null, r => r.category === 'parking' && r.sys.includes('PARKIRANJE U SLAVONSKOM BRODU') && r.items.length > 0],
  ['Dolazim ovaj vikend s obitelji, što nam preporučuješ?', null, r => r.model && r.sys.includes('SEZONA I MANIFESTACIJE')],
  ['Gdje mogu ručati tradicionalnu slavonsku hranu?', null, r => r.model && r.items.length <= 6],
  ['Koji hoteli imaju parking?', null, r => r.model && r.sys.includes('FILTAR PO SVOJSTVU') && r.items.length <= 6],
  ['Tko je pobijedio na Svjetskom prvenstvu u nogometu 2022.?', null, r => !r.model && /turistički informator/.test(r.reply)],
  ['Where can I try traditional Slavonian food like kulen and fiš?', null, r => r.model && r.category === 'gastronomija'],
  ['Was kann man in Slavonski Brod sehen?', null, r => r.model],
  ['Kada je otvoren muzej?', null, r => r.category === 'znamenitosti' && r.sys.includes('TRAŽENI OBJEKT')],
  // Postojeće ponašanje koje mora ostati
  ['Gdje ručati u Slavonskom Brodu?', null, r => !r.model && r.items.length === 29],
  ['Smještaj u Slavonskom Brodu', null, r => !r.model && r.items.length > 20],
  ['Što vidjeti u Slavonskom Brodu?', null, r => !r.model && r.nazivi.includes('Muzej Brodskog Posavlja')],
  ['Gdje na kavu?', null, r => !r.model && r.items.length === 15],
  ['a koji rade nedjeljom?', 'gastronomija', r => r.category === 'gastronomija'],
  ['Ima li hotel koji prima pse?', null, r => r.sys.includes('FILTAR PO SVOJSTVU') && r.nazivi.includes('Garten')],
  ['Hotel s konferencijskom dvoranom za 50 osoba?', null, r => r.category === 'konferencije'],
  ['Koliko košta pizza u Orozu?', null, r => r.category === 'gastronomija' && r.sys.includes('CJENICI JELA')],
  ['Who won the World Cup 2022?', null, r => !r.model && /tourist guide/.test(r.reply)],
];

let ok = 0;
for (const [q, cat, check] of T) {
  const r = await pitaj(q, cat);
  const pass = !!check(r);
  ok += pass;
  console.log(`${pass ? '✅' : '❌'} ${q}${cat ? ` [prethodno: ${cat}]` : ''} → ${r.model ? 'model' : 'predložak'}, ${r.category}, ${r.items?.length || 0} kartica`);
}
console.log(`\n${ok}/${T.length} prošlo`);
process.exit(ok === T.length ? 0 : 1);
