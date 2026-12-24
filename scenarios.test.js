// Bugs found by the 24 Dec scenario run on the live site (scenarios.js).
import assert from 'node:assert/strict';

delete process.env.TWIGGY_FIXTURES;
delete process.env.CATALOG;
for (const k of ['LLM_API_KEY', 'GROQ_API_KEY', 'GEMINI_API_KEY', 'OPENROUTER_API_KEY']) delete process.env[k];
await import('./harness.js');
const {readData} = await import('./dataset.js');
const {catalog} = await import('./catalog.js');
const {approves, safe} = await import('./commerce.js');
const post = (path, body, token, method = 'POST') => fetch('http://localhost:3000/api/' + path, {
  method, headers: {'Content-Type': 'application/json', ...(token ? {Authorization: 'Bearer ' + token} : {})},
  body: JSON.stringify(body)
});

// 1. The supplied intents leave out the budget, so the token request must accept that.
for (const {id, profile} of readData('intents')) {
  const r = await post('eval/token', profile);
  assert.equal(r.status, 200, 'intent ' + id);
}
const {token} = await (await post('eval/token', {diet: 'veg', city: 'Pune', budget: null, allergens: null})).json();
const profile = await (await fetch('http://localhost:3000/api/profile', {headers: {Authorization: 'Bearer ' + token}})).json();
assert.deepEqual(profile, {diet: 'veg', city: 'Pune', budget: 500, allergens: []});
// Only the test token has defaults: a profile edit that forgets the allergies must not wipe them.
assert.equal((await post('profile', {diet: 'veg', city: 'Pune', budget: 500}, token, 'PUT')).status, 400);
assert.equal((await post('eval/token', {allergens: [], budget: 500, city: 'Pune'})).status, 400, 'a diet is never guessed');

// 2. An allergen written as a phrase still blocks.
const dishes = catalog.flatMap(r => r.menu);
const phrases = {
  peanut: ['peanut butter', 'ground nut', 'roasted peanuts', 'allergic to peanuts'],
  dairy: ['cow milk', "cow's milk", 'milk powder', 'paneer and cheese', 'milk, eggs', 'dairy-based food'],
  gluten: ['wheat flour', 'gluten (wheat)', 'whole wheat'],
  soy: ['soy sauce', 'soya chunks', 'soy milk'],
  tree_nut: ['cashew nuts', 'almond milk', 'kaju badam', 'tree nut oil'],
  egg: ['egg yolk', 'milk, eggs', 'raw eggs'],
  shellfish: ['king prawns', 'crab meat']
};
for (const [key, list] of Object.entries(phrases))
  for (const w of list)
    for (const d of dishes.filter(d => d.allergens.includes(key)))
      assert(!safe(d, {diet: 'nonveg', allergens: [w]}), w + ' allowed ' + d.name);
// ... without blocking what the words do not mean.
const free = (w, key) => assert(dishes.some(d => d.allergens.includes(key) && safe(d, {diet: 'nonveg', allergens: [w]})), w + ' also blocks ' + key);
free('cashew nuts', 'peanut');
free('peanut butter', 'dairy');
free('soy milk', 'dairy');
free('almond milk', 'dairy');
free('mustard seeds', 'dairy');

// 3. A yes with a change attached is not a yes to this preview.
for (const said of ['yes but remove the rice', 'ok, change the address first', 'yes, add a brownie too', 'haan but make it two',
                    'sure, without the raita', 'yes, swap the dosa instead'])
  assert(!approves(said), said);
for (const said of ['yes', 'Yes, place it.', 'haan kar do', 'ok go ahead', '👍', 'yes please order it', 'yes, that looks good'])
  assert(approves(said), said);
console.log('Passed the bugs from the live scenario run');
