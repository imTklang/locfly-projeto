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
  if (/apisiterac\.unidas/i.test(url) && !/cms\/(navigation|location-terms|pacotes|popups|feature|store-popups)/i.test(url)) {
    console.log('[REQ]', req.method(), url.slice(0, 200));
    const auth = req.headers()['authorization'];
    if (auth) console.log('  AUTH:', auth.slice(0, 100));
  }
});
page.on('response', async res => {
  const url = res.url();
  if (/apisiterac\.unidas/i.test(url) && !/cms\/(navigation|location-terms|pacotes|popups|feature|store-popups)/i.test(url)) {
    const body = await res.text().catch(() => '');
    apiCalls.push({ status: res.status(), url, body: body.slice(0, 8000) });
    console.log('[RES]', res.status(), url.slice(0, 200));
    if (body.length > 2) console.log('  body:', body.slice(0, 800));
  }
});
page.on('framenavigated', frame => {
  if (frame === page.mainFrame()) console.log('[NAV]', frame.url().slice(0, 120));
});

await page.goto('https://www.unidas.com.br/reserve-um-carro', { waitUntil: 'domcontentloaded', timeout: 30000 });
await page.waitForTimeout(5000);

// ── Step 1: Store selection ────────────────────────────────────────────────
await page.evaluate(() => {
  const input = document.querySelector('input[placeholder="Loja de retirada"]');
  if (input) { input.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); input.focus(); input.click(); }
});
await page.waitForTimeout(300);
await page.keyboard.type('São Paulo', { delay: 80 });
await page.waitForTimeout(4000);

const storeClick = await page.evaluate(() => {
  const lis = Array.from(document.querySelectorAll('li.desktop.quick-withdrawal'));
  const airport = lis.find(li => /aeroporto|airport|CGH|GRU/i.test(li.textContent || '') && window.getComputedStyle(li).display !== 'none')
    || lis.find(li => window.getComputedStyle(li).display !== 'none');
  if (!airport) return 'not found';
  airport.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
  airport.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  return 'clicked: ' + airport.textContent?.trim().slice(0, 60);
});
console.log('\n[STORE]', storeClick);
await page.waitForTimeout(2000);

// ── Step 2: Click pickup date input ───────────────────────────────────────
const dateClickResult = await page.evaluate(() => {
  const inputs = Array.from(document.querySelectorAll('input[type="text"]'));
  const d = inputs.find(i => i.placeholder === 'Data de retirada');
  if (!d) return 'not found';
  d.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
  d.focus();
  d.click();
  return 'clicked: ' + d.placeholder + ' class=' + String(d.className || '');
});
console.log('[DATE_CLICK]', dateClickResult);
await page.waitForTimeout(1500);

// ── Step 3: Navigate mat-datepicker to June 2026 and click day 15 ─────────
// Dump calendar state
const calState = await page.evaluate(() => {
  // mat-datepicker uses specific classes
  const nextBtn = document.querySelector('button.mat-calendar-next-button, [aria-label="Next month"]');
  const prevBtn = document.querySelector('button.mat-calendar-previous-button, [aria-label="Previous month"]');
  const periodBtn = document.querySelector('button.mat-calendar-period-button, .mat-calendar-period-button');
  const cells = Array.from(document.querySelectorAll('td.mat-calendar-body-cell, .mat-calendar-body-cell'));
  const header = document.querySelector('.mat-calendar-header, mat-calendar-header');
  return {
    nextBtnFound: !!nextBtn,
    prevBtnFound: !!prevBtn,
    periodBtnFound: !!periodBtn,
    periodText: periodBtn?.textContent?.trim(),
    cellCount: cells.length,
    cellSamples: cells.slice(0, 5).map(c => ({ label: c.getAttribute('aria-label'), text: c.textContent?.trim() })),
    headerText: header?.textContent?.trim(),
    // Also try other calendar selectors
    overlayCount: document.querySelectorAll('.cdk-overlay-container *').length,
  };
});
console.log('[CAL_STATE]', JSON.stringify(calState));

// Navigate to next month if needed (June 2026)
const navigated = await page.evaluate(() => {
  const periodBtn = document.querySelector('button.mat-calendar-period-button');
  const period = periodBtn?.textContent?.trim() || '';
  // If May 2026, click next to go to June 2026
  const isJune = /junho|june|jun/i.test(period) || period.includes('6 2026') || period.includes('Jun');
  if (!isJune) {
    const nextBtn = document.querySelector('button.mat-calendar-next-button');
    if (nextBtn) { nextBtn.click(); return 'clicked next: was=' + period; }
    return 'next btn not found, period=' + period;
  }
  return 'already june: ' + period;
});
console.log('[CAL_NAV]', navigated);
await page.waitForTimeout(1000);

// Dump cells after navigation
const cells = await page.evaluate(() => {
  const cellEls = Array.from(document.querySelectorAll('td.mat-calendar-body-cell, button.mat-calendar-body-cell-content'));
  return cellEls.map(c => ({
    label: c.getAttribute('aria-label'),
    text: c.textContent?.trim(),
    disabled: c.hasAttribute('disabled') || c.classList.contains('mat-calendar-body-disabled'),
  })).filter(c => c.text && /^\d+$/.test(c.text)).slice(0, 35);
});
console.log('[CAL_CELLS]', JSON.stringify(cells.slice(0, 10)));

// Click day 15
const day15 = await page.evaluate(() => {
  // Try aria-label approach
  const allCells = Array.from(document.querySelectorAll('td.mat-calendar-body-cell'));
  for (const cell of allCells) {
    const label = cell.getAttribute('aria-label') || '';
    const btn = cell.querySelector('button, .mat-calendar-body-cell-content');
    if (/\b15\b/.test(label) && btn && !cell.classList.contains('mat-calendar-body-disabled')) {
      btn.click();
      return 'clicked day 15: label=' + label;
    }
  }
  // Fallback: find button with text "15"
  const btns = Array.from(document.querySelectorAll('.mat-calendar-body-cell-content, td.mat-calendar-body-cell button'));
  const btn15 = btns.find(b => b.textContent?.trim() === '15');
  if (btn15) { btn15.click(); return 'clicked btn 15'; }
  return 'day 15 not found, cells=' + allCells.length;
});
console.log('[DAY15]', day15);
await page.waitForTimeout(2000);

// ── Step 4: Check hora de retirada ────────────────────────────────────────
const state3 = await page.evaluate(() => {
  return Array.from(document.querySelectorAll('input[type="text"]')).map(i => ({
    placeholder: i.placeholder, value: i.value?.slice(0, 60), class: String(i.className || '').slice(0, 60),
  })).slice(0, 8);
});
console.log('[STATE_AFTER_DATE15]', JSON.stringify(state3));

const horaState = state3.find(i => i.placeholder === 'Hora de retirada');
console.log('[HORA_STATE]', JSON.stringify(horaState));

if (horaState && !horaState.class.includes('disabled')) {
  console.log('[HORA] is enabled — clicking...');
  await page.evaluate(() => {
    const inputs = Array.from(document.querySelectorAll('input[type="text"]'));
    const h = inputs.find(i => i.placeholder === 'Hora de retirada');
    if (h) { h.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); h.focus(); h.click(); }
  });
  await page.waitForTimeout(1000);

  // Inspect dropdown
  const dropdownInfo = await page.evaluate(() => {
    // UNIDAS hora dropdown
    const timeLis = Array.from(document.querySelectorAll('ul li')).filter(li => {
      const t = li.textContent?.trim() || '';
      return /^\d{2}:\d{2}/.test(t) && window.getComputedStyle(li).display !== 'none';
    });
    const anyDropdown = document.querySelectorAll('[class*="dropdown"], [class*="hora"], [class*="hour"]');
    return {
      timeLiCount: timeLis.length,
      timeLis: timeLis.slice(0, 8).map(li => li.textContent?.trim()),
      dropdownCount: anyDropdown.length,
      dropdownClasses: Array.from(anyDropdown).slice(0, 5).map(d => String(d.className || '').slice(0, 50)),
    };
  });
  console.log('[HORA_DROPDOWN]', JSON.stringify(dropdownInfo));

  if (dropdownInfo.timeLiCount > 0) {
    const horaClicked = await page.evaluate(() => {
      const timeLis = Array.from(document.querySelectorAll('ul li')).filter(li => {
        const t = li.textContent?.trim() || '';
        return /^\d{2}:\d{2}/.test(t) && window.getComputedStyle(li).display !== 'none';
      });
      const ten = timeLis.find(li => li.textContent?.trim() === '10:00') || timeLis[4] || timeLis[0];
      if (ten) { ten.click(); return 'hora: ' + ten.textContent?.trim(); }
      return 'not found';
    });
    console.log('[HORA_CLICKED]', horaClicked);
    await page.waitForTimeout(1500);
  }

  // Check return date enabled
  const state4 = await page.evaluate(() => {
    return Array.from(document.querySelectorAll('input[type="text"]')).map(i => ({
      placeholder: i.placeholder, value: i.value?.slice(0, 60), class: String(i.className || '').slice(0, 60),
    })).slice(0, 8);
  });
  console.log('[STATE_AFTER_HORA]', JSON.stringify(state4));

  // Fill return date
  const retDateState = state4.find(i => i.placeholder === 'Data de devolução');
  if (retDateState && !retDateState.class.includes('disabled')) {
    await page.evaluate(() => {
      const inputs = Array.from(document.querySelectorAll('input[type="text"]'));
      const d = inputs.find(i => i.placeholder === 'Data de devolução');
      if (d) { d.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); d.focus(); d.click(); }
    });
    await page.waitForTimeout(1500);

    // Navigate calendar + click day 20 for June
    await page.evaluate(() => {
      const period = document.querySelector('button.mat-calendar-period-button')?.textContent?.trim() || '';
      const isJune = /junho|june|jun/i.test(period);
      if (!isJune) {
        const nextBtn = document.querySelector('button.mat-calendar-next-button');
        if (nextBtn) nextBtn.click();
      }
    });
    await page.waitForTimeout(800);

    const day20 = await page.evaluate(() => {
      const allCells = Array.from(document.querySelectorAll('td.mat-calendar-body-cell'));
      for (const cell of allCells) {
        const label = cell.getAttribute('aria-label') || '';
        const btn = cell.querySelector('button, .mat-calendar-body-cell-content');
        if (/\b20\b/.test(label) && btn && !cell.classList.contains('mat-calendar-body-disabled')) {
          btn.click(); return 'clicked day 20: label=' + label;
        }
      }
      const btns = Array.from(document.querySelectorAll('.mat-calendar-body-cell-content'));
      const btn20 = btns.find(b => b.textContent?.trim() === '20');
      if (btn20) { btn20.click(); return 'clicked btn 20'; }
      return 'day 20 not found';
    });
    console.log('[DAY20]', day20);
    await page.waitForTimeout(1500);

    // Fill return hora
    const state5 = await page.evaluate(() => {
      return Array.from(document.querySelectorAll('input[type="text"]')).map(i => ({
        placeholder: i.placeholder, value: i.value?.slice(0, 60), class: String(i.className || '').slice(0, 60),
      })).slice(0, 8);
    });
    console.log('[STATE_AFTER_RET_DATE]', JSON.stringify(state5));

    const retHoraState = state5.find(i => i.placeholder === 'Hora de devolução');
    if (retHoraState && !retHoraState.class.includes('disabled')) {
      await page.evaluate(() => {
        const inputs = Array.from(document.querySelectorAll('input[type="text"]'));
        const h = inputs.find(i => i.placeholder === 'Hora de devolução');
        if (h) { h.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); h.focus(); h.click(); }
      });
      await page.waitForTimeout(1000);
      const retHoraClicked = await page.evaluate(() => {
        const timeLis = Array.from(document.querySelectorAll('ul li')).filter(li => {
          const t = li.textContent?.trim() || '';
          return /^\d{2}:\d{2}/.test(t) && window.getComputedStyle(li).display !== 'none';
        });
        const ten = timeLis.find(li => li.textContent?.trim() === '10:00') || timeLis[4] || timeLis[0];
        if (ten) { ten.click(); return 'ret hora: ' + ten.textContent?.trim(); }
        return 'not found';
      });
      console.log('[RET_HORA]', retHoraClicked);
      await page.waitForTimeout(1500);
    }
  }

  // ── Final state + submit ───────────────────────────────────────────────────
  const finalState = await page.evaluate(() => {
    return Array.from(document.querySelectorAll('input[type="text"]')).map(i => ({
      placeholder: i.placeholder, value: i.value?.slice(0, 60), class: String(i.className || '').slice(0, 60),
    })).slice(0, 8);
  });
  console.log('[FINAL_STATE]', JSON.stringify(finalState));

  const buttons = await page.evaluate(() => {
    return Array.from(document.querySelectorAll('button')).map(b => ({
      text: b.textContent?.trim().slice(0, 30), class: String(b.className || '').slice(0, 50), disabled: b.disabled,
    })).filter(b => b.text && window.getComputedStyle(b).display !== 'none').slice(0, 10);
  });
  console.log('[BUTTONS]', JSON.stringify(buttons));

  const submitClicked = await page.evaluate(() => {
    const btns = Array.from(document.querySelectorAll('button'));
    const submit = btns.find(b => !b.disabled && /buscar|pesquisar|search|ver veículos|ver grupos/i.test(b.textContent || '') && window.getComputedStyle(b).display !== 'none');
    if (submit) { submit.click(); return 'clicked: ' + submit.textContent?.trim().slice(0, 30); }
    // Try validar
    const validar = btns.find(b => !b.disabled && /validar/i.test(b.textContent || ''));
    if (validar) { validar.click(); return 'validar: ' + validar.textContent?.trim(); }
    return 'no submit, btns: ' + btns.filter(b => !b.disabled).map(b => b.textContent?.trim().slice(0, 15)).join(' | ');
  });
  console.log('[SUBMIT]', submitClicked);
  await page.waitForTimeout(12000);
  console.log('[URL_AFTER_SUBMIT]', page.url());

  // Scrape vehicle cards
  const vehicles = await page.evaluate(() => {
    // UNIDAS results page structure
    const selectors = ['[class*="grupo-carro"], [class*="group-car"]', 'app-group-car, app-car-group', '[data-qa*="car"], [data-qa*="vehicle"]', '[class*="card-veiculo"], [class*="car-card"]', '.card'];
    for (const sel of selectors) {
      const els = document.querySelectorAll(sel);
      if (els.length > 0) return { sel, count: els.length, samples: Array.from(els).slice(0, 3).map(e => e.textContent?.trim().slice(0, 120)) };
    }
    const h1s = Array.from(document.querySelectorAll('h1,h2')).map(h => h.textContent?.trim().slice(0, 80)).filter(Boolean);
    return { sel: 'none', count: 0, h1s, body: document.body.innerText?.slice(0, 400) };
  });
  console.log('[VEHICLES]', JSON.stringify(vehicles));
} else {
  console.log('[ERROR] Hora disabled after date click. Date might not have been selected.');
}

console.log('\n=== API calls ===');
apiCalls.forEach(c => {
  console.log(`[${c.status}]`, c.url?.slice(0, 200));
  if (c.body?.length > 2) console.log('  body:', c.body.slice(0, 800));
});

await browser.close();
