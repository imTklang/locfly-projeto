// Probe: interceptar POST body completo do itinerary/vehicles + inspecionar DOM do form
import { launch } from 'cloakbrowser';
import { writeFileSync } from 'fs';

const browser = await launch({
  headless: true, locale: 'pt-BR', timezone: 'America/Sao_Paulo',
  humanize: true, args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
});
const ctx = await browser.newContext({ locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', viewport: { width: 1366, height: 768 } });
const page = await ctx.newPage();

// Interceptar TODOS os requests para itinerary/vehicles (incluindo POST body)
page.on('request', req => {
  const url = req.url();
  if (url.includes('itinerary/vehicles') || url.includes('itinerary/rates')) {
    console.log(`\n[REQUEST ${req.method()}] ${url}`);
    const pd = req.postData();
    if (pd) console.log('[POST BODY]', pd);
    console.log('[HEADERS]', JSON.stringify({
      'content-type': req.headers()['content-type'],
      'x-requested-with': req.headers()['x-requested-with'],
      cookie: req.headers()['cookie']?.slice(0, 100),
    }));
  }
});

page.on('response', async res => {
  const url = res.url();
  if (url.includes('itinerary/vehicles') || url.includes('itinerary/rates')) {
    const body = await res.text().catch(() => '');
    console.log(`\n[RESPONSE ${res.status()}] ${url}`);
    console.log(body.slice(0, 3000));
    writeFileSync('/tmp/hertz_itinerary_response.json', body);
  }
});
page.on('framenavigated', frame => {
  if (frame === page.mainFrame()) console.log('[NAV]', frame.url().slice(0, 100));
});

await page.goto('https://www.hertz.com/rentacar/reservation/?countryCode=BR', {
  waitUntil: 'domcontentloaded', timeout: 30000,
});
await page.waitForTimeout(6000);

// Inspecionar estrutura completa do form (TODOS os inputs)
const formStructure = await page.evaluate(() => {
  const form = document.querySelector('form#res-form') ?? document.querySelector('form');
  if (!form) return { error: 'no form found' };
  const inputs = Array.from(form.querySelectorAll('input, select, textarea')).map(el => ({
    tag: el.tagName,
    type: el.type,
    name: el.name,
    id: el.id,
    value: el.value?.slice(0, 50),
    readonly: el.readOnly,
    disabled: el.disabled,
    hidden: el.type === 'hidden',
  }));
  return { action: form.action, method: form.method, inputs };
});
console.log('[FORM STRUCTURE]', JSON.stringify(formStructure, null, 2).slice(0, 3000));

// Setar locação via native setter
await page.evaluate(() => {
  const inp = document.querySelector('#pickup-location');
  if (!inp) return;
  const nativeSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
  if (nativeSetter) {
    nativeSetter.call(inp, 'GRUA');
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    inp.dispatchEvent(new Event('change', { bubbles: true }));
  }
});
await page.waitForTimeout(3000); // esperar WordWheel + possível dropdown

// Verificar se algum hidden field foi populado após autocomplete
const afterAutocomplete = await page.evaluate(() => {
  return Array.from(document.querySelectorAll('input')).map(i => ({
    name: i.name, id: i.id, type: i.type, value: i.value?.slice(0, 60)
  })).filter(i => (i.name || i.id) && i.value);
});
console.log('\n[ALL INPUTS WITH VALUES after autocomplete]');
afterAutocomplete.forEach(i => console.log(`  [${i.type}] name="${i.name}" id="${i.id}" = "${i.value}"`));

// Setar datas
await page.evaluate(() => {
  const setInput = (sel, val) => {
    const el = document.querySelector(sel);
    if (!el) return;
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
    if (setter) setter.call(el, val);
    else el.value = val;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  };
  // Tentar vários seletores para os campos de data
  setInput('input[name="pickupDay"]', '06/20/2026');
  setInput('input[name="dropoffDay"]', '06/25/2026');
  setInput('#pickupDate', '06/20/2026');
  setInput('#dropoffDate', '06/25/2026');
  setInput('#res-pickup-date', '06/20/2026');
  setInput('#res-dropoff-date', '06/25/2026');
});

// Verificar estado final do form
const finalState = await page.evaluate(() => {
  return Array.from(document.querySelectorAll('input')).map(i => ({
    name: i.name, id: i.id, type: i.type, value: i.value?.slice(0, 60)
  })).filter(i => (i.name || i.id) && i.value);
});
console.log('\n[FINAL FORM STATE]');
finalState.forEach(i => console.log(`  [${i.type}] name="${i.name}" id="${i.id}" = "${i.value}"`));

// Submit
const clickResult = await page.evaluate(() => {
  const btn = document.querySelector('button.res-submit-proxy');
  if (btn) { btn.click(); return 'clicked res-submit-proxy'; }
  const allBtns = Array.from(document.querySelectorAll('button')).map(b => b.className + '|' + b.textContent?.trim().slice(0, 20));
  return 'NO BTN: ' + JSON.stringify(allBtns.slice(0, 5));
});
console.log('\n[SUBMIT]', clickResult);

// Aguardar
for (let i = 0; i < 30; i++) {
  await page.waitForTimeout(500);
  const url = page.url();
  if (url.includes('vehicle') || url.includes('select-car')) {
    console.log('[REDIRECTED]', url);
    break;
  }
}

console.log('[FINAL URL]', page.url());

await browser.close();
