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
    const str = JSON.stringify(json);
    if (/veicul|vehicle|carro|modelo|model|grupo|group|tarifa|rate|preco|price|diaria/i.test(str.slice(0, 1000))) {
      console.log('[JSON veículo]', url.slice(0, 120));
      console.log('  preview:', str.slice(0, 200));
      captured.push({ url, json });
    }
  } catch {}
});

await page.goto('https://www.movida.com.br/', { waitUntil: 'domcontentloaded', timeout: 20000 });
await page.waitForTimeout(3000);

// Vê DOM completo do form
const formHTML = await page.evaluate(() => {
  const forms = document.querySelectorAll('form');
  const result = [];
  for (const f of forms) {
    result.push({ action: f.action, id: f.id, class: f.className.slice(0, 60), html: f.innerHTML.slice(0, 800) });
  }
  // Procura divs que pareçam formulário de busca
  const searchDivs = document.querySelectorAll('[class*="search"], [class*="busca"], [class*="reserva"], [ng-], [id*="search"]');
  const divs = [];
  for (const d of searchDivs) {
    divs.push({ tag: d.tagName, id: d.id, class: d.className.slice(0, 60), html: d.innerHTML.slice(0, 400) });
  }
  return { forms: result, divs: divs.slice(0, 5) };
});

console.log('Forms:', formHTML.forms.length);
formHTML.forms.forEach(f => {
  console.log('Form id:', f.id, 'class:', f.class.slice(0, 40));
  console.log('HTML preview:', f.html.slice(0, 300).replace(/\n/g, ' '));
});

console.log('\nDivs de busca:', formHTML.divs.length);
formHTML.divs.forEach(d => console.log(' -', d.tag, d.id, d.class.slice(0, 50), d.html.slice(0, 200).replace(/\n/g, '')));

// Tenta preencher loja1
console.log('\nTentando preencher form de busca...');
try {
  const loja1 = await page.$('input[name="loja1"]');
  if (loja1) {
    await loja1.click();
    await page.waitForTimeout(500);
    await loja1.fill('São Paulo');
    await page.waitForTimeout(1500);
    
    // Verifica autocomplete
    const suggestions = await page.$$eval('[class*="autocomplete"] li, [class*="suggestion"], [role="option"]', 
      els => els.map(el => ({ text: el.textContent?.slice(0, 80), class: el.className?.slice(0, 50) }))
    );
    console.log('Sugestões:', suggestions.length);
    suggestions.forEach(s => console.log(' -', s.text?.trim()));
    
    if (suggestions.length > 0) {
      await page.click('[class*="autocomplete"] li:first-child, [class*="suggestion"]:first-child, [role="option"]:first-child').catch(() => {});
      await page.waitForTimeout(1000);
    } else {
      await page.keyboard.press('Enter');
    }
  } else {
    console.log('input[name=loja1] não encontrado');
  }
} catch (e) { console.log('Erro form:', e.message.slice(0, 100)); }

await page.waitForTimeout(3000);
console.log('JSON veículo capturados após form:', captured.length);

await browser.close();
