# BD page inspection (`bd_inspect_page`)

Read-only, static inspection of one public page of the connected directory. It is advertised only when the approval-enabled REST catalog is (`MCP_BD_CHANGES_ENABLED=true`), alongside `bd_operation_schema` and `bd_change_status`.

**Input:** `selector` (tag, `.class`, `#id` or a combination; no descendant selectors) and optional `path` (site-relative, no host or query string).

**Returns:** matching elements (tag, id, classes, inline style, `data-`/`aria-` and a few other attributes, ancestors), CSS rules from inline `<style>` and same-origin stylesheets that mention the class or id (with any enclosing `@media`), script snippets that mention it, the sources read, and skipped cross-origin hosts.

## Safety
- The destination is the owner-allowlisted site origin only. Redirects are an error, cross-origin assets are listed and never fetched.
- The BD API key, cookies and browser sessions are never sent. The existing production, origin, connector-token and site-allowlist checks and the existing ordinary-read Enforcer check (no extra categories) run first; no new permission model was added.
- Bounded sizes: 1.5 MiB page, at most six stylesheets and six scripts of 512 KiB, 10 elements, 15 s per request. Output is withheld if it would contain the API key.
- Never executes page JavaScript.

## Known limits (deliberate)
No computed styles, screenshots, mobile viewport rendering, runtime-generated DOM or console errors. Those need a headless browser, which is not available in this Vercel function setup without new infrastructure; see the PR description for the decision required.
