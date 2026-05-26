import { launch } from 'cloakbrowser';
import { writeFileSync } from 'fs';

const browser = await launch({
  headless: true, locale: 'pt-BR', timezone: 'America/Sao_Paulo',
  humanize: true, args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
});
const context = await browser.newContext({ locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', viewport: { width: 1366, height: 768 } });
const page = await context.newPage();

page.on('framenavigated', frame => { if (frame === page.mainFrame()) console.log('[NAV]', frame.url().slice(0, 80)); });

await page.goto('https://www.movida.com.br/reserva/itinerario-escolher/', {
  waitUntil: 'domcontentloaded', timeout: 30000
});
await page.waitForTimeout(6000);

const app = page.locator('app-itinerario');
const HELPERS = `
  function getAllCals(root) { const r = []; r.push(...root.querySelectorAll('app-calendar')); for (const el of root.querySelectorAll('*')) { if (el.shadowRoot) r.push(...getAllCals(el.shadowRoot)); } return r; }
  function getAllSels(root) { const r = []; r.push(...root.querySelectorAll('app-custom-select')); for (const el of root.querySelectorAll('*')) { if (el.shadowRoot) r.push(...getAllSels(el.shadowRoot)); } return r; }
  function clickCal(cal, targetDay) {
    if (!cal?.shadowRoot) return 'no shadow';
    const days = Array.from(cal.shadowRoot.querySelectorAll('.day')).filter(
      d => !d.classList.contains('other-month') && !d.classList.contains('disabled') && /^\\d+$/.test(d.textContent?.trim())
    );
    for (const d of days) { if (d.textContent?.trim() === String(targetDay)) { d.click(); return 'clicked ' + targetDay; } }
    const pick = days.find(d => parseInt(d.textContent?.trim()) >= targetDay) || days[days.length - 1];
    if (pick) { pick.click(); return 'clicked ' + pick.textContent?.trim(); }
    return 'no days: ' + days.length;
  }
  function clickHora(sel, time) {
    if (!sel?.shadowRoot) return 'no shadow';
    const opts = sel.shadowRoot.querySelectorAll('.option');
    if (opts.length === 0) { sel.shadowRoot.querySelector('.custom-select-container')?.click(); return 'opened'; }
    for (const o of opts) { if (o.textContent?.trim().startsWith(time)) { o.click(); return 'clicked ' + time; } }
    if (opts.length >= 10) { opts[10].click(); return 'clicked idx10'; }
    return 'no match';
  }
`;

// Store
const storeInput = app.locator('input[name="loja1"]');
await storeInput.click(); await page.waitForTimeout(300);
await storeInput.pressSequentially('Guarulhos', { delay: 120 });
let sugN = 0;
for (let i = 0; i < 12; i++) { await page.waitForTimeout(500); sugN = await app.locator('[class*="ng-box"] li, [class*="autocomplete"] li').count(); if (sugN > 0) break; }
const sug = app.locator('[class*="ng-box"] li, [class*="autocomplete"] li');
for (let i = 0; i < sugN; i++) {
  const t = await sug.nth(i).textContent().catch(() => '');
  if (t && /aeroporto/i.test(t)) { await sug.nth(i).click(); break; }
  if (i === sugN - 1) await sug.first().click();
}
for (let i = 0; i < 20; i++) { await page.waitForTimeout(500); if (await page.evaluate(() => window.__storeBff)) break; }
await page.waitForTimeout(2000); console.log('Store done');

// Pickup date
await page.evaluate((H) => { eval(H); const wc = document.querySelector('app-itinerario'); clickCal(getAllCals(wc?.shadowRoot)[0], 27); }, HELPERS);
await page.waitForTimeout(2500); console.log('Date done');

// Pickup hora
let h1 = await page.evaluate((H) => { eval(H); const wc = document.querySelector('app-itinerario'); return clickHora(getAllSels(wc?.shadowRoot)[0], '10:00'); }, HELPERS);
if (h1 === 'opened') { await page.waitForTimeout(1500); await page.evaluate((H) => { eval(H); const opts = document.querySelector('app-itinerario')?.shadowRoot?.querySelector('app-custom-select')?.shadowRoot?.querySelectorAll('.option') || []; for (const o of opts) { if (o.textContent?.trim().startsWith('10:00')) { o.click(); return; } } opts[10]?.click(); }, HELPERS); }
await page.waitForTimeout(2500); console.log('Hora:', h1);

// Return date
await page.evaluate((H) => { eval(H); const wc = document.querySelector('app-itinerario'); const cals = getAllCals(wc?.shadowRoot); if (cals.length >= 2) clickCal(cals[1], 29); }, HELPERS);
await page.waitForTimeout(2500); console.log('Return date done');

// Return hora
let h2 = await page.evaluate((H) => { eval(H); const wc = document.querySelector('app-itinerario'); const sels = getAllSels(wc?.shadowRoot); if (sels.length < 2) return 'only ' + sels.length; return clickHora(sels[1], '10:00'); }, HELPERS);
if (h2 === 'opened') { await page.waitForTimeout(1500); await page.evaluate((H) => { eval(H); const wc = document.querySelector('app-itinerario'); const opts = getAllSels(wc?.shadowRoot)[1]?.shadowRoot?.querySelectorAll('.option') || []; for (const o of opts) { if (o.textContent?.trim().startsWith('10:00')) { o.click(); return; } } opts[10]?.click(); }, HELPERS); }
await page.waitForTimeout(2000); console.log('Return hora:', h2);

// Click Buscar
await page.evaluate(() => {
  function clickFirst(root) {
    for (const el of root.querySelectorAll('button')) { if (!el.disabled && el.offsetParent !== null) { el.click(); return; } }
    for (const el of root.querySelectorAll('*')) { if (el.shadowRoot) { clickFirst(el.shadowRoot); return; } }
  }
  const wc = document.querySelector('app-itinerario');
  if (wc?.shadowRoot) clickFirst(wc.shadowRoot);
});
console.log('Buscar clicked');

// Wait for navigation
try {
  await page.waitForURL('**/escolha-seu-veiculo**', { timeout: 15000 });
  console.log('On results page:', page.url());
} catch(e) { console.log('Nav timeout, URL:', page.url()); }
await page.waitForTimeout(3000);

// ── Scrape vehicle groups from DOM ──
console.log('\n── Scraping vehicle groups ──');

// Save the full page HTML
const pageHtml = await page.content();
writeFileSync('/tmp/movida_results.html', pageHtml);
console.log('Page HTML saved, size:', pageHtml.length);

// Try to find vehicle group elements
const vehicles = await page.evaluate(() => {
  const results = [];

  // Strategy 1: Look for group containers with price
  const selectors = [
    '.grupo-card', '.group-card', '.vehicle-group', '.car-group',
    '[class*="grupo-car"]', '[class*="group-car"]',
    '[class*="group-item"]', '[class*="vehicle-item"]',
    '.card-grupo', '.carro-grupo',
  ];

  for (const sel of selectors) {
    const els = document.querySelectorAll(sel);
    if (els.length > 0) {
      console.log('[eval] Found', els.length, 'with selector:', sel);
      Array.from(els).slice(0, 10).forEach(el => {
        results.push({ selector: sel, text: el.textContent?.trim().slice(0, 200), html: el.innerHTML?.slice(0, 300) });
      });
      break;
    }
  }

  // Strategy 2: Find elements containing "R$" and group name
  if (results.length === 0) {
    const allEls = document.querySelectorAll('*');
    const prices = [];
    for (const el of allEls) {
      if (el.children.length === 0 && el.textContent?.match(/R\$\s*[\d.,]+/)) {
        const parent = el.closest('[class]');
        if (parent) {
          prices.push({ class: parent.className?.slice(0, 60), text: parent.textContent?.trim().slice(0, 200), html: parent.innerHTML?.slice(0, 300) });
        }
      }
    }
    results.push(...prices.slice(0, 20));
  }

  return results;
});
console.log('Scraped', vehicles.length, 'vehicle elements');
vehicles.slice(0, 5).forEach(v => console.log('  -', v.selector || v.class, ':', v.text?.slice(0, 100)));

// Strategy 3: Parse with simpler approach — all elements with "GRUPO" in text
const grupos = await page.evaluate(() => {
  const all = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT);
  let node;
  while ((node = walker.nextNode())) {
    const text = node.textContent?.trim();
    if (text && text.match(/GRUPO\s+[A-Z]/) && text.match(/R\$/) && node.children.length < 10) {
      all.push({
        tag: node.tagName, class: node.className?.slice(0, 60),
        text: text.slice(0, 300),
        hasImg: !!node.querySelector('img'),
      });
    }
  }
  return all.slice(0, 20);
});
console.log('\nGRUPO elements with price:', grupos.length);
grupos.forEach(g => console.log(`  [${g.tag}.${g.class}]`, g.text.slice(0, 150)));

// Strategy 4: Find all elements with text matching "R$ NNN"
const priceEls = await page.evaluate(() => {
  const results = [];
  const allText = document.querySelectorAll('*');
  for (const el of allText) {
    const ownText = Array.from(el.childNodes)
      .filter(n => n.nodeType === 3)
      .map(n => n.textContent?.trim())
      .join('');
    if (ownText.match(/R\$\s*[\d]+/)) {
      const parent = el.parentElement;
      results.push({
        tag: el.tagName, class: el.className?.slice(0, 60),
        price: ownText.slice(0, 30),
        parentText: parent?.textContent?.trim().slice(0, 200),
        parentClass: parent?.className?.slice(0, 60),
      });
    }
  }
  return results.slice(0, 30);
});
console.log('\nPrice elements:', priceEls.length);
priceEls.slice(0, 10).forEach(p => console.log(`  ${p.price} | [${p.tag}] ${p.parentClass} | ${p.parentText?.slice(0, 80)}`));

await browser.close();
