import { launch } from 'cloakbrowser';

const browser = await launch({
  headless: true, locale: 'pt-BR', timezone: 'America/Sao_Paulo',
  humanize: true, args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
});
const ctx = await browser.newContext({ locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', viewport: { width: 1366, height: 768 } });
const page = await ctx.newPage();

// Capturar TODOS os JSON responses
page.on('response', async res => {
  const url = res.url();
  const ct = res.headers()['content-type'] || '';
  if (!ct.includes('json') && !ct.includes('text/plain')) return;
  if (/(analytics|fonts|doubleclick|googletagmanager|amplitude|adnxs|sojern|demdex)/i.test(url)) return;
  try {
    const body = await res.text();
    if (body.length < 5 || body.length > 20000) return;
    console.log(`\n[JSON ${res.status()}] ${url.slice(0, 120)}`);
    console.log('  ', body.slice(0, 600));
  } catch {}
});

page.on('framenavigated', frame => {
  if (frame === page.mainFrame()) console.log('[NAV]', frame.url().slice(0, 120));
});

const url = 'https://www.hertz.com/rentacar/reservation/?startLocationCode=GRUA&startDate=2026-07-01&endDate=2026-07-05&countryCode=BR';
await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
await page.waitForTimeout(10000);

// Snapshot do form
const formState = await page.evaluate(() => {
  const inputs = Array.from(document.querySelectorAll('input')).map(i => ({
    name: i.name, id: i.id, type: i.type, value: i.value?.slice(0, 40), placeholder: i.placeholder?.slice(0, 40),
  })).filter(i => i.name || i.id || i.placeholder);

  const buttons = Array.from(document.querySelectorAll('button, input[type="submit"]')).map(b => ({
    text: (b.textContent || '').trim().slice(0, 60),
    cls: b.className?.slice(0, 60),
    disabled: b.disabled,
    type: b.type,
  }));

  return { inputs, buttons, url: location.href, title: document.title };
});

console.log('\n=== FORM STATE ===');
console.log('URL:', formState.url);
console.log('Title:', formState.title);
console.log('\nInputs:', JSON.stringify(formState.inputs, null, 2));
console.log('\nButtons:', JSON.stringify(formState.buttons, null, 2));

// Tenta clicar no botão de submit mais provável
const clicked = await page.evaluate(() => {
  const candidates = Array.from(document.querySelectorAll('button, input[type="submit"], [role="button"]'));
  for (const btn of candidates) {
    const text = (btn.textContent || '').trim().toLowerCase();
    const cls = btn.className || '';
    if (/res-submit|continuar|continue|buscar|search|reserve|find|go/i.test(text + cls) && !btn.disabled) {
      btn.click();
      return `clicked: "${text}" (${cls.slice(0, 40)})`;
    }
  }
  // Tenta qualquer submit visível
  const visible = candidates.find(b => !b.disabled && b.offsetParent !== null && b.type !== 'button');
  if (visible) { visible.click(); return `clicked visible: "${(visible.textContent || '').trim().slice(0, 40)}" `; }
  return 'no button found';
});
console.log('\n[SUBMIT]', clicked);

await page.waitForTimeout(8000);
console.log('[URL após submit]', page.url());

// DOM snapshot após submit
const postSubmit = await page.evaluate(() => {
  const prices = Array.from(document.querySelectorAll('*')).filter(el =>
    el.children.length === 0 && /R\$|USD|\$\s*\d/.test(el.textContent || '')
  ).slice(0, 10).map(el => ({ tag: el.tagName, cls: el.className?.slice(0, 50), text: (el.textContent || '').trim().slice(0, 60) }));

  const headings = Array.from(document.querySelectorAll('h1,h2,h3,h4')).map(h => (h.textContent || '').trim().slice(0, 80));
  return { prices, headings, bodySnippet: document.body?.innerText?.slice(0, 800) };
});

console.log('\n=== POST-SUBMIT DOM ===');
console.log('Headings:', postSubmit.headings);
console.log('Prices:', JSON.stringify(postSubmit.prices, null, 2));
console.log('\nBody snippet:\n', postSubmit.bodySnippet);

await browser.close();
