import { launch } from 'cloakbrowser';

const browser = await launch({
  headless: true, locale: 'pt-BR', timezone: 'America/Sao_Paulo',
  humanize: true, args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
});
const context = await browser.newContext({ locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', viewport: { width: 1366, height: 768 } });
const page = await context.newPage();

page.on('request', req => {
  const url = req.url();
  if (!/\.(css|js|png|jpg|woff|svg|ico|gif)/.test(url)) {
    console.log('[REQ]', req.method(), url.slice(0, 200));
  }
});
page.on('response', async res => {
  const url = res.url();
  if (!/\.(css|js|png|jpg|woff|svg|ico|gif)/.test(url)) {
    const ct = res.headers()['content-type'] || '';
    if (ct.includes('json')) {
      const body = await res.text().catch(() => '');
      console.log('[RES JSON]', res.status(), url.slice(0, 200));
      if (body.length > 2) console.log('  body:', body.slice(0, 400));
    } else {
      console.log('[RES]', res.status(), url.slice(0, 150));
    }
  }
});
page.on('framenavigated', frame => {
  if (frame === page.mainFrame()) console.log('[NAV]', frame.url().slice(0, 150));
});

const searchUrl = 'https://www.hertz.com/rentacar/reservation/?startLocationCode=GRUA&startDate=2026-06-15&endDate=2026-06-20&countryCode=BR';
console.log('Loading:', searchUrl);
await page.goto(searchUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
await page.waitForTimeout(12000);

console.log('\nFinal URL:', page.url());
const bodyPreview = await page.evaluate(() => document.body?.innerText?.slice(0, 500));
console.log('Body:', bodyPreview);

await browser.close();
