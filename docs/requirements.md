# Approved implementation addendum

The user approved the plan on 4 December 2026 with the following additions. The [original prompt and notes](../rough/idea.txt) and [product brief](brief.md) remain the record of the original requirements.

1. Keep the AI provider architecture modular so Workers AI can later be replaced with Groq, Gemini or another provider without rewriting the core agent.
2. Implement an actual tool-calling AI agent with multi-turn conversation memory, catalogue search, product comparison, stock validation, budget optimization, alternative recommendations and enquiry preparation.
3. Ensure strict multi-tenant data isolation at the backend and database query levels. The customer AI agent must only access the current storefront's published products.
4. Implement individual product CRUD, SKU-based duplicate detection, combined catalogue product limits and search index synchronization.
5. Implement AI rate limiting, token usage monitoring, business-level usage quotas and maximum agent execution limits.
6. Never fabricate product information, prices, specifications or stock. All calculations must use deterministic backend logic.
7. Require explicit customer confirmation before submitting an enquiry.
8. Keep Google OAuth, email delivery and real payment integrations configurable so missing credentials do not block localhost development.
9. Implement automated unit, integration, end-to-end, security and AI agent evaluation tests. Do not mark features completed until their acceptance criteria pass.
10. Keep documentation concise and synchronized with code. Preserve my original requirements and record subsequent architectural decisions separately.
11. Never hardcode credentials or domain names. Use environment variables and separate local, staging and production configurations.
12. Use Context7 for version-sensitive documentation and official documentation as a fallback.
13. Clearly distinguish simulated features from real integrations. Do not claim an integration is working unless it has been tested.
14. Ask me whenever a genuinely blocking decision or credential is required. Do not make major changes to approved business requirements without my permission.

Proceed with end-to-end implementation on localhost. Do not deploy publicly or enable live payments without my approval.
