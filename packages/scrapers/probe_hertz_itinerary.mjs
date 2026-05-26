import { launch } from 'cloakbrowser';
import { writeFileSync } from 'fs';

const browser = await launch({
  headless: true, locale: 'pt-BR', timezone: 'America/Sao_Paulo',
  humanize: true, args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
});
const ctx = await browser.newContext({ locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', viewport: { width: 1366, height: 768 } });
const page = await ctx.newPage();

let vehicleBody = null;

page.on('response', async res => {
  const url = res.url();
  const ct = res.headers()['content-type'] || '';
  if (!ct.includes('json')) return;
  if (/(analytics|fonts|doubleclick|googletagmanager|amplitude|securiti|stripe)/i.test(url)) return;
  try {
    const body = await res.text();
    if (url.includes('itinerary/vehicles') || url.includes('vehicle') || url.includes('rate')) {
      console.log(`\n[🎯 JSON ${res.status()}] ${url}`);
      console.log(body.slice(0, 2000));
      if (url.includes('itinerary')) vehicleBody = body;
    }
  } catch {}
});

page.on('framenavigated', frame => {
  if (frame === page.mainFrame()) console.log('[NAV]', frame.url().slice(0, 100));
});

// Carregar o form
await page.goto('https://www.hertz.com/rentacar/reservation/?countryCode=BR', {
  waitUntil: 'domcontentloaded', timeout: 30000,
});
await page.waitForTimeout(7000);

// Preencher form
await page.evaluate(({ locCode, pickup, dropoff }) => {
  const locInput = document.querySelector('input[name="pickupLocation"]');
  if (locInput) {
    locInput.value = locCode;
    locInput.dispatchEvent(new Event('input', { bubbles: true }));
    locInput.dispatchEvent(new Event('change', { bubbles: true }));
  }
  const pickupDay = document.querySelector('input[name="pickupDay"]');
  if (pickupDay) { pickupDay.value = pickup; pickupDay.dispatchEvent(new Event('change', { bubbles: true })); }
  const dropoffDay = document.querySelector('input[name="dropoffDay"]');
  if (dropoffDay) { dropoffDay.value = dropoff; dropoffDay.dispatchEvent(new Event('change', { bubbles: true })); }
}, { locCode: 'GRUA', pickup: '07/15/2026', dropoff: '07/20/2026' });

await page.waitForTimeout(500);

// Clicar res-submit-proxy
const clicked = await page.evaluate(() => {
  const btn = document.querySelector('button.res-submit-proxy') ?? document.querySelector('button.res-submit');
  if (btn) { btn.click(); return btn.className; }
  return 'NOT FOUND';
});
console.log('[SUBMIT]', clicked);

// Aguardar navegação ou API response
await page.waitForTimeout(15000);
console.log('[URL_FINAL]', page.url());

// Se itinerary/vehicles ainda não foi capturado, tentar chamar diretamente
if (!vehicleBody) {
  console.log('\n[DIRECT API TEST] Tentando chamar itinerary/vehicles diretamente...');
  const directResult = await page.evaluate(async () => {
    const urls = [
      'https://www.hertz.com/rentacar/rest/hertz/v2/itinerary/vehicles',
      'https://www.hertz.com/rentacar/rest/hertz/v2/itinerary/vehicles?pickupLocation=GRUA&returnLocation=GRUA&pickupDate=07%2F15%2F2026&returnDate=07%2F20%2F2026',
    ];
    const results = [];
    for (const url of urls) {
      try {
        const res = await fetch(url, { headers: { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest' } });
        const text = await res.text();
        results.push({ url: url.slice(0, 80), status: res.status, body: text.slice(0, 1000) });
      } catch(e) { results.push({ url: url.slice(0, 80), error: String(e) }); }
    }
    return results;
  });
  directResult.forEach(r => {
    console.log(`[${r.status ?? 'ERR'}] ${r.url}`);
    if (r.body) console.log(r.body);
    if (r.error) console.log('ERROR:', r.error);
  });
}

// DOM após submit
const dom = await page.evaluate(() => {
  const headings = Array.from(document.querySelectorAll('h1,h2,h3')).map(h => h.textContent?.trim().slice(0, 80));
  const snippet = document.body?.innerText?.slice(0, 500);
  return { headings, snippet };
});
console.log('\n[DOM headings]', dom.headings);
console.log('[DOM snippet]\n', dom.snippet);

if (vehicleBody) {
  writeFileSync('/tmp/hertz_vehicles.json', vehicleBody);
  console.log('\n[SAVED] /tmp/hertz_vehicles.json');
  // Tentar parsear e mostrar estrutura top-level
  try {
    const parsed = JSON.parse(vehicleBody);
    console.log('[KEYS top-level]', Object.keys(parsed));
    const first = parsed.data ?? parsed.vehicles ?? parsed.result ?? parsed.results ?? parsed;
    if (Array.isArray(first) && first.length > 0) {
      console.log('[FIRST ITEM keys]', Object.keys(first[0]));
      console.log('[FIRST ITEM]', JSON.stringify(first[0], null, 2).slice(0, 800));
    }
  } catch {}
}

await browser.close();
