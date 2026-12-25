# Architecture Decision Records

Short documents that capture one significant decision each: the context, the decision, and its
consequences. See [ADR-0001](0001-record-architecture-decisions.md) for why we keep them.

| ADR                                                   | Title                                                                   | Status   |
| ----------------------------------------------------- | ----------------------------------------------------------------------- | -------- |
| [0001](0001-record-architecture-decisions.md)         | Record architecture decisions                                           | Accepted |
| [0002](0002-parse-reports-on-the-client.md)           | Parse test reports on the client; ingest normalized digests             | Accepted |
| [0003](0003-authenticate-uploads-with-github-oidc.md) | Authenticate CI uploads with GitHub Actions OIDC                        | Proposed |
| [0004](0004-durable-object-per-repository.md)         | One Durable Object per repository as the single writer                  | Proposed |
| [0005](0005-test-identity.md)                         | Identify a test by a hash of its normalized identity                    | Accepted |
| [0006](0006-xml-parser.md)                            | Parse XML reports with `@rgrove/parse-xml`, behind one adapter          | Accepted |
| [0007](0007-digest-format.md)                         | Describe a run in a versioned JSON digest (v1)                          | Accepted |
| [0008](0008-github-action.md)                         | Gate the job in an Action that fails open, with a local quarantine file | Accepted |
| [0009](0009-release-the-action-as-a-bundle.md)        | Release the Action as a bundle, on tags rather than on `main`           | Proposed |

## Writing a new ADR

1. Copy [`template.md`](template.md) to `NNNN-short-title.md`, using the next free number.
2. Start with status **Proposed**. Open a PR, discuss, then mark it **Accepted** when merged.
3. Never rewrite an accepted ADR's decision. Supersede it with a new ADR, and link both ways.

**Write one when** a change is hard to reverse, adds a significant dependency, touches storage,
auth or a public interface, or trades one quality for another (cost vs. latency, simplicity vs.
flexibility).
