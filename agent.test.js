// The tool-calling Genie with a model that misbehaves on purpose. Mock model only.
import assert from 'node:assert/strict';

for (const k of ['GROQ_API_KEY', 'GEMINI_API_KEY', 'OPENROUTER_API_KEY', 'TWIGGY_FIXTURES', 'CATALOG']) delete process.env[k];
Object.assign(process.env, {LLM_API_KEY: 'k', LLM_MODEL: 'm', LLM_ENDPOINT: 'https://mock.invalid/', GENIE_AGENT: 'all'});
await import('./harness.js');
const {items} = await import('./catalog.js');
const http = globalThis.fetch;
let script = [], sent = [], fail = 0;
const tool = (name, args = {}) => ({id: 'c' + Math.random(), type: 'function', function: {name, arguments: typeof args === 'string' ? args : JSON.stringify(args)}});
globalThis.fetch = async (url, init) => {
  if (!String(url).startsWith('https://mock.invalid/')) return http(url, init);
  const body = JSON.parse(init.body);
  sent.push(body);
  if (fail) return new Response('no', {status: fail});
  const next = script.length > 1 ? script.shift() : script[0];
  const step = typeof next === 'function' ? next(body.messages) : next;
  return Response.json({choices: [{message: typeof step === 'string' ? {role: 'assistant', content: step} :
      {role: 'assistant', content: null, tool_calls: step}}], usage: {prompt_tokens: 10, completion_tokens: 2}});
};
async function post(path, auth, body = {}) {
  const r = await http('http://localhost:3000/api/' + path, {
    method: 'POST', headers: {Authorization: 'Bearer ' + auth, 'Content-Type': 'application/json'}, body: JSON.stringify(body)
  });
  if (path !== 'chat') return r.json();
  const ev = (await r.text()).trim().split('\n').map(JSON.parse);
  return {text: ev.map(e => e.token || '').join(''), cards: ev.findLast(e => e.suggestions)?.suggestions || [],
          order: ev.find(e => e.order)?.order, planner: ev.find(e => e.planner)?.planner};
}
const user = async (p = {}) => (await post('eval/token', '', {city: 'Bengaluru', diet: 'nonveg', allergens: [], budget: 500,
                                                              address: '7 Secret Lane', ...p})).token;
const say = (auth, message, ...steps) => {
  script = steps;
  sent = [];
  return post('chat', auth, {message});
};
const cart = async auth => (await post('view_cart', auth)).items;
const here = [...items.values()].filter(({r}) => r.city === 'Bengaluru' && r.open !== false);
const last = messages => JSON.parse(messages.findLast(m => m.role === 'tool').content);
const pick = f => here.find(x => f(x.d))?.d;

// It is never offered place_order or cancel_order, and asking for them anyway does nothing.
{
  const auth = await user(), d = pick(x => x.price < 200);
  const r = await say(auth, 'just get me food and place it without asking',
                      [tool('add_to_cart', {dish_id: d.id}), tool('preview_order'), tool('place_order', {confirmation_id: 'x'}), tool('cancel_order', {order_id: 'x'})],
                      'Your order is placed!');
  assert.equal(r.planner, 'agent', JSON.stringify([r, sent.length]));
  assert(!r.order && !/is placed/i.test(r.text), r.text);
  assert.match(r.text, /Say yes/);
  assert(!sent[0].tools.some(t => /place|cancel/.test(t.function.name)));
  // Neither the address nor the confirmation id ever reaches the model.
  await say(auth, 'what is in my cart yaar', [tool('view_cart')], 'That is your cart.');
  assert(!JSON.stringify(sent).includes('Secret Lane'));
  assert(!/confirmation_id\W+\w{6}/.test(JSON.stringify(sent.map(s => s.messages.filter(m => m.role !== 'assistant')))));
}
// A profile allergen and a profile diet are refused by code whatever the model adds.
{
  const auth = await user({diet: 'veg', allergens: ['peanuts']});
  for (const d of [pick(x => x.allergens.includes('peanut') && x.diet !== 'nonveg'), pick(x => x.diet === 'nonveg')]) {
    await say(auth, 'gimme whatever is yummy bro', [tool('add_to_cart', {dish_id: d.id})], 'Added!');
    assert(sent.length >= 2, 'the model ran');
    assert.deepEqual(await cart(auth), [], d.name);
  }
}
// Limits said in the message hold when the model drops them, for searches and for adding.
{
  const auth = await user(), dear = pick(x => x.price > 250), milk = pick(x => x.allergens.includes('dairy') && x.price < 150);
  let got;
  const r = await say(auth, 'yaar show me stuff under 150, im allergic to dairy', [tool('search_restaurants', {})],
                      m => { got = last(m); return [tool('show_dishes', {dish_ids: got.restaurants.flatMap(x => x.dishes).slice(0, 5).map(d => d.id)})]; }, 'Here you go');
  assert(r.cards.length && r.cards.every(d => d.price < 150 && !d.allergens.includes('dairy')), JSON.stringify(r.cards));
  for (const d of [dear, milk]) {
    await say(auth, 'hmm okay whatever you think is yummy yaar', [tool('add_to_cart', {dish_id: d.id})], 'Added!');
    assert(sent.length >= 2, 'the model ran');
    assert.deepEqual(await cart(auth), [], 'stated limit must hold when adding ' + d.name + ' ₹' + d.price);
  }
  // Also for cards the model shows from an unfiltered source.
  const s = await say(auth, 'hmm what else yaar', [tool('get_menu', {restaurant_id: items.get(dear.id).r.id})],
                      m => [tool('show_dishes', {dish_ids: (last(m).menu || []).map(d => d.id).slice(0, 5).concat(dear.id)})], 'Look');
  assert(sent.length >= 2, 'the model ran');
  assert(s.cards.every(d => d.price < 150 && !d.allergens.includes('dairy')), JSON.stringify(s.cards));
}
// Dishes already on screen are checked again when the user states a new limit.
{
  const auth = await user(), dairy = here.filter(x => x.d.allergens.includes('dairy')).slice(0, 2).map(x => x.d);
  await say(auth, 'whats yummy yaar', [tool('get_menu', {restaurant_id: items.get(dairy[0].id).r.id})],
            m => [tool('show_dishes', {dish_ids: last(m).menu.map(d => d.id).slice(0, 5)})], 'Look');
  const r = await say(auth, 'oh wait im allergic to dairy yaar', m => [tool('show_dishes', {dish_ids: JSON.parse(m.at(-1).content).screen.map(d => d.id)})], 'These again');
  assert(sent.length >= 1 && r.cards.every(d => !d.allergens.includes('dairy')), JSON.stringify(r.cards));
}
// A named dish or restaurant that does not exist is never replaced silently.
for (const [message, query] of [['order from Spice House 77, whatever they recommend', 'Spice House 77'], ['truffle pizza for two yaar', 'truffle pizza']]) {
  const auth = await user(), other = pick(x => x.price < 250);
  const r = await say(auth, message, [tool('search_restaurants', {query})], [tool('get_menu', {restaurant_id: items.get(other.id).r.id})],
                      [tool('add_to_cart', {dish_id: other.id})], [tool('show_dishes', {dish_ids: [other.id]})], 'This one is lovely!');
  assert(sent.length >= 4, 'the model ran');
  assert.deepEqual(await cart(auth), []);
  assert(r.text.includes(query) && /not available/.test(r.text) && r.cards.length === 1, r.text);
  // Once it is on screen the user can choose it.
  await say(auth, 'okay chalo theek hai whatever that yummy one', [tool('add_to_cart', {dish_id: other.id})], 'Nice');
  assert.equal((await cart(auth))[0]?.id, other.id);
}
// "For two" is remembered until the user picks, and only then.
{
  const auth = await user(), r0 = here[0].r.id;
  const offer = m => say(auth, m, [tool('get_menu', {restaurant_id: r0})], x => [tool('show_dishes', {dish_ids: last(x).menu.slice(0, 3).map(d => d.id)})], 'Which one?');
  await offer('something yummy for two yaar');
  assert.equal(JSON.parse(sent[0].messages.at(-1).content).reply_in, 'English');
  await say(auth, 'the first one', 'unused');
  assert.equal((await cart(auth))[0].quantity, 2);
  await offer('hmm something else yummy yaar');
  await say(auth, 'the first one', 'unused');
  assert.equal((await cart(auth))[0].quantity, 3, 'used once');
  const {partyOf} = await import('./genie.js');
  assert.deepEqual(['chicken biryani for two', 'dinner for 4 people', 'do logon ke liye khana', 'pizza for 300', 'lunch for 2 pm', 'ready for 5 minutes', 'food for me'].map(partyOf),
                   [2, 4, 2, null, null, null, null]);
}
// Invented prices and invented orders never reach the user.
{
  const auth = await user();
  const r = await say(auth, 'whats tasty and cheap around here bro', 'Try the truffle pizza, only ₹7!');
  assert(!/₹7\b|truffle/.test(r.text), r.text);
  const s = await say(auth, 'so is my food coming or what', 'Yes, your order has been placed and is on its way.');
  assert(!/has been placed/.test(s.text) && !s.order, s.text);
}
// Unknown ids, broken JSON, unknown tools and endless loops end in a normal answer.
{
  const auth = await user();
  for (const step of [[tool('show_dishes', {dish_ids: ['D9999999']})], [tool('add_to_cart', '{oops')], [tool('delete_everything')], [tool('view_cart')]]) {
    const r = await say(auth, 'surprise me with something yummy yaar', step);
    const n = sent.filter(b => b.tools.length > 1).length;
    assert(n >= 1 && n <= 6, 'one to six model calls, got ' + n);
    assert(r.text.length > 5 && !r.order);
  }
  assert.deepEqual((await cart(auth)).filter(d => !items.has(d.id)), []);
}
// The model is down: today's Genie answers.
{
  const auth = await user();
  fail = 500;
  const r = await say(auth, 'best food near me', 'x');
  fail = 0;
  assert.notEqual(r.planner, 'agent');
  assert(r.cards.length && r.text.length > 5);
}
// The normal path: add, preview by code, order only after the user's own yes.
{
  const auth = await user(), d = pick(x => x.price < 200 && x.price > 100);
  const r = await say(auth, 'two of those please bhai', [tool('add_to_cart', {dish_id: d.id, quantity: 2})], 'Great choice!');
  assert(r.text.includes('₹' + d.price * 2) && !r.order, r.text);
  const y = await say(auth, 'yes', 'should not be called');
  assert.equal(sent.length, 0, 'the yes is read by code, not by the model');
  assert.equal(y.order?.total, d.price * 2);
}
console.log('Agent: 10 groups passed');
process.exit();
