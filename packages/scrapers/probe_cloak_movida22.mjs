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
    const body = req.postData();
    bffCalls.push({ phase: 'REQ', method: req.method(), url, body: body?.slice(0, 500) });
    console.log('[BFF REQ]', req.method(), url.slice(0, 160));
    if (body) console.log('  body:', body.slice(0, 300));
  }
});
page.on('response', async res => {
  const url = res.url();
  if (/movidacloud|bff-b2c/i.test(url)) {
    const ct = res.headers()['content-type'] || '';
    const json = ct.includes('json') ? await res.json().catch(() => null) : null;
    const body = json ? JSON.stringify(json).slice(0, 5000) : '';
    bffCalls.push({ phase: 'RES', status: res.status(), url, body });
    console.log('[BFF RES]', res.status(), url.slice(0, 160));
    if (body) console.log('  body:', body.slice(0, 1500));
  }
});

await page.goto('https://www.movida.com.br/reserva/itinerario-escolher/', {
  waitUntil: 'domcontentloaded', timeout: 30000
});
await page.waitForTimeout(5000);

const app = page.locator('app-itinerario');

// Step 1: Store
console.log('\n--- Step 1: Store ---');
await app.locator('input[name="loja1"]').fill('Guarulhos');
await page.waitForTimeout(2000);
const sug = app.locator('[class*="ng-box"] li, [class*="autocomplete"] li');
const sugN = await sug.count();
for (let i = 0; i < sugN; i++) {
  const t = await sug.nth(i).textContent();
  if (t && /aeroporto/i.test(t)) { await sug.nth(i).click(); console.log('store selected:', t?.trim()); break; }
}
await page.waitForTimeout(3000);

// Step 2: Click date input to open pikaday
console.log('\n--- Step 2: Open pikaday ---');
const dateInput = app.locator('[id="data_retirada"], [name="data_retirada"]').first();
await dateInput.click({ force: true });
await page.waitForTimeout(1000);

// Pikaday renders to body (not shadow DOM)
const pikaTable = page.locator('.pika-single');
const pikaVisible = await pikaTable.count();
console.log('pika-single count:', pikaVisible);

// Also check CDK overlay
const cdkOverlay = page.locator('.cdk-overlay-container');
const cdkCount = await cdkOverlay.count();
console.log('cdk-overlay count:', cdkCount);

// Save body HTML to understand pikaday location
const bodyHTML = await page.evaluate(() => document.body.innerHTML.slice(0, 5000));
writeFileSync('/tmp/movida_body.html', bodyHTML);
console.log('body HTML saved, size:', bodyHTML.length);

// Try to interact with pikaday if visible
if (pikaVisible > 0) {
  const pikaIsVisible = await page.locator('.pika-single').isVisible();
  console.log('pika-single visible:', pikaIsVisible);

  if (pikaIsVisible) {
    // Click first enabled day >= today
    const pickup = new Date();
    pickup.setDate(pickup.getDate() + 7);
    const dayStr = String(pickup.getDate());

    // Try clicking specific day
    const dayBtn = page.locator(`.pika-day[data-pika-day="${pickup.getDate()}"], .pika-button:not(.is-disabled)`).first();
    const dayCount = await dayBtn.count();
    console.log('pikaday enabled days:', dayCount);
    if (dayCount > 0) {
      await dayBtn.click();
      console.log('clicked pikaday day:', dayStr);
    }
  }
} else {
  // Pikaday not in body — try clicking via JS to access shadow pikaday
  console.log('No pikaday in body — checking shadow DOM or app-calendar');

  // Check for custom date picker inside shadow DOM
  const customPicker = await page.evaluate(() => {
    const wc = document.querySelector('app-itinerario');
    if (!wc || !wc.shadowRoot) return null;
    // Look for any calendar/datepicker elements
    function findDeep(root) {
      const results = [];
      for (const el of root.querySelectorAll('[class*="pika"], [class*="calendar"], [class*="datepicker"], [class*="date-picker"]')) {
        results.push({ tag: el.tagName, class: el.className?.slice(0, 80) });
      }
      for (const el of root.querySelectorAll('*')) {
        if (el.shadowRoot) results.push(...findDeep(el.shadowRoot));
      }
      return results;
    }
    return findDeep(wc.shadowRoot);
  });
  console.log('Custom picker in shadow:', JSON.stringify(customPicker));

  // Try to set the date directly via Angular FormControl
  const dateSet = await page.evaluate(() => {
    const wc = document.querySelector('app-itinerario');
    if (!wc) return 'no wc';

    // Try ng.getComponent to access Angular component
    try {
      const ng = window.ng;
      if (ng && ng.getComponent) {
        const comp = ng.getComponent(wc);
        console.log('comp methods:', Object.getOwnPropertyNames(Object.getPrototypeOf(comp)).filter(m => typeof comp[m] === 'function').slice(0, 10));
        return 'got component';
      }
    } catch(e) {}

    // Try __ngContext__
    const ctx = wc.__ngContext__;
    if (ctx) {
      // Angular component instance is at ctx[8] typically
      for (let i = 0; i < 20; i++) {
        const item = ctx[i];
        if (item && typeof item === 'object' && item.formGroup) {
          try {
            item.formGroup.controls.data_retirada?.setValue('27/05/2026');
            item.formGroup.controls.data_retirada?.markAsDirty();
            return 'set via formGroup at ctx[' + i + ']';
          } catch(e) {}
        }
      }
      return 'ctx found but no formGroup';
    }
    return 'no ctx';
  });
  console.log('Angular FormControl approach:', dateSet);

  // Try clicking app-custom-date-input inside shadow if it exists
  const dateComp = page.locator('app-itinerario app-custom-date-input, app-itinerario [formcontrolname="data_retirada"]');
  const dateCompCount = await dateComp.count();
  console.log('app-custom-date-input count:', dateCompCount);
}

await page.waitForTimeout(2000);

// Step 3: Check app-custom-select hora
console.log('\n--- Step 3: app-custom-select ---');
const customSelectHTML = await page.evaluate(() => {
  const wc = document.querySelector('app-itinerario');
  if (!wc || !wc.shadowRoot) return null;
  const sel = wc.shadowRoot.querySelector('app-custom-select');
  if (!sel) return 'not found';
  return {
    tag: sel.tagName,
    outerHTML: sel.outerHTML?.slice(0, 300),
    hasShadow: !!sel.shadowRoot,
    shadowHTML: sel.shadowRoot?.innerHTML?.slice(0, 500) || null,
  };
});
console.log('app-custom-select:', JSON.stringify(customSelectHTML, null, 2));

// Step 4: Find confirm button in FULL shadow DOM
console.log('\n--- Step 4: Find all buttons ---');
const allBtns = await page.evaluate(() => {
  function findBtns(root, depth = 0) {
    const results = [];
    for (const el of root.querySelectorAll('button, [class*="confirm"], [class*="submit"], [class*="buscar"]')) {
      results.push({ tag: el.tagName, class: el.className?.slice(0, 80), text: el.textContent?.trim().slice(0, 50), disabled: el.disabled, depth });
    }
    for (const el of root.querySelectorAll('*')) {
      if (el.shadowRoot) results.push(...findBtns(el.shadowRoot, depth + 1));
    }
    return results;
  }
  const wc = document.querySelector('app-itinerario');
  return wc?.shadowRoot ? findBtns(wc.shadowRoot) : [];
});
console.log('All buttons in shadow:', JSON.stringify(allBtns, null, 2));

// Also check document-level buttons
const docBtns = await page.evaluate(() => {
  return Array.from(document.querySelectorAll('button, [class*="confirm"]')).slice(0, 10).map(b => ({
    tag: b.tagName, class: b.className?.slice(0, 60), text: b.textContent?.trim().slice(0, 40)
  }));
});
console.log('Document-level buttons:', JSON.stringify(docBtns));

await page.waitForTimeout(3000);
console.log('\nBFF calls so far:', bffCalls.length);
bffCalls.forEach(c => console.log(`[${c.phase}]`, c.status || c.method, c.url.slice(0, 140)));

await browser.close();
