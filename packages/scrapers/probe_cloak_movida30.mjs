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
    bffCalls.push({ phase: 'REQ', method: req.method(), url, body: req.postData()?.slice(0, 800) });
    console.log('[BFF REQ]', req.method(), url.slice(0, 160));
    if (req.postData()) console.log('  body:', req.postData()?.slice(0, 800));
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
await page.waitForTimeout(6000); // extra wait for Angular to fully boot

const app = page.locator('app-itinerario');

// ── Step 1: Store — use pressSequentially to trigger Angular input events ──
console.log('\n── Step 1: Store ──');
const storeInput = app.locator('input[name="loja1"]');
await storeInput.click();
await page.waitForTimeout(300);
await storeInput.pressSequentially('Guarulhos', { delay: 120 });
console.log('typed Guarulhos');

// Poll for suggestions to appear (up to 6s)
let sugN = 0;
for (let i = 0; i < 12; i++) {
  await page.waitForTimeout(500);
  sugN = await app.locator('[class*="ng-box"] li, [class*="autocomplete"] li').count();
  if (sugN > 0) break;
  console.log(`  waiting for suggestions... attempt ${i+1}, count=${sugN}`);
}
console.log('Suggestion count:', sugN);

// Log all suggestions
const sug = app.locator('[class*="ng-box"] li, [class*="autocomplete"] li');
for (let i = 0; i < Math.min(sugN, 6); i++) {
  const t = await sug.nth(i).textContent().catch(() => '');
  console.log(`  sug[${i}]: ${t?.trim().slice(0, 70)}`);
}

// Click aeroporto suggestion
let storeClicked = false;
for (let i = 0; i < sugN; i++) {
  const t = await sug.nth(i).textContent().catch(() => '');
  if (t && /aeroporto/i.test(t)) {
    await sug.nth(i).click();
    storeClicked = true;
    console.log('Clicked aeroporto:', t.trim().slice(0, 70));
    break;
  }
  if (i === sugN - 1 && !storeClicked) {
    await sug.first().click();
    storeClicked = true;
    console.log('Clicked first suggestion');
  }
}

if (!storeClicked) {
  console.log('No suggestions! Dumping page HTML clue...');
  const clue = await page.evaluate(() => {
    const wc = document.querySelector('app-itinerario');
    return wc?.shadowRoot?.innerHTML?.slice(0, 1000) || 'no shadow';
  });
  writeFileSync('/tmp/movida_store_clue.html', clue);
  console.log('Shadow clue saved. Body:', clue.slice(0, 300));
}

// Wait for BFF lojas/listar
for (let i = 0; i < 20; i++) {
  await page.waitForTimeout(500);
  if (bffCalls.some(c => c.url.includes('lojas/listar'))) break;
}
console.log('Store BFF:', bffCalls.some(c => c.url.includes('lojas/listar')));
await page.waitForTimeout(2000);

// ── Step 2: Pickup date ──
console.log('\n── Step 2: Pickup date ──');
function fd(root, s) {
  const el = root.querySelector(s); if (el) return el;
  for (const c of root.querySelectorAll('*')) { if (c.shadowRoot) { const r = fd(c.shadowRoot, s); if (r) return r; } }
  return null;
}

// Dump calendar state before opening
const calStateBefore = await page.evaluate(() => {
  function fd(root, s) { const el = root.querySelector(s); if (el) return el; for (const c of root.querySelectorAll('*')) { if (c.shadowRoot) { const r = fd(c.shadowRoot, s); if (r) return r; } } return null; }
  const wc = document.querySelector('app-itinerario');
  const cal = fd(wc?.shadowRoot, 'app-calendar');
  if (!cal?.shadowRoot) return 'no cal shadow';
  const days = cal.shadowRoot.querySelectorAll('.day');
  const inp = cal.shadowRoot.querySelector('input');
  return { daysCount: days.length, hasInput: !!inp, inputVal: inp?.value, calClass: cal.className, calShadowLen: cal.shadowRoot.innerHTML.length };
});
console.log('Cal state before open:', JSON.stringify(calStateBefore));

// Open calendar
await page.evaluate(() => {
  function fd(root, s) { const el = root.querySelector(s); if (el) return el; for (const c of root.querySelectorAll('*')) { if (c.shadowRoot) { const r = fd(c.shadowRoot, s); if (r) return r; } } return null; }
  const wc = document.querySelector('app-itinerario');
  const cal = fd(wc?.shadowRoot, 'app-calendar');
  if (cal?.shadowRoot) {
    const inp = cal.shadowRoot.querySelector('input');
    if (inp) { inp.focus(); inp.click(); console.log('cal input clicked'); }
    else console.log('no cal input');
  } else console.log('no cal shadow found');
});
await page.waitForTimeout(1000);

// Also try Playwright click
try { await app.locator('[name="data_retirada"]').first().click({ force: true }); } catch(e) {}
await page.waitForTimeout(500);

// Dump calendar state after opening
const calStateAfter = await page.evaluate(() => {
  function fd(root, s) { const el = root.querySelector(s); if (el) return el; for (const c of root.querySelectorAll('*')) { if (c.shadowRoot) { const r = fd(c.shadowRoot, s); if (r) return r; } } return null; }
  const wc = document.querySelector('app-itinerario');
  const cal = fd(wc?.shadowRoot, 'app-calendar');
  if (!cal?.shadowRoot) return 'no cal shadow';
  const allDays = cal.shadowRoot.querySelectorAll('.day');
  const activeDays = Array.from(allDays).filter(d => !d.classList.contains('other-month') && !d.classList.contains('disabled') && /^\d+$/.test(d.textContent?.trim()));
  const calHTML = cal.shadowRoot.innerHTML.replace(/<style[^>]*>[\s\S]*?<\/style>/g, '');
  writeFileSync('/tmp/movida_cal30.html', calHTML);
  return { totalDays: allDays.length, activeDays: activeDays.length, sample: activeDays.slice(0,5).map(d => d.textContent?.trim()) };
});
console.log('Cal state after open:', JSON.stringify(calStateAfter));

// Click day 27
const d1 = await page.evaluate(() => {
  function fd(root, s) { const el = root.querySelector(s); if (el) return el; for (const c of root.querySelectorAll('*')) { if (c.shadowRoot) { const r = fd(c.shadowRoot, s); if (r) return r; } } return null; }
  const wc = document.querySelector('app-itinerario');
  const cal = fd(wc?.shadowRoot, 'app-calendar');
  if (!cal?.shadowRoot) return 'no cal shadow';
  const days = Array.from(cal.shadowRoot.querySelectorAll('.day')).filter(
    d => !d.classList.contains('other-month') && !d.classList.contains('disabled') && /^\d+$/.test(d.textContent?.trim())
  );
  for (const d of days) { if (d.textContent?.trim() === '27') { d.click(); return 'clicked 27'; } }
  const fallback = days.find(d => parseInt(d.textContent?.trim()) > 20) || days[days.length - 1];
  if (fallback) { fallback.click(); return 'clicked ' + fallback.textContent?.trim(); }
  return 'no days, total: ' + cal.shadowRoot.querySelectorAll('.day').length;
});
console.log('Date click:', d1);
await page.waitForTimeout(2000);

// ── Step 3: Pickup hora ──
console.log('\n── Step 3: Pickup hora ──');
await page.evaluate(() => {
  const wc = document.querySelector('app-itinerario');
  const horaComp = wc?.shadowRoot?.querySelector('app-custom-select');
  if (horaComp?.shadowRoot) {
    const cont = horaComp.shadowRoot.querySelector('.custom-select-container');
    if (cont) { cont.click(); console.log('hora container clicked'); }
    else console.log('no .custom-select-container in hora shadow');
  } else console.log('no hora shadow');
});
await page.waitForTimeout(1500);

const h1 = await page.evaluate(() => {
  const wc = document.querySelector('app-itinerario');
  const horaComp = wc?.shadowRoot?.querySelector('app-custom-select');
  if (!horaComp?.shadowRoot) return 'no hora shadow';
  const opts = horaComp.shadowRoot.querySelectorAll('.option');
  console.log('hora opts count:', opts.length);
  for (const o of opts) { if (o.textContent?.trim().startsWith('10:00')) { o.click(); return 'clicked 10:00'; } }
  if (opts.length > 0) { opts[10]?.click(); return 'clicked ' + opts[10]?.textContent?.trim(); }
  // Dump shadow to file for inspection
  const html = horaComp.shadowRoot.innerHTML.replace(/<style[^>]*>[\s\S]*?<\/style>/g, '');
  return 'no .option — shadow: ' + html.slice(0, 500);
});
console.log('Hora click:', h1);
await page.waitForTimeout(2000);

// ── Step 4: Return date ──
console.log('\n── Step 4: Return date ──');
const calCount = await page.evaluate(() => {
  function getAllCals(root) { const r = []; r.push(...root.querySelectorAll('app-calendar')); for (const el of root.querySelectorAll('*')) { if (el.shadowRoot) r.push(...getAllCals(el.shadowRoot)); } return r; }
  const wc = document.querySelector('app-itinerario');
  return getAllCals(wc?.shadowRoot).length;
});
console.log('Calendar count:', calCount);

if (calCount >= 2) {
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
    const days = Array.from(cal2.shadowRoot.querySelectorAll('.day')).filter(
      d => !d.classList.contains('other-month') && !d.classList.contains('disabled') && /^\d+$/.test(d.textContent?.trim())
    );
    const fallback = days.find(d => parseInt(d.textContent?.trim()) >= 29) || days[days.length - 1];
    if (fallback) { fallback.click(); return 'clicked ' + fallback.textContent?.trim(); }
    return 'no return days, total: ' + cal2.shadowRoot.querySelectorAll('.day').length;
  });
  console.log('Return date:', d2);
  await page.waitForTimeout(2000);

  // Return hora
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
    return 'no opts in sel2';
  });
  console.log('Return hora:', h2);
  await page.waitForTimeout(2000);
}

// ── Step 5: Form state + confirm ──
console.log('\n── Step 5: Confirm ──');
const formInfo = await page.evaluate(() => {
  function getAllBtns(root) {
    const r = [];
    for (const el of root.querySelectorAll('button')) {
      r.push({ text: el.textContent?.trim().slice(0,30), disabled: el.disabled, visible: el.offsetParent !== null, class: el.className?.slice(0,60) });
    }
    for (const el of root.querySelectorAll('*')) { if (el.shadowRoot) r.push(...getAllBtns(el.shadowRoot)); }
    return r;
  }
  const wc = document.querySelector('app-itinerario');
  const form = wc?.shadowRoot?.querySelector('form');
  const btns = wc?.shadowRoot ? getAllBtns(wc.shadowRoot) : [];
  // Get all controls state
  function getCtrls(root) {
    const r = [];
    for (const el of root.querySelectorAll('app-calendar, app-custom-select, input')) {
      r.push({ tag: el.tagName, name: el.name || el.getAttribute('formcontrolname') || '', value: el.value || '', class: el.className?.slice(0,50) });
    }
    for (const el of root.querySelectorAll('*')) { if (el.shadowRoot) r.push(...getCtrls(el.shadowRoot)); }
    return r;
  }
  const ctrls = wc?.shadowRoot ? getCtrls(wc.shadowRoot) : [];
  return { formClass: form?.className, btns, ctrls };
});
console.log('Form:', formInfo.formClass);
console.log('Buttons:', JSON.stringify(formInfo.btns));
console.log('Controls:', JSON.stringify(formInfo.ctrls.slice(0, 10)));

// Click confirm
const clicked = await page.evaluate(() => {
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
console.log('Clicked button:', clicked);

console.log('\nWaiting 20s for BFF cotacao...');
await page.waitForTimeout(20000);

console.log('URL:', page.url());
console.log('\n=== BFF calls:', bffCalls.length);
bffCalls.forEach(c => {
  console.log(`[${c.phase}]`, c.status || c.method, c.url.slice(0, 160));
  if (c.body) console.log('  body:', c.body.slice(0, 3000));
});
await browser.close();
