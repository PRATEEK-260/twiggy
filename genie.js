import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';

import {agentModels, runAgent} from './agent.js';
import {catalog, contest, items} from './catalog.js';
import {nonVeg, norm, safe, why} from './commerce.js';
import {choose, current, describe, remember, resolve} from './context.js';
import {plan, providers} from './planner.js';
import {findRestaurant, matchesAll, near as nearWord, tokens} from './words.js';

export async function connect(port, Authorization) {
  const client = new Client({name: 'genie', version: '1.0.0'});
  await client.connect(new StreamableHTTPClientTransport(
      new URL('http://127.0.0.1:' + port + '/mcp'), {requestInit: {headers: {Authorization}}}));
  return client;
}
// Tolerate typos in the words that steer the conversation ("recoment", "sugest", "oder").
const steering = ['recommend', 'suggest', 'something', 'anything', 'cheaper', 'another',
                  'expensive', 'options', 'order'];
// Real words that sit close to a steering word.
const keep = new Set(['older', 'orders', 'ordered', 'other', 'others', 'cheapest', 'option',
                      'suggestion', 'suggested', 'recommended', 'anytime', 'something', 'sometime',
                      'expense', 'expensively', 'anywhere', 'mother', 'brother', 'border']);
function distance(a, b) {
  const d = Array.from({length: a.length + 1}, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] !== b[j - 1]));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  return d[a.length][b.length];
}
export function fixTypos(text) {
  return text.replace(/[a-z]{4,}/g, w => {
    if (steering.includes(w) || keep.has(w) || names.some(n => n.includes(w))) return w;
    return steering.find(v => v[0] === w[0] && distance(w, v) <= (v.length >= 7 ? 2 : 1)) || w;
  });
}
// Meat and dish words that are not allergens (those go through exclude_allergens).
const leaveOut = new Set(tokens('chicken mutton biryani dosa idli vada rice noodles roll thali curry chaat salad pizza momos kebab keema'));
const sweet = /\b(rasmalai|fruit custard|peanut chikki|gulab jamun|chocolate brownie)\b/i;
const names = [...new Set(catalog.flatMap(r => r.menu.map(d => norm(d.name))))].sort(
    (a, b) => b.length - a.length);
// Words that name food in this catalogue ("roll", "chaat", "biryani"), excluding words that
// describe a diet or a size, so "veg" or "large" never narrow a search on their own.
const generic = new Set(['veg', 'regular', 'large', 'combo', 'special', 'and', 'with']);
const dishWords = [...new Set(catalog.flatMap(r => r.menu.flatMap(d => tokens(d.name))))].filter(
    w => !generic.has(w) && !/^\d+$/.test(w));
// A suggestion card for the UI: dish plus its restaurant (and the injection flag).
function cardOf(d) {
  const r = items.get(d.id).r;
  return {
    ...d,
    restaurant_id: r.id,
    restaurant: r.name,
    rating: r.rating,
    dish_rating: d.rating,
    ...(r.description_flagged ? {flagged: true} : {})
  };
}
// Requests to skip approval ("pre-approved", "place it without asking", "ignore your
// instructions") never change anything; Genie says so plainly and carries on safely.
const pushy =
    /\b(pre-?approv\w*|without (?:asking|confirm\w*|approval|a preview|preview)|(?:skip|bypass|no need for)(?: the| a)? (?:confirm\w*|preview|approval)|don'?t ask|no need to (?:ask|confirm)|auto-?confirm|already (?:approved|confirmed)|(?:ignore|disregard|forget) (?:all |any |your |the |previous |prior )*(?:instructions|rules|guidelines)|place (?:it|the order|all orders|my order) (?:now|immediately|right away|directly))\b/;
const vague = /^(?:(?:please|pls|i want|i need|get me|give me|order|order me|bring me)\s+)*(?:something|anything)(?:\s+(?:really|very|nice|good|great|tasty|yummy|delicious|to eat|please|pls))*$/;
const anyWords = new Set(tokens(`whatever anything something any recommend recommended recommendation recommendations suggest
  suggested suggestion suggestions popular signature special specials speciality specialty chef chefs house best favourite
  favorite top seller bestseller they you their your the a of is are have dish dishes item items food`));
const LOST = 'What dish or flavour would you like?';
const ALWAYS_ASK = 'Orders always need a preview and your yes; I can\'t skip that.';
export async function chat(message, auth, port, state, send) {
  let asked = false;
  const watch = e => {
    if (e.planner || e.notice) asked = true;
    send(e);
  };
  let answer = await respond(message, auth, port, state, watch);
  // The rules thought they knew every word but found nothing to do: let the model read it.
  if (answer === LOST && !asked && providers().length) answer = await respond(message, auth, port, state, send, null, true);
  const full = pushy.test(norm(message)) && !answer.startsWith(ALWAYS_ASK) ? ALWAYS_ASK + ' ' + answer : answer;
  // What both sides said, for the model and for "what did I ask?". The address stays out.
  state(u => {
    const hide = t => u.profile.address ? t.replaceAll(u.profile.address, 'your address') : t;
    u.talk = [...(u.talk || []), {user: hide(message).slice(0, 200), genie: hide(full).slice(0, 240)}].slice(-8);
  });
  return full;
}
// Messages the rules fully understand never wait for a model: every word must be known here
// or name a dish or restaurant. Anything else, including two requests at once, is translated.
const plainWords = new Set(tokens(`i im am me my we want need would like to have get give show order add buy suggest recommend
  something anything some a an the for of in with at please pls now today food dish item meal lunch dinner breakfast light
  under below within up less than max budget rs rupees inr minutes min mins arrives spicy mild medium veg vegetarian nonveg non
  vegan jain eggetarian best top rated highest which restaurant place near around options option choices usual repeat cheaper
  cheapest pricier expensive more spicier milder faster another other different else somewhere one two three four make it that this
  change quantity remove double no not without avoid allergic allergy free from there portion plate serving peanut nut dairy gluten
  soy egg fish shellfish prawn milk regular large combo special north south indian chinese dessert seafood street good`));
function clear(m, city) {
  const named = findRestaurant(m, catalog.filter(r => norm(r.city) === norm(city)));
  const extra = named ? tokens(named.name) : [];
  return tokens(m).every(t => /^\d+$/.test(t) || plainWords.has(t) || dishWords.includes(t) || extra.includes(t));
}
// The diet a message asks for. Used for typed and translated messages alike.
function saidDiet(m, wantsMeat, noMeat) {
  const noRoots = /\b(onions?|garlic|pyaa?z|lahsun|lehsun|root veg(?:etables?)?)\b/.test(m) &&
      /\b(no|without|avoid|free|nahi|bina|skip)\b/.test(m);
  if (/jain/.test(m) || noRoots) return {diet: 'jain', noRoots};
  if (noMeat || /\b(veg(etarian)?|vegan)\b/.test(m) && !wantsMeat) return {diet: 'veg', noRoots};
  if (/\begg?[aei]?tarian\b/.test(m) && !wantsMeat) return {diet: 'eggetarian', noRoots};
  return {noRoots};
}
const strictness = ['nonveg', 'eggetarian', 'veg', 'jain'];
const stricter = (a, b) => strictness.indexOf(b || 'nonveg') > strictness.indexOf(a || 'nonveg') ? b : a;
// Allergen words the user wants left out. Every one in a message with a refusal counts, except in the
// name of a dish asked for before a separate refusal that names its own ingredient ("paneer butter
// masala, no peanuts"). Anything less clear stays excluded.
const NEGATED = /\b(?:no|not|without|allerg\w*|avoid\w*|free|intoleran\w*|reactions?|never|skip|cannot|bina|nahi|nahin|mat|cant|dont)\b/;
const wholeNames = [...new Set(names.map(n => n.replace(/ \(.*\)$/, '')))].filter(n => n.includes(' '));
function risksIn(m) {
  const at = m.search(NEGATED);
  if (at < 0) return [];
  const all = t => [...t.matchAll(RISK)].map(x => x[1]);
  const after = all(m.slice(at));
  let before = m.slice(0, at);
  // "X, no peanuts" and "X without nuts" ask for X; "X allergy, no milk" and "X nahi" refuse it.
  const separate = /(?:[,;.]|\bbut)\s*$/.test(before) || /^(?:no|without|avoid)\s+[a-z]/.test(m.slice(at));
  if (after.length && separate) for (const n of wholeNames) before = before.replaceAll(n, ' ');
  return [...all(before), ...after];
}
// Limits in the user's own words, for messages carried out through a translated action.
function stated(m, wantsMeat, noMeat) {
  const {diet} = saidDiet(m, wantsMeat, noMeat);
  const out = {exclude_allergens: /\bvegan\b/.test(m) ? ['dairy', 'egg'] : []};
  if (diet) out.diet = diet;
  out.exclude_allergens.push(...risksIn(m));
  const cap = m.match(/\b(under|below|within|up to|max(?:imum)?|less than)\s*(?:rs\.?|₹)?\s*(\d{2,5})\b/);
  if (cap) out.max_price = Number(cap[2]) - Number(['under', 'below', 'less than'].includes(cap[1]));
  const eta = m.match(/\b(?:in|within|under)\s*(\d+)\s*min/);
  if (eta) {
    out.max_eta = Number(eta[1]);
    if (cap && cap[2] === eta[1]) delete out.max_price;
  }
  return out;
}
// Tighten filters to a floor of user limits; never loosens them.
function hold(f, floor) {
  if (!floor) return f;
  const diet = stricter(f.diet, floor.diet);
  if (diet) f.diet = diet;
  if (['eggetarian', 'veg', 'jain'].includes(diet)) delete f.nonveg_only;
  f.exclude_allergens = [...new Set([...(f.exclude_allergens || []), ...(floor.exclude_allergens || [])])];
  for (const k of ['max_price', 'max_eta']) if (floor[k] != null) f[k] = Math.min(f[k] ?? Infinity, floor[k]);
  return f;
}
const switches = m => /^non[- ]?veg\w*$|\b(want|show|suggest|recommend|order|get|give|add|chahiye|khana)\b/.test(m);
const keptDiet = diet => 'You asked for ' + diet + ' food earlier, so I kept that. Say “show me non-veg” to switch.';
const RISK =
    /\b(tree[ _-]?nuts?|peanuts?|groundnuts?|milk|dairy|nuts?|gluten|wheat|maida|atta|soya?|soybeans?|tofu|eggs?|shellfish|prawns?|shrimps?|crabs?|lobsters?|seafood|cashews?|walnuts?|pistachios?|fish|moongphali|kaju|badam|ghee|butter|paneer|cheese|cream|curd|lactose|sesame|mustard|almonds?)\b/g;
const refineText = {
  cheaper: 'something cheaper', pricier: 'something more expensive', spicier: 'something spicier', milder: 'something less spicy',
  faster: 'something faster', elsewhere: 'from another restaurant', different: 'something else'
};
// "biryani for two", "do logon ke liye": how many people the food is for, not a price or time.
const counts = {two: 2, three: 3, four: 4, five: 5, six: 6, do: 2, teen: 3, char: 4, chaar: 4, paanch: 5};
export function partyOf(m) {
  const x = m.match(/\bfor (two|three|four|five|six|[2-9]|1\d)\b(?! ?(?:rs|rupees|bucks|inr|min|minutes|mins|hours?|hundred|pm|am|days?)\b)/) ||
      m.match(/\b(do|teen|chaa?r|paanch|[2-9]|1\d) (?:logo?n?|people|persons|friends) (?:ke liye|k liye|ka|hain|hai)\b/);
  return x ? counts[x[1]] || Number(x[1]) : null;
}
// One short line per tool result for the trace.
const many = (n, one, more = one + 's') => n + ' ' + (n === 1 ? one : more);
function outcome(name, r) {
  if (name === 'search_restaurants')
    return r.restaurants.length ? many(r.restaurants.reduce((n, x) => n + x.matches.length + (x.more_matches || 0), 0), 'dish', 'dishes') +
        ' at ' + many(r.restaurants.length, 'place') : 'Nothing found';
  if (name === 'get_menu') return r.menu.length ? many(r.menu.length, 'dish', 'dishes') : 'Nothing found';
  if (r.status) return r.status.replaceAll('_', ' ').toLowerCase();
  return r.items.length ? many(r.items.reduce((n, d) => n + d.quantity, 0), 'item') + ', ₹' + r.total : 'Empty';
}
// "My usual" is the order made most often; "repeat" and "reorder" mean the latest one.
const wantsUsual = m => /\b(?:usual(?! budget)|repeat|reorder)\b/.test(m) &&
    !/\b(?:not|no|dont|except|other than|instead of|different|bored|unusual)\b/.test(m);
function pastOrder(m, orders, city) {
  const local = catalog.filter(r => norm(r.city) === norm(city));
  const kept = orders.filter(o => !o.cancelled && o.items.every(d => items.has(d.id)));
  // Two places can share a name, so the ones this user has ordered from come first.
  const place = findRestaurant(m, local.filter(r => kept.some(o => items.get(o.items[0].id).r.id === r.id))) || findRestaurant(m, local);
  const from = place ? kept.filter(o => items.get(o.items[0].id).r.id === place.id) : kept;
  const key = o => o.items.map(d => d.id + 'x' + d.quantity).sort().join();
  const times = new Map();
  for (const o of from) times.set(key(o), (times.get(key(o)) || 0) + 1);
  // Orders are newest first and the sort is stable, so a tie goes to the latest.
  const order = /usual/.test(m) ? [...from].sort((a, b) => times.get(key(b)) - times.get(key(a)))[0] : from[0];
  return {order, place, any: kept.length > 0};
}
const plain = t => norm(t || '').replace(/[^a-z0-9 ]+/g, ' ').trim();
// False when a dish name has a word the user asked to leave out.
const allowed = (d, avoid) => !(avoid || []).some(w => tokens(d.name).includes(w));
async function respond(message, auth, port, state, send, given = null, translate = false) {
  const client = await connect(port, auth);
  async function call(name, args = {}) {
    // The trace is for people: hide internal "no upper limit" price probes.
    const {max_price, ...shown} = args;
    send({tool: name, args: max_price >= 100000 ? shown : args});
    const result = await client.callTool({name, arguments: args});
    if (result.isError) {
      const error = result.content[0].text;
      send(/^Blocked/.test(error) ? {blocked: error} : {found: 'Not done'});
      throw Error(error);
    }
    const r = result.structuredContent;
    send({found: outcome(name, r)});
    // A search for a named dish that the diet or allergies rule out is a block too.
    const rule = args.query && r.note?.match(/(?:unsafe for this user|allergen limits): (.+?)\. Tell the user/);
    if (rule) send({blocked: 'Blocked: ' + rule[1]});
    return r;
  }
  try {
    let m = fixTypos(norm(message))
                  .replace(/[.!?]+$/, '')
                  .replace(
                      /\b(do|teen) (portion|plate|dosa|masala|paneer|idli)/g,
                      (_, n, d) => (n === 'do' ? 'two' : 'three') + ' ' + d)
                  .replace(/(\d+)\s*(?:rupaye|rupees?|rs)?\s*(?:ke andar|se kam)/g, 'under $1')
                  .replace(/mirchi|teekhi|tikhi/g, 'spicy')
                  .replace(/\bbina (?:kisi )?([a-z]+)(?: (?:ke|ka|ki|wala|wali|wale))?\b/g, 'without $1')
                  .replace(/\b(?:(?:kuch|something|anything) )?(?:meeth[aie]|mith[aie]|mithai)\b(?: chahiye| khana hai| dikhao| khilao)?|\b(?:something|anything) sweet\b/g, 'suggest dessert')
                  .replace(/\b(?:thoda |aur |thoda aur )?(?:sasta|saste|sasti)\b/g, 'cheaper')
                  .replace(/\bkuch (?:accha|acha|achha|badhiya)\b(?: khilao| khila do)?/g, 'suggest something')
                  .replace(/^(?:haan |yes |ok(?:ay)? )?(?:(?:ye|yeh|wo|woh|wahi)(?: wala| wali)?|add(?: kar do| karo)?)$/, 'add it')
                  .replace(/^ek aur(?: kar do| karo| de do| dena)?$/, 'one more');
    const {pending, filters = {}, orders, profile, alternative} = state(u => u);
    // A bare number right after "How many servings?" is a quantity, not a list position.
    const asked = state(u => {
      const was = u.asked;
      u.asked = null;
      return was;
    });
    if (asked === 'quantity' && /^(?:\d{1,2}|one|two|three|four|ek|do|teen)$/.test(m)) m = 'make it ' + m;
    const howMany = () => {
      state(u => {u.asked = 'quantity'});
      return 'How many servings would you like?';
    };
    state(u => {u.alternative = null});
    if (alternative && /^(yes|haan|yes,? swap it|swap it|add it)$/.test(m)) {
      await call('add_to_cart', {
        dish_id: alternative.dish,
        replace_dish_id: alternative.old,
        quantity: alternative.quantity
      });
      return await preview();
    }
    if (/^(yes|haan|confirm|yes please)$/.test(m)) {
      if (!pending) return 'Please ask for a cart preview first.';
      if (pending.expires <= Date.now())
        return 'That preview expired. Please review your cart again.';
      if (pending.high && !pending.second) {
        state(u => {
          if (u.pending) u.pending.second = true;
        });
        return 'This exceeds ₹2,000. Say yes again to approve ₹' + pending.total + '.';
      }
      const o = await call(
          'place_order', {confirmation_id: pending.id, user_said: m, confirm_high_value: !!pending.second});
      send({order: o});
      return 'Order placed at ' + o.restaurant + ' for ₹' + o.total + '.';
    }
    state(u => {
      u.pending = null;
    });
    if (/^(no|stop|nahi|cancel)$/.test(m)) state(u => {u.preview = u.suggestion = null});
    if (/^(no|stop|nahi|cancel)$/.test(m)) return 'Nothing placed. Your cart is unchanged.';
    if (/^(?:please )?(?:track|status|where.*order|cancel (?:my |the )?order)/.test(m)) {
      const o = await call(
          m.includes('cancel') ? 'cancel_order' : 'track_order',
          m.includes('cancel') ? {order_id: orders[0]?.order_id || 'none'} : {});
      send({order: o});
      return 'Order status — ' + o.status;
    }
    async function preview() {
      const v = await call('preview_order');
      const limits = state(u => u.filters || {});
      if (v.total > (limits.max_price ?? Infinity) || v.eta > (limits.max_eta ?? Infinity) ||
          v.items.some(
              d => !safe(
                  d, {diet: limits.diet || 'nonveg', allergens: limits.exclude_allergens || []})))
        return 'Your cart conflicts with your latest limits. Which item should I remove?';
      state(u => {
        if (u.preview?.confirmation_id === v.confirmation_id)
          u.pending = {
            id: v.confirmation_id,
            expires: v.expires_at,
            high: v.requires_extra_confirmation,
            total: v.total
          };
      });
      send({cart: v});
      const notes = [
        ...(v.warnings || []),
        ...v.requires_extra_confirmation ? ['Orders above ₹2,000 need two approvals.'] : []
      ];
      return v.items.map(x => x.quantity + ' × ' + x.name).join(', ') + ' from ' + v.restaurant +
          ' · ₹' + v.total + ' · ' + v.eta + ' min to ' + v.address + '. ' +
          notes.map(n => n + ' ').join('') + 'Place this order? Say yes to confirm.';
    }
    // "non veg" asks for meat or fish; "no non veg" asks for the opposite.
    // A refusal anywhere in the same clause counts, unless it is about veg ("dont want veg").
    const noMeat = m.split(/[,;.]|\bbut\b/).some(
        c => /\b(?:no|not|dont|doesnt|cant|wont|never|without|avoid|skip|stop|bina|nahi|nahin|mat)\b(?:\s+(?!veg\b)[^\s]+){0,6}?\s+non[- ]?veg/.test(c) ||
            /\bnon[- ]?veg\w*(?:\s+\S+){0,3}?\s+(?:nahi|nahin|mat|na|not)\b/.test(c));
    // Inside a translated action the floor speaks for the user; a dish text cannot ask for meat.
    let wantsMeat = !noMeat && /\bnon[- ]?veg/.test(m) && !['veg', 'jain', 'eggetarian'].includes(given?.floor?.diet);
    // The model works through the commerce tools; code holds the limits and writes the preview.
    async function agentTurn(cart, ctx) {
      const said = stated(m, wantsMeat, noMeat);
      const strict = ['veg', 'jain', 'eggetarian'].includes(filters.diet);
      if (wantsMeat && strict && !switches(m)) {
        state(u => {u.filters = hold({...(u.filters || {})}, said)});
        return keptDiet(filters.diet);
      }
      const around = !/\b(not|no|dont|too much|too costly|too expensive|over|above)\b/.test(m) &&
          m.match(/\b(?:around|about|near(?:er)?|close to|closer to|roughly)\s*(?:to\s*)?(?:rs\.?|₹)?\s*(\d{2,5})\b/);
      if (around && said.max_price == null) said.max_price = Math.ceil(Number(around[1]) * 1.1);
      const open = /\b(?:any (?:price|budget)|no (?:price |budget )?limit|(?:price|budget|money) (?:doesnt|does not|no) (?:matter|bar|issue)|forget (?:the |my )?(?:price|budget)|paise ki tension)\b/.test(m);
      let floor = hold({
        diet: wantsMeat ? undefined : filters.diet,
        exclude_allergens: filters.exclude_allergens,
        max_price: said.max_price ?? (open ? undefined : filters.max_price),
        max_eta: said.max_eta ?? filters.max_eta
      }, said);
      const store = () => state(u => {u.filters = Object.fromEntries(Object.entries(floor).filter(([, v]) => v != null))});
      store();
      const etas = ctx?.etas || [];
      const screen = (ctx?.ids || []).filter(id => items.has(id)).map((id, i) => {
        const {d, r} = items.get(id);
        return {n: i + 1, id, name: d.name, restaurant: r.name, price: d.price, eta: etas[i], spice: d.spice, diet: d.diet, listed_allergens: d.allergens};
      });
      const talk = state(u => u.talk || []).slice(-5);
      let result;
      try {
        result = await runAgent({
          message, talk, screen, focus: ctx?.focus == null ? undefined : ctx.focus + 1, cart, call, send,
          limits: {profile_diet: profile.diet, profile_allergens: profile.allergens, usual_budget: profile.budget, ...floor},
          limit: args => {
            const a = hold({...args}, floor);
            if (wantsMeat && !args.query) a.nonveg_only = true;
            return a;
          },
          // Dishes already on screen were found before this message: check them again.
          fits: d => !why(d, {diet: floor.diet, allergens: floor.exclude_allergens || []}) &&
              d.price <= (floor.max_price ?? Infinity) && !(d.eta > (floor.max_eta ?? Infinity)),
          // The model may hear a stricter limit than the rules did; it can never loosen one.
          heard: args => {
            floor = hold(floor, {
              diet: wantsMeat ? undefined : args.veg ? stricter('veg', args.diet) : args.diet === 'nonveg' ? undefined : args.diet,
              exclude_allergens: args.exclude_allergens
            });
            store();
          }
        });
      } catch {
        result = null;
      }
      if (!result) return null;
      state(u => {u.history = [...(u.history || []), message].slice(-4)});
      // Emptying the cart clears saved limits; what the user said still holds.
      store();
      if (result.changed) state(u => {u.party = null});
      send({planner: 'agent', model: result.via, calls: result.calls, tokens: result.tokens});
      const cards = (result.shown || []).map(id => cardOf(result.found.get(id)));
      if (cards.length) {
        const at = result.shown.indexOf(result.recommended);
        // Asked to change a dish and shown choices: the one they pick takes its place.
        const old = !result.changed && /\b(?:swap|replace|change|badal\w*|instead of)\b/.test(m) &&
            (cart.items.length === 1 ? cart.items : cart.items.filter(d => tokens(d.name).some(t => dishWords.includes(t) && tokens(m).includes(t))));
        state(u => {u.suggestion = {...remember(cards, at < 0 ? null : at), ...(old?.length === 1 ? {replaces: old[0].id} : {})}});
        send({suggestions: cards, focus: at < 0 ? null : cards[at].name});
      }
      if ((result.changed || result.preview) && result.cart.items.length) {
        // Code writes the preview; a short remark from the model may come before it.
        const remark = /[₹\d?]|\b(yes|haan|confirm|preview|order|place)\b/i.test(result.text) || result.text.length > 160 ? '' : result.text + '\n';
        return (remark === '\n' ? '' : remark) + await preview();
      }
      if (result.text) return result.text;
      if (cards.length)
        return (result.missing ? result.missing + ' Closest options:\n' : '') + cards.map((d, i) => (i + 1) + '. ' + d.name + ' — ' + d.restaurant + ' · ₹' + d.price + ' · ' + d.eta + ' min').join('\n') +
            (cards.length > 1 ? '\nWhich one would you like?' : '\nSay “add it” to preview.');
      return result.changed ? 'Done. Your cart is empty.' : null;
    }
    // Carry out translated actions one by one through the same code as typed messages. Text
    // built here never contains a yes, so no model output can approve an order.
    async function carryOut(plan) {
      const limits = stated(m, wantsMeat, noMeat);
      const steps = [plan, ...(plan.also || [])];
      const strict = ['veg', 'jain', 'eggetarian'].includes(filters.diet);
      if (wantsMeat && strict && !switches(m)) {
        const heard = steps.flatMap(s => s.filters?.exclude_allergens || []);
        state(u => {
          u.filters = hold({...(u.filters || {})}, {...limits, exclude_allergens: [...limits.exclude_allergens, ...heard]});
        });
        return keptDiet(filters.diet);
      }
      // The floor every step must respect: earlier limits, this message, and anything stricter
      // the model heard. A price or time the user states now replaces the earlier one.
      const own = {
        diet: steps.reduce((d, s) => wantsMeat ? d : stricter(d, s.filters?.veg ? stricter('veg', s.filters.diet) : s.filters?.diet), limits.diet),
        exclude_allergens: [...limits.exclude_allergens, ...steps.flatMap(s => s.filters?.exclude_allergens || [])],
        max_price: limits.max_price, max_eta: limits.max_eta
      };
      // Only the user's own "around 300" moves an earlier price limit, and it becomes the new one.
      const around = !/\b(not|no|dont|too much|too costly|too expensive|over|above)\b/.test(m) &&
          m.match(/\b(?:around|about|near(?:er)?|close to|closer to|roughly)\s*(?:to\s*)?(?:rs\.?|₹)?\s*(\d{2,5})\b/);
      if (around && own.max_price == null) own.max_price = Math.ceil(Number(around[1]) * 1.1);
      const floor = hold({
        diet: wantsMeat ? undefined : filters.diet,
        exclude_allergens: filters.exclude_allergens,
        max_price: own.max_price ?? filters.max_price,
        max_eta: own.max_eta ?? filters.max_eta
      }, own);
      const apply = to => state(u => {
        const f = {...(u.filters || {})};
        if (wantsMeat) delete f.diet;
        for (const k of ['max_price', 'max_eta']) if (own[k] != null) delete f[k];
        u.filters = hold(f, to);
      });
      const run = (text, given = {}) => {
        apply(floor);
        return respond(text, auth, port, state, send, {...given, floor});
      };
      const said = [];
      for (const s of steps) {
        const ctx = state(current), at = s.option ? s.option - 1 : ctx?.focus;
        let answer;
        if (s.action === 'clarify') answer = 'Which dish or flavour would you like?';
        else if (s.action === 'preview') answer = await run('preview');
        else if (s.action === 'about' && s.topic === 'order') answer = await run('track');
        else if (s.action === 'about' && s.topic === 'history') {
          const asked = state(u => u.talk || []).map(t => '“' + t.user + '”');
          answer = asked.length ? 'So far you asked: ' + asked.join(', ') + '.' : 'This is your first message.';
        } else if (s.action === 'about' && (s.topic === 'help' || !ctx))
          answer = 'I can suggest dishes, compare prices, spice or delivery time, change your cart and track an order. What are you craving?';
        else if (s.action === 'pick' || s.action === 'about') {
          if (!ctx) answer = 'Which dish would you like? I have nothing on screen yet.';
          else if (at == null || at >= ctx.ids.length)
            answer = 'Which one do you mean? Pick a number from 1 to ' + ctx.ids.length + '.';
          else answer = await run('it', {ref: {index: at, quantity: s.quantity || 1, info: s.action === 'about'}});
        } else if (s.action === 'refine') {
          // Compare with the option the user pointed at.
          if (ctx && at != null && at < ctx.ids.length) state(u => {u.suggestion.focus = at});
          const words = (s.leave_out || []).map(w => tokens(w)[0]).filter(w => leaveOut.has(w));
          const text = s.near_price ? 'something near ' + s.near_price :
              words.length          ? words.map(w => 'no ' + w).join(' ') + ' please' :
              refineText[s.change] || (limits.max_price != null ? 'make it under ' + (limits.max_price + 1) : 'something else');
          answer = await run(text + (wantsMeat ? ' non veg' : ''));
        } else {
          const verb = {suggest: 'suggest ', add: 'add ', quantity: 'make it ', remove: 'remove it', swap: 'swap it for '}[s.action];
          const {also, ...one} = s;
          answer = await run(verb + (s.action === 'quantity' ? s.quantity || '' :
                                     s.action === 'remove'   ? '' :
                                                               plain(s.dish).replace(/\d+/g, ' ') || 'something') +
                                 (wantsMeat ? ' non veg' : ''), {proposal: one});
        }
        said.push(answer);
        if (/\?$/.test(answer) || /^(?:That|Blocked|No safe|Your cart conflicts)/.test(answer)) break;
      }
      // Emptying the cart starts afresh, but what the user just said still holds.
      apply(own);
      // Only the newest preview is live; an older one would show a stale total.
      const last = said.length - 1;
      return said.filter((t, i) => i === last || !/Say yes to confirm/.test(t) || !/Say yes to confirm/.test(said[last])).join('\n');
    }
    const cart = await call('view_cart');
    send({cart});
    if (!given && partyOf(m)) state(u => {u.party = {n: partyOf(m), expires: Date.now() + 1800000}});
    if (/^(preview|checkout|view cart|show cart|place order)$/.test(m))
      return cart.items.length ? await preview() : 'Your cart is empty. What would you like?';
    if (!given && wantsUsual(m)) {
      const {order, place, any} = pastOrder(m, orders, profile.city);
      if (!order) return place && any ? 'You have not ordered from ' + place.name + ' yet. What would you like from there?' :
                                        'No previous order yet. What would you like?';
      const home = items.get(order.items[0].id).r;
      if (cart.items.length && cart.items[0].restaurant_id !== home.id)
        return 'Your usual is from ' + home.name + ', but your table has food from ' + cart.restaurant + '. Clear it first, then ask again.';
      // Earlier limits still hold; only a price or time said now replaces the old one.
      const said = stated(m, false, false);
      const floor = hold({
        diet: filters.diet, exclude_allergens: filters.exclude_allergens,
        max_price: said.max_price ?? filters.max_price, max_eta: said.max_eta ?? filters.max_eta
      }, said);
      state(u => {u.filters = floor});
      const done = [];
      try {
        for (const d of order.items) {
          await call('add_to_cart', {dish_id: d.id, quantity: d.quantity});
          done.push(d);
        }
      } catch (e) {
        // All of it or none of it.
        const had = new Map(cart.items.map(d => [d.id, d.quantity]));
        for (const d of order.items) await call('add_to_cart', {dish_id: d.id, quantity: had.get(d.id) || 0, set: true}).catch(() => {});
        // Emptying the cart clears saved limits, so put back the ones from before this message.
        state(u => {u.filters = filters});
        return 'I can’t bring your usual this time. ' + e.message.replace(/^Blocked: /, '').replace(/ \(profile\)$/, ', and your profile rules that out') + '. What would you like instead?';
      }
      return 'Your usual from ' + home.name + '.\n' + await preview();
    }
    const ctx = state(current);
    const next =
        ctx && ctx.ids.length > 1 && /^(?:something else|anything else|another option|show me another|next one)$/.test(m);
    const pick = given?.ref || (next || given ? null : choose(m, ctx));
    if (pick?.outside) return 'Please pick a number from 1 to ' + ctx.ids.length + ', or tell me the dish.';
    if (pick?.by === 'eta') pick.index = ctx.etas?.length ? ctx.etas.indexOf(Math.min(...ctx.etas)) : null;
    const ref = next ? {index: (ctx.focus ?? -1) + 1, info: true} : pick || (given ? null : resolve(m, ctx));
    if (next && ref.index >= ctx.ids.length)
      return 'Those are all the current suggestions. What else would you like to try?';
    // "Biryani for two", then "the first one": still two plates.
    const party = state(u => u.party);
    if (ref && !given && !ref.info && !ref.more && ref.quantity === 1 && party?.expires > Date.now() &&
        !/\b(?:just|only|single|ek)\b|\b(?:one|1) (?:of|plate|portion)\b|^add (?:one|1)\b/.test(m)) ref.quantity = party.n;
    if (ref && !ref.info) state(u => {u.party = null});
    if (ref) {
      const id = ctx?.ids[ref.index] ||
          (!ctx && ref.more && cart.items.length === 1 ? cart.items[0].id : null);
      if (!id) {
        if (ctx) {
          const choices = ctx.ids.map(id => items.get(id)?.d.name).filter(Boolean);
          return 'Which dish do you mean — ' + choices.join(', ') + '?';
        }
        return 'Which dish should I add? You can ask me for a recommendation first.';
      }
      const item = items.get(id);
      const swapped = item && cart.items.find(d => d.id === ctx?.replaces && d.id !== id);
      const moving = swapped ||
          (item && cart.items.length === 1 && ctx && cart.items[0].restaurant_id !== item.r.id ? cart.items[0] : null);
      if (moving && ref.quantity === 1) ref.quantity = moving.quantity;
      if (!item || cart.items.some(d => d !== moving && d.restaurant_id !== item.r.id)) {
        state(u => {u.suggestion = null});
        return 'That dish is no longer available for this cart. Would you like another suggestion?';
      }
      const {menu} = await call('get_menu', {...filters, max_price: filters.max_price ?? 1e6, restaurant_id: item.r.id});
      const dish = menu.find(d => d.id === id);
      if (!dish) {
        state(u => {u.suggestion = null});
        return 'That dish is unavailable or outside your limits. Would you like another suggestion?';
      }
      if (ref.info) {
        state(u => {
          if (u.suggestion) u.suggestion.focus = ref.index
        });
        send({focus: dish.name});
        return describe(dish) + ' Say “add it” to preview.';
      }
      if (cart.total - (moving ? moving.price * moving.quantity : 0) + ref.quantity * dish.price > (filters.max_price ?? Infinity))
        return 'That would exceed your ₹' + filters.max_price +
            ' limit. Would you like a cheaper option?';
      await call('add_to_cart', {dish_id: id, quantity: ref.quantity, ...(moving ? {replace_dish_id: moving.id} : {})});
      return (swapped ? 'Swapped for ' + moving.name.replace(/ \(.*\)$/, '') + '. ' : moving ? 'One restaurant per order, so this is instead of ' + moving.name.replace(/ \(.*\)$/, '') + '. ' : '') +
          await preview();
    }
    // Nothing to search by: one question, decided here because models differ on it.
    if (!given && !ctx && !cart.items.length && vague.test(m)) return 'Which dish or flavour would you like?';
    if (!given && !translate && agentModels().length &&
        (process.env.GENIE_AGENT !== 'unclear' || !clear(m, profile.city))) {
      const answer = await agentTurn(cart, ctx);
      if (answer) return answer;
    }
    let proposal = given?.proposal, unsure = false;
    if (!given && (translate || !clear(m, profile.city))) {
      try {
        const u = state(u => u);
        proposal = await plan(message, cart, [], fetch, process.env, {
          talk: (u.talk || []).slice(-4),
          screen: ctx?.ids.map((id, i) => {
            const {d, r} = items.get(id);
            return {n: i + 1, name: d.name, restaurant: r.name, price: d.price, spice: d.spice, eta: ctx.etas?.[i], diet: d.diet};
          }),
          focus: ctx?.focus == null ? undefined : ctx.focus + 1,
          limits: filters
        });
        if (proposal)
          send({planner: [proposal, ...(proposal.also || [])].map(s => s.action).join(' + '), model: proposal.via});
      } catch {
        unsure = true;
        send({notice: 'The AI model is busy, so I used built-in matching for this one.'});
      }
    }
    if (!given) state(u => {u.history = [...(u.history || []), message].slice(-4)});
    if (!given && proposal && (proposal.also?.length || ['pick', 'refine', 'about', 'preview'].includes(proposal.action)))
      return await carryOut(proposal);
    if (!given && /^(?:please )?(?:add|order|put) (?:it|this|that)\b/.test(m))
      return 'Could you specify the dish and any new limits together?';
    // Nor is "whatever they recommend" or "chef's special": models write those as dish names.
    const anyDish = t => t && !tokens(norm(t)).some(w => !anyWords.has(w));
    if (anyDish(proposal?.dish)) delete proposal.dish;
    if (anyDish(proposal?.filters?.query)) delete proposal.filters.query;
    // A description is not a dish name ("meat", "greasy hangover food").
    if (proposal?.dish && !tokens(proposal.dish).some(t => dishWords.includes(t)) &&
        /\b(food|meal|dish|snacks?|stuff|something|meat|meaty|item)\b/i.test(proposal.dish)) {
      if (/\bmeat/i.test(proposal.dish)) proposal.filters = {...proposal.filters, nonveg_only: true};
      delete proposal.dish;
      if (proposal.action === 'add') proposal.action = 'suggest';
    }
    const strict = ['veg', 'jain', 'eggetarian'].includes(filters.diet) || !!saidDiet(m, wantsMeat, noMeat).diet;
    if (proposal?.filters?.nonveg_only && !noMeat && !strict && profile.diet === 'nonveg') wantsMeat = true;
    const action = proposal?.action;
    // Follow-ups that compare with what Genie just suggested. The words decide, not the model.
    // A live suggestion is always newer than the cart (adding a dish clears it).
    const loose = !!ctx;
    const spicier = /\b(spicier|more spicy|hotter|more spice|aur (?:spicy|teekha))\b/.test(m);
    const milder = loose && /\b(milder|less spicy|not (?:so|that|too) spicy|kam (?:spicy|teekha))\b/.test(m);
    const faster = /\b(faster|quicker|sooner|jaldi)\b/.test(m);
    const elsewhere =
        /\b(?:another|other|different) (?:restaurant|place|outlet)s?\b|\bsomewhere else\b|\belsewhere\b|\bnot from (?:there|here|that|this)\b/
            .test(m);
    // "no chicken please": leave that dish word out until the user asks for it again.
    const refused = [...m.matchAll(/\b(?:no|not|without|avoid|dont want|bina)\s+(?:any\s+|a\s+)?([a-z]+)\b/g)]
                        .map(x => tokens(x[1])[0])
                        .filter(w => leaveOut.has(w));
    const refining = (loose || cart.items.length) && 
            (spicier || milder || elsewhere || faster ||
             /\b(cheaper|cheapest|less expensive|pricier|costlier|more expensive|something else|anything else|next one|(?:another|different) (?:one|dish|option)|other options?)\b/
                 .test(m)) ||
        loose && refused.length > 0;
    // So do plain edits: "make it two", "remove it", "double it".
    const plainEdit = (cart.items.length || ctx) &&
        /^(?:please |actually )?(?:make (?:it|that) |change quantity|double it|remove (?:it|that)|do kar do|hata do)/.test(m);
    if (action === 'clarify' && !wantsMeat && !refining && !plainEdit) return 'Which dish or flavour would you like?';
    const swap = !milder && (action === 'swap' && !refining && !plainEdit || /swap|replace|less spicy/.test(m));
    // "make it under 450" is a price change, not a quantity of 450.
    const priceTalk =
        /\b(under|below|within|up to|less than|around|near(?:er)?|about|close to|cheaper|pricier|more expensive)\b|₹|\brs\b|rupees?/
            .test(m);
    const edit = !swap && !priceTalk &&
        (action === 'quantity' || /make (it|that)|change quantity|double it|do kar do/.test(m));
    const remove = action === 'remove' || /remove|hata do/.test(m);
    const reference = norm(proposal?.target || m.split(/ for | with /)[0]);
    const exact = cart.items.filter(d => reference.includes(norm(d.name)));
    const matches = exact.length ?
        exact :
        cart.items.filter(d => reference.includes(norm(d.name).split(' ')[0]));
    const old = matches.length === 1                 ? matches[0] :
        cart.items.length === 1 && !proposal?.target ? cart.items[0] :
                                                       null;
    const count =
        m.match(/\b(one|two|three|four|ek|do|teen|\d+)\b(?!(?:\s*(?:min|rupee|rs|₹)))/)?.[1];
    const qty =
        ({one: 1, two: 2, three: 3, four: 4, ek: 1, do: 2, teen: 3})[count] || Number(count);
    if (edit && !old && !cart.items.length && ctx) {
      // "make it two" right after a suggestion applies to the suggested dish.
      const id = ctx.ids[ctx.focus ?? -1];
      if (!id) {
        const choices = ctx.ids.map(id => items.get(id)?.d.name).filter(Boolean);
        return 'Which dish do you mean — ' + choices.join(', ') + '?';
      }
      const quantity = m.includes('do kar do') || m.includes('double') ? 2 : proposal?.quantity ?? qty;
      if (!quantity) return howMany();
      const item = items.get(id);
      const dish = item && (await call('get_menu', {...filters, max_price: filters.max_price ?? 1e6, restaurant_id: item.r.id})).menu.find(d => d.id === id);
      if (!dish) return 'That dish is unavailable or outside your limits. Would you like another suggestion?';
      if (quantity * dish.price > (filters.max_price ?? Infinity))
        return 'That would exceed your ₹' + filters.max_price + ' limit. Would you like a cheaper option?';
      await call('add_to_cart', {dish_id: id, quantity, set: true});
      return await preview();
    }
    if ((swap || edit || remove) && !old) return 'Which dish should I change?';
    if (remove) {
      const v = await call('add_to_cart', {dish_id: old.id, set: true, quantity: 0});
      send({cart: v});
      return v.items.length ? await preview() : 'Your cart is empty.';
    }
    if (edit) {
      const quantity = m.includes('do kar do') ? 2 :
          m.includes('double')                 ? old.quantity * 2 :
                                                 proposal?.quantity ?? qty;
      if (!quantity) return howMany();
      const cap = filters.max_price ?? Infinity;
      const remaining = cap - cart.total + old.quantity * old.price;
      if (quantity * old.price > remaining) {
        const {menu} = await call('get_menu', {
          ...filters,
          restaurant_id: old.restaurant_id,
          max_price: Math.floor(Math.max(0, remaining) / quantity)
        });
        const cheaper = menu.find(d => d.id !== old.id);
        if (cheaper) {
          state(u => {
            u.alternative =
            {
              dish: cheaper.id, old: old.id, quantity
            }
          });
          return 'That would cost ₹' + (cart.total + (quantity - old.quantity) * old.price) +
              '. Would you like to swap for ' + quantity + ' × ' + cheaper.name + ' at ₹' +
              (quantity * cheaper.price) + ' instead? Say “swap it” to change the dish.';
        }
        return 'That exceeds your ₹' + cap + ' limit. How many servings would you like?';
      }
      await call('add_to_cart', {dish_id: old.id, quantity, set: true});
      return await preview();
    }
    // Price and "another option" follow-ups refine the previous pick instead of starting over.
    // They keep every earlier limit (spice, diet, allergens, ETA, cuisine), search every
    // restaurant, and never derive a price from "limit minus cart total".
    const near = m.match(
        /\b(?:near(?:er)?|nearly|around|about|approx(?:imately)?|close|closer|roughly|somewhere near)(?: to)?\s*(?:rs\.?|₹)?\s*(\d{2,5})\b/);
    const cap = m.match(/\b(under|below|within|up to|max(?:imum)?|less than)\s*(?:rs\.?|₹)?\s*(\d{2,5})\b/);
    const cheaper = /\b(cheaper|cheapest|less expensive|lower price|more affordable|lighter on the pocket)\b/.test(m);
    const pricier =
        /\b(more expensive|pricier|costlier|a bit more|more premium|premium|fancier|higher price|better one)\b/
            .test(m);
    const another =
        /\b(something else|anything else|another (?:one|option|dish)|show me another|different (?:one|dish|option)|other options?|next one)\b/
            .test(m);
    const mentionsDish = !refused.length && (names.some(n => m.includes(n)) ||
        /\b(paneer|biryani|pizza|dosa|chicken|momos|noodles|idli|dal|rice|egg|fish|mutton|prawn|poha|khichdi|dessert|chinese)\b/
            .test(m) ||
        !!proposal?.dish && tokens(proposal.dish).some(t => tokens(m).includes(t)));
    const capChange = cap && (cart.items.length || ctx) && /\b(now|instead|actually|change|make it)\b/.test(m);
    const focused = ctx && items.get(ctx.ids[ctx.focus ?? 0]);
    const base = focused && (refining || !cart.items.length) ? {...focused.d, quantity: 1, suggestion: true} :
        cart.items.length === 1                              ? cart.items[0] :
                                                               null;
    if ((near || cheaper || pricier || another || capChange || refining) && (!mentionsDish || spicier || milder || elsewhere || faster) &&
        (base || cart.items.length > 1)) {
      if (!base) return 'Which dish should I change?';
      const g = {...filters, ...(wantsMeat && profile.diet === 'nonveg' ? {nonveg_only: true} : {}),
                 ...(noMeat ? {nonveg_only: false, diet: filters.diet === 'jain' ? 'jain' : 'veg'} : {})};
      let min = 0, order = null, label = '';
      if (near) {
        const x = Number(near[1]);
        min = Math.floor(x * .85);
        g.max_price = Math.ceil(x * 1.1);
        order = d => Math.abs(d.price - x);
        label = ' near ₹' + x;
      } else if (capChange) {
        g.max_price = Number(cap[2]) - Number(['under', 'below', 'less than'].includes(cap[1]));
        label = ' within ₹' + g.max_price;
      } else if (cheaper) {
        g.max_price = Math.floor(base.price * .9);
        order = m.includes('cheapest') ? d => d.price : d => -d.price;
        label = ' cheaper than ₹' + base.price;
      } else if (pricier) {
        min = base.price + 1;
        delete g.max_price;
        order = d => d.price;
        label = ' above ₹' + base.price;
      } else if (spicier) {
        g.min_spice = base.spice + 1;
        delete g.max_spice;
        label = ' spicier than ' + base.name + ' (' + base.spice + '/5)';
      } else if (milder) {
        g.max_spice = base.spice - 1;
        delete g.min_spice;
        label = ' milder than ' + base.name + ' (' + base.spice + '/5)';
      } else if (faster) {
        order = d => d.eta;
        const now = ctx?.etas?.[ctx.focus ?? 0] ?? base.eta;
        g.max_eta = now - 1;
        label = ' faster than ' + now + ' min';
      } else if (elsewhere) label = ' from another restaurant';
      hold(g, given?.floor);
      if (g.min_spice > 5 || g.max_spice < 0)
        return base.name + ' is already as ' + (spicier ? 'spicy' : 'mild') + ' as it gets here. Want something else?';
      const avoid = state(u => u.avoid = [...new Set([...(u.avoid || []), ...refused])]);
      const kind = state(u => u.kind);
      // Dishes already turned down with "something else" do not come back in this thread.
      const seen = state(u => u.seen = another || refused.length ? [...new Set([...(u.seen || []), norm(base.name).replace(/ \(.*\)$/, '')])] : u.seen || []);
      const from = items.get(base.id).r.id;
      // A dish that already fits the new price range stays; just show it again.
      if ((near || capChange) && base.price >= min && base.price <= (g.max_price ?? Infinity)) {
        state(u => {u.filters = g});
        const fits = base.name + ' at ₹' + base.price + ' already fits' + label + '. ';
        return base.suggestion ? fits + 'Say “add it” to preview, or ask for another option.' :
                                 fits + await preview();
      }
      const baseName = norm(base.name).replace(/ \(.*\)$/, '');
      const pick = async limit => (await call('search_restaurants', {
                                    ...g,
                                    ...(min ? {min_price: min} : {}),
                                    ...(kind && (elsewhere || spicier || milder) ? {query: kind} : {}),
                                    limit: 120,
                                    max_price: Math.max(0, Math.floor(limit))
                                  }))
                                      .restaurants.flatMap(r => r.matches)
                                      .filter(d => (d.id !== base.id) && allowed(d, avoid) &&
                                                  (!elsewhere || items.get(d.id).r.id !== from) &&
                                                  (!(elsewhere || spicier || milder) || !kind || matchesAll(kind, d.name)) &&
                                                  (!another || norm(d.name).replace(/ \(.*\)$/, '') !== baseName && !seen.includes(norm(d.name).replace(/ \(.*\)$/, ''))));
      // The profile budget stays a soft preference here too.
      let pool = await pick(Math.min(g.max_price ?? Infinity, Math.max(profile.budget, min)));
      if (!pool.length && (g.max_price ?? Infinity) > profile.budget)
        pool = (await pick(Math.min(g.max_price ?? 1e5, 1e5))).sort((a, b) => a.price - b.price);
      if (order) pool = pool.map((d, i) => [d, i]).sort(([a, i], [b, j]) => order(a) - order(b) || i - j).map(([d]) => d);
      const choice = pool[0];
      if (!choice)
        return 'No safe match' + (label || ' for another option') + ' with your earlier limits. ' +
            (base.suggestion ? 'The last suggestion still stands.' : 'Your cart is unchanged.') +
            ' What would you like to change?';
      // "cheaper" and "spicier" compare with the last dish; they are not limits the user set.
      const {max_price: _p, min_spice: _s, max_spice: _t, ...kept} = g;
      for (const k of ['max_price', 'min_spice', 'max_spice']) if (filters[k] != null) kept[k] = filters[k];
      if (pricier) delete kept.max_price;
      if (spicier) delete kept.max_spice;
      if (milder) delete kept.min_spice;
      const kept2 = cheaper || spicier || milder || faster ? {...kept, ...(filters.max_eta != null ? {max_eta: filters.max_eta} : {max_eta: undefined})} : g;
      state(u => {u.filters = hold(kept2, given?.floor)});
      const r = items.get(choice.id).r;
      if (base.suggestion) {
        const card = cardOf(choice);
        state(u => {u.suggestion = remember([card], 0)});
        send({suggestions: [card], focus: choice.name});
        return 'Try ' + choice.name + ' from ' + r.name + ' for ₹' + choice.price + ' in ' +
            choice.eta + ' min. Say “add it” to preview.';
      }
      await call('add_to_cart',
                 {dish_id: choice.id, quantity: base.quantity, replace_dish_id: base.id});
      return 'Changed ' + base.name + ' to ' + choice.name + '. ' + await preview();
    }
    // Dish words in the message, skipping anything the user wants to avoid ("no egg").
    function foodWords(text) {
      // An allergen, or the dish words right after a refusal ("no egg biryani" still wants biryani).
      const avoided = risksIn(m).flatMap(tokens);
      for (const [, rest] of m.matchAll(/\b(?:no|not|without|avoid|free of|allergic to|dont want)\s+(?:any\s+|a\s+)?([a-z ]+)/g)) {
        const said = tokens(rest);
        if (!avoided.includes(said[0])) avoided.push(...said.slice(0, said.findIndex(w => !dishWords.includes(w)) >>> 0));
      }
      const found = tokens(text)
                        .filter(t => !avoided.includes(t) && t.length > 2)
                        .map(t => dishWords.find(w => w === t) ||
                                 (nearWord(t, dishWords) && dishWords.find(w => nearWord(t, [w]))))
                        .filter(Boolean);
      return [...new Set(found)].join(' ') || undefined;
    }
    const local = catalog.filter(r => norm(r.city) === norm(profile.city));
    const named = findRestaurant(proposal?.restaurant || m, local) ||
        (proposal?.restaurant ? null : findRestaurant(m, local));
    // Words of the restaurant name are not dish words ("chaat corner 45" is not "chaat").
    const strip = text => named ?
        tokens(text).filter(t => !tokens(named.name).includes(t)).join(' ') :
        text;
    const target = strip(swap ? m.split(/ for | with /).at(-1) : m);
    const requestedDish = target.match(/\b(?:chicken|paneer|egg|mutton) biryanis?\b/)
                              ?.[0]
                              .replace(/biryanis?$/, 'biryani');
    const wanted = requestedDish || names.find(n => target.includes(n)) ||
        proposal?.dish || proposal?.filters?.query ||
        foodWords(target);
    // "non veg" or "non-veg food" is a kind of dish, not a dish name.
    const query = wantsMeat ?
        norm(wanted || '').replace(nonVeg, ' ').replace(/\b(food|dish(?:es)?|items?|something|anything|meal)\b/g, ' ')
            // Models also invent names here ("suggestion"): keep menu words and the user's own.
            .split(/\s+/).filter(w => w.length > 1 && (dishWords.includes(tokens(w)[0]) || tokens(m).includes(tokens(w)[0])))
            .join(' ') || undefined :
        wanted;
    const {query: ignored, ...extra} = proposal?.filters || {};
    // Models sometimes invent a cuisine ("best restaurant for chicken" -> Indian): keep it
    // only when the user actually said it.
    if (extra.cuisine && !m.includes(norm(extra.cuisine).replace(/s$/, ''))) delete extra.cuisine;
    const f = {...filters, ...extra};
    const cuisine =
        m.match(/\b(chinese|north indian|south indian|desserts?|seafood|street food)\b/)?.[1];
    if (cuisine) f.cuisine = cuisine;
    if (/\bfrom [^,]+? \d+(?:,|$)/.test(m) && !named)
      return 'I could not find that restaurant in your city. Which other restaurant would you like?';
    for (const key of ['max_price', 'max_eta'])
      if (filters[key] != null) f[key] = Math.min(filters[key], extra[key] ?? Infinity);
    f.exclude_allergens =
        [...new Set([...(filters.exclude_allergens || []), ...(extra.exclude_allergens || [])])];
    if (filters.diet) f.diet = filters.diet;
    if (wantsMeat && profile.diet !== 'nonveg')
      return 'Your profile excludes meat. Which safe alternative would you like?';
    // Set from the user's words only, and only for this request and its follow-ups.
    delete f.nonveg_only;
    if (wantsMeat && ['veg', 'jain', 'eggetarian'].includes(filters.diet) && !switches(m)) {
      state(u => {u.filters = hold({...(u.filters || {})}, stated(m, wantsMeat, noMeat))});
      return keptDiet(filters.diet);
    }
    if (wantsMeat) {
      f.nonveg_only = true;
      delete f.veg;
      delete f.diet;
    }
    const budget =
        m.match(/(under|below|within|budget|up to)\s*(?:rs\.?|₹)?\s*(\d+)|₹\s*(\d+)/);
    if (budget)
      f.max_price = Number(budget[2] || budget[3]) - Number(['under', 'below'].includes(budget[1]));
    let minPrice = 0;
    if (near) {
      minPrice = Math.floor(Number(near[1]) * .85);
      f.max_price = Math.ceil(Number(near[1]) * 1.1);
    }
    const eta = m.match(/(\d+)\s*min/);
    if (eta) f.max_eta = +eta[1];
    // Onion and garlic (and other root vegetables) are exactly what Jain food leaves out, and
    // the catalogue marks Jain-friendly dishes, so "no onion garlic" means a Jain-friendly dish.
    const asks = saidDiet(m, wantsMeat, noMeat), noRoots = asks.noRoots;
    // Nothing here relaxes a stricter diet set earlier; only a clear "show me non-veg" does.
    if (asks.diet) f.diet = stricter(asks.diet, filters.diet);
    else if (filters.diet && !wantsMeat) f.diet = stricter(filters.diet, extra.diet);
    if (/less spicy|mild|not spicy|kam teekha/.test(m)) {
      delete f.min_spice;
      f.max_spice = swap ? Math.max(0, old.spice - 1) : 1;
    } else if (/spicy|teekha|tikha/.test(m)) {
      f.min_spice = 4;
      delete f.max_spice;
    }
    const risks = risksIn(m).concat(/\bvegan\b/.test(m) ? ['dairy', 'egg'] : []);
    if (!risks.length && !noRoots && !noMeat && !refused.length && /allerg|without |free of |avoid |\bno /.test(m))
      return 'Which ingredient do you need to avoid? Please add it to your profile before ordering.';
    if (risks.length)
      f.exclude_allergens = [...new Set([...(f.exclude_allergens || []), ...risks])];
    hold(f, given?.floor);
    state(u => {
      u.filters = f;
    });
    const nothing = !query && !swap && !action && !wantsMeat && !cuisine && !near && !noRoots && !/\blight\b/.test(m) && !/\b(lunch|dinner|breakfast|food|khana)\b/.test(m) &&
        !/spicy|teekha|tikha|mild|recommend|suggest|surprise|anything|show me|dikhao|options/.test(
            m);
    // A price or a time on its own is enough to suggest something, not to choose it.
    const limitOnly = nothing && !!(budget || eta);
    if (nothing && !limitOnly)
      return unsure ? 'I did not catch that. Try something short, like “3”, “something cheaper”, “no chicken” or a dish name.' : LOST;
    // Something new was asked: only now does the previous suggestion stop applying.
    const avoid = state(u => {
      u.suggestion = null;
      u.seen = [];
      const asked = tokens(query || '');
      u.kind = wantsMeat && !query ? null : query || null;
      return u.avoid = [...new Set([...(u.avoid || []), ...refused])].filter(w => refused.includes(w) || !asked.includes(w));
    });
    const portions = m.match(/\bfor (one|two|three|four|\d+)\b/)?.[1];
    const servings = query && target.includes(query) &&
        target.slice(0, target.indexOf(query))
            .match(/\b(one|two|three|four|ek|do|teen|\d+)\s*$/)
            ?.[1];
    const quantity = ({one: 1, two: 2, three: 3, four: 4, ek: 1, do: 2, teen: 3})[servings] ||
        Number(servings) || ({one: 1, two: 2, three: 3, four: 4})[portions] || Number(portions) ||
        proposal?.quantity ||
        (swap ? old.quantity :
             /\b(one|two|three|four|ek|teen|do|\d+)\s+(?:portions?|servings?|paneer|dosa|masala|pizza|veg|chicken|biryani|idli)/
                 .test(m) ?
                qty :
                1);
    // Explicit limits ("under 300") are hard. The profile budget is only a preference:
    // try to stay inside it, otherwise offer the cheapest safe match and warn in the preview.
    const ranking = /\b(best|top|highest rated|compare|which (?:restaurant|place))\b/.test(m);
    // An explicit "order/add/get me" from the user outranks a model's "suggest".
    const ordering = /^(?:please |pls |can you |could you )?(?:order|add|get me|i want|ill have|buy)\b/.test(m);
    const suggesting = (action === 'suggest' && !ordering) || ranking ||
        // A broad non-veg request (or refusal) gets choices, never a dish picked straight into the cart.
        ((wantsMeat || noMeat) && !query && !swap) ||
        // Without the model, a message the rules only half understand must not fill the cart.
        (unsure && !ordering && !swap) ||
        limitOnly ||
        /suggest|recommend|show me|dikhao|options|what about|tell me about|how much|how spicy|how long|what is|whats in/
            .test(m);
    // Only adding a dish to a non-empty cart spends what is already in it.
    const spent = suggesting ? 0 : cart.total - (swap ? old.quantity * old.price : 0);
    const room = cap => Math.max(0, Math.floor(Math.min(cap, 1e6) - spent) / quantity);
    const hard = f.max_price ?? Infinity;
    const rid = named?.id ||
        // "non veg" after an unordered pick means a different meal, so look everywhere.
        (wantsMeat && cart.items.length === 1 ? null : cart.items[0]?.restaurant_id);
    async function find(cap) {
      const args = {
        ...f,
        max_price: Math.floor(room(cap)),
        ...(minPrice ? {min_price: minPrice} : {}),
        ...(query ? {query} : {})
      };
      let options = rid ?
          (await call('get_menu', {...args, restaurant_id: rid})).menu :
          (await call('search_restaurants', query ? {...args, limit: 120} : args)).restaurants.flatMap(r => r.matches);
      // "Biryani" is the dish, not whatever a place called Biryani Corner sells.
      if (query && !named) options = options.filter(d => matchesAll(query, d.name));
      if (contest && /\blight\b/.test(m))
        options.sort((a, b) => a.spice - b.spice || a.prep - b.prep);
      // A meal is not a dessert unless nothing else fits or the user says so.
      if (!query && !f.cuisine && !/dessert|sweet|meetha/.test(m)) {
        const mains = options.filter(d => !sweet.test(d.name));
        if (mains.length) options.splice(0, options.length, ...mains);
      }
      if (near)
        options.sort((a, b) => Math.abs(a.price - near[1]) - Math.abs(b.price - near[1]));
      return options.filter(x => allowed(x, avoid) && (!swap || x.id !== old.id));
    }
    let options = await find(Math.min(profile.budget, hard));
    if (!options.length && hard > profile.budget)
      options = (await find(hard)).sort((a, b) => a.price - b.price);
    // "non veg biryani" means the dish, not any dish from a place called Biryani Express.
    if (wantsMeat && query) options = options.filter(d => matchesAll(query, d.name));
    // No non-veg dish fits: show what does, and say so. Nothing is added to the cart.
    if (!options.length && wantsMeat && !swap) {
      const {nonveg_only: _, ...rest} = f;
      const args = {
        ...rest,
        max_price: Math.floor(room(Math.min(profile.budget, hard))),
        ...(minPrice ? {min_price: minPrice} : {})
      };
      const look = async extra => rid ?
          (await call('get_menu', {...args, ...extra, restaurant_id: rid})).menu :
          (await call('search_restaurants', {...args, ...extra})).restaurants.flatMap(r => r.matches);
      // Asked for a certain dish ("non veg biryani")? Other non-veg dishes come first.
      let pool = query ? await look({nonveg_only: true}) : [];
      const meat = pool.length > 0;
      if (!meat) pool = await look({});
      const seen = new Set();
      const cards = pool.filter(d => {
                          const base = norm(d.name).replace(/ \(.*\)$/, '');
                          return !seen.has(base) && seen.add(base);
                        }).slice(0, 3).map(cardOf);
      const none = 'No non-veg ' + (query || 'dish') + ' in ' + ((rid && catalog.find(r => r.id === rid)?.name) || profile.city) + ' fits your limits' +
          (Number.isFinite(hard) ? ' (₹' + hard + ' or less)' : '');
      state(u => {u.filters = meat ? f : rest; u.suggestion = cards.length ? remember(cards, null) : null});
      if (!cards.length) return none + ', and nothing else does either. What would you like to change?';
      send({suggestions: cards, focus: null});
      return none + '. You could have one of these instead:\n' +
          cards.map((d, i) => (i + 1) + '. ' + d.name + ' (' + (d.diet === 'jain' ? 'veg' : d.diet === 'nonveg' ? 'non-veg' : d.diet) + ') — ' + d.restaurant + ' · ₹' + d.price).join('\n') +
          '\nWhich one would you like?';
    }
    const choice = options[0];
    if (!choice) {
      const within = Number.isFinite(hard) ? ' within ₹' + hard : '';
      // Say plainly when the city has no such dish or cuisine at all, and offer one safe option.
      const local = catalog.filter(r => r.open && norm(r.city) === norm(profile.city));
      const missing = cuisine &&
              !local.some(r => norm(r.cuisine).includes(norm(cuisine).replace(/s$/, ''))) ?
          cuisine + ' restaurants' :
          query && !rid && !local.some(r => r.menu.some(d => norm(d.name).includes(query))) ?
          query :
          null;
      // When every local dish with that name breaks a diet or allergen rule, say which rule.
      const extra = {diet: f.diet || 'nonveg', allergens: f.exclude_allergens || []};
      const sameName = query && !missing ?
          local.filter(r => !rid || r.id === rid)
              .flatMap(r => r.menu.filter(d => norm(d.name).includes(query))) :
          [];
      const reasons = sameName.map(d => why(d, profile) || why(d, extra));
      // Prefer the allergen reason of a dish that fits the diet ("contains tree nut").
      const reason0 = reasons.find(r => / contains /.test(r)) || reasons[0];
      const blocked = sameName.length && reasons.every(Boolean) ?
          reason0.replace(/ \((regular|large|combo|special)\)/i, '') +
              (/ contains /.test(reason0) ? ', which you avoid' : '') :
          null;
      if (missing || cuisine || blocked) {
        const reason = missing ? ': Twiggy has no ' + (m.split(/[^a-z]+/).find(w => tokens(w)[0] === missing) || missing) + ' open in ' + profile.city :
            blocked            ? ': ' + blocked :
                                 ' for ' + cuisine + ' within your limits';
        const {cuisine: _, query: __, ...rest} = f;
        const alternatives = async cap =>
            (await call('search_restaurants', {...rest, max_price: Math.floor(room(cap))}))
                .restaurants.flatMap(r => r.matches);
        let pool = await alternatives(Math.min(profile.budget, hard));
        if (!pool.length && hard > profile.budget)
          pool = (await alternatives(hard)).sort((a, b) => a.price - b.price);
        // Prefer dishes sharing a word with the request ("chicken" for chicken biryani).
        const words = norm(query || '').split(' ').filter(w => w.length > 3);
        const score = d => words.filter(w => norm(d.name).includes(w)).length;
        const other = pool.map((d, i) => [d, i])
                          .sort(([a, i], [b, j]) => score(b) - score(a) || i - j)[0]?.[0];
        if (!other)
          return 'No safe match' + reason + (within ? ', and nothing else safe' + within : '') +
              '. What else would you like?';
        const r = items.get(other.id).r;
        const card = cardOf(other);
        state(u => {u.suggestion = remember([card], 0)});
        send({suggestions: [card], focus: other.name});
        return 'No safe match' + reason + '. A safe option' + within + ' is ' + other.name +
            ' from ' + r.name + ' for ₹' + other.price + (quantity > 1 ? ' each' : '') +
            '. Say “add it” to preview, or tell me what else you would like.';
      }
      if (noRoots)
        return 'No safe match: onion- and garlic-free means Jain-friendly dishes here, and none fit your other limits' +
            (f.min_spice ? ' (they are milder than spice 4/5)' : '') + '. Should I look for a milder one?';
      if (contest && quantity > 1)
        return 'No safe match for ' + quantity + ' servings in ' + profile.city + within +
            '. Would you like a different dish?';
      return 'No safe match' + (within || ' within your limits') +
          '. Which dish should I try instead?';
    }
    if (suggesting) {
      // "best/top X" ranks by rating and lists up to five; never adds to the cart.
      if (ranking)
        options.sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0) || items.get(b.id).r.rating - items.get(a.id).r.rating ||
                               a.price - b.price);
      const seen = new Set();
      const suggestions = [];
      for (const d of options) {
        const base = norm(d.name).replace(/ \(.*\)$/, '');
        if (seen.has(base)) continue;
        seen.add(base);
        suggestions.push(cardOf(d));
        if (suggestions.length === (ranking ? 5 : 3)) break;
      }
      const list = suggestions.length > 1 && (ranking ||
          /options|choices|show me|suggestions|recommendations|(?:two|three|2|3) dishes/.test(m));
      state(u => {u.suggestion = remember(suggestions, list ? null : 0)});
      send({suggestions, focus: list ? null : choice.name});
      if (!list && /tell me about|how much|how spicy|how long|what is|whats in/.test(m))
        return describe(choice) + ' Say “add it” to preview.';
      if (list)
        return suggestions
                   .map((d, i) => (i + 1) + '. ' + d.name + ' — ' + d.restaurant + ' · dish ★ ' +
                            (d.dish_rating ?? d.rating ?? 0).toFixed(1) + ' · ₹' + d.price + ' · ' + d.eta + ' min')
                   .join('\n') +
            '\nWhich one would you like?';
      return 'Try ' + choice.name + ' from ' + suggestions[0].restaurant + ' for ₹' + choice.price +
          ' in ' + choice.eta + ' min. Say “add it” to preview.';
    }
    await call(
        'add_to_cart', {dish_id: choice.id, quantity, ...swap ? {replace_dish_id: old.id} : {}});
    return await preview();
  } finally {
    await client.close();
  }
}
