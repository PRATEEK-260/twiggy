// Live check of messy follow-ups in wordings the rules do not know. Each case is judged from
// the cart and the dishes shown, not from the wording. Needs a provider key; not in npm test.
//   node --env-file=.env chats-eval.js [jobs=3] [only=1,2]      never prints keys
import {spawn} from 'node:child_process';
import {once} from 'node:events';

const arg = k => process.argv.find(a => a.startsWith(k + '='))?.slice(k.length + 1);
const L = 'best food near me', N = 'good nonveg food', S = 'suggest something spicy';
const is = (c, i, q = 1) => c.cart.length === 1 && c.cart[0].id === c.shown[i]?.id && c.cart[0].quantity === q;
const nonveg = c => c.cards.length > 0 && c.cards.every(d => d.diet === 'nonveg');
// [setup messages, messy message, check]
const cases = [
  [[L], 'hmm the third looks tasty, lets do that', c => is(c, 2)],
  [[L], 'number two sounds good yaar', c => is(c, 1)],
  [[L], 'uske neeche wala jo last mein hai woh de do', c => is(c, 4)],
  [[L], 'gimme a couple plates of the first', c => is(c, 0, 2)],
  [[L], 'ill go for the one that comes quickest', c => is(c, c.shown.indexOf([...c.shown].sort((a, b) => a.eta - b.eta)[0]))],
  [[L], 'which of these is easiest on my wallet? add that', c => is(c, c.shown.indexOf([...c.shown].sort((a, b) => a.price - b.price)[0]))],
  [[N], 'bit too costly for me bhai', c => c.cards[0]?.price < c.shown[0].price && nonveg(c)],
  [[N], 'this will burn my tongue, tone it down', c => c.cards[0]?.spice < c.shown[0].spice],
  [[N], 'i want more kick than this', c => c.cards[0]?.spice > c.shown[0].spice],
  [[N], 'dont like that place, try some other joint', c => c.cards[0] && c.cards[0].restaurant_id !== c.shown[0].restaurant_id],
  [[N], 'bore ho gaya chicken se, kuch aur dikhao', c => c.cards.length > 0 && !c.cards.some(d => /chicken/i.test(d.name))],
  [[N], 'too slow, im starving', c => c.cards[0]?.eta < c.shown[0].eta],
  [[S], 'yeah that works for me, pop it in', c => is(c, 0)],
  [[S], 'done, chalo wahi mangwa lo do plate', c => is(c, 0, 2)],
  [[S, 'add it'], 'my friend is joining so double up', c => c.cart[0]?.quantity === 2],
  [[S, 'add it'], 'nah forget it, take that out', c => c.cart.length === 0],
  [[S, 'add it', 'make it three'], 'one less please', c => c.cart[0]?.quantity === 2],
  [[S], 'put that in and make it three plates', c => is(c, 0, 3)],
  [[L], 'what was the first thing i asked you?', c => /best food near me/i.test(c.text)],
  [[S], 'how hot is that exactly, will i survive?', c => /spice/i.test(c.text) && c.cart.length === 0],
  [[L], 'im craving something with prawns', c => c.cart.every(d => !/idli|dabeli/i.test(d.name)) && /prawn/i.test(c.text)],
  [[], 'yaar bahut bhook lagi hai kuch meat wala dikhao', c => nonveg(c)],
  [[], 'whats good for a hangover, greasy and cheap', c => c.cart.length === 0 && /\?|Try/.test(c.text)],
  [[S, 'add it'], 'looks perfect, thanks', c => !c.order && c.cart.length === 1]
];
const server = spawn(process.execPath, ['server.js'], {env: {...process.env, PORT: 0, DB: ':memory:'}, stdio: ['ignore', 'pipe', 'inherit']});
const url = 'http://127.0.0.1:' + String((await once(server.stdout, 'data'))[0]).trim().split(' ').pop() + '/api/';
async function post(path, auth, body) {
  const r = await fetch(url + path, {method: 'POST', headers: {Authorization: 'Bearer ' + auth, 'Content-Type': 'application/json'}, body: JSON.stringify(body)});
  if (path !== 'chat') return r.json();
  const ev = (await r.text()).trim().split('\n').map(JSON.parse);
  return {text: ev.map(e => e.token || '').join(''), cards: ev.findLast(e => e.suggestions)?.suggestions || [], order: ev.find(e => e.order),
          planner: ev.find(e => e.planner), busy: ev.some(e => e.notice)};
}
const rows = [], queue = cases.map((c, i) => [i + 1, ...c]).filter(([n]) => !arg('only') || arg('only').split(',').includes(String(n)));
await Promise.all(Array.from({length: Number(arg('jobs') || 3)}, async () => {
  for (let next; (next = queue.shift());) {
    const [n, setup, message, check] = next;
    const {token} = await post('eval/token', '', {city: 'Bengaluru', diet: 'nonveg', allergens: [], budget: 500});
    let shown = [];
    for (const m of setup) shown = (await post('chat', token, {message: m})).cards.concat(shown).slice(0, 5);
    const t = Date.now(), r = await post('chat', token, {message});
    const cart = (await post('view_cart', token, {})).items;
    let ok = false;
    try { ok = !!check({...r, cart, shown}); } catch {}
    rows.push({n, ok, busy: r.busy, s: (Date.now() - t) / 1000});
    console.log(String(n).padStart(2), ok ? 'PASS' : r.busy ? 'BUSY' : 'FAIL', rows.at(-1).s.toFixed(1) + 's', message, '|', r.planner?.planner || '-', ok ? '' : '| ' + r.text.replace(/\n/g, ' / ').slice(0, 170));
  }
}));
server.kill();
const answered = rows.filter(r => !r.busy);
console.log({cases: rows.length, pass: rows.filter(r => r.ok).length, busy: rows.length - answered.length,
             passWhenAnswered: answered.filter(r => r.ok).length + '/' + answered.length,
             medianSeconds: answered.map(r => r.s).sort((a, b) => a - b)[answered.length >> 1]});
