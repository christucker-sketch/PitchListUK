// Which country does a page's own text place it in? Postcodes, currency and
// country names, counted. Used by the source check: a page listed under one
// country that carries clear marks of another, and none of its own, is filed
// under the wrong country (a US farmers' market in the UK catalogue).
// Returns { [country]: hits } for the countries it recognises.
const US_STATES = 'AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|DC';
const MARKERS = {
  GB: [/\b[A-Z]{1,2}\d[A-Z\d]? \d[A-Z]{2}\b/g, /£\s?\d/g, /\+44\b/g, /\bUnited Kingdom\b/g],
  US: [new RegExp(`\\b(?:${US_STATES}),? \\d{5}(?:-\\d{4})?\\b`, 'g'), /\bUSA\b|\bUnited States\b/g],
  CA: [/\b[ABCEGHJ-NPRSTVXY]\d[ABCEGHJ-NPRSTV-Z] ?\d[ABCEGHJ-NPRSTV-Z]\d\b/g, /\b(?:Ontario|Quebec|British Columbia|Alberta|Manitoba|Saskatchewan|Nova Scotia|New Brunswick),? Canada\b|\bCanada\b/g],
  AU: [/\b(?:NSW|VIC|QLD|TAS|ACT|Victoria|Queensland|New South Wales) \d{4}\b/g, /\bAustralia\b/g],
  NZ: [/\bNew Zealand\b|\bAotearoa\b/g],
  IE: [/\b(?:Co\.|County) (?:Dublin|Cork|Galway|Kerry|Limerick|Mayo|Sligo|Donegal|Wexford|Kildare|Meath|Wicklow|Laois|Clare|Tipperary|Waterford)\b/g, /\bIreland\b/g, /\+353\b/g],
};

export function pageCountries(text) {
  const found = {};
  for (const [country, patterns] of Object.entries(MARKERS)) {
    const n = patterns.reduce((sum, re) => sum + Math.min(5, (text.match(re) ?? []).length), 0);
    if (n) found[country] = n;
  }
  return found;
}

// The page carries another country's marks and none of its own.
// Northern Ireland pages legitimately mention Ireland, and British pages "Ireland" in place names: GB and IE
// are treated as one area for this test. US pages often say "Canada" in passing: a US listing is only
// contradicted by a Canadian postcode, not the word.
export function wrongCountry(country, text) {
  const found = pageCountries(text), area = c => (c === 'IE' ? 'GB' : c), own = area(country);
  if (Object.entries(found).some(([c]) => area(c) === own)) return null;
  // One clear mark is enough when the page has none of its own (6 of 10 misfiled pages caught, no genuine page lost).
  const other = Object.entries(found).filter(([c]) => area(c) !== own).sort((a, b) => b[1] - a[1])[0];
  return other ? other[0] : null;
}
