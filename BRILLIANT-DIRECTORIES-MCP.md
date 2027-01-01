# Private Brilliant Directories MCP

The production-only BD adapter executes supported REST operations directly using the directory's own API key. The BD Developer Hub controls endpoint access by HTTP method and path. There is no BD Enforcer call, Control Hub project-registration requirement, proposal, approval page or approval ledger dependency.

## Connection

1. In the existing Vercel project, set `MCP_BD_SITES` to the comma-separated exact HTTPS canonical directory origins (no paths). Register only sites you control. This is an outbound destination safeguard, not endpoint authorization.
2. In TypingMind add a custom MCP URL `https://brilliantmcp.com`. Under advanced headers set `X-BD-Site-URL` to the canonical origin and `X-Api-Key` to that site's key. Turn OAuth off. Choose Private MCP Connector. The private connector still authenticates its transport with `MCP_AUTH_TOKEN`. Only the BD key is forwarded to the directory, never connector credentials or unrelated headers. Redirects are not followed.
3. Use separate API keys per site. Manage native permissions in BD Developer Hub. The key is handled per request, not stored in the connector or returned to the AI; TypingMind stores connection headers according to its settings. Enable only the intended site connection per chat.
4. Test `bd_verify_connection`, then a bounded read such as `bd_list_members` or `getSiteInfo`. Convenience tools project member metadata and omit contact/payment/credential fields.

## Direct REST catalog

The reviewed catalog contains 599 operations in 86 resource tools; four convenience tools and `bd_operation_schema` bring the total to 91 tools. All are discoverable with the standard BD connection, including when the old `MCP_BD_CHANGES_ENABLED`, Enforcer and approval credentials are absent. The former flag is ignored; do not remove shared AWS/GitHub credentials. The `bd_change_status` tool has been retired.

Inspect `bd_operation_schema` and call the matching `bd_api_<resource>` with the operation and arguments. GET, POST (including searches and cache refresh), PUT and DELETE execute in the same tool call. Native changes affect the live site; no subsequent approval action is required. The tool returns the actual provider response with credential-shaped data redacted, including full supported POST search results and pagination. A cache refresh remains a separate operation when needed. Use targeted read-back and desktop/mobile verification for design changes.

The fixed catalog is not an unrestricted proxy: unsupported or undocumented operations, hosted-only synthetic helpers and credential-sensitive routes/fields remain outside its implementation. Settings metadata filters and credential-sensitive setting protection remain; direct setting updates/deletes preflight an exact record with GET, so that key also needs the read permission. Responses are capped at 1 MiB, operation arguments at 14,000 characters, and the shared transport envelope at 64 KiB. These are technical limits, not approval requirements. See [BD-API-COVERAGE.md](BD-API-COVERAGE.md).

## Errors and rollout

- `BD_INVALID_ARGUMENTS`: inspect the schema and correct only documented fields. No provider call was made.
- `BD_UNKNOWN_TOOL`: select a tool advertised by tools/list.
- `BD_AUTH` / `BD_PERMISSION`: BD returned HTTP 401 / 403. Check the site and native API key endpoint permissions.
- `BD_RATE_LIMIT`: wait before retrying safe reads. Never automatically replay a write.
- `BD_OUTCOME_UNKNOWN` or `BD_RESPONSE` after a non-GET: the operation may have executed; read back live state before deciding whether to issue another request.
- For `listDesignSettings`, use `property: "setting_name"`, `property_value: "website_css"`, `property_logic: "eq"`; for `listWebsiteSettings`, use `property: "field"`.

After owner merge and deployment, refresh the TypingMind MCP tool list and confirm 91 tools. Verify the intended canonical site and a targeted read. Test denied endpoints with a read-only key before using write-capable credentials. Legacy BD proposals in the AWS ledger are retired and cannot execute through this version of the approval page; no records are deleted or migrated. Inspect live state for any previous interrupted operation before issuing a new request. AWS approvals, AWS/GitHub Enforcer and Control Hub retain their existing behavior.
