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
    if (body) console.log('  body:', body.slice(0, 300));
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
    if (body) console.log('  body:', body.slice(0, 1500));
  }
});

await page.goto('https://www.movida.com.br/reserva/itinerario-escolher/', {
  waitUntil: 'domcontentloaded', timeout: 30000
});
await page.waitForTimeout(5000);

const app = page.locator('app-itinerario');

// Step 1: Store
console.log('\n--- Step 1: Store ---');
await app.locator('input[name="loja1"]').fill('Guarulhos');
await page.waitForTimeout(2000);
const sug = app.locator('[class*="ng-box"] li');
const sugN = await sug.count();
for (let i = 0; i < sugN; i++) {
  const t = await sug.nth(i).textContent();
  if (t && /aeroporto/i.test(t)) { await sug.nth(i).click(); console.log('store:', t?.trim()); break; }
}
await page.waitForTimeout(3000);

// Step 2: Inspect app-custom-date-input shadow DOM
console.log('\n--- Step 2: app-custom-date-input shadow ---');
const dateCompInfo = await page.evaluate(() => {
  const wc = document.querySelector('app-itinerario');
  if (!wc || !wc.shadowRoot) return null;
  const dateComp = wc.shadowRoot.querySelector('app-custom-date-input');
  if (!dateComp) return 'not found';
  return {
    tag: dateComp.tagName,
    outerHTML: dateComp.outerHTML?.slice(0, 200),
    hasShadow: !!dateComp.shadowRoot,
    shadowHTML: dateComp.shadowRoot?.innerHTML?.replace(/\s+/g, ' ').slice(0, 800) || null,
  };
});
console.log('app-custom-date-input:', JSON.stringify(dateCompInfo, null, 2));

// Step 3: Click app-custom-date-input to open pikaday
console.log('\n--- Step 3: Click date picker ---');
// Use Playwright shadow-piercing locator: app-itinerario > app-custom-date-input
const dateComp = app.locator('app-custom-date-input').first();
const dateCompCount = await dateComp.count();
console.log('dateComp count:', dateCompCount);

if (dateCompCount > 0) {
  await dateComp.click({ force: true });
  await page.waitForTimeout(1000);

  // Check shadow DOM for pikaday calendar
  const pikaInfo = await page.evaluate(() => {
    const wc = document.querySelector('app-itinerario');
    const dateComp = wc?.shadowRoot?.querySelector('app-custom-date-input');
    if (!dateComp || !dateComp.shadowRoot) return 'no shadow';
    const pika = dateComp.shadowRoot.querySelector('.pika-single, .pika-lendar, [class*="pika"]');
    return {
      found: !!pika,
      shadowHTML: dateComp.shadowRoot.innerHTML.replace(/\s+/g, ' ').slice(0, 2000),
    };
  });
  console.log('Pikaday after click:', JSON.stringify(pikaInfo).slice(0, 500));

  // Try to find and click a pikaday day button inside the nested shadow
  const pickup = new Date();
  pickup.setDate(pickup.getDate() + 7);

  const dayClicked = await page.evaluate((targetDay) => {
    const wc = document.querySelector('app-itinerario');
    const dateComp = wc?.shadowRoot?.querySelector('app-custom-date-input');
    if (!dateComp || !dateComp.shadowRoot) return 'no shadow on date comp';

    // Find all pika-day buttons
    const days = dateComp.shadowRoot.querySelectorAll('button.pika-button, .pika-day');
    const results = Array.from(days).map(d => ({ text: d.textContent?.trim(), disabled: d.disabled, class: d.className?.slice(0, 40) }));
    if (results.length === 0) return 'no pika buttons, HTML: ' + dateComp.shadowRoot.innerHTML.slice(0, 300);

    // Click the target day
    for (const btn of days) {
      if (btn.textContent?.trim() === String(targetDay) && !btn.disabled) {
        btn.click();
        return 'clicked day ' + targetDay;
      }
    }
    // Click first non-disabled
    for (const btn of days) {
      if (!btn.disabled) { btn.click(); return 'clicked first: ' + btn.textContent?.trim(); }
    }
    return 'all disabled, count:' + days.length;
  }, pickup.getDate());

  console.log('Day click result:', dayClicked);
  await page.waitForTimeout(2000);
}

// Step 4: Check form state after date
console.log('\n--- Step 4: Form state after date ---');
const formState = await page.evaluate(() => {
  const wc = document.querySelector('app-itinerario');
  if (!wc || !wc.shadowRoot) return null;
  const form = wc.shadowRoot.querySelector('form');
  const dateInput = wc.shadowRoot.querySelector('#data_retirada');
  const horaComp = wc.shadowRoot.querySelector('app-custom-select');
  const dateComp = wc.shadowRoot.querySelector('app-custom-date-input');

  // Check disabled-select class on hora container
  const horaWrapper = horaComp?.closest('.input-row');

  return {
    formClass: form?.className,
    dateValue: dateInput?.value,
    dateCompShadowInput: dateComp?.shadowRoot?.querySelector('input')?.value,
    horaCompClass: horaComp?.className?.slice(0, 80),
    horaWrapperClass: horaWrapper?.className,
    allInputValues: Array.from(wc.shadowRoot.querySelectorAll('input, select')).map(el => ({
      name: el.name || el.getAttribute('formcontrolname'), value: el.value
    })),
  };
});
console.log('Form state:', JSON.stringify(formState, null, 2));

// Step 5: Click app-custom-select (hora_retirada)
console.log('\n--- Step 5: Click hora_retirada ---');
const horaSelect = app.locator('app-custom-select').first();
const horaCount = await horaSelect.count();
console.log('app-custom-select count:', horaCount);

if (horaCount > 0) {
  await horaSelect.click({ force: true });
  await page.waitForTimeout(1000);

  // Check shadow DOM for options
  const optionsInfo = await page.evaluate(() => {
    const wc = document.querySelector('app-itinerario');
    const horaComp = wc?.shadowRoot?.querySelector('app-custom-select');
    if (!horaComp || !horaComp.shadowRoot) return 'no shadow';
    const optCont = horaComp.shadowRoot.querySelector('.options-container');
    const opts = Array.from(optCont?.querySelectorAll('[class*="option"], li, div[data-value]') || []).slice(0, 5);
    return {
      optContVisible: optCont?.style?.display !== 'none',
      optCount: opts.length,
      shadowHTML: horaComp.shadowRoot.innerHTML.replace(/\s+/g, ' ').slice(0, 800),
    };
  });
  console.log('hora options:', JSON.stringify(optionsInfo).slice(0, 500));

  // Click first option
  const optClicked = await page.evaluate(() => {
    const wc = document.querySelector('app-itinerario');
    const horaComp = wc?.shadowRoot?.querySelector('app-custom-select');
    if (!horaComp || !horaComp.shadowRoot) return 'no shadow';
    const opts = horaComp.shadowRoot.querySelectorAll('[class*="option-item"], [class*="option"], .dropdown-item, li');
    if (opts.length > 0) {
      opts[0].click();
      return 'clicked: ' + opts[0].textContent?.trim();
    }
    // Try the container div
    const cont = horaComp.shadowRoot.querySelector('.custom-select-container');
    if (cont) { cont.click(); return 'clicked container'; }
    return 'no options';
  });
  console.log('Option clicked:', optClicked);
  await page.waitForTimeout(2000);
}

// Step 6: Check if more fields appeared (return date)
console.log('\n--- Step 6: Check return fields ---');
const allControls = await page.evaluate(() => {
  function getAll(root) {
    const r = [];
    for (const el of root.querySelectorAll('input, select, app-custom-select, app-custom-date-input')) {
      r.push({ tag: el.tagName, name: el.name || el.getAttribute('formcontrolname'), value: el.value || '' });
    }
    for (const el of root.querySelectorAll('*')) { if (el.shadowRoot) r.push(...getAll(el.shadowRoot)); }
    return r;
  }
  const wc = document.querySelector('app-itinerario');
  return wc?.shadowRoot ? getAll(wc.shadowRoot) : [];
});
console.log('All controls:', JSON.stringify(allControls));

// Step 7: Find confirm button
console.log('\n--- Step 7: Find confirm button ---');
const confirmBtns = await page.evaluate(() => {
  function findAll(root, depth = 0) {
    const r = [];
    for (const el of root.querySelectorAll('button, [class*="confirm"], [class*="buscar"]')) {
      r.push({ tag: el.tagName, class: el.className?.slice(0, 80), text: el.textContent?.trim().slice(0, 40), depth });
    }
    for (const el of root.querySelectorAll('*')) { if (el.shadowRoot) r.push(...findAll(el.shadowRoot, depth + 1)); }
    return r;
  }
  const wc = document.querySelector('app-itinerario');
  return wc?.shadowRoot ? findAll(wc.shadowRoot) : [];
});
console.log('Confirm buttons:', JSON.stringify(confirmBtns));

await page.waitForTimeout(5000);
console.log('\n=== BFF calls:', bffCalls.length, '===');
bffCalls.forEach(c => console.log(`[${c.phase}]`, c.status || c.method, c.url.slice(0, 140)));

await browser.close();
