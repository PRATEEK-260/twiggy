// What suits this moment: the time of day in India and the weather in the user's city.
// Only the six fixed city centres are ever sent to the weather service, never a user's location.
import {cities} from './catalog.js';

const parts = {
  breakfast: {from: 5, title: 'breakfast', mood: 'morning', dishes: ['Masala Dosa', 'Idli Sambar', 'Rava Upma', 'Aloo Paratha', 'Medu Vada']},
  lunch: {from: 11, title: 'lunch', mood: 'lunch', dishes: ['Veg Thali', 'Hyderabadi Chicken Biryani', 'Chole Bhature', 'Butter Chicken', 'Veg Dum Biryani', 'Lemon Rice', 'Jeera Rice']},
  snacks: {from: 16, title: 'evening snacks', mood: 'evening', dishes: ['Vada Pav', 'Chicken Kathi Roll', 'Pani Puri', 'Pav Bhaji', 'Bhel Puri', 'Dabeli', 'Sprouts Chaat']},
  dinner: {from: 19, title: 'dinner', mood: 'dinner', dishes: ['Paneer Butter Masala', 'Mutton Biryani', 'Dal Makhani', 'Prawn Curry', 'Kadai Paneer', 'Veg Dum Biryani', 'Millet Khichdi']},
  late: {from: 23, title: 'a late night', mood: 'late night', dishes: ['Veg Hakka Noodles', 'Egg Fried Rice', 'Chilli Paneer', 'Chicken Kathi Roll', 'Schezwan Fried Rice', 'Gulab Jamun']}
};
const skies = {
  rain: {word: 'rainy', dishes: ['Pav Bhaji', 'Veg Manchurian', 'Medu Vada', 'Chilli Paneer', 'Gulab Jamun']},
  hot: {word: 'hot', dishes: ['Fruit Custard', 'Sprouts Chaat', 'Quinoa Salad', 'Lemon Rice', 'Idli Sambar']},
  cold: {word: 'chilly', dishes: ['Dal Makhani', 'Millet Khichdi', 'Rogan Josh', 'Aloo Paratha', 'Gulab Jamun']}
};
export function partOfDay(date = new Date()) {
  const hour = Number(new Intl.DateTimeFormat('en-GB', {hour: '2-digit', hourCycle: 'h23', timeZone: 'Asia/Kolkata'}).format(date));
  return Object.keys(parts).findLast(k => hour >= parts[k].from) || 'late';
}
export const titleFor = (part, sky) => 'Good for ' + (sky ? 'a ' + skies[sky].word + ' ' + parts[part].mood : parts[part].title);
// Different dishes: one for the weather when it matters, the rest for the time of day.
export function pickFor(dishes, part, sky, count = 3) {
  const base = d => d.name.replace(/ \(.*\)$/, '');
  const take = names => names.map(n => dishes.find(d => base(d) === n)).filter(Boolean);
  const all = [...take(sky ? skies[sky].dishes : []).slice(0, 1), ...take(parts[part].dishes), ...dishes];
  return [...new Map(all.map(d => [base(d), d])).values()].slice(0, count);
}
// WMO weather codes: 51-67 drizzle and rain, 80-82 showers, 95-99 thunderstorms.
export function skyOf({temperature_2m: t, weather_code: c}) {
  if (c >= 51 && c <= 67 || c >= 80 && c <= 82 || c >= 95) return 'rain';
  return t >= 34 ? 'hot' : t <= 17 ? 'cold' : null;
}
const cache = new Map();
// Null when the weather is ordinary, unknown, slow or switched off (WEATHER=0): time of day still works.
export async function skyIn(city) {
  if (process.env.WEATHER === '0' || !cities[city]) return null;
  const old = cache.get(city);
  if (old?.expires > Date.now()) return old.sky;
  let sky = null, minutes = 5;
  try {
    const [latitude, longitude] = cities[city];
    const r = await fetch('https://api.open-meteo.com/v1/forecast?' + new URLSearchParams({latitude, longitude, current: 'temperature_2m,weather_code'}),
                          {signal: AbortSignal.timeout(1200)});
    const {current} = await r.json();
    if (r.ok && Number.isFinite(current?.temperature_2m) && Number.isFinite(current?.weather_code)) {
      sky = skyOf(current);
      minutes = 30;
    }
  } catch {
    // Ask again in five minutes.
  }
  cache.set(city, {sky, expires: Date.now() + minutes * 60000});
  return sky;
}
