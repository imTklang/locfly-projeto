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
    if (/firebase|linkedin|criteo|botmaker|google|gum\.|voxus|securiti|ipify|creative/i.test(url)) return;
    const json = await res.json().catch(() => null);
    if (!json) return;
    const str = JSON.stringify(json);
    console.log('[JSON]', url.slice(0, 120), '| size:', str.length);
    if (/carro|veicul|model|grupo|tarifa|rate|prec|diaria|vehicle|car|fleet/i.test(str.slice(0, 2000))) {
      console.log('  *** VEHICLE DATA! preview:', str.slice(0, 600));
      captured.push({ url, json });
    }
  } catch {}
});

await page.goto('https://www.movida.com.br/', { waitUntil: 'domcontentloaded', timeout: 25000 });
await page.waitForTimeout(2000);

const frame = page.frames().find(f => f.url().includes('movida.com.br'));
if (!frame) { console.log('frame não encontrado'); process.exit(1); }

// 1. Preenche loja e usa keyboard para selecionar
console.log('Preenchendo loja1...');
const lojaInput = await frame.$('input[name="loja1"]');
await lojaInput.click({ force: true }).catch(() => {});
await lojaInput.focus();
await page.keyboard.type('Guarulhos', { delay: 80 });
await page.waitForTimeout(1800);

// Conta sugestões antes de pressionar ArrowDown
const sugCount = await frame.evaluate(() => {
  const items = document.querySelectorAll('[class*="autocomplete"] li, [class*="suggestion"], [role="option"], [class*="ui-menu-item"]');
  return { count: items.length, first: items[0]?.textContent?.slice(0, 80) };
});
console.log('Sugestões:', sugCount.count, '| Primeira:', sugCount.first?.trim());

// Seleciona via JS click (ignora pointer events check)
const clicked = await frame.evaluate(() => {
  const items = document.querySelectorAll('[class*="autocomplete"] li, [class*="suggestion"], [role="option"], [class*="ui-menu-item"]');
  if (items.length > 0) {
    items[0].click();
    return true;
  }
  return false;
});
console.log('JS click na sugestão:', clicked);

if (!clicked) {
  await page.keyboard.press('ArrowDown');
  await page.waitForTimeout(300);
  await page.keyboard.press('Enter');
  console.log('Usou ArrowDown+Enter');
}
await page.waitForTimeout(1000);

// Verifica valor atual do campo
const lojaValue = await frame.$eval('input[name="loja1"]', el => el.value);
console.log('Valor loja após seleção:', lojaValue);

// 2. Verifica todos inputs depois da seleção
const inputs = await frame.$$eval('input', els => els.map(el => ({
  type: el.type, name: el.name, id: el.id, placeholder: el.placeholder?.slice(0, 40), value: el.value?.slice(0, 40)
})).filter(i => !['password', 'hidden', 'checkbox', 'radio'].includes(i.type)));
console.log('\nInputs após loja:');
inputs.forEach(i => console.log(' -', JSON.stringify(i)));

// 3. Preenche data de retirada
console.log('\nPreenchendo data retirada...');
const dataInput = await frame.$('#data_retirada, input[name="data_retirada"]');
if (dataInput) {
  await dataInput.focus();
  await page.keyboard.type('15/06/2026', { delay: 60 });
  await page.waitForTimeout(500);
  await page.keyboard.press('Tab');
  await page.waitForTimeout(500);
}

// Verifica campo devolução
const devInput = await frame.$('input[name="data_devolucao"], #data_devolucao');
if (devInput) {
  console.log('Preenchendo data devolução...');
  await devInput.focus();
  await page.keyboard.type('20/06/2026', { delay: 60 });
  await page.waitForTimeout(500);
}

// 4. Busca botão submit
const btns = await frame.$$eval('button, input[type="submit"]', els => els.map(el => ({
  text: el.textContent?.trim().slice(0, 50),
  type: el.type,
  class: el.className?.slice(0, 60),
  disabled: el.disabled,
})));
console.log('\nBotões encontrados:');
btns.forEach(b => console.log(' -', JSON.stringify(b)));

// Clica em botão de busca
const submitted = await frame.evaluate(() => {
  const btn = Array.from(document.querySelectorAll('button, input[type="submit"]')).find(el =>
    /buscar|ver pre|reservar|pesquisar|search/i.test(el.textContent || '')
  );
  if (btn) { btn.click(); return btn.textContent?.trim(); }
  const form = document.querySelector('form');
  if (form) { form.submit(); return 'form.submit()'; }
  return null;
});
console.log('\nSubmit result:', submitted);

console.log('\nAguardando resposta API (12s)...');
await page.waitForTimeout(12000);

const finalUrl = page.url();
const finalTitle = await page.title();
console.log('\nURL final:', finalUrl.slice(0, 150));
console.log('Title:', finalTitle);
console.log('JSON vehicle captured:', captured.length);
if (captured.length > 0) {
  captured.forEach(c => {
    console.log('\n=== CAPTURE ===');
    console.log('URL:', c.url.slice(0, 120));
    console.log('Data:', JSON.stringify(c.json).slice(0, 600));
  });
}

await browser.close();
