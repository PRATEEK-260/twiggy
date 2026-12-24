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

// Every allergen in a list counts, including ones next to a nut or a plant milk.
const blocks = (w, key) => assert(dishes.filter(d => d.allergens.includes(key)).every(d => !safe(d, {diet: 'nonveg', allergens: [w]})), w + ' allows ' + key);
for (const w of ['peanuts and other nuts', 'all nuts including peanuts', 'cashews, nuts', 'nuts/cashew']) {
  blocks(w, 'peanut');
  blocks(w, 'tree_nut');
}
for (const w of ['almond milk and milk', 'peanut milk egg', 'soy, milk', 'almond / milk']) blocks(w, 'dairy');
// One the menu never lists is still named in the preview, even beside one it does.
for (const w of ['milk and mustard', 'sesame, peanut', 'peanut/sesame', 'mustard peanut']) {
  const {token} = await (await post('eval/token', {diet: 'nonveg', city: 'Bengaluru', allergens: [w]})).json();
  const {menu} = await (await post('get_menu', {restaurant_id: 'R001'}, token)).json();
  const cart = await (await post('add_to_cart', {dish_id: menu[0].id}, token)).json();
  assert.match(cart.warnings.join(), /mustard|sesame/, w);
}

// 3. A yes with a change attached is not a yes to this preview.
for (const said of ['yes but remove the rice', 'ok, change the address first', 'yes, add a brownie too', 'haan but make it two',
                    'sure, without the raita', 'yes, swap the dosa instead'])
  assert(!approves(said), said);
for (const said of ['yes', 'Yes, place it.', 'haan kar do', 'ok go ahead', '👍', 'yes please order it', 'yes, that looks good'])
  assert(approves(said), said);
// 4. "Something nice" gives nothing to search by: ask, whatever a model would have done with it.
const network = globalThis.fetch;
process.env.OPENROUTER_API_KEY = 'mock-secret';
globalThis.fetch = async (input, init) => String(input).includes('openrouter') ?
    new Response(JSON.stringify({choices: [{message: {tool_calls: [{function: {name: 'plan_meal', arguments: '{"action":"suggest"}'}}]}}]})) :
    network(input, init);
const say = async message => {
  const {token} = await (await post('eval/token', {diet: 'veg', city: 'Delhi'})).json();
  return (await (await post('chat', {message}, token)).text()).trim().split('\n').map(JSON.parse);
};
for (const message of ['something nice', 'Something good!', 'get me something tasty', 'i want something nice to eat', 'order anything']) {
  const events = await say(message);
  assert.match(events.map(e => e.token || '').join(''), /\?$/, message);
  assert(!events.some(e => e.suggestions), message + ' showed dishes');
}
for (const message of ['suggest something nice', 'something nice and spicy'])
  assert((await say(message)).some(e => e.suggestions), message + ' should show dishes');
console.log('Passed the bugs from the live scenario run');
