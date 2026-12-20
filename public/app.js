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
$('#profile').onclick = () => account(token ? 'profile' : 'signup');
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
function render(cart) {
  const box = $('#cart');
  box.replaceChildren();
  if (!cart?.items.length)
    add(box, 'p', 'Your cart is empty. Ask Genie to add a dish.');
  else {
    add(box, 'small', cart.restaurant + ' · ' + cart.eta + ' min');
    for (const item of cart.items) {
      const row = add(box, 'footer', item.quantity + ' × ' + item.name);
      add(row, 'b', '₹' + item.price * item.quantity);
    }
    add(box, 'footer', 'Total  ₹' + cart.total);
    add(box, 'p', cart.address);
  }
  $('#preview').disabled = !cart?.items.length;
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
let tracking;
async function track(order) {
  tracking = order.order_id;
  await stream(await request('events', undefined, 'GET'), o => {
    if (tracking !== o.order_id) return;
    const text = o.restaurant + ' · ' + o.status.replaceAll('_', ' ');
    if ($('#status').textContent !== text) {
      $('#status').textContent = text;
      add(log, 'p', text);
      log.scrollTop = log.scrollHeight;
    }
  });
}
async function ask(message) {
  if (!token) return account('signup');
  if (busy) return;
  busy = true;
  $('#welcome').hidden = true;
  add(log, 'article', message, 'user');
  let reply;
  try {
    await stream(await request('chat', {message}), e => {
      if (e.tool) {
        const d = add(log, 'details', '');
        add(d, 'summary', e.tool.replaceAll('_', ' '));
        add(d, 'code', JSON.stringify(e.args));
      }
      if (e.cart) render(e.cart);
      if (e.order) {
        render();
        if (tracking !== e.order.order_id) track(e.order);
      }
      if (e.token) {
        reply ??= add(log, 'article', '');
        reply.textContent += e.token;
      }
      log.scrollTop = log.scrollHeight;
    });
    if (spoken && reply && window.speechSynthesis)
      speechSynthesis.speak(new SpeechSynthesisUtterance(reply.textContent));
  } catch (err) {
    add(log, 'p', err.message);
  } finally {
    busy = false;
    spoken = false;
    render(await (await request('view_cart', {})).json());
  }
}
$('#compose').onsubmit = e => {
  e.preventDefault();
  const input = $('#message');
  ask(input.value);
  if (token) input.value = '';
};
$('#preview').onclick = () => ask('preview');
for (const b of document.querySelectorAll('#welcome button')) b.onclick = () => ask(b.textContent);
const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
$('#voice').hidden = !Recognition;
$('#voice').onclick = () => {
  const rec = new Recognition();
  rec.lang = 'en-IN';
  rec.onresult = e => {
    spoken = true;
    ask(e.results[0][0].transcript);
  };
  rec.start();
};
if (token) {
  const p = await (await request('profile', undefined, 'GET')).json();
  $('#profile').textContent = 'Profile';
  $('#location').textContent = p.city;
  for (const k of Object.keys(p))
    if (form.elements[k]) form.elements[k].value = p[k];
  render(await (await request('view_cart', {})).json());
}
