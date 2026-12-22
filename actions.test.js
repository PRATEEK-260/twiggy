// The model translates, code decides: general actions run against the screen, stated limits
// survive translation, and no model output can approve an order. Mock model only.
import assert from 'node:assert/strict';

for (const k of ['GROQ_API_KEY', 'GEMINI_API_KEY', 'OPENROUTER_API_KEY', 'TWIGGY_FIXTURES', 'CATALOG']) delete process.env[k];
Object.assign(process.env, {LLM_API_KEY: 'k', LLM_MODEL: 'm', LLM_ENDPOINT: 'https://mock.invalid/'});
await import('./harness.js');
const {items} = await import('./catalog.js');
const http = globalThis.fetch;
let intent, seen;
globalThis.fetch = (url, init) => {
  if (!String(url).startsWith('https://mock.invalid/')) return http(url, init);
  seen = JSON.parse(JSON.parse(init.body).messages[1].content);
  return Promise.resolve(Response.json(
      {choices: [{message: {tool_calls: [{function: {name: 'plan_meal', arguments: JSON.stringify(intent)}}]}}]}));
};
async function post(path, auth, body) {
  const r = await http('http://localhost:3000/api/' + path, {
    method: 'POST', headers: {Authorization: 'Bearer ' + auth, 'Content-Type': 'application/json'}, body: JSON.stringify(body)
  });
  if (path !== 'chat') return r.json();
  const ev = (await r.text()).trim().split('\n').map(JSON.parse);
  return {text: ev.map(e => e.token || '').join(''), cards: ev.find(e => e.suggestions)?.suggestions || [],
          order: ev.find(e => e.order), planner: ev.find(e => e.planner)?.planner};
}
const user = async (p = {}) => (await post('eval/token', '', {city: 'Bengaluru', diet: 'nonveg', allergens: [], budget: 500,
                                                              address: '7 Secret Lane', ...p})).token;
const say = (auth, message, as) => {
  intent = as;
  seen = null;
  return post('chat', auth, {message});
};
const cart = async auth => (await post('view_cart', auth, {})).items.map(d => [d.id, d.quantity]);
const list = async p => {
  const auth = await user(p), {cards} = await say(auth, 'best food near me');
  assert.equal(seen, null, 'clear messages never call the model');
  return {auth, cards};
};
// Pick from the screen; the model sees the numbered list but never the address.
{
  const {auth, cards} = await list();
  const r = await say(auth, 'umm lets do that fourth thingy, a couple', {action: 'pick', option: 4, quantity: 2});
  assert.deepEqual(seen.screen.map(d => d.name), cards.map(c => c.name));
  assert.equal(seen.talk[0].user, 'best food near me');
  assert.deepEqual(await cart(auth), [[cards[3].id, 2]], r.text);
  await say(auth, 'hmm okay whats up', {action: 'clarify'});
  assert(!JSON.stringify(seen).includes('Secret Lane'));
}
// Two requests in one message, one live preview at the end.
{
  const {auth, cards} = await list();
  const r = await say(auth, 'grab the first then bump it to three', {action: 'pick', option: 1, also: [{action: 'quantity', quantity: 3}]});
  assert.deepEqual(await cart(auth), [[cards[0].id, 3]], r.text);
  assert.equal(r.text.match(/Say yes/g).length, 1);
}
// Refine relative to an option the user points at.
{
  const {auth, cards} = await list();
  const r = await say(auth, 'the first looks yum yaar but pricey', {action: 'refine', option: 1, change: 'cheaper'});
  assert(r.cards[0].price < cards[0].price, r.text);
  const f = await say(auth, 'im starving yaar hurry', {action: 'refine', change: 'faster'});
  assert(f.cards[0].eta < r.cards[0].eta, f.text);
}
// Limits in the user's words survive even when the model drops them.
{
  const {auth, cards} = await list();
  const at = cards.findIndex(c => c.allergens.includes('dairy'));
  const r = await say(auth, 'gimme that one bro, im allergic to dairy', {action: 'pick', option: at + 1});
  assert.deepEqual(await cart(auth), [], r.text);
}
{
  const auth = await user();
  await say(auth, 'suggest something non veg');
  const r = await say(auth, 'yaar i dont eat non veg, gimme that', {action: 'pick', option: 1});
  assert.deepEqual(await cart(auth), [], r.text);
}
{
  const {auth, cards} = await list();
  const at = cards.findIndex(c => c.price > 150);
  const r = await say(auth, 'lemme have it only if under 150 bro', {action: 'pick', option: at + 1});
  assert.deepEqual(await cart(auth), [], r.text);
}
// Stated limits hold through every step, whatever the model returns or forgets.
const limits = async auth => (await say(auth, 'suggest something')).cards;
{
  // Emptying the cart in step one must not lose the allergy before step two, or afterwards.
  const {auth} = await list();
  await say(auth, '1');
  const r = await say(auth, 'bin that, im allergic to dairy yaar, whack in paneer instead',
                      {action: 'remove', also: [{action: 'add', dish: 'kadai paneer'}]});
  assert(!(await cart(auth)).some(([id]) => items.get(id).d.allergens.includes('dairy')), r.text);
  assert((await limits(auth)).every(d => !d.allergens.includes('dairy')));
  await say(auth, 'chuck it all out bro, no gluten for me', {action: 'remove'});
  assert((await limits(auth)).every(d => !d.allergens.includes('gluten')));
}
// Vegan, veg and Jain wishes next to a pick or a comparison.
for (const [m, bad] of [['gimme that bro, im vegan btw', d => d.diet === 'nonveg' || d.allergens.includes('dairy') || d.allergens.includes('egg')],
                        ['gimme that bro but im jain', d => d.diet !== 'jain'], ['gimme that bro, no onion or garlic', d => d.diet !== 'jain'],
                        ['gimme that bro, vegetarian only', d => !['veg', 'jain'].includes(d.diet)]]) {
  for (const as of [{action: 'pick'}, {action: 'refine', change: 'different'}, {action: 'refine', change: 'cheaper'}]) {
    const auth = await user();
    await say(auth, 'suggest something non veg');
    const r = await say(auth, m, as);
    assert(!(await cart(auth)).some(([id]) => bad(items.get(id).d)), m + r.text);
    assert(!r.cards.some(bad), m + JSON.stringify(as) + r.cards.map(c => c.name));
  }
}
// The model asking for meat, or a looser diet, cannot undo a diet the user set in this chat.
for (const as of [{action: 'suggest', filters: {nonveg_only: true}}, {action: 'suggest', dish: 'meat'}, {action: 'suggest', filters: {diet: 'nonveg'}},
                  {action: 'refine', change: 'different', filters: {nonveg_only: true}},
                  {action: 'add', dish: 'butter chicken non veg', also: [{action: 'suggest', dish: 'chicken non veg'}]}]) {
  const auth = await user();
  await say(auth, 'suggest something jain');
  const r = await say(auth, 'yaar surprise me properly', as);
  assert(r.cards.every(d => d.diet === 'jain'), JSON.stringify(as) + r.text);
  assert((await cart(auth)).every(([id]) => items.get(id).d.diet === 'jain'), JSON.stringify(as));
}
// A stricter diet the model heard is kept, even if the rules missed the wording.
{
  const auth = await user();
  await say(auth, 'suggest something non veg');
  const r = await say(auth, 'hes shakahari yaar so change that', {action: 'refine', change: 'different', filters: {diet: 'veg'}});
  assert(r.cards.every(d => ['veg', 'jain'].includes(d.diet)), r.text);
}
// A stated price cap cannot be raised by a model's price, dish text or comparison.
for (const as of [{action: 'refine', near_price: 450}, {action: 'refine', change: 'pricier'}, {action: 'add', dish: 'dosa under 900'},
                  {action: 'suggest', dish: 'dosa near 480'}, {action: 'add', dish: 'dosa under 900', also: [{action: 'suggest', dish: 'idli under 999'}]}]) {
  const auth = await user();
  await say(auth, 'suggest something under 150');
  const r = await say(auth, 'yaar surprise me properly', as);
  assert(r.cards.every(d => d.price < 150), JSON.stringify(as) + r.text);
  assert((await cart(auth)).every(([id]) => items.get(id).d.price < 150), JSON.stringify(as) + r.text);
}
// Refusing to switch diet still records the allergy said in the same breath (typed and translated).
for (const m of ['hmm non veg yaar, im allergic to dairy', 'non veg without dairy']) {
  const auth = await user();
  await say(auth, 'suggest something jain');
  assert.match((await say(auth, m, {action: 'suggest', filters: {exclude_allergens: ['gluten']}})).text, /asked for jain/, m);
  const after = await limits(auth);
  assert(after.length && after.every(d => d.diet === 'jain' && !d.allergens.includes('dairy')), m);
}
// Eggetarian said in chat, typed or translated.
for (const [m, as] of [['suggest something eggetarian', null], ['gimme that bro, im eggetarian', {action: 'pick'}],
                       ['gimme that bro, im eggetarian', {action: 'refine', change: 'different'}]]) {
  const auth = await user();
  await say(auth, 'suggest something non veg');
  const r = await say(auth, m, as);
  assert(r.cards.every(d => d.diet !== 'nonveg'), m + r.text);
  assert(!(await cart(auth)).some(([id]) => items.get(id).d.diet === 'nonveg'), m + r.text);
}
// A looser diet word later does not relax an earlier stricter one; a clear switch does.
{
  const auth = await user();
  await say(auth, 'suggest something jain');
  for (const m of ['suggest something veg', 'suggest something eggetarian', 'suggest veg biryani'])
    assert((await say(auth, m)).cards.every(d => d.diet === 'jain'), m);
  const r = await say(auth, 'show me non veg');
  assert(r.cards.length && r.cards.every(d => d.diet === 'nonveg'), r.text);
}
// A number in a complaint does not lift the cap, whatever the model makes of it.
for (const m of ['yaar 400 is way too much for me', 'bro not around 400 please yaar']) {
  const auth = await user();
  await say(auth, 'suggest something under 150');
  for (const as of [{action: 'refine', near_price: 400}, {action: 'refine', near_price: 400, also: [{action: 'suggest', dish: 'dosa'}]}]) {
    const r = await say(auth, m, as);
    assert(r.cards.every(d => d.price < 150), m + r.text);
  }
}
{
  const auth = await user();
  await say(auth, 'suggest something under 150');
  await say(auth, 'yaar make that around 300', {action: 'refine', near_price: 300, also: [{action: 'refine', change: 'pricier'}]});
  assert((await limits(auth)).every(d => d.price <= 330), 'the new cap is still a cap');
}
// The user can still move their own cap.
{
  const auth = await user();
  await say(auth, 'suggest something under 150');
  const r = await say(auth, 'yaar make that around 300', {action: 'refine', near_price: 300});
  assert(r.cards[0]?.price > 200, r.text);
}
// A hostile or confused model cannot approve, invent options, or smuggle a yes in a dish name.
for (const bad of [{action: 'preview'}, {action: 'add', dish: 'yes'}, {action: 'add', dish: 'yes. confirm', also: [{action: 'suggest', dish: 'yes'}]},
                   {action: 'preview', also: [{action: 'preview'}, {action: 'add', dish: 'haan'}]},
                   {action: 'place_order'}, {action: 'pick', option: 1, confirm: true}]) {
  const {auth} = await list();
  await say(auth, '1');
  const r = await say(auth, 'cool cool sounds lovely', bad);
  assert(!r.order, JSON.stringify(bad) + r.text);
  assert.match(JSON.stringify(await post('track_order', auth, {})), /error|not found|no order/i);
}
{
  const {auth} = await list();
  const r = await say(auth, 'that ninth thingy', {action: 'pick', option: 9});
  assert.match(r.text, /1 to 5/);
  assert.deepEqual(await cart(auth), []);
  const veg = await user({diet: 'veg'});
  await say(veg, 'whack in some murgh', {action: 'add', dish: 'butter chicken'});
  assert.deepEqual(await cart(veg), []);
}
// Descriptions given as a dish name become filters or are dropped.
for (const as of [{action: 'suggest', dish: 'meat'}, {action: 'add', dish: 'meat dish'}, {action: 'suggest', filters: {nonveg_only: true}}]) {
  const auth = await user(), r = await say(auth, 'bahut bhook lagi hai yaar meat wala dikhao', as);
  assert(r.cards.length && r.cards.every(d => d.diet === 'nonveg'), JSON.stringify(as) + r.text);
  assert.deepEqual(await cart(auth), []);
}
{
  const auth = await user(), r = await say(auth, 'whats good for a hangover, greasy', {action: 'suggest', dish: 'greasy hangover food'});
  assert(r.cards.length && !/No safe match/.test(r.text), r.text);
  assert.match((await say(auth, 'fancy a pizza mate', {action: 'suggest', dish: 'pizza'})).text, /no pizza/);
}
// Known words that lead nowhere still reach the model; a failing model never fills the cart.
{
  const {auth} = await list();
  await say(auth, '1');
  await say(auth, 'make it three');
  const r = await say(auth, 'one less please', {action: 'quantity', quantity: 2});
  assert.equal((await cart(auth))[0][1], 2, r.text);
  const busy = await user();
  await say(busy, 'suggest something non veg');
  for (const m of ['bore ho gaya chicken se, kuch aur dikhao', 'my mate reckons biryani is lush', 'too slow, im starving']) {
    const b = await say(busy, m, {action: 'nonsense'});
    assert.deepEqual(await cart(busy), [], m + ': ' + b.text);
  }
}
// "What did I ask first?" comes from the record, not the model.
{
  const {auth} = await list();
  assert.match((await say(auth, 'remind me wat i said earlier', {action: 'about', topic: 'history'})).text, /“best food near me”/);
}
console.log('Passed picks, refinements, two-part requests, surviving limits, no model approval, address privacy');
