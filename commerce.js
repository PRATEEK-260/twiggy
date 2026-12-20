import {randomUUID} from 'node:crypto';
import {z} from 'zod';

import {catalog, cities, diet, dish, items, restaurant} from './catalog.js';

const str = z.string().trim().min(1).max(120), num = z.number().nonnegative();
export const profile = z.object({
  city: str,
  address: str.optional(),
  lat: z.number().min(-90).max(90).optional(),
  lon: z.number().min(-180).max(180).optional(),
  diet,
  allergens: z.array(str),
  budget: num
});
const filters = {
  query: str.optional(),
  cuisine: str.optional(),
  veg: z.boolean().optional(),
  diet: diet.optional(),
  exclude_allergens: z.array(str).optional(),
  max_price: num.optional(),
  min_rating: num.optional(),
  max_eta: num.optional(),
  min_spice: num.optional(),
  max_spice: num.optional()
};
const line = dish.extend({restaurant_id: str, eta: num, quantity: num});
const cart = z.object(
    {items: z.array(line), total: num, eta: num, address: str, restaurant: str.optional()});
const order = cart.extend({
  order_id: str,
  status: z.enum(['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED']),
  created: num
});
export const specs = {
  search_restaurants: [
    'Find open restaurants with matching safe dishes. ETA in minutes, prices INR, spice 0-5.',
    filters, z.object({
      restaurants: z.array(restaurant.omit({menu: true}).extend({matches: z.array(line), eta: num}))
    })
  ],
  get_menu: [
    'List eligible dishes for a restaurant.', {restaurant_id: str, ...filters},
    z.object({menu: z.array(line)})
  ],
  add_to_cart: [
    'Increment quantity or set an absolute quantity (zero removes). replace_dish_id swaps a line atomically.',
    {
      dish_id: str,
      quantity: num.int().max(99).default(1),
      set: z.boolean().optional(),
      replace_dish_id: str.optional()
    },
    cart
  ],
  view_cart: ['Read current cart.', {}, cart],
  preview_order: [
    'Review total and address before requesting user approval. Expires in five minutes.', {},
    cart.extend({confirmation_id: str, expires_at: num, requires_extra_confirmation: z.boolean()})
  ],
  place_order: [
    'Only after explicit approval. For totals above 2000 obtain a second approval before setting confirm_high_value.',
    {confirmation_id: str, confirm_high_value: z.boolean().optional()}, order
  ],
  track_order: ['Track by ID or latest order.', {order_id: str.optional()}, order],
  cancel_order: ['Cancel before preparation starts.', {order_id: str}, order]
};
export function check(ok, msg) {
  if (!ok) throw Error(msg);
}
export const norm = s => s.toLowerCase().replace(/[’']/g, '').trim();
function aliases(a) {
  const k = norm(a).replace(/[-_ ]/g, '').replace(/s$/, '');
  return ({
           moongphali: 'peanut',
           mungfali: 'peanut',
           arachis: 'peanut',
           curd: 'milk',
           paneer: 'milk',
           ghee: 'milk',
           butter: 'milk',
           cheese: 'milk',
           badam: 'almond',
           kaju: 'cashew',
           anda: 'egg',
           groundnut: 'peanut',
           dairy: 'milk',
           lactose: 'milk',
           gluten: 'wheat',
           soybean: 'soy',
           soya: 'soy',
           prawn: 'shellfish',
           shrimp: 'shellfish'
         })[k] ||
      k;
}
export function safe(d, p) {
  const avoid = p.allergens.map(aliases);
  const nuts = ['nut', 'treenut', 'almond', 'cashew', 'walnut', 'pistachio', 'peanut', 'hazelnut'];
  return ({
           jain: ['jain'],
           veg: ['veg', 'jain'],
           eggetarian: ['veg', 'jain', 'eggetarian'],
           nonveg: [d.diet]
         })[p.diet]
             .includes(d.diet) &&
      !d.allergens.map(aliases).some(
          a => avoid.includes(a) ||
              (nuts.includes(a) &&
               avoid.some(
                   b => nuts.includes(b) &&
                       (['nut', 'treenut'].includes(a) || ['nut', 'treenut'].includes(b)))) ||
              avoid.includes('seafood') && ['fish', 'shellfish'].includes(a));
}
export function run(u, name, input) {
  const a = z.strictObject(specs[name][1]).parse(input), p = u.profile;
  const city = norm(p.city).replace('bangalore', 'bengaluru').replace('new delhi', 'delhi');
  const local = r => r.open && norm(r.city) === city;
  function make(r, d, quantity = 1) {
    const center = cities[r.city] || [r.lat, r.lon];
    const km = 111 *
        Math.hypot(
            r.lat - (p.lat ?? center[0]),
            (r.lon - (p.lon ?? center[1])) * Math.cos(r.lat * Math.PI / 180));
    return {...d, restaurant_id: r.id, eta: d.prep + Math.ceil(km * 3), quantity};
  }
  function view() {
    const lines = u.cart.map(({id, quantity}) => {
      const item = items.get(id);
      check(item && local(item.r) && safe(item.d, p), 'Closed, unavailable or unsafe dish');
      return make(item.r, item.d, quantity);
    });
    const total = lines.reduce((n, l) => n + l.price * l.quantity, 0);
    check(total <= p.budget, 'Over profile budget');
    const f = u.filters || {};
    if (name === 'add_to_cart' && a.quantity || name === 'preview_order' ||
        name === 'place_order') {
      check(total <= (f.max_price ?? Infinity), 'Over requested budget');
      check(
          lines.every(
              d => d.eta <= (f.max_eta ?? Infinity) &&
                  safe(d, {diet: f.diet || 'nonveg', allergens: f.exclude_allergens || []})),
          'Cart conflicts with your meal preferences');
    }
    check(new Set(lines.map(l => l.restaurant_id)).size <= 1, 'Choose one restaurant per cart');
    return {
      items: lines,
      total,
      eta: Math.max(0, ...lines.map(l => l.eta)),
      address: p.address || p.city,
      restaurant: items.get(lines[0]?.id)?.r.name
    };
  }
  if (['search_restaurants', 'get_menu'].includes(name)) {
    const restaurants = [];
    for (const {menu, ...r} of catalog) {
      if (!local(r) || a.restaurant_id && r.id !== a.restaurant_id ||
          r.rating < (a.min_rating ?? 0) || !norm(r.cuisine).includes(norm(a.cuisine || '')))
        continue;
      const matches =
          menu.filter(
                  d => safe(d, p) &&
                      safe(d, {diet: a.diet || 'nonveg', allergens: a.exclude_allergens || []}) &&
                      (!a.veg || ['veg', 'jain'].includes(d.diet)) &&
                      d.price <= Math.min(p.budget, a.max_price ?? Infinity) &&
                      d.spice >= (a.min_spice ?? 0) && d.spice <= (a.max_spice ?? 5) &&
                      norm(r.name + ' ' + d.name).includes(norm(a.query || '')))
              .map(d => make(r, d))
              .filter(d => d.eta <= (a.max_eta ?? Infinity));
      if (matches.length)
        restaurants.push({...r, matches, eta: Math.min(...matches.map(d => d.eta))});
    }
    return a.restaurant_id ? {menu: restaurants[0]?.matches || []} : {restaurants};
  }
  if (name === 'add_to_cart') {
    if (a.replace_dish_id) {
      check(u.cart.some(x => x.id === a.replace_dish_id), 'Missing line');
      u.cart = u.cart.filter(x => x.id !== a.replace_dish_id);
    }
    const old = u.cart.find(x => x.id === a.dish_id);
    const quantity = (a.set ? 0 : old?.quantity || 0) + a.quantity;
    check(quantity <= 99 && (quantity || a.set), 'Invalid quantity');
    u.cart = u.cart.filter(x => x !== old);
    if (quantity) u.cart.push({id: a.dish_id, quantity});
    u.suggestion = u.alternative = u.preview = u.pending = null;
    if (!u.cart.length) {
      u.group = null;
      u.filters = {};
      u.history = []
    }
    if (u.group && items.get(u.cart[0]?.id)?.r.id !== u.group.restaurant) u.group = null;
    return view();
  }
  if (name === 'view_cart') return view();
  if (name === 'preview_order') {
    const v = view();
    check(v.items.length, 'Empty cart');
    u.preview = {
      ...v,
      confirmation_id: randomUUID(),
      expires_at: Date.now() + 300000,
      requires_extra_confirmation: v.total > 2000
    };
    u.pending = u.alternative = null;
    return u.preview;
  }
  if (name === 'place_order') {
    const t = u.preview, v = view();
    check(
        t && t.confirmation_id === a.confirmation_id && t.expires_at > Date.now() &&
            JSON.stringify(t.items) === JSON.stringify(v.items) && t.address === v.address,
        'Invalid or expired confirmation');
    check(!t.requires_extra_confirmation || a.confirm_high_value, 'Second approval required');
    u.group = null;
    u.history = [];
    u.orders.unshift({...v, created: Date.now(), order_id: randomUUID()});
    u.cart = [];
    u.suggestion = u.alternative = u.preview = u.pending = null;
    u.filters = {};
  }
  const o = u.orders.find(x => !a.order_id || a.order_id === x.order_id);
  check(o, 'Order not found');
  const stage = Math.min(4, Math.floor((Date.now() - o.created) / 15000));
  if (name === 'cancel_order') {
    check(stage < 2 && !o.cancelled, 'Too late or already cancelled');
    o.cancelled = true;
  }
  return {...o, status: o.cancelled ? 'CANCELLED' : order.shape.status.options[stage]};
}
