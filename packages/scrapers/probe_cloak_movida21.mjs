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
    const body = json ? JSON.stringify(json).slice(0, 3000) : '';
    bffCalls.push({ phase: 'RES', status: res.status(), url, body });
    console.log('[BFF RES]', res.status(), url.slice(0, 160));
    if (body) console.log('  body:', body.slice(0, 1000));
  }
});

await page.goto('https://www.movida.com.br/reserva/itinerario-escolher/', {
  waitUntil: 'domcontentloaded', timeout: 30000
});
await page.waitForTimeout(5000);

const app = page.locator('app-itinerario');

// Step 1: Store autocomplete
console.log('\n--- Step 1: Store ---');
await app.locator('input[name="loja1"]').fill('Guarulhos');
await page.waitForTimeout(2000);

const sug = app.locator('[class*="ng-box"] li, [class*="autocomplete"] li, [role="option"]');
const sugN = await sug.count();
console.log('suggestions:', sugN);
for (let i = 0; i < sugN; i++) {
  const t = await sug.nth(i).textContent();
  if (t && /aeroporto/i.test(t)) { await sug.nth(i).click(); console.log('clicked:', t?.trim()); break; }
  if (i === sugN - 1) { await sug.first().click(); console.log('clicked first'); }
}
await page.waitForTimeout(3000);

// Step 2: Click date input, type date via keyboard
console.log('\n--- Step 2: Date (keyboard type) ---');
const pickup = new Date();
pickup.setDate(pickup.getDate() + 7);
const ret = new Date();
ret.setDate(ret.getDate() + 10);
const fmt = d => `${String(d.getDate()).padStart(2,'0')}/${String(d.getMonth()+1).padStart(2,'0')}/${d.getFullYear()}`;

const dateInput = app.locator('[name="data_retirada"], [id="data_retirada"]');
const dateCount = await dateInput.count();
console.log('date inputs:', dateCount);

if (dateCount > 0) {
  try {
    await dateInput.first().click({ force: true });
    await page.waitForTimeout(500);
    // Clear existing and type
    await page.keyboard.press('Control+a');
    await page.keyboard.type(fmt(pickup));
    await page.waitForTimeout(500);
    console.log('typed pickup date:', fmt(pickup));

    // Check if pikaday calendar opened — click the day if so
    const pikadayDay = page.locator('.pika-day, [data-pika-day], .pika-button');
    const pikaDayCount = await pikadayDay.count();
    console.log('pikaday days visible:', pikaDayCount);
    if (pikaDayCount > 0) {
      // Click the date that matches pickup day
      const dayStr = String(pickup.getDate());
      const matchDay = page.locator(`.pika-day:text("${dayStr}"), button.pika-button:text("${dayStr}")`);
      const mc = await matchDay.count();
      if (mc > 0) { await matchDay.first().click(); console.log('clicked pikaday day'); }
      else { await page.keyboard.press('Escape'); }
    } else {
      await page.keyboard.press('Tab');
    }
    await page.waitForTimeout(1000);
  } catch(e) {
    console.log('date input error:', e.message.slice(0, 100));
  }
}

// Step 3: List all controls to see hora_retirada select
const ctrl = await page.evaluate(() => {
  function getAll(root) {
    const r = [];
    for (const el of root.querySelectorAll('input, select')) {
      r.push({ tag: el.tagName, name: el.name || el.getAttribute('formcontrolname'), value: el.value, disabled: el.disabled, optionCount: el.tagName === 'SELECT' ? el.options?.length : undefined });
    }
    for (const el of root.querySelectorAll('*')) { if (el.shadowRoot) r.push(...getAll(el.shadowRoot)); }
    return r;
  }
  const wc = document.querySelector('app-itinerario');
  return wc?.shadowRoot ? getAll(wc.shadowRoot) : [];
});
console.log('\nControls after date:', JSON.stringify(ctrl));

// Step 4: Fill hora_retirada via Playwright selectOption
const horaR = app.locator('[formcontrolname="hora_retirada"], select[name="hora_retirada"]');
const horaRCount = await horaR.count();
console.log('\nhora_retirada count:', horaRCount);
if (horaRCount > 0) {
  try {
    const opts = await horaR.first().evaluate(s => Array.from(s.options).map(o => o.value).filter(v => v));
    console.log('hora options:', opts.slice(0, 5));
    if (opts.length > 0) {
      await horaR.first().selectOption(opts[0]);
      console.log('selected hora_retirada:', opts[0]);
    }
  } catch(e) { console.log('hora select error:', e.message.slice(0, 80)); }
  await page.waitForTimeout(1500);
}

// Step 5: Fill return date if visible
const dateDevol = app.locator('[name="data_devolucao"], [id="data_devolucao"]');
const dateDevolCount = await dateDevol.count();
console.log('\ndata_devolucao inputs:', dateDevolCount);
if (dateDevolCount > 0) {
  try {
    await dateDevol.first().click({ force: true });
    await page.waitForTimeout(300);
    await page.keyboard.press('Control+a');
    await page.keyboard.type(fmt(ret));
    await page.keyboard.press('Tab');
    await page.waitForTimeout(1000);
  } catch(e) { console.log('return date error:', e.message.slice(0, 80)); }
}

// Step 6: Click submit button
console.log('\n--- Step 6: Submit ---');
const formInfo = await page.evaluate(() => {
  const wc = document.querySelector('app-itinerario');
  const form = wc?.shadowRoot?.querySelector('form');
  const btns = Array.from(wc?.shadowRoot?.querySelectorAll('button') || []).map(b => ({
    type: b.type, text: b.textContent?.trim().slice(0, 30), disabled: b.disabled, class: b.className?.slice(0, 60)
  }));
  return { formClass: form?.className, buttons: btns };
});
console.log('Form class:', formInfo.formClass);
console.log('Buttons:', JSON.stringify(formInfo.buttons));

// Click first enabled button
const clicked = await page.evaluate(() => {
  const wc = document.querySelector('app-itinerario');
  if (!wc || !wc.shadowRoot) return 'no component';
  const btns = wc.shadowRoot.querySelectorAll('button');
  for (const btn of btns) {
    if (!btn.disabled) {
      btn.click();
      return `clicked: "${btn.textContent?.trim().slice(0, 30)}"`;
    }
  }
  // Force submit on the form
  const form = wc.shadowRoot.querySelector('form');
  if (form) { form.requestSubmit(); return 'form.requestSubmit()'; }
  return 'no button found';
});
console.log(clicked);

// Also try Playwright locator
try {
  const btn = app.locator('button:not([disabled])').first();
  const bc = await btn.count();
  if (bc > 0) { await btn.click({ force: true }); console.log('Playwright btn click done'); }
} catch(e) { console.log('btn click err:', e.message.slice(0, 60)); }

console.log('\nWaiting 15s for vehicle groups BFF call...');
await page.waitForTimeout(15000);

// Dump page URL (SPA navigation)
console.log('Current URL:', page.url());

console.log('\n=== BFF calls total:', bffCalls.length, '===');
bffCalls.forEach(c => {
  console.log(`[${c.phase}]`, c.status || c.method, c.url.slice(0, 160));
  if (c.body) console.log('  body:', c.body.slice(0, 200));
});

await browser.close();
