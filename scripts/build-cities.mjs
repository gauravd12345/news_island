// Builds public/data/cities.json from the all-the-cities dataset (GeoNames).
// Keeps big cities worldwide plus smaller US cities so zooming into a state is rich.
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
const cities = require('all-the-cities');

const keep = cities.filter(c =>
  (c.country === 'US' && c.population >= 75_000) || c.population >= 400_000
);
keep.sort((a, b) => b.population - a.population);
const out = keep.map(c => [
  c.name, c.country, c.adminCode, c.population,
  +c.loc.coordinates[0].toFixed(3), +c.loc.coordinates[1].toFixed(3),
]);
writeFileSync(new URL('../public/data/cities.json', import.meta.url), JSON.stringify(out));
console.log(`wrote ${out.length} cities`);
