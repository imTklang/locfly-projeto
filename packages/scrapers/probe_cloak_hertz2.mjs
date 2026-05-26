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
    && !/(analytics|doubleclick|googlesyndication|fonts\.g|stripe|securiti|securepubads|safeframe)/i.test(url)) {
    console.log('[REQ]', req.method(), url.slice(0, 200));
  }
});
page.on('response', async res => {
  const url = res.url();
  if (!/\.(css|js|png|jpg|woff|svg|ico|gif|webp)(\?|$)/.test(url)
    && !/(analytics|doubleclick|googlesyndication|fonts\.g|stripe|securiti|securepubads|safeframe)/i.test(url)) {
    const ct = res.headers()['content-type'] || '';
    if (ct.includes('json')) {
      const body = await res.text().catch(() => '');
      jsonCalls.push({ status: res.status(), url, body });
      console.log('[RES JSON]', res.status(), url.slice(0, 200));
      if (body.length > 2) console.log('  body:', body.slice(0, 600));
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
await page.waitForTimeout(4000);

// Accept cookies
const accepted = await page.evaluate(() => {
  // Try various cookie accept button selectors
  const selectors = [
    '[id*="accept"]', '[class*="accept"]',
    'button[data-id*="cookie"]', '.cookie-accept',
    '#onetrust-accept-btn-handler', '.onetrust-accept-btn-handler',
    '[aria-label*="Aceitar"]', '[aria-label*="Accept"]',
    'button:not([disabled])',
  ];
  for (const sel of selectors) {
    const els = document.querySelectorAll(sel);
    for (const el of els) {
      const text = el.textContent?.trim() || '';
      if (/aceitar|accept|concordo|agree|ok/i.test(text) && el.offsetParent !== null) {
        el.click();
        return 'clicked: ' + text.slice(0, 30) + ' (' + sel + ')';
      }
    }
  }
  // Check for overlay
  const overlay = document.querySelector('[class*="cookie"], [class*="consent"], [id*="cookie"], [id*="consent"]');
  return 'no accept btn. overlay: ' + (overlay?.className || 'none').slice(0, 60);
});
console.log('[COOKIE]', accepted);
await page.waitForTimeout(3000);

// Check what's on the page
const pageState = await page.evaluate(() => {
  const btns = Array.from(document.querySelectorAll('button')).filter(b => b.offsetParent !== null)
    .map(b => ({ text: b.textContent?.trim().slice(0, 30), cls: String(b.className || '').slice(0, 40), disabled: b.disabled }))
    .filter(b => b.text);
  const inputs = Array.from(document.querySelectorAll('input')).filter(i => i.offsetParent !== null)
    .map(i => ({ type: i.type, name: i.name, id: i.id, value: i.value?.slice(0, 30), placeholder: i.placeholder?.slice(0, 30) }));
  const selects = Array.from(document.querySelectorAll('select')).filter(s => s.offsetParent !== null)
    .map(s => ({ name: s.name, id: s.id, value: s.value }));
  const h1 = Array.from(document.querySelectorAll('h1,h2,h3')).map(h => h.textContent?.trim().slice(0, 80)).filter(Boolean);
  return { btns: btns.slice(0, 10), inputs: inputs.slice(0, 15), selects: selects.slice(0, 5), h1 };
});
console.log('[PAGE_STATE]', JSON.stringify(pageState, null, 2));

// Try to click Next/Search button
const submitted = await page.evaluate(() => {
  const btns = Array.from(document.querySelectorAll('button'));
  const next = btns.find(b => !b.disabled && b.offsetParent !== null
    && /próxima|proximo|next|buscar|pesquisar|search|ver carros|continue/i.test(b.textContent || ''));
  if (next) { next.click(); return 'clicked: ' + next.textContent?.trim().slice(0, 30); }
  // Look for submit input
  const submit = document.querySelector('input[type="submit"]');
  if (submit) { submit.click(); return 'submit input clicked'; }
  return 'no next/search btn. btns: ' + btns.filter(b => !b.disabled && b.offsetParent !== null)
    .map(b => b.textContent?.trim().slice(0, 15)).filter(Boolean).slice(0, 8).join(' | ');
});
console.log('[SUBMIT]', submitted);

// Wait for results/navigation
await page.waitForTimeout(10000);
console.log('[URL_AFTER]', page.url());

const bodyText = await page.evaluate(() => document.body?.innerText?.slice(0, 800));
console.log('[BODY]', bodyText);

console.log('\n=== ALL JSON CALLS ===');
jsonCalls.forEach(c => {
  console.log(`[${c.status}]`, c.url?.slice(0, 200));
  if (c.body?.length > 2) console.log('  body:', c.body.slice(0, 1000));
});

await browser.close();
