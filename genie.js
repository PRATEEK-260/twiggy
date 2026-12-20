import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';

import {catalog} from './catalog.js';
import {norm, safe} from './commerce.js';

export async function connect(port, Authorization) {
  const client = new Client({name: 'genie', version: '1.0.0'});
  await client.connect(new StreamableHTTPClientTransport(
      new URL('http://127.0.0.1:' + port + '/mcp'), {requestInit: {headers: {Authorization}}}));
  return client;
}
const names = [...new Set(catalog.flatMap(r => r.menu.map(d => norm(d.name))))].sort(
    (a, b) => b.length - a.length);
export async function chat(message, auth, port, state, send) {
  const client = await connect(port, auth);
  async function call(name, args = {}) {
    send({tool: name, args});
    const result = await client.callTool({name, arguments: args});
    if (result.isError) throw Error(result.content[0].text);
    return result.structuredContent;
  }
  try {
    const m = norm(message).replace(/[.!?]+$/, '');
    const {pending, filters = {}, orders, profile} = state(u => u);
    if (/^(yes|haan|confirm|yes please)$/.test(m)) {
      if (!pending) return 'Please ask for a cart preview first.';
      if (pending.high && !pending.second) {
        state(u => {
          if (u.pending) u.pending.second = true;
        });
        return 'This exceeds ₹2,000. Say yes again to approve ₹' + pending.total + '.';
      }
      const o = await call(
          'place_order', {confirmation_id: pending.id, confirm_high_value: !!pending.second});
      send({order: o});
      return 'Order placed at ' + o.restaurant + ' for ₹' + o.total + '.';
    }
    state(u => {
      u.pending = null;
    });
    if (/^(no|stop|nahi|cancel)$/.test(m)) state(u => {u.preview = null});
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
          u.pending = {id: v.confirmation_id, high: v.requires_extra_confirmation, total: v.total};
      });
      send({cart: v});
      return v.items.map(x => x.quantity + ' × ' + x.name).join(', ') + ' from ' + v.restaurant +
          ' · ₹' + v.total + ' · ' + v.eta + ' min to ' + v.address +
          '. Place this order? Say yes to confirm.';
    }
    const cart = await call('view_cart');
    send({cart});
    if (/^(preview|checkout|view cart|show cart|place order)$/.test(m))
      return cart.items.length ? await preview() : 'Your cart is empty. What would you like?';
    const swap = /swap|replace|less spicy/.test(m);
    const edit = /make (it|that)|change quantity|double it/.test(m);
    const old =
        cart.items.find(d => m.includes(norm(d.name)) || m.includes(norm(d.name).split(' ')[0])) ||
        (cart.items.length === 1 ? cart.items[0] : null);
    const count =
        m.match(/\b(one|two|three|four|ek|do|teen|\d+)\b(?!(?:\s*(?:min|rupee|rs|₹)))/)?.[1];
    const qty =
        ({one: 1, two: 2, three: 3, four: 4, ek: 1, do: 2, teen: 3})[count] || Number(count);
    if ((swap || edit || /remove/.test(m)) && !old) return 'Which dish should I change?';
    if (/remove/.test(m)) {
      const v = await call('add_to_cart', {dish_id: old.id, set: true, quantity: 0});
      send({cart: v});
      return v.items.length ? await preview() : 'Your cart is empty.';
    }
    if (edit) {
      const quantity = m.includes('double') ? old.quantity * 2 : qty;
      if (!quantity) return 'How many servings would you like?';
      if (cart.total + (quantity - old.quantity) * old.price > (filters.max_price ?? Infinity))
        return 'That exceeds your requested budget. How many would you like?';
      await call('add_to_cart', {dish_id: old.id, quantity, set: true});
      return await preview();
    }
    const usual = /usual|repeat/.test(m) ? orders.find(o => !o.cancelled)?.items[0] : null;
    if (/usual|repeat/.test(m) && !usual) return 'No previous order yet. What would you like?';
    const target = swap ? m.split(/ for | with /).at(-1) : m;
    const query = usual?.name || names.find(n => target.includes(n)) ||
        target
            .match(
                /\b(paneer|biryani|pizza|dosa|chicken|momos|noodles|idli|dal|rice|egg|fish|mutton|prawn|poha|khichdi)\b/)
            ?.[1];
    const f = {...filters};
    if (/non[- ]?veg/.test(m) && profile.diet !== 'nonveg')
      return 'Your profile excludes meat. Which safe alternative would you like?';
    const budget =
        m.match(/(under|below|within|budget|up to)\s*(?:rs\.?|₹)?\s*(\d+)|₹\s*(\d+)/);
    if (budget)
      f.max_price = Number(budget[2] || budget[3]) - Number(['under', 'below'].includes(budget[1]));
    const eta = m.match(/(\d+)\s*min/);
    if (eta) f.max_eta = +eta[1];
    if (/jain/.test(m))
      f.diet = 'jain';
    else if (/\bveg(etarian)?\b/.test(m) && !/non[- ]?veg/.test(m))
      f.diet = 'veg';
    if (/less spicy|mild|not spicy|kam teekha/.test(m)) {
      delete f.min_spice;
      f.max_spice = swap ? Math.max(0, old.spice - 1) : 1;
    } else if (/spicy|teekha|tikha/.test(m)) {
      f.min_spice = 4;
      delete f.max_spice;
    }
    const risks = m.match(
        /\b(peanuts?|groundnuts?|milk|dairy|nuts?|gluten|wheat|soy|eggs?|shellfish|cashews?|fish)\b/g);
    if (!risks && /allerg|without |free of |avoid |\bno /.test(m))
      return 'Which ingredient do you need to avoid? Please add it to your profile before ordering.';
    if (risks && /no |without|allerg|avoid|free/.test(m))
      f.exclude_allergens = [...new Set([...(f.exclude_allergens || []), ...risks])];
    state(u => {
      u.filters = f;
    });
    if (!query && !swap &&
        !/spicy|teekha|tikha|mild|recommend|suggest|surprise|anything|usual/.test(m))
      return 'What dish or flavour would you like?';
    const quantity = usual?.quantity ||
        (swap ? old.quantity :
             /\b(one|two|three|four|ek|teen|do|\d+)\s+(?:portions?|servings?|paneer|dosa|masala|pizza|veg|chicken|biryani|idli)/
                 .test(m) ?
                qty :
                1);
    const limit = Math.min(profile.budget, f.max_price ?? Infinity) - cart.total +
        (swap ? old.quantity * old.price : 0);
    const args = {
      ...f,
      max_price: Math.max(0, Math.floor(limit / quantity)),
      ...(query ? {query} : {})
    };
    const rid = usual?.restaurant_id || cart.items[0]?.restaurant_id ||
        catalog.find(r => norm(r.city) === norm(profile.city) && m.includes(norm(r.name)))?.id;
    const options = rid ?
        (await call('get_menu', {...args, restaurant_id: rid})).menu :
        (await call('search_restaurants', args)).restaurants.flatMap(r => r.matches);
    const choice = options.find(x => (!swap || x.id !== old.id) && (!usual || x.id === usual.id));
    if (!choice) return 'No safe match within your limits. Which dish should I try instead?';
    if (/suggest|recommend|show me/.test(m))
      return 'Try ' + choice.name + ' for ₹' + choice.price + ' in ' + choice.eta +
          ' min. Say “add ' + choice.name + '” to preview.';
    await call(
        'add_to_cart', {dish_id: choice.id, quantity, ...swap ? {replace_dish_id: old.id} : {}});
    return await preview();
  } finally {
    await client.close();
  }
}
