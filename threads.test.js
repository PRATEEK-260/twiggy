// Conversation memory (22 Dec, "context is poor"): follow-ups refine what Genie just said.
// Every turn is checked against the catalogue and the real cart. No model.
import assert from 'node:assert/strict';

for (const k of ['LLM_API_KEY', 'GROQ_API_KEY', 'GEMINI_API_KEY', 'OPENROUTER_API_KEY', 'TWIGGY_FIXTURES', 'CATALOG'])
  delete process.env[k];
await import('./harness.js');
const {items} = await import('./catalog.js');
const http = globalThis.fetch;
async function post(path, auth, body) {
  const r = await http('http://localhost:3000/api/' + path, {
    method: 'POST', headers: {Authorization: 'Bearer ' + auth, 'Content-Type': 'application/json'}, body: JSON.stringify(body)
  });
  if (path !== 'chat') return r.json();
  const events = (await r.text()).trim().split('\n').map(JSON.parse);
  const s = events.find(e => e.suggestions);
  const text = events.map(e => e.token || '').join('');
  if (process.env.SHOW) console.log('> ' + body.message + '\n    ' + text.replace(/\n/g, ' / '));
  return {text, cards: s?.suggestions || [], top: s ? items.get(s.suggestions[0].id) : null};
}
const user = async (p = {}) =>
    (await post('eval/token', '', {city: 'Bengaluru', diet: 'nonveg', allergens: [], budget: 500, ...p})).token;
const chat = (auth, message) => post('chat', auth, {message});
const cart = async auth => (await post('view_cart', auth, {})).items;
const base = n => n.replace(/ \(.*\)$/, '');

// Spicier and milder compare with the last suggestion, keep non-veg, and never touch the cart.
{
  const auth = await user();
  const a = await chat(auth, 'good nonveg food');
  const b = await chat(auth, 'anything spicier?');
  assert(b.top && b.top.d.spice > a.top.d.spice && b.top.d.diet === 'nonveg', b.text);
  const c = await chat(auth, 'less spicy');
  assert(c.top && c.top.d.spice < b.top.d.spice && c.top.d.diet === 'nonveg', c.text);
  assert.equal((await cart(auth)).length, 0);
}
// Another restaurant, same kind of dish.
for (const say of ['from another restaurant', 'not from there, somewhere else', 'different place please']) {
  const auth = await user({city: 'Mumbai'});
  const a = await chat(auth, 'suggest biryani'), b = await chat(auth, say);
  assert(b.top && b.top.r.id !== a.top.r.id && /biryani/i.test(b.top.d.name), say + ': ' + b.text);
  await chat(auth, 'ok add that');
  assert.equal((await cart(auth))[0]?.id, b.top.d.id, say);
}
// Cheaper with two portions swaps the dish and keeps the quantity.
{
  const auth = await user();
  await chat(auth, 'good nonveg food');
  await chat(auth, 'add it');
  await chat(auth, 'make it two');
  const [before] = await cart(auth), r = await chat(auth, 'something cheaper'), [after] = await cart(auth);
  assert(after.price < before.price && after.quantity === 2 && after.diet === 'nonveg', r.text);
  assert.match(r.text, /Say yes/);
}
// Leaving out a dish word, until the user asks for it again.
{
  const auth = await user({city: 'Chennai'});
  await chat(auth, 'suggest something non veg');
  for (const say of ['no chicken please', 'something else', 'suggest something']) {
    const r = await chat(auth, say);
    assert(!r.cards.some(c => /chicken/i.test(c.name)) && r.cards.length, say + ': ' + r.text);
  }
  assert.match((await chat(auth, 'suggest chicken')).text, /Try [^.]*Chicken/);
}
// "Something else" keeps finding new dishes.
{
  const auth = await user({city: 'Chennai'}), shown = [];
  await chat(auth, 'suggest something non veg');
  for (const say of ['no chicken please', 'something else', 'something else']) {
    const {top, text} = await chat(auth, say);
    assert(top && !shown.includes(base(top.d.name)), say + ' repeated: ' + text);
    shown.push(base(top.d.name));
  }
}
// Short and Hinglish agreement means the suggested dish.
for (const say of ['yes add', 'ok add', 'add', 'haan ye wala', 'yeh wala', 'add karo', 'yes add it']) {
  const auth = await user(), a = await chat(auth, 'suggest something spicy');
  const r = await chat(auth, say);
  assert.equal((await cart(auth))[0]?.id, a.top.d.id, say + ': ' + r.text);
  assert.match(r.text, /Say yes/, say);
}
{
  const auth = await user();
  const a = await chat(auth, 'mujhe kuch accha khilao');
  assert(a.top, a.text);
  const b = await chat(auth, 'thoda sasta');
  assert(b.top && b.top.d.price < a.top.d.price, b.text);
  await chat(auth, 'haan ye wala');
  await chat(auth, 'ek aur kar do');
  assert.deepEqual((await cart(auth)).map(d => [d.id, d.quantity]), [[b.top.d.id, 2]]);
}
// A message Genie does not understand does not wipe the suggestion.
{
  const auth = await user(), a = await chat(auth, 'suggest something spicy');
  await chat(auth, 'hmm let me think');
  await chat(auth, 'add it');
  assert.equal((await cart(auth))[0]?.id, a.top.d.id);
}
// Meals are not desserts, and "non veg" afterwards looks beyond the unordered cart's restaurant.
{
  const auth = await user();
  await chat(auth, 'i want dinner for 2 under 600');
  const [line] = await cart(auth);
  assert(!/rasmalai|gulab|brownie|custard|chikki|kulfi|falooda|jalebi|halwa|kheer/i.test(line.name), line.name);
  assert.equal(line.quantity, 2);
  const r = await chat(auth, 'non veg');
  assert(r.cards.length && r.cards.every(c => c.diet === 'nonveg'), r.text);
  const added = await chat(auth, 'add it'), now = await cart(auth);
  assert.deepEqual(now.map(d => [d.id, d.quantity]), [[r.top.d.id, 2]], added.text);
  assert.match(added.text, new RegExp('instead of ' + base(line.name)));
}
{
  const {cards} = await chat(await user(), 'best food near me');
  assert(!cards.some(c => /rasmalai|gulab|brownie|custard|chikki/i.test(c.name)), cards.map(c => c.name).join());
}
// A model that calls every follow-up unclear, or a brand-new request, cannot derail the thread.
for (const intent of [{action: 'clarify'}, {action: 'suggest', dish: 'biryani'}, {action: 'swap'}]) {
  const auth = await user();
  const a = await chat(auth, 'good nonveg food');
  globalThis.fetch = (url, init) => String(url).startsWith('https://mock.invalid/') ?
      Promise.resolve(Response.json({choices: [{message: {tool_calls: [{function: {
        name: 'plan_meal', arguments: JSON.stringify(intent)
      }}]}}]})) : http(url, init);
  Object.assign(process.env, {LLM_API_KEY: 'k', LLM_MODEL: 'm', LLM_ENDPOINT: 'https://mock.invalid/'});
  const label = JSON.stringify(intent);
  const b = await chat(auth, 'anything spicier?');
  assert(b.top?.d.spice > a.top.d.spice, label + b.text);
  const c = await chat(auth, 'something cheaper');
  assert(c.top?.d.price < b.top.d.price && c.top.d.diet === 'nonveg', label + c.text);
  await chat(auth, 'add it');
  await chat(auth, 'make it two');
  const [before] = await cart(auth);
  await chat(auth, 'something cheaper');
  const [after] = await cart(auth);
  assert(after.quantity === 2 && after.price < before.price, label);
  globalThis.fetch = http;
  for (const k of ['LLM_API_KEY', 'LLM_MODEL', 'LLM_ENDPOINT']) delete process.env[k];
}
// With a cart and a newer suggestion, follow-ups are about the suggestion.
{
  const auth = await user();
  await chat(auth, 'i want dinner for 2 under 600');
  const [line] = await cart(auth), a = await chat(auth, 'non veg'), b = await chat(auth, 'less spicy');
  assert(b.top && b.top.d.spice < a.top.d.spice && b.top.d.diet === 'nonveg', b.text);
  assert.equal((await cart(auth))[0].id, line.id, 'cart untouched until the user agrees');
  await chat(auth, 'yes add');
  assert.deepEqual((await cart(auth)).map(d => [d.id, d.quantity]), [[b.top.d.id, 2]]);
}
// Still approval-only: no thread above may place an order without a separate yes.
console.log('Passed spicier/milder, another restaurant, cheaper with quantity, leave-outs, short and Hinglish agreement, meals');
