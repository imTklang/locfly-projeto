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
const allNetworks = [];
page.on('response', async (res) => {
  try {
    const url = res.url();
    if (/firebase|linkedin|criteo|botmaker|gum\.|voxus|securiti|ipify|creative|mpc2|google|targeting\.|doubleclick|groovin|taboola|clarity|appsflyersdk|pips\./i.test(url)) return;
    const ct = res.headers()['content-type'] || '';
    const status = res.status();
    allNetworks.push({ status, url: url.slice(0, 100), ct: ct.split(';')[0] });
    if (ct.includes('json')) {
      const json = await res.json().catch(() => null);
      if (!json) return;
      const str = JSON.stringify(json);
      if (str.length > 50) {
        console.log('[JSON]', url.slice(0, 100), '| size:', str.length);
        if (/carro|veicul|model|grupo|tarifa|rate|prec|diaria|vehicle|car|fleet|frota|reserv|aluguel|disponib|categoria/i.test(str.slice(0, 8000))) {
          console.log('  *** VEHICLE DATA! preview:', str.slice(0, 600));
          captured.push({ url, json });
        }
      }
    }
  } catch {}
});

// Tenta URL de reservas com parâmetros
const reservaUrl = 'https://www.movida.com.br/reserva/itinerario-escolher/';
console.log('Navegando para:', reservaUrl);
try {
  await page.goto(reservaUrl, { waitUntil: 'domcontentloaded', timeout: 25000 });
} catch (e) { console.log('goto err:', e.message.slice(0, 60)); }
await page.waitForTimeout(5000);

let title = await page.title();
let url = page.url();
console.log('URL:', url.slice(0, 150));
console.log('Title:', title);

// Inputs na página de reserva
const inputs = await page.$$eval('input:not([type=hidden])', els => els.map(el => ({
  type: el.type, name: el.name, id: el.id, placeholder: el.placeholder?.slice(0, 50)
})));
console.log('Inputs:', inputs);

// Se aterrissou numa página válida, verifica network
console.log('\nRedes capturadas:');
allNetworks.forEach(n => console.log(` [${n.status}]`, n.url, '|', n.ct));

// Tenta também /reserva/
if (!title.includes('reserva') && !title.includes('Reserva') && !url.includes('reserva')) {
  console.log('\nTentando /reserva/...');
  allNetworks.length = 0;
  try {
    await page.goto('https://www.movida.com.br/reserva/', { waitUntil: 'domcontentloaded', timeout: 20000 });
  } catch {}
  await page.waitForTimeout(4000);
  title = await page.title();
  url = page.url();
  console.log('URL:', url.slice(0, 150));
  console.log('Title:', title);
  allNetworks.forEach(n => console.log(` [${n.status}]`, n.url, '|', n.ct));
}

// Tenta /busca com parâmetros
if (captured.length === 0) {
  console.log('\nTentando /busca...');
  allNetworks.length = 0;
  const urls = [
    'https://www.movida.com.br/busca?origem=GRU&retirada=2026-06-15&devolucao=2026-06-20',
    'https://www.movida.com.br/pesquisa?origem=São Paulo&retirada=2026-06-15&devolucao=2026-06-20',
    'https://www.movida.com.br/aluguel?cidade=sao-paulo&retirada=2026-06-15&devolucao=2026-06-20',
  ];
  for (const u of urls) {
    try { await page.goto(u, { waitUntil: 'domcontentloaded', timeout: 12000 }); } catch {}
    await page.waitForTimeout(2000);
    const t = await page.title();
    const finalU = page.url();
    console.log(u.slice(50, 100), '->', finalU.slice(0, 80), '|', t.slice(0, 60));
    if (captured.length > 0) break;
  }
}

console.log('\nJSON vehicle captured:', captured.length);
if (captured.length > 0) {
  captured.forEach(c => {
    console.log('URL:', c.url);
    console.log('Data:', JSON.stringify(c.json).slice(0, 800));
  });
}

await browser.close();
