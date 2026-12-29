# Private GitHub connector for TypingMind Standalone

Use **Private MCP Connector → Remote Server** for this deployment. TypingMind Cloud uses a different service and will not call these routes. This adapter supports only the GitHub-hosted remote server. It cannot run local commands or arbitrary MCP servers.

## Setup

1. In the standalone browser open the remote server setup and keep the randomly generated connector token private. Keep this setup screen open. Use a password manager to transfer the token. Never use the GitHub token here.
2. In the existing Vercel project **typingmind-standalone**, add the following Production-only environment variables before merging. Mark both tokens Sensitive. If the change has already been merged, redeploy after setting the variables.
   - MCP_AUTH_TOKEN — the exact TypingMind connector token, without a Bearer prefix. The native generator produces 21 characters. The server accepts 21–128 letters, digits, underscores or hyphens.
   - MCP_GITHUB_TOKEN — a different, expiring fine-grained GitHub personal access token, without a Bearer prefix. Select only the repositories needed and grant read-only Contents and Metadata.
   - MCP_GITHUB_REPOS — comma-separated exact owner/repository names, for example impatientjedi/ai-discussion-app. No wildcard. Limit both the token and this list.
3. After the reviewed production deployment is ready, enter https://typingmind-standalone.vercel.app as the private connector address (no trailing slash). The ping verifies only the connector token. Use the same connector token for additional devices. Changing the server token invalidates the old one.
4. Add a custom remote MCP connection with server URL https://api.githubcopilot.com/mcp/ and select the private connector. Leave custom HTTP headers and OAuth client settings empty. The server supplies GitHub authentication. Do not use the Cloud connection with these instructions.
5. Verify tool discovery. For an authorized read, fetch one small known file in an allowed repository. Check that another repository is denied. Tool results go to the chosen model when used in chat and may incur model charges.

## Limits and verification

Only get_file_contents, list_branches and list_commits may be offered and called. The server validates each repository and rebuilds each outgoing GitHub request. It rejects redirects, arbitrary destinations, writes and requests outside the standalone production domain. It does not alter vendor assets or send requests to the Chunnel. The connector runs in iad1. The third-party GitHub service controls its own processing location.

The native connector sends a GET to /ping and a POST to /mcp-connect. Limits are 64 KiB incoming, 2 MiB per GitHub reply and 25 seconds upstream. Large replies fail instead of being truncated. The adapter expects finite JSON or SSE replies. A 401 indicates connector authentication failed, a 403 indicates a blocked host, origin, operation or repository, a 503 indicates missing GitHub configuration and a 502 indicates a rejected or unreadable upstream response. Preview hosts intentionally return 403.

Run node --test tests/connector.test.mjs using Node 24 or later. Tests use synthetic data. For rollback revoke the GitHub credential, remove the connector configuration and redeploy or revert the PR.
