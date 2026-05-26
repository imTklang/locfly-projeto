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
  if (/apisiterac\.unidas/i.test(url) && !/cms\/(navigation|location-terms|pacotes|popups)/i.test(url)) {
    const body = req.postData();
    apiCalls.push({ phase: 'REQ', method: req.method(), url, body: body?.slice(0, 1000), headers: req.headers() });
    console.log('[REQ]', req.method(), url.slice(0, 180));
    if (body) console.log('  body:', body.slice(0, 500));
    const auth = req.headers()['authorization'];
    if (auth) console.log('  auth:', auth.slice(0, 80));
  }
});
page.on('response', async res => {
  const url = res.url();
  if (/apisiterac\.unidas/i.test(url) && !/cms\/(navigation|location-terms|pacotes|popups|feature)/i.test(url)) {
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

// Dismiss overlays via JS
await page.evaluate(() => {
  // Remove cookie banners / overlays
  ['[class*="cookie"]', '[class*="Cookie"]', '[class*="modal"]', '[class*="Modal"]', '[class*="overlay"]', '[class*="consent"]', '[class*="GDPR"]', '#CybotCookiebotDialog', '.cc-window', '#onetrust-banner-sdk'].forEach(sel => {
    document.querySelectorAll(sel).forEach(el => el.remove());
  });
  // Remove any fixed/absolute overlays
  document.querySelectorAll('*').forEach(el => {
    const style = window.getComputedStyle(el);
    if ((style.position === 'fixed' || style.position === 'absolute') && style.zIndex > '100' && el.tagName !== 'APP-ROOT' && el.tagName !== 'BODY') {
      console.log('Removing overlay:', el.tagName, el.id, el.className?.slice?.(0, 30));
      el.style.display = 'none';
    }
  });
});
await page.waitForTimeout(1000);

// Check what's covering the input
const coverInfo = await page.evaluate(() => {
  const input = document.querySelector('input[placeholder="Loja de retirada"]');
  if (!input) return { found: false };
  const rect = input.getBoundingClientRect();
  const covering = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
  return {
    found: true,
    rect: { x: rect.x, y: rect.y, w: rect.width, h: rect.height },
    coveringTag: covering?.tagName,
    coveringClass: covering?.className?.slice?.(0, 60),
    coveringId: covering?.id,
    inputVisible: rect.width > 0,
  };
});
console.log('Cover info:', JSON.stringify(coverInfo));

// Click via JS (bypasses pointer event checks)
const clickResult = await page.evaluate(() => {
  const input = document.querySelector('input[placeholder="Loja de retirada"]');
  if (!input) return 'not found';
  input.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
  input.focus();
  input.click();
  return 'clicked via JS';
});
console.log('JS click:', clickResult);
await page.waitForTimeout(500);

// Type location
await page.keyboard.type('Guarulhos', { delay: 80 });
await page.waitForTimeout(3000);

// Check for autocomplete
const opts = await page.evaluate(() => {
  const containers = ['[class*="autocomplete"]', '[class*="dropdown"]', '[class*="list"]', '[class*="suggestions"]', '[class*="option"]', 'ul', '[role="listbox"]', 'app-autocomplete'];
  const results = [];
  for (const sel of containers) {
    const els = document.querySelectorAll(sel);
    for (const el of els) {
      const text = el.textContent?.trim();
      if (text && text.length > 3 && text.length < 200) results.push({ sel, text: text.slice(0, 100) });
    }
  }
  return results.slice(0, 10);
});
console.log('\nAutocomplete elements:', JSON.stringify(opts));

// Try clicking the first aeroporto suggestion
const clicked = await page.evaluate(() => {
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT);
  let node;
  while ((node = walker.nextNode())) {
    const el = node;
    const text = el.textContent?.trim() || '';
    // Visible, small element, contains aeroporto
    if (/guarulhos.*aeroporto|aeroporto.*guarulhos|GRU/i.test(text) && el.children.length < 5 && text.length < 150) {
      el.click();
      return 'clicked: ' + text.slice(0, 80);
    }
  }
  return 'not found';
});
console.log('Clicked aeroporto:', clicked);
await page.waitForTimeout(2000);

// Check current input value
const inputValue = await page.evaluate(() => {
  const input = document.querySelector('input[placeholder="Loja de retirada"]');
  return input?.value || '';
});
console.log('Input value:', inputValue);

// Fill dates via JS
await page.evaluate(() => {
  const nativeInputValueSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
  const allInputs = Array.from(document.querySelectorAll('input[type="text"]'));
  console.log('[eval] Inputs:', allInputs.map(i => i.placeholder + '|' + i.id).join(', '));

  // Date retirada
  const dateIn = allInputs.find(i => /data.*retirada|retirada/i.test(i.placeholder || '') || i.id === 'dateOut');
  if (dateIn && nativeInputValueSetter) {
    nativeInputValueSetter.call(dateIn, '15/06/2026');
    dateIn.dispatchEvent(new Event('input', { bubbles: true }));
    dateIn.dispatchEvent(new Event('change', { bubbles: true }));
    console.log('[eval] Date in set');
  }
});
await page.waitForTimeout(2000);

// Look for submit button and click
const submitResult = await page.evaluate(() => {
  const buttons = Array.from(document.querySelectorAll('button'));
  for (const btn of buttons) {
    if (/buscar|pesquisar|ver preços|search|reservar/i.test(btn.textContent || '')) {
      btn.click();
      return 'clicked: ' + btn.textContent?.trim().slice(0, 30);
    }
  }
  return 'no submit btn: ' + buttons.map(b => b.textContent?.trim().slice(0, 20)).filter(Boolean).join(', ').slice(0, 100);
});
console.log('Submit:', submitResult);
await page.waitForTimeout(8000);

console.log('\nURL:', page.url());
console.log('\n=== API calls ===');
apiCalls.forEach(c => {
  console.log(`[${c.phase}]`, c.status || c.method, c.url?.slice(0, 180));
  if (c.body && c.body.length > 2) console.log('  body:', c.body.slice(0, 500));
});

await browser.close();
