# Server-side Enforcer

AWS and GitHub retain the existing server-side Enforcer contract. The private production connector requires the dedicated server-only CONNECTOR_ENFORCER_TOKEN (at least 25 printable ASCII characters, including uppercase letters, lowercase letters, digits and symbols; no whitespace), identical to the token in Control Hub production. Never reuse the MCP, owner, GitHub or API key token. Missing token, unavailable gate, or a denied decision blocks the governed provider request; missing policy or registration blocks guarded operations. No fallback or model skill is needed.

AWS writes use the existing exact owner approval page. The gate uses existing project resource links and current Enforcer rules; provider IAM roles remain authoritative. The owner click is the only approval; the server consumes the local atomic claim and then checks Control Hub immediately before execution. Do not retry an ambiguous outcome. GitHub keeps the existing read scope and governed review-branch workflow. Control Hub's own connector behavior is unchanged.

## Brilliant Directories exception

BD operations use the site's native API key permissions and the private connector's technical safeguards, not this Enforcer service. All supported operations execute directly. No Control Hub handshake, project association, Enforcer token or owner approval is required by the BD handler. The former BD proposal flow is retired; existing AWS owner credentials and ledger remain necessary for AWS. See [BRILLIANT-DIRECTORIES-MCP.md](BRILLIANT-DIRECTORIES-MCP.md) for BD connection and diagnostics.
