// Time-of-day and weather picks, "my usual", and the trace of what each tool found.
import assert from 'node:assert/strict';
for (const k of ['LLM_API_KEY', 'GROQ_API_KEY', 'GEMINI_API_KEY', 'OPENROUTER_API_KEY', 'TWIGGY_FIXTURES', 'CATALOG']) delete process.env[k];
await import('./harness.js');
const {items} = await import('./catalog.js');
const {partOfDay, pickFor, skyIn, skyOf, titleFor} = await import('./moment.js');
const {why} = await import('./commerce.js');

const at = t => partOfDay(new Date('2026-12-25T' + t + ':00+05:30'));
assert.deepEqual(['04:59', '05:00', '10:59', '11:00', '15:59', '16:00', '19:00', '22:59', '23:00', '00:00'].map(at),
                 ['late', 'breakfast', 'breakfast', 'lunch', 'lunch', 'snacks', 'dinner', 'dinner', 'late', 'late']);
assert.equal(titleFor('dinner'), 'Good for dinner');
assert.equal(titleFor('dinner', 'rain'), 'Good for a rainy dinner');
assert.deepEqual([[25, 61], [36, 0], [12, 2], [27, 3], [36, 95]].map(([t, c]) => skyOf({temperature_2m: t, weather_code: c})), ['rain', 'hot', 'cold', null, 'rain']);
const all = [...items.values()].map(x => x.d);
for (const part of ['breakfast', 'lunch', 'snacks', 'dinner', 'late'])
  for (const sky of [null, 'rain', 'hot', 'cold']) assert.equal(new Set(pickFor(all, part, sky).map(d => d.name.replace(/ \(.*\)$/, ''))).size, 3);
assert.equal(pickFor(all, 'dinner', 'rain')[0].name.replace(/ \(.*\)$/, ''), 'Pav Bhaji');
assert.deepEqual(pickFor([], 'lunch', 'hot'), []);

// The weather service sees a city centre only, is asked once, and may fail.
const inner = globalThis.fetch, asked = [];
let reply = () => Response.json({current: {temperature_2m: 26, weather_code: 63}});
globalThis.fetch = (url, init) => String(url).includes('open-meteo') ? (asked.push(new URL(url)), Promise.resolve().then(reply)) : inner(url, init);
assert.equal(await skyIn('Pune'), null, 'off in tests');
delete process.env.WEATHER;
assert.equal(await skyIn('Mumbai'), 'rain');
assert.equal(await skyIn('Mumbai'), 'rain');
assert.equal(asked.length, 1);
assert.deepEqual([...asked[0].searchParams.keys()].sort(), ['current', 'latitude', 'longitude']);
reply = () => { throw Error('down'); };
assert.equal(await skyIn('Delhi'), null);
reply = () => new Response('oops', {status: 500});
assert.equal(await skyIn('Chennai'), null);

const api = async (path, body, token, method = 'POST') => {
  const r = await fetch('http://localhost:3000/api/' + path, {method, headers: {'Content-Type': 'application/json', Authorization: 'Bearer ' + token}, body: body && JSON.stringify(body)});
  return r.json();
};
const user = async p => (await api('eval/token', {city: 'Bengaluru', diet: 'veg', allergens: [], budget: 500, ...p})).token;
const chat = async (message, token) => {
  const r = await fetch('http://localhost:3000/api/chat', {method: 'POST', headers: {'Content-Type': 'application/json', Authorization: 'Bearer ' + token}, body: JSON.stringify({message})});
  const events = (await r.text()).trim().split('\n').map(JSON.parse);
  return {events, text: events.map(e => e.token || '').join('')};
};
// Picks are safe for every profile, and "Bangalore" still finds its weather.
reply = () => Response.json({current: {temperature_2m: 36, weather_code: 0}});
for (const diet of ['jain', 'veg', 'eggetarian', 'nonveg'])
  for (const allergens of [[], ['peanut', 'dairy', 'gluten']]) {
    const p = await api('picks', undefined, await user({city: 'Bangalore', diet, allergens}), 'GET');
    assert.equal(p.picks.length, 3, diet + allergens);
    assert.match(p.title, /^Good for a hot /);
    assert(p.weather);
    for (const d of p.picks) assert.equal(why(items.get(d.id).d, {diet, allergens}), null);
  }

// "My usual": the whole order made most often, from the place that was named.
const t = await user({budget: 2000});
assert.match((await chat('my usual', t)).text, /No previous order yet/);
const open = [...new Map([...items.values()].filter(x => x.r.open && x.r.city === 'Bengaluru').map(x => [x.r.id, x.r])).values()];
const plates = r => r.menu.filter(d => ['veg', 'jain'].includes(d.diet)).sort((a, b) => a.price - b.price);
const [a, b, c] = open.filter(r => plates(r).length > 2);
async function order(lines) {
  for (const [dish_id, quantity] of lines) await api('add_to_cart', {dish_id, quantity}, t);
  const {confirmation_id} = await api('preview_order', {}, t);
  assert.equal((await api('place_order', {confirmation_id}, t)).status, 'PLACED');
}
const often = [[plates(a)[0].id, 2], [plates(a)[1].id, 1]], once = [[plates(b)[0].id, 1]];
await order(often); await order(often); await order(once);
const cart = async () => (await api('view_cart', {}, t)).items.map(d => [d.id, d.quantity]);
const clear = async () => { for (const [dish_id] of await cart()) await api('add_to_cart', {dish_id, quantity: 0, set: true}, t); };
const usual = await chat('My usual', t);
assert.match(usual.text, /^Your usual from .*Say yes to confirm/s);
assert.deepEqual(await cart(), often);
await clear();
await chat('my usual from ' + b.name, t);
assert.deepEqual(await cart(), once);
assert.match((await chat('my usual from ' + a.name, t)).text, /your table has food from/);
assert.deepEqual(await cart(), once);
await clear();
await chat('repeat my last order', t);
assert.deepEqual(await cart(), once);
await clear();
assert.match((await chat('my usual from ' + c.name, t)).text, /have not ordered from/);
assert.match((await chat('my usual under 50', t)).text, /can’t bring your usual.*limit of ₹49/);
assert.deepEqual(await cart(), [], 'all or nothing');
assert.match((await chat('my usual', t)).text, /Your usual from/, 'a refused limit does not linger');
// Limits said earlier in the chat still hold for the usual, and survive a refusal.
const u = await user({budget: 2000});
const milky = open.flatMap(plates).find(d => d.allergens.includes('dairy'));
await api('add_to_cart', {dish_id: milky.id}, u);
await api('place_order', {confirmation_id: (await api('preview_order', {}, u)).confirmation_id}, u);
await chat('suggest something without dairy', u);
for (const again of [1, 2]) {
  assert.match((await chat('my usual', u)).text, /can’t bring your usual.*contains dairy/, 'try ' + again);
  assert.deepEqual((await api('view_cart', {}, u)).items, []);
}
// A stricter profile wins over what was ordered before.
await api('profile', {city: 'Bengaluru', diet: 'jain', allergens: ['dairy', 'gluten', 'peanut'], budget: 2000}, t, 'PUT');
const after = await chat('my usual', t);
for (const [id] of await cart()) assert.equal(why(items.get(id).d, {diet: 'jain', allergens: ['dairy', 'gluten', 'peanut']}), null);
assert.match(after.text, /Your usual|can’t bring your usual/);

// The trace says what each call found, and why a dish was stopped.
const nuts = await chat('order lemon rice', await user({allergens: ['peanut']}));
assert(nuts.events.some(e => /^Blocked: Lemon Rice.* contains peanut$/.test(e.blocked)), JSON.stringify(nuts.events.filter(e => !e.token)));
const calls = nuts.events.filter(e => e.tool).length;
assert.equal(nuts.events.filter(e => e.found).length, calls);
assert(!(await chat('order masala dosa', await user())).events.some(e => e.blocked));
console.log('Passed time of day, weather, usual orders and trace results');
