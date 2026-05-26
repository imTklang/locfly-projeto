// Probe: data CORRETA (2026/06/20) + OAG vazio + location text
// Hipótese: DZX006 é date parsing error; com data correta, backend faz text search por location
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

const TESTS = [
  // Correct dates + empty OAG, various location values
  { label: 'GRUA+correct+emptyOAG',      loc: 'GRUA',      oag: '', std: '2026/06/20', stdEnd: '2026/06/25' },
  { label: 'Guarulhos+correct+emptyOAG', loc: 'Guarulhos', oag: '', std: '2026/06/20', stdEnd: '2026/06/25' },
  { label: 'GRU+correct+emptyOAG',       loc: 'GRU',       oag: '', std: '2026/06/20', stdEnd: '2026/06/25' },
  // Correct dates + empty OAG + country BR
  { label: 'GRUA+correct+country-BR',    loc: 'GRUA',      oag: '', country: 'BR', state: 'SP', std: '2026/06/20', stdEnd: '2026/06/25' },
  // Test with empty pickupDayStandard
  { label: 'GRUA+empty-std',             loc: 'GRUA',      oag: '', std: '', stdEnd: '' },
];

for (const t of TESTS) {
  console.log(`\n═══ "${t.label}" ═══`);
  const res = await page.evaluate(async (t) => {
    const body = {
      lastName: '', resSearch: false, showRentalAgreement: false, showEvRentalAgreement: false,
      goldAnytimeRes: false, checkLIS: false, checkFPO: false, buttonLIS: false, buttonFPO: false,
      showBothElements: false, cdpVerificationFailed: false, travelPurposeReq: false,
      forceResHomePage: '', href: '/rentacar/rest/home/form', confirmationNumber: '',
      arrivingUpdate: '', defaultTab: '', militaryClock: 1, majorAirport: '',
      returnAtDifferentLocationCheckbox: '', dropoffLocation: '',
      inpPickupAutoFill: '', inpPickupStateCode: t.state || '',
      inpPickupCountryCode: t.country || '', inpPickupSearchType: '',
      inpDropoffAutoFill: '', inpDropoffStateCode: '', inpDropoffCountryCode: '', inpDropoffSearchType: '',
      pickupHiddenEOAG: t.oag, dropoffHiddenEOAG: '',
      memberOtherCdpField: '', cdpField: '', corporateRate: '', officialTravel: '',
      pcNumber: '', typeInRateQuote: '', cvNumber: '', itNumber: '',
      originalRqCheckBox: '', checkDiscount: '', affiliateMemberJoin: '',
      affiliateMemberID: '', affiliateCallCount: 0, hertzlinkActive: false, companyId: '',
      pickupDay: '06/20/2026', pickupTime: '12:00',
      dropoffDay: '06/25/2026', dropoffTime: '12:00',
      pickupDayStandard: t.std, dropoffDayStandard: t.stdEnd,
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
    if (p.message?.messages?.length) console.log('[MSG]', p.message.messages[0].slice(0, 120));
    if (p.message?.systemErrors?.length) console.log('[SYS]', p.message.systemErrors[0].slice(0, 80));
    if (res.status === 200) {
      console.log('\n✅ SUCCESS! Keys:', Object.keys(p));
      writeFileSync('/tmp/hertz_dates_success.json', res.body);
      // Print first vehicle
      const findArr = (obj, depth = 0) => {
        if (depth > 6 || !obj || typeof obj !== 'object') return null;
        if (Array.isArray(obj) && obj.length > 0 && typeof obj[0] === 'object') {
          const keys = Object.keys(obj[0]);
          if (keys.some(k => /price|rate|daily|amount|group/i.test(k))) return obj;
        }
        for (const v of Object.values(obj)) { const r = findArr(v, depth+1); if (r) return r; }
        return null;
      };
      const vehicles = findArr(p);
      if (vehicles) console.log(`[VEHICLES] ${vehicles.length} found\n`, JSON.stringify(vehicles[0], null, 2).slice(0, 400));
    }
  } catch { console.log('[BODY]', res.body.slice(0, 200)); }
  await page.waitForTimeout(1000);
}

await browser.close();
