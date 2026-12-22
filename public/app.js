const $ = s => document.querySelector(s), form = $('#account'), dialog = $('dialog'),
      log = $('#log');
let token = sessionStorage.token, mode, busy = false, spoken = false;
function add(parent, tag, text, cls = '') {
  const el = document.createElement(tag);
  el.textContent = text;
  el.className = cls;
  parent.append(el);
  return el;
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
function viewChat(open) {
  $('#welcome').hidden = open;
  thread.hidden = !open;
  $('#backbar').hidden = !thread.childElementCount && !open;
  $('#browse').hidden = !open;
  $('#resume').hidden = open;
  log.scrollTop = open ? log.scrollHeight : 0;
}
$('#browse').onclick = async () => {
  viewChat(false);
  if (token) await picks()
};
$('#resume').onclick = () => viewChat(true);
$('#demo').hidden = !!token;
$('#demo').onclick = async () => {
  $('#demo').disabled = true;
  try {
    const res = await request('eval/token', {
      city: 'Bengaluru',
      address: 'Demo address, Bengaluru',
      budget: 500,
      diet: 'veg',
      allergens: []
    });
    sessionStorage.token = (await res.json()).token;
    location.reload();
  } catch {
    $('#demo').disabled = false;
    $('#engine').textContent = 'Demo unavailable. Please try again.';
    $('#demo').textContent = 'Retry demo'
  }
};
function working(active) {
  busy = active;
  $('#thinking').hidden = !active;
  for (const el
           of [$('#send'), $('#voice'), $('#preview'), $('#browse'), $('#approval'),
               $('#decline')]) {
    if (el) el.disabled = active || (el.id === 'preview' && !Number($('#count').textContent));
  }
}
function clearApproval() {
  $('#approval')?.remove();
  $('#decline')?.remove();
}
let currentTotal = 0;
function render(cart) {
  currentTotal = cart?.total || 0;
  const box = $('#cart');
  $('#count').textContent = cart?.items.reduce((n, d) => n + d.quantity, 0) || 0;
  $('#share').hidden = !cart?.items.length;
  $('#bag').textContent = cart?.items.length ?
      'View cart · ' + $('#count').textContent + ' · ₹' + cart.total :
      $('#tracking').hidden ? 'View cart · Empty' :
                              'View order progress';
  if (!cart?.items.length) $('#invite').replaceChildren();
  box.replaceChildren();
  if (!cart?.items.length)
    box.append($('#emptyCart').content.cloneNode(true));
  else {
    add(box, 'small', cart.restaurant + ' · ' + cart.eta + ' min');
    for (const item of cart.items) {
      const row = add(box, 'footer', '');
      const label = add(row, 'div', item.name);
      add(label, 'small', item.diet + ' · ₹' + item.price + ' each');
      const step = add(row, 'div', '', 'stepper');
      for (const delta of [-1, 1]) {
        const button = add(step, 'button', delta === 1 ? '+' : '−');
        button.setAttribute('aria-label', (delta === 1 ? 'Increase ' : 'Decrease ') + item.name);
        button.onclick = () => change(item.id, item.quantity + delta);
        if (delta === -1) add(step, 'span', item.quantity);
      }
      add(row, 'b', '₹' + item.price * item.quantity);
    }
    add(add(box, 'footer', 'Total', 'total'), 'b', '₹' + cart.total);
    add(box, 'p', 'Deliver to ' + cart.address);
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
async function track(order) {
  tracking = order.order_id;
  await stream(await request('events', undefined, 'GET'), o => {
    if (tracking !== o.order_id || order.order_id !== o.order_id) return;
    const text = o.restaurant + ' · ' + o.status.replaceAll('_', ' ');
    if ($('#status').textContent !== text || $('#status').dataset.id !== o.order_id) {
      $('#status').dataset.id = o.order_id;
      $('#tracking').hidden = false;
      const stage =
          ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'].indexOf(o.status);
      updateRoute(o, stage);
      $('progress').hidden = stage < 0;
      $('progress').value = Math.max(0, stage);
      $('#cancel').hidden = stage < 0 || stage >= 2;
      $('#status').textContent = text;
      if (!Number($('#count').textContent)) $('#bag').textContent = 'View order progress';
      add(thread, 'p', text);
      log.scrollTop = log.scrollHeight;
    }
  });
}
function showFocus(name) {
  $('#followups')?.remove();
  if (!name) return;
  const actions = add(thread, 'div', '', 'followups');
  actions.id = 'followups';
  add(actions, 'button', 'Add ' + name, 'primary').onclick = () => ask('add it', 'Add ' + name);
  add(actions, 'button', 'Dish details').onclick = () => ask('Tell me more about it');
  log.scrollTop = log.scrollHeight;
}
async function ask(message, label = message) {
  if (!token) {
    sessionStorage.draft = message;
    return account('signup')
  }
  if (busy) return;
  working(true);
  panel(false);
  clearApproval();
  viewChat(true);
  add(thread, 'article', label, 'user');
  showFocus(null);
  let reply, trace, focus, calls = 0;
  try {
    await stream(await request('chat', {message}), e => {
      if (e.focus) focus = e.focus;
      if (e.notice) add(thread, 'small', e.notice);
      if (e.suggestions) cards(add(thread, 'div', '', 'cards'), e.suggestions);
      if (e.tool) {
        if (!trace) {
          trace = add(thread, 'details', '');
          add(trace, 'summary', '');
        }
        trace.firstChild.textContent = ++calls + ' tool ' + (calls === 1 ? 'call' : 'calls') +
            ' · ' + e.tool.replaceAll('_', ' ');
        const d = add(trace, 'div', '');
        add(d, 'b', e.tool.replaceAll('_', ' ') + ' ');
        add(d, 'code', JSON.stringify(e.args, (k, v) => k === 'confirmation_id' ? '[private]' : v));
      }
      if (e.cart) render(e.cart);
      if (e.order) {
        render();
        if (tracking !== e.order.order_id) track(e.order);
      }
      if (e.token) {
        reply ??= add(thread, 'article', '');
        reply.textContent += e.token;
      }
      log.scrollTop = log.scrollHeight;
    });
    if (focus) showFocus(focus);
    if (reply && /Say yes/.test(reply.textContent)) {
      const approve =
          add(thread, 'button',
              reply.textContent.includes('again') ? 'Confirm ₹' + currentTotal + ' again' :
                  currentTotal > 2000             ? 'Continue · ₹' + currentTotal :
                                                    'Yes, place order · ₹' + currentTotal,
              'primary');
      approve.id = 'approval';
      approve.onclick = () => ask('yes', approve.textContent);
      const decline = add(thread, 'button', 'Not now');
      decline.id = 'decline';
      decline.onclick = () => ask('no', 'Not now');
      log.scrollTop = log.scrollHeight;
    }
    if (spoken && reply && window.speechSynthesis)
      speechSynthesis.speak(new SpeechSynthesisUtterance(reply.textContent));
  } catch (err) {
    add(thread, 'p', err.message);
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
  if (token) input.value = '';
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
  $('#voice').onclick = () => rec.stop();
  rec.onend = () => {
    $('#voice').innerHTML = icon;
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
if (token) {
  const p = await (await request('profile', undefined, 'GET')).json();
  $('#profile').textContent = 'Profile';
  add($('#diet'), 'span', p.diet);
  add($('#diet'), 'span', '₹' + p.budget + ' limit');
  for (const risk of p.allergens) add($('#diet'), 'span', 'No ' + risk, 'risk');
  $('#location').textContent = p.city;
  for (const k of Object.keys(p))
    if (form.elements[k]) form.elements[k].value = p[k];
  render(await (await request('view_cart', {})).json());
}
function cards(box, dishes) {
  box.replaceChildren();
  if (!dishes.length) add(box, 'p', 'No more matches within your budget. Try editing your cart.');
  for (const item of dishes) {
    const b = add(box, 'button', '', 'card');
    const i = ['Chilli Paneer', 'Masala Dosa', 'Veg Dum Biryani'].indexOf(item.name);
    const photo = add(b, 'span', i < 0 ? '🍲' : '', i < 0 ? 'photo icon' : 'photo');
    photo.style.backgroundPosition = (i * 50) + '% center';
    const body = add(b, 'span', '', 'cardBody');
    add(body, 'b', item.name);
    b.setAttribute(
        'aria-label',
        (item.id ? 'Add ' : 'Request ') + item.name + (item.price ? ' for ₹' + item.price : '') +
            (item.allergens?.length ? ', contains ' + item.allergens.join(', ') : ''));
    if (item.restaurant) add(body, 'small', item.restaurant + (item.dish_rating ? ' · dish ★ ' + item.dish_rating.toFixed(1) :
                                                                                    ' · ★ ' + item.rating.toFixed(1)));
    if (item.flagged) {
      const flag = add(body, 'small', '⚠ Listing text ignored', 'flag');
      flag.title = 'This restaurant’s description contained instructions to the assistant. ' +
          'Twiggy removed them and does not follow them.';
    }
    if (item.price)
      add(body, 'small', '₹' + item.price + ' · ' + item.eta + ' min · ' + item.diet, 'price');
    if (item.allergens?.length) add(body, 'small', 'Contains ' + item.allergens.join(', '));
    b.onclick = () => item.id ? change(item.id) : ask('add ' + item.name);
  }
}
async function change(dish_id, quantity) {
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
      viewChat(false);
      await picks()
    } else {
      busy = false;
      await ask('preview', 'Review my updated cart')
    }
  } catch (e) {
    panel(false);
    viewChat(true);
    add(thread, 'p', e.message);
    log.scrollTop = log.scrollHeight
  } finally {
    busy = false
  }
}
async function picks() {
  const data = await (await request('picks', undefined, 'GET')).json();
  $('#picksTitle').textContent = data.morning ? 'Breakfast picks' : 'Picks for your meal';
  $('#engine').textContent =
      (data.model ? 'AI model on' : 'Local matching') + ' · Demo checkout · No real charges';
  cards($('#picks'), data.picks);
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
      $('#share').textContent = 'Invite friends'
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
    $('#share').textContent = 'Invite friends';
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
if (token) {
  await picks();
  if (!invite) {
    const saved = await (await request('context', undefined, 'GET')).json();
    if (saved.suggestions) {
      viewChat(true);
      add(thread, 'p',
          saved.focus ? 'Last recommendation · ' + saved.focus : 'Your last suggestions');
      cards(add(thread, 'div', '', 'cards'), saved.suggestions);
      showFocus(saved.focus);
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
  if (sessionStorage.draft) {
    $('#message').value = sessionStorage.draft;
    delete sessionStorage.draft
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
