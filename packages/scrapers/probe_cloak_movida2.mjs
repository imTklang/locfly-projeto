import { launch } from 'cloakbrowser';

const browser = await launch({
  headless: true,
  locale: 'pt-BR',
  timezone: 'America/Sao_Paulo',
  humanize: true,
  args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
});
const context = await browser.newContext({ locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', viewport: { width: 1366, height: 768 } });
const page = await context.newPage();
const captured = [];

page.on('response', async (res) => {
  try {
    const ct = res.headers()['content-type'] || '';
    if (!ct.includes('json')) return;
    const url = res.url();
    const json = await res.json().catch(() => null);
    if (!json) return;
    const str = JSON.stringify(json);
    // Busca chaves de veículo
    if (/veicul|vehicle|carro|modelo|model|grupo|group|tarifa|rate|preco|price|diaria/i.test(str.slice(0, 500))) {
      console.log('[JSON]', url.slice(0, 100));
      console.log('  keys:', Object.keys(json instanceof Array ? (json[0] || {}) : json).slice(0, 10));
      captured.push({ url, json });
    }
  } catch {}
});

// Testa URL de busca direta
const searchUrl = 'https://www.movida.com.br/locacao-de-veiculos?origem=S%C3%A3o+Paulo&retirada=2026-06-15&devolucao=2026-06-20';
console.log('Navegando para:', searchUrl);
try {
  await page.goto(searchUrl, { waitUntil: 'domcontentloaded', timeout: 20000 });
} catch (e) { console.log('timeout goto:', e.message.slice(0, 80)); }

await page.waitForTimeout(5000);
const title = await page.title();
const url2 = page.url();
const status = await page.evaluate(() => ({
  title: document.title,
  h1: document.querySelector('h1')?.textContent?.slice(0, 100),
  bodyLength: document.body.innerText.length,
  bodyStart: document.body.innerText.slice(0, 200).replace(/\n/g, ' '),
}));

console.log('Title:', title, '| URL:', url2.slice(0, 100));
console.log('H1:', status.h1);
console.log('Body:', status.bodyStart);
console.log('JSON capturados com dados de veículo:', captured.length);

if (captured.length === 0) {
  // Tenta também a home e preenche form
  console.log('\n--- Tentando home + form ---');
  await page.goto('https://www.movida.com.br/', { waitUntil: 'domcontentloaded', timeout: 20000 });
  await page.waitForTimeout(2000);
  
  // Verifica inputs de busca
  const allInputs = await page.$$eval('input:not([type=hidden]):not([type=password]):not([type=checkbox])', 
    els => els.map(el => ({ type: el.type, placeholder: el.placeholder, name: el.name, id: el.id, class: el.className.slice(0, 50) }))
  );
  console.log('Inputs visíveis:', allInputs.length);
  allInputs.forEach(i => console.log(' -', JSON.stringify(i)));
}

await browser.close();
