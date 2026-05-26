// Probe final: native value setter (React) + monitorar autocomplete URL
import { launch } from 'cloakbrowser';
import { writeFileSync } from 'fs';

const browser = await launch({
  headless: true, locale: 'pt-BR', timezone: 'America/Sao_Paulo',
  humanize: true, args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
});
const ctx = await browser.newContext({ locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', viewport: { width: 1366, height: 768 } });
const page = await ctx.newPage();

// Capturar TODOS os requests (incluindo non-JSON) que possam ser autocomplete
page.on('request', req => {
  const url = req.url();
  if (/(wordwheel|autocomplete|suggest|location.*term|pickup.*search|ajax.*loc)/i.test(url)) {
    console.log(`\n[AUTOCOMPLETE REQUEST] ${req.method()} ${url}`);
    const pd = req.postData();
    if (pd) console.log('  body:', pd.slice(0, 200));
  }
});

const allJson = [];
page.on('response', async res => {
  const url = res.url();
  const ct = res.headers()['content-type'] || '';
  if (!ct.includes('json') && !ct.includes('text/plain') && !ct.includes('javascript')) return;
  if (/(analytics|doubleclick|gtm|amplitude|securiti|stripe|adnxs|rb_bf|sodar)/i.test(url)) return;
  try {
    const body = await res.text();
    allJson.push({ status: res.status(), url, body });
    if (/(itinerary|vehicle|autocomplete|suggest|wordwheel|pickup)/i.test(url)) {
      console.log(`\n[RESPONSE ${res.status()}] ${url}`);
      console.log(body.slice(0, 1000));
    }
  } catch {}
});

page.on('framenavigated', frame => {
  if (frame === page.mainFrame()) console.log('[NAV]', frame.url().slice(0, 80));
});

await page.goto('https://www.hertz.com/rentacar/reservation/?countryCode=BR', {
  waitUntil: 'domcontentloaded', timeout: 30000,
});
await page.waitForTimeout(7000);

// ── Inspecionar o DOM do campo de localização ──
const inputInfo = await page.evaluate(() => {
  const inp = document.querySelector('#pickup-location');
  const inp2 = document.querySelector('input[name="pickupLocation"]');
  const sameEl = inp === inp2;
  return {
    sameEl,
    inp: inp ? { tagName: inp.tagName, id: inp.id, name: inp.name, type: inp.type, readonly: inp.readOnly, disabled: inp.disabled, value: inp.value, offsetParent: !!inp.offsetParent, parentClass: inp.parentElement?.className?.slice(0, 60) } : null,
    inp2: inp2 ? { tagName: inp2.tagName, readonly: inp2.readOnly, disabled: inp2.disabled, value: inp2.value, offsetParent: !!inp2.offsetParent } : null,
    allInputsId: Array.from(document.querySelectorAll('input')).filter(i => i.id).map(i => ({ id: i.id, name: i.name, type: i.type, readonly: i.readOnly })),
  };
});
console.log('[INPUT INFO]', JSON.stringify(inputInfo, null, 2));

// ── Tentar native value setter (abordagem React) ──
const setResult = await page.evaluate(() => {
  const inp = document.querySelector('#pickup-location') ?? document.querySelector('input[name="pickupLocation"]');
  if (!inp) return 'NOT FOUND';
  try {
    const nativeSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
    if (nativeSetter) {
      nativeSetter.call(inp, 'GRU');
      inp.dispatchEvent(new Event('input', { bubbles: true }));
      inp.dispatchEvent(new Event('change', { bubbles: true }));
      inp.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true }));
      return `native setter called, value now: ${inp.value}`;
    }
    return 'no native setter';
  } catch(e) { return 'error: ' + e.message; }
});
console.log('\n[NATIVE SETTER]', setResult);
await page.waitForTimeout(3000);

const valAfter = await page.evaluate(() => document.querySelector('#pickup-location')?.value);
console.log('[VALUE AFTER NATIVE SETTER]', valAfter);

// Se ainda vazio, tentar keyboard events diretamente
if (!valAfter) {
  console.log('\n[TRY KEYBOARD] Usando page.keyboard.type com foco direto...');
  await page.evaluate(() => {
    const inp = document.querySelector('#pickup-location');
    if (inp) { inp.focus(); inp.click(); }
  });
  await page.waitForTimeout(500);
  await page.keyboard.type('G', { delay: 200 });
  await page.keyboard.type('R', { delay: 200 });
  await page.keyboard.type('U', { delay: 200 });
  await page.waitForTimeout(3000);

  const valKeyboard = await page.evaluate(() => document.querySelector('#pickup-location')?.value);
  console.log('[VALUE AFTER KEYBOARD]', valKeyboard);

  // Verificar se autocomplete apareceu
  const dropdownCheck = await page.evaluate(() => {
    const allVisible = Array.from(document.querySelectorAll('*'))
      .filter(el => {
        const style = window.getComputedStyle(el);
        return style.display !== 'none' && style.visibility !== 'hidden' && el.children.length === 0
          && el.textContent?.match(/guarulhos|gru|airport|aeroporto|são paulo/i);
      })
      .slice(0, 10)
      .map(el => ({ tag: el.tagName, cls: el.className?.slice(0, 40), text: el.textContent?.trim().slice(0, 60) }));
    return allVisible;
  });
  console.log('[DROPDOWN ELEMENTS]', JSON.stringify(dropdownCheck, null, 2));
}

// ── Tentar chamar o autocomplete diretamente via fetch ──
console.log('\n[DIRECT AUTOCOMPLETE TEST]');
const autocompleteRes = await page.evaluate(async () => {
  const candidates = [
    'https://www.hertz.com/rentacar/ajax/pickupLocationSuggest.action?term=GRU&countryCode=BR',
    'https://www.hertz.com/rentacar/ajax/locationSuggest.action?query=GRU&country=BR',
    'https://www.hertz.com/rentacar/rest/hertz/v2/itinerary/locations?query=GRU',
    'https://api.hertz.com/rest/locations/search?query=GRU&country=BR',
  ];
  const results = [];
  for (const url of candidates) {
    try {
      const r = await fetch(url, { headers: { Accept: 'application/json, text/javascript, */*', 'X-Requested-With': 'XMLHttpRequest' } });
      const text = await r.text();
      results.push({ url: url.slice(url.lastIndexOf('/') + 1, url.length), status: r.status, body: text.slice(0, 500) });
    } catch(e) { results.push({ url: url.slice(url.lastIndexOf('/') + 1, url.length), error: String(e) }); }
  }
  return results;
});
autocompleteRes.forEach(r => {
  console.log(`\n[AUTOCOMPLETE ${r.status ?? 'ERR'}] ${r.url}`);
  if (r.body) console.log(r.body);
  if (r.error) console.log('ERROR:', r.error);
});

await browser.close();
