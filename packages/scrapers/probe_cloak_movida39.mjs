import { launch } from 'cloakbrowser';
import { writeFileSync } from 'fs';

const browser = await launch({
  headless: true, locale: 'pt-BR', timezone: 'America/Sao_Paulo',
  humanize: true, args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
});
const context = await browser.newContext({ locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', viewport: { width: 1366, height: 768 } });
const page = await context.newPage();
page.on('framenavigated', frame => { if (frame === page.mainFrame()) console.log('[NAV]', frame.url().slice(0, 80)); });

await page.goto('https://www.movida.com.br/reserva/itinerario-escolher/', { waitUntil: 'domcontentloaded', timeout: 30000 });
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
await page.waitForTimeout(2000);

await page.evaluate((H) => { eval(H); const wc = document.querySelector('app-itinerario'); clickCal(getAllCals(wc?.shadowRoot)[0], 27); }, HELPERS);
await page.waitForTimeout(2500);

let h1 = await page.evaluate((H) => { eval(H); const wc = document.querySelector('app-itinerario'); return clickHora(getAllSels(wc?.shadowRoot)[0], '10:00'); }, HELPERS);
if (h1 === 'opened') { await page.waitForTimeout(1500); await page.evaluate((H) => { eval(H); const wc = document.querySelector('app-itinerario'); const opts = getAllSels(wc?.shadowRoot)[0]?.shadowRoot?.querySelectorAll('.option') || []; for (const o of opts) { if (o.textContent?.trim().startsWith('10:00')) { o.click(); return; } } opts[10]?.click(); }, HELPERS); }
await page.waitForTimeout(2500);

await page.evaluate((H) => { eval(H); const wc = document.querySelector('app-itinerario'); const cals = getAllCals(wc?.shadowRoot); if (cals.length >= 2) clickCal(cals[1], 29); }, HELPERS);
await page.waitForTimeout(2500);

let h2 = await page.evaluate((H) => { eval(H); const wc = document.querySelector('app-itinerario'); const sels = getAllSels(wc?.shadowRoot); if (sels.length < 2) return 'only ' + sels.length; return clickHora(sels[1], '10:00'); }, HELPERS);
if (h2 === 'opened') { await page.waitForTimeout(1500); await page.evaluate((H) => { eval(H); const wc = document.querySelector('app-itinerario'); const opts = getAllSels(wc?.shadowRoot)[1]?.shadowRoot?.querySelectorAll('.option') || []; for (const o of opts) { if (o.textContent?.trim().startsWith('10:00')) { o.click(); return; } } opts[10]?.click(); }, HELPERS); }
await page.waitForTimeout(2000);

await page.evaluate(() => {
  function clickFirst(root) {
    for (const el of root.querySelectorAll('button')) { if (!el.disabled && el.offsetParent !== null) { el.click(); return; } }
    for (const el of root.querySelectorAll('*')) { if (el.shadowRoot) { clickFirst(el.shadowRoot); return; } }
  }
  const wc = document.querySelector('app-itinerario');
  if (wc?.shadowRoot) clickFirst(wc.shadowRoot);
});

try { await page.waitForURL('**/escolha-seu-veiculo**', { timeout: 15000 }); } catch(e) {}
await page.waitForTimeout(4000);

// ── Detailed card structure extraction ──
const cards = await page.evaluate(() => {
  const results = [];
  const cardEls = document.querySelectorAll('.block-select.block-car');
  cardEls.forEach((card, i) => {
    if (i >= 12) return; // first 12 only

    // Extract group code + full name
    const groupEl = card.querySelector('[class*="grupo"], .grupo, .group-name, .title-grupo, h2, h3, h4');
    const allText = card.innerText || '';

    // Find GRUPO pattern in text
    const grupoMatch = allText.match(/GRUPO\s+([A-Z0-9]+)\s*[-–]\s*([^\n]+)/i);
    const grupoCode = grupoMatch?.[1] || '';
    const grupoName = grupoMatch?.[2]?.trim() || '';

    // Model (first non-empty line before GRUPO)
    const lines = allText.split('\n').map(l => l.trim()).filter(Boolean);
    const grupoLineIdx = lines.findIndex(l => /GRUPO/i.test(l));
    const model = grupoLineIdx > 0 ? lines[0] : lines[0] || '';

    // Price
    const priceEl = card.querySelector('[class*="clube-price__value-discount--size_walk"], [class*="price__value"], .price, [class*="preco"]');
    const price = priceEl?.textContent?.trim().replace(/\s+/g, ' ') || '';

    // Image
    const img = card.querySelector('img');
    const imageUrl = img?.src || img?.getAttribute('data-src') || img?.getAttribute('data-lazy') || '';

    // Deep link: "Escolher" / "Reservar" button href or form action
    const link = card.querySelector('a[href]');
    const btn = card.querySelector('button[onclick], a.btn, a[class*="btn"], button[class*="btn"]');
    const deepLink = link?.href || btn?.getAttribute('onclick') || '';

    // Form if exists
    const form = card.querySelector('form');
    const formAction = form?.action || '';
    const formInputs = Array.from(form?.querySelectorAll('input[name]') || []).map(i => ({ name: i.name, value: i.value?.slice(0, 30) }));

    // Full innerHTML for first 3 cards
    const html = i < 3 ? card.innerHTML.replace(/\s+/g, ' ').slice(0, 1500) : '';

    results.push({ i, grupoCode, grupoName, model, price, imageUrl, deepLink, formAction, formInputs, html });
  });
  return results;
});

console.log('\n=== Vehicle cards ===');
cards.forEach(c => {
  console.log(`\n--- Card ${c.i} ---`);
  console.log('Group:', c.grupoCode, '|', c.grupoName);
  console.log('Model:', c.model);
  console.log('Price:', c.price);
  console.log('Image:', c.imageUrl.slice(0, 100));
  console.log('DeepLink:', c.deepLink.slice(0, 150));
  console.log('FormAction:', c.formAction.slice(0, 100));
  console.log('FormInputs:', JSON.stringify(c.formInputs));
  if (c.html) console.log('HTML:', c.html.slice(0, 800));
});

// Also look at total card count and current URL (to build deepLink)
const meta = await page.evaluate(() => ({
  url: window.location.href,
  totalCards: document.querySelectorAll('.block-select.block-car').length,
  // Check if there's a query string with reservation params
  search: window.location.search,
}));
console.log('\nPage meta:', JSON.stringify(meta));

await browser.close();
