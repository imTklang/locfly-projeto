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

// Intercepta TODAS as requisições (não apenas JSON)
const bffRequests = [];
page.on('request', req => {
  const url = req.url();
  if (/movidacloud|bff|api\.movida/i.test(url)) {
    bffRequests.push({ type: 'REQ', method: req.method(), url: url.slice(0, 150), body: req.postData()?.slice(0, 200) });
  }
});
page.on('response', async res => {
  const url = res.url();
  if (/movidacloud|bff|api\.movida/i.test(url)) {
    const ct = res.headers()['content-type'] || '';
    let body = '';
    if (ct.includes('json')) {
      const json = await res.json().catch(() => null);
      body = JSON.stringify(json).slice(0, 500);
    }
    bffRequests.push({ type: 'RES', status: res.status(), url: url.slice(0, 150), ct, body });
  }
});

await page.goto('https://www.movida.com.br/reserva/itinerario-escolher/', {
  waitUntil: 'domcontentloaded', timeout: 25000
});
await page.waitForTimeout(15000);

console.log('=== BFF Requests ===', bffRequests.length);
bffRequests.forEach(r => {
  console.log(`[${r.type}] ${r.method || r.status} ${r.url}`);
  if (r.body) console.log('  body:', r.body.slice(0, 200));
  if (r.ct) console.log('  ct:', r.ct);
});

// Agora tenta disparar efetuarCotacao manualmente
// Guarulhos aeroporto ID: precisa buscar no array lojas
const guarulhosId = await page.evaluate(() => {
  const lojas = window.lojas || [];
  const gru = lojas.find(l => /guarulhos/i.test(l.NOME) && l.AEROPORTO === '1');
  return gru ? { id: gru.id, nome: gru.NOME } : null;
});
console.log('\nGuarulhos aeroporto ID:', guarulhosId);

// Tenta disparar a cotação diretamente no componente
const cotacaoResult = await page.evaluate(async () => {
  const wc = document.querySelector('app-itinerario');
  if (!wc) return 'no app-itinerario';

  // Lista métodos disponíveis
  const methods = Object.getOwnPropertyNames(Object.getPrototypeOf(wc)).filter(m => typeof wc[m] === 'function');
  const props = Object.getOwnPropertyNames(wc).filter(p => p !== 'constructor');

  return {
    methods: methods.slice(0, 20),
    props: props.slice(0, 20),
    hasAdicionar: typeof wc.adicionar1DiariaCotacao === 'function',
    shadowRoot: !!wc.shadowRoot,
    shadowMode: wc.shadowRoot ? 'open' : 'closed or none',
  };
});
console.log('\napp-itinerario info:', cotacaoResult);

if (cotacaoResult.shadowRoot) {
  console.log('\nShadow DOM aberto! Buscando inputs...');
  const shadowInputs = await page.evaluate(() => {
    const wc = document.querySelector('app-itinerario');
    if (!wc || !wc.shadowRoot) return [];
    return Array.from(wc.shadowRoot.querySelectorAll('input, select')).map(el => ({
      type: el.type, name: el.name, id: el.id, placeholder: el.placeholder?.slice(0, 50)
    }));
  });
  console.log('Shadow DOM inputs:', shadowInputs);
}

// Tenta chamar o método de cotação diretamente
if (cotacaoResult.hasAdicionar) {
  console.log('\nChamando adicionar1DiariaCotacao...');
  await page.evaluate(() => {
    const wc = document.querySelector('app-itinerario');
    wc.adicionar1DiariaCotacao(false);
  });
  await page.waitForTimeout(8000);
  console.log('BFF Requests após call:', bffRequests.filter(r => r.type === 'REQ').length);
  bffRequests.filter(r => r.type === 'REQ').forEach(r => console.log(' REQ:', r.url));
}

await browser.close();
