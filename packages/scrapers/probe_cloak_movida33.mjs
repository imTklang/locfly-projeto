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
    console.log('  body:', body.slice(0, 4000));
  }
});

await page.goto('https://www.movida.com.br/reserva/itinerario-escolher/', {
  waitUntil: 'domcontentloaded', timeout: 30000
});
await page.waitForTimeout(6000);

const app = page.locator('app-itinerario');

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
for (let i = 0; i < sugN; i++) {
  const t = await sug.nth(i).textContent().catch(() => '');
  if (t && /aeroporto/i.test(t)) { await sug.nth(i).click(); break; }
  if (i === sugN - 1) await sug.first().click();
}
for (let i = 0; i < 20; i++) {
  await page.waitForTimeout(500);
  if (bffCalls.some(c => c.url.includes('lojas/listar'))) break;
}
console.log('Store BFF:', bffCalls.some(c => c.url.includes('lojas/listar')));
await page.waitForTimeout(2000);

// ── Step 2: Pickup date ──
console.log('── Step 2: Pickup date ──');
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
  const days = Array.from(cal.shadowRoot.querySelectorAll('.day')).filter(
    d => !d.classList.contains('other-month') && !d.classList.contains('disabled') && /^\d+$/.test(d.textContent?.trim())
  );
  for (const d of days) { if (d.textContent?.trim() === '27') { d.click(); return 'clicked 27'; } }
  const f = days.find(d => parseInt(d.textContent?.trim()) > 20) || days[days.length - 1];
  if (f) { f.click(); return 'clicked ' + f.textContent?.trim(); }
  return 'no days';
});
console.log('Date:', d1);
await page.waitForTimeout(2500);

// ── Step 3: Pickup hora — options are ALREADY OPEN after date click, don't click container ──
console.log('── Step 3: Pickup hora ──');
const h1 = await page.evaluate(() => {
  const wc = document.querySelector('app-itinerario');
  const horaComp = wc?.shadowRoot?.querySelector('app-custom-select');
  if (!horaComp?.shadowRoot) return 'no hora shadow';
  const opts = horaComp.shadowRoot.querySelectorAll('.option');
  console.log('[eval] hora opts count:', opts.length);
  if (opts.length === 0) {
    // Dropdown is closed — try clicking container to open
    const cont = horaComp.shadowRoot.querySelector('.custom-select-container');
    cont?.click();
    return 'container clicked (was closed)';
  }
  // Dropdown is already open — click 10:00 directly
  for (const o of opts) { if (o.textContent?.trim().startsWith('10:00')) { o.click(); return 'clicked 10:00 (was open)'; } }
  opts[10]?.click();
  return 'clicked ' + (opts[10]?.textContent?.trim() || 'idx10');
});
console.log('Hora result:', h1);

// If we had to open the dropdown, wait and try again
if (h1.includes('container clicked')) {
  await page.waitForTimeout(1500);
  const h1b = await page.evaluate(() => {
    const wc = document.querySelector('app-itinerario');
    const horaComp = wc?.shadowRoot?.querySelector('app-custom-select');
    const opts = horaComp?.shadowRoot?.querySelectorAll('.option') || [];
    console.log('[eval] hora opts after open:', opts.length);
    for (const o of opts) { if (o.textContent?.trim().startsWith('10:00')) { o.click(); return 'clicked 10:00'; } }
    if (opts.length > 0) { opts[10]?.click(); return 'clicked idx10: ' + opts[10]?.textContent?.trim(); }
    return 'still no opts';
  });
  console.log('Hora (retry):', h1b);
}
await page.waitForTimeout(2500);

// ── Step 4: Return date ──
console.log('── Step 4: Return date ──');
const calCount = await page.evaluate(() => {
  function getAllCals(root) { const r = []; r.push(...root.querySelectorAll('app-calendar')); for (const el of root.querySelectorAll('*')) { if (el.shadowRoot) r.push(...getAllCals(el.shadowRoot)); } return r; }
  const wc = document.querySelector('app-itinerario');
  return getAllCals(wc?.shadowRoot).length;
});
console.log('Calendars:', calCount);

// Check form state
const formMid = await page.evaluate(() => {
  function getAllEls(root) {
    const r = [];
    for (const el of root.querySelectorAll('app-calendar, app-custom-select, input')) {
      r.push({ tag: el.tagName, name: el.name || el.getAttribute('formcontrolname') || '', value: el.value || '', class: el.className?.slice(0, 60) });
    }
    for (const el of root.querySelectorAll('*')) { if (el.shadowRoot) r.push(...getAllEls(el.shadowRoot)); }
    return r;
  }
  const wc = document.querySelector('app-itinerario');
  const form = wc?.shadowRoot?.querySelector('form');
  return { formClass: form?.className, els: wc?.shadowRoot ? getAllEls(wc.shadowRoot).slice(0, 15) : [] };
});
console.log('Form mid:', formMid.formClass);
console.log('Elements:', JSON.stringify(formMid.els));

if (calCount >= 2) {
  // Open 2nd calendar
  await page.evaluate(() => {
    function getAllCals(root) { const r = []; r.push(...root.querySelectorAll('app-calendar')); for (const el of root.querySelectorAll('*')) { if (el.shadowRoot) r.push(...getAllCals(el.shadowRoot)); } return r; }
    const wc = document.querySelector('app-itinerario');
    const cal2 = getAllCals(wc?.shadowRoot)[1];
    if (cal2?.shadowRoot) { const inp = cal2.shadowRoot.querySelector('input'); inp?.focus(); inp?.click(); }
  });
  await page.waitForTimeout(500);

  const d2 = await page.evaluate(() => {
    function getAllCals(root) { const r = []; r.push(...root.querySelectorAll('app-calendar')); for (const el of root.querySelectorAll('*')) { if (el.shadowRoot) r.push(...getAllCals(el.shadowRoot)); } return r; }
    const wc = document.querySelector('app-itinerario');
    const cal2 = getAllCals(wc?.shadowRoot)[1];
    if (!cal2?.shadowRoot) return 'no cal2';
    const days = Array.from(cal2.shadowRoot.querySelectorAll('.day')).filter(
      d => !d.classList.contains('other-month') && !d.classList.contains('disabled') && /^\d+$/.test(d.textContent?.trim())
    );
    const pick = days.find(d => parseInt(d.textContent?.trim()) >= 29) || days[days.length - 1];
    if (pick) { pick.click(); return 'clicked ' + pick.textContent?.trim(); }
    return 'no days: ' + cal2.shadowRoot.querySelectorAll('.day').length;
  });
  console.log('Return date:', d2);
  await page.waitForTimeout(2500);

  // Return hora — check if already open
  const h2 = await page.evaluate(() => {
    function getAllSels(root) { const r = []; r.push(...root.querySelectorAll('app-custom-select')); for (const el of root.querySelectorAll('*')) { if (el.shadowRoot) r.push(...getAllSels(el.shadowRoot)); } return r; }
    const wc = document.querySelector('app-itinerario');
    const sels = getAllSels(wc?.shadowRoot);
    const sel2 = sels[1];
    if (!sel2?.shadowRoot) return 'no sel2';
    let opts = sel2.shadowRoot.querySelectorAll('.option');
    console.log('[eval] return hora opts count:', opts.length);
    if (opts.length === 0) {
      sel2.shadowRoot.querySelector('.custom-select-container')?.click();
      return 'container clicked';
    }
    for (const o of opts) { if (o.textContent?.trim().startsWith('10:00')) { o.click(); return 'clicked 10:00'; } }
    opts[10]?.click();
    return 'clicked ' + (opts[10]?.textContent?.trim() || 'idx10');
  });
  console.log('Return hora result:', h2);
  if (h2.includes('container clicked')) {
    await page.waitForTimeout(1500);
    const h2b = await page.evaluate(() => {
      function getAllSels(root) { const r = []; r.push(...root.querySelectorAll('app-custom-select')); for (const el of root.querySelectorAll('*')) { if (el.shadowRoot) r.push(...getAllSels(el.shadowRoot)); } return r; }
      const wc = document.querySelector('app-itinerario');
      const sel2 = getAllSels(wc?.shadowRoot)[1];
      if (!sel2?.shadowRoot) return 'no sel2';
      const opts = sel2.shadowRoot.querySelectorAll('.option');
      for (const o of opts) { if (o.textContent?.trim().startsWith('10:00')) { o.click(); return 'clicked 10:00'; } }
      if (opts.length > 0) { opts[10]?.click(); return 'clicked ' + opts[10]?.textContent?.trim(); }
      return 'still no opts: ' + opts.length;
    });
    console.log('Return hora (retry):', h2b);
  }
  await page.waitForTimeout(2000);
}

// ── Step 5: Confirm ──
console.log('── Step 5: Confirm ──');
const formFinal = await page.evaluate(() => {
  function getAllBtns(root) {
    const r = [];
    for (const el of root.querySelectorAll('button')) {
      r.push({ text: el.textContent?.trim().slice(0, 40), disabled: el.disabled, visible: el.offsetParent !== null });
    }
    for (const el of root.querySelectorAll('*')) { if (el.shadowRoot) r.push(...getAllBtns(el.shadowRoot)); }
    return r;
  }
  function getAllEls(root) {
    const r = [];
    for (const el of root.querySelectorAll('app-calendar, app-custom-select, input[name]')) {
      r.push({ tag: el.tagName, name: el.name || '', value: el.value || '', class: el.className?.slice(0, 60) });
    }
    for (const el of root.querySelectorAll('*')) { if (el.shadowRoot) r.push(...getAllEls(el.shadowRoot)); }
    return r;
  }
  const wc = document.querySelector('app-itinerario');
  const form = wc?.shadowRoot?.querySelector('form');
  return {
    formClass: form?.className,
    btns: getAllBtns(wc?.shadowRoot),
    els: wc?.shadowRoot ? getAllEls(wc.shadowRoot).slice(0, 15) : [],
  };
});
console.log('Form:', formFinal.formClass);
console.log('Buttons:', JSON.stringify(formFinal.btns));
console.log('Controls:', JSON.stringify(formFinal.els));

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

console.log('\nWaiting 20s for BFF cotacao...');
await page.waitForTimeout(20000);

console.log('URL:', page.url());
console.log('\n=== BFF calls:', bffCalls.length);
bffCalls.forEach(c => {
  console.log(`[${c.phase}]`, c.status || c.method, c.url.slice(0, 160));
  if (c.body) console.log('  body:', c.body.slice(0, 4000));
});
await browser.close();
