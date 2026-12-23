// On a slow connection every button already works while the page is still waiting for the server.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {JSDOM} from 'jsdom';
for (const k of ['LLM_API_KEY', 'GROQ_API_KEY', 'GEMINI_API_KEY', 'OPENROUTER_API_KEY', 'TWIGGY_FIXTURES', 'CATALOG']) delete process.env[k];
await import('./harness.js');
const base = 'http://localhost:3000', http = globalThis.fetch;
const {token} = await (await http(base + '/api/eval/token', {
  method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({diet: 'veg', allergens: [], city: 'Bengaluru', budget: 500})
})).json();
const app = process.env.APP || './public/app.js';
const errors = [];
process.on('unhandledRejection', e => errors.push(e.message));
for (const slow of ['profile', 'view_cart', 'picks', 'context', 'track_order']) {
  const {window} = new JSDOM(readFileSync('public/index.html', 'utf8'), {url: base});
  window.addEventListener('error', e => { errors.push(e.message); e.preventDefault(); });
  window.sessionStorage.token = token;
  Object.assign(globalThis, {window, document: window.document, sessionStorage: window.sessionStorage, location: window.location});
  const $ = q => window.document.querySelector(q);
  let release;
  const gate = new Promise(r => { release = r; });
  globalThis.fetch = async (url, init) => {
    if (String(url) === '/api/' + slow) await gate;
    return http(new URL(url, base), init);
  };
  const loading = import(app + '?slow=' + slow).catch(e => errors.push(e.message));
  const until = async (fn, what) => {
    for (let i = 0; i < 100; i++) {
      if (fn()) return;
      await new Promise(r => setTimeout(r, 20));
    }
    assert.fail(what + ' while ' + slow + ' is loading; ' + errors.join('; '));
  };
  await new Promise(r => setTimeout(r, 300));
  $('#connect').click();
  assert(!$('#hookup').hidden && $('#recipe').children.length, 'Connect is empty while ' + slow + ' is loading; ' + errors.join('; '));
  $('#makeKey').click();
  await until(() => window.sessionStorage.assistantKey, 'No key');
  $('#dropKey').click();
  await until(() => !window.sessionStorage.assistantKey, 'Key not turned off');
  if (!$('#places').hidden) {
    $('#places').click();
    await until(() => document.querySelectorAll('.row').length, 'Browse is empty');
  }
  release();
  await loading;
  window.close();
}
// A visitor without an account gets an answer to the first tap, not a form.
{
  const {window} = new JSDOM(readFileSync('public/index.html', 'utf8'), {url: base});
  window.addEventListener('error', e => { errors.push(e.message); e.preventDefault(); });
  Object.assign(globalThis, {window, document: window.document, sessionStorage: window.sessionStorage, location: window.location});
  const $ = q => window.document.querySelector(q);
  globalThis.fetch = (url, init) => http(new URL(url, base), init);
  await import(app + '?visitor');
  assert(!$('#cart .take').hidden);
  $('#message').value = 'suggest something spicy';
  $('#compose').dispatchEvent(new window.Event('submit', {cancelable: true}));
  for (let i = 0; i < 400 && !($('.said') && $('#thinking').hidden); i++) await new Promise(r => setTimeout(r, 20));
  assert(window.sessionStorage.token && $('.said') && $('#thread .card'), 'No answer for a visitor');
  assert(!$('dialog').open && $('#demo').hidden && !$('#places').hidden);
  assert.match($('#thread').textContent, /demo account: veg, ₹500, Bengaluru/);
  assert.equal($('#count').textContent, '0');
  // The dish on the empty table goes in with one tap and still waits for a yes.
  $('#cart .take').click();
  for (let i = 0; i < 400 && !($('#approval') && $('#thinking').hidden); i++) await new Promise(r => setTimeout(r, 20));
  assert.equal($('#count').textContent, '1');
  assert(!$('#cart .take') && $('#approval'));
  window.close();
}
assert.deepEqual(errors, []);
console.log('Passed Connect and Browse while the page is still loading');
process.exit(0);
