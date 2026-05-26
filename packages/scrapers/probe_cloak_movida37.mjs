import { launch } from 'cloakbrowser';

const browser = await launch({
  headless: true, locale: 'pt-BR', timezone: 'America/Sao_Paulo',
  humanize: true, args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
});
const context = await browser.newContext({ locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', viewport: { width: 1366, height: 768 } });
const page = await context.newPage();

// Capture ALL movida-related API calls
const movReqs = [];
page.on('request', req => {
  const url = req.url();
  if (/movidacloud|bff-b2c|movida\.com\.br\/api|movida\.com\.br\/reserva\/(info|cotacao|grupo|veiculo)/i.test(url)) {
    const body = req.postData();
    movReqs.push({ phase: 'REQ', method: req.method(), url, body: body?.slice(0, 1000) });
    console.log('[REQ]', req.method(), url.slice(0, 200));
    if (body) console.log('  body:', body.slice(0, 1000));
  }
});
page.on('response', async res => {
  const url = res.url();
  if (/movidacloud|bff-b2c|movida\.com\.br\/api|movida\.com\.br\/reserva\/(info|cotacao|grupo|veiculo)/i.test(url)) {
    const ct = res.headers()['content-type'] || '';
    const json = ct.includes('json') ? await res.json().catch(() => null) : null;
    const body = json ? JSON.stringify(json) : await res.text().catch(() => '');
    movReqs.push({ phase: 'RES', status: res.status(), url, body: body.slice(0, 8000) });
    console.log('[RES]', res.status(), url.slice(0, 200));
    console.log('  body:', body.slice(0, 3000));
  }
});
page.on('framenavigated', frame => {
  if (frame === page.mainFrame()) console.log('[NAV]', frame.url().slice(0, 100));
});

await page.goto('https://www.movida.com.br/reserva/itinerario-escolher/', {
  waitUntil: 'domcontentloaded', timeout: 30000
});
await page.waitForTimeout(6000);

const app = page.locator('app-itinerario');
const HELPERS = `
  function getAllCals(root) { const r = []; r.push(...root.querySelectorAll('app-calendar')); for (const el of root.querySelectorAll('*')) { if (el.shadowRoot) r.push(...getAllCals(el.shadowRoot)); } return r; }
  function getAllSels(root) { const r = []; r.push(...root.querySelectorAll('app-custom-select')); for (const el of root.querySelectorAll('*')) { if (el.shadowRoot) r.push(...getAllSels(el.shadowRoot)); } return r; }
  function clickCal(cal, targetDay) {
    if (!cal?.shadowRoot) return 'no shadow';
    const days = Array.from(cal.shadowRoot.querySelectorAll('.day')).filter(
      d => !d.classList.contains('other-month') && !d.classList.contains('disabled') && /^\\d+$/.test(d.textContent?.trim())
    );
    for (const d of days) { if (d.textContent?.trim() === String(targetDay)) { d.click(); return 'clicked ' + targetDay; } }
    const pick = days.find(d => parseInt(d.textContent?.trim()) >= targetDay) || days[days.length - 1];
    if (pick) { pick.click(); return 'clicked ' + pick.textContent?.trim(); }
    return 'no days: ' + days.length;
  }
  function clickHora(sel, time) {
    if (!sel?.shadowRoot) return 'no shadow';
    const opts = sel.shadowRoot.querySelectorAll('.option');
    if (opts.length === 0) { sel.shadowRoot.querySelector('.custom-select-container')?.click(); return 'opened'; }
    for (const o of opts) { if (o.textContent?.trim().startsWith(time)) { o.click(); return 'clicked ' + time; } }
    if (opts.length >= 10) { opts[10].click(); return 'clicked idx10'; }
    return 'no match, opts:' + opts.length;
  }
`;

// ── Step 1: Store ──
const storeInput = app.locator('input[name="loja1"]');
await storeInput.click(); await page.waitForTimeout(300);
await storeInput.pressSequentially('Guarulhos', { delay: 120 });
let sugN = 0;
for (let i = 0; i < 12; i++) { await page.waitForTimeout(500); sugN = await app.locator('[class*="ng-box"] li, [class*="autocomplete"] li').count(); if (sugN > 0) break; }
const sug = app.locator('[class*="ng-box"] li, [class*="autocomplete"] li');
for (let i = 0; i < sugN; i++) {
  const t = await sug.nth(i).textContent().catch(() => '');
  if (t && /aeroporto/i.test(t)) { await sug.nth(i).click(); break; }
  if (i === sugN - 1) await sug.first().click();
}
for (let i = 0; i < 20; i++) { await page.waitForTimeout(500); if (movReqs.some(r => r.url?.includes('lojas/listar'))) break; }
console.log('Store BFF:', movReqs.some(r => r.url?.includes('lojas/listar')));
await page.waitForTimeout(2000);

// ── Step 2: Pickup date ──
const d1 = await page.evaluate((H) => { eval(H); const wc = document.querySelector('app-itinerario'); return clickCal(getAllCals(wc?.shadowRoot)[0], 27); }, HELPERS);
console.log('Date:', d1); await page.waitForTimeout(2500);

// ── Step 3: Pickup hora ──
let h1 = await page.evaluate((H) => { eval(H); const wc = document.querySelector('app-itinerario'); return clickHora(getAllSels(wc?.shadowRoot)[0], '10:00'); }, HELPERS);
console.log('Hora:', h1);
if (h1 === 'opened') {
  await page.waitForTimeout(1500);
  await page.evaluate((H) => { eval(H); const wc = document.querySelector('app-itinerario'); const opts = getAllSels(wc?.shadowRoot)[0]?.shadowRoot?.querySelectorAll('.option') || []; for (const o of opts) { if (o.textContent?.trim().startsWith('10:00')) { o.click(); return; } } opts[10]?.click(); }, HELPERS);
}
await page.waitForTimeout(2500);

// ── Step 4: Return date ──
const d2 = await page.evaluate((H) => { eval(H); const wc = document.querySelector('app-itinerario'); const cals = getAllCals(wc?.shadowRoot); if (cals.length < 2) return 'only ' + cals.length; return clickCal(cals[1], 29); }, HELPERS);
console.log('Return date:', d2); await page.waitForTimeout(2500);

// ── Step 5: Return hora ──
let h2 = await page.evaluate((H) => { eval(H); const wc = document.querySelector('app-itinerario'); const sels = getAllSels(wc?.shadowRoot); if (sels.length < 2) return 'only ' + sels.length; return clickHora(sels[1], '10:00'); }, HELPERS);
console.log('Return hora:', h2);
if (h2 === 'opened') {
  await page.waitForTimeout(1500);
  await page.evaluate((H) => { eval(H); const wc = document.querySelector('app-itinerario'); const opts = getAllSels(wc?.shadowRoot)[1]?.shadowRoot?.querySelectorAll('.option') || []; for (const o of opts) { if (o.textContent?.trim().startsWith('10:00')) { o.click(); return; } } opts[10]?.click(); }, HELPERS);
}
await page.waitForTimeout(2000);

// ── Step 6: Click Buscar ──
const formOk = await page.evaluate(() => {
  const wc = document.querySelector('app-itinerario');
  return wc?.shadowRoot?.querySelector('form')?.className;
});
console.log('Form:', formOk);

await page.evaluate(() => {
  function clickFirst(root) {
    for (const el of root.querySelectorAll('button')) { if (!el.disabled && el.offsetParent !== null) { el.click(); return; } }
    for (const el of root.querySelectorAll('*')) { if (el.shadowRoot) { clickFirst(el.shadowRoot); return; } }
  }
  const wc = document.querySelector('app-itinerario');
  if (wc?.shadowRoot) clickFirst(wc.shadowRoot);
});
console.log('Buscar clicked');

// ── Wait for results page + vehicle BFF ──
console.log('\nWaiting for escolha-seu-veiculo page...');
try {
  await page.waitForURL('**/escolha-seu-veiculo**', { timeout: 15000 });
  console.log('Navigated to:', page.url());
} catch(e) {
  console.log('URL wait timeout, current URL:', page.url());
}

// Wait for vehicle/cotacao BFF on results page
console.log('Waiting 25s for vehicle BFF on results page...');
for (let i = 0; i < 25; i++) {
  await page.waitForTimeout(1000);
  const vehicleBFF = movReqs.filter(r => !r.url?.includes('lojas/listar'));
  if (i % 5 === 4) {
    console.log(`  ${i+1}s: non-lojas BFF calls: ${vehicleBFF.length}, total movida calls: ${movReqs.length}`);
    if (vehicleBFF.length > 0) {
      vehicleBFF.slice(-3).forEach(c => console.log('    ->', c.phase, c.url?.slice(0, 120)));
    }
  }
}

// Final: check page for vehicle data directly
const pageData = await page.evaluate(() => {
  // Try to find rendered vehicle groups
  const groups = document.querySelectorAll('[class*="grupo"], [class*="veiculo"], [class*="category"], [class*="vehicle"]');
  const cards = document.querySelectorAll('[class*="card"], [class*="offer"]');
  const appRoot = document.querySelector('app-root') || document.querySelector('app-escolha-veiculo');
  const titles = Array.from(document.querySelectorAll('h1,h2,h3')).map(h => h.textContent?.trim().slice(0, 50)).filter(Boolean);
  return {
    groups: groups.length, cards: cards.length,
    hasAppRoot: !!appRoot, appTag: appRoot?.tagName,
    titles: titles.slice(0, 5),
    bodyText: document.body?.innerText?.slice(0, 500),
  };
});
console.log('\nPage data:', JSON.stringify(pageData));

// Also check sessionStorage/localStorage for form params
const storage = await page.evaluate(() => {
  const ss = {};
  for (let i = 0; i < sessionStorage.length; i++) {
    const k = sessionStorage.key(i);
    ss[k] = sessionStorage.getItem(k)?.slice(0, 200);
  }
  const ls = {};
  for (let i = 0; i < Math.min(localStorage.length, 5); i++) {
    const k = localStorage.key(i);
    if (k && !k.includes('ga') && !k.includes('google')) ls[k] = localStorage.getItem(k)?.slice(0, 200);
  }
  return { sessionStorage: ss, localStorage: ls };
});
console.log('\nStorage:', JSON.stringify(storage));

console.log('\n=== All movida API calls ===');
movReqs.forEach(c => {
  console.log(`[${c.phase}]`, c.status || c.method, c.url?.slice(0, 160));
  if (c.body && c.body.length > 2) console.log('  body:', c.body.slice(0, 3000));
});
await browser.close();
