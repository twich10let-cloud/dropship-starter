const $ = (s) => document.querySelector(s);
const fmt = (n) => n.toLocaleString('en-US', { style: 'currency', currency: 'USD' });
let products = [];
let cart = JSON.parse(localStorage.getItem('cart') || '[]');

const shirt = (color) => `
<svg viewBox="0 0 200 200" class="shirt" aria-hidden="true">
  <path d="M70 30 L40 42 L15 75 L42 92 L52 80 L52 175 L148 175 L148 80 L158 92 L185 75 L160 42 L130 30 Q100 52 70 30 Z"
        fill="${color}" stroke="rgba(0,0,0,.18)" stroke-width="2" stroke-linejoin="round"/>
  <path d="M70 30 Q100 52 130 30" fill="none" stroke="rgba(0,0,0,.25)" stroke-width="3"/>
</svg>`;

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function renderGrid() {
  $('#grid').innerHTML = products.map((p) => `
    <article class="card">
      <div class="pic">${p.image ? `<img src="${esc(p.image)}" alt="${esc(p.name)}">` : shirt(p.color)}</div>
      <h3>${esc(p.name)}</h3>
      <div class="price">${fmt(p.price)}</div>
      <div class="sizes" data-id="${p.id}">
        ${p.sizes.map((s, i) => `<button type="button" class="size${i === 0 ? ' on' : ''}" data-size="${esc(s)}">${esc(s)}</button>`).join('')}
      </div>
      <button class="btn wide add" data-id="${p.id}">Add to cart</button>
    </article>`).join('');
}

function saveCart() {
  localStorage.setItem('cart', JSON.stringify(cart));
  renderCart();
}

function renderCart() {
  const lines = cart.map((it) => ({ ...it, p: products.find((p) => p.id === it.id) })).filter((x) => x.p);
  $('#cartCount').textContent = lines.reduce((s, l) => s + l.qty, 0);
  $('#cartTotal').textContent = fmt(lines.reduce((s, l) => s + l.qty * l.p.price, 0));
  $('#cartItems').innerHTML = lines.length ? lines.map((l, i) => `
    <div class="line">
      <div class="mini">${shirt(l.p.color)}</div>
      <div class="info"><b>${esc(l.p.name)}</b><span>Size ${esc(l.size)} · ${fmt(l.p.price)}</span></div>
      <div class="qty">
        <button data-i="${i}" data-d="-1">−</button><span>${l.qty}</span><button data-i="${i}" data-d="1">+</button>
      </div>
    </div>`).join('') : '<p class="muted">Your cart is empty</p>';
  $('#checkout').style.display = lines.length ? '' : 'none';
}

const openCart = () => { $('#drawer').classList.add('open'); $('#drawer').setAttribute('aria-hidden', 'false'); };
const closeCart = () => { $('#drawer').classList.remove('open'); $('#drawer').setAttribute('aria-hidden', 'true'); };

document.addEventListener('click', (e) => {
  const size = e.target.closest('.size');
  if (size) {
    size.parentElement.querySelectorAll('.size').forEach((b) => b.classList.toggle('on', b === size));
    return;
  }
  const add = e.target.closest('.add');
  if (add) {
    const id = add.dataset.id;
    const sel = document.querySelector(`.sizes[data-id="${id}"] .size.on`).dataset.size;
    const ex = cart.find((c) => c.id === id && c.size === sel);
    ex ? ex.qty++ : cart.push({ id, size: sel, qty: 1 });
    saveCart();
    add.textContent = 'Added ✓';
    setTimeout(() => (add.textContent = 'Add to cart'), 900);
    return;
  }
  const q = e.target.closest('.qty button');
  if (q) {
    const it = cart[q.dataset.i];
    it.qty += Number(q.dataset.d);
    if (it.qty <= 0) cart.splice(q.dataset.i, 1);
    saveCart();
  }
});
$('#openCart').onclick = openCart;
$('#closeCart').onclick = closeCart;
$('#drawer').onclick = (e) => { if (e.target.id === 'drawer') closeCart(); };

$('#checkout').onsubmit = async (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  $('#err').textContent = '';
  $('#payBtn').disabled = true;
  try {
    const r = await fetch('/api/order', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        items: cart,
        payment: f.get('payment'),
        customer: Object.fromEntries(['name', 'phone', 'city', 'branch', 'comment'].map((k) => [k, f.get(k)])),
      }),
    });
    const res = await r.json();
    if (!r.ok) throw new Error(res.error || 'Something went wrong');
    cart = []; saveCart();
    if (res.pageUrl) {
      // redirect to the payment page
      location.href = res.pageUrl;
    } else {
      location.href = '/thanks.html?order=' + encodeURIComponent(res.orderId);
    }
  } catch (err) {
    $('#err').textContent = err.message;
    $('#payBtn').disabled = false;
  }
};

$('#year').textContent = new Date().getFullYear();
fetch('/api/products').then((r) => r.json()).then((p) => { products = p; renderGrid(); renderCart(); })
  .catch(() => ($('#grid').innerHTML = '<p class="err">Could not load the catalog</p>'));
