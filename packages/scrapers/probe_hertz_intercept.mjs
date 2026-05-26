// Probe: trigger WordWheel via native setter → interceptar resposta → popular form → submit
import { launch } from 'cloakbrowser';
import { writeFileSync } from 'fs';

const browser = await launch({
  headless: true, locale: 'pt-BR', timezone: 'America/Sao_Paulo',
  humanize: true, args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
});
const ctx = await browser.newContext({ locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', viewport: { width: 1366, height: 768 } });
const page = await ctx.newPage();

let wordwheelData = null;
let vehicleResponseBody = null;

page.on('response', async res => {
  const url = res.url();
  try {
    if (url.includes('WordWheel') || url.includes('wordwheel')) {
      const body = await res.text();
      console.log('\n[WORDWHEEL RAW]', body.slice(0, 800));
      // Strip JSONP: parse({...}) or wordwheel({...})
      const json = JSON.parse(body.replace(/^[a-zA-Z_$][a-zA-Z0-9_$]*\(/, '').replace(/\)$/, ''));
      if (json.locationList && json.locationList.length > 0) {
        wordwheelData = json.locationList;
        console.log('[WORDWHEEL PARSED]', json.locationList.length, 'locations');
        json.locationList.forEach((l, i) => {
          console.log(`  [${i}] ${l.searchTerm} (${l.countryCode}) OAG=${l.preferredOag} type=${l.searchType} state=${l.stateCode}`);
        });
      }
    }
    if (url.includes('itinerary/vehicles')) {
      vehicleResponseBody = await res.text();
      console.log(`\n[VEHICLES ${res.status()}]`, vehicleResponseBody.slice(0, 1500));
      writeFileSync('/tmp/hertz_vehicles_intercept.json', vehicleResponseBody);
    }
  } catch(e) { /* ignore */ }
});

page.on('request', req => {
  const url = req.url();
  if (url.includes('itinerary/vehicles')) {
    const pd = req.postData();
    if (pd) {
      try {
        const body = JSON.parse(pd);
        console.log('\n[POST itinerary/vehicles]');
        const relevant = ['pickupLocation','pickupHiddenEOAG','inpPickupAutoFill','inpPickupCountryCode','inpPickupStateCode','inpPickupSearchType','pickupDay','dropoffDay'];
        relevant.forEach(k => console.log(`  ${k}: ${JSON.stringify(body[k])}`));
      } catch { console.log('[POST BODY raw]', pd.slice(0, 200)); }
    }
  }
});

page.on('framenavigated', f => {
  if (f === page.mainFrame()) console.log('[NAV]', f.url().slice(0, 100));
});

await page.goto('https://www.hertz.com/rentacar/reservation/?countryCode=BR', {
  waitUntil: 'domcontentloaded', timeout: 30000,
});
await page.waitForTimeout(6000);

// Step 1: Trigger WordWheel com "Guarulhos"
console.log('\n[STEP 1] Triggering WordWheel with "Guarulhos"...');
await page.evaluate(() => {
  const inp = document.querySelector('#pickup-location');
  if (!inp) return;
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
  if (setter) setter.call(inp, 'Guarulhos');
  inp.dispatchEvent(new Event('input', { bubbles: true }));
  inp.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, key: 's' }));
});

// Aguardar WordWheel (até 8s)
for (let i = 0; i < 16; i++) {
  await page.waitForTimeout(500);
  if (wordwheelData) break;
}

if (!wordwheelData) {
  console.log('[ERROR] WordWheel não respondeu. Tentando forçar via keyboard...');
  await page.locator('#pickup-location').click();
  await page.waitForTimeout(300);
  await page.keyboard.type('Guarulhos', { delay: 100 });
  for (let i = 0; i < 10; i++) {
    await page.waitForTimeout(500);
    if (wordwheelData) break;
  }
}

if (!wordwheelData) {
  console.log('[FATAL] Sem WordWheel data');
  await browser.close();
  process.exit(1);
}

// Step 2: Selecionar a localização brasileira
const brLoc = wordwheelData.find(l => l.countryCode === 'BR' &&
  (l.categoryCode === 1 || /airport|aeroporto|guarulhos|gru/i.test(l.searchTerm || l.locationTitle || ''))
) || wordwheelData.find(l => l.countryCode === 'BR')
  || wordwheelData[0];

console.log('\n[SELECTED LOCATION]', JSON.stringify(brLoc, null, 2));

// Step 3: Popular campos via page.evaluate com os dados do WordWheel
const populateOk = await page.evaluate((loc) => {
  const setVal = (sel, val) => {
    const el = document.querySelector(sel);
    if (!el) return `NOT FOUND: ${sel}`;
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
    if (setter) setter.call(el, val);
    else el.value = val;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return `OK: ${val}`;
  };

  return {
    pickupLocation: setVal('#pickup-location', loc.searchTerm || loc.locationTitle || loc.city),
    autoFill: setVal('[name="inpPickupAutoFill"]', loc.searchTerm || ''),
    stateCode: setVal('[name="inpPickupStateCode"]', loc.stateCode || ''),
    countryCode: setVal('[name="inpPickupCountryCode"]', loc.countryCode || 'BR'),
    searchType: setVal('[name="inpPickupSearchType"]', String(loc.searchType || '')),
    hiddenEOAG: setVal('[name="pickupHiddenEOAG"]', loc.preferredOag || ''),
  };
}, brLoc);
console.log('\n[POPULATE RESULT]', JSON.stringify(populateOk, null, 2));

// Step 4: Setar datas
await page.evaluate(() => {
  const p = document.querySelector('[name="pickupDay"]') ?? document.querySelector('#pickup-date');
  const d = document.querySelector('[name="dropoffDay"]') ?? document.querySelector('#dropoff-date');
  if (p) { p.value = '06/20/2026'; p.dispatchEvent(new Event('change', { bubbles: true })); }
  if (d) { d.value = '06/25/2026'; d.dispatchEvent(new Event('change', { bubbles: true })); }
});

// Step 5: Verificar estado final
const finalState = await page.evaluate(() =>
  Array.from(document.querySelectorAll('input')).map(i => ({
    name: i.name, id: i.id, type: i.type, value: i.value?.slice(0, 60)
  })).filter(i => (i.name || i.id) && i.value)
);
console.log('\n[FINAL FORM STATE]');
finalState.forEach(i => console.log(`  [${i.type}] name="${i.name}" id="${i.id}" = "${i.value}"`));

// Step 6: Submit
await page.evaluate(() => {
  const btn = document.querySelector('button.res-submit-proxy');
  if (btn) btn.click();
});
console.log('\n[SUBMIT] clicked');

// Aguardar redirect ou resposta (até 20s)
for (let i = 0; i < 40; i++) {
  await page.waitForTimeout(500);
  if (vehicleResponseBody || page.url().includes('vehicle')) break;
}

console.log('[FINAL URL]', page.url());

if (vehicleResponseBody) {
  try {
    const parsed = JSON.parse(vehicleResponseBody);
    if (parsed.resultInfo?.result === 'success' || parsed.vehicleAvailabilityInfoList) {
      console.log('\n✅ SUCCESS! Vehicles returned');
      // Tentar extrair veículos
      const findArr = (obj, depth = 0) => {
        if (depth > 6 || !obj || typeof obj !== 'object') return null;
        if (Array.isArray(obj) && obj.length > 0 && typeof obj[0] === 'object') {
          const keys = Object.keys(obj[0]);
          if (keys.some(k => /price|rate|daily|amount/i.test(k))) return obj;
        }
        for (const v of Object.values(obj)) {
          const r = findArr(v, depth + 1);
          if (r) return r;
        }
        return null;
      };
      const vehicles = findArr(parsed);
      if (vehicles) {
        console.log(`[VEHICLES] ${vehicles.length} found, keys:`, Object.keys(vehicles[0]));
        console.log('[FIRST]', JSON.stringify(vehicles[0], null, 2).slice(0, 600));
      } else {
        console.log('[RESPONSE TOP KEYS]', Object.keys(parsed));
      }
    } else {
      console.log('\n[RESULT]', parsed.resultInfo);
      console.log('[ERRORS]', parsed.message?.systemErrors || parsed.message?.messages);
    }
  } catch(e) { console.log('[PARSE ERROR]', e.message); }
}

await browser.close();
