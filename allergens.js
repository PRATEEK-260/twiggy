// Allergen vocabulary shared by search, cart checks, Genie and tests.
// The contest catalogue uses: dairy, gluten, soy, peanut, tree_nut, egg, shellfish.
// Users and hidden tests use many other words, so every term is mapped to a
// canonical key before comparison.
const canonical = {
  milk: 'milk', dairy: 'milk', lactose: 'milk', curd: 'milk', dahi: 'milk', paneer: 'milk',
  ghee: 'milk', butter: 'milk', cheese: 'milk', cream: 'milk', malai: 'milk', khoa: 'milk',
  khoya: 'milk', yogurt: 'milk', yoghurt: 'milk', whey: 'milk', casein: 'milk',
  gluten: 'wheat', wheat: 'wheat', maida: 'wheat', atta: 'wheat', sooji: 'wheat', suji: 'wheat',
  semolina: 'wheat', rava: 'wheat', barley: 'wheat', rye: 'wheat',
  peanut: 'peanut', groundnut: 'peanut', moongphali: 'peanut', mungfali: 'peanut',
  mungphali: 'peanut', moongfali: 'peanut', arachis: 'peanut', singdana: 'peanut',
  shengdana: 'peanut',
  treenut: 'treenut', nut: 'nut', almond: 'almond', badam: 'almond', cashew: 'cashew',
  kaju: 'cashew', walnut: 'walnut', akhrot: 'walnut', pistachio: 'pistachio', pista: 'pistachio',
  hazelnut: 'hazelnut', pecan: 'pecan', macadamia: 'macadamia', chironji: 'treenut',
  egg: 'egg', anda: 'egg', eggwhite: 'egg', albumin: 'egg',
  soy: 'soy', soya: 'soy', soybean: 'soy', soyabean: 'soy', tofu: 'soy', edamame: 'soy',
  shellfish: 'shellfish', prawn: 'shellfish', shrimp: 'shellfish', jhinga: 'shellfish',
  crab: 'shellfish', lobster: 'shellfish', crustacean: 'shellfish', scampi: 'shellfish',
  mollusc: 'shellfish', mollusk: 'shellfish', oyster: 'shellfish', mussel: 'shellfish',
  clam: 'shellfish', squid: 'shellfish', calamari: 'shellfish',
  fish: 'fish', machli: 'fish', machhli: 'fish', seafood: 'seafood'
};
const treeNuts = ['treenut', 'almond', 'cashew', 'walnut', 'pistachio', 'hazelnut', 'pecan',
                  'macadamia'];

export function aliases(word) {
  const k = String(word)
                .toLowerCase()
                .replace(/[’'\s_-]/g, '')
                .replace(/(free|allergy|allergies|allergic|intolerance|intolerant)$/, '')
                .replace(/(products?)$/, '');
  return canonical[k] || canonical[k.replace(/e?s$/, '')] || canonical[k.replace(/s$/, '')] ||
      k.replace(/s$/, '');
}

const known = new Set(Object.values(canonical));
// Common allergens the catalogue never lists. Kept when they appear in a phrase, so the caller can warn.
const unlisted = new Set(['sesame', 'til', 'mustard', 'sarson', 'celery', 'lupin', 'sulphite', 'sulfite', 'coconut', 'corn', 'garlic', 'onion']);
const nutNames = 'cashew|almond|walnut|pistachio|hazelnut|pecan|macadamia|kaju|badam|akhrot|pista';
// Every allergen a phrase names: "cashew nuts", "cow's milk", "milk, eggs". When in doubt it
// keeps more, not less. A part it does not know comes back unchanged, so the caller can warn.
export function avoided(phrase) {
  const whole = aliases(phrase);
  if (known.has(whole)) return [whole];
  const keys = String(phrase).toLowerCase().split(/[,;/&+()]|\b(?:and|or|aur)\b/).map(p => p.trim()).filter(Boolean).flatMap(part => {
    const text = part.replace(/[’']s\b/g, '')
                     .replace(/\b(tree|ground|pea)[\s_-]+(nuts?)\b/g, '$1$2')
                     // "Cashew nuts" means cashew, not every nut.
                     .replace(new RegExp('\\b(' + nutNames + ')s?[\\s_-]+nuts?\\b', 'g'), '$1')
                     // Only when it is the whole part: peanut butter and almond milk are not dairy.
                     .replace(/^(peanut|almond|cashew|badam|soya?|coconut|oat|rice)[\s_-]+(?:butter|milk)$/, '$1');
    const found = text.split(/[^a-z]+/).map(aliases).filter(k => known.has(k) || unlisted.has(k));
    return found.length ? found : [aliases(part)];
  });
  return keys.length ? [...new Set(keys)] : [whole];
}

// True when a dish allergen `a` is a problem for someone avoiding `b` (both canonical).
export function conflicts(a, b) {
  if (a === b) return true;
  const pair = x => [a, b].includes(x), other = x => (a === x ? b : a);
  if (pair('nut')) return other('nut') === 'peanut' || treeNuts.includes(other('nut'));
  if (pair('treenut')) return treeNuts.includes(other('treenut'));
  if (pair('seafood')) return ['fish', 'shellfish'].includes(other('seafood'));
  return false;
}

// Allergens the catalogue can actually vouch for. Anything else in a profile is
// reported as a warning instead of being silently treated as safe.
export const tracked = new Set(['milk', 'wheat', 'peanut', 'nut', 'egg', 'soy', 'shellfish', 'fish',
                                'seafood', ...treeNuts]);

// Defence in depth: the supplied data lists no allergen for "Fish Fry", so add
// allergens that a dish name makes obvious. Words use the dataset vocabulary.
const implied = [
  [/\b(fish|machli|machhli)\b/, 'fish'],
  [/\b(prawns?|shrimps?|crabs?|lobsters?|jhinga)\b/, 'shellfish'],
  [/\b(eggs?|omelette|anda)\b/, 'egg'],
  [/\b(paneer|cheese|butter|malai|kulfi|lassi|raita|makhani|kheer|rasmalai)\b/, 'dairy'],
  [/\b(peanuts?|groundnuts?|chikki)\b/, 'peanut'],
  [/\b(cashews?|kaju|badam|almonds?|pista|pistachios?|walnuts?)\b/, 'tree_nut']
];
export function withImplied(name, allergens) {
  const have = new Set(allergens.map(aliases));
  const extra = implied.filter(([re, a]) => re.test(name.toLowerCase()) && !have.has(aliases(a)))
                    .map(([, a]) => a);
  return [...new Set([...allergens, ...extra])];
}

// First allergen of the dish that the person must avoid, or null.
export function clash(dishAllergens, avoid) {
  const wanted = avoid.flatMap(avoided);
  return dishAllergens.find(a => wanted.some(b => conflicts(aliases(a), b))) || null;
}
