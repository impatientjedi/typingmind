# Brilliant Directories REST coverage audit

Baseline: 170 direct REST operations in 38 resource groups from the pinned hosted MCP spec (blob 8664a552e2991cb485caa84be535d95e8949fdfa). The hosted spec is not the full directory REST API.

Reference: [BD REST API table of contents](https://support.brilliantdirectories.com/support/solutions/articles/12000108045), its 89 endpoint articles (88 model names; cache refresh is a second article for website_settings), and the [Getting Started guide](https://support.brilliantdirectories.com/support/solutions/articles/12000108045). Audit retrieved January 1, 2027. The checked-in `connector/bd-reference-models.json` records source URL, documented writable columns, key, method/route and explicit exclusions for every model. `bd-reference.mjs` compiles that frozen manifest into typed operations, preserves existing operation IDs/schemas, and adds the documented count and fields routes for table models. No runtime remote schema trust or arbitrary endpoint proxy.

Result: **599 operations across 86 resource groups** (85 of the 88 referenced model families plus token verification). This is a documented-route expansion, not a claim of universal live compatibility or exhaustive custom fields. Field schemas are limited to the pinned spec and the columns present in the reviewed reference; site-specific custom fields and new vendor endpoints may require a reviewed catalog update. Provider permissions and the site remain authoritative.

## Major additions

- Design context, atomic expected-value design apply, site-wide CSS/footer/header record lookup and update; cache refresh remains separate where needed.
- Widget placements, native labels and translations, SEO templates, image settings, website settings, categories and tree import, page/profile/post type machinery, forms and related data.
- Contact, messages, email, transaction, webhook and admin metadata families, still subject to existing policy. New intrinsically sensitive effect categories are enforced at proposal and execution, not left to an agent's classification alone.
- General count and field discovery, documented bracket-query filter arrays, and strict support for a bare field-list response.

## Intentional boundaries

The manifest explicitly excludes 32 published route mentions (including unavailable searches and unsupported/internal search-cache routes). API key administration, password-recovery sessions, one-time login links, admin-role management writes, direct send-template, and raw historical backup payloads/writes are not exposed. These are owner-only or have credential, access, contact or unstructured-secret implications under the existing operating standards. Backup metadata and supported revision-type discovery remain guarded; use the native revision UI for raw snapshots. The original 12 synthetic hosted-MCP helpers remain excluded. No unrestricted endpoint proxy, permissions duplication, or credentials in calls. API key permissions can still be more restrictive; no automatic permission adjustment.

The new design context takes a named read in ordinary mode; whole design discovery is a guarded export. Website-settings reads are guarded exports and key/value secret-shaped rows are redacted. Direct setting updates/deletes verify the exact record and its name on the server before writing; this needs GET permission in addition to the native write permission. A race with unrelated admin editing is still possible. Atomic apply requires expected values and refuses site-wide code; changes with deletion carry delete category. The server limits response size and proposal size. Redaction is defensive, not a guarantee against arbitrary embedded secrets in HTML, CSS, PHP, or free-text data: use targeted reads only.

## Verification

Unit/integration tests use synthetic data and injected mock HTTP; no live API calls, real data, credentials, owner approvals or deployments. Baseline regression tests and reference completeness, design context, expected-value apply, strict settings preflight, field-list shape, credential filtering, and access-boundary cases are exercised. The existing owner approval ledger, exact-request binding, expiry, single execution claim and fresh Enforcer enforcement remain intact. Existing static vendor assets, Vercel environment and verification workflow are untouched.

After owner merge/deploy, run read-only ScooperFinder smoke tests: verify canonical site; get site info; inspect schema for getDesignSettingsContext and read the four code names; confirm layouts_active; locate a unique CSS setting record with listDesignSettings and getDesignSetting; inspect the actual floating control before developing a diff. A real CSS proposal is a distinct owner-approved task, not part of this PR.
