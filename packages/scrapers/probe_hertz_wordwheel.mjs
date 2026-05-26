// Probe: WordWheel → popular campos ocultos → submit → sucesso
import { launch } from 'cloakbrowser';
import { writeFileSync } from 'fs';

const browser = await launch({
  headless: true, locale: 'pt-BR', timezone: 'America/Sao_Paulo',
  humanize: true, args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
});
const ctx = await browser.newContext({ locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', viewport: { width: 1366, height: 768 } });
const page = await ctx.newPage();

page.on('request', req => {
  const url = req.url();
  if (url.includes('itinerary/vehicles')) {
    console.log(`\n[REQUEST ${req.method()}] ${url}`);
    const pd = req.postData();
    if (pd) {
      const body = JSON.parse(pd);
      console.log('[POST pickupLocation]', body.pickupLocation);
      console.log('[POST pickupHiddenEOAG]', body.pickupHiddenEOAG);
      console.log('[POST inpPickupCountryCode]', body.inpPickupCountryCode);
      console.log('[POST inpPickupStateCode]', body.inpPickupStateCode);
      console.log('[POST inpPickupSearchType]', body.inpPickupSearchType);
      console.log('[POST inpPickupAutoFill]', body.inpPickupAutoFill);
    }
  }
});

page.on('response', async res => {
  const url = res.url();
  if (url.includes('itinerary/vehicles')) {
    const body = await res.text().catch(() => '');
    console.log(`\n[RESPONSE ${res.status()}] ${url}`);
    console.log(body.slice(0, 3000));
    writeFileSync('/tmp/hertz_vehicles_wordwheel.json', body);
  }
  if (url.includes('WordWheel')) {
    const body = await res.text().catch(() => '');
    console.log(`\n[WORDWHEEL RESPONSE] ${url.slice(0, 100)}`);
    console.log(body.slice(0, 1000));
  }
});

page.on('framenavigated', frame => {
  if (frame === page.mainFrame()) console.log('[NAV]', frame.url().slice(0, 100));
});

await page.goto('https://www.hertz.com/rentacar/reservation/?countryCode=BR', {
  waitUntil: 'domcontentloaded', timeout: 30000,
});
await page.waitForTimeout(6000);

// Buscar localização via WordWheel diretamente (fetch do browser)
const locationData = await page.evaluate(async () => {
  const candidates = [
    'Guarulhos',
    'Sao Paulo',
    'Campinas',
  ];

  for (const term of candidates) {
    try {
      const url = `https://loc.hertz.com/locations/WordWheel?callback=parse&dialect=ptBR&systemId=IRAC&subSystemId=IRAC&searchText=${encodeURIComponent(term)}`;
      const res = await fetch(url, { credentials: 'omit' });
      const text = await res.text();
      // Strip JSONP wrapper: parse({...})
      const json = JSON.parse(text.replace(/^parse\(/, '').replace(/\)$/, ''));

      if (json.locationList && json.locationList.length > 0) {
        // Filtrar por Brasil
        const brLocations = json.locationList.filter(l => l.countryCode === 'BR');
        if (brLocations.length > 0) {
          return { term, found: brLocations };
        }
        // Se não tem BR, retornar todos mesmo assim
        return { term, found: json.locationList, note: 'no BR found, returning all' };
      }
    } catch(e) {
      console.error('WordWheel error for', term, ':', e.message);
    }
  }
  return null;
});

console.log('\n[LOCATION DATA]', JSON.stringify(locationData, null, 2));

if (!locationData || !locationData.found || locationData.found.length === 0) {
  console.log('[ERROR] Não encontrou localização via WordWheel');
  await browser.close();
  process.exit(1);
}

// Escolher a localização — preferir aeroporto (categoryCode === 1 ou nome com "airport"/"aeroporto")
const loc = locationData.found.find(l =>
  l.categoryCode === 1 || /airport|aeroporto|internacional/i.test(l.searchTerm || l.locationTitle || '')
) || locationData.found[0];

console.log('\n[SELECTED LOCATION]', JSON.stringify(loc, null, 2));

// Populer todos os campos do form via native setter
const populateResult = await page.evaluate((loc) => {
  const setVal = (sel, val) => {
    const el = document.querySelector(sel);
    if (!el) return false;
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
    if (setter) setter.call(el, val);
    else el.value = val;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  };

  const results = {};

  // Campo visível (pickupLocation) = searchTerm (display text)
  results.pickupLocation = setVal('#pickup-location', loc.searchTerm || loc.locationTitle || loc.city);

  // Campos ocultos do autocomplete (normalmente hidden inputs ou no DOM do widget)
  // Tentativa com seletores comuns do jQuery UI autocomplete da Hertz
  results.autoFill = setVal('input[name="inpPickupAutoFill"]', loc.searchTerm || '');
  results.stateCode = setVal('input[name="inpPickupStateCode"]', loc.stateCode || '');
  results.countryCode = setVal('input[name="inpPickupCountryCode"]', loc.countryCode || 'BR');
  results.searchType = setVal('input[name="inpPickupSearchType"]', String(loc.searchType || ''));
  results.hiddenEOAG = setVal('input[name="pickupHiddenEOAG"]', loc.preferredOag || '');

  // Tentar com data-attributes ou IDs alternativos
  const allInputs = Array.from(document.querySelectorAll('input')).map(i => ({ name: i.name, id: i.id, type: i.type }));

  return { results, allInputNames: allInputs.filter(i => i.name).map(i => i.name) };
}, loc);

console.log('\n[POPULATE RESULT]', JSON.stringify(populateResult, null, 2));

// Verificar valores após preenchimento
const formAfter = await page.evaluate(() => {
  return Array.from(document.querySelectorAll('input')).map(i => ({
    name: i.name, id: i.id, type: i.type, value: i.value?.slice(0, 60)
  })).filter(i => (i.name || i.id) && i.value);
});
console.log('\n[FORM AFTER POPULATE]');
formAfter.forEach(i => console.log(`  [${i.type}] name="${i.name}" id="${i.id}" = "${i.value}"`));

// Setar datas
await page.evaluate(() => {
  const pickupDay = document.querySelector('input[name="pickupDay"]') ?? document.querySelector('#pickup-date');
  const dropoffDay = document.querySelector('input[name="dropoffDay"]') ?? document.querySelector('#dropoff-date');
  if (pickupDay) { pickupDay.value = '06/20/2026'; pickupDay.dispatchEvent(new Event('change', { bubbles: true })); }
  if (dropoffDay) { dropoffDay.value = '06/25/2026'; dropoffDay.dispatchEvent(new Event('change', { bubbles: true })); }
});

// Submit
const submitResult = await page.evaluate(() => {
  const btn = document.querySelector('button.res-submit-proxy');
  if (btn) { btn.click(); return 'clicked'; }
  return 'NOT FOUND';
});
console.log('\n[SUBMIT]', submitResult);

// Aguardar resposta
for (let i = 0; i < 40; i++) {
  await page.waitForTimeout(500);
  const url = page.url();
  if (url.includes('vehicle') || url.includes('select')) {
    console.log('[REDIRECTED TO VEHICLES]', url);
    break;
  }
}

console.log('[FINAL URL]', page.url());

await browser.close();
