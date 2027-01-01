# Consolidated connector review and rollout

Historical rollout notes for the earlier consolidated PR. The current BD connector uses native API-key permission checks instead of the prior BD approval flow; see [BRILLIANT-DIRECTORIES-MCP.md](BRILLIANT-DIRECTORIES-MCP.md). AWS and GitHub protections described here remain in place.

## Review scope
This PR includes the exact connector history from original PRs #2, #3 and #4, with only repository verification setup added. It targets `main`. The former production connector branch `review/reusable-aws-mcp` must not be deleted; it continues to serve the current deployment until the owner makes a separately approved production branch change. No live environments, access grants or Enforcer policy rules are modified here.

## Verification contract
Run Node 24.24.0, `npm ci`, `npm test`, `npm run build` on a clean checkout. This is a manual verification adoption PR on an existing fork, not automatic enrollment. The existing Control Hub standard requires both exact-head GitHub Actions checks and manual owner review of new contract/workflow. The build performs static output validation and serverless connector module/dependency checks; no production services are called.

## Production checks still required
The earlier preview-only PR #3 listed live AWS account/role and read calls, IAM denial simulation and TypingMind compatibility as pending. Its current branch is serving production; this PR does not silently declare those live checks passed. Confirm those checks with the owner before production branch migration. The connector suite covers the simulated denial, authentication, exact approval, scope, replay and fail-closed behavior. The new server gate must be verified using read-only ScooperFinder connection and targeted metadata; use an approved synthetic resource for any mutation tests. If token mismatch or unregistered scope blocks a request, resolve configuration without bypassing the rule. Never perform a real site mutation as part of GitHub CI.

## Owner rollout
After review and required verification, merge the consolidated PR into `main`. Review whether to switch the standalone Vercel Production Branch to `main`; it currently follows the old connector branch. Do not change this or promote a production deployment automatically. Other Vercel projects linked to the fork can have different deployment settings; inventory before changing them. Both server-side token environments have been configured by the owner, but end-to-end token matching is not yet proven. Maintain the old branch as rollback reference. After owner-authorized deployment, verify the current production SHA and the connector's read-only policy behavior before approving any BD write. Supersede the old review PRs only when the consolidated review is accepted, without deleting branches.
