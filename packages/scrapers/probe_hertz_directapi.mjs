// Probe: chamar itinerary/vehicles via fetch do contexto da página (cookies válidos)
// Testar diferentes combinações de pickupHiddenEOAG + countryCode para Guarulhos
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
await page.waitForTimeout(7000); // esperar JS carregar completamente

// Testar vários valores de pickupHiddenEOAG e fields relacionados
const CANDIDATES = [
  // (locCode, autoFill, state, country, searchType, oag)
  { locCode: 'GRUA',  autoFill: 'Guarulhos, BR',  state: 'SP', country: 'BR', searchType: 70, oag: 'GRUA01' },
  { locCode: 'GRUA',  autoFill: 'Guarulhos, BR',  state: 'SP', country: 'BR', searchType: 1,  oag: 'GRUA01' },
  { locCode: 'GRUA',  autoFill: 'Guarulhos, BR',  state: 'SP', country: 'BR', searchType: 70, oag: 'GRUA'   },
  { locCode: 'GRUA',  autoFill: 'Guarulhos, BR',  state: 'SP', country: 'BR', searchType: 1,  oag: 'GRUA'   },
  { locCode: 'Guarulhos',  autoFill: 'Guarulhos, BR',  state: 'SP', country: 'BR', searchType: 70, oag: 'GRUA01' },
  { locCode: 'GRU',   autoFill: 'GRU - Guarulhos',  state: 'SP', country: 'BR', searchType: 70, oag: 'GRUA01' },
];

for (const cand of CANDIDATES) {
  console.log(`\n═══ Testing: locCode="${cand.locCode}", oag="${cand.oag}", searchType=${cand.searchType} ═══`);

  const result = await page.evaluate(async (c) => {
    const baseBody = {
      lastName: '', resSearch: false, showRentalAgreement: false, showEvRentalAgreement: false,
      goldAnytimeRes: false, checkLIS: false, checkFPO: false, buttonLIS: false, buttonFPO: false,
      showBothElements: false, cdpVerificationFailed: false, travelPurposeReq: false,
      forceResHomePage: '', href: '/rentacar/rest/home/form', confirmationNumber: '',
      arrivingUpdate: '', defaultTab: '', militaryClock: 1, majorAirport: '',
      returnAtDifferentLocationCheckbox: '', dropoffLocation: '',
      memberOtherCdpField: '', cdpField: '', corporateRate: '', officialTravel: '',
      pcNumber: '', typeInRateQuote: '', cvNumber: '', itNumber: '',
      originalRqCheckBox: '', checkDiscount: '', affiliateMemberJoin: '',
      affiliateMemberID: '', affiliateCallCount: 0, hertzlinkActive: false, companyId: '',
      pickupDay: '06/20/2026', pickupTime: '12:00',
      dropoffDay: '06/25/2026', dropoffTime: '12:00',
      no1ClubNumber: '', selectedCarType: 'ACAR', ageSelector: '', redeemPoints: '',
      fromLocationSearch: false,
      recommendationBrowserInfo: {
        appCodeName: 'Mozilla', appName: 'Netscape',
        appVersion: '5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
        cookieEnabled: true, language: 'pt-BR', onLine: true, platform: 'Win32',
        product: 'Gecko',
        userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
        visitorId: '',
      },
      GBPEligible: false,
      memberSelectedCdp: '', cdpRadioButton: '',
      // Location fields
      pickupLocation: c.locCode,
      inpPickupAutoFill: c.autoFill,
      inpPickupStateCode: c.state,
      inpPickupCountryCode: c.country,
      inpPickupSearchType: String(c.searchType),
      pickupHiddenEOAG: c.oag,
      // Compute standard dates
      pickupDayStandard: '2026/06/20',
      dropoffDayStandard: '2026/06/25',
      // Drop-off same as pickup
      inpDropoffAutoFill: c.autoFill,
      inpDropoffStateCode: c.state,
      inpDropoffCountryCode: c.country,
      inpDropoffSearchType: String(c.searchType),
      dropoffHiddenEOAG: c.oag,
    };

    try {
      const res = await fetch('/rentacar/rest/hertz/v2/itinerary/vehicles', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
          Accept: 'application/json, text/javascript, */*; q=0.01',
        },
        body: JSON.stringify(baseBody),
        credentials: 'include',
      });
      const text = await res.text();
      return { status: res.status, body: text.slice(0, 1000) };
    } catch(e) {
      return { status: -1, error: String(e) };
    }
  }, cand);

  console.log(`[STATUS] ${result.status}`);
  if (result.error) console.log('[ERROR]', result.error);
  else console.log('[BODY]', result.body);

  if (result.status === 200) {
    try {
      const parsed = JSON.parse(result.body);
      if (parsed.resultInfo?.result === 'success' || parsed.vehicleAvailabilityInfoList || parsed.vehicleList) {
        console.log('\n✅ SUCCESS!');
        writeFileSync('/tmp/hertz_directapi_success.json', result.body);
        console.log('KEYS:', Object.keys(parsed));
        break;
      }
    } catch {}
  }

  // Aguardar um pouco entre tentativas para não bater rate limit
  await page.waitForTimeout(1000);
}

await browser.close();
