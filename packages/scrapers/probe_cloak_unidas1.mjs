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
  if (/unidas|apisiterac|api-b2c/i.test(url) && !/\.(png|jpg|svg|css|woff|ico)$/i.test(url)) {
    const body = req.postData();
    apiCalls.push({ phase: 'REQ', method: req.method(), url, body: body?.slice(0, 500) });
    console.log('[REQ]', req.method(), url.slice(0, 160));
    if (body) console.log('  body:', body.slice(0, 300));
  }
});
page.on('response', async res => {
  const url = res.url();
  if (/unidas|apisiterac|api-b2c/i.test(url) && !/\.(png|jpg|svg|css|woff|ico)$/i.test(url)) {
    const ct = res.headers()['content-type'] || '';
    const json = ct.includes('json') ? await res.json().catch(() => null) : null;
    const body = json ? JSON.stringify(json) : await res.text().catch(() => '');
    apiCalls.push({ phase: 'RES', status: res.status(), url, body: body.slice(0, 2000) });
    console.log('[RES]', res.status(), url.slice(0, 160));
    console.log('  body:', body.slice(0, 500));
  }
});
page.on('framenavigated', frame => {
  if (frame === page.mainFrame()) console.log('[NAV]', frame.url().slice(0, 100));
});

// Navigate to UNIDAS booking page
console.log('\n── Loading UNIDAS booking ──');
await page.goto('https://www.unidas.com.br/reserve-um-carro', { waitUntil: 'domcontentloaded', timeout: 30000 });
await page.waitForTimeout(5000);

console.log('\nURL:', page.url());
console.log('Title:', await page.title());

// Inspect page structure
const structure = await page.evaluate(() => {
  const forms = Array.from(document.querySelectorAll('form')).map(f => ({
    id: f.id, class: f.className?.slice(0, 50), action: f.action?.slice(0, 80),
    inputs: Array.from(f.querySelectorAll('input, select')).map(i => ({ tag: i.tagName, name: i.name, type: i.type, placeholder: i.placeholder?.slice(0, 40), id: i.id })).slice(0, 10)
  }));
  const reactSelects = document.querySelectorAll('[class*="react-select"]').length;
  const allInputs = Array.from(document.querySelectorAll('input, select')).map(i => ({ name: i.name, type: i.type, placeholder: i.placeholder?.slice(0, 40), id: i.id?.slice(0, 30) })).slice(0, 20);
  const h1s = Array.from(document.querySelectorAll('h1,h2')).map(h => h.textContent?.trim().slice(0, 60));
  const bodyPreview = document.body?.innerText?.slice(0, 400);
  return { forms: forms.slice(0, 4), reactSelects, allInputs, h1s, bodyPreview };
});

console.log('\n── Page structure ──');
console.log('H1/H2:', structure.h1s);
console.log('React-selects:', structure.reactSelects);
console.log('Inputs:', JSON.stringify(structure.allInputs));
console.log('Forms:', JSON.stringify(structure.forms));
console.log('Body preview:', structure.bodyPreview?.slice(0, 300));

// Try filling the location
console.log('\n── Trying location input ──');
const locSelector = '[class*="react-select"] input, input[placeholder*="cidade"], input[placeholder*="local"], input[placeholder*="origem"], input[id*="city"], input[id*="origin"], input[name*="location"]';
const locEl = await page.$(locSelector);
console.log('loc selector found:', !!locEl);
if (locEl) {
  await locEl.click();
  await page.waitForTimeout(300);
  await locEl.type('São Paulo', { delay: 100 });
  await page.waitForTimeout(2000);

  const opts = await page.evaluate(() => {
    const opts = document.querySelectorAll('[class*="react-select__option"], [class*="autocomplete"] li, [role="option"]');
    return Array.from(opts).map(o => o.textContent?.trim().slice(0, 60)).filter(Boolean).slice(0, 10);
  });
  console.log('Autocomplete options:', opts);
}

await page.waitForTimeout(3000);
console.log('\n=== All API calls so far ===');
apiCalls.forEach(c => {
  console.log(`[${c.phase}]`, c.status || c.method, c.url?.slice(0, 120));
  if (c.body && c.body.length > 2) console.log('  body:', c.body.slice(0, 300));
});

await browser.close();
