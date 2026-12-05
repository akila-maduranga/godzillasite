# Godzilla Cinegraph — Vercel + Supabase deployment

Hostable multi-page version of the original single-page site, with:

- **7 pages**: `/` (home), `/agency.html`, `/services.html`, `/store.html`, `/portfolio.html`, `/process.html`, `/contact.html`
- **`/admin.html`** — modern admin panel (same design system) protected by an admin password
  - edit **store prices** (standard / package / bulk / tiered rates, listed/unlisted)
  - manage the **portfolio**: add/delete showcase projects, client logos and testimonials (live on `/portfolio.html`)
  - toggle **page visibility**: hide any public page — visitors are redirected home and its links vanish from the navigation
  - edit **site config** (contact email, phone, WhatsApp, Package&Save threshold, USD rate, store open/closed)
  - browse **orders** and update their status
  - live **statistics** (views, unique visitors, orders, pipeline value, top pages, daily views)
- **Store currency switch**: Rs. / $ (uses the configurable USD rate from site config)
- **SEO**: per-page titles/descriptions, canonical, Open Graph + Twitter cards, JSON-LD LocalBusiness, `robots.txt`, `humans.txt`, `sitemap.xml`
- **Supabase backend**: products, portfolio, testimonials, client logos, site config, orders, page-view analytics
- **All secrets come from Vercel environment variables** — nothing is hard-coded

---

## Security

The deployment was hardened end-to-end:

- **No SQL injection surface**: the API talks to Supabase through the REST API with parameterized JSON bodies — SQL is never string-built. All filter values (`id=eq.…`) are validated (numeric or `[a-z0-9-]` slugs) and URL-encoded before being placed in a query path.
- **Stored XSS defense**: every string the public can send (order names, messages, page-view labels, portfolio fields) is length-capped and stripped of control characters server-side, and every `innerHTML` render in the admin panel and public pages goes through an HTML escaper. Verified with an injected `<img onerror>` payload.
- **URL sanitizing**: logo/project image and link fields accept only `http(s)://` or site-relative paths — `javascript:` URIs are dropped.
- **Login rate limiting**: 3 failed attempts per IP per hour (tracked in the `login_attempts` table, service-role only). The 4th attempt is rejected with HTTP 429 — even with the correct password.
- **Config whitelist**: `/api/config` PUT only accepts known keys with validated values.
- **Security headers** (in `vercel.json`): `X-Content-Type-Options`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, HSTS, `no-store` on `/api/*` and `admin.html`.
- **Admin auth**: HMAC-SHA256 signed 12h session tokens; the password never leaves the server; comparison is timing-safe.

> Re-deploying over an existing Supabase project: re-run `supabase/schema.sql` (it adds the new `login_attempts`, portfolio, logos and testimonials tables with `create if not exists` — safe to re-run) and optionally `supabase/seed.sql`.

## 1. Supabase setup (one-time)

1. Create a project at [supabase.com](https://supabase.com) (region close to your users).
2. Open **SQL Editor** and run, in order:
   - `supabase/schema.sql` — tables, views, RLS policies
   - `supabase/seed.sql` — the 16 store products and default site config
3. From **Project Settings → API**, collect:
   - `Project URL`  → `SUPABASE_URL`
   - `anon public` key → `SUPABASE_ANON_KEY`
   - `service_role` key → `SUPABASE_SERVICE_ROLE_KEY`

## 2. Deploy on Vercel

1. Push this folder to a **GitHub repository** (repo layout = this folder's contents).
2. In Vercel: **Add New → Project → Import** the GitHub repo. No build command is
   needed — the site is static HTML + serverless functions. Framework preset:
   *Other*.
3. Add the environment variables (Project → Settings → Environment Variables):

   | Name | Value |
   |---|---|
   | `SUPABASE_URL` | `https://xxxxx.supabase.co` |
   | `SUPABASE_ANON_KEY` | anon public key |
   | `SUPABASE_SERVICE_ROLE_KEY` | service_role key (**secret — never expose**) |
   | `ADMIN_PASSWORD` | your chosen admin password |

   Set them for *Production*, *Preview* and *Development*.
4. Deploy. The site is live at `https://<project>.vercel.app`.
5. Open `https://<project>.vercel.app/admin.html`, enter the `ADMIN_PASSWORD`,
   and change prices/config — the public site reads them on next visit.

## 3. Local development

```bash
npm i -g vercel
vercel dev          # runs pages + /api functions locally
```
(or any static server + a Supabase reachable over the internet for the API layer)

## API endpoints

| Endpoint | Method | Auth | Purpose |
|---|---|---|---|
| `/api/config` | GET | public | site configuration (with safe defaults) |
| `/api/config` | PUT | admin token | save site config |
| `/api/products` | GET | public | active products for the store |
| `/api/products` | PUT | admin token | bulk price/visibility updates |
| `/api/products` | POST | admin token | create product |
| `/api/orders` | POST | public | submit package/contact order |
| `/api/orders` | GET | admin token | list orders |
| `/api/orders` | PATCH | admin token | update order status |
| `/api/stats` | POST | public | record page view |
| `/api/stats` | GET | admin token | dashboard statistics |
| `/api/admin-login` | POST | password | exchange password for 12h signed token |

## Security notes

- The admin password never leaves the server: `/api/admin-login` verifies it
  (constant-time compare) and returns a **signed HMAC token** valid 12 hours.
  The token lives in `sessionStorage` on the admin page only.
- All admin mutations go through Vercel serverless functions using the
  `service_role` key, which is never sent to browsers.
- Supabase RLS lets anonymous visitors only *read active products/config* and
  *insert orders/page-views* — nothing else.

## Project layout

```
├── admin.html            # password-protected admin panel
├── index.html            # home (hero, agency, values, process)
├── agency.html services.html store.html process.html contact.html
├── js/site.js            # public runtime: tracking, config, store/cart, orders
├── js/admin.js           # admin panel logic
├── api/                  # Vercel serverless functions
│   ├── _lib.js           # supabase client + admin auth helpers
│   ├── admin-login/ config/ products/ orders/ stats/
├── supabase/schema.sql   # tables, views, RLS
├── supabase/seed.sql     # 16 products + default config
├── css/ fonts/ images/   # original compiled assets (unchanged)
├── vercel.json
└── .env.example
```
