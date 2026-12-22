// The Connect page's key: same table, one at a time, can be turned off, and only its own account can do so.
import assert from 'node:assert/strict';

import './harness.js';
import {connect} from './genie.js';

const api = 'http://localhost:3000/api/';
const call = (path, token, body, method = 'POST') => fetch(api + path, {
  method, headers: {'Content-Type': 'application/json', Authorization: 'Bearer ' + token}, body: JSON.stringify(body)
});
const user = async () => (await (await call('eval/token', '', {diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 500})).json()).token;
const used = async token => (await (await call('key', token, undefined, 'GET')).json()).used;

assert.equal((await call('key', 'nonsense', {})).status, 401);
const owner = await user(), stranger = await user();
const {key} = await (await call('key', owner, {})).json();
assert(key.length > 60);
assert.equal(await used(owner), false);
await (await connect(3000, 'Bearer ' + owner)).close();
assert.equal(await used(owner), false, 'Genie’s own calls are not the assistant');

const client = await connect(3000, 'Bearer ' + key);
assert.equal(await used(owner), true);
const run = async (name, args = {}) => (await client.callTool({name, arguments: args}));
const found = (await run('search_restaurants', {max_price: 300})).structuredContent.restaurants.flatMap(r => r.matches);
await run('add_to_cart', {dish_id: found[0].id});
const cart = await (await call('view_cart', owner, {})).json();
assert.equal(cart.items[0].id, found[0].id, 'the assistant’s pick is on the owner’s table');
assert.equal((await (await call('view_cart', stranger, {})).json()).items.length, 0);
const peanut = await run('add_to_cart', {dish_id: 'nope'});
assert(peanut.isError);
await client.close();

// Another account cannot turn it off; a new key replaces the old one; turning it off works at once.
await call('key', stranger, {key}, 'DELETE');
assert.equal((await call('view_cart', key, {})).status, 200);
const {key: second} = await (await call('key', owner, {})).json();
assert.equal((await call('view_cart', key, {})).status, 401, 'old key is off');
assert.equal((await call('view_cart', second, {})).status, 200);
await call('key', owner, {key: second}, 'DELETE');
assert.equal((await call('view_cart', second, {})).status, 401);
assert.equal((await call('view_cart', owner, {})).status, 200, 'the owner stays signed in');
console.log('Passed assistant key: shared table, one at a time, turned off by its owner only');
