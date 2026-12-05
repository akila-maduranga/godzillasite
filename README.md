# Godzilla Cinegraph — SSR site on Vercel + Supabase

Multi-page site for a graphic-design agency with a store ("Package & Save"), a
portfolio, a password-protected admin panel and Supabase as the database.

This version fixes three problems of the previous build and changes the way the
pages are delivered:

| Problem | Cause | Fix |
|---|---|---|
| Admin login failed with `500 FUNCTION_INVOCATION_FAILED` | The API files mixed `export default` (ES module) syntax with `require(...)`, and there was no `package.json`, so every function crashed on start | All server code is now ES modules (`"type": "module"`), one shared helper library, and a wrapper that answers unexpected errors with a JSON message |
| Store "Add to cart" did nothing | The cart code looked for elements that the page did not have, and the cart markup had no styling | The cart was rebuilt: one "Add" button per product, a package panel, a floating button and drawer on phones, and an order form instead of browser `prompt()` boxes |
| Portfolio was always public | Nothing stored the visibility of a page | Page visibility is saved in the site config and enforced on the server. The portfolio starts **hidden**; publish it with the toggle in *Admin → Pages* |

Pages are now **server-side rendered**: Vercel's function `/api/ssr` builds the
complete HTML of each public page (catalogue, portfolio, contact details,
navigation) before sending it, so visitors and search engines receive the
content in the first response.

---

## What you get

- **7 public pages** with clean URLs: `/`, `/agency`, `/services`, `/store`,
  `/portfolio`, `/process`, `/contact`. Old links such as `/store.html`
  permanently redirect to the new URLs.
- **Admin panel** at `/admin.html`, protected by `ADMIN_PASSWORD`:
  - store products: edit prices (standard / package / bulk / tiered rates),
    add new products, delete existing ones, list or unlist
  - services page cards: add, edit, delete and list or unlist
    (the /services page is database-driven, like the store)
  - portfolio projects, client logos and testimonials
  - page visibility per page
  - site settings (contact email, phone, WhatsApp, package threshold, USD rate,
    store open or closed)
  - orders and their status
  - detailed statistics (views today, unique visitors, order conversion, won
    orders, average order value, catalogue counts, views per day, orders per day,
    top pages, top products, referrers, status breakdown)
- **Store** with a glassmorphism currency switch (Rs. / $, rate from the site
  settings), per-item remove buttons in the package (desktop aside and mobile
  drawer) and server-side price calculation for every order.
- **Services page** rendered from the `services` table — every card is
  editable from the admin panel, no redeploy needed.
- **SEO**: a title and description per page, canonical links, Open Graph and
  Twitter cards, JSON-LD, `robots.txt`, a sitemap that follows page visibility.
- No secrets in the source: everything comes from environment variables.

---

## 1. Upgrading an existing deployment

Your database and your content stay as they are; nothing has to be migrated.

1. Replace the project with the contents of this folder and push it to the
   repository Vercel deploys.
2. In Supabase → **SQL Editor**, run `supabase/schema.sql` once more. It is safe
   to re-run. This version also creates the `services` table (the /services
   page is now database-driven) and switches on row-level security for the
   portfolio tables, which the earlier script defined rules for but never
   activated.
3. Run `supabase/seed.sql` as well — it now seeds the six service cards from
   the original static page, and it never overwrites your products or settings
   except where the seed intentionally updates them (prices it carries). If you
   have customized product prices in the admin panel, review the seed before
   running it, or skip step 3 and create the service cards from
   admin.html → Services instead.
4. Confirm the environment variables in Vercel (see section 2) and deploy.
4. Open `/admin.html` and log in. Under **Pages**, tick **Portfolio** and press
   **Save visibility** when you want the portfolio to go live.

Do **not** run `supabase/seed.sql` again on a live database: it restores the
sample products, the sample portfolio and the default settings, which hides the
portfolio again.

## 2. Deploying for the first time

### Supabase

1. Create a project at [supabase.com](https://supabase.com).
2. In **SQL Editor**, run `supabase/schema.sql` (tables, views, access rules),
   then `supabase/seed.sql` (16 sample products, sample portfolio, default
   settings).
3. Under **Project Settings → API**, copy the project URL, the `anon` public key
   and the `service_role` key.

### Vercel

1. Push this folder to a GitHub repository (the repository root is this folder).
2. In Vercel: **Add New → Project**, import the repository, framework preset
   **Other**, and set the build command to `npm run build`. `vercel.json`
   already sets the output directory (`dist`) and the framework preset
   (`null`, i.e. Other), so the dashboard settings do not have to match —
   but if the project already exists, make sure no leftover **Output
   Directory** such as `public` is set in the dashboard, and that the
   **Build Command** is `npm run build`.
3. Add the environment variables for Production, Preview and Development:

   | Name | Value |
   |---|---|
   | `SUPABASE_URL` | `https://xxxxx.supabase.co` |
   | `SUPABASE_ANON_KEY` | `anon` public key |
   | `SUPABASE_SERVICE_ROLE_KEY` | `service_role` key — secret, never used in the browser |
   | `ADMIN_PASSWORD` | the admin panel password |
   | `SITE_URL` (optional) | your canonical domain, e.g. `https://example.com` |

   If `ADMIN_PASSWORD` is missing, the login endpoint answers with a clear
   error message instead of a generic server error.

4. Deploy and open `/admin.html`.

If you use your own domain, also change the `Sitemap:` line in `robots.txt`
(it is a static file) and set `SITE_URL`.

## 3. Local development

Requires Node.js 20.9 or newer. There are no dependencies to install.

```bash
npm run dev     # http://localhost:5199 with an in-memory database
npm test        # unit and API tests (41), no network needed
npm run build   # regenerates lib/ssr/templates.js and builds dist/
```

`npm run dev` starts an in-memory stand-in for Supabase filled from
`supabase/seed.sql`, so the admin panel, the store and the orders work without
any account. The development admin password is `dev-admin-password`. If `dist/`
does not exist yet, `npm run dev` runs the build for you.

To work against your real database, copy `.env.example` to `.env`, fill in the
values and run `npm run dev` again.

---

## How the pages are served

```
Browser ──GET /store──▶ Vercel ──rewrite──▶ /api/ssr?page=store
                                              │  reads config, products (Supabase)
                                              │  fills templates/store.html on the server
                                              ◀─ complete HTML, cached at the CDN edge
```

- `vercel.json` rewrites the seven page URLs and `/sitemap.xml` to the SSR
  function, and redirects the old `.html` addresses.
- The build (`npm run build`) does two things: it packs `templates/*.html` into
  `lib/ssr/templates.js` for the SSR function, and it assembles `dist/` — the
  output directory Vercel serves — with `admin.html`, `css`, `js`, `fonts`,
  `images`, `robots.txt` and `humans.txt`. `dist/` is generated on every
  deploy, so it is ignored by git.
- The source folders `templates/`, `scripts/`, `lib/` and `test/` are not
  publicly reachable; requests to them are redirected to the home page.
- `lib/ssr/templates.js` is generated; commit it so the SSR function can be
  traced at deploy time, or just rely on the build running on every deploy.
- A hidden page answers with a server-side redirect to `/` and is removed from
  the navigation, the sitemap and the page source. The home page cannot be
  hidden.
- HTML responses are cached at the edge for about one minute (and may be served
  from cache for up to two more minutes while refreshing). After you change
  prices, page visibility or the portfolio, the public pages can therefore take
  up to about a minute to update; the admin panel always shows the current data.

## Security

- Admin sessions are HMAC-signed tokens valid for 12 hours; the password itself
  never leaves the server. Three failed logins from one address within an hour
  are refused with HTTP 429.
- Every write to the database goes through the API functions with the
  `service_role` key. The browser never talks to Supabase directly.
- Row-level security in Supabase allows the public key to read listed products
  and the site settings only, and to insert orders and page views.
- Order totals are calculated on the server from the stored prices; the values
  sent by the browser are ignored.
- Text that visitors submit is length-limited and HTML-escaped before it is
  shown; links in the portfolio accept only `http(s)://` and site-relative
  addresses.
- Security headers are set in `vercel.json`.

## API endpoints

| Endpoint | Method | Who | Purpose |
|---|---|---|---|
| `/api/ssr?page=<key>` | GET | public | renders a page; redirects if the page is hidden |
| `/api/admin-login` | POST | password | checks the password, returns a 12-hour token; an IP that enters 3 wrong passwords is blocked for 12 hours |
| `/api/config` | GET | public | site settings and page visibility |
| `/api/config` | PUT | admin | saves site settings and page visibility |
| `/api/products` | GET | public / admin | listed products; the admin sees all |
| `/api/products` | PUT, POST | admin | update prices and listing, create a product, or delete (`{kind:'delete', id}`) |
| `/api/services` | GET | public / admin | active service cards; the admin sees all |
| `/api/services` | PUT, POST | admin | update, create or delete the /services page cards |
| `/api/portfolio` | GET | public / admin | active projects, logos, testimonials; the admin sees all |
| `/api/portfolio` | PUT | admin | save projects, logos and testimonials |
| `/api/orders` | POST | public | submits a package order or a contact enquiry |
| `/api/orders` | GET, PATCH | admin | lists orders, changes an order status |
| `/api/stats` | POST | public | records a page view |
| `/api/stats` | GET | admin | dashboard statistics |
| `/api/sitemap` | GET | public | sitemap of the visible pages |

## Project layout

```
├── admin.html              # admin panel (copied to dist/ at build time)
├── templates/              # the 7 public pages, as source for the SSR function
├── api/                    # Vercel serverless functions (ES modules)
│   ├── ssr/ admin-login/ config/ products/
│   ├── services/ portfolio/ orders/ stats/ sitemap/
├── lib/server/             # database access, config, admin auth, error handling
├── lib/ssr/                # render.js and templates.js (generated)
├── js/site.js              # public pages: navigation, cart, orders, page-view tracking
├── js/admin.js             # admin panel
├── js/gc-markup.js         # shared product/portfolio markup and pricing
├── css/  fonts/  images/   # design assets (copied to dist/ at build time)
├── scripts/                # build-templates, local dev server, mock database
├── test/                   # npm test
├── supabase/schema.sql     # tables, views, access rules (safe to re-run)
├── supabase/seed.sql       # sample products, portfolio and settings
├── dist/                   # build output that Vercel serves (generated, git-ignored)
├── vercel.json             # outputDirectory, rewrites, redirects, headers
└── package.json
```
