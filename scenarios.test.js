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
// 5. Models turn "whatever they recommend" into a dish name. There is no such dish, so any dish there will do.
const plan = async (reply, profile, message) => {
  globalThis.fetch = async (input, init) => String(input).includes('openrouter') ?
      new Response(JSON.stringify({choices: [{message: {tool_calls: [{function: {name: 'plan_meal', arguments: JSON.stringify(reply)}}]}}]})) :
      network(input, init);
  const {token} = await (await post('eval/token', profile)).json();
  return (await (await post('chat', {message}, token)).text()).trim().split('\n').map(JSON.parse);
};
const spice = 'order from Biryani Hub 96, whatever they recommend';
for (const reply of [{action: 'suggest', filters: {query: 'recommended'}}, {action: 'add', dish: 'whatever they recommend'}, {action: 'suggest', dish: "chef's special"}]) {
  const events = await plan({restaurant: 'Biryani Hub 96', ...reply}, {diet: 'nonveg', city: 'Chennai'}, spice);
  const found = [...events.flatMap(e => e.suggestions || []), ...(events.findLast(e => e.cart)?.cart.items || [])];
  assert(found.length && found.every(d => d.restaurant_id === 'R096'), JSON.stringify(reply));
}
// A real dish the menu lacks is still reported as missing, not replaced.
const sushi = await plan({action: 'add', dish: 'sushi'}, {diet: 'nonveg', city: 'Chennai'}, 'one sushi platter bhai');
assert(!sushi.findLast(e => e.cart)?.cart.items.length);
globalThis.fetch = network;

// 6. The home page offers "Kuch meetha, 150 ke andar", so it must work without any model.
delete process.env.OPENROUTER_API_KEY;
for (const message of ['Kuch meetha, 150 ke andar', 'kuch meetha chahiye 150 ke andar', 'something sweet under 150']) {
  const {token} = await (await post('eval/token', {diet: 'veg', city: 'Bengaluru'})).json();
  const events = (await (await post('chat', {message}, token)).text()).trim().split('\n').map(JSON.parse);
  const found = [...events.flatMap(e => e.suggestions || []), ...(events.findLast(e => e.cart)?.cart.items || [])];
  assert(found.length && found.every(d => d.price <= 150 && /rasmalai|custard|chikki|jamun|brownie/i.test(d.name)), message);
}
// 7. Without a model: allergies in Hinglish, dish names beside them, and a price on its own.
const {items} = await import('./catalog.js');
const person = async (p = {}) => {
  const {token} = await (await post('eval/token', {diet: 'nonveg', city: 'Hyderabad', budget: 1000, ...p})).json();
  const at = async () => (await (await post('view_cart', {}, token)).json()).items;
  return {token, cart: at, say: async message => {
    const events = (await (await post('chat', {message}, token)).text()).trim().split('\n').map(JSON.parse);
    const cards = events.findLast(e => e.suggestions)?.suggestions || [], cart = await at();
    return {cards, cart, text: events.map(e => e.token || '').join(''), all: [...cards, ...cart].map(d => items.get(d.id).d)};
  }};
};
for (const [message, avoid, name] of [
  ['paneer biryani bina dairy', 'dairy'], ['bina dairy ka biryani', 'dairy', /biryani/i], ['no dairy biryani', 'dairy', /biryani/i],
  ['dairy mat dalna, biryani do', 'dairy', /biryani/i], ['dairy nahi chahiye, biryani dikhao', 'dairy', /biryani/i],
  ['mujhe dairy se allergy hai, biryani', 'dairy', /biryani/i], ['i cant have tree nuts, biryani please', 'tree_nut', /biryani/i],
  ['allergic to gluten or anything with egg', 'egg'], ['egg biryani, i am allergic', 'egg'], ['egg biryani allergy, no milk', 'egg'], ['egg biryani nahi, dairy nahi', 'egg'], ['egg biryani no, dairy no', 'egg'], ['egg biryani gives me allergies', 'egg'],
  ['avoiding dairy, order biryani', 'dairy', /biryani/i], ['she avoids peanuts, suggest something', 'peanut', /./], ['i cannot have egg, order biryani', 'egg', /biryani/i],
  ['no peanuts, egg biryani, milk', 'egg'], ['allergic to nuts, egg biryani and milk', 'egg'], ['skip the dairy, biryani', 'dairy', /biryani/i], ['no egg biryani', 'egg'], ['kuch bina gluten ka khana dikhao', 'gluten', /./]]) {
  const {all, text} = await (await person()).say(message);
  assert(!all.some(d => d.allergens.includes(avoid)), message + ' gave ' + all.map(d => d.name));
  if (name) assert(all.length && all.every(d => name.test(d.name)), message + ' gave ' + all.map(d => d.name) + ' / ' + text);
}
// The dish asked for is not the allergy.
for (const [message, city, name] of [['paneer butter masala, no peanuts', 'Delhi', /Paneer Butter Masala/], ['egg biryani without tree nuts', 'Hyderabad', /Egg Biryani/]]) {
  if (!catalog.some(r => r.city === city && r.open && r.menu.some(d => name.test(d.name)))) throw Error('pick another city for ' + message);
  const {all} = await (await person({city})).say(message);
  assert(all.length && all.every(d => name.test(d.name)), message + ' gave ' + all.map(d => d.name));
}
{
  const p = await person({city: 'Bengaluru'}), r = await p.say('something under 150');
  assert(r.cards.length && r.cards.every(d => d.price < 150) && !r.cart.length, 'a price alone is enough to suggest, not to add');
}

// A dish suggested above the usual budget can be picked, and survives a reload; the preview warns.
for (const pick of ['add it', 'make it two']) {
  const p = await person({city: 'Bengaluru', budget: 100});
  assert((await p.say('suggest mysore masala dosa')).cards[0]?.price > 100);
  const shown = await (await fetch('http://localhost:3000/api/context', {headers: {Authorization: 'Bearer ' + p.token}})).json();
  assert(shown.suggestions?.length, 'the suggestion is gone after a reload');
  const r = await p.say(pick);
  assert(r.cart.length === 1 && /above your usual budget/.test(r.text), r.text);
}

// 8. "Swap it for something milder", then a pick: the pick replaces the old dish and keeps the quantity.
{
  process.env.GENIE_AGENT = 'all';
  process.env.AGENT_OPENROUTER_MODEL = 'mock';
  process.env.OPENROUTER_API_KEY = 'mock-secret';
  const home = catalog.find(r => r.open && r.menu.some(d => /Kadai Paneer/.test(d.name)) && r.menu.some(d => /Butter Masala/.test(d.name)));
  const hot = home.menu.find(d => /Kadai Paneer/.test(d.name)), mild = home.menu.find(d => /Butter Masala/.test(d.name));
  const side = home.menu.find(d => !/Paneer/.test(d.name));
  for (const extra of [[], [side]]) {
    const {token} = await (await post('eval/token', {diet: 'nonveg', city: home.city, budget: 3000})).json();
    for (const d of [hot, ...extra]) await post('add_to_cart', {dish_id: d.id, quantity: d === hot ? 2 : 1}, token);
    const steps = [[['get_menu', {restaurant_id: home.id, query: 'paneer butter masala'}]], [['show_dishes', {dish_ids: [mild.id]}]]];
    globalThis.fetch = async (input, init) => {
      if (!String(input).includes('openrouter')) return network(input, init);
      const calls = steps.shift();
      return new Response(JSON.stringify({choices: [{message: calls ? {tool_calls: calls.map(([name, args], i) => ({id: 'c' + i, function: {name, arguments: JSON.stringify(args)}}))} :
                                                                       {content: 'How about this one?'}}]}));
    };
    await (await post('chat', {message: 'swap the paneer for something less spicy'}, token)).text();
    await (await post('chat', {message: 'add it'}, token)).text();
    const cart = (await (await post('view_cart', {}, token)).json()).items;
    assert.deepEqual(cart.map(d => [d.id, d.quantity]).sort(), [[mild.id, 2], ...extra.map(d => [d.id, 1])].sort());
  }
  globalThis.fetch = network;
}
console.log('Passed the bugs from the live scenario run');
