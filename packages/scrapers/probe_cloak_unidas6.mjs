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
    if (body.length > 2) console.log('  body:', body.slice(0, 600));
  }
});
page.on('framenavigated', frame => {
  if (frame === page.mainFrame()) console.log('[NAV]', frame.url().slice(0, 120));
});

await page.goto('https://www.unidas.com.br/reserve-um-carro', { waitUntil: 'domcontentloaded', timeout: 30000 });
await page.waitForTimeout(5000);

// ── Step 1: Select store via autocomplete ──────────────────────────────────
await page.evaluate(() => {
  const input = document.querySelector('input[placeholder="Loja de retirada"]');
  if (input) { input.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); input.focus(); input.click(); }
});
await page.waitForTimeout(300);
await page.keyboard.type('São Paulo', { delay: 80 });
await page.waitForTimeout(4000);

const storeClick = await page.evaluate(() => {
  const lis = Array.from(document.querySelectorAll('li.desktop.quick-withdrawal'));
  // Prefer airport (quick-withdrawal with airport icon)
  const airport = lis.find(li => {
    const txt = li.textContent?.trim() || '';
    return /aeroporto|airport|CGH|GRU/i.test(txt) && window.getComputedStyle(li).display !== 'none';
  }) || lis.find(li => window.getComputedStyle(li).display !== 'none');
  if (!airport) return 'not found';
  airport.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
  airport.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  return 'clicked: ' + airport.textContent?.trim().slice(0, 80);
});
console.log('\n[STORE]', storeClick);
await page.waitForTimeout(2000);

// ── Step 2: Check state and find date input ────────────────────────────────
const state = await page.evaluate(() => {
  return Array.from(document.querySelectorAll('input[type="text"]')).map(i => ({
    placeholder: i.placeholder, value: i.value?.slice(0, 60),
    class: String(i.className || ''), disabled: i.disabled,
  })).slice(0, 10);
});
console.log('\n[STATE]', JSON.stringify(state));

// ── Step 3: Fill pickup date ───────────────────────────────────────────────
const datePickup = state.find(i => i.placeholder === 'Data de retirada');
console.log('[DATE_PICKUP]', JSON.stringify(datePickup));

if (datePickup && !datePickup.class.includes('disabled')) {
  // Click the date input
  await page.evaluate(() => {
    const inputs = Array.from(document.querySelectorAll('input[type="text"]'));
    const d = inputs.find(i => i.placeholder === 'Data de retirada');
    if (d) { d.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); d.focus(); d.click(); }
  });
  await page.waitForTimeout(1000);

  // Check what appeared after clicking date
  const afterDateClick = await page.evaluate(() => {
    const cals = document.querySelectorAll('[class*="calendar"], [class*="datepicker"], [class*="picker"], ngb-datepicker, mat-calendar, .mat-calendar, [class*="flatpickr"]');
    const days = document.querySelectorAll('td[class*="day"], .ngb-dp-day, [class*="day"]:not([class*="display"]):not([class*="holiday"])');
    const inputs = Array.from(document.querySelectorAll('input[type="text"]')).map(i => ({ p: i.placeholder, v: i.value?.slice(0, 30), c: String(i.className || '').slice(0, 50) })).slice(0, 10);
    return {
      calCount: cals.length,
      calTags: Array.from(cals).slice(0, 3).map(c => c.tagName + '.' + String(c.className || '').slice(0, 40)),
      dayCount: days.length,
      days: Array.from(days).slice(0, 5).map(d => ({ t: d.textContent?.trim(), c: String(d.className || '').slice(0, 40) })),
      inputs,
    };
  });
  console.log('[AFTER_DATE_CLICK]', JSON.stringify(afterDateClick));

  // Try typing the date
  await page.keyboard.type('15/06/2026', { delay: 60 });
  await page.waitForTimeout(1000);
  await page.keyboard.press('Tab');
  await page.waitForTimeout(1500);

  const state2 = await page.evaluate(() => {
    return Array.from(document.querySelectorAll('input[type="text"]')).map(i => ({
      placeholder: i.placeholder, value: i.value?.slice(0, 60), class: String(i.className || '').slice(0, 50),
    })).slice(0, 10);
  });
  console.log('[STATE_AFTER_DATE]', JSON.stringify(state2));

  // ── Step 4: Fill hora de retirada ─────────────────────────────────────────
  const horaState = state2.find(i => i.placeholder === 'Hora de retirada');
  console.log('[HORA_STATE]', JSON.stringify(horaState));

  if (horaState && !horaState.class.includes('disabled')) {
    // Click hora input
    await page.evaluate(() => {
      const inputs = Array.from(document.querySelectorAll('input[type="text"]'));
      const h = inputs.find(i => i.placeholder === 'Hora de retirada');
      if (h) { h.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); h.focus(); h.click(); }
    });
    await page.waitForTimeout(1000);

    // Check if dropdown appeared
    const horaOpts = await page.evaluate(() => {
      // UNIDAS uses custom select with li.option or similar
      const opts = document.querySelectorAll('[class*="hora"] li, [class*="hour"] li, [class*="time"] li, [class*="option"]:not([class*="ng-option"])');
      const any = document.querySelectorAll('li[class*="time"], li[class*="hour"]');
      const allLi = Array.from(document.querySelectorAll('ul:not([class*="nav"]) li')).filter(li => {
        const t = li.textContent?.trim() || '';
        return /^\d{2}:\d{2}/.test(t) && window.getComputedStyle(li).display !== 'none';
      });
      return {
        optsCount: opts.length,
        anyCount: any.length,
        timeLis: allLi.slice(0, 8).map(li => li.textContent?.trim()),
        optsText: Array.from(opts).slice(0, 5).map(o => o.textContent?.trim()),
      };
    });
    console.log('[HORA_OPTS]', JSON.stringify(horaOpts));

    if (horaOpts.timeLis.length > 0) {
      // Click 10:00 or first available
      const clicked = await page.evaluate(() => {
        const allLi = Array.from(document.querySelectorAll('ul:not([class*="nav"]) li')).filter(li => {
          const t = li.textContent?.trim() || '';
          return /^\d{2}:\d{2}/.test(t) && window.getComputedStyle(li).display !== 'none';
        });
        const ten = allLi.find(li => li.textContent?.trim() === '10:00') || allLi[0];
        if (ten) { ten.click(); return 'clicked hora: ' + ten.textContent?.trim(); }
        return 'not found';
      });
      console.log('[HORA_CLICKED]', clicked);
      await page.waitForTimeout(1500);
    } else {
      // Try typing
      await page.keyboard.type('10:00', { delay: 50 });
      await page.waitForTimeout(1000);
      await page.keyboard.press('Tab');
      await page.waitForTimeout(1000);
    }
  }

  // ── Step 5: Check state for devolução ─────────────────────────────────────
  const state3 = await page.evaluate(() => {
    return Array.from(document.querySelectorAll('input[type="text"]')).map(i => ({
      placeholder: i.placeholder, value: i.value?.slice(0, 60), class: String(i.className || '').slice(0, 50),
    })).slice(0, 10);
  });
  console.log('[STATE_AFTER_HORA]', JSON.stringify(state3));

  // ── Step 6: Fill return date ───────────────────────────────────────────────
  const retDate = state3.find(i => i.placeholder === 'Data de devolução');
  if (retDate && !retDate.class.includes('disabled')) {
    await page.evaluate(() => {
      const inputs = Array.from(document.querySelectorAll('input[type="text"]'));
      const d = inputs.find(i => i.placeholder === 'Data de devolução');
      if (d) { d.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); d.focus(); d.click(); }
    });
    await page.waitForTimeout(500);
    await page.keyboard.type('20/06/2026', { delay: 60 });
    await page.waitForTimeout(1000);
    await page.keyboard.press('Tab');
    await page.waitForTimeout(1500);

    // Fill return hora
    const state4 = await page.evaluate(() => {
      return Array.from(document.querySelectorAll('input[type="text"]')).map(i => ({
        placeholder: i.placeholder, value: i.value?.slice(0, 60), class: String(i.className || '').slice(0, 50),
      })).slice(0, 10);
    });
    console.log('[STATE_AFTER_RET_DATE]', JSON.stringify(state4));

    const retHora = state4.find(i => i.placeholder === 'Hora de devolução');
    if (retHora && !retHora.class.includes('disabled')) {
      await page.evaluate(() => {
        const inputs = Array.from(document.querySelectorAll('input[type="text"]'));
        const h = inputs.find(i => i.placeholder === 'Hora de devolução');
        if (h) { h.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); h.focus(); h.click(); }
      });
      await page.waitForTimeout(1000);
      const retHoraClicked = await page.evaluate(() => {
        const allLi = Array.from(document.querySelectorAll('ul:not([class*="nav"]) li')).filter(li => {
          const t = li.textContent?.trim() || '';
          return /^\d{2}:\d{2}/.test(t) && window.getComputedStyle(li).display !== 'none';
        });
        const ten = allLi.find(li => li.textContent?.trim() === '10:00') || allLi[0];
        if (ten) { ten.click(); return 'ret hora clicked: ' + ten.textContent?.trim(); }
        return 'ret hora not found';
      });
      console.log('[RET_HORA]', retHoraClicked);
      await page.waitForTimeout(1500);
    }
  }

  // ── Step 7: Submit form ────────────────────────────────────────────────────
  const finalState = await page.evaluate(() => {
    return Array.from(document.querySelectorAll('input[type="text"]')).map(i => ({
      placeholder: i.placeholder, value: i.value?.slice(0, 60), class: String(i.className || '').slice(0, 50),
    })).slice(0, 10);
  });
  console.log('[FINAL_STATE]', JSON.stringify(finalState));

  const buttons = await page.evaluate(() => {
    return Array.from(document.querySelectorAll('button')).map(b => ({
      text: b.textContent?.trim().slice(0, 40),
      class: String(b.className || '').slice(0, 50),
      disabled: b.disabled,
      visible: window.getComputedStyle(b).display !== 'none',
    })).filter(b => b.visible && b.text);
  });
  console.log('[BUTTONS]', JSON.stringify(buttons.slice(0, 10)));

  // Click "Buscar" or "Validar"
  const submitClicked = await page.evaluate(() => {
    const btns = Array.from(document.querySelectorAll('button'));
    const submit = btns.find(b =>
      !b.disabled && /buscar|pesquisar|search|validar|continuar|ver veículos|ver carros/i.test(b.textContent || '')
      && window.getComputedStyle(b).display !== 'none'
    );
    if (submit) { submit.click(); return 'submit: ' + submit.textContent?.trim().slice(0, 40); }
    // Try any non-disabled button
    const any = btns.find(b => !b.disabled && /validar|continuar/i.test(b.className || ''));
    if (any) { any.click(); return 'btn class: ' + String(any.className || '').slice(0, 30); }
    return 'no submit found';
  });
  console.log('[SUBMIT]', submitClicked);
  await page.waitForTimeout(10000);

  console.log('[URL_AFTER_SUBMIT]', page.url());

  // ── Step 8: Scrape vehicle groups ─────────────────────────────────────────
  const vehicles = await page.evaluate(() => {
    const selectors = [
      '[class*="grupo"], [class*="group-car"], [class*="vehicle-card"], [class*="car-card"]',
      '[class*="carro"], [class*="veiculo"]',
      '.card', 'article', '[class*="offer"]',
    ];
    for (const sel of selectors) {
      const els = document.querySelectorAll(sel);
      if (els.length > 0) {
        return { selector: sel, count: els.length, samples: Array.from(els).slice(0, 3).map(e => e.textContent?.trim().slice(0, 100)) };
      }
    }
    const h1s = Array.from(document.querySelectorAll('h1,h2')).map(h => h.textContent?.trim().slice(0, 60)).filter(Boolean);
    return { selector: 'none', count: 0, h1s, bodyText: document.body.innerText?.slice(0, 300) };
  });
  console.log('[VEHICLES]', JSON.stringify(vehicles));
} else {
  console.log('[ERROR] Date input not enabled after store selection');
}

console.log('\n=== API calls ===');
apiCalls.forEach(c => {
  console.log(`[${c.status}]`, c.url?.slice(0, 200));
  if (c.body?.length > 2) console.log('  body:', c.body.slice(0, 600));
});

await browser.close();
