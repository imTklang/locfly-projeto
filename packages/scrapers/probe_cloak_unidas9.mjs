import { launch } from 'cloakbrowser';

const browser = await launch({
  headless: true, locale: 'pt-BR', timezone: 'America/Sao_Paulo',
  humanize: true, args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
});
const context = await browser.newContext({ locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', viewport: { width: 1366, height: 768 } });
const page = await context.newPage();

const apiCalls = [];
page.on('request', req => {
  const url = req.url();
  if (/apisiterac\.unidas/i.test(url) && !/cms\/(navigation|location-terms|pacotes|popups|feature|store-popups)/i.test(url)) {
    console.log('[REQ]', req.method(), url.slice(0, 200));
    const auth = req.headers()['authorization'];
    if (auth) console.log('  AUTH:', auth.slice(0, 80));
  }
});
page.on('response', async res => {
  const url = res.url();
  if (/apisiterac\.unidas/i.test(url) && !/cms\/(navigation|location-terms|pacotes|popups|feature|store-popups)/i.test(url)) {
    const body = await res.text().catch(() => '');
    apiCalls.push({ status: res.status(), url, body: body.slice(0, 10000) });
    console.log('[RES]', res.status(), url.slice(0, 200));
    if (body.length > 2) console.log('  body:', body.slice(0, 400));
  }
});
page.on('framenavigated', frame => {
  if (frame === page.mainFrame()) console.log('[NAV]', frame.url().slice(0, 120));
});

await page.goto('https://www.unidas.com.br/reserve-um-carro', { waitUntil: 'domcontentloaded', timeout: 30000 });
await page.waitForTimeout(5000);

// Store selection
await page.evaluate(() => {
  const inp = document.querySelector('input[placeholder="Loja de retirada"]');
  if (inp) { inp.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); inp.focus(); inp.click(); }
});
await page.waitForTimeout(300);
await page.keyboard.type('São Paulo', { delay: 80 });
await page.waitForResponse(res => res.url().includes('stores/details') && res.status() === 200, { timeout: 10000 }).catch(() => {});
await page.waitForTimeout(1500);

await page.evaluate(() => {
  const lis = Array.from(document.querySelectorAll('li.desktop.quick-withdrawal'));
  const airport = lis.find(li => /aeroporto|CGH/i.test(li.textContent || '') && window.getComputedStyle(li).display !== 'none') || lis[0];
  if (airport) { airport.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); airport.click(); }
});
await page.waitForTimeout(2000);
console.log('[STORE]', (await page.evaluate(() => document.querySelector('input[placeholder="Loja de retirada"]')?.value))?.slice(0, 50));

// Date picker
await page.evaluate(() => {
  const d = Array.from(document.querySelectorAll('input[type="text"]')).find(i => i.placeholder === 'Data de retirada');
  if (d) { d.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); d.focus(); d.click(); }
});
await page.waitForTimeout(1500);

// Navigate to June
const period = await page.evaluate(() => document.querySelector('button.mat-calendar-period-button')?.textContent?.trim());
if (!/junho|jun|\b6\b/i.test(period || '')) {
  await page.evaluate(() => document.querySelector('button.mat-calendar-next-button')?.click());
  await page.waitForTimeout(800);
}
await page.evaluate(() => {
  const cells = Array.from(document.querySelectorAll('td.mat-calendar-body-cell'));
  for (const cell of cells) {
    if (/\b15\b/.test(cell.getAttribute('aria-label') || '')) {
      (cell.querySelector('.mat-calendar-body-cell-content') || cell).click();
      return;
    }
  }
  const btn15 = Array.from(document.querySelectorAll('.mat-calendar-body-cell-content')).find(b => b.textContent?.trim() === '15');
  if (btn15) btn15.click();
});
await page.waitForTimeout(2000);
console.log('[DATE]', await page.evaluate(() => Array.from(document.querySelectorAll('input[type="text"]')).find(i => i.placeholder === 'Data de retirada')?.value));

// Hora de retirada — try multiple click strategies
console.log('\n── Hora de retirada ──');
const horaInput = await page.evaluate(() => {
  const inp = Array.from(document.querySelectorAll('input[type="text"]')).find(i => i.placeholder === 'Hora de retirada');
  return { class: String(inp?.className || ''), disabled: inp?.disabled };
});
console.log('[HORA_INPUT]', JSON.stringify(horaInput));

// Strategy A: click parent container (input-container)
await page.evaluate(() => {
  const inp = Array.from(document.querySelectorAll('input[type="text"]')).find(i => i.placeholder === 'Hora de retirada');
  const container = inp?.closest('.input-container, [class*="input-container"]');
  if (container) {
    container.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    container.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  }
  // Also click app-hours-list directly
  const appList = inp?.closest('[class*="date-hour-group"]')?.querySelector('app-hours-list');
  if (appList) {
    appList.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    appList.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  }
});
await page.waitForTimeout(1500);

// Check if app-hours-list has content
const appHoursHtml = await page.evaluate(() => {
  const el = document.querySelector('app-hours-list');
  return el?.innerHTML?.slice(0, 1000) || 'not found';
});
console.log('[APP_HOURS_HTML]', appHoursHtml);

// Try clicking via Playwright's built-in click (uses real coordinates)
const horaEl = await page.$('input[placeholder="Hora de retirada"]');
if (horaEl) {
  await horaEl.click({ force: true });
  await page.waitForTimeout(1000);
}

const appHoursAfter = await page.evaluate(() => {
  return document.querySelector('app-hours-list')?.innerHTML?.slice(0, 1000) || 'not found';
});
console.log('[APP_HOURS_AFTER_PLAYWRIGHT]', appHoursAfter);

// Try clicking the app-hours-list itself via Playwright
const appHoursEl = await page.$('app-hours-list');
if (appHoursEl) {
  await appHoursEl.click({ force: true });
  await page.waitForTimeout(1000);
}

const appHoursAfter2 = await page.evaluate(() => {
  return document.querySelector('app-hours-list')?.innerHTML?.slice(0, 1000) || 'not found';
});
console.log('[APP_HOURS_AFTER_APP_CLICK]', appHoursAfter2);

// Last resort: check Angular internals for the component
const angularDebug = await page.evaluate(() => {
  const el = document.querySelector('app-hours-list');
  if (!el) return 'not found';
  // Try to get Angular component ref
  const ngKey = Object.keys(el).find(k => k.startsWith('__ngContext') || k.startsWith('ng'));
  const parent = el.closest('[class*="date-hour-group"]');
  // Try dispatching a 'toggleOpen' event or similar custom event
  el.dispatchEvent(new CustomEvent('click', { bubbles: true, cancelable: true }));
  el.dispatchEvent(new CustomEvent('toggleOpen', { bubbles: true }));
  el.dispatchEvent(new CustomEvent('open', { bubbles: true }));
  return { ngKey, parentClass: parent?.className?.slice(0, 50), elChildren: el.childElementCount };
});
console.log('[ANGULAR_DEBUG]', JSON.stringify(angularDebug));
await page.waitForTimeout(1000);

const appHoursFinal = await page.evaluate(() => {
  return document.querySelector('app-hours-list')?.innerHTML?.slice(0, 2000) || 'not found';
});
console.log('[APP_HOURS_FINAL]', appHoursFinal);

// Also check if there's a time API call that gets triggered
console.log('\n=== API calls ===');
apiCalls.forEach(c => {
  console.log(`[${c.status}]`, c.url?.slice(0, 200));
  if (c.body?.length > 2) console.log('  body:', c.body.slice(0, 200));
});

await browser.close();
