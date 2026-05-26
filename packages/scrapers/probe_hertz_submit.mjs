// Probe: native setter com GRUA → submit → interceptar itinerary/vehicles
import { launch } from 'cloakbrowser';
import { writeFileSync } from 'fs';

const browser = await launch({
  headless: true, locale: 'pt-BR', timezone: 'America/Sao_Paulo',
  humanize: true, args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
});
const ctx = await browser.newContext({ locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', viewport: { width: 1366, height: 768 } });
const page = await ctx.newPage();

const allJson = [];
page.on('response', async res => {
  const url = res.url();
  const ct = res.headers()['content-type'] || '';
  if (/(analytics|doubleclick|gtm|amplitude|securiti|stripe|adnxs|rb_bf|sodar)/i.test(url)) return;
  if (!ct.includes('json') && !ct.includes('text/plain') && !ct.includes('javascript')) return;
  try {
    const body = await res.text();
    allJson.push({ status: res.status(), url, body });
    if (/(itinerary|vehicle|rate|WordWheel|autocomplete|location)/i.test(url)) {
      console.log(`\n[RESPONSE ${res.status()}] ${url.slice(0, 100)}`);
      console.log(body.slice(0, 500));
    }
  } catch {}
});
page.on('framenavigated', frame => {
  if (frame === page.mainFrame()) console.log('[NAV]', frame.url().slice(0, 100));
});

await page.goto('https://www.hertz.com/rentacar/reservation/?countryCode=BR', {
  waitUntil: 'domcontentloaded', timeout: 30000,
});
await page.waitForTimeout(6000);

const TESTS = [
  { label: 'GRUA', value: 'GRUA' },
  { label: 'Guarulhos', value: 'Guarulhos' },
];

for (const { label, value } of TESTS) {
  console.log(`\n\n══════════ TEST: "${label}" ══════════`);

  // Native value setter
  const setResult = await page.evaluate((val) => {
    const inp = document.querySelector('#pickup-location') ?? document.querySelector('input[name="pickupLocation"]');
    if (!inp) return 'NOT FOUND';
    const nativeSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
    if (nativeSetter) {
      nativeSetter.call(inp, val);
      inp.dispatchEvent(new Event('input', { bubbles: true }));
      inp.dispatchEvent(new Event('change', { bubbles: true }));
      inp.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, key: val.slice(-1) }));
      return `setter OK, value=${inp.value}`;
    }
    return 'no setter';
  }, value);
  console.log('[NATIVE SETTER]', setResult);

  await page.waitForTimeout(3000);

  // Verificar dropdown após WordWheel
  const dropdownCheck = await page.evaluate(() => {
    const allDropdownSels = [
      'ul.ui-autocomplete', '.ui-autocomplete', '[class*="autocomplete"]',
      '[role="listbox"]', '[class*="suggestion"]', '[class*="wordwheel"]',
      '[class*="location-list"]', '[class*="dropdown"]',
    ];
    const results = {};
    for (const sel of allDropdownSels) {
      const el = document.querySelector(sel);
      if (el) {
        const style = window.getComputedStyle(el);
        results[sel] = {
          display: style.display,
          visibility: style.visibility,
          innerHTML: el.innerHTML.slice(0, 200),
          childCount: el.children.length,
        };
      }
    }
    return results;
  });
  console.log('[DROPDOWN]', JSON.stringify(dropdownCheck, null, 2).slice(0, 800));

  // Verificar estado do form antes do submit
  const formBefore = await page.evaluate(() => ({
    pickupLocation: document.querySelector('input[name="pickupLocation"]')?.value,
    hiddenFields: Array.from(document.querySelectorAll('input[type="hidden"]'))
      .map(i => ({ name: i.name, value: i.value?.slice(0, 40) }))
      .filter(i => i.name && i.value),
  }));
  console.log('[FORM BEFORE SUBMIT]', JSON.stringify(formBefore));

  // Setar datas
  await page.evaluate(() => {
    const pickupDay = document.querySelector('input[name="pickupDay"]');
    const dropoffDay = document.querySelector('input[name="dropoffDay"]');
    if (pickupDay) { pickupDay.value = '07/15/2026'; pickupDay.dispatchEvent(new Event('change', { bubbles: true })); }
    if (dropoffDay) { dropoffDay.value = '07/20/2026'; dropoffDay.dispatchEvent(new Event('change', { bubbles: true })); }
  });

  // Submit
  const clickResult = await page.evaluate(() => {
    const btn = document.querySelector('button.res-submit-proxy') ?? document.querySelector('button.res-submit');
    if (btn) { btn.click(); return 'clicked: ' + (btn.className || btn.textContent?.trim().slice(0, 30)); }
    return 'NO BUTTON FOUND';
  });
  console.log('[SUBMIT]', clickResult);

  // Aguardar resposta API (até 15s)
  let vehicleRes = null;
  for (let i = 0; i < 30; i++) {
    await page.waitForTimeout(500);
    vehicleRes = allJson.find(r => r.url.includes('itinerary/vehicles'));
    if (vehicleRes) break;
  }

  if (vehicleRes) {
    console.log(`\n[VEHICLES API ${vehicleRes.status}]`);
    console.log(vehicleRes.body.slice(0, 2000));
    if (vehicleRes.status === 200) {
      console.log('\n✅ SUCCESS with value:', value);
      writeFileSync('/tmp/hertz_vehicles_success.json', vehicleRes.body);
      console.log('[SAVED] /tmp/hertz_vehicles_success.json');
      break;
    }
  } else {
    console.log('[VEHICLES API] not captured');
    console.log('[URL ATUAL]', page.url());
  }

  // Limpar e navegar de novo para o próximo teste
  if (label !== TESTS[TESTS.length - 1].label) {
    await page.goto('https://www.hertz.com/rentacar/reservation/?countryCode=BR', {
      waitUntil: 'domcontentloaded', timeout: 30000,
    });
    await page.waitForTimeout(5000);
    allJson.length = 0;
  }
}

// Tentar também via page.keyboard.type (se ambos falharam)
const lastVehicleRes = allJson.find(r => r.url.includes('itinerary/vehicles') && r.status === 200);
if (!lastVehicleRes) {
  console.log('\n\n══════════ TEST: keyboard.type "Guarulhos" + dropdown click ══════════');
  await page.goto('https://www.hertz.com/rentacar/reservation/?countryCode=BR', {
    waitUntil: 'domcontentloaded', timeout: 30000,
  });
  await page.waitForTimeout(5000);
  allJson.length = 0;

  const locator = page.locator('#pickup-location');
  await locator.click();
  await page.waitForTimeout(300);
  await page.keyboard.type('Guarulhos', { delay: 150 });
  console.log('[KEYBOARD] typed Guarulhos');
  await page.waitForTimeout(3000);

  const dropdownAfterKeyboard = await page.evaluate(() => {
    // Buscar qualquer elemento visível com texto de localização
    const allEls = Array.from(document.querySelectorAll('*'));
    const visible = allEls.filter(el => {
      const s = window.getComputedStyle(el);
      return s.display !== 'none' && s.visibility !== 'hidden'
        && el.childElementCount === 0
        && /guarulhos|brasil|brazil|aeroporto|airport|gru|são paulo/i.test(el.textContent || '');
    }).slice(0, 10).map(el => ({
      tag: el.tagName,
      cls: el.className?.toString().slice(0, 40),
      text: el.textContent?.trim().slice(0, 80),
    }));
    return visible;
  });
  console.log('[DROPDOWN KEYBOARD]', JSON.stringify(dropdownAfterKeyboard, null, 2));

  const inputVal = await locator.inputValue().catch(() => '');
  console.log('[INPUT VALUE]', inputVal);
}

await browser.close();
