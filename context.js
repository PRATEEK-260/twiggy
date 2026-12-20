import {items} from './catalog.js';
import {norm} from './commerce.js';

const lifetime = 15 * 60 * 1000;
export function remember(dishes, focus = 0) {
  return {ids: dishes.map(d => d.id), focus, expires: Date.now() + lifetime};
}
export function current(u) {
  const ctx = u.suggestion;
  if (!ctx || ctx.expires <= Date.now()) return null;
  return ctx;
}

// Match complete utterances only. Extra constraints must never be silently dropped.
export function resolve(message, ctx) {
  const text =
      norm(message)
          .replace(/^(?:(?:ok(?:ay)?|yes|please|haan|can you|could you|would you)[, ]+)+/, '')
          .replace(/(?:,? please| thanks)$/, '')
          .replace(/\s+/g, ' ');
  const info = /\b(it|this|that|one|first|second|third|last|1st|2nd|3rd)\b/.test(text) &&
      /^(?:how (?:much|spicy|long)|what|whats|does|is|tell me|any)\b/.test(text) &&
      /\b(?:price|cost|much|spicy|spice|long|time|eta|allergens?|contain|in it|vegetarian|vegan|jain|more about)\b/
          .test(text);
  const add = text.match(
      /^(?:add|order|take|ill have|ill take|i want|go with|lets go with|put) (?:(one|two|three|four|[1-9]\d?) (?:of )?)?(?:the )?(it|those|them|this|that|that one|this one|same|same one|first|second|third|last|1st|2nd|3rd|[123]|option [123])(?: one| option| dish)?(?: (?:to|in|into) (?:my |the )?(?:cart|basket))?$/);
  const hindi =
      /^(?:ise|isko|ye|yeh|wahi|wo|woh|usko|isse) (?:cart mein )?add (?:kar do|karo|kardo)$/.test(
          text);
  const pick = /^(?:the )?(?:first|second|third|last|1st|2nd|3rd)(?: one| option)?$/.test(text);
  const more = /^(?:add )?(?:one more|another one|another of those)$/.test(text);
  const selection = ctx &&
      /^(?:what about|how about|tell me about) (?:the )?(?:first|second|third|last|1st|2nd|3rd)(?: one)?$/
          .test(text);
  if (!add && !hindi && !pick && !more && !selection && !(info && ctx)) return null;
  if ((add?.[2] === 'them' || add?.[2] === 'those') && !add?.[1] && ctx?.ids.length > 1)
    return {index: null};
  const ordinal =
      text.match(/\b(first|second|third|last|1st|2nd|3rd|option [123])\b/)?.[1] || add?.[2];
  const index = ({
                  first: 0,
                  second: 1,
                  third: 2,
                  last: (ctx?.ids.length || 0) - 1,
                  '1st': 0,
                  '2nd': 1,
                  '3rd': 2,
                  'option 1': 0,
                  'option 2': 1,
                  'option 3': 2,
                  '1': 0,
                  '2': 1,
                  '3': 2
                })[ordinal] ??
      ctx?.focus;
  const quantity = ({one: 1, two: 2, three: 3, four: 4})[add?.[1]] || Number(add?.[1] || 1);
  return {index, quantity, info: !!(info || selection), more};
}
export function describe(dish) {
  const restaurant = items.get(dish.id).r.name;
  return dish.name + ' from ' + restaurant + ' costs ₹' + dish.price + ' and takes about ' +
      dish.eta + ' min. Diet: ' + dish.diet + '. Spice: ' + dish.spice + '/5. ' +
      (dish.allergens.length ? 'Listed allergens: ' + dish.allergens.join(', ') + '.' :
                               'No allergens listed. Cross-contact is unknown.');
}
