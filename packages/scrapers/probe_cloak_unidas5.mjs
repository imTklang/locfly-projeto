import { launch } from 'cloakbrowser';

const browser = await launch({
  headless: true, locale: 'pt-BR', timezone: 'America/Sao_Paulo',
  humanize: true, args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
});
const context = await browser.newContext({ locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', viewport: { width: 1366, height: 768 } });
const page = await context.newPage();

const apiCalls = [];
page.on('request', req => {
  const url = req.url();
  if (/apisiterac\.unidas/i.test(url) && !/cms\/(navigation|location-terms|pacotes|popups|feature)/i.test(url)) {
    const body = req.postData();
    console.log('[REQ]', req.method(), url.slice(0, 200));
    if (body) console.log('  body:', body.slice(0, 500));
    const auth = req.headers()['authorization'];
    if (auth) console.log('  auth:', auth.slice(0, 100));
  }
});
page.on('response', async res => {
  const url = res.url();
  if (/apisiterac\.unidas/i.test(url) && !/cms\/(navigation|location-terms|pacotes|popups|feature)/i.test(url)) {
    const body = await res.text().catch(() => '');
    apiCalls.push({ status: res.status(), url, body: body.slice(0, 5000) });
    console.log('[RES]', res.status(), url.slice(0, 200));
    if (body.length > 2) console.log('  body:', body.slice(0, 500));
  }
});
page.on('framenavigated', frame => {
  if (frame === page.mainFrame()) console.log('[NAV]', frame.url().slice(0, 120));
});

await page.goto('https://www.unidas.com.br/reserve-um-carro', { waitUntil: 'domcontentloaded', timeout: 30000 });
await page.waitForTimeout(5000);

// Step 1: Click location input via JS
await page.evaluate(() => {
  const input = document.querySelector('input[placeholder="Loja de retirada"]');
  if (input) {
    input.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    input.focus();
    input.click();
  }
});
await page.waitForTimeout(300);
await page.keyboard.type('São Paulo', { delay: 80 });
await page.waitForTimeout(4000);

// Step 2: Check what LI suggestions are available
const suggestions = await page.evaluate(() => {
  const lis = Array.from(document.querySelectorAll('li.desktop.quick-withdrawal, li[class*="quick-withdrawal"]'));
  return lis.map(li => ({
    class: li.className,
    text: li.textContent?.trim().slice(0, 100),
    visible: window.getComputedStyle(li).display !== 'none',
    html: li.outerHTML.slice(0, 300),
  }));
});
console.log('\nLI suggestions (quick-withdrawal):', JSON.stringify(suggestions.slice(0, 5), null, 2));

// Step 3: Click the first airport suggestion (Congonhas CGH or first one)
const clickResult = await page.evaluate(() => {
  // Try li.desktop.quick-withdrawal
  const lis = Array.from(document.querySelectorAll('li.desktop.quick-withdrawal'));
  for (const li of lis) {
    if (window.getComputedStyle(li).display !== 'none') {
      // Click the span or div inside (Angular listens on child elements)
      const span = li.querySelector('span, div');
      const target = span || li;
      target.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      target.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      li.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      li.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      return 'clicked: ' + li.textContent?.trim().slice(0, 80);
    }
  }
  // Fallback: try any suggestion list item
  const anyLi = document.querySelector('li[class*="withdrawal"]') || document.querySelector('[class*="suggestion"] li');
  if (anyLi) {
    anyLi.click();
    return 'clicked fallback: ' + anyLi.textContent?.trim().slice(0, 80);
  }
  return 'not found';
});
console.log('\nClick result:', clickResult);
await page.waitForTimeout(3000);

// Step 4: Check input value and date input state
const state1 = await page.evaluate(() => {
  const inputs = Array.from(document.querySelectorAll('input[type="text"]')).map(i => ({
    placeholder: i.placeholder?.slice(0, 40),
    value: i.value?.slice(0, 60),
    class: i.className?.slice(0, 60),
    disabled: i.disabled,
  }));
  return inputs.slice(0, 8);
});
console.log('\nForm state after store click:', JSON.stringify(state1));

// Step 5: Check if date is now enabled and try to fill it
const dateEnabled = state1.find(i => /data.*retirada|retirada/i.test(i.placeholder || ''));
console.log('\nDate input:', JSON.stringify(dateEnabled));

if (dateEnabled && !dateEnabled.class?.includes('disabled')) {
  console.log('\nDate input is ENABLED — trying to fill...');

  // Click date input
  const dateClicked = await page.evaluate(() => {
    const inputs = Array.from(document.querySelectorAll('input[type="text"]'));
    const dateIn = inputs.find(i => /data.*retirada|retirada/i.test(i.placeholder || ''));
    if (!dateIn) return 'not found';
    dateIn.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    dateIn.focus();
    dateIn.click();
    return 'clicked date: ' + dateIn.placeholder;
  });
  console.log('Date click:', dateClicked);
  await page.waitForTimeout(1000);

  // Check if calendar appeared
  const calInfo = await page.evaluate(() => {
    const cals = document.querySelectorAll('[class*="calendar"], [class*="datepicker"], [class*="picker"], .ngb-dp, mat-datepicker, .mat-calendar');
    const days = document.querySelectorAll('[class*="day"]:not([class*="display"])');
    return {
      calCount: cals.length,
      calClasses: Array.from(cals).map(c => c.className?.slice(0, 50)),
      dayCount: days.length,
      dayClasses: Array.from(days).slice(0, 5).map(d => d.className?.slice(0, 40) + '|' + d.textContent?.trim()),
    };
  });
  console.log('Calendar info:', JSON.stringify(calInfo));

  // Try typing date
  await page.keyboard.type('15/06/2026', { delay: 50 });
  await page.waitForTimeout(1000);
  await page.keyboard.press('Tab');
  await page.waitForTimeout(1000);
} else {
  console.log('\nDate input still DISABLED — store selection did not work');

  // Try clicking the suggestion again with more specificity
  const retry = await page.evaluate(() => {
    // Try the d-flex div inside quick-withdrawal
    const divs = Array.from(document.querySelectorAll('li.desktop.quick-withdrawal div.d-flex, li[class*="quick-withdrawal"] .d-flex'));
    if (divs.length > 0) {
      divs[0].click();
      return 'clicked d-flex: ' + divs[0].textContent?.trim().slice(0, 80);
    }
    // Try ng-option or app-search-result elements
    const opts = Array.from(document.querySelectorAll('[class*="ng-option"], app-search-result, [class*="search-result"]'));
    if (opts.length > 0) {
      opts[0].click();
      return 'clicked ng-option: ' + opts[0].textContent?.trim().slice(0, 80);
    }
    return 'no element found';
  });
  console.log('\nRetry click:', retry);
  await page.waitForTimeout(2000);

  // Check again
  const state2 = await page.evaluate(() => {
    const inputs = Array.from(document.querySelectorAll('input[type="text"]')).map(i => ({
      placeholder: i.placeholder?.slice(0, 40),
      value: i.value?.slice(0, 60),
      class: i.className?.slice(0, 60),
    }));
    return inputs.slice(0, 8);
  });
  console.log('State after retry:', JSON.stringify(state2));
}

// Step 6: Inspect Angular component structure
const angularInfo = await page.evaluate(() => {
  const input = document.querySelector('input[placeholder="Loja de retirada"]');
  if (!input) return {};
  // Try to find the Angular component instance
  const ngEl = input.closest('app-search-input, app-autocomplete, app-search, [class*="search"]');
  const ngKey = Object.keys(input).find(k => k.startsWith('__ngContext') || k.startsWith('__zone'));
  return {
    closestAngular: ngEl?.tagName + '.' + ngEl?.className?.slice(0, 40),
    ngKey,
    // DOM around input
    parentHTML: input.parentElement?.outerHTML?.slice(0, 500),
  };
});
console.log('\nAngular info:', JSON.stringify(angularInfo));

// Step 7: Try navigating directly to known UNIDAS results URL format
console.log('\n── Probing direct URL navigation ──');
const testUrl = 'https://www.unidas.com.br/reserve-um-carro/grupos?agencia=GRU1&retirada=2026-06-15T10:00&devolucao=2026-06-20T10:00';
await page.goto(testUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
console.log('[NAV direct] URL:', page.url());
await page.waitForTimeout(6000);
console.log('[NAV direct] Final URL:', page.url());

const directState = await page.evaluate(() => {
  const h1s = Array.from(document.querySelectorAll('h1,h2,h3')).map(h => h.textContent?.trim().slice(0, 80)).filter(Boolean);
  const cards = document.querySelectorAll('[class*="car-group"], [class*="vehicle-card"], [class*="grupo-carro"], [class*="veiculo"]');
  const allText = document.body.innerText?.slice(0, 600);
  return { h1s, carCount: cards.length, bodyText: allText };
});
console.log('Direct URL h1s:', directState.h1s);
console.log('Direct URL car count:', directState.carCount);
console.log('Direct URL body:', directState.bodyText?.slice(0, 300));

console.log('\n=== All API calls ===');
apiCalls.forEach(c => {
  console.log(`[${c.status}]`, c.url?.slice(0, 200));
  if (c.body && c.body.length > 2) console.log('  body:', c.body.slice(0, 300));
});

await browser.close();
