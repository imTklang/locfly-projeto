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
    const json = await res.json().catch(() => null);
    if (!json) return;
    const str = JSON.stringify(json).slice(0, 500);
    if (/carro|veicul|model|grupo|tarifa|rate|prec|diaria/i.test(str) && !/firebase|linkedin|criteo|botmaker/i.test(url)) {
      console.log('[JSON]', url.slice(0, 120));
      console.log('  preview:', str.slice(0, 300));
      captured.push({ url, json });
    }
  } catch {}
});

await page.goto('https://www.movida.com.br/', { waitUntil: 'networkidle', timeout: 30000 });
await page.waitForTimeout(2000);

// Verifica iframes
const iframes = await page.$$('iframe');
console.log('Iframes:', iframes.length);
for (const iframe of iframes) {
  const src = await iframe.getAttribute('src');
  console.log('  iframe src:', src?.slice(0, 100));
}

// Tenta acessar o frame com o form
const frames = page.frames();
console.log('\nTotal frames:', frames.length);
for (const frame of frames) {
  const url = frame.url();
  if (url !== 'about:blank' && url !== '') {
    console.log('  frame url:', url.slice(0, 100));
    const inputs = await frame.$$eval('input:not([type=hidden])', 
      els => els.map(el => ({ type: el.type, name: el.name, id: el.id, placeholder: el.placeholder?.slice(0, 40) }))
    ).catch(() => []);
    if (inputs.length > 0) {
      console.log('  inputs em frame:', inputs.length);
      inputs.forEach(i => console.log('    -', JSON.stringify(i)));
    }
  }
}

// Se tem frame com loja1, preenche
let targetFrame = null;
for (const frame of frames) {
  const hasLoja = await frame.$('input[name="loja1"]').catch(() => null);
  if (hasLoja) { targetFrame = frame; break; }
}

if (targetFrame) {
  console.log('\n✓ Frame com loja1 encontrado:', targetFrame.url().slice(0, 80));
  await targetFrame.fill('input[name="loja1"]', 'São Paulo');
  await page.waitForTimeout(1500);
  
  // Verifica sugestões
  const sugs = await targetFrame.$$eval('[class*="autocomplete"] li, [class*="suggestion"]', 
    els => els.map(el => el.textContent?.slice(0, 80).trim())
  ).catch(() => []);
  console.log('Sugestões:', sugs);
} else {
  console.log('\n✗ Nenhum frame com loja1 — tentando clique por coordenada...');
  // Click na posição do input baseado na bbox anterior
  await page.mouse.click(262 + 385, 203 + 17);
  await page.waitForTimeout(500);
  await page.keyboard.type('São Paulo');
  await page.waitForTimeout(1500);
  
  const bodyText = await page.evaluate(() => document.body.innerText.slice(0, 500));
  console.log('Body após typing:', bodyText.replace(/\n/g, ' ').slice(0, 200));
}

await page.waitForTimeout(3000);
console.log('\nJSON vehicle captured:', captured.length);
await browser.close();
