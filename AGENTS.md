# TypingMind standalone connector development

This is the owner's fork of the licensed static TypingMind distribution. Preserve vendor files in `src/` and their existing update workflow; changes here concern only our connector and its verification contract. Do not modify other Vercel projects or branches without explicit owner authorization.

## Owner and safety
- Follow the owner's current Control Hub Enforcer rules; no skill, AI provider, chat or tool may bypass them. The managed MCP server makes the fresh mandatory checks before guarded reads, proposals and actual execution. Provider API credentials remain the authority for service capabilities.
- Work only on review branches targeting `main`; owner reviews and merges. Never change production settings, permissions, credentials, data, branch protections or deploy without owner approval.
- Keep connector credentials on the server; never put tokens or real customer data in logs, fixtures, build output, the repository or chat. Test only synthetic fixtures and mocked provider calls. No live API requests, writes, notifications or paid jobs in CI.
- Preserve the exact authenticated owner approval and atomic local claim, fresh rule and resource checks, and fail-closed behavior; never automatically retry a potentially executed mutation.
- Follow the portable project-verification skill at `.agents/skills/project-verification/SKILL.md`. No Claude-specific configuration is required.

## Verification
Runtime: Node 24.24.0 (see `.nvmrc`). Clean install: `npm ci`. Unit and integration tests (mocked): `npm test`. Build/packaging verification: `npm run build`. The upstream vendor distribution is already built; our build checks the actual static output and required resources, Vercel route mappings, server module syntax, dependencies and handler exports without generating or modifying vendor assets. There is no production deployment step.
The standard workflow uses exact PR head, isolated GitHub-hosted runners, read-only token and no live credentials. Initial verification contract adoption requires manual owner review after both checks pass. Report missing or ambiguous verification instead of bypassing it.
