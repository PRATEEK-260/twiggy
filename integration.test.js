for (const k of ['GROQ_API_KEY', 'GEMINI_API_KEY', 'OPENROUTER_API_KEY']) delete process.env[k];
import './harness.js';

import {JSDOM} from 'jsdom';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {setTimeout as wait} from 'node:timers/promises';

import {catalog} from './catalog.js';
import {plan} from './planner.js';

const http = globalThis.fetch;
const base = 'http://localhost:3000/';
const profile = {
  city: 'Bengaluru',
  diet: 'veg',
  allergens: ['groundnuts'],
  budget: 500,
  address: 'Private address'
};
async function api(name, body = {}, token = '', status = 200, method = 'POST') {
  const r = await http(base + 'api/' + name, {
    method,
    headers: {Authorization: 'Bearer ' + token, 'Content-Type': 'application/json'},
    body: JSON.stringify(body)
  });
  const result = await r.json();
  assert.equal(r.status, status, name + ' ' + JSON.stringify(result));
  return result;
}
const user = async p => (await api('eval/token', {...profile, ...p})).token;
const host = await user(), friend = await user({diet: 'jain'});
await api('add_to_cart', {dish_id: 'd0'}, host);
const {invite} = await api('group', {}, host);
const menu = await api('group/menu', {invite}, friend);
assert(menu.menu.length && menu.menu.every(d => d.diet === 'jain'));
assert.deepEqual(Object.keys(menu), ['menu']);
await api('group/add', {invite, dish_id: 'd0'}, friend, 400);
const preview = await api('preview_order', {}, host);
await api('group/add', {invite, dish_id: 'd4'}, friend);
assert.equal((await api('view_cart', {}, host)).total, 240);
assert.equal((await api('view_cart', {}, friend)).total, 0);
await api('place_order', {confirmation_id: preview.confirmation_id, user_said: 'yes'}, host, 400);
await api('group', {}, host, 200, 'DELETE');
await api('group/menu', {invite}, friend, 400);
const {confirmation_id} = await api('preview_order', {}, host);
catalog[0].open = false;
try {
  await api('place_order', {confirmation_id, user_said: 'yes'}, host, 400)
} finally {
  catalog[0].open = true
}
const attempts =
    await Promise.allSettled([1, 2].map(() => api('place_order', {confirmation_id, user_said: 'yes'}, host)));
assert.equal(attempts.filter(r => r.status === 'fulfilled').length, 1);
assert.match(attempts.find(r => r.status === 'rejected').reason.message, /Invalid or expired/);
console.log('Passed group isolation, revoked invites, closed checkout and duplicate submission');

process.env.LLM_API_KEY = 'fake';
process.env.LLM_MODEL = 'mock';
process.env.LLM_ENDPOINT = 'https://mock.invalid/chat';
function simulate(name, args) {
  return async (_, options) => {
    assert(!options.body.includes(profile.address));
    assert.deepEqual(JSON.parse(options.body).tools.map(t => t.function.name), ['plan_meal']);
    return Response.json({
      choices: [{message: {tool_calls: [{function: {name, arguments: JSON.stringify(args)}}]}}]
    });
  };
}
await assert.rejects(plan('Hello', {items: []}, [], simulate('place_order', {})), /Invalid action/);
await assert.rejects(plan(
    'Hello', {items: []}, [], simulate('plan_meal', {action: 'add', confirmation_id: 'secret'})));
const diner = await user();
globalThis.fetch = (url, init) => String(url).startsWith('https://mock.invalid/') ?
    simulate('plan_meal', {action: 'add', dish: 'Masala Dosa', quantity: 2})(url, init) :
    http(url, init);
const chat = await http(base + 'api/chat', {
  method: 'POST',
  headers: {Authorization: 'Bearer ' + diner, 'Content-Type': 'application/json'},
  body: JSON.stringify({message: 'Get a pair of those South Indian crepes'})
});
assert.match(await chat.text(), /preview_order/);
const crepes = await api('view_cart', {}, diner);
assert.equal(crepes.items[0].name, 'Masala Dosa');
assert.equal(crepes.items[0].quantity, 2);
assert.equal(catalog.find(r => r.id === crepes.items[0].restaurant_id).cuisine, 'South Indian');
assert.equal(crepes.total, 228);
delete process.env.LLM_API_KEY;
console.log('Passed mocked model to MCP, disallowed tools and invalid arguments');

const {window} = new JSDOM(readFileSync('public/index.html', 'utf8'), {url: base});
for (const k of ['document', 'sessionStorage', 'location']) globalThis[k] = window[k];
globalThis.window = window;
globalThis.fetch = (url, init) => http(new URL(url, base), init);
sessionStorage.token = await user();
await import('./public/app.js');
const $ = q => document.querySelector(q);
async function until(fn) {
  for (let i = 0; i < 100; i++) {
    if (fn()) return;
    await wait(20)
  }
  assert.fail('UI timeout: ' + fn);
}
assert.equal(document.querySelectorAll('.card').length, 3);
$('.card').click();
await until(() => $('#approval') && $('#thinking').hidden);
assert.equal($('#count').textContent, '1');
$('.stepper button:last-child').click();
await until(() => $('#count').textContent === '2' && $('#approval') && $('#thinking').hidden);
assert.match($('#cart').textContent, /₹\d+/);
assert.doesNotMatch($('#log').textContent, /confirmation_id":"[a-f0-9-]{36}/);
console.log('Passed DOM menu, item selection, quantity edit and preview');
assert.match($('#approval').textContent, /₹/);
assert($('#decline'));
$('#browse').click();
await until(() => !$('#welcome').hidden);
assert($('#thread').hidden);
$('#resume').click();
assert(!$('#thread').hidden && $('#approval'));
window.innerWidth = 390;
$('#bag').click();
assert.equal($('#bag').getAttribute('aria-expanded'), 'true');
assert($('#panel').classList.contains('open'));
document.dispatchEvent(new window.KeyboardEvent('keydown', {key: 'Escape'}));
assert.equal($('#bag').getAttribute('aria-expanded'), 'false');
$('#decline').click();
await until(() => !$('#approval') && $('#thinking').hidden);
assert.equal($('#count').textContent, '2');
$('.stepper button').click();
await until(() => $('#count').textContent === '1' && $('#thinking').hidden);
$('.stepper button').click();
await until(() => $('#count').textContent === '0' && !$('#welcome').hidden);
assert($('#preview').disabled && $('#cart .empty'));
console.log('Passed browse and resume, mobile cart dismissal, decline and removal');
$('#message').value = 'Recommend a masala dosa';
$('#compose').dispatchEvent(new window.Event('submit', {cancelable: true}));
await until(() => $('#followups') && $('#thinking').hidden);
assert.match($('#followups').textContent, /Add Masala Dosa/);
const refreshed = new JSDOM(readFileSync('public/index.html', 'utf8'), {url: base});
refreshed.window.sessionStorage.token = sessionStorage.token;
for (const k of ['document', 'sessionStorage', 'location']) globalThis[k] = refreshed.window[k];
globalThis.window = refreshed.window;
await import('./public/app.js?refresh');
assert.match($('#followups').textContent, /Add Masala Dosa/);
$('#followups button').click();
await until(() => $('#approval') && $('#thinking').hidden);
assert.match($('#cart').textContent, /Masala Dosa/);
assert.equal($('#count').textContent, '1');
console.log('Passed recommendation restored on reload and added to preview');
refreshed.window.close();
window.close();
