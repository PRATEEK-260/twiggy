// Jobs 2a2a9b and 58a4b8 (bugs 1-3): MCP sort/limit, trimmed output, over-budget count,
// variants, token search; Genie "best X" lists, restaurant by name, "make it two" after a
// suggestion, and the planner's restaurant field. Supplied catalogue.
import assert from 'node:assert/strict';

delete process.env.LLM_API_KEY;
for (const k of ["GROQ_API_KEY", "GEMINI_API_KEY", "OPENROUTER_API_KEY"]) delete process.env[k];
delete process.env.TWIGGY_FIXTURES;
delete process.env.CATALOG;
await import('./harness.js');
const {connect} = await import('./genie.js');
const http = globalThis.fetch;

async function post(path, auth, body) {
  const r = await http('http://localhost:3000/api/' + path, {
    method: 'POST',
    headers: {Authorization: 'Bearer ' + auth, 'Content-Type': 'application/json'},
    body: JSON.stringify(body)
  });
  assert.equal(r.status, 200);
  if (path !== 'chat') return r.json();
  const events = (await r.text()).trim().split('\n').map(JSON.parse);
  return {text: events.map(e => e.token || '').join(''), tools: events.filter(e => e.tool)};
}
const delhi = {city: 'Delhi', diet: 'nonveg', allergens: [], budget: 300};
const token = async (p = delhi) => (await post('eval/token', '', p)).token;
const client = await connect(3000, 'Bearer ' + await token());
async function tool(name, args) {
  const r = await client.callTool({name, arguments: args});
  assert(!r.isError, r.content[0].text);
  return r.structuredContent;
}

// 1. sort and limit.
const all = await tool('search_restaurants', {query: 'chicken', limit: 120, max_price: 2000});
assert(all.restaurants.length > 3);
const top = await tool('search_restaurants', {query: 'chicken', limit: 3, max_price: 2000});
assert.equal(top.restaurants.length, 3);
const best = r => r.matches[0];
for (const [sort, key, dir] of [['rating', 'rating', -1], ['eta', 'eta', 1], ['price', 'price', 1]]) {
  const {restaurants} = await tool('search_restaurants', {query: 'chicken', sort, limit: 120, max_price: 2000});
  for (const r of restaurants)
    for (let i = 1; i < r.matches.length; i++)
      assert(dir * (r.matches[i][key] - r.matches[i - 1][key]) >= 0, sort + ' within ' + r.id);
  for (let i = 1; i < restaurants.length; i++)
    assert(dir * (best(restaurants[i])[key] - best(restaurants[i - 1])[key]) >= 0, sort + ' order');
}
assert.equal((await tool('get_menu', {restaurant_id: 'R045', limit: 2, max_price: 2000})).menu.length, 2);

// 2. Trimmed output: no duplicate dataset fields; Manager's 12 KB 'chicken' search is now small.
const search = await tool('search_restaurants', {query: 'chicken'});
const text = JSON.stringify(search);
for (const field of ['veg_type', 'spice_level', 'prep_minutes', 'jain_friendly', 'quantity', '"lat"',
                     '"lon"', 'restaurant_id'])
  assert(!text.includes(field), field);
assert(text.length < 6000, 'chicken search is ' + text.length + ' bytes');

// 3. Over-budget dishes are counted, not silently hidden; an explicit max_price is still hard.
assert(search.more_above_budget > 0, 'Delhi chicken above ₹300 should be counted');
assert(search.restaurants.every(r => r.matches.every(d => d.price <= 300)));
const wider = await tool('search_restaurants', {query: 'chicken', max_price: 600, limit: 120});
assert(wider.restaurants.some(r => r.matches.some(d => d.price > 300)));
assert(wider.restaurants.every(r => r.matches.every(d => d.price <= 600)));
assert.equal(wider.more_above_budget, undefined, 'no count when max_price is explicit');

// 4. Variants: one entry per dish in search with a count; get_menu lists every size.
const r45 = all.restaurants.find(r => r.id === 'R045');
const rolls = r45.matches.filter(d => d.name.startsWith('Chicken Kathi Roll'));
assert.equal(rolls.length, 1);
assert(rolls[0].variants >= 1);
const menu45 = (await tool('get_menu', {restaurant_id: 'R045', max_price: 2000})).menu;
assert.equal(menu45.filter(d => d.name.startsWith('Chicken Kathi Roll')).length, rolls[0].variants + 1);

// 5. Token search with plurals and typos (58a4b8 bug 2).
for (const query of ['chicken roll', 'chicken rolls', 'chiken roll', 'kathi roll', 'roll chicken'])
  assert((await tool('get_menu', {restaurant_id: 'R045', query, max_price: 2000}))
             .menu.some(d => d.name.startsWith('Chicken Kathi Roll')), query);
// Words must come from the dish name or the restaurant name, not one from each.
assert(!(await tool('search_restaurants', {query: 'chicken biryani', limit: 120, max_price: 2000}))
            .restaurants.length, 'Delhi has no chicken biryani');
await client.close();
console.log('Passed MCP sort, limit, trimmed output, over-budget count, variants and token search');

// Simulator finds (21 Dec): descriptive words are filters, and empty results say why.
const blr = await connect(3000, 'Bearer ' + await token({city: 'Bengaluru', diet: 'veg', allergens: ['groundnut'], budget: 500}));
async function blrTool(name, args) {
  return (await blr.callTool({name, arguments: args})).structuredContent;
}
const spicy = await blrTool('search_restaurants', {query: 'spicy', max_price: 299, limit: 120});
assert(spicy.restaurants.every(r => r.matches.every(d => d.spice >= 3)), 'spicy means spice >= 3, not "Spice Kitchen"');
assert(!spicy.restaurants.some(r => r.matches.some(d => /rasmalai|gulab/i.test(d.name))));
const lemon = await blrTool('search_restaurants', {query: 'lemon rice'});
assert.deepEqual(lemon.restaurants, []);
assert.match(lemon.note, /unsafe for this user: Lemon Rice .*contains peanut.*do not repeat this search/);
assert.match((await blrTool('search_restaurants', {query: 'sushi'})).note, /No open restaurant in Bengaluru has a dish matching "sushi"/);
assert.match((await blrTool('search_restaurants', {query: 'masala dosa', max_price: 50})).note, /cheapest safe one costs ₹\d+/);
assert.match((await blrTool('get_menu', {restaurant_id: 'R001', query: 'lemon rice'})).note, /unsafe/);
assert.equal((await blrTool('search_restaurants', {query: 'masala dosa'})).note, undefined);
await blr.close();
console.log('Passed descriptive query words as filters and explained empty results');

// 6. Genie: "best X" lists the top options and asks; nothing goes in the cart.
let auth = await token();
for (const phrase of ['best restournd for chicken', 'top chicken dishes', 'which restaurant has the best chicken']) {
  const reply = await post('chat', auth, {message: phrase});
  assert(!reply.tools.some(t => t.tool === 'add_to_cart'), phrase);
  const lines = reply.text.split('\n').filter(l => /^\d\. /.test(l));
  assert(lines.length >= 3 && lines.length <= 5, phrase + ': ' + reply.text);
  assert(lines.every(l => /Chicken/i.test(l) && /★ \d\.\d · ₹\d+ · \d+ min/.test(l)), reply.text);
  assert.match(reply.text, /Which one would you like\?/);
}
assert.equal((await post('view_cart', auth, {})).items.length, 0);

// 7. Restaurant by name, with or without its number, plus a dish word.
for (const phrase of ['order roll from chaat corner 45', 'order a roll from Chaat Corner 45',
                      'roll from chat corner please', 'chicken roll from chaat corner']) {
  auth = await token();
  const reply = await post('chat', auth, {message: phrase});
  const cart = await post('view_cart', auth, {});
  assert(cart.items.length === 1 && cart.items[0].restaurant_id === 'R045' &&
             /Roll/.test(cart.items[0].name),
         phrase + ': ' + reply.text);
  assert.equal(cart.items[0].quantity, 1, '45 is part of the name, not a quantity');
  assert.match(reply.text, /Say yes/);
}
auth = await token({...delhi, city: 'Bengaluru'});
assert.match((await post('chat', auth, {message: 'order from Spice House 7, whatever they recommend'})).text,
             /could not find that restaurant/);

// 8. "make it two" right after a suggestion (58a4b8 bug 3).
auth = await token();
await post('chat', auth, {message: 'recommend a kathi roll'});
const two = await post('chat', auth, {message: 'make it two'});
let cart = await post('view_cart', auth, {});
assert(cart.items.length === 1 && cart.items[0].quantity === 2 && /Kathi Roll/.test(cart.items[0].name), two.text);
assert.match(two.text, /Say yes/);
auth = await token();
await post('chat', auth, {message: 'show me options'});
assert.match((await post('chat', auth, {message: 'make it two'})).text, /Which dish do you mean/);

// 9. Mocked model returning the new restaurant field (58a4b8 bug 1).
process.env.LLM_API_KEY = 'fake';
process.env.LLM_MODEL = 'mock';
process.env.LLM_ENDPOINT = 'https://mock.invalid/chat';
globalThis.fetch = (url, init) => String(url).startsWith('https://mock.invalid/') ?
    Promise.resolve(Response.json({
      choices: [{
        message: {
          tool_calls: [{
            function: {
              name: 'plan_meal',
              arguments: JSON.stringify({action: 'add', dish: 'roll', restaurant: 'Chaat Corner 45'})
            }
          }]
        }
      }]
    })) :
    http(url, init);
auth = await token();
await post('chat', auth, {message: 'get me a roll from that chaat corner place, 45 on the board'});
cart = await post('view_cart', auth, {});
assert(cart.items[0]?.restaurant_id === 'R045' && cart.items[0].quantity === 1, JSON.stringify(cart.items));
// "order ..." adds even when the model says suggest (live scaledown did this on 21 Dec).
globalThis.fetch = (url, init) => String(url).startsWith('https://mock.invalid/') ?
    Promise.resolve(Response.json({choices: [{message: {tool_calls: [{function: {
      name: 'plan_meal',
      arguments: JSON.stringify({action: 'suggest', dish: 'roll', restaurant: 'Chaat Corner 45'})
    }}]}}]})) :
    http(url, init);
auth = await token();
const ordered = await post('chat', auth, {message: 'order roll from chaat corner 45'});
assert.match(ordered.text, /Say yes/);
assert.equal((await post('view_cart', auth, {})).items[0]?.restaurant_id, 'R045');
// A cuisine the user never said is dropped (58a4b8 bug 4).
globalThis.fetch = (url, init) => String(url).startsWith('https://mock.invalid/') ?
    Promise.resolve(Response.json({choices: [{message: {tool_calls: [{function: {
      name: 'plan_meal',
      arguments: JSON.stringify({action: 'suggest', dish: 'chicken', filters: {query: 'chicken', cuisine: 'North Indian'}})
    }}]}}]})) :
    http(url, init);
auth = await token();
const best2 = await post('chat', auth, {message: 'best restaurant for chicken'});
assert(!best2.tools.some(t => t.args?.cuisine), JSON.stringify(best2.tools));
assert.match(best2.text, /Which one would you like\?/);
globalThis.fetch = http;
delete process.env.LLM_API_KEY;
console.log('Passed Genie best-lists, restaurant by name, make it two after a suggestion, planner restaurant field');
