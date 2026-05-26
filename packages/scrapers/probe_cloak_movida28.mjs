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
    bffCalls.push({ phase: 'REQ', method: req.method(), url, body: req.postData()?.slice(0, 300) });
    console.log('[BFF REQ]', req.method(), url.slice(0, 120));
  }
});
page.on('response', async res => {
  const url = res.url();
  if (/movidacloud|bff-b2c/i.test(url)) {
    const ct = res.headers()['content-type'] || '';
    const json = ct.includes('json') ? await res.json().catch(() => null) : null;
    const body = json ? JSON.stringify(json) : '';
    bffCalls.push({ phase: 'RES', status: res.status(), url, body });
    console.log('[BFF RES]', res.status(), url.slice(0, 120));
    if (body) console.log('  body preview:', body.slice(0, 300));
  }
});

await page.goto('https://www.movida.com.br/reserva/itinerario-escolher/', {
  waitUntil: 'domcontentloaded', timeout: 30000
});
await page.waitForTimeout(5000);

const app = page.locator('app-itinerario');

// Step 1: Store
await app.locator('input[name="loja1"]').fill('Guarulhos');
await page.waitForTimeout(2500);
const sug = app.locator('[class*="ng-box"] li');
const sugN = await sug.count();
for (let i = 0; i < sugN; i++) {
  const t = await sug.nth(i).textContent();
  if (t && /aeroporto/i.test(t)) { await sug.nth(i).click(); break; }
  if (i === sugN - 1) { await sug.first().click(); }
}
for (let i = 0; i < 10; i++) { await page.waitForTimeout(500); if (bffCalls.some(c => c.url.includes('lojas/listar'))) break; }
console.log('Store confirmed:', bffCalls.some(c => c.url.includes('lojas/listar')));
await page.waitForTimeout(2000);

// Step 2: Click pickup date
await page.evaluate(() => {
  function fd(root, s) { const el = root.querySelector(s); if (el) return el; for (const c of root.querySelectorAll('*')) { if (c.shadowRoot) { const r = fd(c.shadowRoot, s); if (r) return r; } } return null; }
  const wc = document.querySelector('app-itinerario');
  const cal = fd(wc?.shadowRoot, 'app-calendar');
  if (cal?.shadowRoot) { const inp = cal.shadowRoot.querySelector('input'); if (inp) { inp.focus(); inp.click(); } }
});
await page.waitForTimeout(500);
try { await app.locator('[name="data_retirada"]').first().click({ force: true }); } catch(e) {}
await page.waitForTimeout(500);

await page.evaluate(() => {
  function fd(root, s) { const el = root.querySelector(s); if (el) return el; for (const c of root.querySelectorAll('*')) { if (c.shadowRoot) { const r = fd(c.shadowRoot, s); if (r) return r; } } return null; }
  const wc = document.querySelector('app-itinerario');
  const cal = fd(wc?.shadowRoot, 'app-calendar');
  if (!cal?.shadowRoot) return;
  const days = Array.from(cal.shadowRoot.querySelectorAll('.day')).filter(d => !d.classList.contains('other-month') && !d.classList.contains('disabled') && d.textContent?.trim().match(/^\d+$/));
  for (const d of days) { if (d.textContent?.trim() === '27') { d.click(); return; } }
  if (days.length > 0) days[5]?.click();
});
console.log('Date clicked');
await page.waitForTimeout(3000); // Wait longer for Angular to process

// Step 3: Dump FULL hora shadow HTML
const horaShadowFull = await page.evaluate(() => {
  const wc = document.querySelector('app-itinerario');
  const horaComp = wc?.shadowRoot?.querySelector('app-custom-select');
  if (!horaComp?.shadowRoot) return 'no shadow';
  return horaComp.shadowRoot.innerHTML;
});
writeFileSync('/tmp/movida_hora_shadow.html', horaShadowFull);
console.log('\nhora shadow size:', horaShadowFull.length);
// Print non-CSS part
const noCSS = horaShadowFull.replace(/<style[^>]*>[\s\S]*?<\/style>/g, '[CSS REMOVED]');
console.log('hora shadow (no CSS):', noCSS.slice(0, 2000));

// Step 4: Open dropdown and check again
console.log('\n--- Open dropdown ---');
await page.evaluate(() => {
  const wc = document.querySelector('app-itinerario');
  const horaComp = wc?.shadowRoot?.querySelector('app-custom-select');
  if (horaComp?.shadowRoot) {
    const cont = horaComp.shadowRoot.querySelector('.custom-select-container');
    console.log('container found:', !!cont);
    if (cont) cont.click();
  }
});
await page.waitForTimeout(1500); // Wait for ngFor to render

const horaShadowAfterOpen = await page.evaluate(() => {
  const wc = document.querySelector('app-itinerario');
  const horaComp = wc?.shadowRoot?.querySelector('app-custom-select');
  if (!horaComp?.shadowRoot) return 'no shadow';
  return horaComp.shadowRoot.innerHTML;
});
const noCSS2 = horaShadowAfterOpen.replace(/<style[^>]*>[\s\S]*?<\/style>/g, '[CSS]');
console.log('hora shadow after open (no CSS):', noCSS2.slice(0, 2000));

// Step 5: Check Angular @Input binding on app-custom-select
const angularInputs = await page.evaluate(() => {
  const wc = document.querySelector('app-itinerario');
  const horaComp = wc?.shadowRoot?.querySelector('app-custom-select');
  if (!horaComp) return null;
  // Try to get Angular component instance
  const keys = Object.keys(horaComp).filter(k => k.startsWith('__ng'));
  const ctx = horaComp.__ngContext__;
  let instance = null;
  if (ctx) {
    for (let i = 0; i < 30; i++) {
      if (ctx[i] && typeof ctx[i] === 'object' && ('options' in ctx[i] || 'hours' in ctx[i] || 'value' in ctx[i])) {
        instance = { idx: i, keys: Object.keys(ctx[i]).slice(0, 20), options: ctx[i].options?.slice(0, 5), hours: ctx[i].hours?.slice(0, 5) };
        break;
      }
    }
  }
  // Try all ng context items
  const ctxItems = ctx ? Array.from({length: 30}, (_, i) => {
    const item = ctx[i];
    if (item && typeof item === 'object' && !Array.isArray(item) && !(item instanceof Node)) {
      return { idx: i, keys: Object.keys(item).slice(0, 10) };
    }
    return null;
  }).filter(Boolean) : [];

  return {
    ngKeys: keys.slice(0, 10),
    hasCtx: !!ctx,
    ctxItems: ctxItems.slice(0, 10),
    componentProps: instance,
  };
});
console.log('\nAngular @Input analysis:', JSON.stringify(angularInputs, null, 2));

// Step 6: Try dispatching a custom event to populate options
await page.evaluate(() => {
  const wc = document.querySelector('app-itinerario');
  const horaComp = wc?.shadowRoot?.querySelector('app-custom-select');
  if (!horaComp) return;
  // Check if it has Angular component
  const ng = window.ng;
  if (ng && ng.getComponent) {
    const comp = ng.getComponent(horaComp);
    console.log('ng.getComponent:', comp);
  }
  // Try setting options attribute
  horaComp.setAttribute('options', JSON.stringify(['10:00', '11:00', '12:00']));
});
await page.waitForTimeout(500);

const horaShadowFinal = await page.evaluate(() => {
  const wc = document.querySelector('app-itinerario');
  const h = wc?.shadowRoot?.querySelector('app-custom-select');
  return h?.shadowRoot?.innerHTML?.replace(/<style[^>]*>[\s\S]*?<\/style>/g, '[CSS]');
});
console.log('\nhora shadow after setAttribute:', horaShadowFinal?.slice(0, 500));

console.log('\n=== BFF:', bffCalls.length);
bffCalls.forEach(c => console.log(`[${c.phase}]`, c.status || c.method, c.url.slice(0, 100)));
await browser.close();
