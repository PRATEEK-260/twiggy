// Provider chain (jobs 11c2fa, b6f4ef, a9d064): order, fall-through and secrecy. No network.
import assert from 'node:assert/strict';

process.env.LLM_TIMEOUT_MS = '300';
process.env.LLM_HEDGE_MS = '100';
// AbortSignal.timeout timers do not keep Node alive; a simulated hang needs a live timer.
const keepAlive = setInterval(() => {}, 1000);
const {plan, providers} = await import('./planner.js');

const keys = {GROQ_API_KEY: 'gsk_SECRET1', GEMINI_API_KEY: 'AIza_SECRET2', OPENROUTER_API_KEY: 'sk-or-SECRET3'};
const cart = {items: []};
const good = args => Response.json(
    {choices: [{message: {tool_calls: [{function: {name: 'plan_meal', arguments: JSON.stringify(args)}}]}}]});

// Order and defaults; only providers with keys are used.
assert.deepEqual(providers({}), []);
assert.equal(await plan('hi', cart, [], () => assert.fail('no call without keys'), {}), null);
const chain = providers(keys);
assert.deepEqual(chain.map(p => p.name), ['groq', 'gemini', 'openrouter']);
assert.deepEqual(chain[2].models,
                 ['nvidia/nemotron-3.5-lightning:free', 'nvidia/nemotron-3.5-super-vl:free', 'scaledown/toolcall-fast:free']);
assert(chain[2].models.every(m => m.endsWith(':free')), 'OpenRouter defaults are free models only');
assert.deepEqual(providers({OPENROUTER_API_KEY: 'x', OPENROUTER_MODEL: 'a:free, b:free'})[0].models, ['a:free', 'b:free']);
assert.deepEqual(providers({LLM_API_KEY: 'x', LLM_MODEL: 'm', GROQ_API_KEY: 'y'}).map(p => p.name), ['custom', 'groq']);

// Fall-through: Groq 429, Gemini times out, OpenRouter model 1 returns no tool call,
// model 2 answers. Each request carries only its own provider's key.
const seen = [];
async function request(url, init) {
  const {model} = JSON.parse(init.body);
  seen.push(model);
  const auth = init.headers.Authorization;
  const host = new URL(url).host;
  assert.equal(auth, 'Bearer ' + ({'api.groq.com': keys.GROQ_API_KEY,
                                    'generativelanguage.googleapis.com': keys.GEMINI_API_KEY,
                                    'openrouter.ai': keys.OPENROUTER_API_KEY})[host]);
  if (host === 'api.groq.com') return new Response('slow down ' + auth, {status: 429});
  if (host.startsWith('generativelanguage'))
    return new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason)));
  if (model === 'nvidia/nemotron-3.5-lightning:free') return Response.json({choices: [{message: {content: 'hi'}}]});
  return good({action: 'add', dish: 'Masala Dosa', quantity: 2});
}
const r = await plan('two masala dosa', cart, [], request, keys);
assert.deepEqual({...r}, {action: 'add', dish: 'Masala Dosa', quantity: 2});
assert.equal(r.via, 'openrouter:nvidia/nemotron-3.5-super-vl:free');
assert.deepEqual(seen, ['llama-3.3-70b-versatile', 'openai/gpt-oss-20b', 'gemini-3.8-flash',
                        'gemini-3.5-flash-lite', 'nvidia/nemotron-3.5-lightning:free',
                        'nvidia/nemotron-3.5-super-vl:free']);

// Rate-limited models are skipped for a while instead of being retried every turn.
seen.length = 0;
await plan('two masala dosa', cart, [], request, keys);
assert(!seen.includes('llama-3.3-70b-versatile') && !seen.includes('openai/gpt-oss-20b'), seen.join());

// A slow model does not hold up the turn: the next one starts alongside it, the first
// valid answer wins and the loser is aborted. A fast model never triggers a second call.
let aborted = false;
const started = Date.now();
const hedged = await plan('x', cart, [], (url, init) => JSON.parse(init.body).model === 'slow:free' ?
    new Promise((_, reject) => init.signal.addEventListener('abort', () => {
      aborted = true;
      reject(init.signal.reason);
    })) : Promise.resolve(good({action: 'clarify'})), {OPENROUTER_API_KEY: 'k', OPENROUTER_MODEL: 'slow:free,fast:free'});
assert.equal(hedged.via, 'openrouter:fast:free');
assert(Date.now() - started < 250, 'hedge must beat the 300 ms timeout');
assert(aborted, 'losing call is cancelled');
let count = 0;
await plan('x', cart, [], async () => (count++, good({action: 'clarify'})),
           {OPENROUTER_API_KEY: 'k', OPENROUTER_MODEL: 'a:free,b:free'});
await new Promise(r => setTimeout(r, 150));
assert.equal(count, 1);

// Gemini is not forced to a named tool; the others are.
const bodies = [];
await plan('x', cart, [], async (url, init) => {
  bodies.push([new URL(url).host, JSON.parse(init.body).tool_choice]);
  return good({action: 'clarify'});
}, {GEMINI_API_KEY: 'k'});
assert.deepEqual(bodies, [['generativelanguage.googleapis.com', 'auto']]);

// Everything fails: the error is short and never contains a key or a provider body.
const failing = async () => new Response('upstream said ' + keys.OPENROUTER_API_KEY, {status: 500});
const err = await plan('x', cart, [], failing, {OPENROUTER_API_KEY: keys.OPENROUTER_API_KEY, OPENROUTER_MODEL: 'z:free'})
                .catch(e => e);
assert.match(err.message, /HTTP 500/);
assert(!err.message.includes('SECRET'));
// Disallowed tools and extra fields are rejected and fall through as well.
const evil = await plan('x', cart, [], async () => good({action: 'add', confirmation_id: 'abc'}),
                        {OPENROUTER_API_KEY: 'k', OPENROUTER_MODEL: 'e:free'}).catch(e => e);
assert(evil instanceof Error);
// Plain HTTP endpoints are refused.
assert(await plan('x', cart, [], good, {LLM_API_KEY: 'k', LLM_MODEL: 'm', LLM_ENDPOINT: 'http://x.invalid/'})
           .catch(e => e) instanceof Error);
clearInterval(keepAlive);
console.log('Passed provider order, hedging, 429/timeout/bad-output fall-through, cooldown, Gemini tool_choice and key secrecy');
