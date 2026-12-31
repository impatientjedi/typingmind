# Server-side Enforcer
The private production connector requires the dedicated server-only CONNECTOR_ENFORCER_TOKEN (64 lowercase hex characters), identical to the token in Control Hub production. Never reuse the MCP, owner, GitHub or API key token. Configure Hub before deploying this branch; missing policy, token, registration or a denied decision blocks the provider request. No fallback or model skill is needed.

All AWS and BD writes still use the existing exact owner approval page. BD additionally asks which effects apply (mandatory live/deletion classification is automatic). The gate uses existing project resource links and current Enforcer rules; provider API keys/IAM roles remain authoritative. The owner click is the only approval; the server consumes the local claim and then checks Control Hub immediately before execution. Do not retry an ambiguous outcome.

Non-guarded reads require an active registered resource. Customer-data exports require an explicit Allow; broad BD reads are conservatively classified as export unless they are known metadata-only groups. Protocol discovery remains read-only and can work without a configured Enforcer. No token is sent to provider APIs.
