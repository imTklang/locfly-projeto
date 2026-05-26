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

// Captura ABSOLUTAMENTE TUDO que for JSON, de qualquer domínio
const allRequests = [];
page.on('response', async (res) => {
  try {
    const url = res.url();
    const ct = res.headers()['content-type'] || '';
    const status = res.status();
    if (ct.includes('json')) {
      const json = await res.json().catch(() => null);
      if (!json) return;
      const str = JSON.stringify(json);
      allRequests.push({ url: url.slice(0, 150), size: str.length, preview: str.slice(0, 200), status });
    }
  } catch {}
});

await page.goto('https://www.movida.com.br/reserva/itinerario-escolher/', {
  waitUntil: 'domcontentloaded', timeout: 25000
});
await page.waitForTimeout(20000);  // Aguarda muito mais

// Analisa inputs dentro do app-root
const angularInputs = await page.evaluate(() => {
  const appRoot = document.querySelector('app-root');
  if (!appRoot) return [];
  return Array.from(appRoot.querySelectorAll('input, select, button')).map(el => ({
    tag: el.tagName, type: el.type || '', name: el.name || '', id: el.id || '',
    placeholder: el.placeholder?.slice(0, 60) || '', class: el.className?.slice(0, 80) || '',
    value: el.value?.slice(0, 40) || '',
    visible: window.getComputedStyle(el).display !== 'none',
  }));
});
console.log('Inputs dentro do app-root:', angularInputs.length);
angularInputs.filter(i => i.visible).forEach(i => console.log(' -', JSON.stringify(i)));

// HTML do app-root
const appRootHTML = await page.evaluate(() => {
  const el = document.querySelector('app-root');
  return el ? el.innerHTML.replace(/\s+/g, ' ').slice(0, 3000) : 'not found';
});
console.log('\napp-root innerHTML (3000 chars):');
console.log(appRootHTML);

// Todos os JSON requests
console.log('\n=== TODOS OS JSON REQUESTS (', allRequests.length, ') ===');
allRequests.forEach(r => {
  if (/firebase|linkedin|criteo|botmaker|gum\.|voxus|securiti|ipify|creative|mpc2|google|targeting\.|doubleclick|groovin|taboola|clarity|appsflyersdk|pips\.|adnxs|openx|e-planning|bat\.bing|analytics\.tiktok|facebook\.com/i.test(r.url)) return;
  console.log(`[${r.status}] ${r.url}`);
  console.log(`  size:${r.size} | preview:`, r.preview.slice(0, 150));
});

await browser.close();
