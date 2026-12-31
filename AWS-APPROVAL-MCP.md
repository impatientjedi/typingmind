# Approval-gated AWS MCP connections
Production-only on the existing standalone TypingMind project. The MCP transport exposes proposals and status only. The separate protected approval route executes precisely the displayed operation once, after owner authentication and an atomic S3 ETag claim. Pending requests expire after 15 minutes. A failure/interruption leaves an executing or outcome_unknown record that is not automatically retried; inspect AWS and CloudTrail before a new proposal. A proposal is a write to the dedicated audit bucket, not a mutation of the target resource. The owner approval token must never be entered into AI chat, the MCP connector or shared with an AI. The installation trusts the Vercel project deployment authors/administrators, who can change server code or environment configuration. Do not grant AI write access to this project or its environment variables.
 
## Production configuration
- MCP_AWS_CHANGES_ENABLED=true
- MCP_APPROVAL_BUCKET=typingmind-approval-816664384546-prod (private, encrypted, versioned in us-east-1)
- MCP_APPROVAL_LEDGER_ROLE_ARN=arn:aws:iam::816664384546:role/TypingMindApprovalLedgerProduction
- MCP_AWS_OPERATIONS_ROLE_ARN=arn:aws:iam::816664384546:role/TypingMindOperationsProduction
- MCP_AWS_IAM_ROLE_ARN=arn:aws:iam::816664384546:role/TypingMindIAMManagementProduction
- MCP_APPROVAL_OWNER_TOKEN: unique 64 lowercase hex characters (32 random bytes), encrypted production-only, separate from MCP_AUTH_TOKEN. Retrieve through trusted Vercel settings, not chat.
- Keep existing MCP_AUTH_TOKEN, MCP_AWS_PRODUCTION_ENABLED and MCP_AWS_ROLE_ARN unchanged.
- Roles trust only this project's production OIDC subject; associate the policies from connector/aws-change-policies.mjs and the inventory policy as customer-managed TypingMindManagedInventoryBoundary. Never allow modifying the boundary by MCP.
- Native private connector server URL remains https://typingmind-standalone.vercel.app. Add /api/mcp/aws-operations and /api/mcp/aws-iam as distinct custom MCPs using private connector, no OAuth or custom headers.
- Owner approval page: https://typingmind-standalone.vercel.app/api/aws-approval?id=REQUEST_ID. Inspect and approve/reject. Approval calls AWS directly and never accepts arbitrary commands or credentials.
- Initial scope is deliberately narrow: private S3 bucket creation (AWS defaults), replacement CORS config GET/HEAD with one HTTPS origin, single simple DNS record CREATE/UPSERT (no delete), EC2 start/stop and three informational tags, bounded users with no credentials and attaching the fixed inventory-only policy. No deletion, access keys, admin policy, role edits, PassRole, public bucket settings, arbitrary SDK calls or cross-account assume-role. Existing resources may change between inspection and approval; review AWS state first for disruptive changes.
- Emergency: set MCP_AWS_CHANGES_ENABLED=false and redeploy, or revoke write role trust. Preserve the approval ledger for auditing. Existing read-only connector is independent.
- Run npm test (mock execution); live verify discovery, pending proposal, rejection, wrong token, attempted direct approval from MCP, and unchanged inventory. Do not approve a real resource change to test without separate exact owner authorization.
