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
    apiCalls.push({ status: res.status(), url, body: body.slice(0, 12000) });
    console.log('[RES]', res.status(), url.slice(0, 200));
    if (body.length > 2) console.log('  body:', body.slice(0, 500));
  }
});
page.on('framenavigated', frame => {
  if (frame === page.mainFrame()) console.log('[NAV]', frame.url().slice(0, 120));
});

// Helper: click hora container → wait → click time
async function clickHora(placeholder, timeId) {
  await page.evaluate((ph) => {
    const inp = Array.from(document.querySelectorAll('input[type="text"]')).find(i => i.placeholder === ph);
    const container = inp?.closest('.input-container, [class*="input-container"]');
    if (container) {
      container.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
      container.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    }
  }, placeholder);
  await page.waitForTimeout(1200);

  const clicked = await page.evaluate(({ ph, tid }) => {
    const inp = Array.from(document.querySelectorAll('input[type="text"]')).find(i => i.placeholder === ph);
    const group = inp?.closest('[class*="date-hour-group"]');
    if (!group) return 'no group';
    // Check for time items directly (ng-scrollbar wraps app-hours-list but items are there)
    const items = group.querySelectorAll('[data-qa="time-list"]');
    if (!items.length) return 'no time items found';
    const target = Array.from(items).find(li => li.id === tid) || items[8] || items[0];
    if (target) { target.click(); return 'clicked: ' + target.id; }
    return 'no target found, items=' + items.length;
  }, { ph: placeholder, tid: timeId });
  return clicked;
}

// Helper: pick date in mat-datepicker
async function pickDate(placeholder, day, monthsForward) {
  await page.evaluate((ph) => {
    const d = Array.from(document.querySelectorAll('input[type="text"]')).find(i => i.placeholder === ph);
    if (d) { d.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); d.focus(); d.click(); }
  }, placeholder);
  await page.waitForTimeout(1500);

  for (let i = 0; i < monthsForward; i++) {
    await page.evaluate(() => document.querySelector('button.mat-calendar-next-button')?.click());
    await page.waitForTimeout(800);
  }

  const clicked = await page.evaluate((d) => {
    const cells = Array.from(document.querySelectorAll('td.mat-calendar-body-cell'));
    for (const cell of cells) {
      if (new RegExp(`\\b${d}\\b`).test(cell.getAttribute('aria-label') || '')) {
        (cell.querySelector('.mat-calendar-body-cell-content') || cell).click();
        return 'picked: ' + cell.getAttribute('aria-label');
      }
    }
    const btns = Array.from(document.querySelectorAll('.mat-calendar-body-cell-content'));
    const btn = btns.find(b => b.textContent?.trim() === String(d));
    if (btn) { btn.click(); return 'picked by text: ' + d; }
    return 'not found day=' + d + ', cells=' + cells.length;
  }, day);
  return clicked;
}

// ── MAIN FLOW ──────────────────────────────────────────────────────────────

await page.goto('https://www.unidas.com.br/reserve-um-carro', { waitUntil: 'domcontentloaded', timeout: 30000 });
await page.waitForTimeout(5000);

// 1. Store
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

// 2. Pickup date (June 15 → 1 month forward from May)
console.log('[DATE_PICKUP]', await pickDate('Data de retirada', 15, 1));
await page.waitForTimeout(1500);

// 3. Pickup hora
console.log('[HORA_PICKUP]', await clickHora('Hora de retirada', '10:00'));
await page.waitForTimeout(1500);

// 4. Return date (still in June → 0 forward, calendar starts from where it left off)
console.log('[DATE_RETURN]', await pickDate('Data de devolução', 20, 0));
await page.waitForTimeout(1500);

// 5. Return hora
console.log('[HORA_RETURN]', await clickHora('Hora de devolução', '10:00'));
await page.waitForTimeout(1500);

// 6. State check
const finalState = await page.evaluate(() => {
  return Array.from(document.querySelectorAll('input[type="text"]')).map(i => ({
    p: i.placeholder, v: i.value?.slice(0, 50), c: String(i.className || '').slice(0, 60),
  })).slice(0, 8);
}).catch(() => []);
console.log('[FINAL_STATE]', JSON.stringify(finalState));

// 7. Submit
const buttons = await page.evaluate(() => {
  return Array.from(document.querySelectorAll('button')).map(b => {
    try { return { text: b.textContent?.trim().slice(0, 30), cls: String(b.className || '').slice(0, 40), disabled: b.disabled }; }
    catch { return null; }
  }).filter(Boolean).filter(b => b.text);
}).catch(() => []);
console.log('[BUTTONS]', JSON.stringify(buttons.slice(0, 8)));

const submitted = await page.evaluate(() => {
  const btns = Array.from(document.querySelectorAll('button'));
  const submit = btns.find(b => !b.disabled && /buscar|pesquisar|ver veículos|ver grupos/i.test(b.textContent || ''));
  if (submit) { submit.click(); return 'buscar: ' + submit.textContent?.trim(); }
  const validar = btns.find(b => !b.disabled && /validar/i.test(b.textContent || ''));
  if (validar) { validar.click(); return 'validar: ' + validar.textContent?.trim(); }
  return 'no submit. enabled: ' + btns.filter(b => !b.disabled).map(b => b.textContent?.trim().slice(0, 15)).filter(Boolean).join(' | ');
}).catch(e => 'error: ' + e.message);
console.log('[SUBMIT]', submitted);

// Wait for results
try {
  await page.waitForURL(url => !url.includes('/404') && url.includes('reserve-um-carro'), { timeout: 15000 });
} catch {}
await page.waitForTimeout(10000);
console.log('[URL_AFTER]', page.url());

// 8. Scrape
const vehiclesData = await page.evaluate(() => {
  const h1s = Array.from(document.querySelectorAll('h1,h2')).map(h => h.textContent?.trim().slice(0, 80)).filter(Boolean);
  const selectors = [
    'app-group-car', 'app-car-group', '[class*="grupo"], [class*="group-car"]',
    '[class*="card-car"], [class*="car-card"]', '[data-qa="car-card"]',
  ];
  for (const sel of selectors) {
    const els = document.querySelectorAll(sel);
    if (els.length > 0) return { sel, count: els.length, samples: Array.from(els).slice(0, 3).map(e => e.textContent?.trim().slice(0, 120)) };
  }
  return { sel: 'none', h1s, body: document.body.innerText?.slice(0, 500) };
}).catch(e => ({ error: e.message }));
console.log('[VEHICLES]', JSON.stringify(vehiclesData));

console.log('\n=== API calls ===');
apiCalls.forEach(c => {
  console.log(`[${c.status}]`, c.url?.slice(0, 200));
  if (c.body?.length > 2) console.log('  body:', c.body.slice(0, 800));
});

await browser.close();
