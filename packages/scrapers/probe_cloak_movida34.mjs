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
    console.log('  body:', body.slice(0, 2000));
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

// ── Step 3: Pickup hora — already open, click directly ──
console.log('── Step 3: Pickup hora ──');
const h1 = await page.evaluate(() => {
  const wc = document.querySelector('app-itinerario');
  const horaComp = wc?.shadowRoot?.querySelector('app-custom-select');
  if (!horaComp?.shadowRoot) return 'no hora';
  const opts = horaComp.shadowRoot.querySelectorAll('.option');
  if (opts.length === 0) { horaComp.shadowRoot.querySelector('.custom-select-container')?.click(); return 'opened'; }
  for (const o of opts) { if (o.textContent?.trim().startsWith('10:00')) { o.click(); return 'clicked 10:00'; } }
  opts[10]?.click(); return 'clicked idx10';
});
console.log('Hora:', h1);
if (h1 === 'opened') {
  await page.waitForTimeout(1500);
  await page.evaluate(() => {
    const wc = document.querySelector('app-itinerario');
    const opts = wc?.shadowRoot?.querySelector('app-custom-select')?.shadowRoot?.querySelectorAll('.option') || [];
    for (const o of opts) { if (o.textContent?.trim().startsWith('10:00')) { o.click(); return; } }
    opts[10]?.click();
  });
}
await page.waitForTimeout(2500);

// ── Step 4: Inspect 2nd calendar BEFORE and AFTER opening ──
console.log('\n── Step 4: Return date calendar debug ──');

// First: check if cal2 has days BEFORE we open it (might auto-open like hora did)
const cal2StateBefore = await page.evaluate(() => {
  function getAllCals(root) { const r = []; r.push(...root.querySelectorAll('app-calendar')); for (const el of root.querySelectorAll('*')) { if (el.shadowRoot) r.push(...getAllCals(el.shadowRoot)); } return r; }
  const wc = document.querySelector('app-itinerario');
  const cals = getAllCals(wc?.shadowRoot);
  if (cals.length < 2) return { count: cals.length };
  const cal2 = cals[1];
  if (!cal2?.shadowRoot) return { count: cals.length, hasShadow: false };
  const allDays = cal2.shadowRoot.querySelectorAll('.day');
  const noCSS = cal2.shadowRoot.innerHTML.replace(/<style[^>]*>[\s\S]*?<\/style>/g, '');
  return {
    count: cals.length,
    dayCount: allDays.length,
    activeDays: Array.from(allDays).filter(d => !d.classList.contains('other-month') && !d.classList.contains('disabled')).map(d => d.textContent?.trim()).slice(0, 10),
    shadowLen: noCSS.length,
    shadowPreview: noCSS.slice(0, 600),
  };
});
console.log('Cal2 before open:', JSON.stringify(cal2StateBefore));

// Try clicking a day if already there
if (cal2StateBefore.dayCount > 0 && cal2StateBefore.activeDays?.length > 0) {
  console.log('Cal2 has days before open — clicking directly');
  const d2Direct = await page.evaluate(() => {
    function getAllCals(root) { const r = []; r.push(...root.querySelectorAll('app-calendar')); for (const el of root.querySelectorAll('*')) { if (el.shadowRoot) r.push(...getAllCals(el.shadowRoot)); } return r; }
    const wc = document.querySelector('app-itinerario');
    const cal2 = getAllCals(wc?.shadowRoot)[1];
    const days = Array.from(cal2.shadowRoot.querySelectorAll('.day')).filter(
      d => !d.classList.contains('other-month') && !d.classList.contains('disabled') && /^\d+$/.test(d.textContent?.trim())
    );
    const pick = days.find(d => parseInt(d.textContent?.trim()) >= 29) || days[days.length - 1];
    if (pick) { pick.click(); return 'clicked ' + pick.textContent?.trim(); }
    return 'no pick from ' + days.length + ' active days';
  });
  console.log('Cal2 direct click:', d2Direct);
} else {
  // Open it first
  console.log('Cal2 needs opening — trying multiple approaches...');

  // A: click the input inside cal2 shadow
  await page.evaluate(() => {
    function getAllCals(root) { const r = []; r.push(...root.querySelectorAll('app-calendar')); for (const el of root.querySelectorAll('*')) { if (el.shadowRoot) r.push(...getAllCals(el.shadowRoot)); } return r; }
    const wc = document.querySelector('app-itinerario');
    const cal2 = getAllCals(wc?.shadowRoot)[1];
    if (cal2?.shadowRoot) {
      const inp = cal2.shadowRoot.querySelector('input');
      console.log('[eval] cal2 input:', inp?.tagName, inp?.value);
      if (inp) { inp.focus(); inp.click(); }
    }
  });
  await page.waitForTimeout(800);

  // B: also try Playwright click on 2nd app-calendar
  try {
    await app.locator('app-calendar').nth(1).click({ force: true });
    console.log('Playwright cal2 click done');
  } catch(e) { console.log('Playwright cal2 err:', e.message.slice(0, 60)); }
  await page.waitForTimeout(800);

  const cal2StateAfter = await page.evaluate(() => {
    function getAllCals(root) { const r = []; r.push(...root.querySelectorAll('app-calendar')); for (const el of root.querySelectorAll('*')) { if (el.shadowRoot) r.push(...getAllCals(el.shadowRoot)); } return r; }
    const wc = document.querySelector('app-itinerario');
    const cals = getAllCals(wc?.shadowRoot);
    const cal2 = cals[1];
    if (!cal2?.shadowRoot) return { hasShadow: false };
    const allDays = cal2.shadowRoot.querySelectorAll('.day');
    const activeDays = Array.from(allDays).filter(d => !d.classList.contains('other-month') && !d.classList.contains('disabled'));
    const noCSS = cal2.shadowRoot.innerHTML.replace(/<style[^>]*>[\s\S]*?<\/style>/g, '');
    return {
      totalDays: allDays.length,
      activeDays: activeDays.map(d => d.textContent?.trim()).slice(0, 15),
      shadowPreview: noCSS.slice(0, 800),
    };
  });
  console.log('Cal2 after open:', JSON.stringify(cal2StateAfter));

  // Save full shadow for inspection
  const cal2Shadow = await page.evaluate(() => {
    function getAllCals(root) { const r = []; r.push(...root.querySelectorAll('app-calendar')); for (const el of root.querySelectorAll('*')) { if (el.shadowRoot) r.push(...getAllCals(el.shadowRoot)); } return r; }
    const wc = document.querySelector('app-itinerario');
    const cal2 = getAllCals(wc?.shadowRoot)[1];
    return cal2?.shadowRoot?.innerHTML?.replace(/<style[^>]*>[\s\S]*?<\/style>/g, '') || 'none';
  });
  writeFileSync('/tmp/movida_cal2.html', cal2Shadow);
  console.log('Cal2 shadow saved, length:', cal2Shadow.length);

  if (cal2StateAfter.activeDays?.length > 0) {
    const d2 = await page.evaluate(() => {
      function getAllCals(root) { const r = []; r.push(...root.querySelectorAll('app-calendar')); for (const el of root.querySelectorAll('*')) { if (el.shadowRoot) r.push(...getAllCals(el.shadowRoot)); } return r; }
      const wc = document.querySelector('app-itinerario');
      const cal2 = getAllCals(wc?.shadowRoot)[1];
      const days = Array.from(cal2.shadowRoot.querySelectorAll('.day')).filter(
        d => !d.classList.contains('other-month') && !d.classList.contains('disabled') && /^\d+$/.test(d.textContent?.trim())
      );
      const pick = days.find(d => parseInt(d.textContent?.trim()) >= 29) || days[days.length - 1];
      if (pick) { pick.click(); return 'clicked ' + pick.textContent?.trim(); }
      return 'no pick from ' + days.length;
    });
    console.log('Return date:', d2);
  } else {
    console.log('Cal2 still no days after all attempts — totalDays:', cal2StateAfter.totalDays);
  }
}
await page.waitForTimeout(2000);

// Check form state after return date attempt
const formAfterReturn = await page.evaluate(() => {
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
  return { formClass: form?.className, els: wc?.shadowRoot ? getAllEls(wc.shadowRoot).slice(0, 12) : [] };
});
console.log('\nForm after return:', formAfterReturn.formClass);
console.log('Elements:', JSON.stringify(formAfterReturn.els));

await page.waitForTimeout(3000);
console.log('\nBFF calls so far:', bffCalls.map(c => `${c.phase} ${c.status || c.method} ${c.url.slice(0, 80)}`).join('\n'));
await browser.close();
