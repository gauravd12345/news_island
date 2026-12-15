// Display names + news search terms for places whose map-data names are abbreviated
// or ambiguous ("Dem. Rep. Congo", "Georgia" the country vs. the US state, ...).

const COUNTRY_FIXES: Record<string, string> = {
  'United States of America': 'United States',
  'Dem. Rep. Congo': 'DR Congo',
  'Central African Rep.': 'Central African Republic',
  'Dominican Rep.': 'Dominican Republic',
  'Bosnia and Herz.': 'Bosnia and Herzegovina',
  'Eq. Guinea': 'Equatorial Guinea',
  'S. Sudan': 'South Sudan',
  'W. Sahara': 'Western Sahara',
  'N. Cyprus': 'Northern Cyprus',
  'Solomon Is.': 'Solomon Islands',
  'Marshall Is.': 'Marshall Islands',
  'Falkland Is.': 'Falkland Islands',
  'Cayman Is.': 'Cayman Islands',
  'Faeroe Is.': 'Faroe Islands',
  'Fr. Polynesia': 'French Polynesia',
  'Fr. S. Antarctic Lands': 'French Southern Lands',
  'St. Vin. and Gren.': 'Saint Vincent and the Grenadines',
  'St. Kitts and Nevis': 'Saint Kitts and Nevis',
  'St. Pierre and Miquelon': 'Saint Pierre and Miquelon',
  'Antigua and Barb.': 'Antigua and Barbuda',
  'Turks and Caicos Is.': 'Turks and Caicos',
  'British Virgin Is.': 'British Virgin Islands',
  'U.S. Virgin Is.': 'US Virgin Islands',
  'N. Mariana Is.': 'Northern Mariana Islands',
  'S. Geo. and the Is.': 'South Georgia',
  'Br. Indian Ocean Ter.': 'British Indian Ocean Territory',
  'Pitcairn Is.': 'Pitcairn Islands',
  'Cook Is.': 'Cook Islands',
  'Wallis and Futuna Is.': 'Wallis and Futuna',
  'Heard I. and McDonald Is.': 'Heard Island',
  'Ashmore and Cartier Is.': 'Ashmore and Cartier Islands',
  'Indian Ocean Ter.': 'Christmas Island',
  'Czechia': 'Czech Republic',
  "Côte d'Ivoire": 'Ivory Coast',
  'eSwatini': 'Eswatini',
  'Macedonia': 'North Macedonia',
};

// Search terms that avoid ambiguity. Default is the quoted display name.
const COUNTRY_QUERY: Record<string, string> = {
  'United States': '("United States" OR "U.S.")',
  'United Kingdom': '("United Kingdom" OR "Britain" OR "UK")',
  'Georgia': '("Tbilisi" OR "Georgian government")',
  'Jordan': '("Jordan" "Amman")',
  'Turkey': '("Turkey" OR "Turkiye" OR "Ankara")',
  'DR Congo': '("DR Congo" OR "Kinshasa" OR "Democratic Republic of Congo")',
  'Czech Republic': '("Czech Republic" OR "Czechia")',
  'Ivory Coast': '("Ivory Coast" OR "Cote d\'Ivoire")',
};

const STATE_QUERY: Record<string, string> = {
  'Georgia': '("Georgia" "Atlanta")',
  'Washington': '("Washington state" OR "Seattle")',
  'District of Columbia': '("Washington, D.C." OR "D.C.")',
};

export const US_STATES: Record<string, string> = {
  AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California',
  CO: 'Colorado', CT: 'Connecticut', DE: 'Delaware', DC: 'District of Columbia',
  FL: 'Florida', GA: 'Georgia', HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois', IN: 'Indiana',
  IA: 'Iowa', KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine', MD: 'Maryland',
  MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota', MS: 'Mississippi', MO: 'Missouri',
  MT: 'Montana', NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire', NJ: 'New Jersey',
  NM: 'New Mexico', NY: 'New York', NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio',
  OK: 'Oklahoma', OR: 'Oregon', PA: 'Pennsylvania', RI: 'Rhode Island', SC: 'South Carolina',
  SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VT: 'Vermont',
  VA: 'Virginia', WA: 'Washington', WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming',
  PR: 'Puerto Rico',
};

export const countryDisplayName = (raw: string) => COUNTRY_FIXES[raw] ?? raw;
export const countryQuery = (name: string) => COUNTRY_QUERY[name] ?? `"${name}"`;
export const stateQuery = (name: string) => STATE_QUERY[name] ?? `"${name}"`;

export function cityQuery(name: string, countryCode: string, admin: string, pop: number, countryName?: string) {
  if (countryCode === 'US') {
    const state = US_STATES[admin];
    return state ? `"${name}" "${state}"` : `"${name}"`;
  }
  // Big world cities are usually named on their own; smaller ones need the country to disambiguate.
  if (pop >= 1_500_000 || !countryName) return `"${name}"`;
  return `"${name}" "${countryName}"`;
}
