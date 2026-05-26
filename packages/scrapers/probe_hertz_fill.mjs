// Probe: fill() + interceptar REQUEST completo do itinerary/vehicles
import { launch } from 'cloakbrowser';
import { writeFileSync } from 'fs';

const browser = await launch({
  headless: true, locale: 'pt-BR', timezone: 'America/Sao_Paulo',
  humanize: true, args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
});
const ctx = await browser.newContext({ locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', viewport: { width: 1366, height: 768 } });
const page = await ctx.newPage();

// Capturar REQUESTs (para ver o POST body)
page.on('request', req => {
  const url = req.url();
  if (/(itinerary|vehicle|rate|autocomplete|location|suggest)/i.test(url)) {
    console.log(`\n[REQUEST ${req.method()}] ${url}`);
    const pd = req.postData();
    if (pd) console.log('  POST body:', pd.slice(0, 500));
    console.log('  Headers:', JSON.stringify(req.headers(), null, 2).slice(0, 400));
  }
});

// Capturar RESPONSEs
const allJson = [];
page.on('response', async res => {
  const url = res.url();
  const ct = res.headers()['content-type'] || '';
  if (!ct.includes('json')) return;
  if (/(analytics|fonts|doubleclick|gtm|amplitude|securiti|stripe|adnxs|rb_bf|sodar)/i.test(url)) return;
  try {
    const body = await res.text();
    allJson.push({ status: res.status(), url, body });
    if (/(itinerary|vehicle|autocomplete|suggest|location)/i.test(url)) {
      console.log(`\n[RESPONSE ${res.status()}] ${url}`);
      console.log(body.slice(0, 2000));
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

// ── Tentar fill() com o código de aeroporto direto ──
const locator = page.locator('#pickup-location');
await locator.click();
await page.waitForTimeout(500);
await locator.fill('GRU');
await page.waitForTimeout(3000);

// Verificar valor e dropdown
const inputVal = await locator.inputValue().catch(() => '');
console.log('\n[INPUT VALUE após fill("GRU")]:', inputVal);

// Procurar dropdown
const dropdownFound = await page.evaluate(() => {
  const selectors = ['ul.ui-autocomplete li', '.ui-menu-item', '[role="option"]', '[role="listbox"] li', '[class*="autocomplete"] li'];
  for (const sel of selectors) {
    const els = document.querySelectorAll(sel);
    if (els.length > 0) return { sel, items: Array.from(els).slice(0, 5).map(e => e.textContent?.trim().slice(0, 60)) };
  }
  // Verificar se tem algo visível relacionado ao campo
  const inp = document.querySelector('#pickup-location');
  return { sel: null, nextSibling: inp?.nextElementSibling?.className, parentSiblings: inp?.closest('[class]')?.innerHTML?.slice(0, 200) };
});
console.log('[DROPDOWN CHECK]', JSON.stringify(dropdownFound, null, 2));

// ── Se sem dropdown, tentar com "Guarulhos" ──
await locator.fill('');
await page.waitForTimeout(300);
await locator.fill('Guarulhos');
await page.waitForTimeout(4000);
const inputVal2 = await locator.inputValue().catch(() => '');
console.log('\n[INPUT VALUE após fill("Guarulhos")]:', inputVal2);

const dropdownFound2 = await page.evaluate(() => {
  const selectors = ['ul.ui-autocomplete', '.ui-autocomplete', '[role="listbox"]', '[role="option"]', '[class*="autocomplete"]'];
  const results = {};
  for (const sel of selectors) {
    const el = document.querySelector(sel);
    if (el) results[sel] = { visible: window.getComputedStyle(el).display !== 'none', text: el.textContent?.slice(0, 100) };
  }
  return results;
});
console.log('[DROPDOWN 2]', JSON.stringify(dropdownFound2, null, 2));

// ── Configurar datas via hidden fields ──
await page.evaluate(() => {
  const pickupDay = document.querySelector('input[name="pickupDay"]');
  const dropoffDay = document.querySelector('input[name="dropoffDay"]');
  if (pickupDay) pickupDay.value = '07/15/2026';
  if (dropoffDay) dropoffDay.value = '07/20/2026';
});

// Form state final antes do submit
const formFinal = await page.evaluate(() => ({
  pickupLocation: document.querySelector('#pickup-location')?.value,
  pickupDay: document.querySelector('input[name="pickupDay"]')?.value,
  dropoffDay: document.querySelector('input[name="dropoffDay"]')?.value,
}));
console.log('\n[FORM FINAL]', JSON.stringify(formFinal));

// ── Submit ──
await page.evaluate(() => {
  const btn = document.querySelector('button.res-submit-proxy') ?? document.querySelector('button.res-submit');
  if (btn) btn.click();
});
console.log('[SUBMIT] clicked');

await page.waitForTimeout(10000);
console.log('[URL FINAL]', page.url());

// Tentar também vehicleselectcontroller.do diretamente
console.log('\n[DIRECT URL TEST] tentando vehicleselectcontroller.do...');
const directPage = await ctx.newPage();
directPage.on('response', async res => {
  const url = res.url();
  if (/(itinerary|vehicle|rate)/i.test(url)) {
    const ct = res.headers()['content-type'] || '';
    try {
      const body = await res.text();
      console.log(`[DIRECT ${res.status()}] ${url.slice(0, 100)}`);
      console.log(body.slice(0, 500));
    } catch {}
  }
});

// URL de seleção de veículo direto (sem passar pelo form)
const directUrl = 'https://www.hertz.com/rentacar/vehicleselectcontroller.do?RETURN_PATH=%2Frentacar%2Freservation%2F%3FcountryCode%3DBR&countryCode=BR&displayCategoryKey=VN&locCode=GRUA&rateCategory=TIME&rateId=IRAC&rateType=DLY&reservationDate=07%2F15%2F2026&returnDate=07%2F20%2F2026&reserveMe=false';
console.log('[GOTO DIRECT]', directUrl.slice(0, 100));
try {
  await directPage.goto(directUrl, { waitUntil: 'domcontentloaded', timeout: 20000 });
} catch {}
await page.waitForTimeout(5000);
const directContent = await directPage.evaluate(() => ({
  url: location.href,
  heading: document.querySelector('h1,h2')?.textContent?.trim().slice(0, 80),
  snippet: document.body?.innerText?.slice(0, 400),
}));
console.log('[DIRECT RESULT]', JSON.stringify(directContent, null, 2));

writeFileSync('/tmp/hertz_probe_fill_results.json', JSON.stringify({ allJson }, null, 2));
await browser.close();
