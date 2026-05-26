import { launch } from 'cloakbrowser';

const browser = await launch({
  headless: true,
  locale: 'pt-BR',
  timezone: 'America/Sao_Paulo',
  humanize: true,
  args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
});

const context = await browser.newContext({
  locale: 'pt-BR',
  timezoneId: 'America/Sao_Paulo',
  viewport: { width: 1366, height: 768 },
});

const page = await context.newPage();
const jsonCalls = [];

page.on('response', async (res) => {
  try {
    const ct = res.headers()['content-type'] || '';
    if (!ct.includes('json')) return;
    const url = res.url();
    const json = await res.json().catch(() => null);
    jsonCalls.push({ url: url.slice(0, 100), keys: json ? Object.keys(json).slice(0, 5) : [] });
  } catch {}
});

console.log('Navegando para MOVIDA...');
try {
  await page.goto('https://www.movida.com.br/', { waitUntil: 'domcontentloaded', timeout: 20000 });
} catch (e) { console.log('goto timeout:', e.message); }

await page.waitForTimeout(3000);

const title = await page.title();
const url = page.url();
const bodyText = await page.evaluate(() => document.body.innerText.slice(0, 300));

console.log('Title:', title);
console.log('URL:', url);
console.log('Body preview:', bodyText.replace(/\n/g, ' '));
console.log('JSON calls:', jsonCalls.length);
jsonCalls.slice(0, 10).forEach(c => console.log(' -', c.url, '| keys:', c.keys));

// Verifica Cloudflare
const hasCloudflare = bodyText.includes('verificação de segurança') || bodyText.includes('Executando') || bodyText.includes('cf_chl');
console.log('Cloudflare bloqueado?', hasCloudflare);

// Verifica formulário
const inputs = await page.$$eval('input', els => els.map(el => ({
  type: el.type, placeholder: el.placeholder, name: el.name, id: el.id
})));
console.log('Inputs encontrados:', inputs.length);
inputs.slice(0, 8).forEach(i => console.log(' input:', JSON.stringify(i)));

await browser.close();
