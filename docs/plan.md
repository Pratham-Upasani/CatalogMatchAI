# Localhost implementation checklist

The user approved the prototype and its [addendum](requirements.md). The [brief](brief.md) records business scope. The [PERN and storefront checklist](superpowers/plans/2026-12-05-pern-and-storefront.md) records the later migration and redesign. [Architecture decisions](architecture.md) link to the current implementation.

## Local acceptance

- [x] **Accounts and roles.** Manual signup, unique storefront URL, shared seller and admin sign-in, session-aware navigation, Google callback with a mock, and tenant isolation. [API tests](../tests/unit/api.test.ts) · [Browser workflows](../tests/e2e/workflows.spec.ts)
- [x] **Hosted supplier signup.** Automated checks cover pending verification, and business setup after verification. Returning suppliers can request a fresh link using their original login and get an error if the provider rejects it. Inbox delivery is tracked below. [API checks](../tests/unit/api.test.ts) · [Browser checks](../tests/e2e/supplier-verification.spec.ts)
- [x] **Catalogues and plans.** CSV and multi-sheet Excel preview and confirmation, add/replace/delete, product CRUD, duplicate detection, invalid-row feedback, and search index sync. Verified atomic publication, repeated chunks, combined 50/51 product cap and a 20,000-product Scale import. [API tests](../tests/unit/api.test.ts) · [Browser workflows](../tests/e2e/workflows.spec.ts)
- [x] **Plan comparison.** The public `/plans` page shows monthly prices, published product caps, daily AI request limits and disabled Buy buttons for paid plans. [Browser check](../tests/e2e/plans.spec.ts)
- [x] **Search and agent.** Catalogue-grounded results, multi-turn budget revisions, tool argument validation, stock and integer paise totals, visitor and business rate limits, token accounting and execution limits. The provider protocol was tested with a controlled transport. [Agent evaluations](../tests/unit/agent.test.ts) · [API tests](../tests/unit/api.test.ts)
- [x] **Mixed purchase lists.** Buyers set quantities per model in the search and shopping-assistant results. The purchase list sits below the results, and the enquiry review verifies the chosen products and total. [Browser check](../tests/e2e/support-chat.spec.ts)
- [x] **Enquiries.** Buyer verification through the local test inbox and a mocked email delivery API, explicit review and consent, stale-quote rejection, idempotency, seller acceptance and customer follow-up. [API tests](../tests/unit/api.test.ts) · [Browser workflows](../tests/e2e/workflows.spec.ts)
- [x] **Chat and contact.** Contact details are plain text. Homepage chat keeps platform help on the same page and labels built-in answers. The shopping assistant uses the catalogue of the opened storefront. Tests cover provider routing, phone and email redaction, fallback answers, and session continuity using an n8n-compatible fixture. [Support API checks](../tests/unit/api.test.ts) · [Shopping and support checks](../tests/e2e/support-chat.spec.ts) · [Contact check](../tests/e2e/contact.spec.ts)
- **Handoff.** See the [PERN and storefront checklist](superpowers/plans/2026-12-05-pern-and-storefront.md) for the current verification and the [README](../README.md) for local routes, demo sign-in and import.

## Credential and deployment checks

- [ ] Confirm real Google OAuth against a configured account. Automated tests mock the Google exchange.
- [ ] Authenticate the dedicated Gmail sender on localhost, deliver a verification code to an approved inbox and complete an enquiry. [Email setup](../README.md#buyer-email-verification)
- [ ] Verify transactional email from the hosted environment with a verified sender. [Email setup](../README.md#buyer-email-verification)
- [ ] Confirm real Workers AI against the behaviour evaluations with a configured tool-calling model. Local mode defaults to the rules-based simulation. The provider contract and token reports are tested with mocked transport.
- [x] Provision production PostgreSQL, Hyperdrive and Workers KV Free. Verify the PostgreSQL migrations against the hosted database. [Wrangler configuration](../wrangler.jsonc)
- [ ] Attach the production domain and verify HTTPS, auth, catalogue import, storefront isolation and photo operations with the hosted Worker. Check runtime usage against the free limits. Use separate resources if staging is enabled. [Workers limits](https://developers.cloudflare.com/workers/platform/limits/) · [Hyperdrive pricing](https://developers.cloudflare.com/hyperdrive/platform/pricing/) · [Workers KV limits](https://developers.cloudflare.com/kv/platform/limits/) · [Workers AI pricing](https://developers.cloudflare.com/workers-ai/platform/pricing/)
- [ ] Integrate and verify Razorpay subscription collection when authorized. Keep it separate from buyer enquiries.
