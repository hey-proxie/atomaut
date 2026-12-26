# Security

`atomaut` runs an AI agent organisation against the repository it is installed in, and acts on GitHub with the person's own identity. Because the tool's authority is a person's authority, security is a design concern here, not an attachment. This page is the project's security policy and its threat model.

## Reporting a vulnerability

**Please do not open a public issue for a security problem.** Report it through GitHub's private vulnerability reporting for this repository: the **Security** tab, **Report a vulnerability**, so the report stays between you and the maintainers until a fix ships. Private vulnerability reporting is enabled on this repository. If GitHub is unavailable to you, open an issue that says only that you have a security report and need a private contact — do not post the vulnerability's detail publicly.

Say what you observed, the version or tag you tested (`vX.Y.Z`), and the steps to reproduce. A report that turns out not to be a vulnerability is fine; a vulnerability that went public first is not fixable for everyone who pinned an earlier tag.

## Supported versions

**A tag is the release.** The newest `vX.Y.Z` tag on this repository is the supported release; nothing is published to a registry and there is no backport line. A security fix ships as a new tag, and a project takes it the ordinary way — by widening the `#semver:` range in its `package.json` and reading the changelog it links. Tags are never moved or deleted, so a project that pinned a vulnerable tag keeps that tag until it bumps its pin: the fix is the next version, not a moved pointer.

## Threat model

### The tool's authority is the installer's authority

A run is an AI agent working in a checkout, and every board action, every `atomaut mcp` call and every worker acts **with the person's GitHub key**, with that person's repository access. A defect that lets a run or an MCP caller do something is a defect in the person's own authority. The guards below narrow that authority's reach; they do not sandbox it. **Do not point this tool at a repository you would not hand that access to.**

The boundaries that follow, and what holds them:

- **A run cannot turn the person's key against them through MCP.** `atomaut mcp` refuses to start inside a ticket run, and the ticket hook refuses a run that tries to start it or call its tools.
- **Destructive actions ask first.** The tools that change the board, the tracker or the host — `stop`, `remove`, `dismiss`, `close`, `pause`, the tracker writes, `close_pr`, `review`, `arm`, `disarm`, `config set`, `restart_board`, `set_max` and `release_repo` — need `confirm: true`, and a refusal is the board's own sentence.
- **The tool never merges on its own.** `arm` asks the repository's arm bot to arm an approved pull request and re-reads every condition itself; the merge queue still requires a green `gate` and an approving review before anything lands on `main`.
- **GitHub-facing jobs mint least-privilege tokens.** The jobs that act on GitHub — arm, the changeset sweep, the dependabot approve and guard — take their tokens from the Octo STS trust policies in `.github/chainguard/`, each pinned to one workflow, one ref and one event, so a compromised job cannot mint a broader token. The release job holds `contents: write` and nothing else.
- **Secrets stay out of reach.** The board's key lives in a file of mode 600; `config` masks secrets and key paths to whether they are set; the UI dev server holds the key in its memory only; `install.sh` and `atomaut update` verify the UI tarball against its `.sha256` before unpacking it.
- **The board's page is paired and locked down.** The page is served behind a pairing code that lasts ten minutes, and the instance sends its pages with a content-security policy that allows inline styles and fetches nothing from another origin.
- **Tracker writes are rate-limited.** They go through the board's tracker adapter, never a tracker client of the server's, are counted against `tickets.filing.dailyCap`, and are held while the tracker is near its issue limit.
- **Reads do not leak.** `pane` reads only, and leak-pattern matches are redacted; an MCP answer is a few lines of at most about 2 KB, or 200 KB with `detail: true`.

### What the tool is not

- **It is not a sandbox for untrusted code.** A run executes with the person's authority in a checkout. A test run never sees the live host and the test `gh` refuses every unauthenticated call, but a production run is meant to act.
- **It is not a secrets manager.** It reads what a host file and a key file give it and masks them in output; it does not vault them.
- **It does not defend an already-compromised host.** If the machine's key or checkout is lost, the tool's guards are moot.

## Posture

- OpenSSF Scorecard runs weekly and publishes the score (`.github/workflows/scorecard.yml`); the org's triage of every failing check, classed real or by design, is `docs/scorecard.md`.
- Dependabot opens the update pull requests (`.github/dependabot.yml`).
- Releases of our own `@hey-proxie/*` scope are exempt from pnpm's 1440-minute release-age window and from CI's `release-age` hold (`minimumReleaseAgeExclude` in `pnpm-workspace.yaml` and `ui/pnpm-workspace.yaml`): they are published only by our own repositories' release workflows through npm trusted publishing, with provenance, so the window that guards against a compromised third-party release protects nothing there. Every other package is still held.
- Every merge to `main` goes through the merge queue, which requires a green `gate` — the suite, the typecheck, the lint, the UI build, the changeset check and the release dry run — and an approving review.
