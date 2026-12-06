# CatalogMatchAI

- [Product brief and decisions](docs/brief.md) records the requested behavior and decisions.
- [Implementation plan](docs/plan.md) lists remaining work, acceptance checks, and planned localhost routes.
- [Approved addendum](docs/requirements.md) preserves the later requirements. [Architecture decisions](docs/architecture.md) records implementation choices and rationale.
- [PERN and storefront design](docs/superpowers/specs/2026-12-05-pern-and-storefront-design.md) records the approved migration, image storage and visual direction.
- [Original project notes](rough/idea.txt) preserve the initial brief and follow-up notes. Use the latest conversation and the product brief to resolve scope.

## Working agreement

- The user approved localhost implementation. Public deployment and live payments require separate approval.
- Apply requested project changes locally, then commit and push the verified changes to `origin/main` on GitHub.
- Use Context7 or official primary docs to check runtime and library APIs. Keep credentials in ignored local secret files or provider secret storage. Use synthetic catalogue rows and identities for fixtures.
- Once implemented, source code, storage migrations, and executable checks define behavior. Keep this file as a map. Link to the canonical source when it exists, keep rationale in the brief, and update the plan checklist in the same change that passes its checks.
- Work in small, runnable slices. Run the relevant checks after each slice and `npm run verify` before handoff. Keep failures actionable.
- Require server-side tenant checks, confirmed column mappings, verified prices and quantities, and explicit review before an enquiry is submitted. Use fixtures to exercise these invariants through normal entry points.
