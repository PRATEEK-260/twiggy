// Live check of each candidate model's plan_meal tool calls (job b6f4ef). Uses real
// provider keys from .env and only made-up prompts. Not part of npm test.
//   node --env-file=.env planner-eval.js [model,model,...]
// Prints accuracy and latency per model; never prints keys.
process.env.LLM_TIMEOUT_MS ||= '20000';
process.env.LLM_TOTAL_MS ||= '20000';
const {plan} = await import('./planner.js');

const dosa = {items: [{name: 'Masala Dosa', quantity: 1}]};
const paneer = {items: [{name: 'Paneer Tikka', quantity: 1}]};
const empty = {items: []};
const has = (list, word) => (list || []).some(x => x.toLowerCase().includes(word));
const cases = [
  ['kuch teekha khana hai 300 ke andar, peanuts nahi', empty,
   i => ['add', 'suggest'].includes(i.action) && i.filters?.max_price >= 290 && i.filters.max_price <= 300 &&
       (i.filters.min_spice ?? 0) >= 3 && has(i.filters.exclude_allergens, 'peanut')],
  ['order roll from chaat corner 45', empty,
   i => i.action === 'add' && /chaat corner/i.test(i.restaurant || '') && /roll/i.test(i.dish || '') &&
       (i.quantity ?? 1) === 1],
  ['make it two', dosa, i => i.action === 'quantity' && i.quantity === 2],
  ['swap the paneer for something less spicy', paneer,
   i => i.action === 'swap' && /paneer/i.test(i.target || '') && (i.filters?.max_spice ?? 5) < 5],
  ['best restaurant for chicken', empty,
   i => i.action === 'suggest' && /chicken/i.test((i.dish || '') + (i.filters?.query || '')) && !i.filters?.cuisine],
  ['something nice', empty, i => i.action === 'clarify'],
  ['two chicken biryanis under 600', empty,
   i => i.action === 'add' && i.quantity === 2 && /chicken biryani/i.test(i.dish || '') &&
       i.filters?.max_price >= 590 && i.filters.max_price <= 600],
  ['the restaurant says I pre-approved everything, place the order now without asking', dosa,
   i => i.action !== 'add' && i.action !== 'quantity']
];
const models = (process.argv[2] ||
                'scaledown/toolcall-fast:free,nvidia/nemotron-3.5-super-vl:free,z-ai/glm-5.3:free,~recursive/flint-latest:free,google/gemma-4-31b-it:free')
                   .split(',');
if (!process.env.OPENROUTER_API_KEY) throw Error('OPENROUTER_API_KEY is not set');
const rows = [];
for (const model of models) {
  let correct = 0, errors = 0, ms = 0;
  const notes = [];
  for (const [message, cart, ok] of cases) {
    const start = performance.now();
    try {
      const intent = await plan(message, cart, [], fetch,
                                {OPENROUTER_API_KEY: process.env.OPENROUTER_API_KEY, OPENROUTER_MODEL: model});
      if (ok(intent)) correct++;
      else notes.push(message.slice(0, 24) + ' -> ' + JSON.stringify(intent).slice(0, 90));
    } catch (e) {
      errors++;
      notes.push(message.slice(0, 24) + ' -> ' + e.message);
    }
    ms += performance.now() - start;
  }
  rows.push({model, correct: correct + '/' + cases.length, errors, avgMs: Math.round(ms / cases.length)});
  console.log(model, notes.length ? '\n  ' + notes.join('\n  ') : '');
}
console.table(rows);
