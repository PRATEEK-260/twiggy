// "I asked for non-veg and got Idli Sambar" (22 Dec): a non-veg request shows only non-veg
// dishes, and falls back to other dishes only when none fits, saying so. Supplied catalogue.
import assert from 'node:assert/strict';

for (const k of ['LLM_API_KEY', 'GROQ_API_KEY', 'GEMINI_API_KEY', 'OPENROUTER_API_KEY', 'TWIGGY_FIXTURES', 'CATALOG'])
  delete process.env[k];
await import('./harness.js');
const {connect} = await import('./genie.js');
const {items} = await import('./catalog.js');
const http = globalThis.fetch;
async function post(path, auth, body) {
  const r = await http('http://localhost:3000/api/' + path, {
    method: 'POST',
    headers: {Authorization: 'Bearer ' + auth, 'Content-Type': 'application/json'},
    body: JSON.stringify(body)
  });
  if (path !== 'chat') return r.json();
  const events = (await r.text()).trim().split('\n').map(JSON.parse);
  return {
    text: events.map(e => e.token || '').join(''),
    cards: events.find(e => e.suggestions)?.suggestions || []
  };
}
const user = async (p = {}) =>
    (await post('eval/token', '', {city: 'Bengaluru', diet: 'nonveg', allergens: [], budget: 500, ...p})).token;
const chat = (auth, message) => post('chat', auth, {message});
const onlyMeat = (r, label) => {
  assert(r.cards.length, label + ': no cards: ' + r.text);
  assert(r.cards.every(d => items.get(d.id).d.diet === 'nonveg'), label + ': ' + r.cards.map(d => d.name));
};
const phrases = ['non veg', 'i want non veg', 'suggest something non veg', 'show me nonveg food under 300',
                 'order something non-veg', 'mujhe non veg khana hai', 'non vegetarian food'];

// 1. Every phrase, every city, rule-based path. Broad requests suggest; they never fill the cart.
for (const city of ['Bengaluru', 'Mumbai', 'Delhi', 'Chennai', 'Hyderabad', 'Pune'])
  for (const phrase of phrases) {
    const auth = await user({city});
    const r = await chat(auth, phrase);
    if (/^No non-veg/.test(r.text)) assert(phrase.includes('300'), city + ' ' + phrase + ': ' + r.text);
    else onlyMeat(r, city + ' ' + phrase);
    assert.equal((await post('view_cart', auth, {})).items.length, 0);
  }

// 2. Same when a model plans the request, whatever it says about the diet or dish.
for (const intent of [{action: 'suggest', filters: {diet: 'nonveg'}}, {action: 'clarify'},
                      {action: 'add', dish: 'non veg'}, {action: 'clarify', dish: 'suggestion'}, {action: 'suggest', dish: 'non-veg food'}]) {
  globalThis.fetch = (url, init) => String(url).startsWith('https://mock.invalid/') ?
      Promise.resolve(Response.json({choices: [{message: {tool_calls: [{function: {
        name: 'plan_meal', arguments: JSON.stringify(intent)
      }}]}}]})) : http(url, init);
  Object.assign(process.env, {LLM_API_KEY: 'k', LLM_MODEL: 'm', LLM_ENDPOINT: 'https://mock.invalid/'});
  onlyMeat(await chat(await user(), 'i want non veg'), JSON.stringify(intent));
}
globalThis.fetch = http;
for (const k of ['LLM_API_KEY', 'LLM_MODEL', 'LLM_ENDPOINT']) delete process.env[k];

// 3. Nothing non-veg fits: show other dishes and say so.
{
  // A restaurant without any non-veg dish.
  const {catalog} = await import('./catalog.js');
  const place = catalog.find(r => r.open && r.menu.length > 3 && r.menu.every(d => d.diet !== 'nonveg'));
  const auth = await user({city: place.city});
  const r = await chat(auth, 'suggest something non veg from ' + place.name);
  assert(r.text.startsWith('No non-veg dish in ' + place.name + ' fits your limits. You could have'), r.text);
  assert(r.cards.length && r.cards.every(d => d.restaurant_id === place.id && d.diet !== 'nonveg'));
  const added = await chat(auth, 'the first one');
  if (process.env.SHOW) console.log(r.text + '\n> the first one\n' + added.text);
  // Limits nobody can meet: say so, offer nothing.
  const none = await chat(await user(), 'suggest non veg under 10');
  assert.match(none.text, /^No non-veg dish in Bengaluru fits your limits \(₹9 or less\), and nothing else does/);
}

// 4. Follow-ups stay non-veg; a new request is not stuck on it.
{
  const auth = await user();
  await chat(auth, 'suggest something non veg');
  onlyMeat(await chat(auth, 'something cheaper'), 'cheaper');
  const next = await user();
  await chat(next, 'suggest something non veg');
  const dosa = await chat(next, 'suggest a masala dosa');
  assert.match(dosa.text, /Masala Dosa/);
}
// 5. A named dish with "non veg", and "no non veg" meaning veg.
// Where the city has none, other non-veg dishes are offered before anything else.
for (const city of ['Bengaluru', 'Mumbai', 'Delhi', 'Chennai', 'Hyderabad', 'Pune']) {
  const r = await chat(await user({city}), 'suggest a non veg biryani');
  onlyMeat(r, 'biryani in ' + city);
  const exists = [...items.values()].some(x => x.r.open && x.r.city === city && x.d.diet === 'nonveg' &&
                                               x.d.price <= 500 && /biryani/i.test(x.d.name));
  if (exists) assert(r.cards.every(d => /biryani/i.test(d.name)), city + ': ' + r.text);
  else assert(r.text.startsWith('No non-veg biryani in ' + city), city + ': ' + r.text);
}
{
  const r = await chat(await user(), 'suggest something, no non veg');
  assert(r.cards.length && r.cards.every(d => ['veg', 'jain'].includes(d.diet)), r.text);
}
// Any way of refusing non-veg sets a veg limit that lasts, and never reads as asking for it.
for (const no of ['no nonveg', 'no non-veg please', 'without nonveg', 'nonveg nahi', 'non veg mat dena', 'i dont eat non veg',
                  "I don't want any non veg", 'do not show me non veg', 'i never eat nonveg', 'avoid all non vegetarian food',
                  'mujhe non veg nahi chahiye', 'bina non veg', 'i am not eating non veg today']) {
  const auth = await user();
  const first = await chat(auth, no);
  for (const r of [first, await chat(auth, 'suggest something')])
    assert(r.cards.every(d => ['veg', 'jain'].includes(d.diet)), no + ': ' + r.cards.map(d => d.name));
  const chicken = await chat(auth, 'order butter chicken');
  assert(!(await post('view_cart', auth, {})).items.length, no + ' then chicken: ' + chicken.text);
}
// Refusing something else, or veg, is still a non-veg request.
for (const ok of ['non veg, no peanuts', 'i dont want veg, show me non veg', 'i dont want veg i want non veg', 'no peanuts but non veg'])
  onlyMeat(await chat(await user(), ok), ok);
// A stricter diet stated earlier stays until the user clearly asks to switch.
{
  const auth = await user();
  await chat(auth, 'suggest something jain');
  assert.match((await chat(auth, 'hmm non veg and all')).text, /asked for jain food earlier/);
  const kept = await chat(auth, 'suggest something, no non veg');
  assert(kept.cards.length && kept.cards.every(d => d.diet === 'jain'), 'jain kept: ' + kept.cards.map(d => d.diet));
  onlyMeat(await chat(auth, 'show me non veg'), 'clear switch');
}
// 6. Vegetarian profiles are still protected.
for (const diet of ['veg', 'jain', 'eggetarian'])
  assert.match((await chat(await user({diet}), 'i want non veg')).text, /excludes meat/);

// 7. MCP: the filter, the words in a query, and an explained empty result.
{
  const client = await connect(3000, 'Bearer ' + await user());
  const search = async a => (await client.callTool({name: 'search_restaurants', arguments: a})).structuredContent;
  for (const a of [{nonveg_only: true}, {query: 'non veg'}, {query: 'non-veg food'}, {query: 'nonveg chicken'}]) {
    const got = (await search(a)).restaurants.flatMap(r => r.matches);
    assert(got.length && got.every(d => d.diet === 'nonveg'), JSON.stringify(a));
  }
  assert((await search({diet: 'nonveg', query: 'masala dosa'})).restaurants.length, 'diet nonveg still allows veg food');
  const none = await search({nonveg_only: true, max_price: 1});
  assert.equal(none.restaurants.length, 0);
  assert(none.note);
  assert.match((await search({nonveg_only: true, query: 'masala dosa'})).note, /non-veg/);
  await client.close();
}
console.log('Passed non-veg requests in six cities, with and without a model, fallback, follow-ups and MCP filter');
