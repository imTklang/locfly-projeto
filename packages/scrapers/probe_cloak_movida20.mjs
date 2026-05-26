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
    const body = json ? JSON.stringify(json).slice(0, 3000) : '';
    bffCalls.push({ phase: 'RES', status: res.status(), url, body });
    console.log('[BFF RES]', res.status(), url.slice(0, 160));
    if (body) console.log('  body:', body.slice(0, 1000));
  }
});

await page.goto('https://www.movida.com.br/reserva/itinerario-escolher/', {
  waitUntil: 'domcontentloaded', timeout: 30000
});
await page.waitForTimeout(5000); // Full Angular init

const app = page.locator('app-itinerario');

// Step 1: Pickup location
console.log('\n--- Step 1: Pickup location ---');
const loja1 = app.locator('input[name="loja1"]');
await loja1.fill('Guarulhos');
await page.waitForTimeout(2000);

const suggestions = app.locator('[class*="ng-box"] li, [class*="autocomplete"] li, [role="option"]');
let sugCount = await suggestions.count();
console.log('Suggestions:', sugCount);
for (let i = 0; i < sugCount; i++) {
  const t = await suggestions.nth(i).textContent();
  console.log(`  [${i}]:`, t?.trim().slice(0, 80));
}

// Click aeroporto suggestion
let clicked = false;
for (let i = 0; i < sugCount; i++) {
  const t = await suggestions.nth(i).textContent();
  if (t && /aeroporto/i.test(t)) {
    await suggestions.nth(i).click();
    console.log('Clicked airport suggestion');
    clicked = true;
    break;
  }
}
if (!clicked && sugCount > 0) {
  await suggestions.first().click();
  console.log('Clicked first suggestion');
}
await page.waitForTimeout(3000);

// Step 2: Enumerate all form controls now visible
console.log('\n--- Step 2: All form controls after store select ---');
const allControls = await page.evaluate(() => {
  function getAll(root) {
    const results = [];
    for (const el of root.querySelectorAll('input, select')) {
      results.push({
        tag: el.tagName, type: el.type, name: el.name, id: el.id,
        formControlName: el.getAttribute('formcontrolname'),
        placeholder: el.placeholder, value: el.value,
        disabled: el.disabled, readOnly: el.readOnly,
        class: el.className?.slice(0, 60),
      });
    }
    for (const el of root.querySelectorAll('*')) {
      if (el.shadowRoot) results.push(...getAll(el.shadowRoot));
    }
    return results;
  }
  const wc = document.querySelector('app-itinerario');
  if (!wc || !wc.shadowRoot) return [];
  return getAll(wc.shadowRoot);
});
console.log('Controls:', JSON.stringify(allControls, null, 2));

// Step 3: Fill dates using native setter
const pickup = new Date();
pickup.setDate(pickup.getDate() + 7);
const ret = new Date();
ret.setDate(ret.getDate() + 10);

function fmt(d) {
  return `${String(d.getDate()).padStart(2,'0')}/${String(d.getMonth()+1).padStart(2,'0')}/${d.getFullYear()}`;
}
console.log('\n--- Step 3: Fill dates ---', fmt(pickup), '->', fmt(ret));

// Set date via native setter (works with pikaday/Angular)
async function setInputValue(selector, value) {
  await page.evaluate(({ sel, val }) => {
    const wc = document.querySelector('app-itinerario');
    if (!wc || !wc.shadowRoot) return;
    function findIn(root) {
      const el = root.querySelector(sel);
      if (el) return el;
      for (const child of root.querySelectorAll('*')) {
        if (child.shadowRoot) {
          const found = findIn(child.shadowRoot);
          if (found) return found;
        }
      }
      return null;
    }
    const el = findIn(wc.shadowRoot);
    if (!el) { console.log('Not found:', sel); return; }
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(el, val);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    el.blur();
  }, { sel: selector, val: value });
}

await setInputValue('[formcontrolname="data_retirada"]', fmt(pickup));
await page.waitForTimeout(1500);

// Try also the Playwright way
try {
  const dataInput = app.locator('[formcontrolname="data_retirada"]');
  const cnt = await dataInput.count();
  if (cnt > 0) {
    await dataInput.first().click({ force: true });
    await page.waitForTimeout(300);
    await dataInput.first().fill(fmt(pickup));
    await page.keyboard.press('Escape'); // Close calendar if open
    await page.waitForTimeout(500);
  }
} catch(e) {
  console.log('Playwright date fill error:', e.message.slice(0, 80));
}
await page.waitForTimeout(1000);

// Fill hora_retirada select (value = hour like "10:00")
await page.evaluate(() => {
  const wc = document.querySelector('app-itinerario');
  if (!wc || !wc.shadowRoot) return;
  const sel = wc.shadowRoot.querySelector('[formcontrolname="hora_retirada"]');
  if (!sel) return;
  // Set to first non-empty option
  const opts = Array.from(sel.options).filter(o => o.value);
  if (opts.length > 0) {
    sel.value = opts[0].value;
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    console.log('hora_retirada set to:', opts[0].value);
  }
});
await page.waitForTimeout(1500);

// Check for new controls (return date/time might appear)
const controls2 = await page.evaluate(() => {
  function getAll(root) {
    const results = [];
    for (const el of root.querySelectorAll('input, select')) {
      results.push({ tag: el.tagName, name: el.name, formControlName: el.getAttribute('formcontrolname'), value: el.value, disabled: el.disabled });
    }
    for (const el of root.querySelectorAll('*')) {
      if (el.shadowRoot) results.push(...getAll(el.shadowRoot));
    }
    return results;
  }
  const wc = document.querySelector('app-itinerario');
  return wc?.shadowRoot ? getAll(wc.shadowRoot) : [];
});
console.log('\nControls after date fill:', JSON.stringify(controls2));

// Fill return date if present
await setInputValue('[formcontrolname="data_devolucao"]', fmt(ret));
await page.waitForTimeout(1000);

await page.evaluate(() => {
  const wc = document.querySelector('app-itinerario');
  if (!wc || !wc.shadowRoot) return;
  const sel = wc.shadowRoot.querySelector('[formcontrolname="hora_devolucao"]');
  if (!sel) return;
  const opts = Array.from(sel.options).filter(o => o.value);
  if (opts.length > 0) {
    sel.value = opts[0].value;
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  }
});
await page.waitForTimeout(1500);

// Step 4: Submit form
console.log('\n--- Step 4: Submit form ---');
const formValid = await page.evaluate(() => {
  const wc = document.querySelector('app-itinerario');
  const form = wc?.shadowRoot?.querySelector('form');
  return { valid: form?.classList.contains('ng-valid'), classes: form?.className };
});
console.log('Form validity:', formValid);

// Try clicking submit button
const submitBtns = await page.evaluate(() => {
  const wc = document.querySelector('app-itinerario');
  if (!wc || !wc.shadowRoot) return [];
  return Array.from(wc.shadowRoot.querySelectorAll('button')).map(b => ({
    type: b.type, text: b.textContent?.trim().slice(0, 50), class: b.className?.slice(0, 60), disabled: b.disabled
  }));
});
console.log('Buttons:', JSON.stringify(submitBtns));

// Click the first enabled button (submit)
const clicked2 = await page.evaluate(() => {
  const wc = document.querySelector('app-itinerario');
  if (!wc || !wc.shadowRoot) return false;
  const btns = wc.shadowRoot.querySelectorAll('button');
  for (const btn of btns) {
    if (!btn.disabled && (btn.type === 'submit' || btn.className?.includes('confirm'))) {
      btn.click();
      return true;
    }
  }
  // Try any button
  for (const btn of btns) {
    if (!btn.disabled) {
      btn.click();
      return btn.textContent?.trim().slice(0, 30);
    }
  }
  return false;
});
console.log('Clicked button:', clicked2);

// Also try dispatching efetuarCotacao event
await page.evaluate(() => {
  const wc = document.querySelector('app-itinerario');
  if (wc) {
    wc.dispatchEvent(new CustomEvent('efetuarCotacao', { bubbles: true }));
    // Try form submit
    const form = wc.shadowRoot?.querySelector('form');
    if (form) form.dispatchEvent(new Event('submit', { bubbles: true }));
  }
});

console.log('\nWaiting 15s for BFF vehicle groups call...');
await page.waitForTimeout(15000);

console.log('\n=== BFF calls total:', bffCalls.length, '===');
bffCalls.forEach(c => console.log(`[${c.phase}]`, c.status || c.method, c.url));

await browser.close();
