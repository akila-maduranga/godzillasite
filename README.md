# Godzilla Cinegraph — website with store, portfolio and admin panel

Multi-page website for a graphic-design agency: seven public pages, a store
where customers compose their own package ("Package & Save"), a portfolio, and
a password-protected admin panel that edits everything in the database.

The pages are **server-side rendered** on Vercel (serverless functions) with
**Supabase** as the database. There are **no npm dependencies** — only Node.js
20 or newer.

This is a rebuild of the earlier version. The design is unchanged; the code
behind it is new. Section "What changed" lists the differences.

---

## Contents

1. [Quick start](#1-quick-start)
2. [What changed in this version](#2-what-changed-in-this-version)
3. [Deploying](#3-deploying)
4. [Using the admin panel](#4-using-the-admin-panel)
5. [How the store calculates prices](#5-how-the-store-calculates-prices)
6. [Project layout](#6-project-layout)
7. [How it works](#7-how-it-works)
8. [The API](#8-the-api)
9. [Tests](#9-tests)
10. [Upgrading from the previous version](#10-upgrading-from-the-previous-version)

---

## 1. Quick start

```bash
npm run build     # compiles the pages and bundles the browser scripts into dist/
npm run dev       # local server on http://localhost:5199
```

`npm run dev` needs no Supabase account: without a `.env` file it starts an
in-memory database filled from `supabase/seed.sql`. Use the password
`dev-admin-password` to open `http://localhost:5199/admin`.

Everything you change in the panel is kept in memory only and is gone when the
server stops.

To work against your real Supabase project locally, copy `.env.example` to
`.env` and fill in the values.

Requirements: Node.js 20.9 or newer. Nothing else.

---

## 2. What changed in this version

**The design is the same.** The pages were compared with the previous build
page by page: five of the seven pages render pixel-identical screenshots, the
other two differ in under 1% of the pixels (animation timing in the hero).

| Area | Before | Now |
|---|---|---|
| Store prices | One pricing rule in the browser, a second copy on the server | **One pricing module** (`shared/pricing.js`) used by the store page in the browser and by the order function on the server. The total a customer sees is the total that is stored. |
| Orders | A customer could send any price | The server **re-calculates every order** from the current catalogue. Fields such as a price or total in the request are ignored. |
| Orders during a database outage | The order was lost with an unclear error | The page says plainly that **nothing was saved** and offers email and WhatsApp links that already contain the package list. The package stays in the browser so the customer can retry. |
| Database outage, public pages | Error pages | The public site keeps working on the **bundled catalogue** (a copy of `supabase/seed.sql`), and the admin panel shows a warning that it is serving the fallback. |
| Page rendering | Each request assembled the page from many string pieces | Pages are **compiled once at build time**; at run time only the data-driven regions are filled in. Finished pages are cached in memory per server instance. |
| Admin data | The panel made many separate requests | The panel starts with **one request** (`GET /api/admin`) that carries everything it needs. |
| Admin edits | One route per table with repeated code | **One generic route** for products, services, projects, client logos and testimonials. The differences between them are described in one table in `server/schema.js`. |
| Browser scripts | A tree of ES modules loaded one by one | **Three bundled, content-hashed files** (`core`, `store`, `admin`) that the browser may cache for a year. |
| Portfolio categories | Graphic design, logos, web | Adds **Social Media Management, Content Creation, Branding & Identity, Video & Motion, Ads & Marketing, Other**. |
| Bundles & offers | — | **New**: the admin panel can compose bundles (a fixed set of services at one price). They appear in their own shelf at the top of the store, list their contents with the separate prices struck through, and show the saving. A bundle counts as its number of contained services toward Package & Save. |
| Single products could not be added | The Add button crashed on products without a quantity stepper (Digital Business Card and others) | **Fixed**: every card adds; the stepper is only read when it exists. |
| Store tab counts | "All services" was a hardcoded number | Counts every category (and All) are computed from the live catalogue; bundles never count in the tabs. |
| Home page | No store CTA | **"Price your own package"** button in the hero, styled as in the reference site; it hides automatically when the store page is switched off. |
| Order status in the panel | The status dropdown showed one letter per option | Fixed: New, Contacted, Won, Archived. |
| Phone menu | The open menu covered its own Close button | Fixed: the header button stays reachable and closes the menu. |

Not changed: the "Package & Save" rule (the package rates apply once the
package holds at least the configured number of items, default 2), the page
design, the admin password and all existing database content. The tables
themselves are the same as before, apart from one added column on `orders`
(see section 10).

---

## 3. Deploying

### 3.1 Supabase

1. Create a project at [supabase.com](https://supabase.com) and open the
   **SQL Editor**.
2. Run the whole contents of `supabase/schema.sql`. It creates the tables,
   the statistics views, the indexes and the access policies (row-level
   security). It can be run again on an existing database.
3. For a new, empty database, run `supabase/seed.sql`. It fills the store
   catalogue (16 products), the six service cards, the sample portfolio and
   the default site settings.

   **Do not run `seed.sql` on a database that already has your content.** It
   replaces the products and the site settings, which also switches the
   portfolio page off again.

4. Under **Project Settings → API** note the project URL, the `anon` key and
   the `service_role` key.

### 3.2 Vercel

1. Push this folder to a Git repository and import it in Vercel, or run
   `vercel` in this folder.
2. Vercel reads `vercel.json`, which already sets the build command
   (`npm run build`) and the output directory (`dist`). No framework preset is
   needed.
3. Add the environment variables for Production, Preview and Development:

| Variable | Value |
|---|---|
| `SUPABASE_URL` | `https://<your-project>.supabase.co` |
| `SUPABASE_ANON_KEY` | the `anon` public key |
| `SUPABASE_SERVICE_ROLE_KEY` | the `service_role` key (secret — never use it in the browser) |
| `ADMIN_PASSWORD` | the password for `/admin` |
| `SITE_URL` | optional: `https://your-domain.com`; used in canonical links, structured data and the sitemap |

4. Deploy and open `https://your-domain.com/admin`. If a variable is missing,
   the panel lists which ones on its dashboard.

### 3.3 After the first deployment

The portfolio page is **switched off** by default: `/portfolio` redirects to
the home page and the navigation does not link to it. Publish it in the admin
panel under **Pages**.

---

## 4. Using the admin panel

Open `/admin` and enter the admin password. The session lasts 12 hours. After
three wrong passwords from one network, that network is blocked for 12 hours.

| Tab | What you can do |
|---|---|
| **Dashboard** | Views, visitors, orders, revenue, conversion, orders by status, views and orders per day, top pages, top products, referrers. A warning bar appears here when an environment variable is missing, the database is unreachable or the site is serving the bundled fallback catalogue. |
| **Store prices** | Edit every price (standard, package, bulk, catalog-size tiers), add a product, delete a product, list or unlist a product, filter the list by category. |
| **Bundles & offers** | Compose a bundle from the catalogue (pick at least two services), set one bundle price; edit, list or unlist, delete. The store shows what it contains and what it saves. |
| **Services** | The cards of the `/services` page: title, description, feature chips, icon, link; add, edit, delete, list or unlist. |
| **Portfolio** | Projects (with title, client, category, summary, description, image, link, tags), client logos and testimonials. |
| **Pages** | Switch each page on or off. The home page cannot be switched off. |
| **Site** | Contact email, phone and WhatsApp link, currency symbol, number of items needed for Package & Save, USD exchange rate, store open or closed. |
| **Orders** | Package enquiries and contact messages, the priced lines of each order, and the status of each order. |

What you save is live immediately for you; other visitors see it within about
30 seconds (the public data is cached briefly on the server).

To **close the store** temporarily, untick "Store open" under **Site**. The
store page then shows a notice and the Add and Enquire buttons are disabled.

---

## 5. How the store calculates prices

A product has one of three kinds of price:

| Kind | Meaning | Examples |
|---|---|---|
| `flat` | One price for the product | Business cards, a logo package |
| `unit` | A price per item, with an optional bulk rate from a minimum quantity | Custom artwork |
| `tiered` | The customer picks a size; each size has one price | Product upload and catalog setup (15 / 25 / 50 items) |

- **Package & Save**: as soon as the package holds at least the configured
  number of items (default 2), every product that has a package rate is
  charged at that rate.
- A catalog-size package counts as one line whose quantity is the size
  (for example 50). A single 50-item package therefore qualifies for Package &
  Save on its own.
- Prices are always whole rupees. The currency switch on the store page shows
  US dollars as a guide, using the exchange rate from the admin panel; orders
  are stored in rupees, with a note of which currency the customer saw.
- The server calculates the total again when the order arrives. If a product
  was removed or re-priced in the meantime, the customer is asked to reload
  the store.

---

## 6. Project layout

```
api/                 Vercel serverless functions (one folder per endpoint)
  admin/             GET  /api/admin       everything the panel needs at start
  admin-login/       POST /api/admin-login password → 12-hour session token
  config/            GET, PUT /api/config  site settings
  orders/            POST public, GET/PUT admin
  products/ services/ projects/ logos/ testimonials/   the generic admin routes
  ssr/               GET  /api/ssr?page=  renders the public pages
  sitemap/           GET  /api/sitemap
  stats/             POST public (page view), GET admin (dashboard figures)
css/                 gc-overrides.css: the site's own stylesheet
images/, fonts/      static assets
js/                  browser scripts: core.js (all pages), store.js, admin.js
scripts/             build.mjs, bundle.mjs, dev-server.mjs, mock-supabase.mjs,
                     seed-parse.mjs
server/              the code behind the API functions
  routes/            one file per endpoint
  repo.js            every database read and write; the public data snapshot
  render.js          fills the compiled page layouts with data
  schema.js          what can be stored for each editable thing
  db.js, http.js, auth.js, cache.js, config.js, inputs.js, env.js
shared/              used by the server and the browser: pricing.js, markup.js,
                     catalog.js, icons.js, text.js
supabase/            schema.sql (tables, policies) and seed.sql (sample data)
templates/           the seven page layouts and admin.html (source of the build)
test/                the automated tests
dist/                created by `npm run build`; this is what Vercel publishes
```

---

## 7. How it works

### A public page

1. Vercel rewrites `/`, `/store` and the other page addresses to
   `/api/ssr?page=<name>` (`vercel.json`).
2. The function asks the **public snapshot** for the current data: site
   settings, listed products, services and portfolio. The snapshot is loaded
   from the database at most once every 30 seconds per server instance and is
   refreshed in the background when it is older. After an edit in the admin
   panel it is reloaded on the next request.
3. The compiled page layout is filled with that data. Finished pages are kept
   in a small in-memory cache keyed by page and data version, so a warm
   instance answers without rendering again.
4. The complete HTML goes to the browser: the catalogue, prices and contact
   details are already in the page. The browser script only adds the
   interaction (package panel, filters, animations).

### When the database is unreachable

- The snapshot keeps the last data it read and marks itself as degraded. If
  the database was never reached, it uses the bundled copy of the seed data.
- The admin panel still opens and shows a warning.
- Orders and contact messages **cannot be saved** during an outage. The
  customer is told so and given email and WhatsApp links with the package
  list; nothing is silently dropped.

### Security

- The admin panel never receives the admin password's secret or any Supabase
  key. The session token is signed with the admin password on the server.
- All values from the admin panel are checked against `server/schema.js`
  before they are stored: unknown fields are dropped, URLs must be `http(s)` or
  site-relative, numbers are clamped, categories must be one of the known ones.
- Everything printed into a page is escaped; values inside the embedded JSON
  block cannot close the `<script>` element.
- Supabase row-level security: the public key may only read listed rows and
  insert orders and page views. Everything else needs the `service_role` key,
  which never leaves the server.
- The order form has a hidden field that only bots fill in; such requests are
  accepted but not stored.

---

## 8. The API

| Method and path | Who | Purpose |
|---|---|---|
| `GET /api/ssr?page=<page>` | public | the HTML of a page |
| `GET /api/config` | public | site settings |
| `GET /api/products` and the other four entities | public | the **listed** rows |
| `POST /api/orders` | public | submit a package or a contact message |
| `POST /api/stats` | public | record a page view |
| `GET /api/sitemap` | public | the sitemap |
| `POST /api/admin-login` | public | password for a session token (rate-limited) |
| `GET /api/admin` | admin | settings, all rows, orders, dashboard figures, health |
| `POST /api/<entity>` | admin | create a row |
| `PUT /api/<entity>?id=<key>` | admin | update one row |
| `PUT /api/<entity>` with `{ updates: [...] }` | admin | update several rows; rows that no longer exist are reported in `missing` |
| `DELETE /api/<entity>?id=<key>` | admin | delete a row |
| `GET /api/orders`, `PUT /api/orders?id=&status=` | admin | list orders, change a status |
| `PUT /api/config` | admin | change site settings |
| `GET /api/stats` | admin | dashboard figures |

"Admin" means the request carries the header `Authorization: Bearer <token>`.

---

## 9. Tests

```bash
npm test
```

This builds the site and runs 62 tests in `test/`: the pricing rules, input
checking, every API function (against an in-memory database), the rendering of
all seven pages, hidden pages, escaping, the behaviour during a database
outage, the sitemap, the seed parser and the script bundler.

`npm run dev` has two switches for trying the outage behaviour by hand:
`http://localhost:5199/__dev/db?down=1` switches the database off,
`/__dev/db?down=0` on again.

---

## 10. Upgrading from the previous version

Your content stays as it is. The schema file adds two things to an existing
database when it is run again: the column `display_currency` on the `orders`
table (the currency a customer was viewing) and triggers that keep the
"last updated" time of each edited row current.

Do the steps in this order — new orders cannot be saved until the column exists:

1. Run `supabase/schema.sql` once in the Supabase SQL Editor. It can be run
   again safely on a live database; it only adds what is missing.
2. Replace the project with the contents of this folder and deploy.
3. Do **not** run `seed.sql` — it would overwrite your products and settings.
4. Confirm the environment variables listed in section 3.2.
5. Open `/admin`. The old address `/admin.html` still works.
