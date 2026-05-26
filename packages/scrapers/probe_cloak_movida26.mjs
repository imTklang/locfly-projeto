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
    const body = json ? JSON.stringify(json).slice(0, 5000) : '';
    bffCalls.push({ phase: 'RES', status: res.status(), url, body });
    console.log('[BFF RES]', res.status(), url.slice(0, 160));
    if (body) console.log('  body:', body.slice(0, 2000));
  }
});

await page.goto('https://www.movida.com.br/reserva/itinerario-escolher/', {
  waitUntil: 'domcontentloaded', timeout: 30000
});
await page.waitForTimeout(5000);

// Helper: find element deep in nested shadow roots
const findDeepScript = `
function findDeep(root, sel) {
  const el = root.querySelector(sel);
  if (el) return el;
  for (const c of root.querySelectorAll('*')) {
    if (c.shadowRoot) { const r = findDeep(c.shadowRoot, sel); if (r) return r; }
  }
  return null;
}`;

// Step 1: Store
console.log('\n--- Step 1: Store ---');
const app = page.locator('app-itinerario');
await app.locator('input[name="loja1"]').fill('Guarulhos');
await page.waitForTimeout(2500);
const sug = app.locator('[class*="ng-box"] li, [class*="autocomplete"] li');
const sugN = await sug.count();
for (let i = 0; i < sugN; i++) {
  const t = await sug.nth(i).textContent();
  if (t && /aeroporto/i.test(t)) { await sug.nth(i).click(); console.log('store clicked'); break; }
  if (i === sugN - 1) { await sug.first().click(); console.log('clicked first suggestion'); }
}
// Wait for BFF store confirmation
for (let i = 0; i < 10; i++) {
  await page.waitForTimeout(500);
  if (bffCalls.some(c => c.url.includes('lojas/listar'))) break;
}
console.log('BFF store confirmed:', bffCalls.length > 0);
await page.waitForTimeout(2000);

// Step 2: Click the data_retirada INPUT to open the calendar
console.log('\n--- Step 2: Open calendar via input click ---');
const calOpened = await page.evaluate(() => {
  const wc = document.querySelector('app-itinerario');
  if (!wc?.shadowRoot) return 'no shadow';
  function findDeep(root, sel) {
    const el = root.querySelector(sel); if (el) return el;
    for (const c of root.querySelectorAll('*')) { if (c.shadowRoot) { const r = findDeep(c.shadowRoot, sel); if (r) return r; } }
    return null;
  }
  // Find the data_retirada input inside nested shadows
  const input = findDeep(wc.shadowRoot, '#data_retirada, [name="data_retirada"]');
  if (!input) return 'input not found';
  input.focus();
  input.click();
  return 'clicked input: ' + input.tagName + ' in ' + input.closest('*')?.tagName;
});
console.log('Calendar open result:', calOpened);
await page.waitForTimeout(1000);

// Also try Playwright click on the input
try {
  const dateInput = app.locator('[name="data_retirada"]').first();
  const dCount = await dateInput.count();
  if (dCount > 0) {
    await dateInput.click({ force: true });
    console.log('Playwright date input clicked');
  }
} catch(e) { console.log('Playwright date click err:', e.message.slice(0, 60)); }
await page.waitForTimeout(1000);

// Step 3: Inspect calendar state after click
console.log('\n--- Step 3: Calendar state ---');
const calState = await page.evaluate(() => {
  function findDeep(root, sel) {
    const el = root.querySelector(sel); if (el) return el;
    for (const c of root.querySelectorAll('*')) { if (c.shadowRoot) { const r = findDeep(c.shadowRoot, sel); if (r) return r; } }
    return null;
  }
  const wc = document.querySelector('app-itinerario');
  if (!wc?.shadowRoot) return null;
  const cal = findDeep(wc.shadowRoot, 'app-calendar');
  if (!cal?.shadowRoot) return { found: false };

  const calDiv = cal.shadowRoot.querySelector('.calendar');
  const header = cal.shadowRoot.querySelector('.month-year, .header');
  const days = Array.from(cal.shadowRoot.querySelectorAll('.day, [class*="day"]'));
  const currentMonthDays = days.filter(d => !d.classList.contains('other-month') && !d.classList.contains('empty'));
  const activeDays = currentMonthDays.filter(d => !d.classList.contains('disabled'));

  return {
    calDisplay: calDiv ? window.getComputedStyle(calDiv).display : 'not found',
    calVisible: calDiv?.offsetParent !== null,
    headerText: header?.textContent?.trim().slice(0, 50),
    totalDays: days.length,
    currentMonthDays: currentMonthDays.length,
    activeDays: activeDays.length,
    activeDayTexts: activeDays.map(d => d.textContent?.trim()).slice(0, 10),
    calHTML: cal.shadowRoot.innerHTML.slice(0, 1000),
  };
});
console.log('Calendar state:', JSON.stringify(calState, null, 2));
if (calState?.calHTML) writeFileSync('/tmp/movida_cal.html', calState.calHTML);

// Step 4: Navigate to correct month if needed + click valid day
console.log('\n--- Step 4: Click valid day ---');
const pickup = new Date();
pickup.setDate(pickup.getDate() + 7);
const targetDay = pickup.getDate();
const targetMonth = pickup.getMonth(); // 0-indexed
const targetYear = pickup.getFullYear();

const dayResult = await page.evaluate(({ tDay, tMonth, tYear }) => {
  function findDeep(root, sel) {
    const el = root.querySelector(sel); if (el) return el;
    for (const c of root.querySelectorAll('*')) { if (c.shadowRoot) { const r = findDeep(c.shadowRoot, sel); if (r) return r; } }
    return null;
  }
  const wc = document.querySelector('app-itinerario');
  const cal = findDeep(wc?.shadowRoot, 'app-calendar');
  if (!cal?.shadowRoot) return 'no calendar';

  // Navigate to target month using prev/next buttons
  let attempts = 0;
  while (attempts < 5) {
    const headerText = cal.shadowRoot.querySelector('.month-year, .header')?.textContent?.trim() || '';
    // Try to find next/prev buttons
    const btns = cal.shadowRoot.querySelectorAll('.header button');

    // Check if we're in the right month
    const days = Array.from(cal.shadowRoot.querySelectorAll('.day, [class*="day"]'));
    const activeDays = days.filter(d =>
      !d.classList.contains('other-month') &&
      !d.classList.contains('disabled') &&
      !d.classList.contains('empty') &&
      d.textContent?.trim().match(/^\d+$/)
    );

    // Try to click target day
    for (const d of activeDays) {
      if (parseInt(d.textContent?.trim()) === tDay) {
        d.click();
        return 'clicked day ' + tDay + ' in month "' + headerText + '"';
      }
    }

    // Click next month button to navigate
    if (btns.length >= 2) {
      btns[btns.length - 1].click(); // last button = next
      attempts++;
      continue;
    }
    break;
  }

  // If didn't find target day, click any active day
  const days = Array.from(cal.shadowRoot.querySelectorAll('.day, [class*="day"]'));
  const activeDays = days.filter(d =>
    !d.classList.contains('other-month') &&
    !d.classList.contains('disabled') &&
    !d.classList.contains('empty') &&
    d.textContent?.trim().match(/^\d+$/)
  );
  if (activeDays.length > 0) {
    activeDays[0].click();
    return 'clicked fallback day: ' + activeDays[0].textContent?.trim();
  }
  return 'no active days found, total: ' + days.length;
}, { tDay: targetDay, tMonth: targetMonth, tYear: targetYear });
console.log('Day click result:', dayResult);
await page.waitForTimeout(2000);

// Step 5: Check form + hora_retirada
console.log('\n--- Step 5: Form state ---');
const formState = await page.evaluate(() => {
  function findDeep(root, sel) {
    const el = root.querySelector(sel); if (el) return el;
    for (const c of root.querySelectorAll('*')) { if (c.shadowRoot) { const r = findDeep(c.shadowRoot, sel); if (r) return r; } }
    return null;
  }
  const wc = document.querySelector('app-itinerario');
  if (!wc?.shadowRoot) return null;
  const form = wc.shadowRoot.querySelector('form');
  const dateInput = findDeep(wc.shadowRoot, '#data_retirada');
  const horaComp = wc.shadowRoot.querySelector('app-custom-select');
  return {
    formClass: form?.className,
    dateVal: dateInput?.value,
    horaCompClass: horaComp?.className,
    disabled: horaComp?.closest('.disabled-select') !== null,
  };
});
console.log('Form state:', JSON.stringify(formState));

// Step 6: hora_retirada — open dropdown and select first option
console.log('\n--- Step 6: hora_retirada ---');
// Open the hora dropdown by clicking its container
const horaResult = await page.evaluate(() => {
  const wc = document.querySelector('app-itinerario');
  const horaComp = wc?.shadowRoot?.querySelector('app-custom-select');
  if (!horaComp?.shadowRoot) return 'no hora shadow';

  // Click container to open
  const cont = horaComp.shadowRoot.querySelector('.custom-select-container');
  if (cont) cont.click();
  return 'clicked hora container, shadow: ' + horaComp.shadowRoot.innerHTML.slice(0, 500);
});
console.log('hora open:', horaResult.slice(0, 200));
await page.waitForTimeout(1000);

// Wait for options to appear, then click first
const optResult = await page.evaluate(() => {
  const wc = document.querySelector('app-itinerario');
  const horaComp = wc?.shadowRoot?.querySelector('app-custom-select');
  if (!horaComp?.shadowRoot) return 'no shadow';

  const optList = horaComp.shadowRoot.querySelector('.options-list, .options-container');
  const opts = optList?.querySelectorAll('li, [class*="item"], div') || [];
  const optsArr = Array.from(opts).filter(o => o.textContent?.trim());
  console.log('Options in hora:', optsArr.length, optsArr.slice(0,3).map(o => o.textContent?.trim()));

  // Click first option with text (10:00 or similar)
  for (const opt of optsArr) {
    const text = opt.textContent?.trim();
    if (text && /^\d{2}:\d{2}/.test(text)) {
      opt.click();
      return 'clicked: ' + text;
    }
  }
  if (optsArr.length > 0) { optsArr[0].click(); return 'clicked first: ' + optsArr[0].textContent?.trim(); }
  return 'no options, innerHTML: ' + (optList?.innerHTML || '').slice(0, 200);
});
console.log('hora option result:', optResult);
await page.waitForTimeout(3000);

// Step 7: Check all controls + BFF calls
console.log('\n--- Step 7: After hora ---');
const allCtrls = await page.evaluate(() => {
  function getAll(root) {
    const r = [];
    for (const el of root.querySelectorAll('input, app-custom-select, app-calendar, button')) {
      r.push({ tag: el.tagName, name: el.name || el.getAttribute('formcontrolname'), value: el.value, class: el.className?.slice(0,50) });
    }
    for (const el of root.querySelectorAll('*')) { if (el.shadowRoot) r.push(...getAll(el.shadowRoot)); }
    return r;
  }
  const wc = document.querySelector('app-itinerario');
  return wc?.shadowRoot ? getAll(wc.shadowRoot).slice(0, 30) : [];
});
console.log('Controls:', JSON.stringify(allCtrls));

await page.waitForTimeout(5000);
console.log('\n=== BFF calls:', bffCalls.length);
bffCalls.forEach(c => {
  console.log(`[${c.phase}]`, c.status || c.method, c.url.slice(0,140));
  if (c.body) console.log('  body:', c.body.slice(0,300));
});
await browser.close();
