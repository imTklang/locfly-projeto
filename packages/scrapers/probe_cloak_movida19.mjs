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

const bffCalls = [];
page.on('request', req => {
  const url = req.url();
  if (/movidacloud|bff-b2c/i.test(url)) {
    bffCalls.push({ phase: 'REQ', method: req.method(), url, body: req.postData()?.slice(0, 300) });
    console.log('[BFF REQ]', req.method(), url.slice(0, 120));
  }
});
page.on('response', async res => {
  const url = res.url();
  if (/movidacloud|bff-b2c/i.test(url)) {
    const ct = res.headers()['content-type'] || '';
    const json = ct.includes('json') ? await res.json().catch(() => null) : null;
    const body = json ? JSON.stringify(json).slice(0, 1000) : '';
    bffCalls.push({ phase: 'RES', status: res.status(), url, body });
    console.log('[BFF RES]', res.status(), url.slice(0, 120));
    if (body) console.log('  preview:', body.slice(0, 400));
  }
});

await page.goto('https://www.movida.com.br/reserva/itinerario-escolher/', {
  waitUntil: 'domcontentloaded', timeout: 25000
});
await page.waitForTimeout(2000);

// Espera inputs no shadow DOM
const appItinerario = page.locator('app-itinerario');
const shadowInputs = appItinerario.locator('input');
await shadowInputs.first().waitFor({ timeout: 10000 });
const count = await shadowInputs.count();
console.log('Shadow DOM inputs:', count);

// Inspeciona cada input
for (let i = 0; i < count; i++) {
  const inp = shadowInputs.nth(i);
  const info = await inp.evaluate(el => ({
    type: el.type, name: el.name, id: el.id, placeholder: el.placeholder,
    class: el.className?.slice(0, 80), value: el.value,
  }));
  console.log(`Input[${i}]:`, JSON.stringify(info));
}

// Inspeciona o HTML completo do shadow DOM para entender a estrutura
const fullShadowHTML = await page.evaluate(() => {
  const wc = document.querySelector('app-itinerario');
  return wc?.shadowRoot?.innerHTML.replace(/\s+/g, ' ') || '';
});
// Salva para análise
import { writeFileSync } from 'fs';
writeFileSync('/tmp/movida_shadow.html', fullShadowHTML);
console.log('\nShadow DOM HTML salvo em /tmp/movida_shadow.html, size:', fullShadowHTML.length);

// Tenta preencher o primeiro input (autocomplete de loja)
console.log('\nPreenchendo autocomplete de loja...');
const firstInput = shadowInputs.first();
try {
  await firstInput.fill('Guarulhos');
  await page.waitForTimeout(1500);

  // Verifica sugestões dentro do shadow DOM
  const suggestions = appItinerario.locator('[class*="autocomplete"] li, [class*="suggestion"], [role="option"], mat-option');
  const sugCount = await suggestions.count();
  console.log('Sugestões no shadow DOM:', sugCount);
  if (sugCount > 0) {
    const sugText = await suggestions.first().textContent();
    console.log('Primeira sugestão:', sugText?.trim().slice(0, 80));
    await suggestions.first().click();
    await page.waitForTimeout(1000);
  } else {
    await firstInput.press('ArrowDown');
    await page.waitForTimeout(300);
    await firstInput.press('Enter');
  }
} catch (e) {
  console.log('Erro no autocomplete:', e.message.slice(0, 100));
  // Tenta via JS no shadow root
  await page.evaluate(() => {
    const wc = document.querySelector('app-itinerario');
    const inputs = wc?.shadowRoot?.querySelectorAll('input');
    if (inputs?.[0]) {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(inputs[0], 'Guarulhos');
      inputs[0].dispatchEvent(new Event('input', { bubbles: true }));
    }
  });
  await page.waitForTimeout(2000);
}

await page.waitForTimeout(3000);
console.log('\nBFF calls:', bffCalls.length);
bffCalls.forEach(c => console.log(` [${c.phase}]`, c.status || c.method, c.url.slice(0, 100)));

await browser.close();
