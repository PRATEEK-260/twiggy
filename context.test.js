import './harness.js';

import assert from 'node:assert/strict';

import {catalog} from './catalog.js';
import {current, resolve} from './context.js';

delete process.env.LLM_API_KEY;
for (const k of ["GROQ_API_KEY", "GEMINI_API_KEY", "OPENROUTER_API_KEY"]) delete process.env[k];
async function api(path, token, body = {}) {
  const response = await fetch('http://localhost:3000/api/' + path, {
    method: path === 'context' ? 'GET' : 'POST',
    headers: {Authorization: 'Bearer ' + token, 'Content-Type': 'application/json'},
    body: path === 'context' ? undefined : JSON.stringify(body)
  });
  assert.equal(response.status, 200);
  if (path !== 'chat') return response.json();
  const events = (await response.text()).trim().split('\n').map(JSON.parse);
  return {
    text: events.map(e => e.token || '').join(''),
    tools: events.map(e => e.tool).filter(Boolean),
    suggestions: events.find(e => e.suggestions)?.suggestions
  };
}
async function user(profile = {}) {
  return (await api(
              'eval/token', '',
              {city: 'Bengaluru', budget: 500, allergens: [], diet: 'veg', ...profile}))
      .token;
}
const chat = (token, message) => api('chat', token, {message});
const cart = async token => (await api('view_cart', token)).items;
const a = await user(), b = await user();
const recommendation = await chat(a, 'recommend something spicy from Tiffin House');
assert.equal(recommendation.suggestions[0].restaurant_id, 'r1');
assert.equal((await cart(a)).length, 0);
assert.match((await chat(b, 'add it')).text, /Which dish/);
assert.deepEqual(await api('context', b), {});
assert.equal((await api('context', a)).focus, 'Paneer Tikka');
assert.match((await chat(a, 'How much is it?')).text, /₹104/);
assert.deepEqual(
    (await chat(a, 'please add it to my cart')).tools,
    ['view_cart', 'get_menu', 'add_to_cart', 'preview_order']);
assert.equal((await cart(a))[0].id, recommendation.suggestions[0].id);
assert.deepEqual(await api('context', a), {});
await chat(a, 'make it two');
assert.equal((await cart(a))[0].quantity, 2);
const list = await chat(b, 'show me options');
assert.equal(list.suggestions.length, 3);
assert.match((await chat(b, 'add it')).text, /Which dish/);
assert.equal((await cart(b)).length, 0);
await chat(b, 'what about the second one?');
await chat(b, 'isko add kar do');
assert.equal((await cart(b))[0].id, list.suggestions[1].id);
const other = await user();
const bundle = await chat(other, 'suggest something');
await chat(other, 'something else');
await chat(other, 'can you please add it?');
assert.equal((await cart(other))[0].id, bundle.suggestions[1].id);
const c = await user();
await chat(c, 'suggest paneer');
await chat(c, 'recommend masala dosa');
await chat(c, 'add two of those');
assert.equal((await cart(c))[0].name, 'Masala Dosa');
assert.equal((await cart(c))[0].quantity, 2);
const d = await user({budget: 150});
await chat(d, 'recommend paneer tikka');
// Over the profile budget: Genie previews with a warning and still waits for yes.
const over = await chat(d, 'add two of it');
assert.match(over.text, /above your usual budget of ₹150.*Say yes/);
assert(!over.text.includes('Order placed'));
assert.equal((await cart(d))[0].quantity, 2);
await chat(d, 'remove paneer tikka');
assert.equal((await cart(d)).length, 0);
await chat(d, 'recommend paneer tikka');
catalog[0].open = false;
try {
  assert.match((await chat(d, 'add it')).text, /unavailable/);
  assert.equal((await cart(d)).length, 0);
} finally {
  catalog[0].open = true
}
assert.equal(current({suggestion: {expires: Date.now() - 1}}), null);
assert.equal(resolve('add it without peanuts', {focus: 0}), null);
console.log(
    'Passed exact recommendation, account isolation, follow-up details, choice, Hinglish, budget, closure and expiry');
