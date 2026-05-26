import { launch } from 'cloakbrowser';

const browser = await launch({
  headless: true,
  locale: 'pt-BR',
  timezone: 'America/Sao_Paulo',
  humanize: true,
  args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
});
const context = await browser.newContext({ locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', viewport: { width: 1920, height: 1080 } });
const page = await context.newPage();

const captured = [];
page.on('response', async (res) => {
  try {
    const ct = res.headers()['content-type'] || '';
    if (!ct.includes('json')) return;
    const url = res.url();
    if (/firebase|linkedin|criteo|botmaker|google|gum\.|voxus|securiti/i.test(url)) return;
    const json = await res.json().catch(() => null);
    if (!json) return;
    const str = JSON.stringify(json);
    console.log('[JSON]', url.slice(0, 120), '| size:', str.length, '| keys:', Object.keys(json instanceof Array ? (json[0] || {}) : json).slice(0, 8));
    if (/carro|veicul|model|grupo|tarifa|rate|prec|diaria|vehicle|car|fleet/i.test(str.slice(0, 1000))) {
      console.log('  *** VEHICLE DATA! preview:', str.slice(0, 400));
      captured.push({ url, json });
    }
  } catch {}
});

await page.goto('https://www.movida.com.br/', { waitUntil: 'networkidle', timeout: 30000 });
await page.waitForTimeout(2000);

const frame = page.frames().find(f => f.url().includes('movida.com.br') && f.url() !== '');
if (!frame) { console.log('frame não encontrado'); process.exit(1); }

// 1. Preenche loja
console.log('Preenchendo loja...');
await frame.fill('input[name="loja1"]', 'Guarulhos');
await page.waitForTimeout(1500);

// Clica na primeira sugestão
const firstSug = await frame.$('[class*="autocomplete"] li:first-child, [class*="suggestion"]:first-child, [class*="ui-menu-item"]:first-child');
if (firstSug) {
  const text = await firstSug.textContent();
  console.log('Clicando em:', text?.trim().slice(0, 60));
  await firstSug.click();
} else {
  const options = await frame.$$('[role="option"]');
  if (options.length > 0) {
    const text = await options[0].textContent();
    console.log('Clicando option:', text?.trim().slice(0, 60));
    await options[0].click();
  } else {
    await frame.keyboard.press('ArrowDown');
    await frame.keyboard.press('Enter');
    console.log('Usou keyboard');
  }
}
await page.waitForTimeout(1000);

// 2. Verifica todos os inputs após seleção de loja
const allInputs = await frame.$$eval('input', els => els.map(el => ({
  type: el.type, name: el.name, id: el.id, placeholder: el.placeholder, value: el.value?.slice(0, 30)
})).filter(i => !['password', 'hidden', 'checkbox', 'radio'].includes(i.type)));
console.log('\nInputs visíveis após loja:');
allInputs.forEach(i => console.log(' -', JSON.stringify(i)));

// 3. Preenche data de retirada
console.log('\nPreenchendo datas...');
await frame.fill('#data_retirada', '15/06/2026').catch(async () => {
  await frame.fill('input[name="data_retirada"]', '15/06/2026');
});
await page.waitForTimeout(500);
await frame.keyboard.press('Tab');
await page.waitForTimeout(500);

const devInput = await frame.$('input[name="data_devolucao"], #data_devolucao, input[placeholder*="devolu"]');
if (devInput) {
  const devName = await devInput.getAttribute('name') || await devInput.getAttribute('id');
  console.log('Input devolução:', devName);
  await devInput.fill('20/06/2026');
  await page.waitForTimeout(500);
}

// 4. Submete
const btn = await frame.$('button[type="submit"], button:has-text("Buscar"), button:has-text("Ver preços"), input[type="submit"]');
if (btn) {
  const btnText = await btn.textContent();
  console.log('Clicando botão:', btnText?.trim());
  await btn.click();
} else {
  console.log('Botão não encontrado, pressionando Enter');
  await frame.keyboard.press('Enter');
}

console.log('\nAguardando resposta API...');
await page.waitForTimeout(10000);

const finalUrl = page.url();
console.log('\nURL final:', finalUrl.slice(0, 150));
console.log('JSON vehicle captured:', captured.length);
if (captured.length > 0) {
  const first = captured[0];
  console.log('URL:', first.url.slice(0, 120));
  console.log('Data preview:', JSON.stringify(first.json).slice(0, 500));
}

await browser.close();
