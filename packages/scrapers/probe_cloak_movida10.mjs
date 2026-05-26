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

// Captura TUDO que não seja tracker
const allNetworks = [];
page.on('response', async (res) => {
  try {
    const url = res.url();
    if (/firebase|linkedin|criteo|botmaker|gum\.|voxus|securiti|ipify|creative|mpc2|google\.com\/(recaptcha|gsi)|targeting\./i.test(url)) return;
    const status = res.status();
    const ct = res.headers()['content-type'] || '';
    if (ct.includes('json')) {
      const json = await res.json().catch(() => null);
      if (json) {
        const str = JSON.stringify(json);
        allNetworks.push({ type: 'json', url: url.slice(0, 120), status, size: str.length, preview: str.slice(0, 200) });
      }
    } else if (ct.includes('text/html') && /movida/i.test(url)) {
      allNetworks.push({ type: 'html', url: url.slice(0, 120), status });
    }
  } catch {}
});

await page.goto('https://www.movida.com.br/', { waitUntil: 'domcontentloaded', timeout: 25000 });

// Aguarda 6s para Angular + jQuery carregar completamente
await page.waitForTimeout(6000);

// Verifica que o input existe agora
const lojaExists = await page.$('input[name="loja1"]');
const dataExists = await page.$('#data_retirada');
console.log('loja1 exists:', !!lojaExists);
console.log('data_retirada exists:', !!dataExists);

if (!lojaExists) {
  console.log('Inputs não encontrados. Networks até agora:');
  allNetworks.forEach(n => console.log(' -', n.type, n.status, n.url));
  await browser.close();
  process.exit(1);
}

// Scroll até o form e foca via JS
await page.evaluate(el => { el.scrollIntoView({ block: 'center' }); el.focus(); el.click(); }, lojaExists);
await page.waitForTimeout(500);

// Preenche loja via JS (seta valor + dispara eventos Angular)
console.log('Digitando na loja...');
await page.evaluate(el => {
  el.focus();
  const nativeInputSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
  nativeInputSetter.call(el, 'Guarulhos');
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true }));
}, lojaExists);
await page.waitForTimeout(1500);

// Aguarda sugestões aparecerem
let suggestion = null;
for (let i = 0; i < 10; i++) {
  await page.waitForTimeout(400);
  suggestion = await page.$('[class*="autocomplete"] li, [class*="suggestion"], [role="option"], [class*="ui-menu-item"], [class*="pac-item"]');
  if (suggestion) {
    console.log('Sugestão encontrada após', (i+1)*400, 'ms');
    break;
  }
}

if (suggestion) {
  const text = await suggestion.textContent();
  console.log('Sugestão:', text?.trim().slice(0, 80));
  await page.evaluate(el => el.click(), suggestion);
  await page.waitForTimeout(1000);
} else {
  console.log('Sem sugestão — usando keyboard');
  await page.keyboard.press('ArrowDown');
  await page.waitForTimeout(300);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(800);
}
// Fecha autocomplete se ainda aberto
await page.keyboard.press('Escape').catch(() => {});

const lojaVal = await page.$eval('input[name="loja1"]', el => el.value);
console.log('Loja selecionada:', lojaVal);

// Verifica inputs novamente (pode aparecer campo de data de devolução)
const inputsAfterLoja = await page.$$eval('input[type="text"], input[type="date"]', els =>
  els.filter(el => !['password', 'hidden'].includes(el.type) && el.name)
     .map(el => ({ name: el.name, id: el.id, placeholder: el.placeholder?.slice(0, 40), value: el.value?.slice(0, 40) }))
);
console.log('Inputs após loja:', inputsAfterLoja);

// Preenche data retirada via JS (bypassa datepicker overlay)
const dataRetirada = await page.$('#data_retirada');
if (dataRetirada) {
  await page.evaluate(el => {
    el.focus();
    const nativeInputSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    nativeInputSetter.call(el, '15/06/2026');
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    el.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true }));
  }, dataRetirada);
  await page.waitForTimeout(1000);

  // Verifica se abriu datepicker para fechar
  const calendarOpen = await page.$('[class*="datepicker"], .ui-datepicker, [class*="calendar"]');
  if (calendarOpen) {
    await page.keyboard.press('Escape').catch(() => {});
    await page.waitForTimeout(300);
  }
  console.log('Data retirada preenchida');
}

// Verifica campo devolução
const dataDev = await page.$('input[name="data_devolucao"], #data_devolucao');
if (dataDev) {
  console.log('Campo devolução encontrado');
  await page.evaluate(el => {
    el.focus();
    const nativeInputSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    nativeInputSetter.call(el, '20/06/2026');
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    el.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true }));
  }, dataDev);
  await page.waitForTimeout(500);
}

// Clica no botão "Buscar" via JS
const submitted = await page.evaluate(() => {
  // Procura o botão próximo ao loja1 input
  const loja = document.querySelector('input[name="loja1"]');
  if (loja) {
    let p = loja;
    for (let i = 0; i < 15; i++) {
      p = p.parentElement;
      if (!p) break;
      const btn = p.querySelector('button.confirm-btn-mob, button[class*="buscar"], button[class*="search"]');
      if (btn) { btn.click(); return btn.textContent?.trim(); }
    }
  }
  // Fallback: qualquer botão "Buscar"
  const btns = Array.from(document.querySelectorAll('button'));
  const b = btns.find(b => /^buscar$/i.test(b.textContent?.trim() || ''));
  if (b) { b.click(); return b.textContent?.trim() + ' (fallback)'; }
  return 'não encontrado';
});
console.log('Submit:', submitted);

// Aguarda 15s para capturar resposta da API
console.log('\nAguardando API (15s)...');
await page.waitForTimeout(15000);

const finalUrl = page.url();
console.log('\nURL final:', finalUrl.slice(0, 200));
console.log('\n=== TODAS AS REDES CAPTURADAS ===');
allNetworks.forEach(n => {
  console.log(`[${n.type}] ${n.status} ${n.url}`);
  if (n.preview) console.log('  preview:', n.preview.slice(0, 150));
});

await browser.close();
