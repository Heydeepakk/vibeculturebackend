# VibeCulture – Backend API

REST API for **[VibeCulture](https://www.vibeculture.in)**, an Indian streetwear and menswear store. It powers the
[shopper storefront](https://github.com/Heydeepakk/vibeculturefrontend) and the
[admin panel](https://github.com/Heydeepakk/admincode).

**Stack:** Node.js · Express.js · MongoDB (Mongoose) · JWT · Claude API (Anthropic SDK) · Razorpay · Stripe ·
Cloudinary · Nodemailer · deployed on Vercel

## Highlights

- **AI product listings with Claude.** The admin uploads product photos and Claude (vision + structured JSON output)
  drafts the title, description, colour, category and SEO fields in one call. The output is checked against a JSON
  schema, categories are limited to the store's real ones, and the prompt forbids invented specs. Without an API key
  the admin falls back to offline templates.
- **Secure checkout.** Order prices, names and images are always rebuilt from the database and never trusted from
  the browser. Payments by **Razorpay** (HMAC signature verified on the server), **Stripe** and **cash on delivery**,
  for signed-in shoppers and guests.
- **Order lifecycle.** Delivery-fee quotes with a free-delivery threshold, order tracking, admin status updates,
  and transactional emails (welcome, order confirmation, payment success, status change, new-order alert to the store).
- **SEO and discoverability.** Dynamic `sitemap.xml`, a Google Merchant Center product feed (`feed.xml`), an
  `llms.txt` summary for AI assistants, product JSON-LD, slugs and per-product Open Graph data.
- **Catalog.** Categories and sub-categories, attributes and variants (size/SKU/quantity), bestsellers, and a
  "rack" endpoint for the storefront's 3D wardrobe. Images are stored on Cloudinary.
- **Auth.** JWT for shoppers and a separate admin token; bcrypt password hashing; optional-auth routes for guest checkout.

## API overview

| Base path | Purpose |
|---|---|
| `/api/user` | Register, login, admin login, profile |
| `/api/product` | List, single (by id or slug), add/update/remove, rack products, **AI describe** |
| `/api/cart` | Shopper cart |
| `/api/order` | Place (COD / Razorpay / Stripe), verify payment, quote, track, user orders, admin status |
| `/api/category`, `/api/subcategory`, `/api/attribute` | Catalog structure |
| `/api/header`, `/api/banner`, `/api/about` | Store content managed from the admin |
| `/sitemap.xml`, `/feed.xml`, `/llms.txt` | Public SEO endpoints |

## Project structure

```
config/        MongoDB and Cloudinary connections
controllers/   Route handlers (aiController = Claude listing drafts, seoController = feeds and JSON-LD)
middleware/    Shopper auth, admin auth, optional auth, Multer uploads
models/        Mongoose schemas (product, order, user, category, attribute, banner, ...)
routes/        Express routers
utils/         Email templates and sending
server.js      App entry point
```

## Run locally

```bash
npm install
# create a .env file with the variables below
npm run server         # nodemon, http://localhost:4000
```

### Environment variables

| Variable | Used for |
|---|---|
| `MONGODB_URI` | MongoDB connection |
| `JWT_SECRET` | Signing shopper and admin tokens |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | Admin panel login |
| `CLOUDINARY_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_SECRET_KEY` | Image storage |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` | Razorpay payments |
| `STRIPE_SECRET_KEY` | Stripe payments |
| `EMAIL_USER`, `EMAIL_PASS`, `ORDER_ALERT_EMAIL` | Transactional emails and new-order alerts |
| `ANTHROPIC_API_KEY` | Claude AI listing drafts (optional) |
| `PORT` | Server port (default 4000) |
