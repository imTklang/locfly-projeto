import { launch } from 'cloakbrowser';

const browser = await launch({
  headless: false,  // headed para ver o que está acontecendo
  locale: 'pt-BR',
  timezone: 'America/Sao_Paulo',
  humanize: true,
  args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--window-size=1920,1080'],
});
const context = await browser.newContext({ locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', viewport: { width: 1920, height: 1080 } });
const page = await context.newPage();

const captured = [];
page.on('response', async (res) => {
  try {
    const ct = res.headers()['content-type'] || '';
    if (!ct.includes('json')) return;
    const url = res.url();
    if (/movida/i.test(url) || /api/i.test(url)) {
      const json = await res.json().catch(() => null);
      if (!json) return;
      const str = JSON.stringify(json).slice(0, 300);
      if (/carro|veicul|model|group|tarifa|rate|prec|diaria|group/i.test(str)) {
        console.log('[JSON]', url.slice(0, 120));
        console.log('  preview:', str.slice(0, 200));
        captured.push({ url, json });
      }
    }
  } catch {}
});

await page.goto('https://www.movida.com.br/', { waitUntil: 'networkidle', timeout: 30000 });
await page.waitForTimeout(2000);

// HTML do elemento ao redor de loja1
const lojaContext = await page.evaluate(() => {
  const el = document.querySelector('input[name="loja1"]');
  if (!el) return 'NOT FOUND';
  let parent = el.parentElement;
  for (let i = 0; i < 8; i++) {
    if (!parent) break;
    parent = parent.parentElement;
  }
  return parent?.innerHTML?.slice(0, 2000) || 'no parent';
});

console.log('Context around loja1 input:');
console.log(lojaContext.slice(0, 1500).replace(/\s+/g, ' '));

// Scroll até o form e verifica viewport
await page.evaluate(() => {
  const el = document.querySelector('input[name="loja1"]');
  if (el) {
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
});
await page.waitForTimeout(1000);

// Bounding box do input
const bbox = await page.$eval('input[name="loja1"]', el => {
  const r = el.getBoundingClientRect();
  return { top: r.top, left: r.left, width: r.width, height: r.height, visible: r.width > 0 && r.height > 0 };
});
console.log('\nBounding box loja1:', bbox);

// Elemento que está por cima
const coverEl = await page.evaluate(() => {
  const el = document.querySelector('input[name="loja1"]');
  if (!el) return null;
  const r = el.getBoundingClientRect();
  const cover = document.elementFromPoint(r.left + r.width/2, r.top + r.height/2);
  return cover ? { tag: cover.tagName, id: cover.id, class: cover.className?.slice(0, 80), text: cover.textContent?.slice(0, 50) } : null;
});
console.log('Elemento cobrindo loja1:', coverEl);

await page.waitForTimeout(2000);
await browser.close();
console.log('JSON captured:', captured.length);
