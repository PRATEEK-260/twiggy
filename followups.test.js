// Follow-ups that change price or ask for another option must refine the previous
// request (job 29dfde, from Prateek's testing on 21 Dec 2026). Supplied catalogue.
import assert from 'node:assert/strict';

delete process.env.LLM_API_KEY;
for (const k of ["GROQ_API_KEY", "GEMINI_API_KEY", "OPENROUTER_API_KEY"]) delete process.env[k];
delete process.env.TWIGGY_FIXTURES;
delete process.env.CATALOG;
await import('./harness.js');
const {items} = await import('./catalog.js');

async function post(path, auth, body) {
  const r = await fetch('http://localhost:3000/api/' + path, {
    method: 'POST',
    headers: {Authorization: 'Bearer ' + auth, 'Content-Type': 'application/json'},
    body: JSON.stringify(body)
  });
  assert.equal(r.status, 200);
  if (path !== 'chat') return r.json();
  const events = (await r.text()).trim().split('\n').map(JSON.parse);
  return {
    text: events.map(e => e.token || '').join(''),
    calls: events.filter(e => e.tool),
    order: events.some(e => e.order)
  };
}
const profile = {diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 500};
const user = async () => (await post('eval/token', '', profile)).token;
const chat = (auth, message) => post('chat', auth, {message});
const cart = auth => post('view_cart', auth, {});
function safeSpicy(c) {
  for (const d of c.items) {
    assert(['veg', 'jain'].includes(d.diet), d.name);
    assert(!d.allergens.includes('peanut'), d.name);
    assert(d.spice >= 4, d.name + ' lost "spicy"');
  }
}
// Every turn must keep earlier limits, never place an order, and never derive a
// search price from "limit minus cart total" when replacing the only dish.
function sane(reply) {
  assert(!reply.order && !reply.calls.some(c => c.tool === 'place_order'), reply.text);
  for (const c of reply.calls)
    if (c.args?.max_price != null) assert(c.args.max_price >= 100, JSON.stringify(c.args));
}
const log = [];
async function turn(auth, message) {
  const reply = await chat(auth, message);
  log.push(message + ' => ' + reply.text);
  try {
    sane(reply);
  } catch (e) {
    console.log(log.slice(-3).join('\n'));
    throw e;
  }
  return reply;
}

// 1. Prateek's exact repro, then the same with other phrasings of "around ₹350".
for (const phrase of ['recoment something for nearer to 350', 'recommend something nearer to 350',
                      'something around ₹350', 'anything close to 350 rupees',
                      'sugest something about 350', 'can you find something near 350 instead']) {
  const auth = await user();
  await turn(auth, 'Something spicy under ₹300');
  const first = await cart(auth);
  assert(first.items.length === 1 && first.total < 300);
  const reply = await turn(auth, phrase);
  const c = await cart(auth);
  assert.equal(c.items.length, 1, phrase + ': ' + reply.text);
  assert(c.total >= 297 && c.total <= 385, phrase + ': total ' + c.total + ' — ' + reply.text);
  assert.notEqual(c.items[0].id, first.items[0].id, phrase);
  safeSpicy(c);
  assert.match(reply.text, /Say yes/, phrase);
}

// 2. Cheaper / more expensive / another option keep the spicy veg peanut-free request.
for (const phrase of ['cheaper', 'something cheaper please', 'a bit cheaper', 'chepaer option']) {
  const auth = await user();
  await turn(auth, 'something spicy under 400');
  const before = (await cart(auth)).total;
  const reply = await turn(auth, phrase);
  const c = await cart(auth);
  assert(c.items.length === 1 && c.total < before, phrase + ': ' + reply.text);
  safeSpicy(c);
}
for (const phrase of ['a bit more expensive', 'something pricier', 'something more premium']) {
  const auth = await user();
  await turn(auth, 'something spicy under 250');
  const before = (await cart(auth)).total;
  const reply = await turn(auth, phrase);
  const c = await cart(auth);
  assert(c.items.length === 1 && c.total > before, phrase + ': ' + reply.text);
  safeSpicy(c);
}
for (const phrase of ['something else', 'another option', 'show me another one',
                      'anything else?', 'somthing else']) {
  const auth = await user();
  await turn(auth, 'something spicy under 300');
  const before = await cart(auth);
  const reply = await turn(auth, phrase);
  const c = await cart(auth);
  assert(c.items.length === 1 && c.items[0].name !== before.items[0].name,
         phrase + ': ' + reply.text);
  assert(c.total < 300, phrase + ' kept the ₹300 limit');
  safeSpicy(c);
}

// 3. "under X now" replaces the old limit; it is still a hard limit.
for (const phrase of ['under 450 now', 'actually under ₹450', 'make it under 450 instead']) {
  const auth = await user();
  await turn(auth, 'something spicy under 200');
  const reply = await turn(auth, phrase);
  const c = await cart(auth);
  assert(c.items.length === 1 && c.total < 450, phrase + ': ' + reply.text);
  safeSpicy(c);
}

// 4. Refinements work on a recommendation that is not in the cart yet.
{
  const auth = await user();
  await turn(auth, 'recommend something spicy under 300');
  assert.equal((await cart(auth)).items.length, 0);
  const reply = await turn(auth, 'recommend something nearer to 350');
  assert.equal((await cart(auth)).items.length, 0, 'still only a recommendation');
  const [, price] = reply.text.match(/for ₹(\d+)/) || [];
  assert(price >= 297 && price <= 385, reply.text);
  await turn(auth, 'add it');
  const c = await cart(auth);
  assert(c.items.length === 1 && c.total >= 297 && c.total <= 385);
  safeSpicy(c);
}

// 5. Repeating the same refinement keeps a dish that already fits.
{
  const auth = await user();
  await turn(auth, 'Something spicy under ₹300');
  await turn(auth, 'recommend something nearer to 350');
  const first = await cart(auth);
  const again = await turn(auth, 'recommend something nearer to 350');
  assert.match(again.text, /already fits near ₹350.*Say yes/);
  assert.deepEqual((await cart(auth)).items.map(d => d.id), first.items.map(d => d.id));
}

// 5b. Approval still needs an explicit yes after a refinement.
{
  const auth = await user();
  await turn(auth, 'Something spicy under ₹300');
  await turn(auth, 'recommend something nearer to 350');
  const yes = await chat(auth, 'yes');
  assert(yes.order, yes.text);
}

// 6. A fresh "around ₹X" request with an empty cart.
for (const phrase of ['something spicy around 350', 'recommend something spicy near ₹350']) {
  const auth = await user();
  const reply = await turn(auth, phrase);
  const [, price] = reply.text.match(/₹(\d+)/) || [];
  assert(price >= 297 && price <= 385, phrase + ': ' + reply.text);
}

// 7. Typos in common verbs.
for (const phrase of ['recomend a dosa', 'reccomend a dosa', 'sugest a dosa', 'oder a dosa']) {
  const auth = await user();
  const reply = await turn(auth, phrase);
  assert.match(reply.text, /Dosa/, phrase + ': ' + reply.text);
}
if (process.env.SHOW) console.log(log.join('\n'));
assert(items.size === 3000);
console.log('Passed price refinements (near, cheaper, pricier, another, under-now), typos and approval');
