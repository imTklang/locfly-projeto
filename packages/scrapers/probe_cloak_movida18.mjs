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

// Intercepta toda chamada ao BFF
const bffCalls = [];
page.on('request', req => {
  const url = req.url();
  if (/movidacloud|bff-b2c|api\.movida/i.test(url)) {
    bffCalls.push({ phase: 'REQ', method: req.method(), url });
    console.log('[BFF REQ]', req.method(), url.slice(0, 120));
  }
});
page.on('response', async res => {
  const url = res.url();
  if (/movidacloud|bff-b2c|api\.movida/i.test(url)) {
    const ct = res.headers()['content-type'] || '';
    const json = ct.includes('json') ? await res.json().catch(() => null) : null;
    const body = json ? JSON.stringify(json).slice(0, 800) : '';
    bffCalls.push({ phase: 'RES', status: res.status(), url, body });
    console.log('[BFF RES]', res.status(), url.slice(0, 120));
    if (body) console.log('  body:', body.slice(0, 300));
  }
});

await page.goto('https://www.movida.com.br/reserva/itinerario-escolher/', {
  waitUntil: 'domcontentloaded', timeout: 25000
});

// Espera o shadow DOM renderizar
console.log('Aguardando shadow DOM...');
let shadowInputCount = 0;
for (let i = 0; i < 30; i++) {
  await page.waitForTimeout(500);
  shadowInputCount = await page.evaluate(() => {
    const wc = document.querySelector('app-itinerario');
    if (!wc || !wc.shadowRoot) return 0;
    // Busca recursivamente em shadow roots aninhados
    function countInputs(root) {
      let count = root.querySelectorAll('input, select').length;
      for (const el of root.querySelectorAll('*')) {
        if (el.shadowRoot) count += countInputs(el.shadowRoot);
      }
      return count;
    }
    return countInputs(wc.shadowRoot);
  });
  if (shadowInputCount > 0) {
    console.log(`Shadow DOM: ${shadowInputCount} inputs após ${(i+1)*500}ms`);
    break;
  }
}
if (shadowInputCount === 0) console.log('Shadow DOM: ainda 0 inputs após 15s');

// Lista todos elementos no shadow DOM (recursivo)
const shadowElements = await page.evaluate(() => {
  const wc = document.querySelector('app-itinerario');
  if (!wc || !wc.shadowRoot) return [];

  function getElements(root, depth = 0) {
    const results = [];
    for (const el of root.children) {
      const info = {
        tag: el.tagName,
        id: el.id,
        class: el.className?.slice(0, 60),
        depth,
        hasShadow: !!el.shadowRoot,
        innerText: el.innerText?.slice(0, 80).replace(/\n/g, ' '),
        children: el.children.length,
      };
      results.push(info);
      if (el.shadowRoot) results.push(...getElements(el.shadowRoot, depth + 1));
      else if (el.children.length > 0 && depth < 4) results.push(...getElements(el, depth + 1));
    }
    return results.slice(0, 50);
  }
  return getElements(wc.shadowRoot);
});
console.log('\nShadow DOM elements:');
shadowElements.forEach(e => console.log(' '.repeat(e.depth*2), `${e.tag}#${e.id} .${e.class?.slice(0,30)}`, e.hasShadow ? '[SHADOW]' : '', e.innerText?.slice(0, 50)));

// Tenta usar Playwright locator com shadow pierce
const shadowLocator = page.locator('app-itinerario').locator('input');
const shadowInputs = await shadowLocator.all().catch(() => []);
console.log('\nPlaywright shadow locator inputs:', shadowInputs.length);

// Verifica o inner HTML do shadow root
const shadowHTML = await page.evaluate(() => {
  const wc = document.querySelector('app-itinerario');
  if (!wc || !wc.shadowRoot) return 'no shadow';
  return wc.shadowRoot.innerHTML.replace(/\s+/g, ' ').slice(0, 2000);
});
console.log('\nShadow innerHTML (2000):');
console.log(shadowHTML.slice(0, 1000));

// Verifica se existe open shadow via shadowRoot.mode
const shadowMode = await page.evaluate(() => {
  const wc = document.querySelector('app-itinerario');
  if (!wc) return 'no element';
  const sr = wc.shadowRoot;
  if (!sr) return 'no shadowRoot';
  return { mode: sr.mode, childCount: sr.children.length, innerHTML: sr.innerHTML.slice(0, 200) };
});
console.log('\nShadow mode info:', shadowMode);

console.log('\nBFF calls total:', bffCalls.length);
await browser.close();
