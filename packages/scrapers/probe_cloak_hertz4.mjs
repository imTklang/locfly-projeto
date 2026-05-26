import { launch } from 'cloakbrowser';

const browser = await launch({
  headless: true, locale: 'pt-BR', timezone: 'America/Sao_Paulo',
  humanize: true, args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
});
const context = await browser.newContext({ locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', viewport: { width: 1366, height: 768 } });
const page = await context.newPage();

const allRequests = [];
page.on('request', req => {
  const url = req.url();
  allRequests.push({ type: 'REQ', method: req.method(), url });
  if (!/(analytics|doubleclick|fonts\.g|stripe|securiti|securepubads|safeframe|sojern|w55c|ecom\/collect|rb_bf|Incapsula|adnxs|adservice|demdex|amplitude|googletagmanager|groovinads|googlesyndication|ccm\/collect)/i.test(url)
    && !/\.(css|png|jpg|woff|svg|ico|gif|webp)(\?|$)/.test(url)) {
    console.log('[REQ]', req.method(), url.slice(0, 200));
  }
});
page.on('response', async res => {
  const url = res.url();
  const ct = res.headers()['content-type'] || '';
  if (!/(analytics|doubleclick|fonts\.g|stripe|securiti|securepubads|safeframe|sojern|w55c|ecom\/collect|rb_bf|Incapsula|adnxs|adservice|demdex|amplitude|googletagmanager|groovinads|googlesyndication|ccm\/collect)/i.test(url)
    && !/\.(css|png|jpg|woff|svg|ico|gif|webp)(\?|$)/.test(url)) {
    if (ct.includes('json') || ct.includes('text/plain')) {
      const body = await res.text().catch(() => '');
      allRequests.push({ type: 'RES_JSON', status: res.status(), url, body });
      if (!/(banner|policy|navigation|homeOverlays|content\/1778|content\/regional|A-thou|Incapsula)/i.test(url)) {
        console.log('[RES JSON]', res.status(), url.slice(0, 200));
        if (body.length > 2) console.log('  body:', body.slice(0, 1200));
      }
    }
  }
});
page.on('framenavigated', frame => {
  if (frame === page.mainFrame()) console.log('[NAV]', frame.url().slice(0, 150));
});

const searchUrl = 'https://www.hertz.com/rentacar/reservation/?startLocationCode=GRUA&startDate=2026-06-15&endDate=2026-06-20&countryCode=BR';
await page.goto(searchUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
await page.waitForTimeout(6000);

// Accept cookies
await page.evaluate(() => {
  for (const btn of document.querySelectorAll('button, a, [role="button"]')) {
    if (/aceite\s*cookie/i.test(btn.textContent || '')) { btn.click(); return; }
  }
});
await page.waitForTimeout(3000);

// Check if form has been pre-filled from URL params
const formBefore = await page.evaluate(() => ({
  pickupLocation: document.querySelector('#pickup-location, [name="pickupLocation"]')?.value,
  pickupDay: document.querySelector('[name="pickupDay"]')?.value,
  dropoffDay: document.querySelector('[name="dropoffDay"]')?.value,
  pickupMonth: document.querySelector('[name="pickupMonth"]')?.value,
  dropoffMonth: document.querySelector('[name="dropoffMonth"]')?.value,
  allHidden: Array.from(document.querySelectorAll('input[type="hidden"]'))
    .map(i => ({ name: i.name, value: i.value?.slice(0, 40) }))
    .filter(i => i.name && i.value),
}));
console.log('[FORM_BEFORE]', JSON.stringify(formBefore, null, 2));

// Click Continuar and intercept vehiclePage load
const vehiclePagePromise = page.waitForResponse(
  res => res.url().includes('vehiclePage') || res.url().includes('iteris') || res.url().includes('vehicle/select'),
  { timeout: 30000 }
).catch(() => null);

await page.evaluate(() => {
  const btn = Array.from(document.querySelectorAll('button, input[type=submit]'))
    .find(b => !b.disabled && /continuar|res-submit-proxy/i.test(String(b.className) + (b.textContent || '')));
  if (btn) btn.click();
});

console.log('[CONTINUAR] clicked');

// Wait for vehicle page to start loading
const vehicleRes = await vehiclePagePromise;
console.log('[VEHICLE_PAGE_RES]', vehicleRes?.url()?.slice(0, 150), vehicleRes?.status());

// Wait more for the actual vehicle data
await page.waitForTimeout(20000);

console.log('[URL_AFTER]', page.url());

// Try to read vehicle data from DOM
const domVehicles = await page.evaluate(() => {
  const h = Array.from(document.querySelectorAll('h1,h2,h3')).map(h => h.textContent?.trim().slice(0, 80)).filter(Boolean);
  const selectors = [
    '[class*="vehicle"]', '[class*="car-class"]', '[class*="car-item"]',
    '[class*="catItem"]', '.cat-content', '.vehicle-result',
    '[id*="vehicle"]', '[id*="car-class"]',
    'li[class*="group"]', '.car-block',
  ];
  for (const sel of selectors) {
    const els = document.querySelectorAll(sel);
    if (els.length > 0) return { sel, count: els.length, samples: Array.from(els).slice(0, 3).map(e => e.textContent?.trim().slice(0, 200)) };
  }
  return { sel: 'none', h, bodySnippet: document.body?.innerText?.slice(0, 600) };
}).catch(e => ({ error: e.message }));
console.log('[DOM_VEHICLES]', JSON.stringify(domVehicles, null, 2));

// Dump ALL non-trivial requests
console.log('\n=== ALL MEANINGFUL REQUESTS ===');
allRequests
  .filter(r => !/(analytics|doubleclick|fonts\.g|stripe|securiti|securepubads|safeframe|sojern|w55c|ecom\/collect|rb_bf|Incapsula|adnxs|adservice|demdex|amplitude|googletagmanager|groovinads|googlesyndication|ccm\/collect)/i.test(r.url))
  .filter(r => !/(banner|policy|navigation|homeOverlays|content\/1778|content\/regional|A-thou|css|png|jpg|woff|svg|ico|gif|webp)/i.test(r.url))
  .filter(r => !r.url.endsWith('.js'))
  .forEach(r => {
    if (r.type === 'REQ') {
      console.log(`[REQ ${r.method}]`, r.url.slice(0, 200));
    } else {
      console.log(`[RES ${r.status}]`, r.url.slice(0, 200));
      if (r.body?.length > 2 && r.body?.length < 5000) console.log('  body:', r.body.slice(0, 1000));
    }
  });

await browser.close();
