import { launch } from 'cloakbrowser';

const browser = await launch({
  headless: true, locale: 'pt-BR', timezone: 'America/Sao_Paulo',
  humanize: true, args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
});
const context = await browser.newContext({ locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', viewport: { width: 1366, height: 768 } });
const page = await context.newPage();

// Capture ALL requests after form submit to find what Buscar triggers
const allReqs = [];
let formSubmitted = false;
page.on('request', req => {
  const url = req.url();
  if (/movidacloud|bff-b2c/i.test(url)) {
    const body = req.postData();
    console.log('[BFF REQ]', req.method(), url.slice(0, 200));
    if (body) console.log('  body:', body.slice(0, 1000));
    allReqs.push({ type: 'bff', method: req.method(), url, body: body?.slice(0, 1000) });
  } else if (formSubmitted && !url.match(/\.(png|jpg|jpeg|gif|svg|ico|css|woff|woff2|ttf)$/i)) {
    // Log non-asset requests after form submit
    allReqs.push({ type: 'other', method: req.method(), url: url.slice(0, 160) });
    if (!url.includes('google') && !url.includes('analytics') && !url.includes('hotjar')) {
      console.log('[REQ]', req.method(), url.slice(0, 160));
    }
  }
});
page.on('response', async res => {
  const url = res.url();
  if (/movidacloud|bff-b2c/i.test(url)) {
    const ct = res.headers()['content-type'] || '';
    const json = ct.includes('json') ? await res.json().catch(() => null) : null;
    const body = json ? JSON.stringify(json) : await res.text().catch(() => '');
    console.log('[BFF RES]', res.status(), url.slice(0, 200));
    console.log('  body:', body.slice(0, 5000));
    allReqs.push({ type: 'bff_res', status: res.status(), url, body: body.slice(0, 5000) });
  }
});

// Also track URL changes
page.on('framenavigated', frame => {
  if (frame === page.mainFrame()) {
    console.log('[NAV]', frame.url());
  }
});

await page.goto('https://www.movida.com.br/reserva/itinerario-escolher/', {
  waitUntil: 'domcontentloaded', timeout: 30000
});
await page.waitForTimeout(6000);
const app = page.locator('app-itinerario');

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

// Step 1: Store
console.log('── Store ──');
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
for (let i = 0; i < 20; i++) { await page.waitForTimeout(500); if (allReqs.some(r => r.url?.includes('lojas/listar'))) break; }
console.log('Store BFF:', allReqs.some(r => r.url?.includes('lojas/listar')));
await page.waitForTimeout(2000);

// Step 2: Pickup date
console.log('── Pickup date ──');
const d1 = await page.evaluate((H) => { eval(H); const wc = document.querySelector('app-itinerario'); return clickCal(getAllCals(wc?.shadowRoot)[0], 27); }, HELPERS);
console.log('Date:', d1);
await page.waitForTimeout(2500);

// Step 3: Pickup hora
console.log('── Pickup hora ──');
let h1 = await page.evaluate((H) => { eval(H); const wc = document.querySelector('app-itinerario'); return clickHora(getAllSels(wc?.shadowRoot)[0], '10:00'); }, HELPERS);
console.log('Hora:', h1);
if (h1 === 'opened') {
  await page.waitForTimeout(1500);
  await page.evaluate((H) => { eval(H); const wc = document.querySelector('app-itinerario'); const opts = getAllSels(wc?.shadowRoot)[0]?.shadowRoot?.querySelectorAll('.option') || []; for (const o of opts) { if (o.textContent?.trim().startsWith('10:00')) { o.click(); return; } } opts[10]?.click(); }, HELPERS);
}
await page.waitForTimeout(2500);

// Step 4: Return date
console.log('── Return date ──');
const d2 = await page.evaluate((H) => { eval(H); const wc = document.querySelector('app-itinerario'); const cals = getAllCals(wc?.shadowRoot); if (cals.length < 2) return 'only ' + cals.length; return clickCal(cals[1], 29); }, HELPERS);
console.log('Return date:', d2);
await page.waitForTimeout(2500);

// Step 5: Return hora
console.log('── Return hora ──');
let h2 = await page.evaluate((H) => { eval(H); const wc = document.querySelector('app-itinerario'); const sels = getAllSels(wc?.shadowRoot); if (sels.length < 2) return 'only ' + sels.length; return clickHora(sels[1], '10:00'); }, HELPERS);
console.log('Return hora:', h2);
if (h2 === 'opened') {
  await page.waitForTimeout(1500);
  await page.evaluate((H) => { eval(H); const wc = document.querySelector('app-itinerario'); const opts = getAllSels(wc?.shadowRoot)[1]?.shadowRoot?.querySelectorAll('.option') || []; for (const o of opts) { if (o.textContent?.trim().startsWith('10:00')) { o.click(); return; } } opts[10]?.click(); }, HELPERS);
}
await page.waitForTimeout(2000);

// Step 6: Form validation check
console.log('── Confirm ──');
const formOk = await page.evaluate(() => {
  const wc = document.querySelector('app-itinerario');
  const form = wc?.shadowRoot?.querySelector('form');
  return { formClass: form?.className };
});
console.log('Form:', formOk.formClass);

// Set formSubmitted flag then click
formSubmitted = true;
console.log('Clicking Buscar...');

// Try multiple click approaches
const clickResult = await page.evaluate(() => {
  function clickFirst(root) {
    for (const el of root.querySelectorAll('button')) {
      if (!el.disabled && el.offsetParent !== null) {
        console.log('[eval] Clicking button:', el.textContent?.trim().slice(0,20), el.className);
        el.click();
        return el.textContent?.trim().slice(0, 40);
      }
    }
    for (const el of root.querySelectorAll('*')) { if (el.shadowRoot) { const r = clickFirst(el.shadowRoot); if (r) return r; } }
    return null;
  }
  const wc = document.querySelector('app-itinerario');
  return wc?.shadowRoot ? clickFirst(wc.shadowRoot) : 'no wc shadow';
});
console.log('Clicked:', clickResult);

// Also try via Playwright locator
try {
  const buscarBtn = page.locator('app-itinerario').locator('button').filter({ hasText: 'Buscar' });
  const count = await buscarBtn.count();
  console.log('Playwright Buscar count:', count);
  if (count > 0) {
    await buscarBtn.first().click({ force: true });
    console.log('Playwright Buscar clicked');
  }
} catch(e) { console.log('Playwright btn err:', e.message.slice(0, 80)); }

// Wait and watch
console.log('\nWaiting up to 30s, monitoring requests...');
for (let i = 0; i < 30; i++) {
  await page.waitForTimeout(1000);
  const bffCount = allReqs.filter(r => r.type === 'bff' || r.type === 'bff_res').length;
  const currentUrl = page.url();
  if (i === 4) console.log('  5s: URL=', currentUrl, '| BFF calls=', bffCount);
  if (i === 14) console.log('  15s: URL=', currentUrl, '| BFF calls=', bffCount);
  if (allReqs.some(r => r.url?.includes('cotacao') || r.url?.includes('grupo') || r.url?.includes('veiculo'))) {
    console.log('  cotacao/vehicle BFF found at', i+1, 's!'); break;
  }
}

console.log('\nFinal URL:', page.url());
console.log('All BFF:', allReqs.filter(r => r.type === 'bff' || r.type === 'bff_res').map(r => `${r.method || r.status} ${r.url?.slice(0, 120)}`).join('\n'));
console.log('Other requests after submit:', allReqs.filter(r => r.type === 'other').slice(0, 20).map(r => r.url).join('\n'));
await browser.close();
