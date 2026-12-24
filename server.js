import {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js';
import {StreamableHTTPServerTransport} from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import express from 'express';
import {createHash, randomUUID, scrypt, timingSafeEqual} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {promisify} from 'node:util';
import {z} from 'zod';

import {contest, items} from './catalog.js';
import {check, cityOf, instructions, profile, run, specs} from './commerce.js';
import {current} from './context.js';
import {chat} from './genie.js';
import {groups} from './groups.js';
import {partOfDay, pickFor, skyIn, titleFor} from './moment.js';
import {providers} from './planner.js';

const db = new DatabaseSync(process.env.DB || 'twiggy.sqlite');
db.exec(
    'CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,email TEXT UNIQUE,password BLOB,state TEXT);CREATE TABLE IF NOT EXISTS sessions(hash TEXT PRIMARY KEY,uid TEXT,expires INTEGER)');
// 'login' sessions are the person; 'assistant' ones are Connect keys, which only reach /mcp.
if (!db.prepare('PRAGMA table_info(sessions)').all().some(c => c.name === 'kind'))
  // Older rows cannot be told apart, so everyone signs in once more. The default is the kind with the least access.
  db.exec("BEGIN; DELETE FROM sessions; ALTER TABLE sessions ADD COLUMN kind TEXT NOT NULL DEFAULT 'assistant'; COMMIT");
const sql = s => db.prepare(s);
const digest = t => createHash('sha256').update(t).digest('hex');
const app = express();
app.use(express.json({limit: '16kb'}), express.static('public'));
app.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  if (req.headers.origin &&
      !['http://' + req.headers.host, 'https://' + req.headers.host, process.env.ALLOWED_ORIGIN]
           .includes(req.headers.origin))
    return res.sendStatus(403);
  next();
});
// Unauthenticated liveness check for the host and the keep-awake ping.
app.get('/health', (req, res) => res.json({ok: true}));
// The supplied intents leave out the budget. Only test users get defaults: on a real profile a
// missing allergy list is an error, never "no allergies".
const testProfile = b => ({...b, budget: b?.budget ?? 500, allergens: b?.allergens ?? []});
app.post(['/api/eval/token', '/api/signup', '/api/login'], async (req, res) => {
  const evalMode = req.path.endsWith('token');
  const email = evalMode ? null : z.email().parse(req.body.email).toLowerCase();
  const password = evalMode ? null : z.string().min(10).max(256).parse(req.body.password);
  let id = randomUUID();
  if (req.path.endsWith('login')) {
    const row = sql('SELECT id,password FROM users WHERE email=?').get(email);
    const key = await promisify(scrypt)(password, row?.id || id, 64);
    check(row && timingSafeEqual(key, row.password), 'Invalid credentials');
    id = row.id;
  } else {
    const state = {
      profile: profile.parse(evalMode ? testProfile(req.body) : req.body.profile),
      cart: [],
      orders: []
    };
    const hash = evalMode ? null : await promisify(scrypt)(password, id, 64);
    check(
        sql('INSERT OR IGNORE INTO users VALUES(?,?,?,?)')
            .run(id, email, hash, JSON.stringify(state))
            .changes,
        'Account already exists');
  }
  const token = randomUUID() + randomUUID();
  sql("INSERT INTO sessions(hash,uid,expires,kind) VALUES(?,?,?,'login')").run(digest(token), id, Date.now() + 86400000);
  res.json({token});
});
const connected = new Set();  // Only for the "assistant is connected" line on the page.
app.use((req, res, next) => {
  const auth = req.headers.authorization || '';
  const session = auth.startsWith('Bearer ') &&
      sql('SELECT uid,kind FROM sessions WHERE hash=? AND expires>?')
          .get(digest(auth.slice(7)), Date.now());
  if (!session) return res.status(401).json({error: 'Bearer token required'});
  req.uid = session.uid;
  if (session.kind !== 'login') {
    // An assistant can order, but cannot change the profile, make keys or read the account.
    if (req.path !== '/mcp') return res.status(403).json({error: 'This key only works at /mcp'});
    connected.add(req.uid);
  }
  next();
});
// A key lets the user's own assistant (Claude, Cursor...) work on this account's table for a day.
// One at a time: a new key turns the old one off.
const dropKeys = uid => {
  sql("DELETE FROM sessions WHERE uid=? AND kind='assistant'").run(uid);
  connected.delete(uid);
};
app.post('/api/key', (req, res) => {
  const key = randomUUID() + randomUUID();
  db.exec('BEGIN IMMEDIATE');
  try {
    dropKeys(req.uid);
    sql("INSERT INTO sessions(hash,uid,expires,kind) VALUES(?,?,?,'assistant')").run(digest(key), req.uid, Date.now() + 86400000);
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  res.json({key});
});
app.get('/api/key', (req, res) => res.json({used: connected.has(req.uid)}));
app.delete('/api/key', (req, res) => {
  dropKeys(req.uid);
  res.json({ok: true});
});
function state(id, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const u = JSON.parse(sql('SELECT state FROM users WHERE id=?').get(id).state);
    if (contest && !u.contestV1) {
      // Archive legacy carts without mapping their IDs to unrelated contest dishes.
      if (u.cart.some(line => /^d[0-9]+$/.test(line.id))) {
        u.legacyCart = u.cart;
        u.cart = [];
      }
      u.pending = u.preview = u.alternative = u.suggestion = u.group = null;
      u.filters = {};
      u.history = [];
      u.contestV1 = true;
    }
    const result = fn(u);
    sql('UPDATE users SET state=? WHERE id=?').run(JSON.stringify(u), id);
    db.exec('COMMIT');
    return result;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}
function execute(req, name, args) {
  return state(req.uid, u => specs[name][2].parse(run(u, name, args)));
}
groups(
    app, state,
    hash => sql('SELECT id FROM users WHERE json_extract(state,\'$.group.hash\')=?').get(hash)?.id,
    digest);
app.get('/api/picks', async (req, res) => {
  const part = partOfDay(), sky = contest ? await skyIn(cityOf(state(req.uid, u => u.profile.city))) : null;
  res.json(state(req.uid, u => {
    const cart = run(u, 'view_cart', {});
    const candidates =
        run(u, 'search_restaurants', {
          max_price: Math.max(0, u.profile.budget - cart.total),
          limit: 120
        }).restaurants.filter(r => !cart.items.length || r.id === cart.items[0].restaurant_id);
    const dishes =
        candidates.flatMap(r => r.matches.map(d => ({
                         ...d,
                         restaurant: r.name,
                         rating: r.rating,
                         ...(r.description_flagged ? {flagged: true} : {})
                       })));
    // The fourth is the idea shown on the empty table.
    const [a, b, c, idea] = pickFor(dishes, part, sky, 4);
    return {
      picks: [a, b, c].filter(Boolean),
      idea,
      title: titleFor(part, sky),
      weather: !!sky,
      model: providers().length > 0,
      group: !!(u.group?.expires > Date.now())
    };
  }));
});
// Every open restaurant with the dishes this profile can eat, one size per dish (the cheapest).
app.get('/api/browse', (req, res) => res.json(state(req.uid, u => ({
  restaurants: run(u, 'search_restaurants', {limit: 120}).restaurants.map(({matches, ...r}) => {
    const dishes = new Map();
    for (const d of run(u, 'get_menu', {restaurant_id: r.id}).menu) {
      const name = d.name.replace(/ \(.*\)$/, '');
      if (!dishes.has(name) || d.price < dishes.get(name).price) dishes.set(name, d);
    }
    return {...r, dishes: [...dishes.values()].sort((a, b) => b.rating - a.rating)};
  }).filter(r => r.dishes.length)
}))));
app.get('/api/context', (req, res) => res.json(state(req.uid, u => {
  const ctx = current(u);
  if (!ctx) return {};
  const suggestions = ctx.ids.map(id => {
    const item = items.get(id);
    if (!item) return null;
    const r = item.r;
    const d = run(u, 'get_menu', {...u.filters, max_price: u.filters?.max_price ?? 1e6, restaurant_id: r.id}).menu.find(d => d.id === id);
    return d ? {...d, restaurant: r.name, rating: r.rating, ...(r.description_flagged ? {flagged: true} : {})} : null;
  });
  if (suggestions.some(d => !d)) {
    u.suggestion = null;
    return {}
  }
  return {suggestions, focus: suggestions[ctx.focus]?.name ?? null};
})));
app.get('/api/profile', (req, res) => res.json(state(req.uid, u => u.profile)));
app.put('/api/profile', (req, res) => res.json(state(req.uid, u => {
  u.cart = [];
  u.group = null;
  u.history = [];
  u.suggestion = u.alternative = u.pending = u.preview = u.asked = u.kind = null;
  u.avoid = u.talk = [];
  u.seen = [];
  u.filters = {};
  return u.profile = profile.parse(req.body);
})));
for (const name of Object.keys(specs))
  app.post('/api/' + name, (req, res) => res.json(execute(req, name, req.body)));
app.post('/mcp', async (req, res) => {
  const server = new McpServer({name: 'twiggy', version: '1.0.0'}, {instructions});
  for (const [name, [description, inputSchema, out]] of Object.entries(specs)) {
    server.registerTool(
        name, {description, inputSchema: z.strictObject(inputSchema), outputSchema: out},
        async (args) => {
          const data = execute(req, name, args);
          return {structuredContent: data, content: [{type: 'text', text: JSON.stringify(data)}]};
        });
  }
  const transport =
      new StreamableHTTPServerTransport({sessionIdGenerator: undefined, enableJsonResponse: true});
  res.on('close', () => server.close());
  await server.connect(transport);
  await transport.handleRequest(req, res, req.body);
});
app.all('/mcp', (req, res) => res.sendStatus(405));
const busy = new Set();
app.post('/api/chat', async (req, res) => {
  const message = z.string().trim().min(1).max(500).parse(req.body.message);
  check(!busy.has(req.uid), 'Wait for the previous turn');
  busy.add(req.uid);
  res.type('application/x-ndjson');
  const send = data => res.write(JSON.stringify(data) + '\n');
  try {
    const answer = await chat(
        message, req.headers.authorization, req.socket.localPort, fn => state(req.uid, fn), send);
    for (const token of answer.match(/\S+\s*/g) || []) {
      send({token});
      await new Promise(r => setTimeout(r, 8));
    }
  } catch (e) {
    send({token: e.message});
  } finally {
    busy.delete(req.uid);
    res.end();
  }
});
app.get('/api/events', (req, res) => {
  res.type('text/event-stream');
  res.flushHeaders();
  let last = '';
  const timer = setInterval(() => {
    try {
      const o = execute(req, 'track_order', {});
      if (o.status !== last) res.write('data: ' + JSON.stringify(o) + '\n\n');
      last = o.status;
      if (['CANCELLED', 'DELIVERED'].includes(last)) res.end();
    } catch {
      res.end();
    }
  }, 1000);
  res.on('close', () => clearInterval(timer));
});
app.use(
    (e, req, res, next) => res.status(400).json(
        {error: e instanceof z.ZodError ? 'Check the submitted fields' : e.message}));
export {app};
if (process.env.IN_PROCESS !== '1') {
  const listener = app.listen(Number(process.env.PORT ?? 3000), error => {
    if (error) {
      console.error('Cannot start Twiggy:', error.message);
      process.exitCode = 1;
      return
    }
    console.log('Twiggy listening', listener.address().port)
  });
  // Render's free plan sleeps after 15 minutes without a request from outside, and GitHub's
  // scheduled ping can run hours late. Render sets this URL; locally there is nothing to ping.
  const self = process.env.RENDER_EXTERNAL_URL;
  if (self)
    setInterval(() => fetch(self + '/health', {signal: AbortSignal.timeout(30000)}).catch(() => {}),
                Number(process.env.PING_MS) || 600000).unref();
}
