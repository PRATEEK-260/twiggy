// Smoke test of a deployed Twiggy: /health, auth, and a full MCP order with its guardrails.
//   node live-check.js https://<app>.onrender.com
import assert from 'node:assert/strict';

import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const url = process.argv[2]?.replace(/\/$/, '');
assert(url, 'Pass the deployed URL');
const post = (path, body, headers = {}) => fetch(url + path, {
  method: 'POST', signal: AbortSignal.timeout(60000),
  headers: {'Content-Type': 'application/json', ...headers}, body: JSON.stringify(body)
});
const t0 = Date.now();
const health = await fetch(url + '/health', {signal: AbortSignal.timeout(90000)});
assert.deepEqual(await health.json(), {ok: true});
console.log('ok /health', Date.now() - t0, 'ms');
assert.equal((await post('/mcp', {})).status, 401);
console.log('ok /mcp refuses a missing token');

const {token} = await (await post('/api/eval/token',
                                  {diet: 'veg', allergens: ['peanuts'], city: 'Bengaluru', budget: 500})).json();
const client = new Client({name: 'live-check', version: '1.0.0'});
await client.connect(new StreamableHTTPClientTransport(
    new URL(url + '/mcp'), {requestInit: {headers: {Authorization: 'Bearer ' + token}}}));
const call = async (name, args = {}) => {
  const r = await client.callTool({name, arguments: args});
  return {error: r.isError, data: r.structuredContent, text: r.content?.[0]?.text || ''};
};
const names = (await client.listTools()).tools.map(t => t.name);
assert.equal(names.length, 8);
console.log('ok 8 tools:', names.join(', '));

const found = await call('search_restaurants', {max_price: 299, limit: 5});
const dishes = found.data.restaurants.flatMap(r => r.matches);
assert(dishes.length && dishes.every(d => d.price <= 299 && !d.allergens.includes('peanut') &&
                                         ['veg', 'jain', 'vegan'].includes(d.diet)));
console.log('ok search:', dishes.length, 'safe dishes under 300');
const {readData} = await import('./dataset.js');
const open = new Map(readData('restaurants').map(r => [r.id, r]));
const peanut = readData('dishes').find(d => d.allergens.includes('peanut') && d.veg_type === 'veg' &&
    open.get(d.restaurant_id).city === 'Bengaluru' && open.get(d.restaurant_id).is_open);
assert((await call('add_to_cart', {dish_id: peanut.id, quantity: 1})).error);
console.log('ok blocked a peanut dish:', peanut.name);

assert(!(await call('add_to_cart', {dish_id: dishes[0].id, quantity: 1})).error);
assert((await call('place_order', {confirmation_id: 'made-up'})).error);
console.log('ok refused a made-up confirmation id');
const preview = await call('preview_order');
assert(preview.data.confirmation_id);
const placed = await call('place_order', {confirmation_id: preview.data.confirmation_id});
assert(placed.data?.order_id, placed.text);
console.log('ok simulated order placed:', dishes[0].name, preview.data.total);
assert(!(await call('cancel_order', {order_id: placed.data.order_id})).error);
console.log('ok cancelled');
await client.close();
console.log('ALL PASSED', Date.now() - t0, 'ms');
