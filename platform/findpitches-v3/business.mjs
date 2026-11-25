// The business behind FindPitches and PitchList: the one place these details
// live. The legal pages (docs/legal/, built by build-legal-pages.mjs), the
// PitchList legal pages and the customer emails all read them from here, so a
// change of address is one edit plus a rebuild.
// Confirmed by Chris on 25 November 2026. Public by design: required on the
// websites (Electronic Commerce Regulations 2002 reg. 6; Consumer Contracts
// Regulations 2013 sch. 2). Never add a private mailbox or a personal phone number.
export const BUSINESS = Object.freeze({
  legal_name: 'Christopher Charles Tucker',
  structure: 'sole trader',
  trading_names: Object.freeze(['FindPitches', 'PitchList']),
  address: Object.freeze(['80 Cedar Drive', 'Edenbridge', 'Kent', 'TN8 5JT', 'United Kingdom']),
  country: 'England',
  vat_registered: false,
  governing_law: 'England and Wales',
  // Correspondence: general (support, complaints, subscriptions, data protection);
  // organisers and listings; PitchList's existing address.
  email: Object.freeze({ hello: 'hello@findpitches.com', listings: 'listings@findpitches.com', pitchlist: 'hello@pitchlist.uk' }),
  // ICO data protection fee: not yet assessed or registered (Chris's action). Set the
  // number here only once it exists; the privacy notice then shows it.
  ico_registration: null,
});
export const ADDRESS_LINE = BUSINESS.address.join(', ');
export const IDENTITY_LINE = `FindPitches and PitchList are trading names of ${BUSINESS.legal_name}, a ${BUSINESS.structure}. ${ADDRESS_LINE}.`;
