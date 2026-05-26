import { launch } from 'cloakbrowser';
import { writeFileSync } from 'fs';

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
    bffCalls.push({ phase: 'REQ', method: req.method(), url, body: req.postData()?.slice(0, 500) });
    console.log('[BFF REQ]', req.method(), url.slice(0, 160));
    if (req.postData()) console.log('  body:', req.postData()?.slice(0, 500));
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
    console.log('  body:', body.slice(0, 3000));
  }
});

await page.goto('https://www.movida.com.br/reserva/itinerario-escolher/', {
  waitUntil: 'domcontentloaded', timeout: 30000
});
await page.waitForTimeout(5000);

const app = page.locator('app-itinerario');

// Reusable: find deep in nested shadows
function fd(root, s) {
  const el = root.querySelector(s); if (el) return el;
  for (const c of root.querySelectorAll('*')) { if (c.shadowRoot) { const r = fd(c.shadowRoot, s); if (r) return r; } }
  return null;
}

// ── Step 1: Store ──
console.log('\n── Step 1: Store ──');
await app.locator('input[name="loja1"]').fill('Guarulhos');
await page.waitForTimeout(2500);
const sug = app.locator('[class*="ng-box"] li');
const sugN = await sug.count();
for (let i = 0; i < sugN; i++) {
  const t = await sug.nth(i).textContent();
  if (t && /aeroporto/i.test(t)) { await sug.nth(i).click(); break; }
  if (i === sugN - 1) await sug.first().click();
}
for (let i = 0; i < 10; i++) { await page.waitForTimeout(500); if (bffCalls.some(c => c.url.includes('lojas/listar'))) break; }
console.log('Store BFF:', bffCalls.some(c => c.url.includes('lojas/listar')));
await page.waitForTimeout(2000);

// ── Step 2: Pickup date ──
console.log('\n── Step 2: Pickup date (day 27) ──');
await page.evaluate(() => {
  function fd(root, s) { const el = root.querySelector(s); if (el) return el; for (const c of root.querySelectorAll('*')) { if (c.shadowRoot) { const r = fd(c.shadowRoot, s); if (r) return r; } } return null; }
  const wc = document.querySelector('app-itinerario');
  const cal = fd(wc?.shadowRoot, 'app-calendar');
  if (cal?.shadowRoot) { const inp = cal.shadowRoot.querySelector('input'); inp?.focus(); inp?.click(); }
});
await page.waitForTimeout(500);
try { await app.locator('[name="data_retirada"]').first().click({ force: true }); } catch(e) {}
await page.waitForTimeout(500);
const d1 = await page.evaluate(() => {
  function fd(root, s) { const el = root.querySelector(s); if (el) return el; for (const c of root.querySelectorAll('*')) { if (c.shadowRoot) { const r = fd(c.shadowRoot, s); if (r) return r; } } return null; }
  const wc = document.querySelector('app-itinerario');
  const cal = fd(wc?.shadowRoot, 'app-calendar');
  if (!cal?.shadowRoot) return 'no cal';
  const days = Array.from(cal.shadowRoot.querySelectorAll('.day')).filter(d => !d.classList.contains('other-month') && !d.classList.contains('disabled') && /^\d+$/.test(d.textContent?.trim()));
  for (const d of days) { if (d.textContent?.trim() === '27') { d.click(); return 'clicked 27'; } }
  const fallback = days.find(d => parseInt(d.textContent?.trim()) > 20);
  if (fallback) { fallback.click(); return 'clicked ' + fallback.textContent?.trim(); }
  return 'no day, total:' + days.length;
});
console.log('Pickup date:', d1);
await page.waitForTimeout(2000);

// ── Step 3: Pickup hora (10:00) ──
console.log('\n── Step 3: Pickup hora ──');
await page.evaluate(() => {
  const wc = document.querySelector('app-itinerario');
  const horaComp = wc?.shadowRoot?.querySelector('app-custom-select');
  if (horaComp?.shadowRoot) {
    const cont = horaComp.shadowRoot.querySelector('.custom-select-container');
    if (cont) cont.click();
  }
});
await page.waitForTimeout(1500); // Wait for Angular ngFor to render div.option elements
const h1 = await page.evaluate(() => {
  const wc = document.querySelector('app-itinerario');
  const horaComp = wc?.shadowRoot?.querySelector('app-custom-select');
  if (!horaComp?.shadowRoot) return 'no shadow';
  const opts = horaComp.shadowRoot.querySelectorAll('.option');
  console.log('hora options count:', opts.length);
  // Click 10:00
  for (const o of opts) { if (o.textContent?.trim().startsWith('10:00')) { o.click(); return 'clicked 10:00'; } }
  if (opts.length > 0) { opts[10]?.click(); return 'clicked ' + opts[10]?.textContent?.trim(); }
  return 'no options. HTML: ' + horaComp.shadowRoot.innerHTML.replace(/<style[\s\S]*?<\/style>/g,'').slice(0, 200);
});
console.log('Pickup hora:', h1);
await page.waitForTimeout(2000);

// ── Step 4: Check new controls (return date should appear) ──
console.log('\n── Step 4: Controls after hora ──');
const allCtrls = await page.evaluate(() => {
  function getAll(root) {
    const r = [];
    for (const el of root.querySelectorAll('app-calendar,app-custom-select,input,button')) {
      r.push({ tag: el.tagName, name: el.name || el.getAttribute('formcontrolname') || '', value: el.value || '', class: el.className?.slice(0,50) });
    }
    for (const el of root.querySelectorAll('*')) { if (el.shadowRoot) r.push(...getAll(el.shadowRoot)); }
    return r;
  }
  const wc = document.querySelector('app-itinerario');
  return wc?.shadowRoot ? getAll(wc.shadowRoot).slice(0, 20) : [];
});
console.log('Controls:', JSON.stringify(allCtrls.slice(0, 10)));

// ── Step 5: Return date ──
console.log('\n── Step 5: Return date ──');
const getCals = `
function fd(root, s) { const el = root.querySelector(s); if (el) return el; for (const c of root.querySelectorAll('*')) { if (c.shadowRoot) { const r = fd(c.shadowRoot, s); if (r) return r; } } return null; }
function getAllCals(root) { const r = []; r.push(...root.querySelectorAll('app-calendar')); for (const el of root.querySelectorAll('*')) { if (el.shadowRoot) r.push(...getAllCals(el.shadowRoot)); } return r; }
function getAllSels(root) { const r = []; r.push(...root.querySelectorAll('app-custom-select')); for (const el of root.querySelectorAll('*')) { if (el.shadowRoot) r.push(...getAllSels(el.shadowRoot)); } return r; }
`;

const calCount = await page.evaluate(() => {
  function getAllCals(root) { const r = []; r.push(...root.querySelectorAll('app-calendar')); for (const el of root.querySelectorAll('*')) { if (el.shadowRoot) r.push(...getAllCals(el.shadowRoot)); } return r; }
  const wc = document.querySelector('app-itinerario');
  return getAllCals(wc?.shadowRoot).length;
});
console.log('Total calendars:', calCount);

if (calCount >= 2) {
  // Click second calendar
  await page.evaluate(() => {
    function getAllCals(root) { const r = []; r.push(...root.querySelectorAll('app-calendar')); for (const el of root.querySelectorAll('*')) { if (el.shadowRoot) r.push(...getAllCals(el.shadowRoot)); } return r; }
    const wc = document.querySelector('app-itinerario');
    const cals = getAllCals(wc?.shadowRoot);
    const cal2 = cals[1];
    if (cal2?.shadowRoot) { const inp = cal2.shadowRoot.querySelector('input'); inp?.focus(); inp?.click(); }
  });
  await page.waitForTimeout(500);
  const d2 = await page.evaluate(() => {
    function getAllCals(root) { const r = []; r.push(...root.querySelectorAll('app-calendar')); for (const el of root.querySelectorAll('*')) { if (el.shadowRoot) r.push(...getAllCals(el.shadowRoot)); } return r; }
    const wc = document.querySelector('app-itinerario');
    const cals = getAllCals(wc?.shadowRoot);
    const cal2 = cals[1];
    if (!cal2?.shadowRoot) return 'no cal2 shadow';
    const days = Array.from(cal2.shadowRoot.querySelectorAll('.day')).filter(d => !d.classList.contains('other-month') && !d.classList.contains('disabled') && /^\d+$/.test(d.textContent?.trim()));
    const fallback = days.find(d => parseInt(d.textContent?.trim()) >= 28) || days[days.length - 1];
    if (fallback) { fallback.click(); return 'clicked return day ' + fallback.textContent?.trim(); }
    return 'no active return days';
  });
  console.log('Return date:', d2);
  await page.waitForTimeout(2000);

  // hora_devolucao
  await page.evaluate(() => {
    function getAllSels(root) { const r = []; r.push(...root.querySelectorAll('app-custom-select')); for (const el of root.querySelectorAll('*')) { if (el.shadowRoot) r.push(...getAllSels(el.shadowRoot)); } return r; }
    const wc = document.querySelector('app-itinerario');
    const sels = getAllSels(wc?.shadowRoot);
    const sel2 = sels[1];
    if (sel2?.shadowRoot) { const cont = sel2.shadowRoot.querySelector('.custom-select-container'); cont?.click(); }
  });
  await page.waitForTimeout(1500);
  const h2 = await page.evaluate(() => {
    function getAllSels(root) { const r = []; r.push(...root.querySelectorAll('app-custom-select')); for (const el of root.querySelectorAll('*')) { if (el.shadowRoot) r.push(...getAllSels(el.shadowRoot)); } return r; }
    const wc = document.querySelector('app-itinerario');
    const sels = getAllSels(wc?.shadowRoot);
    const sel2 = sels[1];
    if (!sel2?.shadowRoot) return 'no sel2';
    const opts = sel2.shadowRoot.querySelectorAll('.option');
    for (const o of opts) { if (o.textContent?.trim().startsWith('10:00')) { o.click(); return 'clicked 10:00'; } }
    if (opts.length > 0) { opts[10]?.click(); return 'clicked ' + opts[10]?.textContent?.trim(); }
    return 'no opts';
  });
  console.log('Return hora:', h2);
  await page.waitForTimeout(2000);
}

// ── Step 6: Form state + confirm button ──
console.log('\n── Step 6: Confirm ──');
const formInfo = await page.evaluate(() => {
  function getAllBtns(root) {
    const r = [];
    for (const el of root.querySelectorAll('button,[class*="confirm-btn"]')) {
      r.push({ tag: el.tagName, class: el.className?.slice(0,60), text: el.textContent?.trim().slice(0,30), disabled: el.disabled, visible: el.offsetParent !== null });
    }
    for (const el of root.querySelectorAll('*')) { if (el.shadowRoot) r.push(...getAllBtns(el.shadowRoot)); }
    return r;
  }
  const wc = document.querySelector('app-itinerario');
  const form = wc?.shadowRoot?.querySelector('form');
  const btns = wc?.shadowRoot ? getAllBtns(wc.shadowRoot) : [];
  return { formClass: form?.className, btns };
});
console.log('Form:', formInfo.formClass);
console.log('Buttons:', JSON.stringify(formInfo.btns));

// Click first visible button
const btnClicked = await page.evaluate(() => {
  function clickFirst(root) {
    for (const el of root.querySelectorAll('button')) {
      if (!el.disabled && el.offsetParent !== null) { el.click(); return el.textContent?.trim().slice(0,30); }
    }
    for (const el of root.querySelectorAll('*')) { if (el.shadowRoot) { const r = clickFirst(el.shadowRoot); if (r) return r; } }
    return null;
  }
  const wc = document.querySelector('app-itinerario');
  return wc?.shadowRoot ? clickFirst(wc.shadowRoot) : null;
});
console.log('Clicked button:', btnClicked);

console.log('\nWaiting 15s for BFF cotacao...');
await page.waitForTimeout(15000);

console.log('URL:', page.url());
console.log('\n=== BFF calls:', bffCalls.length);
bffCalls.forEach(c => {
  console.log(`[${c.phase}]`, c.status || c.method, c.url.slice(0,160));
  if (c.body) console.log('  body:', c.body.slice(0, 2000));
});
await browser.close();
