# 0003. Authenticate CI uploads with GitHub Actions OIDC

- **Status:** Proposed. To be validated during M3, when the ingest endpoint is built.
- **Date:** 2026-12-03

## Context

- Uploads must be attributable to a repository and impossible to forge. Otherwise anyone could
  poison another repository's flake history.
- Static API tokens have to be created, stored as CI secrets, rotated and revoked. They leak
  through logs and forks, and they add a setup step that hurts adoption.
- GitHub Actions can mint a short-lived OIDC ID token for a job when the workflow grants
  `permissions: id-token: write`. The token is signed by GitHub, and its claims include
  `repository_id`, `repository_owner_id`, `sha`, `ref`, `run_id` and `run_attempt`.

## Decision

The Action requests an ID token with audience `unflake` and sends it with each upload. The server:

1. verifies the signature against GitHub's published JWKS (cached), with `iss` set to
   `https://token.actions.githubusercontent.com`, our `aud`, and a valid `exp`;
2. maps **`repository_id`** to a repository where the Unflake GitHub App is installed. It uses the
   ID, not the name, because repositories get renamed and transferred;
3. takes `sha`, `ref`, `run_id` and `run_attempt` from the token's claims, not the request body,
   so run metadata can't be spoofed.

## Consequences

- Setup needs no secrets: one workflow step plus the `id-token: write` permission.
- Run metadata is trustworthy by construction.
- **Fork pull requests can't mint OIDC tokens.** We must choose before M3 ships:
  - **(a)** A `workflow_run`-triggered follow-up in the base repository uploads the fork run's
    artifacts. This is secure but needs more setup.
  - **(b)** Accept tokenless uploads for public repositories, rate-limited and marked untrusted.
    Untrusted data never affects main-branch scores.
  - **(c)** Don't support fork PRs at first, and document that.
- Ingest auth is tied to GitHub Actions. Other CI providers (M6) will need a repo-scoped token
  path, stored hashed and shown once.

## Alternatives considered

- **Per-repository API tokens.** Familiar, but adds a secret to manage and a step that hurts
  adoption.
- **Trusting a repository name in the request body.** Trivially forgeable.
