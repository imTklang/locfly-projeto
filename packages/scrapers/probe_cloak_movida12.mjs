import { launch } from 'cloakbrowser';

const browser = await launch({
  headless: true,
  locale: 'pt-BR',
  timezone: 'America/Sao_Paulo',
  humanize: true,
  args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
});

// Mobile viewport
const context = await browser.newContext({
  locale: 'pt-BR',
  timezoneId: 'America/Sao_Paulo',
  viewport: { width: 390, height: 844 },
  userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
});
const page = await context.newPage();

const captured = [];
page.on('response', async (res) => {
  try {
    const ct = res.headers()['content-type'] || '';
    if (!ct.includes('json')) return;
    const url = res.url();
    if (/firebase|linkedin|criteo|botmaker|gum\.|voxus|securiti|ipify|creative|mpc2|google\.com|targeting\.|doubleclick|groovin/i.test(url)) return;
    const json = await res.json().catch(() => null);
    if (!json) return;
    const str = JSON.stringify(json);
    if (str.length > 100) {
      console.log('[JSON]', url.slice(0, 100), '| size:', str.length);
      if (/carro|veicul|model|grupo|tarifa|rate|prec|diaria|vehicle|car|fleet|frota|reserv|aluguel|disponib/i.test(str.slice(0, 5000))) {
        console.log('  *** VEHICLE DATA! preview:', str.slice(0, 500));
        captured.push({ url, json });
      }
    }
  } catch {}
});

await page.goto('https://www.movida.com.br/', { waitUntil: 'domcontentloaded', timeout: 25000 });
await page.waitForTimeout(5000);

// Botões visíveis em mobile
const visibleBtns = await page.evaluate(() =>
  Array.from(document.querySelectorAll('button, input[type="submit"]')).filter(b => {
    const s = window.getComputedStyle(b);
    return s.display !== 'none' && s.visibility !== 'hidden';
  }).map(b => ({ text: b.textContent?.trim().slice(0, 50), class: b.className?.slice(0, 80) }))
);
console.log('Botões visíveis em mobile:', visibleBtns.filter(b => b.text?.length));

// Fill loja1
const lojaEl = await page.$('input[name="loja1"]');
if (lojaEl) {
  await page.evaluate(el => {
    el.focus();
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(el, 'Guarulhos');
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true }));
  }, lojaEl);
  await page.waitForTimeout(1800);

  const sug = await page.$('[class*="autocomplete"] li, [class*="suggestion"], [role="option"]');
  if (sug) {
    const sugText = await sug.textContent();
    console.log('Selecionando:', sugText?.trim().slice(0, 80));
    await page.evaluate(el => el.click(), sug);
  } else {
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    console.log('Keyboard seleção');
  }
  await page.waitForTimeout(1000);
}

// Fill data
const dataEl = await page.$('#data_retirada, input[name="data_retirada"]');
if (dataEl) {
  await page.evaluate(el => {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(el, '15/06/2026');
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }, dataEl);
  console.log('Data preenchida');
  await page.waitForTimeout(500);
}

// Encontra e clica Buscar via JS
const clicked = await page.evaluate(() => {
  const btn = Array.from(document.querySelectorAll('button, input[type="submit"]')).find(b => {
    const s = window.getComputedStyle(b);
    return s.display !== 'none' && /buscar|pesquisar|ver pre|search/i.test(b.textContent || b.value || '');
  });
  if (btn) { btn.click(); return btn.textContent?.trim() || btn.value; }
  return null;
});
console.log('Clicked:', clicked);

await page.waitForTimeout(15000);

const finalUrl = page.url();
const finalTitle = await page.title();
console.log('\nURL final:', finalUrl.slice(0, 150));
console.log('Title:', finalTitle);
console.log('JSON captured:', captured.length);
captured.forEach(c => {
  console.log(' URL:', c.url.slice(0, 120));
  console.log(' Data:', JSON.stringify(c.json).slice(0, 500));
});

// Se ainda sem dados, tenta diretamente via MOVIDA API
if (captured.length === 0) {
  console.log('\n--- Tentando API direta ---');
  // Verifica requests que o site faz
  const reqs = await page.evaluate(() => {
    // Tenta pegar requests do performance API
    const entries = performance.getEntriesByType('resource');
    return entries
      .filter(e => e.initiatorType === 'xmlhttprequest' || e.initiatorType === 'fetch')
      .map(e => e.name)
      .slice(0, 30);
  });
  console.log('XHR/Fetch requests:', reqs);
}

await browser.close();
