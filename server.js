// Простий сервер магазину: роздає сайт, створює оплату через еквайринг Monobank, приймає webhook.
// Без зовнішніх залежностей: потрібен лише Node.js 18+.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// --- налаштування з файлу .env ---
const envFile = path.join(__dirname, '.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
  }
}
const PORT = Number(process.env.PORT || 3000);
const MONO_TOKEN = process.env.MONO_TOKEN || '';
const MONO_API = (process.env.MONO_API_URL || 'https://api.monobank.ua').replace(/\/$/, '');
// На Render справжня адреса сайту приходить автоматично в RENDER_EXTERNAL_URL
const SITE_URL = (process.env.RENDER_EXTERNAL_URL || process.env.SITE_URL || `http://localhost:${PORT}`).replace(/\/$/, '');
const SHOP_NAME = process.env.SHOP_NAME || 'TeeDrop';

const PUBLIC_DIR = path.join(__dirname, 'public');
const ORDERS_FILE = path.join(__dirname, 'orders.json');
const loadProducts = () => JSON.parse(fs.readFileSync(path.join(__dirname, 'products.json'), 'utf8'));

// --- замовлення ---
function readOrders() {
  try { return JSON.parse(fs.readFileSync(ORDERS_FILE, 'utf8')); } catch { return []; }
}
function saveOrders(orders) {
  fs.writeFileSync(ORDERS_FILE, JSON.stringify(orders, null, 2));
}

// --- Telegram: дублювання замовлень у чат (на безкоштовному хостингу файл orders.json може стертися) ---
const TG_TOKEN = process.env.TELEGRAM_BOT_TOKEN || '';
const TG_CHAT = process.env.TELEGRAM_CHAT_ID || '';
const STATUS_TEXT = { paid: '✅ ОПЛАЧЕНО', new_cod: '📦 Накладений платіж', awaiting_payment: '⏳ Очікує оплату', amount_mismatch: '⚠️ Сума оплати не збігається' };
function notify(order, title) {
  if (!TG_TOKEN || !TG_CHAT) return;
  const c = order.customer;
  const text = [
    `${title} ${order.id}`,
    `Статус: ${STATUS_TEXT[order.status] || order.status}`,
    ...order.items.map((i) => `• ${i.name}, ${i.size} × ${i.qty} = ${i.price * i.qty} грн${i.supplier ? `\n  ${i.supplier}` : ''}`),
    `Сума: ${order.total} грн · прибуток ≈ ${order.profit} грн`,
    `${c.name}, ${c.phone}`,
    `НП: ${c.city}, ${c.branch}`,
    c.comment ? `Коментар: ${c.comment}` : '',
  ].filter(Boolean).join('\n');
  fetch(`https://api.telegram.org/bot${TG_TOKEN}/sendMessage`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: TG_CHAT, text, disable_web_page_preview: true }),
  }).then((r) => { if (!r.ok) console.error('[telegram] помилка', r.status); })
    .catch((e) => console.error('[telegram]', e.message));
}

// --- Monobank ---
async function mono(method, apiPath, body) {
  const r = await fetch(MONO_API + apiPath, {
    method,
    headers: { 'X-Token': MONO_TOKEN, 'Content-Type': 'application/json', 'X-Cms': SHOP_NAME },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Monobank ${r.status}: ${json.errText || json.errCode || 'помилка'}`);
  return json;
}

function createInvoice(order) {
  const body = {
    amount: Math.round(order.total * 100), // у копійках
    ccy: 980, // гривня
    merchantPaymInfo: { reference: order.id, destination: `Замовлення ${order.id} — ${SHOP_NAME}` },
    redirectUrl: `${SITE_URL}/thanks.html?order=${order.id}`,
    validity: 3600,
  };
  // webhook працює лише коли сайт доступний з інтернету
  if (SITE_URL.startsWith('https://')) body.webHookUrl = `${SITE_URL}/api/mono-webhook`;
  return mono('POST', '/api/merchant/invoice/create', body);
}

// Публічний ключ для перевірки підпису webhook (кешується)
let pubKey = null;
async function getPubKey(refresh = false) {
  if (!pubKey || refresh) {
    const { key } = await mono('GET', '/api/merchant/pubkey');
    pubKey = crypto.createPublicKey(Buffer.from(key, 'base64').toString('utf8'));
  }
  return pubKey;
}
async function verifySign(raw, sign) {
  if (!sign) return false;
  const check = (k) => crypto.createVerify('SHA256').update(raw).verify(k, Buffer.from(sign, 'base64'));
  try { if (check(await getPubKey())) return true; } catch {}
  try { return check(await getPubKey(true)); } catch { return false; } // ключ міг змінитися
}

// Оновити замовлення за даними рахунку Monobank
function applyInvoice(order, inv) {
  if (inv.modifiedDate && order.monoModified && new Date(inv.modifiedDate) < new Date(order.monoModified)) return; // застаріла подія
  order.monoModified = inv.modifiedDate || order.monoModified;
  if (inv.status === 'success') {
    order.status = Number(inv.amount) === Math.round(order.total * 100) && Number(inv.ccy || 980) === 980 ? 'paid' : 'amount_mismatch';
  } else if (['failure', 'expired', 'reversed'].includes(inv.status)) {
    order.status = `mono_${inv.status}`;
  }
}

// --- допоміжне ---
function send(res, status, body, type = 'application/json; charset=utf-8') {
  res.writeHead(status, { 'Content-Type': type });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > 1e5) { reject(new Error('too big')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}
const clean = (v, max = 200) => String(v ?? '').trim().slice(0, max);

const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon' };

// --- маршрути ---
async function handle(req, res) {
  const url = new URL(req.url, 'http://x');

  // Каталог для сайту (без собівартості та постачальника)
  if (req.method === 'GET' && url.pathname === '/api/products') {
    return send(res, 200, loadProducts().map(({ cost, supplier, ...p }) => p));
  }

  // Створення замовлення
  if (req.method === 'POST' && url.pathname === '/api/order') {
    let body;
    try { body = JSON.parse((await readBody(req)).toString('utf8')); } catch { return send(res, 400, { error: 'Некоректний запит' }); }

    const products = loadProducts();
    const items = [];
    for (const it of Array.isArray(body.items) ? body.items.slice(0, 50) : []) {
      const p = products.find((x) => x.id === it.id);
      const qty = Math.min(Math.max(parseInt(it.qty, 10) || 0, 0), 99);
      if (!p || !qty || !p.sizes.includes(it.size)) continue;
      // ціна береться з сервера, а не з браузера
      items.push({ id: p.id, name: p.name, size: it.size, qty, price: p.price, cost: p.cost, supplier: p.supplier });
    }
    if (!items.length) return send(res, 400, { error: 'Кошик порожній' });

    const c = body.customer || {};
    const customer = { name: clean(c.name), phone: clean(c.phone, 30), city: clean(c.city), branch: clean(c.branch), comment: clean(c.comment, 500) };
    if (!customer.name || !/^\+?[\d\s()-]{10,20}$/.test(customer.phone) || !customer.city || !customer.branch) {
      return send(res, 400, { error: 'Заповніть ім’я, телефон, місто та відділення Нової Пошти' });
    }
    const payment = body.payment === 'cod' ? 'cod' : 'mono';
    if (payment === 'mono' && !MONO_TOKEN) {
      return send(res, 503, { error: 'Онлайн-оплата ще не налаштована. Оберіть оплату при отриманні.' });
    }

    const total = items.reduce((s, i) => s + i.price * i.qty, 0);
    const order = {
      id: 'T' + Date.now().toString(36).toUpperCase() + crypto.randomBytes(2).toString('hex').toUpperCase(),
      createdAt: new Date().toISOString(),
      status: payment === 'cod' ? 'new_cod' : 'awaiting_payment',
      payment, items, total,
      profit: total - items.reduce((s, i) => s + i.cost * i.qty, 0),
      customer,
    };

    let pageUrl = null;
    if (payment === 'mono') {
      try {
        const inv = await createInvoice(order);
        order.monoInvoiceId = inv.invoiceId;
        pageUrl = inv.pageUrl;
      } catch (e) {
        console.error('[mono]', e.message);
        return send(res, 502, { error: 'Не вдалося створити оплату. Спробуйте ще раз або оберіть оплату при отриманні.' });
      }
    }
    const orders = readOrders(); orders.push(order); saveOrders(orders);
    console.log(`[order] ${order.id} ${total} грн (${payment})`);
    notify(order, '🛒 Нове замовлення');

    return send(res, 200, { orderId: order.id, total, pageUrl });
  }

  // Webhook від Monobank про зміну статусу оплати
  if (req.method === 'POST' && url.pathname === '/api/mono-webhook') {
    const raw = await readBody(req).catch(() => Buffer.alloc(0));
    if (!(await verifySign(raw, req.headers['x-sign']))) {
      console.warn('[mono] невірний підпис webhook');
      return send(res, 400, 'bad signature', 'text/plain');
    }
    const inv = JSON.parse(raw.toString('utf8'));
    const orders = readOrders();
    const order = orders.find((o) => o.monoInvoiceId === inv.invoiceId);
    if (order) {
      const before = order.status;
      applyInvoice(order, inv);
      saveOrders(orders);
      if (order.status !== before && order.status === 'paid') notify(order, '💰 Оплата отримана');
      console.log(`[mono] ${order.id} → ${order.status}`);
    }
    return send(res, 200, 'ok', 'text/plain');
  }

  // Статус замовлення для сторінки «Дякуємо»
  if (req.method === 'GET' && url.pathname === '/api/order-status') {
    const orders = readOrders();
    const o = orders.find((x) => x.id === url.searchParams.get('id'));
    if (!o) return send(res, 404, { error: 'not found' });
    // якщо webhook ще не прийшов (наприклад, сайт на localhost) — питаємо Monobank напряму
    if (o.status === 'awaiting_payment' && o.monoInvoiceId) {
      try {
        applyInvoice(o, await mono('GET', `/api/merchant/invoice/status?invoiceId=${encodeURIComponent(o.monoInvoiceId)}`));
        saveOrders(orders);
        if (o.status === 'paid') notify(o, '💰 Оплата отримана');
      } catch (e) { console.error('[mono]', e.message); }
    }
    return send(res, 200, { id: o.id, status: o.status, total: o.total });
  }

  // Статичні файли
  if (req.method === 'GET') {
    const rel = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname);
    const file = path.normalize(path.join(PUBLIC_DIR, rel));
    if (!file.startsWith(PUBLIC_DIR + path.sep)) return send(res, 403, 'forbidden', 'text/plain');
    fs.readFile(file, (err, buf) => {
      if (err) return send(res, 404, 'Not found', 'text/plain; charset=utf-8');
      send(res, 200, buf, MIME[path.extname(file).toLowerCase()] || 'application/octet-stream');
    });
    return;
  }
  send(res, 405, 'method not allowed', 'text/plain');
}

http.createServer((req, res) => handle(req, res).catch((e) => { console.error(e); send(res, 500, { error: 'Помилка сервера' }); }))
  .listen(PORT, () => {
    console.log(`Магазин працює: http://localhost:${PORT}`);
    console.log(MONO_TOKEN ? 'Monobank: токен заданий, оплата карткою увімкнена' : 'Monobank: токен не заданий — доступна лише оплата при отриманні');
  });
