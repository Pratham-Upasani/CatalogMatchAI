# CatalogMatchAI PERN and storefront redesign

**Status** Approved for localhost implementation on 5 December 2026.

## Scope

Move the localhost app to PostgreSQL, Express, React and Node. Give the landing page, storefront, and seller and admin views a clearer identity built around catalogue work. Add optional product photos. The current [product brief](../../../docs/brief.md) and [approved requirements](../../../docs/requirements.md) still define roles, pricing, agent behavior, tenant isolation, and enquiry consent. Public deployment, billing activation and live payments require separate approval.

## Application and Cloudflare

- Keep the React and Vite frontend. Replace the Hono routes and D1-style database adapter with Express routers and parameterized PostgreSQL queries. Keep the existing URLs and API shapes where practical so the migration can be checked against the same buyer, seller and admin journeys.
- Use the same Express app on Node locally and Cloudflare Workers through its Node HTTP adapter. Serve the frontend with Workers Static Assets. Use Hyperdrive for the PostgreSQL connection on Workers. The hosted PostgreSQL provider, Cloudflare resource IDs and custom domains can be chosen before deployment. [Express on Workers](https://developers.cloudflare.com/workers/tutorials/deploy-an-express-app/) · [PostgreSQL via Hyperdrive](https://developers.cloudflare.com/hyperdrive/examples/connect-to-postgres/)
- Prefer normal PostgreSQL over a localhost connection string. Docker Desktop is installed and its daemon was unavailable during inspection. Use a development-only embedded PostgreSQL runtime if that avoids requiring a daemon, and check the real PostgreSQL client path independently. Keep development database tooling outside the Worker and client bundles.
- Copy durable local data from the existing SQLite file into a separate PostgreSQL database using an explicit, repeatable migration. Verify record counts, foreign keys, prices and active catalogue revisions before switching. Keep the SQLite file as the rollback copy. Clear disposable sessions, codes and rate counters at cutover if required by the auth adapter.
- Use PostgreSQL transactions and per-store locking for publication, entitlements and other concurrent changes. Preserve database-enforced tenant boundaries, stock and integer-paise pricing, bulk import limits, and enquiry confirmation. Use PostgreSQL's built-in indexed search. Reuse the existing provider interface and agent tools.

## Images and the Free plan

Interpret `cdl` as CDN. Sellers can add an optional photo to each product they own. Local development uses a local file store. The Cloudflare configuration targets R2 object storage with CDN delivery through a custom domain when available. PostgreSQL holds image keys. Start with one size-bounded, versioned thumbnail per SKU. Keep publishing and image mutations tenant-scoped. Carry a photo forward when a catalogue replacement matches the same store and product identity. Sellers can explicitly replace or remove it. Cloudflare requires an R2 subscription to provision storage. [R2 setup](https://developers.cloudflare.com/r2/get-started/) · [CDN caching](https://developers.cloudflare.com/cache/interaction-cloudflare-products/r2/)

Hyperdrive's Free allowance is 100,000 database queries per day. Assess this alongside the Workers CPU limit, R2 usage and model allowance. Use bulk SQL, pagination and image caching. Measure actual usage before launch. [Hyperdrive pricing](https://developers.cloudflare.com/hyperdrive/platform/pricing/) · [Workers limits](https://developers.cloudflare.com/workers/platform/limits/) · [R2 pricing](https://developers.cloudflare.com/r2/pricing/)

## Visual direction

Use the [MetaMusic reference in the repo](../../../rough/metamusic-design-md-full.md) as inspiration for warm paper, strong type and blue accents. Build CatalogMatchAI around the seller's catalogue sheet, with original layout, copy and components. Prefer clear price and stock columns, sparse borders and deliberate spacing. Reserve visual emphasis for actions and useful state.

- **Landing.** A direct headline explains the job. A small demo catalogue shows actual columns and prices. The first viewport offers the real demo and seller sign-up. Plan prices follow in a simple comparison.
- **Storefront.** The store name, search field and product list lead. Desktop rows expose thumbnail, product, SKU, stock and price. Mobile keeps price and stock visible. The assistant sits beside search as another way into the same data, and the enquiry review remains explicit.
- **Seller and admin.** Give catalogues, product management, enquiries and plan controls clear navigation and compact tables. Use status colors for stock, validation and enquiry outcomes. Keep feedback near the action that created it.
- **Weight.** Use existing UI dependencies, shared CSS, route-level loading where useful and lazy product thumbnails. Measure the compressed landing bundle against the current entry bundle of about 117 KiB gzip.

```text
CatalogMatchAI                     Plans   Log in   Create storefront

Put your wholesale catalogue online.
Share one link for buyers to search stock and request a quote.

[Open the demo]  [Create a storefront]

Sharma Electronics
Product                     SKU           Stock        Unit price
Wired optical mouse         MOU-101         160              ₹450
```

## Local acceptance

Run `npm run verify` with PostgreSQL fixtures and a Cloudflare build dry run. Cover import and replacement, tenant isolation, product-image validation and access, search with real inventory, enquiry approval, and the large catalogue case. Inspect desktop and mobile views for the landing page, storefront, and both dashboards. Report the local result separately from Worker runtime and hosted resource checks.
