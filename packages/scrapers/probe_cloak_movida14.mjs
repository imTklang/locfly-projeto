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
// Captura TUDO de domínios movida
page.on('response', async (res) => {
  try {
    const url = res.url();
    const ct = res.headers()['content-type'] || '';
    // Foca em domínios movida e qualquer JSON
    if (!ct.includes('json') && !/movida|simpar/i.test(url)) return;
    if (!ct.includes('json')) return;
    const json = await res.json().catch(() => null);
    if (!json) return;
    const str = JSON.stringify(json);
    console.log('[JSON]', url.slice(0, 120), '| size:', str.length);
    if (str.length > 200) {
      captured.push({ url, preview: str.slice(0, 400) });
    }
  } catch {}
});

console.log('Carregando /reserva/itinerario-escolher/...');
try {
  await page.goto('https://www.movida.com.br/reserva/itinerario-escolher/', {
    waitUntil: 'domcontentloaded',
    timeout: 25000
  });
} catch (e) { console.log('goto err:', e.message.slice(0, 60)); }

// Espera 15s para Angular carregar
console.log('Aguardando 15s para Angular...');
await page.waitForTimeout(15000);

// Verifica se Angular renderizou
const pageInfo = await page.evaluate(() => {
  const appRoot = document.querySelector('app-root, [ng-version], [_nghost]');
  const movidaComponents = document.querySelectorAll('[class*="motor"], [class*="reserva"], [class*="itinerario"]');
  const allInputs = Array.from(document.querySelectorAll('input')).filter(el => el.type !== 'hidden').map(el => ({
    type: el.type, name: el.name, id: el.id, placeholder: el.placeholder?.slice(0, 60)
  }));
  return {
    hasAppRoot: !!appRoot,
    appRootClass: appRoot?.className?.slice(0, 80),
    movidaComponents: movidaComponents.length,
    allInputs,
    bodyText: document.body.innerText.slice(0, 600).replace(/\n+/g, ' '),
  };
});

console.log('Angular app-root:', pageInfo.hasAppRoot, pageInfo.appRootClass);
console.log('Movida components:', pageInfo.movidaComponents);
console.log('Inputs:', JSON.stringify(pageInfo.allInputs.slice(0, 10)));
console.log('Body:', pageInfo.bodyText.slice(0, 300));

// Verifica iframes da página de reserva
const frames = page.frames();
console.log('\nTotal frames:', frames.length);
for (const frame of frames) {
  const furl = frame.url();
  if (!furl || furl === 'about:blank') continue;
  console.log('  Frame:', furl.slice(0, 80));
  const finputs = await frame.$$eval('input:not([type=hidden])', els =>
    els.map(el => ({ type: el.type, name: el.name, id: el.id, placeholder: el.placeholder?.slice(0, 50) }))
  ).catch(() => []);
  if (finputs.length > 0) console.log('    Inputs:', JSON.stringify(finputs.slice(0, 5)));
}

console.log('\n=== JSON capturados ===', captured.length);
captured.forEach(c => {
  console.log('\nURL:', c.url.slice(0, 120));
  console.log('Preview:', c.preview.slice(0, 300));
});

// Tenta também https://static.movida.com.br/front-movida/ paths
// para entender a API do Angular
console.log('\n--- Checando JS bundle para endpoint ---');
const bundleText = await page.evaluate(async () => {
  try {
    const r = await fetch('https://static.movida.com.br/front-movida/main.js');
    const text = await r.text();
    // Busca padrões de API URL
    const matches = text.match(/(https?:\/\/[a-zA-Z0-9.\-_]+\.(movida|simpar)\.[a-z]+\/[^\s"']{10,80})/g);
    return { length: text.length, matches: [...new Set(matches || [])].slice(0, 30) };
  } catch (e) {
    return { error: e.message };
  }
});
console.log('Bundle size:', bundleText.length);
console.log('API URLs encontradas no bundle:');
(bundleText.matches || []).forEach(m => console.log(' -', m));

await browser.close();
