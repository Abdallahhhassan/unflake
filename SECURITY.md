# Security policy

## Reporting a vulnerability

**Please don't open a public issue.** Use GitHub's private vulnerability reporting: go to this
repository's **Security** tab and choose **Report a vulnerability**. You'll get an acknowledgement
within a few days, and we'll coordinate a fix and disclosure with you.

## Supported versions

Unflake is pre-1.0. Only the latest commit on `main` and the latest published packages receive
fixes.

## What we care about most

- Forged or cross-tenant uploads: one repository affecting another's history or verdicts.
- Authentication of CI uploads (GitHub OIDC) and of GitHub webhooks (HMAC signatures).
- Leakage of test data, tokens or failure output beyond what a user opted into.
- Supply-chain risks in the GitHub Action and the published packages.

## Practices in this repository

- No long-lived upload secrets; CI uploads are planned to use GitHub OIDC
  ([ADR-0003](docs/adr/0003-authenticate-uploads-with-github-oidc.md)).
- Report parsing runs in the user's CI. The service receives normalized digests without failure
  output by default ([ADR-0002](docs/adr/0002-parse-reports-on-the-client.md)).
- CI runs with read-only permissions by default.
- Dependabot waits seven days before proposing new releases.
- Fixtures are scrubbed of machine-identifying data before they're written.
