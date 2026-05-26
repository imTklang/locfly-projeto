import { launch } from 'cloakbrowser';
import { writeFileSync } from 'fs';

const browser = await launch({
  headless: true, locale: 'pt-BR', timezone: 'America/Sao_Paulo',
  humanize: true, args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
});
const context = await browser.newContext({ locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', viewport: { width: 1366, height: 768 } });
const page = await context.newPage();

// Capture ALL requests (not just BFF)
const allReqs = [];
page.on('request', req => {
  const url = req.url();
  // Capture anything not static (images/fonts/css/gtm)
  if (!/\.(png|jpg|jpeg|gif|svg|css|woff|woff2|ttf|ico)(\?|$)/i.test(url) &&
      !/(google-analytics|googletagmanager|facebook|gtm|analytics|nr-data)/i.test(url)) {
    const headers = req.headers();
    const auth = headers['authorization'] || headers['x-api-key'] || headers['x-token'] || '';
    allReqs.push({
      method: req.method(), url: url.slice(0, 200),
      auth: auth.slice(0, 100),
      body: req.postData()?.slice(0, 200)
    });
    if (/bff|movidacloud|api\.movida/i.test(url) || auth) {
      console.log('[REQ]', req.method(), url.slice(0, 150), auth ? `auth:${auth.slice(0, 40)}` : '');
    }
  }
});
page.on('response', async res => {
  const url = res.url();
  if (/bff|movidacloud|api\.movida/i.test(url)) {
    const ct = res.headers()['content-type'] || '';
    const json = ct.includes('json') ? await res.json().catch(() => null) : null;
    const body = json ? JSON.stringify(json).slice(0, 2000) : '';
    console.log('[RES]', res.status(), url.slice(0, 150));
    if (body) console.log('  body:', body.slice(0, 500));
  }
});

console.log('Loading page...');
await page.goto('https://www.movida.com.br/reserva/itinerario-escolher/', {
  waitUntil: 'domcontentloaded', timeout: 30000
});

console.log('\nWaiting 8s for Angular init...');
await page.waitForTimeout(8000);

// Get ALL scripts loaded in the page
const scripts = await page.evaluate(() => {
  return Array.from(document.querySelectorAll('script[src]')).map(s => s.src).filter(s => s);
});
writeFileSync('/tmp/movida_scripts.txt', scripts.join('\n'));
console.log('\nScripts loaded:', scripts.length);
scripts.filter(s => /angular|main|chunk|runtime|vendor|motor|reserva/i.test(s)).forEach(s => console.log(' ', s.slice(0, 150)));

// Check for auth tokens in window/cookies
const authInfo = await page.evaluate(() => {
  return {
    cookies: document.cookie.slice(0, 500),
    localStorage: JSON.stringify(Object.fromEntries(
      Object.keys(localStorage).slice(0, 20).map(k => [k, localStorage.getItem(k)?.slice(0, 100)])
    )),
    sessionStorage: JSON.stringify(Object.fromEntries(
      Object.keys(sessionStorage).slice(0, 20).map(k => [k, sessionStorage.getItem(k)?.slice(0, 100)])
    )),
    // Check for Angular service injection
    ngWindow: typeof window.ng !== 'undefined',
  };
});
console.log('\nAuth info:');
console.log('cookies:', authInfo.cookies.slice(0, 200));
console.log('localStorage keys:', Object.keys(JSON.parse(authInfo.localStorage)));
console.log('sessionStorage keys:', Object.keys(JSON.parse(authInfo.sessionStorage)));
console.log('window.ng:', authInfo.ngWindow);

// Try to make cotacao call FROM within the page (same origin context)
const cotacaoResult = await page.evaluate(async () => {
  const body = JSON.stringify({
    lojaRetirada: 5, lojaDevoluacao: 5,
    dataRetirada: '27/05/2026', horaRetirada: '10:00:00',
    dataDevoluacao: '30/05/2026', horaDevoluacao: '10:00:00'
  });
  try {
    const r = await fetch('https://bff-b2c.movidacloud.com.br/api/v1/cotacao', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
      credentials: 'include', // include cookies
      body
    });
    const text = await r.text();
    return { status: r.status, body: text.slice(0, 500), headers: Object.fromEntries(r.headers.entries()) };
  } catch(e) {
    return { error: e.message };
  }
});
console.log('\nCotacao from page context:', JSON.stringify(cotacaoResult).slice(0, 500));

// NOW select store and capture cotacao request headers
console.log('\n--- Select store and capture exact request ---');
const app = page.locator('app-itinerario');
await app.locator('input[name="loja1"]').fill('Guarulhos');
await page.waitForTimeout(2000);

const sug = app.locator('[class*="ng-box"] li, .autocomplete-item, [class*="autocomplete"] li');
const sugN = await sug.count();
console.log('Suggestions:', sugN);
for (let i = 0; i < sugN; i++) {
  const t = await sug.nth(i).textContent();
  console.log(`  [${i}]:`, t?.trim().slice(0, 60));
}
if (sugN > 0) {
  for (let i = 0; i < sugN; i++) {
    const t = await sug.nth(i).textContent();
    if (t && /aeroporto/i.test(t)) { await sug.nth(i).click(); console.log('clicked store'); break; }
    if (i === sugN - 1) { await sug.first().click(); console.log('clicked first store'); }
  }
  await page.waitForTimeout(3000);
}

// Click on date input
const dateInput = app.locator('[name="data_retirada"], [id="data_retirada"]').first();
await dateInput.click({ force: true });
await page.waitForTimeout(1000);

// Dump entire shadow DOM HTML now for analysis
const fullShadow = await page.evaluate(() => {
  function getHTML(root) {
    let html = root.innerHTML || '';
    for (const el of root.querySelectorAll('*')) {
      if (el.shadowRoot) {
        html += '\n[SHADOW OF ' + el.tagName + ']:' + el.shadowRoot.innerHTML;
      }
    }
    return html;
  }
  const wc = document.querySelector('app-itinerario');
  return wc?.shadowRoot ? getHTML(wc.shadowRoot) : '';
});
writeFileSync('/tmp/movida_fullshadow.html', fullShadow);
console.log('\nFull shadow DOM saved, size:', fullShadow.length);
// Print snippets with buttons/date inputs
const dateLines = fullShadow.match(/(button|app-custom|pika|confirm|data_)[^\n<]{0,200}/gi) || [];
dateLines.slice(0, 20).forEach(l => console.log(' ', l.slice(0, 100)));

console.log('\nAll requests with auth:');
allReqs.filter(r => r.auth).forEach(r => console.log(r.method, r.url.slice(0, 100), 'auth:', r.auth.slice(0, 80)));

await browser.close();
