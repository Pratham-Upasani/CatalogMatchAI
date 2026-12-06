# Product brief and decisions

CatalogMatchAI turns a supplier's Excel or CSV catalogue into a shareable storefront where buyers can search in natural language and request a quote or follow-up for specific items. The [original project notes](../rough/idea.txt) preserve the full brief. This document records the current scope and decisions. The [implementation plan](plan.md) tracks delivery.

| Role | Requested experience |
| --- | --- |
| Supplier | Register with owner name, business name, email, phone, password, category and optional GSTIN. The original notes add Google sign-in and login for existing accounts. Registration creates a shareable `/store/<business-slug>` with the business name and zero products. The dashboard shows business details, the share link, catalogue usage and enquiries. The owner can add, replace or delete multiple catalogues at the same URL. |
| Customer | Browse the storefront and search without an account. Search or use the in-store assistant for one product, several products or a bulk list with quantities and a budget. See matching catalogue items, availability and priced totals, with a clear no-match or shortfall message. Share full name, phone, verified email and selected items when sending an enquiry. The assistant asks the buyer to review the list and confirm before submitting. |
| Admin | Sign in to an admin dashboard, view stores and plan usage, and manage prototype plan access. Suppliers receive and review enquiries in their own dashboard. On acceptance, the buyer and seller can follow up directly using contact details shared for the enquiry. |

The upload flow suggests mappings for varied column names and requires supplier confirmation. It reports duplicate products, missing product names, invalid prices and invalid stock values with row numbers.

## User decisions

- Supplier subscription tiers are Free up to 50 products, ₹500/month up to 250, ₹1,000/month up to 1,000, and ₹2,000/month up to 20,000. Each limit counts products across the store's catalogues. Stock units are independent of the product limit.
- The supplier plans page compares rates and limits and shows disabled Buy buttons for paid plans. The prototype uses administrator assignments for plan changes.
- The prototype uses localhost for the app and all storefronts. The domain will be purchased later. Cloudflare will manage DNS. Install or pin Wrangler during implementation and configure cloud access only when needed.
- The prototype handles enquiries and admin-assigned plan access. Customer purchases and supplier subscription collection are outside this stage. The original notes identify Razorpay as a later subscription integration.
- The user approved Context7 configuration and localhost implementation on 4 December 2026. The [approved addendum](requirements.md) preserves the additional requirements.
- The Contact us page displays the platform support name, email and phone supplied through the current environment. [Contact configuration](../README.md#integration-settings)
- The homepage chat provides platform guidance in place. Buyers get their storefront link directly from their supplier. The shopping assistant is available inside that storefront. [Support chat configuration](../README.md#integration-settings)
- On the homepage, signed-in suppliers with a storefront see their owner name, business name, catalogue count and a link to manage it.
- Seller enquiries display the buyer’s name, email and phone as plain text.
- Administrators and suppliers sign in through the same Login page. The homepage keeps buyer guidance separate from business registration.

## Approved prototype defaults

- Cloudflare-native TypeScript. The admin assigns prototype entitlements and downgrades that would exceed the lower cap require catalogue cleanup first.
- Excel `.xlsx` and `.csv`, with a sheet picker for multi-sheet workbooks. A valid re-upload replaces one catalogue as a unit after confirmation. Use SKU as the primary product identifier where present and normalized name plus variant/pack as the fallback. Flag overlapping identities for review so genuine variants can stay separate.
- Buyers use an email code to verify their email for enquiry submission or to return to enquiry tracking. This creates a passwordless session for the buyer. Opening a storefront requires a business login. Use a local test inbox and demo accounts on localhost. Once the enquiry is accepted, show its status and shared follow-up contact details in the customer view.
