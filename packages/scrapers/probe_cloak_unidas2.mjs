import { launch } from 'cloakbrowser';

const browser = await launch({
  headless: true, locale: 'pt-BR', timezone: 'America/Sao_Paulo',
  humanize: true, args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
});
const context = await browser.newContext({ locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', viewport: { width: 1366, height: 768 } });
const page = await context.newPage();

const apiCalls = [];
page.on('request', req => {
  const url = req.url();
  if (/apisiterac|unidas\.com\.br\/(api|reservas|cotacao|veiculos|quote)/i.test(url) && !/\.(png|jpg|svg|css|woff|js)$/i.test(url)) {
    const body = req.postData();
    apiCalls.push({ phase: 'REQ', method: req.method(), url, body: body?.slice(0, 1000) });
    console.log('[REQ]', req.method(), url.slice(0, 180));
    if (body) console.log('  body:', body.slice(0, 500));
    // Also capture auth headers
    const auth = req.headers()['authorization'];
    if (auth) console.log('  auth:', auth.slice(0, 50));
  }
});
page.on('response', async res => {
  const url = res.url();
  if (/apisiterac|unidas\.com\.br\/(api|reservas|cotacao|veiculos|quote)/i.test(url) && !/\.(png|jpg|svg|css|woff|js)$/i.test(url)) {
    const ct = res.headers()['content-type'] || '';
    const json = ct.includes('json') ? await res.json().catch(() => null) : null;
    const body = json ? JSON.stringify(json) : await res.text().catch(() => '');
    apiCalls.push({ phase: 'RES', status: res.status(), url, body: body.slice(0, 3000) });
    console.log('[RES]', res.status(), url.slice(0, 180));
    console.log('  body:', body.slice(0, 1000));
  }
});
page.on('framenavigated', frame => {
  if (frame === page.mainFrame()) console.log('[NAV]', frame.url().slice(0, 100));
});

await page.goto('https://www.unidas.com.br/reserve-um-carro', { waitUntil: 'domcontentloaded', timeout: 30000 });
await page.waitForTimeout(5000);

// Dismiss cookie/consent banners
try {
  const acceptBtn = await page.$('button[id*="accept"], button[class*="accept"], #accept-all, [data-cookiefirst-action="accept"], button:has-text("Aceitar"), button:has-text("Concordar"), button:has-text("OK")');
  if (acceptBtn) { await acceptBtn.click(); await page.waitForTimeout(500); console.log('Cookie dismissed'); }
} catch {}

// Check location input
const locInput = await page.$('input[placeholder="Loja de retirada"], input[placeholder*="retirada"], input[placeholder*="origin"], input[placeholder*="local"]');
console.log('\nLocation input found:', !!locInput);

if (locInput) {
  await locInput.click();
  await page.waitForTimeout(500);
  await locInput.type('São Paulo', { delay: 80 });
  await page.waitForTimeout(3000);

  // Check autocomplete
  const opts = await page.evaluate(() => {
    const selectors = ['[class*="autocomplete"] li', '[class*="suggestion"]', '[class*="dropdown"] li', 'ul[class*="list"] li', '[role="listbox"] [role="option"]', '[class*="ng-option"]'];
    for (const sel of selectors) {
      const els = document.querySelectorAll(sel);
      if (els.length > 0) return Array.from(els).map(e => e.textContent?.trim().slice(0, 80)).filter(Boolean).slice(0, 10);
    }
    return [];
  });
  console.log('Autocomplete options:', opts);

  if (opts.length > 0) {
    // Try clicking first suggestion with "aeroporto" or first one
    const clicked = await page.evaluate(() => {
      const selectors = ['[class*="autocomplete"] li', '[class*="suggestion"]', '[class*="dropdown"] li', 'ul[class*="list"] li', '[role="listbox"] [role="option"]', '[class*="ng-option"]'];
      for (const sel of selectors) {
        const els = document.querySelectorAll(sel);
        if (els.length === 0) continue;
        for (const el of els) {
          if (/aeroporto/i.test(el.textContent || '')) { el.click(); return 'clicked aeroporto: ' + el.textContent?.trim().slice(0, 50); }
        }
        els[0].click(); return 'clicked first: ' + els[0].textContent?.trim().slice(0, 50);
      }
      return 'no option clicked';
    });
    console.log('Clicked:', clicked);
    await page.waitForTimeout(2000);
  }
}

// Check date inputs
const dateInput = await page.$('input[placeholder="Data de retirada"], input#dateOut, input[placeholder*="Data"]');
console.log('Date input found:', !!dateInput);
if (dateInput) {
  await dateInput.click();
  await page.waitForTimeout(300);
  await dateInput.type('15/06/2026', { delay: 50 });
  await page.waitForTimeout(1000);
}

// Check time/hora inputs
const horaInput = await page.$('input[placeholder="Hora de retirada"], input[placeholder*="Hora"]');
if (horaInput) {
  await horaInput.click();
  await page.waitForTimeout(500);
  // Maybe it's a select dropdown
  const horaOpts = await page.evaluate(() => {
    const container = document.querySelector('[placeholder*="Hora"]')?.closest('[class*="select"], [class*="dropdown"]');
    if (container) {
      const opts = container.querySelectorAll('option, li, [class*="option"]');
      return Array.from(opts).map(o => o.textContent?.trim()).filter(Boolean).slice(0, 5);
    }
    return [];
  });
  console.log('Hora options:', horaOpts);
}

// Look for return date input
const retDateInput = await page.$('input[placeholder="Data de devolução"], input[placeholder*="devolução"], input[placeholder*="devolu"]');
console.log('Return date found:', !!retDateInput);
if (retDateInput) {
  await retDateInput.click();
  await page.waitForTimeout(300);
  await retDateInput.type('20/06/2026', { delay: 50 });
  await page.waitForTimeout(1000);
}

// Look for submit button
const submitSelectors = ['button[type="submit"]', 'button:has-text("Buscar")', 'button:has-text("Ver preços")', 'button:has-text("Pesquisar")', '[class*="btn-search"]', '[class*="btn-buscar"]'];
let submitBtn = null;
for (const sel of submitSelectors) {
  submitBtn = await page.$(sel);
  if (submitBtn) { console.log('Submit button found:', sel); break; }
}

if (submitBtn) {
  await submitBtn.click();
  console.log('Submit clicked');
  await page.waitForTimeout(8000);
  console.log('URL after submit:', page.url());
}

// Final state
const finalState = await page.evaluate(() => {
  const inputs = Array.from(document.querySelectorAll('input[type="text"]')).map(i => ({
    placeholder: i.placeholder?.slice(0, 40), value: i.value?.slice(0, 40), id: i.id
  }));
  const h1s = Array.from(document.querySelectorAll('h1,h2')).map(h => h.textContent?.trim().slice(0, 60)).filter(Boolean);
  return { inputs: inputs.slice(0, 8), h1s };
});
console.log('\nFinal inputs:', JSON.stringify(finalState.inputs));
console.log('Final h1s:', finalState.h1s);

console.log('\n=== All API calls ===');
apiCalls.forEach(c => {
  console.log(`[${c.phase}]`, c.status || c.method, c.url?.slice(0, 160));
  if (c.body && c.body.length > 2) console.log('  body:', c.body.slice(0, 500));
});

await browser.close();
