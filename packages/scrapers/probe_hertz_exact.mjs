// Probe: reproduzir EXATAMENTE o POST body do form (com pickupHiddenEOAG vazio)
// Testar se DZX006 vem de location válida + outro problema, vs NRX106 = invalid location
import { launch } from 'cloakbrowser';
import { writeFileSync } from 'fs';

const browser = await launch({
  headless: true, locale: 'pt-BR', timezone: 'America/Sao_Paulo',
  humanize: true, args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
});
const ctx = await browser.newContext({ locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', viewport: { width: 1366, height: 768 } });
const page = await ctx.newPage();

page.on('framenavigated', f => {
  if (f === page.mainFrame()) console.log('[NAV]', f.url().slice(0, 80));
});

await page.goto('https://www.hertz.com/rentacar/reservation/?countryCode=BR', {
  waitUntil: 'domcontentloaded', timeout: 30000,
});
await page.waitForTimeout(7000);

// Reproduzir EXATO corpo do form (inpPickup* vazios, pickupHiddenEOAG vazio)
const tests = [
  // Exato como form submission real (inpPickup* vazios)
  { label: 'GRUA-empty-oag', loc: 'GRUA', oag: '', country: '', state: '', searchType: '' },
  { label: 'Guarulhos-empty-oag', loc: 'Guarulhos', oag: '', country: '', state: '', searchType: '' },
  { label: 'São Paulo-empty-oag', loc: 'São Paulo', oag: '', country: '', state: '', searchType: '' },
  // Também testar com countryCode mas sem oag
  { label: 'GRUA-country-no-oag', loc: 'GRUA', oag: '', country: 'BR', state: 'SP', searchType: '70' },
  // Testar com nome completo do aeroporto
  { label: 'GRU-fullname', loc: 'Guarulhos International Airport', oag: '', country: 'BR', state: 'SP', searchType: '70' },
];

for (const t of tests) {
  console.log(`\n═══ "${t.label}" ═══`);

  const res = await page.evaluate(async (t) => {
    const body = {
      lastName: '', resSearch: false, showRentalAgreement: false, showEvRentalAgreement: false,
      goldAnytimeRes: false, checkLIS: false, checkFPO: false, buttonLIS: false, buttonFPO: false,
      showBothElements: false, cdpVerificationFailed: false, travelPurposeReq: false,
      forceResHomePage: '', href: '/rentacar/rest/home/form', confirmationNumber: '',
      arrivingUpdate: '', defaultTab: '', militaryClock: 1, majorAirport: '',
      returnAtDifferentLocationCheckbox: '', dropoffLocation: '',
      inpPickupAutoFill: '', inpPickupStateCode: t.state,
      inpPickupCountryCode: t.country, inpPickupSearchType: t.searchType,
      inpDropoffAutoFill: '', inpDropoffStateCode: '', inpDropoffCountryCode: '', inpDropoffSearchType: '',
      pickupHiddenEOAG: t.oag, dropoffHiddenEOAG: '',
      memberOtherCdpField: '', cdpField: '', corporateRate: '', officialTravel: '',
      pcNumber: '', typeInRateQuote: '', cvNumber: '', itNumber: '',
      originalRqCheckBox: '', checkDiscount: '', affiliateMemberJoin: '',
      affiliateMemberID: '', affiliateCallCount: 0, hertzlinkActive: false, companyId: '',
      pickupDay: '06/20/2026', pickupTime: '19:00',
      dropoffDay: '06/25/2026', dropoffTime: '19:00',
      pickupDayStandard: '2026/20/06', dropoffDayStandard: '2026/25/06',  // <- same wrong format as form
      no1ClubNumber: '', selectedCarType: 'ACAR', ageSelector: '', redeemPoints: '',
      fromLocationSearch: false,
      recommendationBrowserInfo: {
        appCodeName: 'Mozilla', appName: 'Netscape',
        appVersion: '5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0.0.0 Safari/537.36',
        cookieEnabled: true, language: 'pt-BR', onLine: true, platform: 'Win32',
        product: 'Gecko',
        userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0.0.0 Safari/537.36',
        visitorId: '',
      },
      GBPEligible: false, memberSelectedCdp: '', cdpRadioButton: '',
      pickupLocation: t.loc,
    };
    try {
      const r = await fetch('/rentacar/rest/hertz/v2/itinerary/vehicles', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest', Accept: 'application/json, */*' },
        body: JSON.stringify(body),
        credentials: 'include',
      });
      const text = await r.text();
      return { status: r.status, body: text };
    } catch(e) { return { status: -1, error: String(e) }; }
  }, t);

  console.log(`[STATUS] ${res.status}`);
  if (res.error) { console.log('[ERROR]', res.error); continue; }
  try {
    const p = JSON.parse(res.body);
    if (p.resultInfo) console.log('[RESULT]', p.resultInfo.result, '|', p.resultInfo.resultCode);
    if (p.message?.messages?.length) console.log('[MSG]', p.message.messages[0].slice(0, 100));
    if (p.message?.systemErrors?.length) console.log('[SYS]', p.message.systemErrors[0].slice(0, 100));
    if (res.status === 200) {
      console.log('✅ SUCCESS! Keys:', Object.keys(p));
      writeFileSync('/tmp/hertz_exact_success.json', res.body);
    }
  } catch { console.log('[BODY]', res.body.slice(0, 200)); }

  await page.waitForTimeout(1500);
}

await browser.close();
