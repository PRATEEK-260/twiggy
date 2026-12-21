import {readFileSync} from 'node:fs';
import {z} from 'zod';

export function readData(file) {
  return JSON.parse(readFileSync(new URL('./data/' + file + '.json', import.meta.url), 'utf8'));
}
export function loadContest() {
  const rows = readData('restaurants');
  const dishes = readData('dishes');
  if (rows.length !== 120 || dishes.length !== 3000) throw Error('Incomplete contest data');
  const menus = new Map(rows.map(r => [r.id, []]));
  for (const d of dishes) {
    const type = z.enum(['veg', 'egg', 'nonveg']).parse(d.veg_type);
    const jain = z.boolean().parse(d.jain_friendly);
    const menu = menus.get(d.restaurant_id);
    if (!menu || !/^D\d{4}$/.test(d.id)) throw Error('Invalid dish ' + d.id);
    menu.push({
      ...d,
      diet: type === 'egg'       ? 'eggetarian' :
          type === 'veg' && jain ? 'jain' :
                                   type,
      prep: d.prep_minutes,
      spice: d.spice_level
    });
  }
  return rows.map(r => {
    const menu = menus.get(r.id);
    if (!/^R\d{3}$/.test(r.id) || menu.length !== 25) throw Error('Invalid restaurant ' + r.id);
    // Descriptions are untrusted; catalog.js sanitizes and flags them before use.
    return {...r, menu, lon: r.lng, open: r.is_open};
  });
}
