import { launch } from 'cloakbrowser';

const browser = await launch({
  headless: true, locale: 'pt-BR', timezone: 'America/Sao_Paulo',
  humanize: true, args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
});
const context = await browser.newContext({ locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', viewport: { width: 1366, height: 768 } });
const page = await context.newPage();

const bffCalls = [];
page.on('request', req => {
  const url = req.url();
  if (/movidacloud|bff-b2c/i.test(url)) {
    bffCalls.push({ phase: 'REQ', method: req.method(), url, body: req.postData()?.slice(0, 1000) });
    console.log('[BFF REQ]', req.method(), url.slice(0, 160));
    if (req.postData()) console.log('  body:', req.postData()?.slice(0, 1000));
  }
});
page.on('response', async res => {
  const url = res.url();
  if (/movidacloud|bff-b2c/i.test(url)) {
    const ct = res.headers()['content-type'] || '';
    const json = ct.includes('json') ? await res.json().catch(() => null) : null;
    const body = json ? JSON.stringify(json) : await res.text().catch(() => '');
    bffCalls.push({ phase: 'RES', status: res.status(), url, body });
    console.log('[BFF RES]', res.status(), url.slice(0, 160));
    console.log('  body:', body.slice(0, 5000));
  }
});

await page.goto('https://www.movida.com.br/reserva/itinerario-escolher/', {
  waitUntil: 'domcontentloaded', timeout: 30000
});
await page.waitForTimeout(6000);

const app = page.locator('app-itinerario');

// helpers (used in evaluate)
const HELPERS = `
  function fd(root, s) { const el = root.querySelector(s); if (el) return el; for (const c of root.querySelectorAll('*')) { if (c.shadowRoot) { const r = fd(c.shadowRoot, s); if (r) return r; } } return null; }
  function getAllCals(root) { const r = []; r.push(...root.querySelectorAll('app-calendar')); for (const el of root.querySelectorAll('*')) { if (el.shadowRoot) r.push(...getAllCals(el.shadowRoot)); } return r; }
  function getAllSels(root) { const r = []; r.push(...root.querySelectorAll('app-custom-select')); for (const el of root.querySelectorAll('*')) { if (el.shadowRoot) r.push(...getAllSels(el.shadowRoot)); } return r; }
  function clickCal(cal, targetDay) {
    if (!cal?.shadowRoot) return 'no shadow';
    const days = Array.from(cal.shadowRoot.querySelectorAll('.day')).filter(
      d => !d.classList.contains('other-month') && !d.classList.contains('disabled') && /^\\d+$/.test(d.textContent?.trim())
    );
    for (const d of days) { if (d.textContent?.trim() === String(targetDay)) { d.click(); return 'clicked ' + targetDay; } }
    const pick = days.find(d => parseInt(d.textContent?.trim()) >= targetDay) || days[days.length - 1];
    if (pick) { pick.click(); return 'clicked ' + pick.textContent?.trim() + ' (fallback)'; }
    return 'no days: ' + days.length;
  }
  function clickHora(sel, time) {
    if (!sel?.shadowRoot) return 'no shadow';
    let opts = sel.shadowRoot.querySelectorAll('.option');
    if (opts.length === 0) {
      sel.shadowRoot.querySelector('.custom-select-container')?.click();
      return 'opened';
    }
    for (const o of opts) { if (o.textContent?.trim().startsWith(time)) { o.click(); return 'clicked ' + time; } }
    if (opts.length >= 10) { opts[10].click(); return 'clicked idx10: ' + opts[10].textContent?.trim(); }
    return 'no match for ' + time + ', opts: ' + opts.length;
  }
`;

// ── Step 1: Store ──
console.log('── Step 1: Store ──');
const storeInput = app.locator('input[name="loja1"]');
await storeInput.click();
await page.waitForTimeout(300);
await storeInput.pressSequentially('Guarulhos', { delay: 120 });
let sugN = 0;
for (let i = 0; i < 12; i++) {
  await page.waitForTimeout(500);
  sugN = await app.locator('[class*="ng-box"] li, [class*="autocomplete"] li').count();
  if (sugN > 0) break;
}
const sug = app.locator('[class*="ng-box"] li, [class*="autocomplete"] li');
let storeOk = false;
for (let i = 0; i < sugN; i++) {
  const t = await sug.nth(i).textContent().catch(() => '');
  if (t && /aeroporto/i.test(t)) { await sug.nth(i).click(); storeOk = true; break; }
  if (i === sugN - 1) { await sug.first().click(); storeOk = true; }
}
for (let i = 0; i < 20; i++) {
  await page.waitForTimeout(500);
  if (bffCalls.some(c => c.url.includes('lojas/listar'))) break;
}
console.log('Store:', storeOk, '| BFF:', bffCalls.some(c => c.url.includes('lojas/listar')));
await page.waitForTimeout(2000);

// ── Step 2: Pickup date — days already in shadow, click directly ──
console.log('── Step 2: Pickup date ──');
const d1 = await page.evaluate((HELPERS) => {
  eval(HELPERS);
  const wc = document.querySelector('app-itinerario');
  const cals = getAllCals(wc?.shadowRoot);
  return clickCal(cals[0], 27);
}, HELPERS);
console.log('Date:', d1);
await page.waitForTimeout(2500);

// ── Step 3: Pickup hora — check if already open, click directly ──
console.log('── Step 3: Pickup hora ──');
const h1 = await page.evaluate((HELPERS) => {
  eval(HELPERS);
  const wc = document.querySelector('app-itinerario');
  const sels = getAllSels(wc?.shadowRoot);
  const r = clickHora(sels[0], '10:00');
  return r;
}, HELPERS);
console.log('Hora:', h1);
if (h1 === 'opened') {
  await page.waitForTimeout(1500);
  await page.evaluate((HELPERS) => {
    eval(HELPERS);
    const wc = document.querySelector('app-itinerario');
    const sels = getAllSels(wc?.shadowRoot);
    const opts = sels[0]?.shadowRoot?.querySelectorAll('.option') || [];
    for (const o of opts) { if (o.textContent?.trim().startsWith('10:00')) { o.click(); return; } }
    opts[10]?.click();
  }, HELPERS);
  console.log('Hora (retry done)');
}
await page.waitForTimeout(2500);

// ── Step 4: Return date — days already in shadow, click directly ──
console.log('── Step 4: Return date ──');
const d2 = await page.evaluate((HELPERS) => {
  eval(HELPERS);
  const wc = document.querySelector('app-itinerario');
  const cals = getAllCals(wc?.shadowRoot);
  if (cals.length < 2) return 'only ' + cals.length + ' cals';
  return clickCal(cals[1], 29);
}, HELPERS);
console.log('Return date:', d2);
await page.waitForTimeout(2500);

// ── Step 5: Return hora ──
console.log('── Step 5: Return hora ──');
const h2 = await page.evaluate((HELPERS) => {
  eval(HELPERS);
  const wc = document.querySelector('app-itinerario');
  const sels = getAllSels(wc?.shadowRoot);
  if (sels.length < 2) return 'only ' + sels.length + ' sels';
  return clickHora(sels[1], '10:00');
}, HELPERS);
console.log('Return hora:', h2);
if (h2 === 'opened') {
  await page.waitForTimeout(1500);
  await page.evaluate((HELPERS) => {
    eval(HELPERS);
    const wc = document.querySelector('app-itinerario');
    const sels = getAllSels(wc?.shadowRoot);
    const opts = sels[1]?.shadowRoot?.querySelectorAll('.option') || [];
    for (const o of opts) { if (o.textContent?.trim().startsWith('10:00')) { o.click(); return; } }
    opts[10]?.click();
  }, HELPERS);
  console.log('Return hora (retry done)');
}
await page.waitForTimeout(2000);

// ── Step 6: Confirm ──
console.log('── Step 6: Confirm ──');
const formCheck = await page.evaluate(() => {
  const wc = document.querySelector('app-itinerario');
  const form = wc?.shadowRoot?.querySelector('form');
  const inp = Array.from(wc?.shadowRoot?.querySelectorAll('input[name]') || []).map(i => ({ name: i.name, value: i.value }));
  return { formClass: form?.className, inputs: inp };
});
console.log('Form:', formCheck.formClass);
console.log('Inputs:', JSON.stringify(formCheck.inputs));

const clicked = await page.evaluate(() => {
  function clickFirst(root) {
    for (const el of root.querySelectorAll('button')) {
      if (!el.disabled && el.offsetParent !== null) { el.click(); return el.textContent?.trim().slice(0, 40); }
    }
    for (const el of root.querySelectorAll('*')) { if (el.shadowRoot) { const r = clickFirst(el.shadowRoot); if (r) return r; } }
    return null;
  }
  const wc = document.querySelector('app-itinerario');
  return wc?.shadowRoot ? clickFirst(wc.shadowRoot) : null;
});
console.log('Clicked button:', clicked);

// ── Wait for BFF cotacao ──
console.log('\nWaiting 30s for BFF cotacao...');
for (let i = 0; i < 30; i++) {
  await page.waitForTimeout(1000);
  const hasCotacao = bffCalls.some(c => c.url.includes('cotacao') || c.url.includes('grupo') || c.url.includes('veiculo'));
  if (hasCotacao) { console.log('  cotacao detected at', i + 1, 's'); break; }
  if (i === 14) console.log('  15s elapsed, URL:', page.url());
}

console.log('\nFinal URL:', page.url());
console.log('\n=== All BFF calls:', bffCalls.length);
bffCalls.forEach(c => {
  console.log(`[${c.phase}]`, c.status || c.method, c.url.slice(0, 160));
  if (c.body) console.log('  body:', c.body.slice(0, 5000));
});
await browser.close();
