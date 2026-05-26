import { launch } from 'cloakbrowser';

const browser = await launch({
  headless: true, locale: 'en-US', timezone: 'America/Sao_Paulo',
  humanize: true, args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
});
const context = await browser.newContext({ locale: 'en-US', timezoneId: 'America/Sao_Paulo', viewport: { width: 1366, height: 768 } });
const page = await context.newPage();

const jsonCalls = [];
page.on('request', req => {
  const url = req.url();
  if (/(wordwheel|iteris|vehicleSelect|selectVehicle|vehicle\/search|availability|carClass|rateSearch|rateResult|carList)/i.test(url)) {
    console.log('[KEY_REQ]', req.method(), url.slice(0, 250));
    const body = req.postData();
    if (body) console.log('  POST body:', body.slice(0, 500));
  }
});
page.on('response', async res => {
  const url = res.url();
  const ct = res.headers()['content-type'] || '';
  if ((ct.includes('json') || ct.includes('text/plain'))
    && !/(banner|policy|navigation|homeOverlays|content\/1778|content\/regional|A-thou|Incapsula|analytics|doubleclick|securiti|amplitude|demdex|footer)/i.test(url)) {
    const body = await res.text().catch(() => '');
    jsonCalls.push({ status: res.status(), url, body });
    console.log('[RES JSON]', res.status(), url.slice(0, 200));
    if (body.length > 2 && body.length < 10000) console.log('  body:', body.slice(0, 1000));
  }
});
page.on('framenavigated', frame => {
  if (frame === page.mainFrame()) console.log('[NAV]', frame.url().slice(0, 150));
});

// Use en-US locale to avoid language change redirect
const searchUrl = 'https://www.hertz.com/rentacar/reservation/?startLocationCode=GRUA&startDate=2026-06-15&endDate=2026-06-20&countryCode=BR';
await page.goto(searchUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
await page.waitForTimeout(6000);

// Accept cookies
await page.evaluate(() => {
  for (const btn of document.querySelectorAll('button, a, [role="button"]')) {
    if (/aceite|accept|aceitar/i.test(btn.textContent || '')) { btn.click(); return; }
  }
});
await page.waitForTimeout(2000);

// Inspect form
const formInfo = await page.evaluate(() => {
  const forms = Array.from(document.querySelectorAll('form'));
  return forms.map(f => ({
    action: f.action,
    method: f.method,
    id: f.id,
    cls: String(f.className).slice(0, 50),
    inputs: Array.from(f.querySelectorAll('input, select')).map(i => ({
      tag: i.tagName, type: i.type, name: i.name, id: i.id,
      value: i.value?.slice(0, 60), placeholder: i.placeholder?.slice(0, 40),
    })),
  })).slice(0, 3);
});
console.log('[FORMS]', JSON.stringify(formInfo, null, 2));

// Fill location via autocomplete
const locationInput = await page.$('#pickup-location, [name="pickupLocation"], input[id*="pickup"]');
if (locationInput) {
  await locationInput.click({ force: true });
  await page.waitForTimeout(500);
  await locationInput.fill('');
  await locationInput.type('GRU', { delay: 80 });
  await page.waitForTimeout(3000);

  // Check autocomplete suggestions
  const suggestions = await page.evaluate(() => {
    const sels = ['[class*="suggestion"]', '[class*="autocomplete"]', '[class*="wordwheel"]', 'ul li[class*="result"]', '.ui-autocomplete li', '[role="listbox"] li', '[role="option"]'];
    for (const sel of sels) {
      const els = document.querySelectorAll(sel);
      if (els.length > 0) return { sel, count: els.length, items: Array.from(els).slice(0, 5).map(e => e.textContent?.trim().slice(0, 60)) };
    }
    return { sel: 'none' };
  });
  console.log('[SUGGESTIONS]', JSON.stringify(suggestions));

  // Click first suggestion
  const clicked = await page.evaluate(() => {
    const sels = ['[class*="suggestion"]', '[class*="autocomplete"] li', '.ui-autocomplete li', '[role="option"]'];
    for (const sel of sels) {
      const els = document.querySelectorAll(sel);
      if (els.length > 0) {
        els[0].click();
        return 'clicked first: ' + els[0].textContent?.trim().slice(0, 50);
      }
    }
    return 'no suggestion found';
  });
  console.log('[LOCATION_PICK]', clicked);
} else {
  console.log('[LOCATION_INPUT] not found');
}
await page.waitForTimeout(2000);

// Fill dates - try via select or input
const formState = await page.evaluate(() => {
  const allInputs = Array.from(document.querySelectorAll('input, select')).filter(e => e.offsetParent !== null)
    .map(i => ({ tag: i.tagName, type: i.type, name: i.name, id: i.id, value: i.value?.slice(0, 50) }));
  return allInputs;
});
console.log('[FORM_STATE]', JSON.stringify(formState, null, 2));

// Set month/day selects for pickup (June = month 6, day 15)
const datesSet = await page.evaluate(() => {
  const results = [];
  // Month selects
  const monthSelects = document.querySelectorAll('select[name*="Month"], select[id*="month"]');
  monthSelects.forEach((sel, i) => {
    const month = i === 0 ? '6' : '6';  // June for both
    if (sel.querySelector(`option[value="${month}"]`)) {
      sel.value = month;
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      results.push('month select set: ' + month);
    }
  });
  // Day selects
  const daySelects = document.querySelectorAll('select[name*="Day"], select[id*="day"]');
  daySelects.forEach((sel, i) => {
    const day = i === 0 ? '15' : '20';
    if (sel.querySelector(`option[value="${day}"]`)) {
      sel.value = day;
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      results.push('day select set: ' + day);
    }
  });
  // Year selects
  const yearSelects = document.querySelectorAll('select[name*="Year"], select[id*="year"]');
  yearSelects.forEach(sel => {
    if (sel.querySelector('option[value="2026"]')) {
      sel.value = '2026';
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      results.push('year select set: 2026');
    }
  });
  return results;
});
console.log('[DATES_SET]', datesSet);
await page.waitForTimeout(2000);

// Try submit
const beforeSubmitUrl = page.url();
const submitResult = await page.evaluate(() => {
  const btns = Array.from(document.querySelectorAll('button, input[type=submit]'));
  const btn = btns.find(b => !b.disabled && /continuar|res-submit-proxy|next|search/i.test(String(b.className) + (b.textContent || '') + (b.value || '')));
  if (btn) { btn.click(); return 'clicked: ' + (btn.textContent?.trim() || btn.value || btn.className).slice(0, 30); }
  return 'not found. btns: ' + btns.filter(b => !b.disabled).map(b => b.textContent?.trim().slice(0, 15)).filter(Boolean).slice(0,6).join(' | ');
});
console.log('[SUBMIT]', submitResult);

// Wait for vehicle selection page
try {
  await page.waitForURL(url => url !== beforeSubmitUrl && !url.includes('ChangeLanguage'), { timeout: 15000 });
} catch {}
await page.waitForTimeout(15000);

console.log('[URL_AFTER]', page.url());
const bodySnippet = await page.evaluate(() => document.body?.innerText?.slice(0, 600)).catch(() => '');
console.log('[BODY]', bodySnippet);

console.log('\n=== VEHICLE-RELATED JSON ===');
jsonCalls.filter(c => !/(banner|policy|navigation|homeOverlays|wordwheelMoreInfo)/i.test(c.url))
  .forEach(c => {
    console.log(`[${c.status}]`, c.url?.slice(0, 200));
    if (c.body?.length > 2) console.log('  body:', c.body.slice(0, 1500));
  });

await browser.close();
