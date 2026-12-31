# Reusable private MCP connector — AWS inventory preview

This change adds a first-party AWS inventory MCP server (AWS SDK, not the AWS managed MCP script runner). It shares the native TypingMind /ping and /mcp-connect connector interface with the existing GitHub adapter. No vendor UI assets or production routes from the base branch are modified. The destination is our own /api/mcp/aws endpoint, not an impersonation of the AWS managed MCP URL. No arbitrary URL forwarding, shell, Python, credentials or mutation tools are exposed. GitHub remains production-only and repository scoped.

## Preview setup (do not enable production)

1. Use the Vercel preview for branch review/reusable-aws-mcp in typingmind-standalone, not the production domain. Verify Vercel is using the Team OIDC issuer and system environment variables are available.
2. In AWS IAM, create or reuse the Vercel OIDC identity provider with URL https://oidc.vercel.com/impatientjedis-projects and audience https://vercel.com/impatientjedis-projects. If the project's actual issuer differs, stop and update the trust relationship accordingly.
3. Create a dedicated role (e.g. TypingMindInventoryPreview) with the following trust relationship, replacing ACCOUNT_ID. This trusts the exact Vercel project and preview environment, not a single branch; Vercel's OIDC subject does not distinguish branches. Only use this if project preview deployment authors are trusted. The gateway additionally checks its branch and host. Do not attach any write policies. Use the permission policy in connector/aws-inventory-policy.json. This role does not grant access to other accounts automatically.
```json
{
  "Version":"2012-10-17",
  "Statement":[{
    "Effect":"Allow",
    "Principal":{"Federated":"arn:aws:iam::ACCOUNT_ID:oidc-provider/oidc.vercel.com/impatientjedis-projects"},
    "Action":"sts:AssumeRoleWithWebIdentity",
    "Condition":{"StringEquals":{
      "oidc.vercel.com/impatientjedis-projects:aud":"https://vercel.com/impatientjedis-projects",
      "oidc.vercel.com/impatientjedis-projects:sub":"owner:impatientjedis-projects:project:typingmind-standalone:environment:preview"
    }}
  }]
}
```
4. In the existing Vercel project's environment settings, set Preview-only, branch-specific variables for review/reusable-aws-mcp:
   - MCP_AWS_ROLE_ARN: the role ARN.
   - MCP_AUTH_TOKEN: a newly generated strong random secret (21–128 ASCII letters, numbers, underscore or hyphen; 32+ recommended). Use a password manager; do not paste secrets in chat or commit them. Mark Sensitive.
   - Do not set MCP_AWS_PRODUCTION_ENABLED.
5. Redeploy the preview. Open its exact Vercel deployment hostname in your browser (authenticate to Deployment Protection if necessary). In that preview's Private MCP Connector → Remote Server setup, enter the same preview origin and the new connector token. Then create a remote MCP connection with URL https://PREVIEW_HOST/api/mcp/aws, selecting the private connector, without custom OAuth credentials. The connector validates the exact request host and same origin. Native client compatibility still needs live verification.
6. Call aws_identity first; ensure the returned account and assumed role are the expected ones. Call aws_regions, aws_s3_buckets and aws_route53_zones. Call aws_resource_indexes and aws_resource_search against an existing view; Resource Explorer inventory depends on enabled indexes and supported resource types. Do not create or change indexes during testing.
7. Have an IAM administrator simulate the role for representative writes (s3:DeleteBucket, ec2:TerminateInstances, route53:ChangeResourceRecordSets, iam:CreateUser, lambda:UpdateFunctionCode) and confirm these are denied. Never attempt a real mutation to prove denial. Also confirm the adapter rejects tools such as DeleteBucket, aws___run_script and unknown input fields. Verify no credentials or private object contents are exposed.
8. Test the intended TypingMind preview UI and a real read-only chat. Until all live gates pass, do not merge/promote or enable production.

The 15 initial tools are identity, enabled regions, Resource Explorer indexes and search, S3 bucket metadata, EC2 instances and volumes, VPCs, Route 53 zones, Lambda and RDS metadata, CloudFront distributions, Organizations accounts, IAM users and roles. Resource Explorer is not guaranteed to cover every resource. Regional tools operate one region at a time and continuation tokens must be followed. No billing, S3 object contents, secrets, database record access, arbitrary AWS API calls or cross-account assume-role tools in this release. Data returned to chat may be processed by the selected model.

## Verification and rollback

Run npm ci --ignore-scripts and node --test tests/*.test.mjs on Node 24+. The tests exercise mock SDK calls, not a live AWS account. Preview and production gateway access fail closed by default; production additionally requires explicit MCP_AWS_PRODUCTION_ENABLED=true and a separately reviewed role trust for production. Do not promote this branch without owner review. To revoke preview access, remove its environment variables and revoke the role trust or remove its permissions, then redeploy. The original GitHub module and tests are unchanged.
