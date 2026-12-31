# Private Brilliant Directories MCP
Production-only read-only adapter registered alongside GitHub and AWS. No writes, general API calls, or arbitrary outbound URLs.

1. In the existing Vercel project, add exact HTTPS canonical directory origins to the comma-separated production environment variable `MCP_BD_SITES` (no paths). Deploy after editing. Register only sites you control. The initial entry is ScooperFinder; both apex and www variants are explicitly registered to support the canonical address.
2. In TypingMind add a custom MCP URL `https://brilliantmcp.com`. Under advanced headers set `X-BD-Site-URL` to the exact canonical registered origin and `X-Api-Key` to that site's API key. Turn OAuth off. Choose Private MCP Connector. This exact destination is intercepted locally by the connector, not forwarded to the official hosted MCP: the API key goes only to that registered website's HTTPS REST API, no redirect forwarding.
3. Use a separate API key per site, with GET permissions only for authentication, users (including list permission), membership plans and categories. Disable sensitive-data permissions. The key is handled per request, not stored in the server or returned to the AI. TypingMind stores connection headers according to its own settings.
4. Test `bd_verify_connection` and then `bd_list_members` with limit 5. Other tools: `bd_list_membership_plans`, `bd_list_categories`. Outputs are bounded and projected; member emails, payment data, credentials, and arbitrary metadata are excluded.
5. To prevent tool-name ambiguity or cross-site confusion, enable only the intended directory connection per chat.

No approval-gated writes are exposed in this version. Future writes must be individually scoped and use the existing separate owner approval system. Do not grant AI repository or Vercel deployment administration rights to this connector.
