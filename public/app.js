const $ = s => document.querySelector(s), form = $('#account'), dialog = $('dialog'),
      log = $('#log');
let token = sessionStorage.token, mode, busy = false, spoken = false, profile;
const calm = !window.matchMedia || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
function add(parent, tag, text, cls = '') {
  const el = document.createElement(tag);
  el.textContent = text;
  el.className = cls;
  parent.append(el);
  return el;
}
// One photo per dish, whatever the size: "Rasmalai (Large)" uses rasmalai.webp.
const base = name => name.replace(/ \(.*\)$/, '');
const photoOf = name => '/bowls/' + base(name).toLowerCase().replace(/[^a-z0-9]+/g, '-') + '.webp';
function bowl(parent, name) {
  const img = add(parent, 'img', '');
  img.alt = '';
  img.onerror = () => {
    parent.classList.add('none');
    img.remove();
  };
  img.src = photoOf(name);
  return img;
}
async function request(path, body, method = 'POST') {
  const r = await fetch('/api/' + path, {
    method,
    headers: {Authorization: 'Bearer ' + token, 'Content-Type': 'application/json'},
    body: JSON.stringify(body)
  });
  if (r.status === 401) {
    sessionStorage.clear();
    location.reload();
    throw Error('Sign in again');
  }
  if (!r.ok) throw Error((await r.json()).error);
  return r;
}
function account(next) {
  mode = next;
  for (const [id, hide] of [
           ['credentials', mode === 'profile'], ['preferences', mode === 'login']]) {
    const group = $('#' + id);
    group.disabled = group.hidden = hide;
  }
  $('#title').textContent = {
    signup: 'Create your account',
    login: 'Welcome back',
    profile: 'Delivery preferences'
  }[mode];
  $('#save')
      .textContent = {signup: 'Sign up', login: 'Log in', profile: 'Save and clear cart'}[mode];
  $('#toggle').textContent = mode === 'profile' ? 'Sign out' :
      mode === 'signup'                         ? 'Log in instead' :
                                                  'Create account';
  $('#notice').textContent = '';
  dialog.showModal();
}
$('#profile').onclick = () => account(token ? 'profile' : 'login');
$('#close').onclick = () => dialog.close();
$('#toggle').onclick = () => {
  if (token) {
    sessionStorage.clear();
    location.reload();
  } else
    account(mode === 'signup' ? 'login' : 'signup');
};
form.onsubmit = async (e) => {
  e.preventDefault();
  const {email, password, ...profile} = Object.fromEntries(new FormData(form));
  profile.budget = Number(profile.budget);
  profile.allergens = (profile.allergens || '').split(',').map(s => s.trim()).filter(Boolean);
  try {
    if (token)
      await request('profile', profile, 'PUT');
    else
      sessionStorage.token = (await (await request(mode, {email, password, profile})).json()).token;
    location.reload();
  } catch (err) {
    $('#notice').textContent = err.message;
  }
};
const thread = $('#thread');
const mobile = () => window.innerWidth <= 900;
function panel(open) {
  const show = open && mobile();
  $('#panel').classList.toggle('open', show);
  $('#shade').hidden = !show;
  $('#bag').setAttribute('aria-expanded', String(show));
  $('section').inert = show;
  $('header').inert = show;
  $('#bag').inert = show;
  if (show) $('#dismiss').focus();
}
$('#bag').onclick = () => panel(true);
$('#shade').onclick = $('#dismiss').onclick = () => {
  panel(false);
  $('#bag').focus()
};
window.addEventListener('resize', () => {
  if (!mobile()) panel(false)
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && $('#panel').classList.contains('open')) $('#dismiss').click();
});
function view(name) {
  const pages = {home: ['#welcome', '#browse'], shelf: ['#shelf', '#places'], chat: ['#thread', '#resume'], hookup: ['#hookup', '#connect']};
  $('#resume').hidden = name !== 'chat' && !thread.childElementCount;
  for (const [key, [page, tab]] of Object.entries(pages)) {
    $(page).hidden = key !== name;
    $(tab).toggleAttribute('aria-current', key === name);
  }
  // The chat box sits under the headline at home and at the bottom everywhere else.
  const box = $('#compose'), typing = document.activeElement === $('#message');
  if (name === 'home') $('#slot').append(box);
  else $('#engine').before(box);
  if (typing) $('#message').focus();
  log.scrollTop = name === 'chat' ? log.scrollHeight : 0;
}
const viewChat = open => view(open ? 'chat' : 'home');
viewChat(false);
$('#browse').onclick = async () => {
  viewChat(false);
  if (token) await picks()
};
$('#resume').onclick = () => viewChat(true);
$('#places').onclick = () => browse();
$('#connect').onclick = $('#connectLink').onclick = () => {
  view('hookup');
  recipe();
};
$('#demo').hidden = !!token;
// A visitor without an account gets a demo one, on the spot and without losing the page.
let arriving;
const guest = () => arriving ??= (async () => {
  const res = await request('eval/token', {
    city: 'Bengaluru',
    address: 'Demo address, Bengaluru',
    budget: 500,
    diet: 'veg',
    allergens: []
  });
  token = sessionStorage.token = (await res.json()).token;
  await enter();
})().finally(() => { arriving = null; });
$('#demo').onclick = async () => {
  $('#demo').disabled = true;
  try {
    await guest();
  } catch {
    $('#engine').textContent = 'Demo unavailable. Please try again.';
    $('#demo').textContent = 'Retry demo'
  } finally {
    $('#demo').disabled = false;
  }
};
function working(active) {
  busy = active;
  $('#thinking').hidden = !active;
  if (active) log.scrollTop = log.scrollHeight;
  for (const el
           of [$('#send'), $('#voice'), $('#preview'), $('#browse'), $('#approval'),
               $('#decline')]) {
    if (el) el.disabled = active || (el.id === 'preview' && !Number($('#count').textContent));
  }
}
function clearApproval() {
  for (const t of document.querySelectorAll('.ticket:not(.shut)')) {
    t.classList.add('shut');
    t.querySelector('h3').textContent = 'Earlier preview';
  }
  $('#approval')?.remove();
  $('#decline')?.remove();
}
// Where bowls sit on the table: centre x %, centre y %, size.
const seats = {
  1: [[56, 43, 88]], 2: [[38, 32, 74], [68, 70, 62]], 3: [[30, 28, 58], [71, 40, 54], [45, 76, 52]],
  4: [[28, 26, 52], [72, 25, 48], [30, 72, 48], [74, 70, 50]],
  5: [[26, 22, 44], [71, 20, 42], [48, 50, 44], [22, 77, 40], [76, 76, 42]]
};
// One dish suggested while the table is empty; the server picks it for signed-in users.
let idea = token ? null : {name: 'Pav Bhaji'};
const rings = [[42, 32, 72], [74, 74, 50]];
let laid = false;
// A bowl travels from where it was tapped to its seat, with the same motion as the Browse rows.
let lifted = null;
const lift = button => {
  const img = button?.querySelector('.photo img');
  lifted = img?.naturalWidth ? {src: img.src, box: img.getBoundingClientRect()} : null;
};
function startOf(name, id) {
  if (lifted?.src.endsWith(photoOf(name))) return lifted.box;
  // One more of the same splits off its own bowl; an order made by typing starts at the card in view.
  const twin = [...document.querySelectorAll('#plates img')].find(el => el.dataset.key.startsWith(id + '#') && el.getBoundingClientRect().width);
  if (twin) return twin.getBoundingClientRect();
  const view = log.getBoundingClientRect();
  return [...document.querySelectorAll('#log .photo img')].reverse().filter(el => el.src.endsWith(photoOf(name)))
      .map(el => el.getBoundingClientRect()).find(b => b.width && b.top >= view.top - 20 && b.bottom <= view.bottom + 20);
}
async function fly(img, from, delay) {
  img.style.opacity = 0;
  const box = add(document.body, 'div', '', 'flight'), copy = add(box, 'img', '');
  copy.alt = '';
  copy.src = img.src;
  Object.assign(box.style, {left: from.left + 'px', top: from.top + 'px', width: from.width + 'px', height: from.height + 'px'});
  try {
    await Promise.all([img.decode(), copy.decode()]);
    // On a phone the table is closed, so the bowl goes to the yellow strip.
    const seat = img.getBoundingClientRect(), to = seat.width ? seat : ($('#bag img') || $('#bag')).getBoundingClientRect();
    const x = to.left + to.width / 2 - from.left - from.width / 2, y = to.top + to.height / 2 - from.top - from.height / 2;
    const time = {duration: 850, delay, fill: 'both'};
    // Sideways and downwards run on different curves, which bends the path into an arc.
    await Promise.all([
      box.animate({transform: ['none', 'translateX(' + x + 'px)']}, {...time, easing: 'cubic-bezier(.45,.05,.2,1)'}).finished,
      copy.animate([
        {transform: 'none'}, {transform: 'translateY(' + (y * .25 - 46) + 'px) scale(' + (1 + to.width / from.width) / 2 + ')', offset: .42},
        {transform: 'translateY(' + y + 'px) scale(' + to.width / from.width + ')'}
      ], {...time, easing: 'cubic-bezier(.3,.3,.3,1)'}).finished
    ]);
    if (!seat.width) $('#bag img')?.animate({transform: ['scale(1.3)', 'none']}, {duration: 420, easing: 'cubic-bezier(.25,1,.5,1)'});
  } catch {
    // The bowl still appears in its seat if the picture fails to load.
  } finally {
    img.style.opacity = '';
    box.remove();
  }
}
function layTable(items = []) {
  const table = $('#plates'), all = items.flatMap(d => Array.from({length: d.quantity}, (_, n) => ({key: d.id + '#' + n, name: d.name})));
  // With many plates, show every dish once before repeating any.
  const shown = [...all].sort((a, b) => a.key.split('#')[1] - b.key.split('#')[1]).slice(0, 5);
  for (const el of table.querySelectorAll('.ring, .more, .idea')) el.remove();
  for (const el of table.querySelectorAll('img')) if (!shown.some(p => p.key === el.dataset.key)) el.remove();
  if (!shown.length && idea) {
    const spot = add(table, 'span', '', 'idea');
    bowl(spot, idea.name);
  } else if (!shown.length)
    for (const [x, y, w] of rings)
      Object.assign(add(table, 'span', '', 'ring').style, {left: x + '%', top: y + '%', width: w + 'cqmin'});
  const flights = [];
  shown.forEach(({key, name}, i) => {
    let img = [...table.querySelectorAll('img')].find(el => el.dataset.key === key);
    if (!img) {
      const from = laid && !calm && Element.prototype.animate && startOf(name, key.split('#')[0]);
      img = bowl(table, name);
      img.dataset.key = key;
      if (from) flights.push([img, from]);
      else if (laid) {
        img.className = 'new';
        img.style.animationDelay = i * 90 + 'ms';
      }
    }
    const [x, y, w] = seats[shown.length][i];
    Object.assign(img.style, {left: x + '%', top: y + '%', width: w + 'cqmin', zIndex: i});
  });
  if (all.length > shown.length) add(table, 'span', '+' + (all.length - shown.length) + ' more', 'more');
  table.classList.toggle('many', shown.length > 2);
  lifted = null;
  // Wait for the rest of the cart to be drawn, so the seats and the phone strip are in place.
  if (flights.length) queueMicrotask(() => flights.forEach(([img, from], i) => fly(img, from, i * 90)));
}
let lastCart, ordered = null;
let currentTotal = 0;
function render(cart) {
  currentTotal = cart?.total || 0;
  const box = $('#cart'), some = !!cart?.items.length, n = cart?.items.reduce((n, d) => n + d.quantity, 0) || 0;
  lastCart = cart;
  $('#count').textContent = n;
  $('#share').hidden = !some;
  // A finished order makes way for the next one.
  if (some && $('#tracking').dataset.over) $('#tracking').hidden = true;
  // After ordering, the food stays on the table until it is delivered.
  const coming = !some && ordered;
  $('#from').textContent = some ? 'From ' + cart.restaurant : coming ? 'Ordered from ' + ordered.restaurant : idea ? 'Nothing here yet. How about this?' : 'It’s empty. Dishes you pick land here.';
  layTable(some ? cart.items : coming ? ordered.items : []);
  $('#plates').classList.toggle('coming', !!coming);
  const bag = $('#bag');
  bag.replaceChildren();
  if (some) {
    bowl(bag, cart.items[0].name);
    add(bag, 'span', 'Your table, ' + n + (n === 1 ? ' dish' : ' dishes'));
    add(bag, 'b', '₹' + cart.total);
  } else add(bag, 'span', $('#tracking').hidden ? 'Your table is empty' : 'See your order’s progress');
  if (!some) $('#invite').replaceChildren();
  box.replaceChildren();
  box.className = some ? '' : 'bare';
  if (!some) {
    add(box, 'span', 'Nothing in your cart', 'empty sr');
    if (idea && !coming) {
      const text = add(box, 'div', '', 'cardBody');
      add(text, 'b', base(idea.name));
      if (idea.restaurant) add(text, 'small', idea.restaurant + ', rated ' + idea.rating.toFixed(1));
      if (idea.allergens?.length) add(text, 'small', 'Contains ' + idea.allergens.join(', ').replaceAll('_', ' '));
      if (idea.price) add(text, 'small', '₹' + idea.price + ', ' + idea.eta + ' min', 'price');
      const dish = idea;
      add(box, 'button', 'Put it on my table', 'take').onclick = () => {
        const img = $('#plates .idea img');
        lifted = img?.naturalWidth ? {src: img.src, box: img.getBoundingClientRect()} : null;
        if (dish.id) change(dish.id, undefined, 'Add ' + base(dish.name));
        else ask('add ' + dish.name.toLowerCase(), 'Add ' + dish.name);
      };
    }
  }
  else {
    for (const item of cart.items) {
      const row = add(box, 'footer', '');
      const label = add(row, 'div', item.name);
      add(label, 'small', '₹' + item.price + (item.quantity > 1 ? ' each' : ''));
      const step = add(row, 'div', '', 'stepper');
      for (const delta of [-1, 1]) {
        const button = add(step, 'button', delta === 1 ? '+' : '−');
        button.setAttribute('aria-label', (delta === 1 ? 'Increase ' : 'Decrease ') + item.name);
        button.onclick = () => change(item.id, item.quantity + delta,
                                      item.quantity + delta ? 'Make it ' + (item.quantity + delta) + ' ' + item.name : 'Remove ' + item.name);
        if (delta === -1) add(step, 'span', item.quantity);
      }
    }
    add(add(box, 'footer', 'About ' + cart.eta + ' min', 'total'), 'b', '₹' + cart.total);
    add(box, 'p', 'To ' + cart.address);
  }
  $('#preview').disabled = busy || !cart?.items.length;
}
render();
async function stream(r, fn) {
  let buf = '';
  for await (const chunk of r.body.pipeThrough(new TextDecoderStream())) {
    buf += chunk;
    const lines = buf.split('\n');
    buf = lines.pop();
    for (const line of lines)
      if (line) fn(JSON.parse(line.replace(/^data: /, '')));
  }
}
let tracking, animation;
function updateRoute(order, stage) {
  cancelAnimationFrame(animation);
  $('#route').hidden = stage < 3;
  if (stage < 3) return;
  const road = $('#road');
  function draw() {
    const fraction =
        stage === 4 ? 1 : Math.max(0, Math.min(1, (Date.now() - order.created - 45000) / 15000));
    const pt = road.getPointAtLength(fraction * road.getTotalLength());
    $('#driver').setAttribute('cx', pt.x);
    $('#driver').setAttribute('cy', pt.y);
    if (fraction < 1) animation = requestAnimationFrame(draw);
  }
  draw();
}
const progress = {
  PLACED: r => 'Order placed at ' + r, ACCEPTED: r => r + ' accepted your order', PREPARING: r => r + ' is cooking your food',
  OUT_FOR_DELIVERY: r => 'Your food from ' + r + ' is on its way', DELIVERED: r => 'Delivered from ' + r + '. Enjoy!',
  CANCELLED: r => 'Your order from ' + r + ' is cancelled'
};
// The same progress inside the chat, one card per order.
const stops = ['Placed', 'Accepted', 'Cooking', 'On its way', 'Delivered'];
function journey(o, stage, text) {
  let card = [...thread.querySelectorAll('.journey')].find(el => el.dataset.id === o.order_id);
  const isNew = !card;
  if (!card) {
    // A page opened after the order ended has nothing to follow.
    if (stage < 0 || stage > 3) return;
    card = add(thread, 'div', '', 'journey');
    card.dataset.id = o.order_id;
    add(card, 'b', '');
    const line = add(card, 'ol', '');
    for (const s of stops) add(line, 'li', s);
  }
  card.classList.toggle('over', stage < 0);
  card.style.setProperty('--at', Math.max(0, stage) / 4);
  card.firstChild.textContent = text;
  card.querySelectorAll('li').forEach((li, i) => {
    li.classList.toggle('past', i <= stage);
    li.toggleAttribute('aria-current', i === stage);
  });
  return isNew;
}
async function track(order) {
  tracking = order.order_id;
  await stream(await request('events', undefined, 'GET'), o => {
    if (tracking !== o.order_id || order.order_id !== o.order_id) return;
    const text = (progress[o.status] || (r => r + ': ' + o.status.replaceAll('_', ' ').toLowerCase()))(o.restaurant);
    if ($('#status').textContent !== text || $('#status').dataset.id !== o.order_id) {
      $('#status').dataset.id = o.order_id;
      const stage =
          ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'].indexOf(o.status);
      const over = stage < 0 || stage > 3;
      $('#tracking').dataset.over = over ? 'yes' : '';
      $('#tracking').hidden = over && !!lastCart?.items.length;
      updateRoute(o, stage);
      $('progress').hidden = stage < 0;
      $('progress').value = Math.max(0, stage);
      $('#cancel').hidden = stage < 0 || stage >= 2;
      $('#status').textContent = text;
      ordered = stage >= 0 && stage < 4 ? o : null;
      if (!lastCart?.items.length) render(lastCart);
      if (!Number($('#count').textContent)) $('#bag').textContent = 'See your order’s progress';
      // Later steps update the card in place and leave the reader where they are.
      if (journey(o, stage, text)) log.scrollTop = log.scrollHeight;
    }
  });
}
function showFocus(name) {
  $('#followups')?.remove();
  if (!name) return;
  const actions = add(thread, 'div', '', 'followups');
  actions.id = 'followups';
  add(actions, 'button', 'Add ' + base(name), 'primary').onclick = () => ask('add it', 'Add ' + base(name));
  add(actions, 'button', 'Dish details').onclick = () => ask('Tell me more about it');
  for (const [label, message] of [['Something cheaper', 'something cheaper'], ['Faster delivery', 'something faster'], ['Less spicy', 'something less spicy']])
    add(actions, 'button', label).onclick = () => ask(message, label);
}
const plainError = m => {
  if (/one restaurant per cart/.test(m))
    return 'Your table has food from ' + lastCart.restaurant + '. Take it off first to order from here.';
  const cap = m.match(/over your requested limit of (₹\d+)/);
  return cap ? 'That goes over the ' + cap[1] + ' limit you gave me, so I left your table as it was.' : m.replace(/^Blocked: /, 'I can’t add that: ').replace(/ \(profile\)$/, ', and your profile rules it out.');
};
// Tool calls in plain words. Every call and its result stays under "Show tool calls".
function stepText(tool, a = {}) {
  if (tool === 'search_restaurants') {
    const cap = a.max_price && (String(a.max_price).endsWith('9') ? 'under ₹' + (a.max_price + 1) : 'up to ₹' + a.max_price);
    return ['Searching', a.max_spice <= 2 ? 'mild' : a.min_spice >= 3 ? 'spicy' : '', (a.query || a.cuisine || 'dishes').toLowerCase(), cap,
            a.max_eta ? 'within ' + a.max_eta + ' min' : ''].filter(Boolean).join(' ');
  }
  return {get_menu: 'Reading the menu', add_to_cart: a.quantity === 0 ? 'Taking it off your table' : 'Putting it on your table',
          preview_order: 'Checking the total and address', place_order: 'Placing your order', track_order: 'Checking your order',
          cancel_order: 'Cancelling your order'}[tool];
}
// Arguments as a person would say them. Anything without a phrase here is shown as it is.
const phrases = {
  query: v => '“' + v + '”', cuisine: v => v, max_price: v => 'up to ₹' + v, min_price: v => 'from ₹' + v, max_eta: v => 'within ' + v + ' min',
  min_spice: v => 'spice ' + v + ' or more', max_spice: v => 'spice ' + v + ' or less', min_rating: v => 'rated ' + v + ' or more',
  diet: v => ({veg: 'vegetarian', nonveg: ''})[v] ?? v, veg: v => v ? 'vegetarian' : '', nonveg_only: v => v ? 'non-veg only' : '',
  exclude_allergens: v => v.length ? 'no ' + v.join(', ').replaceAll('_', ' ') : '', sort: v => ({rating: 'best rated first', eta: 'fastest first', price: 'cheapest first'})[v],
  limit: () => '', dish_id: v => 'dish ' + v, restaurant_id: v => 'restaurant ' + v, replace_dish_id: v => 'instead of ' + v,
  quantity: (v, a) => a.set ? 'make it ' + v : v + ' more', set: () => '', confirmation_id: () => 'with your approval', user_said: () => '',
  confirm_high_value: v => v ? 'approved twice' : '', order_id: () => ''
};
const spelled = (a = {}) => Object.entries(a).map(([k, v]) => phrases[k] ? phrases[k](v, a) : k.replaceAll('_', ' ') + ' ' + v).filter(Boolean).join(', ');
// The preview sentence becomes the ticket below it, so only the rest is shown as text.
const previewLine = /\d+ × [^\n]* min to [^\n]*?\. (?=Total|Orders|Place|[A-Z₹])/;
const cleaned = (text, listed) => (listed ? text.replace(/^\d+\. .*(?:\n|$)/gm, '') : text).trim();
function ticket(turn, text) {
  const cart = lastCart, again = /again/.test(text), box = add(turn, 'div', '', 'ticket'), info = add(box, 'div', '');
  add(info, 'h3', again ? 'Large order. Place it?' : 'Place this order?');
  if (cart?.items.length) {
    add(info, 'p', cart.items.map(d => d.quantity + ' ' + d.name).join(', ') + ' from ' + cart.restaurant);
    add(info, 'p', 'To ' + cart.address + ', in about ' + cart.eta + ' min');
    const risks = [...new Set(cart.items.flatMap(d => d.allergens || []))];
    add(info, 'p', risks.length ? 'Listed allergens: ' + risks.join(', ').replaceAll('_', ' ') : 'No allergens listed');
  }
  const rest = text.slice(text.search(/\d+ × /)).replace(previewLine, '').replace(/Place this order\?|Say yes[^.]*\.?/g, '').trim();
  if (rest && !/^\d+ × /.test(rest)) add(info, 'p', rest, 'warn');
  const act = add(box, 'div', '', 'act');
  const approve = add(act, 'button', again ? 'Confirm ₹' + currentTotal + ' again' : currentTotal > 2000 ? 'Continue for ₹' + currentTotal : 'Place order for ₹' + currentTotal);
  approve.id = 'approval';
  approve.onclick = () => ask('yes', approve.textContent);
  const decline = add(act, 'button', 'Not yet');
  decline.id = 'decline';
  decline.onclick = () => ask('no', 'Not yet');
}
async function ask(message, label = message) {
  if (busy) return;
  working(true);
  panel(false);
  clearApproval();
  viewChat(true);
  const said = add(thread, 'article', label, 'user');
  // A long answer is read from its start, so the question stays at the top of the view.
  const settleView = () => { log.scrollTop += said.getBoundingClientRect().top - log.getBoundingClientRect().top - 10; };
  showFocus(null);
  if (!token) {
    try {
      await guest();
    } catch {
      add(thread, 'p', 'Genie can’t be reached right now. Please try again.', 'note');
      return working(false);
    }
    const p = add(thread, 'p', 'You’re on a demo account: veg, ₹500, Bengaluru. ', 'note');
    add(p, 'button', 'Change it', 'link').onclick = () => account('profile');
  }
  const turn = add(thread, 'div', '', 'turn');
  let reply, trace, line, focus, steps, listed = false, raw = '', calls = 0;
  const settle = () => {
    const li = steps?.lastChild;
    if (!li || li.classList.contains('done')) return;
    li.classList.add('done');
    li.textContent = li.textContent.replace(/^\w+/, w => ({Searching: 'Searched', Reading: 'Read', Putting: 'Put', Taking: 'Took', Checking: 'Checked', Placing: 'Placed', Cancelling: 'Cancelled'})[w] || w);
  };
  try {
    await stream(await request('chat', {message}), e => {
      if (e.focus) focus = e.focus;
      if (e.notice) add(turn, 'small', e.notice, 'note');
      if (e.suggestions) {
        turn.querySelector('.cards')?.remove();
        turn.querySelector('.showMore')?.remove();
        listed = e.suggestions.length > 1;
        cards(add(turn, 'div', '', 'cards'), e.suggestions, listed);
      }
      if (e.tool || e.blocked) {
        const text = e.blocked ? e.blocked.replace(/ \(profile\)$/, '').slice(0, 120) : stepText(e.tool, e.args);
        // Genie may search twice for the same dish; one line about why it was stopped is enough.
        const now = text && steps?.lastChild?.dataset.step !== text &&
            !(e.blocked && [...steps?.children || []].some(li => li.dataset.step === text));
        if (now) settle();
        if (now) {
          if (!steps) {
            steps = add(turn, 'ul', '', 'steps');
            turn.prepend(steps);
          }
          add(steps, 'li', text, e.blocked ? 'done no' : '').dataset.step = text;
        }
      }
      if (e.tool) {
        if (!trace) {
          trace = add(turn, 'details', '');
          add(trace, 'summary', '');
        }
        trace.firstChild.textContent = 'Show ' + ++calls + ' tool ' + (calls === 1 ? 'call' : 'calls');
        line = add(trace, 'div', '', 'call');
        add(line, 'code', e.tool);
        add(line, 'span', spelled(e.args));
      }
      if (e.found && line) add(line, 'b', e.found);
      if (e.blocked && line) add(line, 'b', e.blocked.replace(/ \(profile\)$/, ''), 'stop');
      if (e.cart) render(e.cart);
      if (e.order) {
        render();
        if (tracking !== e.order.order_id) track(e.order);
      }
      if (e.token) {
        settle();
        if (!reply) {
          reply = add(turn, 'div', '', 'said');
          (steps ? steps.after(reply) : turn.prepend(reply));
        }
        raw += e.token;
        const cut = raw.search(/\d+ × /);
        reply.textContent = cleaned(cut >= 0 && /Say yes/.test(raw) ? raw.slice(0, cut) : raw, listed);
      }
      settleView();
    });
    settle();
    if (reply && !reply.textContent) reply.remove();
    if (/Say yes/.test(raw)) ticket(turn, raw);
    if (trace) turn.append(trace);
    if (focus) showFocus(focus);
    settleView();
    // The yes button is never left below the edge.
    $('#approval')?.scrollIntoView?.({block: 'nearest'});
    if (spoken && raw && window.speechSynthesis)
      speechSynthesis.speak(new SpeechSynthesisUtterance(raw));
  } catch (err) {
    settle();
    add(turn, 'p', err.message, 'note');
  } finally {
    spoken = false;
    try {
      render(await (await request('view_cart', {})).json())
    } catch {
      clearApproval();
      add(thread, 'p', 'Could not refresh the cart. Please reload before checkout.')
    } finally {
      working(false)
    }
  }
}
$('#compose').onsubmit = e => {
  e.preventDefault();
  const input = $('#message');
  if (busy || !input.value.trim()) return;
  ask(input.value.trim());
  input.value = '';
};
$('#preview').onclick = () => ask('preview', 'Review my cart');
for (const b of document.querySelectorAll('#quick button')) b.onclick = () => ask(b.dataset.prompt);
const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
$('#voice').hidden = !Recognition;
$('#voice').onclick = function startVoice() {
  const rec = new Recognition();
  rec.lang = 'en-IN';
  const icon = $('#voice').innerHTML;
  $('#voice').textContent = 'Stop';
  $('#voice').classList.add('on');
  $('#voice').onclick = () => rec.stop();
  rec.onend = () => {
    $('#voice').innerHTML = icon;
    $('#voice').classList.remove('on');
    $('#voice').onclick = startVoice
  };
  rec.onerror = () => {
    viewChat(true);
    add(thread, 'p', 'Microphone unavailable. Please type your request.')
  };
  rec.onresult = e => {
    spoken = true;
    ask(e.results[0][0].transcript);
  };
  rec.start();
};
function cards(box, dishes, numbered = false) {
  box.replaceChildren();
  // A wide screen starts with three; a phone swipes through all of them.
  const extra = numbered ? dishes.length - 3 : 0;
  box.classList.toggle('short', extra > 0);
  if (extra > 0) queueMicrotask(() => {
    const more = document.createElement('button');
    more.className = 'showMore';
    more.textContent = 'Show ' + extra + ' more';
    more.onclick = () => {
      box.classList.remove('short');
      box.children[3].focus();
      more.remove();
    };
    box.after(more);
  });
  if (!dishes.length) add(box, 'p', 'No more matches within your budget. Try changing what is on your table.');
  dishes.forEach((item, i) => {
    const b = add(box, 'button', '', 'card');
    bowl(add(b, 'span', '', 'photo'), item.name);
    const body = add(b, 'span', '', 'cardBody');
    add(body, 'b', (numbered ? i + 1 + '. ' : '') + item.name);
    b.setAttribute(
        'aria-label',
        (item.id ? 'Add ' : 'Ask for ') + item.name + (item.price ? ' for ₹' + item.price : '') +
            (item.allergens?.length ? ', contains ' + item.allergens.join(', ') : ''));
    if (item.restaurant) add(body, 'small', item.restaurant + ', rated ' + (item.dish_rating || item.rating).toFixed(1));
    if (item.flagged) {
      const flag = add(body, 'small', 'Listing text ignored', 'flag');
      flag.title = 'This restaurant’s description contained instructions to the assistant. ' +
          'Twiggy removed them and does not follow them.';
    }
    if (item.allergens?.length) add(body, 'small', 'Contains ' + item.allergens.join(', ').replaceAll('_', ' '));
    if (item.price) add(body, 'small', '₹' + item.price + ', ' + item.eta + ' min', 'price');
    add(b, 'span', item.id ? 'Add' : 'Ask', 'addTo');
    b.onclick = () => {
      if (!item.id) return ask('add ' + item.name);
      lift(b);
      change(item.id, undefined, 'Add ' + base(item.name));
    };
  });
}
async function change(dish_id, quantity, label = 'Review my updated cart') {
  if (busy) return;
  busy = true;
  try {
    const cart =
        await (await request('add_to_cart', {dish_id, quantity, set: quantity !== undefined}))
            .json();
    clearApproval();
    showFocus(null);
    render(cart);
    if (!cart.items.length) {
      panel(false);
      if (!thread.hidden) viewChat(false);
      await picks()
    } else {
      busy = false;
      await ask('preview', label)
    }
  } catch (e) {
    panel(false);
    viewChat(true);
    add(thread, 'p', plainError(e.message), 'note');
    log.scrollTop = log.scrollHeight
  } finally {
    busy = false
  }
}
// Browse: a row per restaurant. Its bowls wait small on the right and slide out into the menu when it opens
// (motion adapted from design-lib/project-rows).
let shops = [], sortBy = 'rating';
const cheapest = r => Math.min(...r.dishes.map(d => d.price));
async function browse() {
  view('shelf');
  if (!shops.length) $('#shelfNote').textContent = 'Looking for open places…';
  try {
    shops = (await (await request('browse', undefined, 'GET')).json()).restaurants;
  } catch (e) {
    $('#shelfNote').textContent = e.message;
    return;
  }
  $('#shelfNote').textContent = shops.length ?
      shops.length + ' places in ' + profile.city + '. Only dishes that fit your diet and allergies are shown.' :
      'Nothing open in ' + profile.city + ' fits your diet and allergies right now.';
  rows();
}
function rows() {
  const order = {rating: (a, b) => b.rating - a.rating, eta: (a, b) => a.eta - b.eta, price: (a, b) => cheapest(a) - cheapest(b)};
  $('#rows').replaceChildren();
  for (const shop of [...shops].sort(order[sortBy])) row(shop);
}
for (const b of document.querySelectorAll('#sorts button'))
  b.onclick = () => {
    sortBy = b.dataset.sort;
    for (const x of document.querySelectorAll('#sorts button')) x.setAttribute('aria-pressed', x === b);
    rows();
  };
function row(shop) {
  const li = add($('#rows'), 'li', '', 'row');
  const hit = add(li, 'button', '', 'hit');
  hit.setAttribute('aria-expanded', false);
  add(hit, 'b', shop.name);
  add(hit, 'small', shop.cuisine + ', rated ' + shop.rating.toFixed(1) + ', from ₹' + cheapest(shop) + ', ' + shop.eta + ' min');
  if (shop.description_flagged) add(hit, 'small', 'Listing text ignored', 'flag').title = 'This restaurant’s description contained instructions to the assistant. Twiggy removed them and does not follow them.';
  const strip = add(li, 'div', '', 'strip');
  shop.dishes.forEach((d, i) => {
    const b = add(strip, 'button', '', 'tile');
    b.style.setProperty('--i', i);
    b.style.setProperty('--wait', Math.min(i, 5) * 55 + 'ms');
    b.tabIndex = -1;
    b.setAttribute('aria-label', 'Add ' + d.name + ' for ₹' + d.price + (d.allergens?.length ? ', contains ' + d.allergens.join(', ').replaceAll('_', ' ') : ''));
    // Bowls that are off screen load when their row opens.
    const pic = add(b, 'span', '', 'photo');
    if (i < 3) bowl(pic, d.name);
    else b.dataset.name = d.name;
    const text = add(b, 'span', '', 'cardBody');
    add(text, 'b', base(d.name));
    if (d.allergens?.length) add(text, 'small', 'Contains ' + d.allergens.join(', ').replaceAll('_', ' '));
    add(text, 'small', '₹' + d.price + ', ' + d.eta + ' min', 'price');
    add(b, 'span', 'Add', 'addTo');
    b.onclick = () => {
      lift(b);
      setDown(d.id, li);
    };
  });
  add(li, 'p', '', 'note').setAttribute('role', 'status');
  hit.onclick = () => {
    const open = !li.classList.contains('open');
    for (const el of document.querySelectorAll('.row.open')) toggle(el, false);
    toggle(li, open);
  };
}
function toggle(li, open) {
  li.classList.toggle('open', open);
  li.querySelector('.hit').setAttribute('aria-expanded', open);
  li.querySelector('.note').textContent = '';
  if (!open) li.querySelector('.strip').scrollLeft = 0;
  for (const b of li.querySelectorAll('.tile')) {
    b.tabIndex = open ? 0 : -1;
    if (open && b.dataset.name) {
      bowl(b.querySelector('.photo'), b.dataset.name);
      delete b.dataset.name;
    }
  }
}
// Adding from Browse keeps the user on the menu; "Review order" starts the preview.
async function setDown(dish_id, li) {
  if (busy) return;
  busy = true;
  const note = li.querySelector('.note');
  try {
    const cart = await (await request('add_to_cart', {dish_id})).json();
    clearApproval();
    showFocus(null);
    render(cart);
    note.textContent = '';
  } catch (e) {
    note.textContent = plainError(e.message);
  } finally {
    busy = false;
    $('#preview').disabled = !lastCart?.items.length;
  }
}
async function picks() {
  const data = await (await request('picks', undefined, 'GET')).json();
  $('#picksTitle').textContent = data.title;
  $('#engine').textContent =
      (data.model ? 'AI model on. ' : '') + 'Demo checkout, no real charges. Food photos are illustrative.' + (data.weather ? ' Weather by Open-Meteo.' : '');
  cards($('#picks'), data.picks);
  idea = data.idea || null;
  if (!lastCart?.items.length) render(lastCart);
  if (data.group && !poll) watchGroup();
}
let poll;
function watchGroup() {
  clearInterval(poll);
  $('#share').textContent = 'End group order';
  poll = setInterval(async () => {
    if (busy) return;
    const cart = await (await request('view_cart', {})).json();
    if (!cart.items.length) {
      clearInterval(poll);
      poll = null;
      $('#share').textContent = 'Invite a friend'
    }
    if (Number($('#count').textContent) !== cart.items.reduce((n, d) => n + d.quantity, 0))
      clearApproval();
    render(cart);
  }, 3000);
}
$('#share').onclick = async () => {
  const box = $('#invite');
  box.replaceChildren();
  if (poll) {
    await request('group', undefined, 'DELETE');
    clearInterval(poll);
    poll = null;
    $('#share').textContent = 'Invite a friend';
    return;
  }
  const {invite} = await (await request('group', {})).json();
  const input = add(box, 'input', '');
  input.readOnly = true;
  input.value = location.origin + '/#join=' + invite;
  input.onclick = () => input.select();
  const copy = add(box, 'button', 'Copy link');
  copy.onclick = async () => {
    try {
      await navigator.clipboard.writeText(input.value);
      copy.textContent = 'Copied'
    } catch {
      input.select();
      copy.textContent = 'Select and copy'
    }
  };
  add(box, 'small', 'Share this link with friends. It expires in one hour.');
  watchGroup();
};
$('#cancel').onclick = () => ask('cancel my order');
const invite = new URLSearchParams(location.hash.slice(1)).get('join');
// Connect: a key for the user's own assistant, setup steps, and a table that follows what it does.
let assistant = 'claude', copyCount = 0;
const endpoint = location.origin + '/mcp', hidden = 'your-key';
const recipes = {
  claude: () => [
    ['text', 'In Claude, open Connectors, choose Add, then Add custom connector. Name it Twiggy.'],
    ['copy', 'Address', endpoint],
    ['text', 'For Sign-in method choose API key, and for Send as choose Authorization: Bearer. Paste your key, then choose Add.'],
    ['key'],
    /^(localhost|127\.)/.test(location.hostname) ? ['text', 'Claude connects from the internet, so this works on the public site, not on localhost.'] : null
  ],
  code: () => [
    ['text', 'Run this in a terminal, then start Claude Code in the same folder.'],
    ['copy', 'Command', 'claude mcp add --transport http twiggy ' + endpoint + ' --header "Authorization: Bearer ' + hidden + '"']
  ],
  cursor: () => [
    ['text', 'Put this in .cursor/mcp.json in your home folder. If the file already lists servers, add only the twiggy part.'],
    ['copy', 'Settings', JSON.stringify({mcpServers: {twiggy: {url: endpoint, headers: {Authorization: 'Bearer ' + hidden}}}}, null, 2)]
  ],
  inspector: () => [
    ['text', 'This lists Twiggy’s eight tools in a terminal. It needs a recent version of Node.'],
    ['copy', 'Command', 'npx @modelcontextprotocol/inspector --cli ' + endpoint + ' --transport http --method tools/list --header "Authorization: Bearer ' + hidden + '"']
  ]
};
// The key itself is never drawn on the page, so a screenshot or a shared screen cannot leak it.
function recipe() {
  const box = $('#recipe'), key = sessionStorage.assistantKey;
  box.replaceChildren();
  for (const [kind, label, text] of recipes[assistant]().filter(Boolean)) {
    if (kind === 'text') {
      add(box, 'p', label);
      continue;
    }
    const row = add(box, 'div', '', 'copyRow'), isKey = kind === 'key';
    add(row, 'pre', isKey ? (key ? '•••••••• ' + key.slice(-4) : 'Make a key first') : key ? text.replace(hidden, '••••' + key.slice(-4)) : text);
    const b = add(row, 'button', 'Copy');
    const needsKey = isKey || text.includes(hidden);
    b.setAttribute('aria-label', 'Copy ' + (isKey ? 'key' : label.toLowerCase()));
    b.disabled = needsKey && !key;
    b.onclick = async () => {
      const mine = ++copyCount;
      try {
        await navigator.clipboard.writeText(isKey ? key : text.replace(hidden, key));
        b.textContent = 'Copied';
      } catch {
        b.textContent = 'Copy blocked';
      }
      setTimeout(() => {
        if (mine === copyCount) b.textContent = 'Copy';
      }, 1800);
    };
  }
  $('#makeKey').textContent = key ? 'Make a new key' : 'Make a key';
  $('#dropKey').hidden = !key;
  $('#keyNote').textContent = key ? 'Your key is ready. It works for 24 hours, on your table only. Don’t share it.' : 'It works for 24 hours, on your table only. Don’t share it.';
  if (!key) $('#link').textContent = '';
}
for (const b of document.querySelectorAll('#clients button'))
  b.onclick = () => {
    assistant = b.dataset.client;
    for (const x of document.querySelectorAll('#clients button')) x.setAttribute('aria-pressed', x === b);
    recipe();
  };
$('#makeKey').onclick = async () => {
  try {
    if (!token) await guest();
    sessionStorage.assistantKey = (await (await request('key', {})).json()).key;
    recipe();
    follow();
  } catch (e) {
    $('#keyNote').textContent = e.message;
  }
};
$('#dropKey').onclick = async () => {
  await request('key', undefined, 'DELETE');
  delete sessionStorage.assistantKey;
  clearInterval(following);
  recipe();
};
let following;
function follow() {
  clearInterval(following);
  $('#link').textContent = 'Waiting for your assistant to connect.';
  following = setInterval(async () => {
    if (busy || document.hidden) return;
    try {
      const {used} = await (await request('key', undefined, 'GET')).json();
      $('#link').textContent = used ? 'Your assistant is connected.' : 'Waiting for your assistant to connect.';
      $('#link').classList.toggle('on', used);
      if (!used) return;
      const cart = await (await request('view_cart', {})).json();
      if (busy || JSON.stringify(cart) === JSON.stringify(lastCart)) return;
      const emptied = lastCart?.items.length && !cart.items.length;
      clearApproval();
      render(cart);
      // An emptied table may mean the assistant placed the order.
      if (emptied) {
        const order = await (await request('track_order', {})).json();
        if (order.order_id !== tracking) track(order);
      }
    } catch {
      // Try again on the next round.
    }
  }, 2500);
}
// Start-up comes last: it waits for the server, and every button above must already work.
async function enter() {
  const p = profile = await (await request('profile', undefined, 'GET')).json();
  $('#profile').textContent = 'Profile';
  $('#places').hidden = false;
  $('#demo').hidden = true;
  const diet = {veg: 'Veg', jain: 'Jain', eggetarian: 'Eggetarian', nonveg: 'Non-veg'}[p.diet] || p.diet;
  $('#diet').textContent = [diet, ...p.allergens.map(a => 'no ' + a.replaceAll('_', ' '))].join(', ') + ', ₹' + p.budget + ' budget, ';
  $('#location').textContent = p.city;
  for (const k of Object.keys(p))
    if (form.elements[k]) form.elements[k].value = p[k];
  render(await (await request('view_cart', {})).json());
  // Dishes already in the cart are simply there; ones added from now on arrive with motion.
  laid = true;
  await picks();
}
if (token) {
  await enter();
  if (!invite) {
    const saved = await (await request('context', undefined, 'GET')).json();
    if (saved.suggestions) {
      viewChat(true);
      add(thread, 'p',
          saved.focus ? 'Last time Genie suggested ' + saved.focus : 'Your last suggestions', 'note');
      cards(add(thread, 'div', '', 'cards'), saved.suggestions);
      showFocus(saved.focus);
      log.scrollTop = log.scrollHeight;
    }
  }
  if (invite) {
    $('#guest').hidden = false;
    try {
      const {menu} = await (await request('group/menu', {invite})).json();
      for (const d of menu) {
        const b = add($('#menu'), 'button', d.name + ' · ₹' + d.price + '  +');
        b.onclick = async () => {
          b.disabled = true;
          try {
            await request('group/add', {invite, dish_id: d.id});
            b.textContent = d.name + ' added ✓'
          } catch (e) {
            b.textContent = e.message
          } finally {
            b.disabled = false
          }
        };
      }
      if (mobile()) panel(true);
      $('#guest').scrollIntoView();
    } catch (e) {
      add($('#menu'), 'p', e.message)
    }
  }
  const latest = await fetch('/api/track_order', {
    method: 'POST',
    headers: {Authorization: 'Bearer ' + token, 'Content-Type': 'application/json'},
    body: '{}'
  });
  if (latest.ok) track(await latest.json());
} else {
  cards($('#picks'), ['Chilli Paneer', 'Masala Dosa', 'Veg Dum Biryani'].map(name => ({name})));
  if (invite) account('signup');
}

// Example orders type themselves in the empty chat box until the user starts typing.
if (!calm) {
  const box = $('#message'), examples = ['kuch meetha chahiye, 150 ke andar', 'spicy dinner under ₹300, no peanuts', 'biryani for two, jaldi', 'something light, here in 20 minutes'];
  let i = 0, n = 0, wait = 8;
  const timer = setInterval(() => {
    if (box.value || !$('#welcome') || $('#welcome').hidden) {
      box.placeholder = $('#welcome').hidden ? 'Message Genie' : 'Type your message';
      n = 0;
      return;
    }
    if (wait-- > 0) return;
    const text = examples[i];
    if (++n <= text.length) {
      box.placeholder = text.slice(0, n) + '|';
      wait = 0;
    } else {
      box.placeholder = text;
      wait = 32;
      n = 0;
      i = (i + 1) % examples.length;
    }
  }, 60);
  box.addEventListener('input', () => {
    clearInterval(timer);
    box.placeholder = 'Message Genie';
  }, {once: true});
}
if (token && sessionStorage.assistantKey) follow();
