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
    if (body.length > 2) console.log('  body:', body.slice(0, 600));
  }
});
page.on('framenavigated', frame => {
  if (frame === page.mainFrame()) console.log('[NAV]', frame.url().slice(0, 120));
});

// Helper: click hora container to open dropdown, then click desired time
async function clickHora(placeholder, timeId) {
  // Click parent container to open dropdown
  await page.evaluate((ph) => {
    const inp = Array.from(document.querySelectorAll('input[type="text"]')).find(i => i.placeholder === ph);
    const container = inp?.closest('.input-container, [class*="input-container"]');
    if (container) {
      container.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
      container.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    }
  }, placeholder);
  await page.waitForTimeout(1000);

  // Verify dropdown is open and click time
  const clicked = await page.evaluate(({ ph, tid }) => {
    const inp = Array.from(document.querySelectorAll('input[type="text"]')).find(i => i.placeholder === ph);
    const group = inp?.closest('[class*="date-hour-group"]');
    if (!group) return 'no group';
    const list = group.querySelector('.hours-list, app-hours-list');
    if (!list || list.innerHTML.includes('<!---->')) return 'list not open: ' + list?.innerHTML?.slice(0, 50);
    // Click target time or fallback
    const target = list.querySelector(`[id="${tid}"], [data-qa="time-list"][id="${tid}"]`);
    if (target) { target.click(); return 'clicked: ' + tid; }
    // Fallback: ~10th item (around 10:00)
    const items = list.querySelectorAll('[data-qa="time-list"]');
    const item = Array.from(items).find(li => li.id === tid) || items[8] || items[0];
    if (item) { item.click(); return 'clicked fallback: ' + item.id; }
    return 'time not found, items=' + items.length;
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

  // Navigate months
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
    return 'not found day=' + d;
  }, day);
  return clicked;
}

// ── MAIN FLOW ──────────────────────────────────────────────────────────────

await page.goto('https://www.unidas.com.br/reserve-um-carro', { waitUntil: 'domcontentloaded', timeout: 30000 });
await page.waitForTimeout(5000);

// 1. Store selection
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
const storeVal = await page.evaluate(() => document.querySelector('input[placeholder="Loja de retirada"]')?.value);
console.log('[STORE]', storeVal?.slice(0, 50));

// 2. Pickup date (today is May 20 2026, target: June 15 → 1 month forward)
const d1 = await pickDate('Data de retirada', 15, 1);
console.log('[DATE_PICKUP]', d1);
await page.waitForTimeout(2000);

// 3. Pickup hora (10:00 → id "10:00")
const h1 = await clickHora('Hora de retirada', '10:00');
console.log('[HORA_PICKUP]', h1);
await page.waitForTimeout(2000);

// Check state
const state3 = await page.evaluate(() => {
  return Array.from(document.querySelectorAll('input[type="text"]')).map(i => ({
    p: i.placeholder, v: i.value?.slice(0, 40), c: String(i.className || '').slice(0, 50),
  })).slice(0, 8);
});
console.log('[STATE3]', JSON.stringify(state3));

// 4. Return date (June 20 → still same month, no navigation needed)
const d2 = await pickDate('Data de devolução', 20, 0);
console.log('[DATE_RETURN]', d2);
await page.waitForTimeout(2000);

// 5. Return hora
const h2 = await clickHora('Hora de devolução', '10:00');
console.log('[HORA_RETURN]', h2);
await page.waitForTimeout(2000);

// 6. Final state
const finalState = await page.evaluate(() => {
  return Array.from(document.querySelectorAll('input[type="text"]')).map(i => ({
    p: i.placeholder, v: i.value?.slice(0, 60), c: String(i.className || '').slice(0, 60),
  })).slice(0, 8);
});
console.log('[FINAL_STATE]', JSON.stringify(finalState));

// 7. Submit
const buttons = await page.evaluate(() => {
  return Array.from(document.querySelectorAll('button')).map(b => ({
    text: b.textContent?.trim().slice(0, 30), class: String(b.className || '').slice(0, 40), disabled: b.disabled,
  })).filter(b => b.text && window.getComputedStyle(b).display !== 'none').slice(0, 10);
});
console.log('[BUTTONS]', JSON.stringify(buttons));

const submitted = await page.evaluate(() => {
  const btns = Array.from(document.querySelectorAll('button'));
  // "Buscar" or "Validar" (enabled)
  const submit = btns.find(b => !b.disabled && /buscar|pesquisar|ver veículos|ver grupos/i.test(b.textContent || ''));
  if (submit) { submit.click(); return 'buscar: ' + submit.textContent?.trim(); }
  const validar = btns.find(b => !b.disabled && /validar/i.test(String(b.className || '') + b.textContent));
  if (validar) { validar.click(); return 'validar: ' + validar.textContent?.trim(); }
  // Log what buttons exist
  return 'no submit. btns: ' + btns.filter(b => !b.disabled).map(b => b.textContent?.trim().slice(0, 15) + '|' + b.className?.slice(0, 20)).filter(Boolean).join(', ');
});
console.log('[SUBMIT]', submitted);

// Wait for navigation
await page.waitForTimeout(12000);
const finalUrl = page.url();
console.log('[URL_AFTER]', finalUrl);

// 8. Scrape vehicles
const vehiclesData = await page.evaluate(() => {
  const h1s = Array.from(document.querySelectorAll('h1,h2')).map(h => h.textContent?.trim().slice(0, 80)).filter(Boolean);
  const selectors = [
    'app-group-car', 'app-car-group', '[class*="grupo-carro"]', '[class*="group-car"]',
    '[data-qa="car-card"], [data-qa="vehicle-card"]',
    '[class*="card-car"], [class*="car-card"]',
    '.card[class*="car"]',
    'article',
  ];
  for (const sel of selectors) {
    const els = document.querySelectorAll(sel);
    if (els.length > 0) {
      return { sel, count: els.length, samples: Array.from(els).slice(0, 3).map(e => e.textContent?.trim().slice(0, 150)) };
    }
  }
  return { sel: 'none', h1s, body: document.body.innerText?.slice(0, 500) };
});
console.log('[VEHICLES]', JSON.stringify(vehiclesData));

console.log('\n=== API calls ===');
apiCalls.forEach(c => {
  console.log(`[${c.status}]`, c.url?.slice(0, 200));
  if (c.body?.length > 2) console.log('  body:', c.body.slice(0, 600));
});

await browser.close();
