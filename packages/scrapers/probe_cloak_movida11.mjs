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
    if (/firebase|linkedin|criteo|botmaker|gum\.|voxus|securiti|ipify|creative|mpc2|google\.com|targeting\.|doubleclick|groovin/i.test(url)) return;
    const json = await res.json().catch(() => null);
    if (!json) return;
    const str = JSON.stringify(json);
    console.log('[JSON]', url.slice(0, 100), '| size:', str.length);
    if (str.length > 100) captured.push({ url, preview: str.slice(0, 400) });
  } catch {}
});

await page.goto('https://www.movida.com.br/', { waitUntil: 'domcontentloaded', timeout: 25000 });
await page.waitForTimeout(6000);

// DUMP de todos os botões no DOM
const allButtons = await page.evaluate(() => {
  return Array.from(document.querySelectorAll('button, input[type="submit"], a[href*="buscar"], a[href*="reserva"]')).map(el => ({
    tag: el.tagName,
    type: el.type || '',
    text: el.textContent?.trim().slice(0, 80),
    class: el.className?.slice(0, 100),
    href: el.href || '',
    display: window.getComputedStyle(el).display,
    visibility: window.getComputedStyle(el).visibility,
    disabled: el.disabled,
  }));
});

console.log('\n=== TODOS OS BOTÕES ===');
allButtons.filter(b => b.display !== 'none' && b.visibility !== 'hidden').forEach(b => {
  console.log(` [${b.tag}] "${b.text?.slice(0, 50)}" | class: ${b.class.slice(0, 60)} | disp: ${b.display}`);
});

// Encontra o form de busca pela estrutura do loja1
const searchFormInfo = await page.evaluate(() => {
  const input = document.querySelector('input[name="loja1"]');
  if (!input) return null;
  let el = input;
  const hierarchy = [];
  for (let i = 0; i < 20; i++) {
    el = el.parentElement;
    if (!el) break;
    const buttons = el.querySelectorAll('button, input[type="submit"]');
    hierarchy.push({
      level: i,
      tag: el.tagName,
      id: el.id,
      class: el.className?.slice(0, 80),
      buttonsCount: buttons.length,
      buttons: Array.from(buttons).map(b => ({
        text: b.textContent?.trim().slice(0, 40),
        class: b.className?.slice(0, 60),
        display: window.getComputedStyle(b).display,
      })),
    });
    if (buttons.length > 0) break;
  }
  return hierarchy;
});
console.log('\n=== HIERARQUIA DO FORM (loja1 → parent) ===');
(searchFormInfo || []).forEach(h => {
  if (h.buttonsCount > 0) {
    console.log(`Level ${h.level}: ${h.tag}#${h.id}.${h.class.slice(0, 40)}`);
    h.buttons.forEach(b => console.log(`  btn: "${b.text}" | class: ${b.class} | display: ${b.display}`));
  }
});

// Agora faz o fill e captura
const lojaExists = await page.$('input[name="loja1"]');
await page.evaluate(el => {
  el.focus();
  const nativeInputSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
  nativeInputSetter.call(el, 'Guarulhos');
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true }));
}, lojaExists);
await page.waitForTimeout(1500);

const sug = await page.$('[class*="autocomplete"] li, [class*="suggestion"], [role="option"]');
if (sug) {
  await page.evaluate(el => el.click(), sug);
  console.log('\nSugestão clicada');
} else {
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  console.log('\nKeyboard Enter');
}
await page.waitForTimeout(1000);

// Botões APÓS seleção de loja
const btnsAfter = await page.evaluate(() =>
  Array.from(document.querySelectorAll('button')).filter(b =>
    /buscar|pesquisar|ver pre|reserv|search/i.test(b.textContent || '')
  ).map(b => ({
    text: b.textContent?.trim(),
    class: b.className?.slice(0, 80),
    display: window.getComputedStyle(b).display,
    disabled: b.disabled,
  }))
);
console.log('\nBotões de busca após loja:', btnsAfter);

// Preenche data
const dataInput = await page.$('#data_retirada');
if (dataInput) {
  await page.evaluate(el => {
    el.focus();
    const nativeInputSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    nativeInputSetter.call(el, '15/06/2026');
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }, dataInput);
  console.log('Data preenchida');
}

// Botões APÓS datas
const btnsAfterDate = await page.evaluate(() =>
  Array.from(document.querySelectorAll('button, input[type="submit"]')).map(b => ({
    text: b.textContent?.trim().slice(0, 50),
    class: b.className?.slice(0, 80),
    display: window.getComputedStyle(b).display,
    disabled: b.disabled,
  })).filter(b => b.display !== 'none' && !/modal|news|entrar|fechar|close|×|enviar/i.test(b.text || ''))
);
console.log('\nBotões visíveis após datas:');
btnsAfterDate.forEach(b => console.log(' -', JSON.stringify(b)));

// Submete: tenta clicar QUALQUER botão de busca visível
const submitResult = await page.evaluate(() => {
  const btn = Array.from(document.querySelectorAll('button, input[type="submit"]')).find(b => {
    if (window.getComputedStyle(b).display === 'none') return false;
    return /buscar|pesquisar|ver pre/i.test(b.textContent || '');
  });
  if (btn) { btn.click(); return btn.textContent?.trim(); }
  return null;
});
console.log('\nSubmit:', submitResult);

await page.waitForTimeout(12000);
console.log('URL final:', page.url().slice(0, 150));
console.log('Captured:', captured.length);
captured.forEach(c => console.log(' -', c.url.slice(0, 100), '\n  ', c.preview.slice(0, 200)));

await browser.close();
