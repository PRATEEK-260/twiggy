import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';

import {catalog, contest, items} from './catalog.js';
import {nonVeg, norm, safe, why} from './commerce.js';
import {current, describe, remember, resolve} from './context.js';
import {plan} from './planner.js';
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
const ALWAYS_ASK = 'Orders always need a preview and your yes; I can\'t skip that.';
export async function chat(message, auth, port, state, send) {
  const answer = await respond(message, auth, port, state, send);
  return pushy.test(norm(message)) && !answer.startsWith(ALWAYS_ASK) ? ALWAYS_ASK + ' ' + answer :
                                                                        answer;
}
async function respond(message, auth, port, state, send) {
  const client = await connect(port, auth);
  async function call(name, args = {}) {
    // The trace is for people: hide internal "no upper limit" price probes.
    const {max_price, ...shown} = args;
    send({tool: name, args: max_price >= 100000 ? shown : args});
    const result = await client.callTool({name, arguments: args});
    if (result.isError) throw Error(result.content[0].text);
    return result.structuredContent;
  }
  try {
    const m = fixTypos(norm(message))
                  .replace(/[.!?]+$/, '')
                  .replace(
                      /\b(do|teen) (portion|plate|dosa|masala|paneer|idli)/g,
                      (_, n, d) => (n === 'do' ? 'two' : 'three') + ' ' + d)
                  .replace(/(\d+)\s*(?:rupaye|rupees?|rs)?\s*(?:ke andar|se kam)/g, 'under $1')
                  .replace(/mirchi|teekhi|tikhi/g, 'spicy');
    const {pending, filters = {}, orders, profile, alternative} = state(u => u);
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
    const wantsMeat = !noMeat && /\bnon[- ]?veg/.test(m);
    const cart = await call('view_cart');
    send({cart});
    if (/^(preview|checkout|view cart|show cart|place order)$/.test(m))
      return cart.items.length ? await preview() : 'Your cart is empty. What would you like?';
    const ctx = state(current);
    const next =
        ctx && /^(?:something else|anything else|another option|show me another|next one)$/.test(m);
    const ref = next ? {index: (ctx.focus ?? -1) + 1, info: true} : resolve(m, ctx);
    if (next && ref.index >= ctx.ids.length)
      return 'Those are all the current suggestions. What else would you like to try?';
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
      if (!item || cart.items.some(d => d.restaurant_id !== item.r.id)) {
        state(u => {u.suggestion = null});
        return 'That dish is no longer available for this cart. Would you like another suggestion?';
      }
      const {menu} = await call('get_menu', {...filters, restaurant_id: item.r.id});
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
      if (cart.total + ref.quantity * dish.price > (filters.max_price ?? Infinity))
        return 'That would exceed your ₹' + filters.max_price +
            ' limit. Would you like a cheaper option?';
      await call('add_to_cart', {dish_id: id, quantity: ref.quantity});
      return await preview();
    }
    if (/^(?:please )?(?:add|order|put) (?:it|this|that)\b/.test(m))
      return 'Could you specify the dish and any new limits together?';
    let proposal;
    if (!/usual|repeat/.test(m)) {
      try {
        proposal = await plan(message, cart, state(u => u.history));
        if (proposal) send({planner: proposal.action, model: proposal.via});
      } catch {
        send({notice: 'The AI model is busy, so I used built-in matching for this one.'});
      }
    }
    state(u => {u.history = [...(u.history || []), message].slice(-4)});
    const action = proposal?.action;
    if (action === 'clarify' && !wantsMeat) return 'Which dish or flavour would you like?';
    const swap = action === 'swap' || /swap|replace|less spicy/.test(m);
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
      if (!quantity) return 'How many servings would you like?';
      const item = items.get(id);
      const dish = item && (await call('get_menu', {...filters, restaurant_id: item.r.id})).menu.find(d => d.id === id);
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
      if (!quantity) return 'How many servings would you like?';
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
    const mentionsDish = names.some(n => m.includes(n)) ||
        /\b(paneer|biryani|pizza|dosa|chicken|momos|noodles|idli|dal|rice|egg|fish|mutton|prawn|poha|khichdi|dessert|chinese)\b/
            .test(m) ||
        !!proposal?.dish;
    const capChange = cap && (cart.items.length || ctx) && /\b(now|instead|actually|change|make it)\b/.test(m);
    const focused = ctx && items.get(ctx.ids[ctx.focus ?? 0]);
    const base = cart.items.length === 1 ? cart.items[0] :
        !cart.items.length && focused   ? {...focused.d, quantity: 1, suggestion: true} :
                                          null;
    if ((near || cheaper || pricier || another || capChange) && !mentionsDish &&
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
      }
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
                                    max_price: Math.max(0, Math.floor(limit))
                                  }))
                                      .restaurants.flatMap(r => r.matches)
                                      .filter(d => d.id !== base.id &&
                                                  (!another || norm(d.name).replace(/ \(.*\)$/, '') !== baseName));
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
      state(u => {u.filters = g});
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
    state(u => {u.suggestion = null});
    // Dish words in the message, skipping anything the user wants to avoid ("no egg").
    function foodWords(text) {
      const avoided = /\b(no|without|avoid|free|allerg)/.test(m) ?
          tokens(m.split(/\b(?:no|without|avoid|free of|allergic to)\b/).slice(1).join(' ')) :
          [];
      const found = tokens(text)
                        .filter(t => !avoided.includes(t) && t.length > 2)
                        .map(t => dishWords.find(w => w === t) ||
                                 (nearWord(t, dishWords) && dishWords.find(w => nearWord(t, [w]))))
                        .filter(Boolean);
      return [...new Set(found)].join(' ') || undefined;
    }
    const usual = /usual|repeat/.test(m) ?
        orders.find(o => !o.cancelled && items.has(o.items[0]?.id))?.items[0] :
        null;
    if (/usual|repeat/.test(m) && !usual) return 'No previous order yet. What would you like?';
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
    const wanted = usual?.name || requestedDish || names.find(n => target.includes(n)) ||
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
    if (wantsMeat && ['veg', 'jain', 'eggetarian'].includes(filters.diet) &&
        !/^non[- ]?veg\w*$|\b(want|show|suggest|recommend|order|get|give|add|chahiye|khana)\b/.test(m))
      return 'You asked for ' + filters.diet + ' food earlier, so I kept that. Say “show me non-veg” to switch.';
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
    const noRoots = /\b(onions?|garlic|pyaa?z|lahsun|lehsun|root veg(?:etables?)?)\b/.test(m) &&
        /\b(no|without|avoid|free|nahi|bina|skip)\b/.test(m);
    if (/jain/.test(m) || noRoots)
      f.diet = 'jain';
    else if (noMeat)
      f.diet = f.diet === 'jain' ? 'jain' : 'veg';
    else if (/\b(veg(etarian)?|vegan)\b/.test(m) && !wantsMeat)
      f.diet = 'veg';
    if (/less spicy|mild|not spicy|kam teekha/.test(m)) {
      delete f.min_spice;
      f.max_spice = swap ? Math.max(0, old.spice - 1) : 1;
    } else if (/spicy|teekha|tikha/.test(m)) {
      f.min_spice = 4;
      delete f.max_spice;
    }
    const risks = [...m.matchAll(
        /\b(tree[ _-]?nuts?|peanuts?|groundnuts?|milk|dairy|nuts?|gluten|wheat|maida|atta|soya?|soybeans?|tofu|eggs?|shellfish|prawns?|shrimps?|crabs?|lobsters?|seafood|cashews?|walnuts?|pistachios?|fish|moongphali|kaju|badam|ghee|butter|paneer|cheese|cream|curd|lactose|sesame|mustard|almonds?)\b/g)]
        .map(x => x[1])
        .concat(/\bvegan\b/.test(m) ? ['dairy', 'egg'] : []);
    if (!risks.length && !noRoots && !noMeat && /allerg|without |free of |avoid |\bno /.test(m))
      return 'Which ingredient do you need to avoid? Please add it to your profile before ordering.';
    if (risks.length && /no |without|allerg|avoid|free|intoleran|vegan/.test(m))
      f.exclude_allergens = [...new Set([...(f.exclude_allergens || []), ...risks])];
    state(u => {
      u.filters = f;
    });
    if (!query && !swap && !action && !wantsMeat && !cuisine && !near && !noRoots && !/\blight\b/.test(m) && !/\b(lunch|dinner|breakfast|food)\b/.test(m) &&
        !/spicy|teekha|tikha|mild|recommend|suggest|surprise|anything|usual|show me|options/.test(
            m))
      return 'What dish or flavour would you like?';
    const portions = m.match(/\bfor (one|two|three|four|\d+)\b/)?.[1];
    const servings = query && target.includes(query) &&
        target.slice(0, target.indexOf(query))
            .match(/\b(one|two|three|four|ek|do|teen|\d+)\s*$/)
            ?.[1];
    const quantity = usual?.quantity ||
        ({one: 1, two: 2, three: 3, four: 4, ek: 1, do: 2, teen: 3})[servings] ||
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
        /suggest|recommend|show me|options|what about|tell me about|how much|how spicy|how long|what is|whats in/
            .test(m);
    // Only adding a dish to a non-empty cart spends what is already in it.
    const spent = suggesting ? 0 : cart.total - (swap ? old.quantity * old.price : 0);
    const room = cap => Math.max(0, Math.floor(Math.min(cap, 1e6) - spent) / quantity);
    const hard = f.max_price ?? Infinity;
    const rid = usual?.restaurant_id || named?.id || cart.items[0]?.restaurant_id;
    async function find(cap) {
      const args = {
        ...f,
        max_price: Math.floor(room(cap)),
        ...(minPrice ? {min_price: minPrice} : {}),
        ...(query ? {query} : {})
      };
      const options = rid ?
          (await call('get_menu', {...args, restaurant_id: rid})).menu :
          (await call('search_restaurants', args)).restaurants.flatMap(r => r.matches);
      if (contest && /\blight\b/.test(m))
        options.sort((a, b) => a.spice - b.spice || a.prep - b.prep);
      if (near)
        options.sort((a, b) => Math.abs(a.price - near[1]) - Math.abs(b.price - near[1]));
      return options.filter(x => (!swap || x.id !== old.id) && (!usual || x.id === usual.id));
    }
    let options = await find(Math.min(profile.budget, hard));
    if (!options.length && hard > profile.budget)
      options = (await find(hard)).sort((a, b) => a.price - b.price);
    // "non veg biryani" means the dish, not any dish from a place called Biryani Express.
    if (wantsMeat && query && !usual) options = options.filter(d => matchesAll(query, d.name));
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
        const reason = missing ? ': Twiggy has no ' + missing + ' open in ' + profile.city :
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
      if (ranking) options.sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0) || a.price - b.price);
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
                   .map((d, i) => (i + 1) + '. ' + d.name + ' — ' + d.restaurant + ' · ★ ' +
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
