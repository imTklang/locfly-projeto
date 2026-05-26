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
const allJsonUrls = [];
page.on('response', async (res) => {
  try {
    const ct = res.headers()['content-type'] || '';
    if (!ct.includes('json')) return;
    const url = res.url();
    if (/firebase|linkedin|criteo|botmaker|google|gum\.|voxus|securiti|ipify|creative|mpc2/i.test(url)) return;
    const json = await res.json().catch(() => null);
    if (!json) return;
    const str = JSON.stringify(json);
    allJsonUrls.push(url.slice(0, 100));
    if (/carro|veicul|model|grupo|tarifa|rate|prec|diaria|vehicle|car|fleet|frota|reserv|aluguel/i.test(str.slice(0, 3000))) {
      console.log('  *** VEHICLE DATA!', url.slice(0, 120));
      console.log('  preview:', str.slice(0, 500));
      captured.push({ url, json });
    }
  } catch {}
});

await page.goto('https://www.movida.com.br/', { waitUntil: 'domcontentloaded', timeout: 25000 });
// Espera 5s para Angular inicializar
await page.waitForTimeout(5000);

const frame = page.frames().find(f => f.url().includes('movida.com.br'));

// Inspeciona o HTML ao redor do input loja1 (5 níveis acima)
const formContext = await frame.evaluate(() => {
  const el = document.querySelector('input[name="loja1"]');
  if (!el) return 'NOT FOUND';
  let p = el;
  for (let i = 0; i < 6; i++) p = p.parentElement || p;
  return p.outerHTML.replace(/\s+/g, ' ').slice(0, 3000);
});
console.log('\n=== Form context (loja1 parent x6) ===');
console.log(formContext.slice(0, 2000));

// Encontra o botão correto de busca (próximo ao loja1)
const searchBtn = await frame.evaluate(() => {
  const input = document.querySelector('input[name="loja1"]');
  if (!input) return null;
  // Sobe até um container que contenha botão de busca
  let p = input;
  for (let i = 0; i < 10; i++) {
    p = p.parentElement;
    if (!p) break;
    const btn = p.querySelector('button[type="submit"], button.buscar, button.confirm-btn, [class*="buscar"], [class*="search-btn"]');
    if (btn) return { tag: btn.tagName, text: btn.textContent?.trim().slice(0, 60), class: btn.className?.slice(0, 80), id: btn.id };
  }
  return null;
});
console.log('\nBotão de busca próximo a loja1:', searchBtn);

// Data inputs e seus contextos
const dateContext = await frame.evaluate(() => {
  const dates = Array.from(document.querySelectorAll('input[name*="data"], input[id*="data"], input[placeholder*="Data"], input[placeholder*="data"]'));
  return dates.map(el => ({
    name: el.name, id: el.id, type: el.type, placeholder: el.placeholder,
    parentClass: el.parentElement?.className?.slice(0, 80),
    grandparentClass: el.parentElement?.parentElement?.className?.slice(0, 80),
  }));
});
console.log('\nDate inputs:', dateContext);

await browser.close();
