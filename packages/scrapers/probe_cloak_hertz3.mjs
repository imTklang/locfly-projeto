import { launch } from 'cloakbrowser';

const browser = await launch({
  headless: true, locale: 'pt-BR', timezone: 'America/Sao_Paulo',
  humanize: true, args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
});
const context = await browser.newContext({ locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', viewport: { width: 1366, height: 768 } });
const page = await context.newPage();

const jsonCalls = [];
page.on('request', req => {
  const url = req.url();
  if (!/\.(css|js|png|jpg|woff|svg|ico|gif|webp)(\?|$)/.test(url)
    && !/(analytics|doubleclick|googlesyndication|fonts\.g|stripe|securiti|securepubads|safeframe|sojern|w55c|ecom\/collect|rb_bf|Incapsula)/i.test(url)) {
    console.log('[REQ]', req.method(), url.slice(0, 200));
  }
});
page.on('response', async res => {
  const url = res.url();
  if (!/\.(css|js|png|jpg|woff|svg|ico|gif|webp)(\?|$)/.test(url)
    && !/(analytics|doubleclick|googlesyndication|fonts\.g|stripe|securiti|securepubads|safeframe|sojern|w55c|ecom\/collect|rb_bf|Incapsula)/i.test(url)) {
    const ct = res.headers()['content-type'] || '';
    if (ct.includes('json') || ct.includes('text/plain')) {
      const body = await res.text().catch(() => '');
      jsonCalls.push({ status: res.status(), url, body });
      console.log('[RES JSON]', res.status(), url.slice(0, 200));
      if (body.length > 2 && !url.includes('HomePageBanner') && !url.includes('policy-notification') && !url.includes('navigation')) {
        console.log('  body:', body.slice(0, 800));
      }
    } else {
      console.log('[RES]', res.status(), url.slice(0, 150));
    }
  }
});
page.on('framenavigated', frame => {
  if (frame === page.mainFrame()) console.log('[NAV]', frame.url().slice(0, 150));
});

const searchUrl = 'https://www.hertz.com/rentacar/reservation/?startLocationCode=GRUA&startDate=2026-06-15&endDate=2026-06-20&countryCode=BR';
console.log('Loading:', searchUrl);
await page.goto(searchUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
await page.waitForTimeout(5000);

// 1. Accept cookies - find by text
const cookieResult = await page.evaluate(() => {
  const allBtns = Array.from(document.querySelectorAll('button, a, [role="button"]'));
  for (const btn of allBtns) {
    const text = btn.textContent?.trim() || '';
    if (/aceite\s+cookie|aceitar\s+cookie|accept\s+cookie/i.test(text)) {
      btn.click();
      return 'accepted: ' + text.slice(0, 40);
    }
  }
  // Try by ID patterns
  const ids = ['onetrust-accept-btn-handler', 'acceptCookies', 'cookie-accept', 'btn-accept'];
  for (const id of ids) {
    const el = document.getElementById(id);
    if (el) { el.click(); return 'accept by id: ' + id; }
  }
  // Try classes
  const classPatterns = ['.accept-cookies', '.btn-accept', '#accept-cookie-btn', '[data-accept-cookie]'];
  for (const sel of classPatterns) {
    const el = document.querySelector(sel);
    if (el) { el.click(); return 'accept by sel: ' + sel; }
  }
  // Dump visible btns for debug
  return 'no cookie btn. visible btns: ' + allBtns.filter(b => b.offsetParent !== null)
    .map(b => b.textContent?.trim().slice(0, 20)).filter(Boolean).slice(0, 10).join(' | ');
});
console.log('[COOKIE]', cookieResult);
await page.waitForTimeout(2000);

// 2. Check form state
const formState = await page.evaluate(() => {
  const inputs = Array.from(document.querySelectorAll('input, select')).filter(e => e.offsetParent !== null)
    .map(e => ({ tag: e.tagName, type: e.type, name: e.name, id: e.id, value: e.value?.slice(0, 50), placeholder: e.placeholder?.slice(0, 30) }));
  const hiddenInputs = Array.from(document.querySelectorAll('input[type="hidden"]'))
    .map(i => ({ name: i.name, value: i.value?.slice(0, 50) }));
  const continuarBtn = Array.from(document.querySelectorAll('button, input[type=submit]'))
    .find(b => /continuar|res-submit/i.test(String(b.className) + b.textContent));
  return { inputs: inputs.slice(0, 15), hiddenInputs: hiddenInputs.slice(0, 10), continuarExists: !!continuarBtn, continuarText: continuarBtn?.textContent?.trim() };
});
console.log('[FORM]', JSON.stringify(formState, null, 2));

// 3. Click Continuar
const submitResult = await page.evaluate(() => {
  const btns = Array.from(document.querySelectorAll('button, input[type=submit]'));
  const btn = btns.find(b => !b.disabled && /continuar|res-submit-proxy/i.test(String(b.className) + b.textContent));
  if (btn) { btn.click(); return 'clicked: ' + btn.textContent?.trim().slice(0, 30); }
  return 'not found. btns: ' + btns.filter(b => !b.disabled).map(b => b.textContent?.trim().slice(0, 15)).filter(Boolean).slice(0,8).join(' | ');
});
console.log('[CONTINUAR]', submitResult);

// 4. Wait for vehicle page
try {
  await page.waitForURL(url => !url.includes('reservation/?'), { timeout: 15000 });
} catch {}
await page.waitForTimeout(12000);

console.log('[URL_AFTER]', page.url());
const bodyText = await page.evaluate(() => document.body?.innerText?.slice(0, 1000));
console.log('[BODY]', bodyText);

// 5. Check for vehicle cards in DOM
const vehicleCards = await page.evaluate(() => {
  const selectors = [
    '.vehicle-result', '.car-result', '.vehicle-item', '.car-item',
    '[class*="vehicle"]', '[class*="car-class"]', '[data-qa*="vehicle"]',
    '.catItem', '.cat-item', '.group-car', '.car-group',
  ];
  for (const sel of selectors) {
    const els = document.querySelectorAll(sel);
    if (els.length > 0) return { sel, count: els.length, samples: Array.from(els).slice(0, 2).map(e => e.textContent?.trim().slice(0, 150)) };
  }
  return { sel: 'none', h: Array.from(document.querySelectorAll('h1,h2,h3')).map(h => h.textContent?.trim().slice(0, 60)).filter(Boolean).slice(0, 5) };
});
console.log('[VEHICLES]', JSON.stringify(vehicleCards));

console.log('\n=== VEHICLE-RELATED JSON CALLS ===');
const vehicleJson = jsonCalls.filter(c => !/(banner|policy|navigation|webTracking|homeOverlays|content\/1778|content\/regional)/i.test(c.url));
vehicleJson.forEach(c => {
  console.log(`[${c.status}]`, c.url?.slice(0, 200));
  if (c.body?.length > 2) console.log('  body:', c.body.slice(0, 1500));
});

await browser.close();
