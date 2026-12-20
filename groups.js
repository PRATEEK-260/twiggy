import {randomUUID} from 'node:crypto';
import {z} from 'zod';

import {check, run, safe} from './commerce.js';

// Only authenticated members with an unexpired invite may contribute.
// Never return the owner's cart, address, budget, or confirmation to guests.
export function groups(app, state, findOwner, digest) {
  app.post('/api/group', (req, res) => {
    const invite = randomUUID();
    const expires = Date.now() + 3600000;
    state(req.uid, u => {
      const cart = run(u, 'view_cart', {});
      check(cart.items.length, 'Add a dish before inviting friends');
      u.group = {hash: digest(invite), expires, restaurant: cart.items[0].restaurant_id};
    });
    res.json({invite, expires});
  });
  app.delete('/api/group', (req, res) => res.json(state(req.uid, u => {
    u.group = null;
    return {
      closed: true
    }
  })));
  app.post('/api/group/menu', (req, res) => visit(req, res, false));
  app.post('/api/group/add', (req, res) => visit(req, res, true));
  function visit(req, res, add) {
    const hash = digest(z.uuid().parse(req.body.invite));
    const owner = findOwner(hash);
    check(owner && owner !== req.uid, 'Invalid invite or already the owner');
    const guest = state(req.uid, u => u.profile);
    res.json(state(owner, u => {
      check(u.group?.hash === hash && u.group.expires > Date.now(), 'Invite expired');
      const restaurant_id = u.group.restaurant;
      const menu = run(u, 'get_menu', {restaurant_id})
                       .menu.filter(d => safe(d, guest) && d.price <= guest.budget);
      if (!add) return {menu};
      const dish_id = z.string().parse(req.body.dish_id);
      check(menu.some(d => d.id === dish_id), 'Dish unavailable');
      run(u, 'add_to_cart', {dish_id});
      return {added: true};
    }));
  }
}
