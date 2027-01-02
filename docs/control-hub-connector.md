# Control Hub in standalone TypingMind

Use the existing private connector for server-to-server access to Control Hub. Use GitHub Direct via TypingMind Cloud for all ordinary repository reads, review branches, commits and draft pull requests, limited only by native token permissions and repository protections. Control Hub is for master skills, verification, dashboard and governed owner proposals. No vendor rebuild or new domain is required.

## Owner setup after review

1. In the standalone TypingMind Vercel project, configure the production-only secret `CONTROL_HUB_MCP_TOKEN` to match the corresponding production variable in Control Hub. Never use the legacy Chunnel credential. Keep it separate from the private connector token, GitHub credentials, Enforcer and approval secrets. Never paste it in a chat or the TypingMind UI. Keep the existing Enforcer settings.
2. Deploy Control Hub first, then standalone TypingMind after owner review. Preview deployments reject this route. Until the server credential is present, the new connection fails closed.
3. In standalone TypingMind, select the existing private connector and add a custom remote HTTP MCP server named **Control Hub** with the exact URL `https://controlhub.dns137.com/api/mcp/control-hub` (no trailing slash). Leave upstream authentication headers empty. Use the existing connector authentication. A direct browser connection is unsupported.
4. If an earlier Control Hub entry uses /api/mcp/chunnel, replace its URL with the address above. Keep The Chunnel’s own settings unchanged. Enable Control Hub in the project conversation and refresh the tools. Verify that `get_repository_access` is offered. The available review tools depend on current Hub configuration.

## Read-only acceptance check

Ask the agent to call get_repository_access with repo impatientjedi/niche-scout and report paused, read, write and review_mode. If read is true, call get_repository and confirm the default branch is app-v1. Confirm create_review_pr is proposal-only when advertised and that push_files, create_branch, create_or_update_file and create_pull_request are absent from Control Hub. Confirm GitHub Direct advertises the ordinary GitHub tools. Do not invoke any writes. Stop on a denial. Do not start a worker, change a file or create a PR.

A scope list alone is insufficient evidence of write authority. The connector makes a fresh access check before each review operation. The Hub remains responsible for repository grants, Enforcer, path checks, branch restrictions, approval and audit at execution. The portable endpoint rejects direct execution; submit only an explicitly governed owner proposal. Never use Control Hub credentials to substitute for a missing GitHub Direct grant. Return approval links unchanged and wait for the owner's action when required.

Only repository metadata, open PRs, access checks, master skills, PR verification and CI reads, and governed owner proposals are exposed. No issue creation, merge, deployment, worker dispatch or unrelated infrastructure tools. Never retry an unconfirmed write automatically. Inspect the branch and PR first. Use smaller edits for requests over the Hub's 32 KiB limit. The private connector's outer request limit remains 64 KiB.

## Rollback

Disable this connection and remove its standalone server credential from the next approved deployment, or revert this PR. Revoke the matching standalone credential in Control Hub when retiring this client. Keep The Chunnel’s credential unchanged. No schema or repository migration is involved.
