import { launch } from 'cloakbrowser';

const browser = await launch({
  headless: true, locale: 'pt-BR', timezone: 'America/Sao_Paulo',
  humanize: true, args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
});
const ctx = await browser.newContext({ locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', viewport: { width: 1366, height: 768 } });
const page = await ctx.newPage();

await page.goto('https://reservas.aluguefoco.com.br/', { waitUntil: 'domcontentloaded', timeout: 12000 }).catch(() => {});
await page.waitForTimeout(1500);
await page.goto(
  'https://reservas.aluguefoco.com.br/veiculos?pickup_store=SAO10&pickup_date=2026-07-10&pickup_time=12%3A00&return_store=SAME&return_date=2026-07-14&return_time=12%3A00',
  { waitUntil: 'domcontentloaded', timeout: 15000 }
).catch(() => {});
await page.waitForTimeout(8000);

const result = await page.evaluate(() => {
  // Encontra todos os elementos com classe CardCar_
  const cardEls = Array.from(document.querySelectorAll('[class*="CardCar_card"]'));

  const cards = cardEls.slice(0, 3).map(el => {
    const txt = el.innerText || '';
    const img = el.querySelector('img');
    // Todos os spans e ps
    const spans = Array.from(el.querySelectorAll('span, p, h1, h2, h3, div')).map(e => ({
      tag: e.tagName,
      cls: (e.className || '').slice(0, 50),
      text: (e.innerText || '').trim().slice(0, 60),
    })).filter(x => x.text);
    return {
      cls: (el.className || '').slice(0, 80),
      imgSrc: img ? img.src : '',
      text: txt.slice(0, 300),
      spans: spans.slice(0, 15),
    };
  });

  // Se nenhum CardCar_card, tenta CardCar_ genérico
  if (cardEls.length === 0) {
    const any = Array.from(document.querySelectorAll('[class*="CardCar"]'));
    return { count: 0, anyCardCar: any.slice(0, 5).map(e => ({ cls: (e.className||'').slice(0,80), tag: e.tagName })), cards: [] };
  }

  return { count: cardEls.length, cards, anyCardCar: [] };
});

console.log('CardCar count:', result.count);
if (result.anyCardCar.length) console.log('Qualquer CardCar:', JSON.stringify(result.anyCardCar, null, 2));
result.cards.forEach((c, i) => {
  console.log(`\n=== Card ${i} cls="${c.cls}" ===`);
  console.log('IMG:', c.imgSrc);
  console.log('TEXT:', c.text);
  console.log('SPANS:', JSON.stringify(c.spans, null, 2));
});

await browser.close();
