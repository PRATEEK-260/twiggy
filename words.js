// Word matching shared by search, Genie and the planner: token based, tolerant of
// plurals and small typos ("chicken rolls", "chiken roll" both find "Chicken Kathi Roll").
export function distance(a, b) {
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
const stem = w => w.length > 3 ? w.replace(/(?:es|s)$/, '') : w;
export function tokens(text) {
  return String(text)
      .toLowerCase()
      .replace(/[’']/g, '')
      .split(/[^a-z0-9]+/)
      .filter(Boolean)
      .map(stem);
}
// Does word `w` (a stemmed token) appear among `hay` tokens?
export function near(w, hay) {
  return hay.some(h => h === w || (w.length >= 5 && h.length >= 5 && w[0] === h[0] && distance(w, h) <= 1));
}
// Every query word must be present.
// exact=true turns off typo tolerance (used for restaurant names, so "spicy" is not "Spice").
export function matchesAll(query, text, exact = false) {
  const want = tokens(query || '');
  if (!want.length) return true;
  const hay = tokens(text);
  return want.every(w => exact ? hay.includes(w) : near(w, hay));
}
// Find a restaurant named in free text: "order roll from chaat corner 45", "chat corner",
// "from Chaat Corner". A trailing number in a name is decisive when present in the text.
export function findRestaurant(text, restaurants) {
  const said = tokens(text);
  let best = null, bestScore = 0;
  for (const r of restaurants) {
    const name = tokens(r.name);
    const number = name.find(t => /^\d+$/.test(t));
    const words = name.filter(t => !/^\d+$/.test(t));
    const hits = words.filter(w => near(w, said) ||
                                   said.some(s => s.length >= 4 && w.length >= 4 && distance(s, w) <= 1))
                     .length;
    const numberHit = number && said.includes(number);
    let score = 0;
    if (numberHit && hits >= 1) score = 10 + hits;
    else if (!number || !said.some(t => /^\d+$/.test(t) && t !== number))
      score = hits === words.length && words.length >= 2 ? hits : 0;
    if (score > bestScore) [best, bestScore] = [r, score];
  }
  return best;
}
