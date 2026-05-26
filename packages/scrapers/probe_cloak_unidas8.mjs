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
  }
});
page.on('response', async res => {
  const url = res.url();
  if (/apisiterac\.unidas/i.test(url) && !/cms\/(navigation|location-terms|pacotes|popups|feature|store-popups)/i.test(url)) {
    const body = await res.text().catch(() => '');
    apiCalls.push({ status: res.status(), url, body: body.slice(0, 8000) });
    console.log('[RES]', res.status(), url.slice(0, 200));
    if (body.length > 2) console.log('  body:', body.slice(0, 300));
  }
});
page.on('framenavigated', frame => {
  if (frame === page.mainFrame()) console.log('[NAV]', frame.url().slice(0, 120));
});

await page.goto('https://www.unidas.com.br/reserve-um-carro', { waitUntil: 'domcontentloaded', timeout: 30000 });
await page.waitForTimeout(5000);

// ── Step 1: Store selection with proper timing ─────────────────────────────
await page.evaluate(() => {
  const input = document.querySelector('input[placeholder="Loja de retirada"]');
  if (input) { input.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); input.focus(); input.click(); }
});
await page.waitForTimeout(300);
await page.keyboard.type('São Paulo', { delay: 80 });

// Wait for stores API response (confirms suggestions are ready)
await page.waitForResponse(res => res.url().includes('stores/details') && res.status() === 200, { timeout: 10000 }).catch(() => {});
await page.waitForTimeout(1500); // extra wait for Angular rendering

const storeClick = await page.evaluate(() => {
  const lis = Array.from(document.querySelectorAll('li.desktop.quick-withdrawal'));
  console.log('[eval] LI count:', lis.length);
  const airport = lis.find(li => /aeroporto|airport|CGH|GRU/i.test(li.textContent || '') && window.getComputedStyle(li).display !== 'none')
    || lis.find(li => window.getComputedStyle(li).display !== 'none');
  if (!airport) return 'not found, count=' + lis.length;
  airport.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
  airport.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  return 'clicked: ' + airport.textContent?.trim().slice(0, 60);
});
console.log('\n[STORE]', storeClick);
await page.waitForTimeout(2000);

const storeState = await page.evaluate(() => {
  const inp = document.querySelector('input[placeholder="Loja de retirada"]');
  return { value: inp?.value, class: String(inp?.className || '') };
});
console.log('[STORE_STATE]', JSON.stringify(storeState));

// ── Step 2: Click pickup date (JS click bypasses Angular disabled) ─────────
await page.evaluate(() => {
  const inputs = Array.from(document.querySelectorAll('input[type="text"]'));
  const d = inputs.find(i => i.placeholder === 'Data de retirada');
  if (d) { d.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); d.focus(); d.click(); }
});
await page.waitForTimeout(1500);

// Navigate calendar to June 2026
const calInfo = await page.evaluate(() => {
  const period = document.querySelector('button.mat-calendar-period-button')?.textContent?.trim() || '';
  const nextBtn = document.querySelector('button.mat-calendar-next-button');
  const isJune = /junho|june|jun|\b6\b.*2026/i.test(period);
  if (!isJune && nextBtn) { nextBtn.click(); return 'navigated from ' + period; }
  return 'already june or: ' + period;
});
console.log('[CAL]', calInfo);
await page.waitForTimeout(800);

// Click day 15
const day15 = await page.evaluate(() => {
  const allCells = Array.from(document.querySelectorAll('td.mat-calendar-body-cell, .mat-calendar-body-cell'));
  for (const cell of allCells) {
    const label = cell.getAttribute('aria-label') || '';
    const btn = cell.querySelector('.mat-calendar-body-cell-content') || cell;
    if (/\b15\b/.test(label) && btn) { btn.click(); return 'day15: ' + label; }
  }
  // Fallback: text-based
  const btns = Array.from(document.querySelectorAll('.mat-calendar-body-cell-content'));
  const b15 = btns.find(b => b.textContent?.trim() === '15');
  if (b15) { b15.click(); return 'day15 by text'; }
  return 'not found, cells=' + allCells.length + ', btns=' + btns.length;
});
console.log('[DAY15]', day15);
await page.waitForTimeout(2000);

// ── Step 3: Handle hora de retirada ───────────────────────────────────────
const state3 = await page.evaluate(() => {
  return Array.from(document.querySelectorAll('input[type="text"]')).map(i => ({
    placeholder: i.placeholder, value: i.value?.slice(0, 60), class: String(i.className || '').slice(0, 60),
  })).slice(0, 8);
});
console.log('[STATE3]', JSON.stringify(state3));

const horaEnabled = !state3.find(i => i.placeholder === 'Hora de retirada')?.class.includes('disabled');
console.log('[HORA_ENABLED]', horaEnabled);

if (horaEnabled) {
  // Click hora input
  await page.evaluate(() => {
    const inputs = Array.from(document.querySelectorAll('input[type="text"]'));
    const h = inputs.find(i => i.placeholder === 'Hora de retirada');
    if (h) { h.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); h.focus(); h.click(); }
  });
  await page.waitForTimeout(1500);

  // Dump the hora group HTML structure
  const horaHtml = await page.evaluate(() => {
    // Find date-hour-group that contains hora de retirada
    const groups = Array.from(document.querySelectorAll('[class*="date-hour-group"]'));
    const horaGroup = groups.find(g => g.querySelector('input[placeholder="Hora de retirada"]'));
    return horaGroup ? horaGroup.outerHTML.slice(0, 2000) : 'not found, groups=' + groups.length;
  });
  console.log('[HORA_HTML]', horaHtml);

  // Also check CDK overlay for time options
  const overlayHtml = await page.evaluate(() => {
    const overlay = document.querySelector('.cdk-overlay-container');
    if (!overlay) return 'no overlay';
    const html = overlay.innerHTML;
    // Only return parts with times
    const timeMatch = html.match(/\d{2}:\d{2}/g);
    if (timeMatch) return 'has times: ' + timeMatch.slice(0, 10).join(', ') + ' | overlay size: ' + html.length;
    return 'overlay no times, size=' + html.length + ', preview=' + html.slice(0, 300);
  });
  console.log('[OVERLAY]', overlayHtml);

  // Try clicking by various strategies
  const horaClicked = await page.evaluate(() => {
    // Strategy 1: Look for list items with time pattern anywhere
    const timeLis = Array.from(document.querySelectorAll('*')).filter(el => {
      const t = el.textContent?.trim() || '';
      return /^\d{2}:\d{2}$/.test(t) && window.getComputedStyle(el).display !== 'none' && el.children.length === 0;
    });
    if (timeLis.length > 0) {
      const ten = timeLis.find(li => li.textContent?.trim() === '10:00') || timeLis[0];
      ten.click();
      return 'strategy1: ' + ten.textContent?.trim() + ' tag=' + ten.tagName;
    }
    // Strategy 2: select element
    const selects = Array.from(document.querySelectorAll('select'));
    for (const sel of selects) {
      if (sel.closest('[class*="hour"], [class*="hora"]')) {
        const opt = Array.from(sel.options).find(o => o.value.includes('10:00'));
        if (opt) { sel.value = opt.value; sel.dispatchEvent(new Event('change', { bubbles: true })); return 'select: ' + opt.value; }
        sel.selectedIndex = 4; sel.dispatchEvent(new Event('change', { bubbles: true })); return 'select idx 4: ' + sel.value;
      }
    }
    // Strategy 3: ArrowDown in input
    const inp = document.querySelector('input[placeholder="Hora de retirada"]');
    if (inp) { inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })); return 'arrowdown on hora'; }
    return 'no hora option found';
  });
  console.log('[HORA_CLICKED]', horaClicked);
  await page.waitForTimeout(1500);

  // Dump hora HTML AFTER click to see if dropdown appeared
  const horaHtmlAfter = await page.evaluate(() => {
    const groups = Array.from(document.querySelectorAll('[class*="date-hour-group"]'));
    const horaGroup = groups.find(g => g.querySelector('input[placeholder="Hora de retirada"]'));
    return horaGroup ? horaGroup.outerHTML.slice(0, 2000) : 'not found';
  });
  console.log('[HORA_HTML_AFTER]', horaHtmlAfter);
}

console.log('\n=== API calls ===');
apiCalls.forEach(c => {
  console.log(`[${c.status}]`, c.url?.slice(0, 200));
  if (c.body?.length > 2) console.log('  body:', c.body.slice(0, 300));
});

await browser.close();
