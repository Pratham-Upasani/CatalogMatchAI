# CatalogMatchAI

CatalogMatchAI creates a public wholesale storefront from Excel or CSV and lets buyers request a reviewed purchase list. The app uses PostgreSQL, Express, React and Node.

## Local development

Use Node.js 24 or newer.

```sh
npm ci
npm run db:seed
npm run dev
```

`db:seed` applies PostgreSQL migrations and creates local demo credentials in `.wrangler/demo-accounts.json`. Set `DATABASE_URL` for a local PostgreSQL server. With an empty URL, development uses embedded PostgreSQL over loopback and stores its data under `.wrangler`. Use `npm run db:migrate` after adding a migration.

To move an existing `.wrangler/catalogmatch.sqlite` database into an empty local PostgreSQL database, run `npm run db:import-sqlite` before seeding. The command reads the SQLite file in place, copies durable records atomically and verifies the published catalogue counts.

| Local route | Use |
| --- | --- |
| `/` | Landing page at `http://localhost:5173` |
| `/register` | Supplier registration |
| `/login` | Shared sign-in for suppliers and administrators |
| `/seller`, `/seller/enquiries` | Catalogue management, product photo uploads and enquiry review |
| `/plans` | Public comparison of monthly prices and supplier limits |
| `/contact` | Platform support name, email and phone |
| `/admin` | Admin dashboard and prototype plan assignment |
| `/store/sharma-electronics` | Demo product search and shopping assistant |
| `/customer/enquiries` | Customer enquiry status and follow-up |

Try `30 mice, 30 keyboards, 25 USB drives within ₹1,50,000` in the demo store. Use the [sample CSV](public/samples/wholesale-catalogue.csv) to try an import. For a buyer enquiry, the local test inbox shows the verification code in the same browser.

## Integration settings

Settings are in [.dev.vars.example](.dev.vars.example). The seed command generates a secret on first run. Keep provider keys in `.dev.vars` or Worker secret storage. Restart the local server after changing them.

| Integration | Local behavior and live configuration |
| --- | --- |
| AI | Default rules-based simulation. For Workers AI, set `AI_PROVIDER=workers-ai`, `AI_MODEL` to a tool-calling model, `AI_BASE_URL` to the account's OpenAI-compatible `/ai/v1` base URL, and `AI_API_KEY` to its scoped token. A different compatible endpoint can use `AI_PROVIDER=openai-compatible`. |
| Google | The sign-in button appears when both `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` are set. Register the exact `/api/auth/callback/google` URL for the current app origin. |
| Email | The test inbox runs on loopback only. See [Buyer email verification](#buyer-email-verification) for real delivery. |
| Support | `SUPPORT_NAME`, `SUPPORT_EMAIL` and `SUPPORT_PHONE` set the contact details displayed for the current environment. |
| Support chat | Home and Contact us use the authenticated, published n8n Chat Trigger when `N8N_CHAT_URL` and `N8N_CHAT_AUTHORIZATION` are set. It returns `output` or `text` without streaming. Local development can use a loopback OpenAI-compatible chat completions URL via `SUPPORT_AI_URL`, `SUPPORT_AI_MODEL` and `SUPPORT_AI_KEY`. If neither provider responds, the widget labels its built-in guidance. The chat answers platform questions in place. `N8N_CHAT_DAILY_LIMIT` defaults to 50 provider-backed turns per day. |

| Photos | Edit an existing product to upload or remove its JPEG, PNG or WebP photo. Uploads are limited to 512 KiB per image. Production uses Workers KV and serves photos through the storefront. Local development uses ignored file storage or the local R2 binding. |
| Payments | Admin plan assignments simulate subscription entitlements. Live collections are outside the prototype. |

For a local model server such as llama.cpp, set the three `SUPPORT_AI_` values in `.wrangler/support-model/.env` and start the model server with its API key and loopback binding. Model weights and credentials stay outside the app build.

### Buyer email verification

In API mode, **Send verification code** emails a six-digit code to the buyer. They enter it in the enquiry form within five minutes. Their email is verified before they can submit the enquiry. The browser test inbox is limited to localhost in local-inbox mode.

For a real Gmail sender on localhost, enable Google 2-Step Verification and create an app password on the dedicated sender account if available. Set `EMAIL_MODE=gmail`, `GMAIL_SENDER` and `GMAIL_APP_PASSWORD` in the ignored `.dev.vars` file. Run `npm run email:verify-gmail` to verify SMTP authentication without sending an email. Restart the app to enable delivery and test the enquiry form with an approved inbox. [Google app password setup](https://support.google.com/accounts/answer/185833)

For Resend, verify a sender domain by adding the provider's DNS records. Set `EMAIL_MODE=api`, `EMAIL_API_URL=https://api.resend.com/emails` and `EMAIL_FROM` to an address on that verified domain. Store `EMAIL_API_KEY` in the local secret file for a localhost check or in Worker secrets for the chosen hosted environment. Use an approved mailbox to verify delivery, enter the received code, and confirm that an enquiry can be submitted. Automated tests simulate the provider response. [Verified domains](https://resend.com/docs/dashboard/domains/introduction) · [Send Email API](https://resend.com/docs/api-reference/emails/send-email)

## Verification

`npm run verify` runs type checking, formatting/lint, local documentation link checks, unit and API tests, agent evaluations, a Vite and Wrangler dry-run build, and isolated Playwright tests. Run `npm test -- tests/unit/agent.test.ts` for the focused agent evaluations. Playwright uses local Chrome on Windows when installed. Otherwise use `npx playwright install chromium` once. The test database lives under `.wrangler/e2e`.

The [implementation checklist](docs/plan.md) records deployment checks. Before deploying, apply the PostgreSQL migrations and replace the placeholder Hyperdrive and Workers KV IDs in an environment-specific Wrangler configuration. Set `APP_URL` to the intended HTTPS origin and save `AUTH_SECRET` in Worker secret storage. Set `AI_PROVIDER=workers-ai` and `AI_MODEL` to a tool-calling model when the Workers AI binding is configured. [Wrangler configuration](wrangler.jsonc) · [Architecture decisions](docs/architecture.md)
