---
name: "project-verification"
version: "1.1.0"
description: "Establish and maintain the Control Hub repository verification contract before feature development or automatic PR readiness, for any technology stack."
---

# Project verification standard v1

Apply to every new software repository and adopt in a reviewed setup PR for existing repositories. This standard complements ready-for-review; it does not replace owner rules.

1. Identify the real runtime, project root(s), dependencies, tests and build/validation commands. Pin runtime and tools, commit the appropriate dependency lock (or reproducible toolchain inputs for projects without external dependencies), and make clean install reproducible. Do not guess commands or create empty passing tests.
2. Commit `.control-hub/verification.json` using the template. The runtime, install, test and build fields describe the actual commands. inputs lists committed dependency/toolchain input paths. For documentation or static repositories, define meaningful automated content/link/schema checks and artifact or packaging validation; do not use a no-op build.
3. Commit `.github/workflows/project-verification.yml`, triggered on every PR open, synchronize and reopen, including drafts. Use GitHub-hosted isolated runners, pinned actions, read-only token, no production credentials or production writes. Use pull_request, never pull_request_target to execute PR code. Run genuine separate checks named exactly `Project verification / tests` and `Project verification / build`. The workflow must fail on failed install/checks, not suppress errors, and produce a successful GitHub Actions run and both check results on the exact PR head. Set explicit timeouts. Adapt the example to the actual stack; previews and external integration tests are supplemental. Do not use live service calls or paid jobs unless separately authorized.
4. Keep root `AGENTS.md` with the commands, test data boundaries and this standard. Install the portable skill at `.agents/skills/project-verification/SKILL.md` for every worker. Keep existing project instructions and Claude files. `.claude/skills` is optional compatibility material. Its presence or freshness does not determine verification or skill status. A Claude copy alone cannot satisfy the portable requirement.
5. Verify in a clean checkout, attach commands and results, and open a draft PR. The initial adoption or a change to the manifest or workflow requires manual owner review; no policy bypass. For ordinary PRs, Control Hub checks the contract on the default-branch base, current head, GitHub Actions run and both named jobs, other reported checks and mergeability. It may mark eligible drafts ready, never merge. Explicit holds and protected project rules still apply.
6. If the workflow cannot run without production secrets, private dependency access, unapproved services or changes to a vendor fork, report the blocker and propose a safe setup. Do not fabricate evidence, modify branch protection, automatically deploy or incur expenses.

Templates are illustrative; choose real commands and review dependency and credential safety. The configuration audit checks file presence and manifest shape, not whether tests are meaningful. The owner reviews the initial setup for that.
