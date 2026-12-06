# CatalogMatchAI PERN and storefront Implementation Plan

> **For agentic workers:** Use the Superpowers executing-plans or subagent-driven-development workflow. Track verified work in the checklist.

**Goal:** Upgrade CatalogMatchAI to PERN, add CDN-ready product photos, and deliver an original, compact wholesale catalogue experience.

**Architecture:** The frontend keeps React and Vite. Express serves the same API from Node and a Workers HTTP entry. PostgreSQL owns business data, and R2 or a local file adapter owns image bytes.

**Tech stack:** PostgreSQL, Express, React, Node, TypeScript, pg, Cloudflare Workers, Hyperdrive, R2.

**Spec:** [Approved design](../specs/2026-12-05-pern-and-storefront-design.md)

## Global constraints

- Preserve routes, roles, prices, tenant isolation, agent behavior and explicit enquiry consent.
- Use localhost for changes and tests. Cloud commands are limited to local build and dry run.
- Preserve the SQLite source and keep development-only database tooling and product images outside the browser entry bundle.

## Review focus

- Identical SKUs in different stores remain isolated when images and catalogues are replaced.
- A failed import or migration cannot publish only part of a catalogue.
- A missing image, invalid image file or a mismatched tenant produces a clear result.
- Logs and runtime configuration avoid leaking secrets.
- Search and enquiry actions remain usable at 390px and by keyboard.

## Work

- [x] **Rewrite the interface.** Verified the landing page, plan navigation, storefront and seller and admin views. The storefront fits 320px, 390px and desktop widths. [Web code](../../../src/web)
- [x] **Port the API and SQL.** Express runs the auth, import, search, agent and confirmed enquiry flows against PostgreSQL. [API tests](../../../tests/unit/api.test.ts) · [Browser workflows](../../../tests/e2e/workflows.spec.ts)
- [x] **Start PostgreSQL and migrate data.** The local copy retained existing credentials, IDs and published rows. Both migrated demo accounts signed in and the demo store returned 10 products. [Rollback and retry test](../../../tests/unit/sqlite-copy.test.ts)
- [x] **Add image storage and bindings.** The PostgreSQL test verifies tenant isolation and SKU-based retention. The browser test verifies validation, upload, rendering and removal. The Cloudflare dry run packages the R2 and Hyperdrive bindings. [Photo routes](../../../src/server/image-routes.ts) · [Photo workflow](../../../tests/e2e/product-images.spec.ts)
- [x] **Verify localhost and hand off.** `npm run verify` passed with 21 unit, API and agent tests and 4 Playwright workflows. Vite reported 86.43 kB gzip for the main JavaScript entry. The app is running at `http://localhost:5173`.
- [x] **Verify the Worker locally.** Local and production Wrangler dry runs packaged the app. Wrangler in Ubuntu ran the storefront and seller sign-in against PostgreSQL 17 and verified upload, delivery and removal through emulated R2. The native Windows Worker runtime failed to start on this machine.
- [ ] **Verify hosted resources after approval.** Run the [deployment checks](../../plan.md#credential-and-deployment-checks) against the approved PostgreSQL, Hyperdrive and R2 resources and measure Cloudflare Free usage.
