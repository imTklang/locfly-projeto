// Testa a abordagem original (URL params) e dumpa o body completo de itinerary/vehicles
import { launch } from 'cloakbrowser';
import { writeFileSync } from 'fs';

const browser = await launch({
  headless: true, locale: 'pt-BR', timezone: 'America/Sao_Paulo',
  humanize: true, args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
});
const ctx = await browser.newContext({ locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', viewport: { width: 1366, height: 768 } });
const page = await ctx.newPage();

const captured = [];
page.on('response', async res => {
  const url = res.url();
  const ct = res.headers()['content-type'] || '';
  if (!ct.includes('json')) return;
  if (/(analytics|fonts|doubleclick|gtm|amplitude|securiti|stripe|adnxs|rb_bf)/i.test(url)) return;
  try {
    const body = await res.text();
    captured.push({ status: res.status(), url, body });
    if (url.includes('itinerary') || url.includes('vehicle') || url.includes('rate')) {
      console.log(`\n[🎯 JSON ${res.status()}] ${url}`);
      console.log(body.slice(0, 3000));
    }
  } catch {}
});

page.on('framenavigated', frame => {
  if (frame === page.mainFrame()) console.log('[NAV]', frame.url().slice(0, 100));
});

// URL com todos os parâmetros — abordagem original
const url = 'https://www.hertz.com/rentacar/reservation/?startLocationCode=GRUA&startDate=2026-07-15&endDate=2026-07-20&countryCode=BR';
console.log('[GOTO]', url);
await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
await page.waitForTimeout(15000); // esperar mais tempo — JS precisa processar URL params

console.log('\n[URL FINAL]', page.url());

// Dump todos os JSONs não-triviais capturados
console.log('\n=== TODOS OS JSON CAPTURADOS ===');
captured.forEach(r => {
  if (/(banner|navigation|policy|footer|cookie|stripe|securiti|geo\/location|A-thou)/i.test(r.url)) return;
  console.log(`\n[${r.status}] ${r.url.slice(0, 120)}`);
  console.log(r.body.slice(0, 1500));
});

// Salvar itinerary se capturado
const itinerary = captured.find(r => r.url.includes('itinerary'));
if (itinerary) {
  writeFileSync('/tmp/hertz_itinerary_urlparams.json', itinerary.body);
  console.log('\n[SAVED] /tmp/hertz_itinerary_urlparams.json');
  try {
    const p = JSON.parse(itinerary.body);
    console.log('[STATUS]', itinerary.status, '| top keys:', Object.keys(p));
    // Tentar achar array de veículos
    const findArr = (obj, depth = 0) => {
      if (depth > 4) return null;
      if (Array.isArray(obj) && obj.length > 0 && typeof obj[0] === 'object') return obj;
      if (typeof obj === 'object' && obj !== null) {
        for (const [k, v] of Object.entries(obj)) {
          const r = findArr(v, depth + 1);
          if (r && r.length > 0 && (r[0].price ?? r[0].rate ?? r[0].dailyRate ?? r[0].rateAmount ?? r[0].total ?? r[0].tariff ?? r[0].sipp)) {
            console.log(`[ARRAY AT].${k} (${r.length} items) | first keys:`, Object.keys(r[0]));
            console.log('[FIRST ITEM]', JSON.stringify(r[0], null, 2).slice(0, 1000));
            return r;
          }
        }
      }
      return null;
    };
    findArr(p);
  } catch(e) { console.log('[PARSE ERROR]', e.message); }
}

await browser.close();
