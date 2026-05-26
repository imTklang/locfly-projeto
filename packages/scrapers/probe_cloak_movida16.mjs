import { launch } from 'cloakbrowser';
import { writeFileSync } from 'fs';

const browser = await launch({
  headless: true,
  locale: 'pt-BR',
  timezone: 'America/Sao_Paulo',
  humanize: true,
  args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
});
const context = await browser.newContext({ locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', viewport: { width: 1366, height: 768 } });
const page = await context.newPage();

// Captura ABSOLUTAMENTE TUDO JSON sem filtro
const allJson = [];
page.on('response', async (res) => {
  try {
    const url = res.url();
    const ct = res.headers()['content-type'] || '';
    if (!ct.includes('json')) return;
    const json = await res.json().catch(() => null);
    if (!json) return;
    const str = JSON.stringify(json);
    allJson.push({ url: url.slice(0, 150), size: str.length, preview: str.slice(0, 300) });
  } catch {}
});

await page.goto('https://www.movida.com.br/reserva/itinerario-escolher/', {
  waitUntil: 'domcontentloaded', timeout: 25000
});
await page.waitForTimeout(15000);

// Salva HTML completo
const html = await page.content();
writeFileSync('/tmp/movida_reserva.html', html);
console.log('HTML salvo em /tmp/movida_reserva.html, tamanho:', html.length);

// Busca elementos com ng-version ou _nghost
const ngElements = await page.evaluate(() => {
  const results = [];
  const candidates = document.querySelectorAll('[ng-version], [_nghost-ng-c], [_nghost], [_ngcontent], ng-component');
  for (const el of candidates) {
    results.push({
      tag: el.tagName,
      id: el.id,
      class: el.className?.slice(0, 80),
      attrs: Array.from(el.attributes).map(a => `${a.name}=${a.value?.slice(0, 20)}`).join(' '),
      innerHTMLPreview: el.innerHTML?.slice(0, 300).replace(/\s+/g, ' '),
    });
    if (results.length >= 10) break;
  }
  return results;
});
console.log('\nAngular elements:', ngElements.length);
ngElements.forEach(e => {
  console.log(`\n${e.tag}#${e.id}.${e.class.slice(0, 40)}`);
  console.log('attrs:', e.attrs.slice(0, 100));
  console.log('innerHTML:', e.innerHTMLPreview?.slice(0, 200));
});

// ALL JSON sem filtro
console.log('\n=== TODOS JSON (', allJson.length, ') ===');
allJson.sort((a,b) => b.size - a.size).forEach(r => {
  console.log(`[${r.size}] ${r.url}`);
  if (r.size > 100) console.log(`  `, r.preview.slice(0, 200));
});

await browser.close();
