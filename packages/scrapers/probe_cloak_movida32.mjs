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

// ── Step 2: Date ──
console.log('── Step 2: Date ──');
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
  return 'no days: ' + days.length;
});
console.log('Date:', d1);
await page.waitForTimeout(2500); // extra wait for Angular update

// ── Step 3: Hora — multiple strategies ──
console.log('\n── Step 3: Hora (multi-strategy) ──');

// Check hora state
const horaState = await page.evaluate(() => {
  const wc = document.querySelector('app-itinerario');
  const h = wc?.shadowRoot?.querySelector('app-custom-select');
  if (!h) return 'no hora';
  const noCSS = h.shadowRoot?.innerHTML?.replace(/<style[^>]*>[\s\S]*?<\/style>/g, '') || '';
  return { hostClass: h.className, opts: h.shadowRoot?.querySelectorAll('.option').length, shadow: noCSS.slice(0, 300) };
});
console.log('Hora state before click:', JSON.stringify(horaState));

// Strategy A: Playwright click on the locator (fires real browser events)
console.log('\n[A] Playwright locator click...');
try {
  await app.locator('app-custom-select').first().click({ force: true });
  await page.waitForTimeout(1500);
  const optsA = await page.evaluate(() => {
    const wc = document.querySelector('app-itinerario');
    const h = wc?.shadowRoot?.querySelector('app-custom-select');
    return h?.shadowRoot?.querySelectorAll('.option').length ?? -1;
  });
  console.log('  opts after Playwright click:', optsA);
  if (optsA > 0) {
    const h1 = await page.evaluate(() => {
      const wc = document.querySelector('app-itinerario');
      const h = wc?.shadowRoot?.querySelector('app-custom-select');
      const opts = h?.shadowRoot?.querySelectorAll('.option');
      for (const o of opts) { if (o.textContent?.trim().startsWith('10:00')) { o.click(); return 'clicked 10:00'; } }
      opts[10]?.click(); return 'clicked ' + opts[10]?.textContent?.trim();
    });
    console.log('  Hora selected:', h1);
  }
} catch(e) { console.log('  Playwright click err:', e.message.slice(0, 80)); }

// Check if hora is now set
let horaSet = await page.evaluate(() => {
  const wc = document.querySelector('app-itinerario');
  const h = wc?.shadowRoot?.querySelector('app-custom-select');
  return { class: h?.className, opts: h?.shadowRoot?.querySelectorAll('.option').length };
});
console.log('Hora after strategy A:', JSON.stringify(horaSet));

if (!horaSet.class?.includes('ng-valid')) {
  // Strategy B: dispatch full mouse event sequence on host
  console.log('\n[B] dispatchEvent on host...');
  await page.evaluate(() => {
    const wc = document.querySelector('app-itinerario');
    const h = wc?.shadowRoot?.querySelector('app-custom-select');
    if (!h) return;
    ['mousedown','mouseup','click'].forEach(type => {
      h.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, composed: true }));
    });
  });
  await page.waitForTimeout(1500);

  const optsB = await page.evaluate(() => {
    const wc = document.querySelector('app-itinerario');
    const h = wc?.shadowRoot?.querySelector('app-custom-select');
    return h?.shadowRoot?.querySelectorAll('.option').length ?? -1;
  });
  console.log('  opts after dispatchEvent:', optsB);

  if (optsB > 0) {
    const h2 = await page.evaluate(() => {
      const wc = document.querySelector('app-itinerario');
      const h = wc?.shadowRoot?.querySelector('app-custom-select');
      const opts = h?.shadowRoot?.querySelectorAll('.option');
      for (const o of opts) { if (o.textContent?.trim().startsWith('10:00')) { o.click(); return 'clicked 10:00'; } }
      opts[10]?.click(); return 'clicked ' + opts[10]?.textContent?.trim();
    });
    console.log('  Hora selected:', h2);
  }
}

// Strategy C: try accessing Angular component instance via __ngContext__
if (!horaSet.class?.includes('ng-valid')) {
  console.log('\n[C] Angular internals...');
  const angResult = await page.evaluate(() => {
    const wc = document.querySelector('app-itinerario');
    const h = wc?.shadowRoot?.querySelector('app-custom-select');
    if (!h) return 'no h';
    // Try ng.getComponent
    const ng = window.ng;
    if (ng?.getComponent) {
      const comp = ng.getComponent(h);
      console.log('ng.getComponent keys:', comp ? Object.keys(comp).slice(0, 15).join(',') : 'null');
      if (comp) {
        // Try setting value directly
        if ('selectedValue' in comp) { comp.selectedValue = '10:00'; }
        if ('value' in comp) { comp.value = '10:00'; }
        if ('onChange' in comp) { comp.onChange('10:00'); }
        if ('writeValue' in comp) { comp.writeValue('10:00'); }
        ng.markDirty?.(comp);
        return 'ng.getComponent: ' + Object.keys(comp).slice(0, 15).join(',');
      }
    }
    // Try __ngContext__
    const ctx = h.__ngContext__;
    if (!ctx) return 'no __ngContext__';
    const items = Array.from({length: 40}, (_, i) => {
      const item = ctx[i];
      if (item && typeof item === 'object' && !Array.isArray(item) && !(item instanceof Node)) {
        const keys = Object.keys(item);
        if (keys.some(k => k.includes('value') || k.includes('option') || k.includes('select') || k.includes('open') || k.includes('hour'))) {
          return { idx: i, keys: keys.slice(0, 20) };
        }
      }
      return null;
    }).filter(Boolean);
    return { items };
  });
  console.log('  Angular result:', JSON.stringify(angResult));
}

await page.waitForTimeout(1000);

// Strategy D: try keyboard interaction
if (!horaSet.class?.includes('ng-valid')) {
  console.log('\n[D] keyboard Tab + Enter...');
  await page.keyboard.press('Tab');
  await page.waitForTimeout(300);
  await page.keyboard.press('Tab');
  await page.waitForTimeout(300);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(1500);
  const optsD = await page.evaluate(() => {
    const wc = document.querySelector('app-itinerario');
    const h = wc?.shadowRoot?.querySelector('app-custom-select');
    return h?.shadowRoot?.querySelectorAll('.option').length ?? -1;
  });
  console.log('  opts after Tab+Enter:', optsD);
}

// Final hora state
const finalHora = await page.evaluate(() => {
  const wc = document.querySelector('app-itinerario');
  const h = wc?.shadowRoot?.querySelector('app-custom-select');
  const noCSS = h?.shadowRoot?.innerHTML?.replace(/<style[^>]*>[\s\S]*?<\/style>/g, '') || '';
  return { class: h?.className, shadow: noCSS.slice(0, 400) };
});
console.log('\nFinal hora:', JSON.stringify(finalHora));

await page.waitForTimeout(3000);
console.log('\nURL:', page.url());
console.log('BFF calls:', bffCalls.length);
bffCalls.forEach(c => {
  console.log(`[${c.phase}]`, c.status || c.method, c.url.slice(0, 120));
  if (c.body) console.log('  body:', c.body.slice(0, 500));
});
await browser.close();
