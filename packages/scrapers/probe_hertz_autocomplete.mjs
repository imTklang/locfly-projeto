// Probe: fluxo completo de autocomplete + datas + submit no Hertz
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
  if (!ct.includes('json') && !ct.includes('text/plain')) return;
  if (/(analytics|fonts|doubleclick|gtm|amplitude|securiti|stripe|adnxs|rb_bf|sodar)/i.test(url)) return;
  try {
    const body = await res.text();
    allJson.push({ status: res.status(), url, body });
    const shortBody = body.slice(0, 500);
    if (url.includes('itinerary') || url.includes('vehicle') || url.includes('rate') || url.includes('autocomplete') || url.includes('location') || url.includes('lookup')) {
      console.log(`\n[🎯 JSON ${res.status()}] ${url}`);
      console.log(shortBody);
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

// ── 1. Autocomplete da localização ──
const locInput = page.locator('input[name="pickupLocation"], #pickup-location').first();
await locInput.click();
await page.waitForTimeout(300);
await locInput.pressSequentially('Guarulhos', { delay: 100 });
console.log('[LOC] typed Guarulhos');

// Aguardar dropdown (até 8s)
let dropdownSel = null;
const dropdownSelectors = [
  'ul.ui-autocomplete li', '.ui-menu-item', '.autocomplete-item',
  '[class*="autocomplete"] li', '[class*="suggestion"] li',
  '[role="option"]', '[role="listbox"] li',
];
for (let i = 0; i < 16; i++) {
  await page.waitForTimeout(500);
  for (const sel of dropdownSelectors) {
    const n = await page.locator(sel).count();
    if (n > 0) { dropdownSel = sel; break; }
  }
  if (dropdownSel) break;
}

console.log('[DROPDOWN]', dropdownSel, '→ encontrado?', !!dropdownSel);

if (dropdownSel) {
  const items = await page.locator(dropdownSel).all();
  console.log(`[DROPDOWN ITEMS] ${items.length}`);
  for (let i = 0; i < Math.min(items.length, 5); i++) {
    const t = await items[i].textContent().catch(() => '');
    console.log(`  [${i}] ${t?.trim().slice(0, 80)}`);
  }
  // Clicar no primeiro resultado aeroporto / primeiro disponível
  let clicked = false;
  for (const item of items) {
    const t = await item.textContent().catch(() => '');
    if (/guarulhos|gru|aeroporto|airport/i.test(t || '')) {
      await item.click();
      console.log('[LOC] selecionado:', t?.trim().slice(0, 60));
      clicked = true;
      break;
    }
  }
  if (!clicked) {
    await items[0].click();
    const t = await items[0].textContent().catch(() => '');
    console.log('[LOC] selecionado (fallback):', t?.trim().slice(0, 60));
  }
} else {
  // Tentar Enter como fallback
  await page.keyboard.press('ArrowDown');
  await page.waitForTimeout(300);
  await page.keyboard.press('Enter');
  console.log('[LOC] Enter pressionado (sem dropdown visível)');
}

await page.waitForTimeout(2000);

// ── 2. Preencher datas ──
// Setar campos hidden diretamente (já com localização resolvida)
await page.evaluate(() => {
  const pickupDay = document.querySelector('input[name="pickupDay"]');
  const dropoffDay = document.querySelector('input[name="dropoffDay"]');
  if (pickupDay) { pickupDay.value = '07/15/2026'; pickupDay.dispatchEvent(new Event('change', { bubbles: true })); }
  if (dropoffDay) { dropoffDay.value = '07/20/2026'; dropoffDay.dispatchEvent(new Event('change', { bubbles: true })); }
});

// Verificar estado do form após autocomplete + datas
const formState = await page.evaluate(() => ({
  pickupLocation: document.querySelector('input[name="pickupLocation"]')?.value,
  pickupDay: document.querySelector('input[name="pickupDay"]')?.value,
  dropoffDay: document.querySelector('input[name="dropoffDay"]')?.value,
  allHidden: Array.from(document.querySelectorAll('input[type="hidden"]'))
    .map(i => ({ name: i.name, value: i.value?.slice(0, 40) }))
    .filter(i => i.name && i.value),
}));
console.log('\n[FORM STATE]', JSON.stringify(formState, null, 2));

await page.waitForTimeout(500);

// ── 3. Submit ──
await page.evaluate(() => {
  const btn = document.querySelector('button.res-submit-proxy') ?? document.querySelector('button.res-submit');
  if (btn) btn.click();
});
console.log('[SUBMIT] res-submit-proxy clicked');

// Esperar resposta do itinerary/vehicles (até 20s)
let vehicleRes = null;
for (let i = 0; i < 40; i++) {
  await page.waitForTimeout(500);
  vehicleRes = allJson.find(r => r.url.includes('itinerary/vehicles'));
  if (vehicleRes) break;
}

console.log('\n[URL FINAL]', page.url());

if (vehicleRes) {
  console.log(`\n[itinerary/vehicles STATUS] ${vehicleRes.status}`);
  console.log(vehicleRes.body.slice(0, 3000));
  writeFileSync('/tmp/hertz_vehicles_v2.json', vehicleRes.body);
  console.log('[SAVED] /tmp/hertz_vehicles_v2.json');

  try {
    const p = JSON.parse(vehicleRes.body);
    console.log('\n[TOP KEYS]', Object.keys(p));

    // Buscar array de veículos recursivamente
    const findVehicleArr = (obj, path = '', depth = 0) => {
      if (depth > 5 || !obj || typeof obj !== 'object') return;
      if (Array.isArray(obj)) {
        if (obj.length > 0 && typeof obj[0] === 'object') {
          const first = obj[0];
          const keys = Object.keys(first);
          const hasPrice = keys.some(k => /price|rate|daily|tariff|amount|valor/i.test(k));
          if (hasPrice) {
            console.log(`\n[VEHICLE ARRAY] at ${path} (${obj.length} items)`);
            console.log('Keys:', keys);
            console.log('First item:', JSON.stringify(first, null, 2).slice(0, 800));
            return obj;
          }
        }
        return;
      }
      for (const [k, v] of Object.entries(obj)) findVehicleArr(v, `${path}.${k}`, depth + 1);
    };
    findVehicleArr(p);
  } catch(e) { console.log('[PARSE ERROR]', e.message); }
} else {
  console.log('\n[itinerary/vehicles] NÃO capturado. Todos os JSON capturados:');
  allJson.forEach(r => {
    if (/(banner|navigation|policy|footer|cookie|stripe|securiti|geo\/location|A-thou|sodar)/i.test(r.url)) return;
    console.log(`  [${r.status}] ${r.url.slice(0, 100)}`);
  });
}

await browser.close();
