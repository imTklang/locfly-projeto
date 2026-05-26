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
    const body = req.postData();
    bffCalls.push({ phase: 'REQ', method: req.method(), url, body: body?.slice(0, 500) });
    console.log('[BFF REQ]', req.method(), url.slice(0, 160));
    if (body) console.log('  body:', body.slice(0, 500));
  }
});
page.on('response', async res => {
  const url = res.url();
  if (/movidacloud|bff-b2c/i.test(url)) {
    const ct = res.headers()['content-type'] || '';
    const json = ct.includes('json') ? await res.json().catch(() => null) : null;
    const body = json ? JSON.stringify(json).slice(0, 8000) : '';
    bffCalls.push({ phase: 'RES', status: res.status(), url, body });
    console.log('[BFF RES]', res.status(), url.slice(0, 160));
    if (body) console.log('  body:', body.slice(0, 2000));
  }
});

await page.goto('https://www.movida.com.br/reserva/itinerario-escolher/', {
  waitUntil: 'domcontentloaded', timeout: 30000
});
await page.waitForTimeout(5000);

const app = page.locator('app-itinerario');

// Helper: find element deep in nested shadows
async function findDeep(selector) {
  return page.evaluate((sel) => {
    function fd(root, s) {
      const el = root.querySelector(s); if (el) return el;
      for (const c of root.querySelectorAll('*')) { if (c.shadowRoot) { const r = fd(c.shadowRoot, s); if (r) return r; } }
      return null;
    }
    const wc = document.querySelector('app-itinerario');
    return wc?.shadowRoot ? !!fd(wc.shadowRoot, sel) : false;
  }, selector);
}

// Step 1: Store
console.log('\n--- Step 1: Store ---');
await app.locator('input[name="loja1"]').fill('Guarulhos');
await page.waitForTimeout(2500);
const sug = app.locator('[class*="ng-box"] li, [class*="autocomplete"] li');
const sugN = await sug.count();
for (let i = 0; i < sugN; i++) {
  const t = await sug.nth(i).textContent();
  if (t && /aeroporto/i.test(t)) { await sug.nth(i).click(); break; }
  if (i === sugN - 1) { await sug.first().click(); }
}
for (let i = 0; i < 10; i++) { await page.waitForTimeout(500); if (bffCalls.some(c => c.url.includes('lojas/listar'))) break; }
console.log('Store BFF confirmed:', bffCalls.some(c => c.url.includes('lojas/listar')));
await page.waitForTimeout(2000);

// Step 2: Open calendar and click pickup date (May 27)
console.log('\n--- Step 2: Pickup date ---');
await page.evaluate(() => {
  function fd(root, s) { const el = root.querySelector(s); if (el) return el; for (const c of root.querySelectorAll('*')) { if (c.shadowRoot) { const r = fd(c.shadowRoot, s); if (r) return r; } } return null; }
  const wc = document.querySelector('app-itinerario');
  const cal = fd(wc?.shadowRoot, 'app-calendar');
  if (cal?.shadowRoot) { const input = cal.shadowRoot.querySelector('input'); if (input) { input.focus(); input.click(); } }
});
await page.waitForTimeout(800);

// Also click via Playwright
try { await app.locator('[name="data_retirada"]').first().click({ force: true }); } catch(e) {}
await page.waitForTimeout(500);

const dateClicked = await page.evaluate(() => {
  function fd(root, s) { const el = root.querySelector(s); if (el) return el; for (const c of root.querySelectorAll('*')) { if (c.shadowRoot) { const r = fd(c.shadowRoot, s); if (r) return r; } } return null; }
  const wc = document.querySelector('app-itinerario');
  const cal = fd(wc?.shadowRoot, 'app-calendar');
  if (!cal?.shadowRoot) return 'no calendar';
  const days = cal.shadowRoot.querySelectorAll('.day');
  const activeDays = Array.from(days).filter(d => !d.classList.contains('other-month') && !d.classList.contains('disabled') && d.textContent?.trim().match(/^\d+$/));
  // Click day 27
  for (const d of activeDays) { if (d.textContent?.trim() === '27') { d.click(); return 'clicked 27'; } }
  // Click any active day
  if (activeDays.length > 0) { activeDays[5]?.click(); return 'clicked: ' + activeDays[5]?.textContent?.trim(); }
  return 'no active days, total days: ' + days.length;
});
console.log('Date click:', dateClicked);
await page.waitForTimeout(2000);

// Step 3: hora_retirada — open dropdown, wait for Angular ngFor to render, then click
console.log('\n--- Step 3: hora_retirada ---');

// Click the hora custom-select container
await page.evaluate(() => {
  function fd(root, s) { const el = root.querySelector(s); if (el) return el; for (const c of root.querySelectorAll('*')) { if (c.shadowRoot) { const r = fd(c.shadowRoot, s); if (r) return r; } } return null; }
  const wc = document.querySelector('app-itinerario');
  const horaComp = wc?.shadowRoot?.querySelector('app-custom-select');
  if (horaComp?.shadowRoot) {
    const cont = horaComp.shadowRoot.querySelector('.custom-select-container');
    if (cont) { cont.click(); console.log('hora container clicked'); }
  }
});
await page.waitForTimeout(800); // Wait for Angular ngFor to render options

// Read options and click first
const horaClicked = await page.evaluate(() => {
  function fd(root, s) { const el = root.querySelector(s); if (el) return el; for (const c of root.querySelectorAll('*')) { if (c.shadowRoot) { const r = fd(c.shadowRoot, s); if (r) return r; } } return null; }
  const wc = document.querySelector('app-itinerario');
  const horaComp = wc?.shadowRoot?.querySelector('app-custom-select');
  if (!horaComp?.shadowRoot) return 'no shadow';
  const shadowHTML = horaComp.shadowRoot.innerHTML;
  console.log('hora shadow (500):', shadowHTML.slice(0, 500));
  // Try all possible option selectors
  const candidates = [
    ...horaComp.shadowRoot.querySelectorAll('.options-list li'),
    ...horaComp.shadowRoot.querySelectorAll('.options-container li'),
    ...horaComp.shadowRoot.querySelectorAll('.option-item'),
    ...horaComp.shadowRoot.querySelectorAll('li'),
    ...horaComp.shadowRoot.querySelectorAll('[class*="option"]'),
  ];
  if (candidates.length > 0) {
    candidates[0].click();
    return 'clicked: ' + candidates[0].textContent?.trim().slice(0, 20);
  }
  return 'no options found. shadow: ' + shadowHTML.slice(0, 300);
});
console.log('hora click result:', horaClicked.slice(0, 200));
await page.waitForTimeout(2000);

// Step 4: Check form state + what new fields appeared
console.log('\n--- Step 4: Form state after hora ---');
const formState = await page.evaluate(() => {
  function fd(root, s) { const el = root.querySelector(s); if (el) return el; for (const c of root.querySelectorAll('*')) { if (c.shadowRoot) { const r = fd(c.shadowRoot, s); if (r) return r; } } return null; }
  const wc = document.querySelector('app-itinerario');
  if (!wc?.shadowRoot) return null;
  const form = wc.shadowRoot.querySelector('form');
  const dateVal = fd(wc.shadowRoot, '#data_retirada')?.value;
  const horaComp = wc.shadowRoot.querySelector('app-custom-select');
  const horaVal = horaComp?.getAttribute('value') || horaComp?.value || '';

  // Get all app-calendar and app-custom-select elements
  function getAllCustomEls(root) {
    const r = [];
    for (const el of root.querySelectorAll('app-calendar, app-custom-select, input, button')) {
      r.push({ tag: el.tagName, name: el.name || el.getAttribute('formcontrolname') || el.className?.slice(0,30), value: el.value, class: el.className?.slice(0,60) });
    }
    for (const el of root.querySelectorAll('*')) { if (el.shadowRoot) r.push(...getAllCustomEls(el.shadowRoot)); }
    return r;
  }
  return {
    formClass: form?.className,
    dateVal,
    horaVal,
    allElements: getAllCustomEls(wc.shadowRoot).slice(0, 30),
  };
});
console.log('Form class:', formState?.formClass);
console.log('Date val:', formState?.dateVal);
console.log('Hora val:', formState?.horaVal);
console.log('All elements:', JSON.stringify(formState?.allElements?.slice(0, 10)));

// Step 5: Fill return date if it appeared
console.log('\n--- Step 5: Return date ---');
const hasDevol = await page.evaluate(() => {
  function fd(root, s) { const el = root.querySelector(s); if (el) return el; for (const c of root.querySelectorAll('*')) { if (c.shadowRoot) { const r = fd(c.shadowRoot, s); if (r) return r; } } return null; }
  const wc = document.querySelector('app-itinerario');
  const cals = wc?.shadowRoot ? Array.from(wc.shadowRoot.querySelectorAll('app-calendar, app-custom-date-input')) : [];
  // Count all calendars (pickup + return)
  const allCals = [];
  function countCals(root) {
    allCals.push(...root.querySelectorAll('app-calendar, app-custom-date-input'));
    for (const el of root.querySelectorAll('*')) { if (el.shadowRoot) countCals(el.shadowRoot); }
  }
  countCals(wc?.shadowRoot);
  return { calCount: allCals.length, names: allCals.map(c => c.getAttribute('formcontrolname') || c.getAttribute('name') || c.className?.slice(0,30)) };
});
console.log('Calendars found:', JSON.stringify(hasDevol));

// If there's a return date calendar, fill it
if (hasDevol?.calCount > 1) {
  console.log('Found return date calendar! Filling...');
  const ret = new Date();
  ret.setDate(ret.getDate() + 10);
  const retDay = ret.getDate();

  await page.evaluate((retDay) => {
    function getAllCals(root) {
      const r = [];
      r.push(...root.querySelectorAll('app-calendar'));
      for (const el of root.querySelectorAll('*')) { if (el.shadowRoot) r.push(...getAllCals(el.shadowRoot)); }
      return r;
    }
    const wc = document.querySelector('app-itinerario');
    const cals = getAllCals(wc?.shadowRoot);
    console.log('Total app-calendar elements:', cals.length);
    // Click second calendar (return date)
    const cal2 = cals[1];
    if (cal2?.shadowRoot) {
      // Open it by clicking input
      const input = cal2.shadowRoot.querySelector('input');
      if (input) { input.click(); }
    }
  }, retDay);
  await page.waitForTimeout(800);

  await page.evaluate((retDay) => {
    function getAllCals(root) {
      const r = [];
      r.push(...root.querySelectorAll('app-calendar'));
      for (const el of root.querySelectorAll('*')) { if (el.shadowRoot) r.push(...getAllCals(el.shadowRoot)); }
      return r;
    }
    const wc = document.querySelector('app-itinerario');
    const cals = getAllCals(wc?.shadowRoot);
    const cal2 = cals[1];
    if (!cal2?.shadowRoot) return;
    const days = Array.from(cal2.shadowRoot.querySelectorAll('.day')).filter(d => !d.classList.contains('other-month') && !d.classList.contains('disabled') && d.textContent?.trim().match(/^\d+$/));
    for (const d of days) { if (d.textContent?.trim() === String(retDay)) { d.click(); return; } }
    if (days.length > 0) days[0].click();
  }, retDay);
  await page.waitForTimeout(1500);

  // Click hora_devolucao
  await page.evaluate(() => {
    function getAllSelect(root) {
      const r = [];
      r.push(...root.querySelectorAll('app-custom-select'));
      for (const el of root.querySelectorAll('*')) { if (el.shadowRoot) r.push(...getAllSelect(el.shadowRoot)); }
      return r;
    }
    const wc = document.querySelector('app-itinerario');
    const selects = getAllSelect(wc?.shadowRoot);
    const sel2 = selects[1];
    if (sel2?.shadowRoot) {
      const cont = sel2.shadowRoot.querySelector('.custom-select-container');
      if (cont) cont.click();
    }
  });
  await page.waitForTimeout(800);

  await page.evaluate(() => {
    function getAllSelect(root) {
      const r = [];
      r.push(...root.querySelectorAll('app-custom-select'));
      for (const el of root.querySelectorAll('*')) { if (el.shadowRoot) r.push(...getAllSelect(el.shadowRoot)); }
      return r;
    }
    const wc = document.querySelector('app-itinerario');
    const selects = getAllSelect(wc?.shadowRoot);
    const sel2 = selects[1];
    if (sel2?.shadowRoot) {
      const opts = sel2.shadowRoot.querySelectorAll('li');
      if (opts.length > 0) opts[0].click();
    }
  });
  await page.waitForTimeout(1500);
}

// Step 6: Find and click confirm button
console.log('\n--- Step 6: Confirm button ---');
const confirmResult = await page.evaluate(() => {
  function getAllBtns(root) {
    const r = [];
    for (const el of root.querySelectorAll('button, [class*="confirm"]')) {
      r.push({ tag: el.tagName, class: el.className?.slice(0,60), text: el.textContent?.trim().slice(0,30) });
    }
    for (const el of root.querySelectorAll('*')) { if (el.shadowRoot) r.push(...getAllBtns(el.shadowRoot)); }
    return r;
  }
  const wc = document.querySelector('app-itinerario');
  const btns = wc?.shadowRoot ? getAllBtns(wc.shadowRoot) : [];
  console.log('All buttons:', JSON.stringify(btns.slice(0, 10)));

  // Click any non-disabled button that's not a nav button
  function clickBtn(root) {
    for (const el of root.querySelectorAll('button:not(:disabled), .confirm-btn')) {
      if (!el.disabled && el.offsetParent !== null) { el.click(); return 'clicked: ' + el.textContent?.trim().slice(0,30); }
    }
    for (const el of root.querySelectorAll('*')) { if (el.shadowRoot) { const r = clickBtn(el.shadowRoot); if (r) return r; } }
    return null;
  }
  return clickBtn(wc?.shadowRoot) || 'no clickable button. buttons:' + JSON.stringify(btns.slice(0,5));
});
console.log('Confirm button:', confirmResult);

// Wait for navigation or BFF cotacao call
console.log('\nWaiting 15s for cotacao BFF call...');
await page.waitForTimeout(15000);

console.log('Current URL:', page.url());
console.log('\n=== BFF calls:', bffCalls.length);
bffCalls.forEach(c => {
  console.log(`[${c.phase}]`, c.status || c.method, c.url.slice(0, 140));
  if (c.body && c.body.length > 0) console.log('  body:', c.body.slice(0, 500));
});
await browser.close();
