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

// Captura TODAS as chamadas JSON do domínio movida
const allCalls = [];
page.on('response', async (res) => {
  try {
    const url = res.url();
    if (!/movida/i.test(url)) return;
    const ct = res.headers()['content-type'] || '';
    if (!ct.includes('json')) return;
    const json = await res.json().catch(() => null);
    if (!json) return;
    allCalls.push({ url: url.slice(0, 120), preview: JSON.stringify(json).slice(0, 200) });
  } catch {}
});

await page.goto('https://www.movida.com.br/', { waitUntil: 'domcontentloaded', timeout: 25000 });
await page.waitForTimeout(3000);

// Busca inputs em TODOS os contextos (incluindo shadow DOM)
const allInputsEverywhere = await page.evaluate(() => {
  const results = [];

  function searchIn(root) {
    const inputs = root.querySelectorAll('input');
    for (const inp of inputs) {
      if (inp.name || inp.id || inp.placeholder) {
        results.push({ name: inp.name, id: inp.id, type: inp.type, placeholder: inp.placeholder?.slice(0, 50) });
      }
    }
    // Shadow roots
    const all = root.querySelectorAll('*');
    for (const el of all) {
      if (el.shadowRoot) searchIn(el.shadowRoot);
    }
  }

  searchIn(document);
  return results;
});

console.log('Inputs em toda a página (incl. shadow DOM):');
allInputsEverywhere.forEach(i => console.log(' -', JSON.stringify(i)));

// Tenta encontrar loja1 no HTML atual
const rawHTML = await page.evaluate(() => {
  // Busca qualquer elemento com "loja" ou "local" no name/id/placeholder
  const els = Array.from(document.querySelectorAll('input, select')).filter(el =>
    /loja|local|cidade|origem|pickup|location/i.test(el.name + el.id + el.placeholder)
  );
  return els.map(el => ({
    tag: el.tagName, name: el.name, id: el.id, placeholder: el.placeholder,
    outerHTML: el.outerHTML.slice(0, 200)
  }));
});
console.log('\nInputs com loja/local/cidade:', rawHTML);

// Verifica todos os forms
const formsInfo = await page.evaluate(() => {
  const forms = Array.from(document.querySelectorAll('form'));
  return forms.map(f => ({
    id: f.id, class: f.className.slice(0, 60), action: f.action,
    inputs: Array.from(f.querySelectorAll('input')).map(i => i.name || i.id || i.type).join(', '),
  }));
});
console.log('\nForms:', formsInfo);

// Procura por Angular components com ng-model ou [(ngModel)]
const ngBindings = await page.evaluate(() => {
  const ngEls = Array.from(document.querySelectorAll('[ng-model], [formcontrolname], [name]'));
  return ngEls.map(el => ({
    tag: el.tagName, ng: el.getAttribute('ng-model') || el.getAttribute('formcontrolname'),
    name: el.getAttribute('name'), id: el.id
  })).slice(0, 20);
});
console.log('\nAngular bindings:', ngBindings);

// Mostra o body text para entender o estado atual
const bodyPreview = await page.evaluate(() => document.body.innerText.slice(0, 800).replace(/\n+/g, ' '));
console.log('\nBody (800 chars):', bodyPreview);

console.log('\nMovida API calls:', allCalls.length);
allCalls.forEach(c => console.log(' -', c.url, '\n  ', c.preview.slice(0, 100)));

await browser.close();
