import { launch } from 'cloakbrowser';

const browser = await launch({
  headless: true, locale: 'pt-BR', timezone: 'America/Sao_Paulo',
  humanize: true, args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
});
const context = await browser.newContext({ locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', viewport: { width: 1366, height: 768 } });
const page = await context.newPage();

const quoteApi = [];
page.on('request', req => {
  const url = req.url();
  if (/apisiterac\.unidas.*\/(reservations|cotacao|quote|vehicles|veiculos|groups)/i.test(url)) {
    const body = req.postData();
    quoteApi.push({ phase: 'REQ', method: req.method(), url, body: body?.slice(0, 2000) });
    console.log('[QUOTE REQ]', req.method(), url.slice(0, 180));
    if (body) console.log('  body:', body.slice(0, 500));
    const auth = req.headers()['authorization'];
    if (auth) console.log('  auth:', auth.slice(0, 80));
  }
  // Also capture ALL apisiterac calls
  if (/apisiterac\.unidas/i.test(url) && !/\.(css|js|png|jpg|woff)$/i.test(url)) {
    console.log('[API]', req.method(), url.slice(0, 160));
  }
});
page.on('response', async res => {
  const url = res.url();
  if (/apisiterac\.unidas.*\/(reservations|cotacao|quote|vehicles|veiculos|groups)/i.test(url)) {
    const body = await res.text().catch(() => '');
    quoteApi.push({ phase: 'RES', status: res.status(), url, body: body.slice(0, 5000) });
    console.log('[QUOTE RES]', res.status(), url.slice(0, 180));
    console.log('  body:', body.slice(0, 2000));
  }
});
page.on('framenavigated', frame => {
  if (frame === page.mainFrame()) console.log('[NAV]', frame.url().slice(0, 100));
});

await page.goto('https://www.unidas.com.br/reserve-um-carro', { waitUntil: 'domcontentloaded', timeout: 30000 });
await page.waitForTimeout(5000);

console.log('URL after load:', page.url());

// Click location input via JS
await page.evaluate(() => {
  const input = document.querySelector('input[placeholder="Loja de retirada"], input.local');
  if (input) { input.focus(); input.click(); }
});
await page.waitForTimeout(300);
await page.keyboard.type('Guarulhos', { delay: 80 });
await page.waitForTimeout(3000);

// Find store suggestion list after typing
const suggestions = await page.evaluate(() => {
  // Find all elements that appeared after typing
  const all = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT);
  let node;
  while ((node = walker.nextNode())) {
    const el = node;
    const text = (el.textContent || '').trim();
    // Look for list items with store-like text
    if ((el.tagName === 'LI' || el.tagName === 'A' || el.tagName === 'DIV' || el.tagName === 'SPAN') &&
        text.length > 5 && text.length < 200 &&
        /guarulhos|GRU|aeroporto|terminal/i.test(text) &&
        el.children.length < 5) {
      const style = window.getComputedStyle(el);
      all.push({
        tag: el.tagName,
        class: el.className?.slice?.(0, 60) || '',
        text: text.slice(0, 100),
        visible: style.display !== 'none' && style.visibility !== 'hidden',
      });
    }
  }
  return all;
});
console.log('\nStore suggestions with Guarulhos/GRU/aeroporto:');
suggestions.forEach(s => console.log(`  [${s.tag}.${s.class}] visible=${s.visible}: ${s.text}`));

// Try keyboard navigation to select
console.log('\nTrying keyboard nav...');
await page.keyboard.press('ArrowDown');
await page.waitForTimeout(500);
const highlighted = await page.evaluate(() => {
  const active = document.activeElement;
  return { tag: active?.tagName, text: active?.textContent?.trim().slice(0, 80), class: active?.className?.slice(0, 50) };
});
console.log('Active element after ArrowDown:', highlighted);
await page.keyboard.press('Enter');
await page.waitForTimeout(2000);

// Check input value and any new elements
const formState = await page.evaluate(() => {
  const inputs = Array.from(document.querySelectorAll('input[type="text"]')).map(i => ({
    placeholder: i.placeholder?.slice(0, 40), value: i.value?.slice(0, 50), class: i.className?.slice(0, 50)
  }));
  const appEl = document.querySelector('app-master-flow, app-booking, app-reserve, app-home, app-search');
  return { inputs: inputs.slice(0, 8), appEl: appEl?.tagName };
});
console.log('\nForm state:', JSON.stringify(formState));

// Try to fill date with Angular-compatible events
console.log('\nFilling date...');
const dateResult = await page.evaluate(() => {
  const allInputs = Array.from(document.querySelectorAll('input[type="text"]'));
  const dateIn = allInputs.find(i => /data.*retirada|retirada/i.test(i.placeholder || '') || i.id === 'dateOut' || i.id.includes('date'));
  if (!dateIn) return 'not found: ' + allInputs.map(i => i.placeholder).join(', ');

  dateIn.focus();
  dateIn.click();
  // Try setting value via native setter
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  if (setter) setter.call(dateIn, '15/06/2026');
  dateIn.dispatchEvent(new Event('input', { bubbles: true }));
  dateIn.dispatchEvent(new Event('change', { bubbles: true }));
  return 'set: ' + dateIn.value + ' | placeholder: ' + dateIn.placeholder;
});
console.log('Date result:', dateResult);
await page.waitForTimeout(1000);

// Keyboard type date
await page.keyboard.type('15062026', { delay: 50 });
await page.waitForTimeout(2000);

// Find and dump all buttons
const buttons = await page.evaluate(() => {
  return Array.from(document.querySelectorAll('button, input[type="submit"], a[class*="btn"]')).map(b => ({
    tag: b.tagName, text: b.textContent?.trim().slice(0, 40), class: b.className?.slice(0, 50), disabled: b.disabled,
    visible: window.getComputedStyle(b).display !== 'none',
  })).filter(b => b.text && b.visible).slice(0, 20);
});
console.log('\nAll visible buttons:', JSON.stringify(buttons));

// Try direct API call for quotation
console.log('\n── Direct API probe ──');
const directResult = await page.evaluate(async () => {
  try {
    const res = await fetch('https://apisiterac.unidas.com.br/api/v3/reservations/quote?agencia=GRU1&retirada=2026-06-15T10:00:00&devolucao=2026-06-20T10:00:00', {
      headers: { 'Accept': 'application/json', 'Content-Type': 'application/json' }
    });
    const text = await res.text();
    return { status: res.status, body: text.slice(0, 500), ok: res.ok };
  } catch(e) { return { error: e.message }; }
});
console.log('Direct API (GET quote):', JSON.stringify(directResult));

// Try POST to reservations/quote
const directPost = await page.evaluate(async () => {
  try {
    const res = await fetch('https://apisiterac.unidas.com.br/api/v3/reservations/quote', {
      method: 'POST',
      headers: { 'Accept': 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pickupStoreCode: 'GRU1', returnStoreCode: 'GRU1',
        pickupDate: '2026-06-15T10:00:00', returnDate: '2026-06-20T10:00:00',
        driverAge: 30,
      })
    });
    const text = await res.text();
    return { status: res.status, body: text.slice(0, 1000), ok: res.ok };
  } catch(e) { return { error: e.message }; }
});
console.log('Direct API (POST quote):', JSON.stringify(directPost));

// Try looking at Angular internals for the token
const angularToken = await page.evaluate(() => {
  try {
    // Look for JWT in sessionStorage/localStorage
    const allKeys = [...Object.keys(sessionStorage), ...Object.keys(localStorage)];
    const tokenKeys = allKeys.filter(k => /token|jwt|auth|bearer/i.test(k));
    const tokens = {};
    tokenKeys.forEach(k => {
      tokens[k] = sessionStorage.getItem(k) || localStorage.getItem(k);
    });
    return tokens;
  } catch { return {}; }
});
console.log('\nStorage tokens:', JSON.stringify(angularToken));

await browser.close();
