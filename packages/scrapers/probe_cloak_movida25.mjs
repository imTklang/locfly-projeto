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

// Helper: get nested shadow HTML
async function getShadowHTML(selector) {
  return page.evaluate((sel) => {
    function findDeep(root) {
      const el = root.querySelector(sel);
      if (el) return el;
      for (const child of root.querySelectorAll('*')) {
        if (child.shadowRoot) { const r = findDeep(child.shadowRoot); if (r) return r; }
      }
      return null;
    }
    const wc = document.querySelector('app-itinerario');
    const el = wc?.shadowRoot ? findDeep(wc.shadowRoot) : null;
    return el?.shadowRoot?.innerHTML?.replace(/\s+/g,' ').slice(0, 1500) || null;
  }, selector);
}

// Step 1: Store — wait for BFF response confirming selection
console.log('\n--- Step 1: Store ---');
const app = page.locator('app-itinerario');
await app.locator('input[name="loja1"]').fill('Guarulhos');
await page.waitForTimeout(2500);

const sug = app.locator('[class*="ng-box"] li, [class*="autocomplete"] li');
const sugN = await sug.count();
console.log('suggestions:', sugN);
let storeSelected = false;
for (let i = 0; i < sugN; i++) {
  const t = await sug.nth(i).textContent();
  if (t && /aeroporto/i.test(t)) {
    await sug.nth(i).click();
    console.log('clicked:', t?.trim().slice(0, 60));
    storeSelected = true;
    break;
  }
}
if (!storeSelected && sugN > 0) { await sug.first().click(); storeSelected = true; }

// Wait for BFF to confirm store (up to 5s)
if (storeSelected) {
  for (let i = 0; i < 10; i++) {
    await page.waitForTimeout(500);
    if (bffCalls.some(c => c.url.includes('lojas/listar'))) break;
  }
  console.log('Store BFF confirmed:', bffCalls.some(c => c.url.includes('lojas/listar')));
}
await page.waitForTimeout(2000);

// Step 2: Click app-custom-date-input — wait for it to render after store selection
console.log('\n--- Step 2: Click date picker ---');
// Playwright pierces shadow DOM automatically in locators
const dateCompLocator = app.locator('app-custom-date-input');
let dateCompCount = 0;
for (let i = 0; i < 10; i++) {
  dateCompCount = await dateCompLocator.count();
  if (dateCompCount > 0) break;
  await page.waitForTimeout(500);
}
console.log('app-custom-date-input count after wait:', dateCompCount);

if (dateCompCount > 0) {
  await dateCompLocator.first().click({ force: true });
  await page.waitForTimeout(1000);
}

// Step 3: Read app-calendar shadow DOM
console.log('\n--- Step 3: app-calendar shadow ---');
const calShadow = await getShadowHTML('app-calendar');
console.log('Calendar shadow HTML:', calShadow?.slice(0, 800));

// Try clicking via Playwright locator (triple shadow pierce)
const calLocator = app.locator('app-custom-date-input').locator('app-calendar');
const calCount = await calLocator.count();
console.log('app-calendar count:', calCount);

if (calCount > 0) {
  // Read calendar days
  const calHTML = await page.evaluate(() => {
    const wc = document.querySelector('app-itinerario');
    if (!wc?.shadowRoot) return null;
    function findDeep(root, tag) {
      const el = root.querySelector(tag);
      if (el) return el;
      for (const child of root.querySelectorAll('*')) {
        if (child.shadowRoot) { const r = findDeep(child.shadowRoot, tag); if (r) return r; }
      }
      return null;
    }
    const cal = findDeep(wc.shadowRoot, 'app-calendar');
    return cal?.shadowRoot?.innerHTML?.replace(/\s+/g,' ').slice(0, 2000);
  });
  console.log('Calendar inner HTML:', calHTML?.slice(0, 1000));
  writeFileSync('/tmp/movida_calendar.html', calHTML || '');
}

// Step 4: Click a day — first available future day
console.log('\n--- Step 4: Click calendar day ---');
const pickup = new Date();
pickup.setDate(pickup.getDate() + 7);

const dayClicked = await page.evaluate((targetDay) => {
  const wc = document.querySelector('app-itinerario');
  if (!wc?.shadowRoot) return 'no app-itinerario shadow';
  function findDeep(root, tag) {
    const el = root.querySelector(tag);
    if (el) return el;
    for (const child of root.querySelectorAll('*')) {
      if (child.shadowRoot) { const r = findDeep(child.shadowRoot, tag); if (r) return r; }
    }
    return null;
  }
  const cal = findDeep(wc.shadowRoot, 'app-calendar');
  if (!cal?.shadowRoot) return 'no calendar shadow';

  // Find all day buttons/spans in calendar
  const days = cal.shadowRoot.querySelectorAll('button, td, [class*="day"], [data-day]');
  const daysArr = Array.from(days).map(d => ({ text: d.textContent?.trim(), class: d.className?.slice(0,40), tag: d.tagName }));
  if (daysArr.length === 0) return 'no days found. Shadow: ' + cal.shadowRoot.innerHTML.slice(0, 200);

  // Click target day
  for (const d of days) {
    if (d.textContent?.trim() === String(targetDay)) {
      d.click();
      return 'clicked day ' + targetDay + ' (' + d.tagName + '.' + d.className?.slice(0,30) + ')';
    }
  }
  // Click first available (not disabled/past)
  for (const d of days) {
    if (!d.disabled && !d.classList.contains('disabled') && d.textContent?.trim().match(/^\d+$/)) {
      d.click();
      return 'clicked first: ' + d.textContent?.trim();
    }
  }
  return 'all days disabled. count:' + days.length + ' sample:' + JSON.stringify(daysArr.slice(0,3));
}, pickup.getDate());
console.log('Day click:', dayClicked);
await page.waitForTimeout(2000);

// Step 5: Check form state + hora_retirada
console.log('\n--- Step 5: Form state after date ---');
const formState = await page.evaluate(() => {
  const wc = document.querySelector('app-itinerario');
  if (!wc?.shadowRoot) return null;
  function findDeep(root, sel) {
    const el = root.querySelector(sel); if (el) return el;
    for (const c of root.querySelectorAll('*')) { if (c.shadowRoot) { const r = findDeep(c.shadowRoot, sel); if (r) return r; } }
    return null;
  }
  const form = wc.shadowRoot.querySelector('form');
  const dateInput = findDeep(wc.shadowRoot, '[name="data_retirada"]');
  const horaComp = wc.shadowRoot.querySelector('app-custom-select');
  return {
    formClass: form?.className,
    dateVal: dateInput?.value,
    horaCompClass: horaComp?.className?.slice(0,80),
    horaWrapperClass: horaComp?.closest('.input-row')?.className,
  };
});
console.log('Form state:', JSON.stringify(formState));

// Step 6: Click app-custom-select to pick hora_retirada
console.log('\n--- Step 6: hora_retirada ---');
const horaLocator = app.locator('app-custom-select').first();
const horaCount = await horaLocator.count();
console.log('app-custom-select count:', horaCount);

if (horaCount > 0) {
  // Click the container to open dropdown
  await horaLocator.click({ force: true });
  await page.waitForTimeout(1000);

  // Click first option in shadow
  const optClicked = await page.evaluate(() => {
    const wc = document.querySelector('app-itinerario');
    const horaComp = wc?.shadowRoot?.querySelector('app-custom-select');
    if (!horaComp?.shadowRoot) return 'no shadow';
    // Try different option selectors
    const opts = horaComp.shadowRoot.querySelectorAll('.options-list li, .option-item, [class*="option"] li, li');
    console.log('hora options HTML:', horaComp.shadowRoot.innerHTML.slice(0, 500));
    if (opts.length > 0) { opts[0].click(); return 'clicked: ' + opts[0].textContent?.trim(); }
    // Try container (might toggle)
    const cont = horaComp.shadowRoot.querySelector('.custom-select-container');
    if (cont) { cont.click(); return 'clicked container again'; }
    return 'no opts, shadow: ' + horaComp.shadowRoot.innerHTML.slice(0, 300);
  });
  console.log('hora option:', optClicked);
  await page.waitForTimeout(2000);
}

// Step 7: Check what appeared (return date fields?)
console.log('\n--- Step 7: Controls after hora ---');
const allControls = await page.evaluate(() => {
  function getAll(root) {
    const r = [];
    for (const el of root.querySelectorAll('input, select, app-custom-select, app-custom-date-input, app-calendar, button')) {
      r.push({ tag: el.tagName, name: el.name || el.getAttribute('formcontrolname') || el.className?.slice(0,30), value: el.value, disabled: el.disabled });
    }
    for (const el of root.querySelectorAll('*')) { if (el.shadowRoot) r.push(...getAll(el.shadowRoot)); }
    return r;
  }
  const wc = document.querySelector('app-itinerario');
  return wc?.shadowRoot ? getAll(wc.shadowRoot) : [];
});
console.log('All controls:', JSON.stringify(allControls.slice(0, 20)));

// Step 8: Full shadow snapshot
const fullShadow = await page.evaluate(() => {
  function getHTML(root) {
    let html = root.innerHTML || '';
    for (const el of root.querySelectorAll('*')) {
      if (el.shadowRoot) html += '\n===SHADOW[' + el.tagName + ']:' + el.shadowRoot.innerHTML;
    }
    return html;
  }
  const wc = document.querySelector('app-itinerario');
  return wc?.shadowRoot ? getHTML(wc.shadowRoot) : '';
});
writeFileSync('/tmp/movida_shadow25.html', fullShadow);
console.log('\nFull shadow snapshot size:', fullShadow.length);

await page.waitForTimeout(5000);
console.log('\n=== BFF calls:', bffCalls.length);
bffCalls.forEach(c => console.log(`[${c.phase}]`, c.status || c.method, c.url.slice(0, 140)));
await browser.close();
