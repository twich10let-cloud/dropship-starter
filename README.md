<div align="center">

# 🛍️ dropship-starter

**A zero-dependency online store you can launch in 5 minutes.**
One `node server.js`. No framework, no database, no build step.

![Node](https://img.shields.io/badge/node-%3E%3D18-339933?logo=node.js&logoColor=white)
![Dependencies](https://img.shields.io/badge/dependencies-0-brightgreen)
![License](https://img.shields.io/badge/license-MIT-blue)

</div>

## ✨ Features
- 🧾 **Catalog from one JSON file:** edit `products.json` and you're done
- 🛒 Cart, checkout form, thank-you page with order status
- 🔒 **Server-side pricing:** the client never sets the price
- 💵 Cash on delivery out of the box, plus optional card payments via monobank acquiring (signed webhooks verified with ECDSA)
- 📲 Instant **Telegram notifications** for every order
- 📈 Profit per order (`price - cost`) saved for you, hidden from buyers
- ☁️ One-click deploy to Render (`render.yaml` included)

## 🚀 Quick start
```bash
git clone https://github.com/twich10let-cloud/dropship-starter
cd dropship-starter
cp .env.example .env   # optional: Telegram / monobank keys
node server.js         # → http://localhost:3000
```

## ⚙️ Configuration
| Variable | Purpose |
|---|---|
| `SHOP_NAME` | Store name |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | Order notifications |
| `MONO_TOKEN` | Enables card payments (optional) |
| `PORT` | Default `3000` |

## 🗂 Structure
```
server.js       # HTTP server + API (~300 lines)
products.json   # your catalog: price, cost, sizes, supplier
public/         # storefront (HTML/CSS/vanilla JS)
```

The demo storefront is in Ukrainian with Nova Poshta delivery. Translate `public/index.html` to rebrand it for any market.

## 🤝 Contributing
PRs welcome: i18n, new payment providers, themes. ⭐ Star the repo if it saved you time!

## License
MIT
