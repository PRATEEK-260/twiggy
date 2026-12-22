// Browse lists every open restaurant with something safe to eat, and nothing the profile rules out.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

import './harness.js';

const load = f => JSON.parse(readFileSync(new URL('./data/' + f, import.meta.url)));
const rows = (f, key) => load(f)[key] ?? load(f);
const dishes = new Map(rows('dishes.json', 'dishes').map(d => [d.id, d]));
const places = new Map(rows('restaurants.json', 'restaurants').map(r => [r.id, r]));
const eats = {jain: d => d.jain_friendly, veg: d => d.veg_type === 'veg', eggetarian: d => ['veg', 'egg'].includes(d.veg_type), nonveg: () => true};
const plain = name => name.replace(/ \(.*\)$/, '');

assert.equal((await fetch('http://localhost:3000/api/browse')).status, 401, 'needs a sign-in');
let shown = 0;
for (const city of ['Bengaluru', 'Mumbai', 'Delhi', 'Pune', 'Hyderabad', 'Chennai'])
  for (const [diet, ok] of Object.entries(eats))
    for (const allergens of [[], ['peanut', 'dairy']]) {
      const post = await fetch('http://localhost:3000/api/eval/token', {
        method: 'POST', headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({diet, allergens, city, budget: 500})
      });
      const {token} = await post.json(), at = [city, diet, allergens].join(' ');
      const {restaurants} = await (await fetch('http://localhost:3000/api/browse', {headers: {Authorization: 'Bearer ' + token}})).json();
      const safe = d => ok(d) && !d.allergens.some(a => allergens.includes(a));
      for (const r of restaurants) {
        assert.equal(places.get(r.id).city, city, at);
        assert(places.get(r.id).is_open, at + ' closed: ' + r.name);
        assert.equal(new Set(r.dishes.map(d => plain(d.name))).size, r.dishes.length, at + ' repeats a dish');
        for (const d of r.dishes) {
          assert(safe(dishes.get(d.id)), at + ' unsafe: ' + d.name);
          assert.equal(dishes.get(d.id).restaurant_id, r.id);
          shown++;
        }
      }
      // Nothing that could be ordered is missing.
      const open = [...dishes.values()].filter(d => safe(d) && places.get(d.restaurant_id).city === city && places.get(d.restaurant_id).is_open);
      assert.deepEqual(new Set(restaurants.map(r => r.id)), new Set(open.map(d => d.restaurant_id)), at + ' misses a restaurant');
    }
console.log('Passed browse in six cities, four diets, with and without allergies:', shown, 'dishes checked');
