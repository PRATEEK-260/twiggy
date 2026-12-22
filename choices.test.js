// "Which one would you like?" -> "3" was not understood (22 Dec). Replies to Genie's own list
// or question must work in the ways people type them. Supplied catalogue, no model.
import assert from 'node:assert/strict';

for (const k of ['LLM_API_KEY', 'GROQ_API_KEY', 'GEMINI_API_KEY', 'OPENROUTER_API_KEY', 'TWIGGY_FIXTURES', 'CATALOG'])
  delete process.env[k];
await import('./harness.js');
const http = globalThis.fetch;
async function post(path, auth, body) {
  const r = await http('http://localhost:3000/api/' + path, {
    method: 'POST', headers: {Authorization: 'Bearer ' + auth, 'Content-Type': 'application/json'}, body: JSON.stringify(body)
  });
  if (path !== 'chat') return r.json();
  const events = (await r.text()).trim().split('\n').map(JSON.parse);
  return {text: events.map(e => e.token || '').join(''), cards: events.find(e => e.suggestions)?.suggestions || []};
}
const user = async (p = {}) =>
    (await post('eval/token', '', {city: 'Bengaluru', diet: 'nonveg', allergens: [], budget: 500, ...p})).token;
const chat = (auth, message) => post('chat', auth, {message});
const cart = async auth => (await post('view_cart', auth, {})).items;

const listed = async () => {
  const auth = await user(), {cards, text} = await chat(auth, 'best food near me');
  assert.equal(cards.length, 5);
  assert.match(text, /Which one would you like\?/);
  return {auth, cards};
};
// 1. Picking by position adds exactly that dish and asks for approval.
for (const [say, i] of [['3', 2], ['#3', 2], ['3.', 2], ['no 3', 2], ['number 4', 3], ['option 5', 4], ['4th', 3], ['the fifth one', 4],
                        ['3 please', 2], ['add 4', 3], ['order number 2', 1], ['i want the 3rd one', 2], ['last one', 4], ['dusra wala', 1],
                        ['3 wala', 2], ['teesra', 2], ['ok 1', 0], ['give me the second one', 1]]) {
  const {auth, cards} = await listed();
  const r = await chat(auth, say);
  assert.deepEqual((await cart(auth)).map(d => [d.id, d.quantity]), [[cards[i].id, 1]], say + ': ' + r.text);
  assert.match(r.text, /Say yes/, say);
}
// 2. By name, or a word only one of them has.
{
  const {auth, cards} = await listed();
  const name = cards[3].name.replace(/ \(.*\)$/, '');
  await chat(auth, name);
  assert.equal((await cart(auth))[0]?.id, cards[3].id, name);
}
{
  const auth = await user(), {cards} = await chat(auth, 'show me chicken options');
  const only = cards.flatMap((c, i) => c.name.toLowerCase().replace(/[()]/g, '').split(' ').map(w => [w, i]))
                   .find(([w]) => w.length > 4 && cards.filter(c => c.name.toLowerCase().includes(w)).length === 1);
  await chat(auth, 'the ' + only[0] + ' one');
  assert.equal((await cart(auth))[0]?.id, cards[only[1]].id, only[0]);
}
// 3. Superlatives choose within the list.
for (const [say, key] of [['the cheapest one', d => d.price], ['fastest one', d => d.eta]]) {
  const {auth, cards} = await listed();
  await chat(auth, say);
  const got = (await cart(auth))[0];
  assert(got && cards.some(c => c.id === got.id), say);
  assert.equal(key(got), Math.min(...cards.map(key)), say);
}
// 4. A number that is not on the list asks again and adds nothing.
{
  const {auth} = await listed();
  const r = await chat(auth, '9');
  assert.match(r.text, /1 to 5/);
  assert.equal((await cart(auth)).length, 0);
  await chat(auth, '2');
  assert.equal((await cart(auth)).length, 1, 'the list is still there after a wrong number');
}
// 5. Asking about one keeps the list; then "add it" means that dish.
{
  const {auth, cards} = await listed();
  const r = await chat(auth, 'tell me about number 4');
  assert(r.text.startsWith(cards[3].name), r.text);
  await chat(auth, 'add it');
  assert.equal((await cart(auth))[0]?.id, cards[3].id);
}
// 6. "How many servings?" -> "2" is a quantity, not the second dish.
{
  const auth = await user();
  await chat(auth, 'suggest something spicy');
  assert.match((await chat(auth, 'change quantity')).text, /How many/);
  await chat(auth, '2');
  assert.equal((await cart(auth))[0]?.quantity, 2);
  assert.match((await chat(auth, 'change quantity')).text, /How many/);
  await chat(auth, 'three');
  assert.equal((await cart(auth))[0]?.quantity, 3);
}
// 7. New limits are never swallowed by a pick, and a number without a list is not a dish.
{
  const {auth} = await listed();
  await chat(auth, 'something under 3');
  assert.equal((await cart(auth)).length, 0);
  assert.equal((await chat(await user(), '3')).cards.length, 0);
}
// 8. "best" breaks rating ties by the restaurant's rating, not the lowest price.
{
  const {cards} = await listed();
  for (let i = 1; i < cards.length; i++)
    assert(cards[i - 1].dish_rating > cards[i].dish_rating ||
           cards[i - 1].dish_rating === cards[i].dish_rating && cards[i - 1].rating >= cards[i].rating);
}
console.log('Passed picks by number, ordinal, name, superlative and Hinglish, wrong numbers, quantities and best ties');
