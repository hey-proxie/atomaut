# The identity split: three names, what each is, and what a move would touch

This is a proposal, not a change. The repository carries three names at once: the GitHub repo `hey-proxie/atomaut`, the package and CLI `agent-org`, and a legacy `a11ign` that lives in 2,067 tracked files. This page records what each name is, where the legacy one lives, and what a split would and would not move, so the decision can be made before anything moves. Measured on `main` at `f2c54887b`.

## The three names, as they stand

| Name | What it is today | Where it appears |
|---|---|---|
| `hey-proxie/atomaut` | The GitHub repo: source, releases, CI, install URLs | Repo About, README badges, `install.sh`, workflows |
| `agent-org` | The package and CLI: `package.json` name, `bin`, README title, `~/.agent-org/`, the `AGENT_ORG_*` environment | `package.json`, `install.sh`, docs |
| `a11ign` | The legacy name: this repo's former home, the org whose projects the tool serves, and the board that tracks the work | 2,067 tracked files, 13,522 mentions |

The first two already agree everywhere a user looks: `install.sh`, the README URLs, the badges, CI and the release notes all say `hey-proxie/atomaut` and `agent-org`. Nothing a user installs says `a11ign`. The legacy name is not in the install path.

## What `a11ign` is today

Not a phantom. `a11ign` is a live GitHub org with 13 public repos -- the screen-reader worker and fleet, the control plane, the lab, the documents layer -- active as of this writing. This repository was born as a11ign's tool: its former home was `a11ign/agent-org` (that URL still 301-redirects to `hey-proxie/atomaut`, so every historical link resolves); its work is tracked as rows on `a11ign/a11ign` (15,685 `A11-` references in `src/`, 3,550 `HEY-`); its test runner and layout tool publish as `@a11ign/toolchain`; and the repo About names a11ign as the first configured project (#69).

The references therefore split across two different things: **the tool's own history** (its old slug, its rows, its measurements) and **the org the tool serves** (real repos, real packages, real state directories). A text sweep cannot tell them apart, which is why this is a proposal and not a find-and-replace.

## The census: what the 2,067 files hold

| Kind | Where | Scale | Status |
|---|---|---|---|
| Row and ticket refs (`A11-NNN`, `a11ign/a11ign#N`, `a11ign/agent-org#N`) | `src/` comments and tests, CONTRIBUTING, the PR template's `Closes` line | 15,685 `A11-` refs in `src/` | Live process, not text: the rows live on `a11ign/a11ign`, and moving them means moving the board |
| Historical records | `.acceptance/` (565 files, row ids in their names), `CHANGELOG.md`, comments citing where behaviour was measured | ~600 files | Frozen by decision; rewriting them destroys the record |
| Fixture data | Repo slugs `a11ign/lab`, `a11ign/control`, logins `a11ign-ai-workers` and `a11ign-ai-leads`, host fixtures (`a11ign-host.json`, the nightly unit) | plugins/, `src/packaging/fixtures/`, ui/ | Deliberate mirrors of the real org; renaming them lowers fidelity for no user gain |
| Live state path | `UNDECLARED_STATE_DIR = ".cache/a11ign"` (`src/host/host-config.ts:262`), the host unit `host/a11ign-tmp.tmpfiles.conf.in` | one constant, one unit | Changing it moves user state -- a migration, not a sweep |
| Live dependencies | `@a11ign/toolchain` (root `^0.17.3`, ui `0.17.3`, it generates `dependabot.yml`); the frozen `@a11ign/screenreader-worker` and `-fleet` | two manifests plus generated config | Tracked migration: `docs/toolchain-coupling.md` audits the move, and `@hey-proxie/toolchain` already holds `0.0.0-reserved.0` |
| User-facing About text | The repo About: "a11ign is its first configured project (#69)" | one field | Cheap to fix whenever the decision lands |

By area: `src/` 1,254 files, `.acceptance/` 565, `plugins/` 123, `ui/` 42, `host/` 31, `.github/` 22, `docs/` 17, root 9, `scripts/` 3, `evals/` 1. Of `src/`'s 1,254, only 364 are neither tests nor fixtures, and most of those are comments citing where a behaviour was found or measured.

Two guards already enforce the split where it matters. `src/packaging/source-guards/state-directory-spelled.test.ts` fails a source line that spells `~/.cache/a11ign` itself instead of asking `stateEntryPath` (the indirection HEY-127 added), and `src/ticket-mode/published-defaults/no-a11ign-defaults.test.ts` fails a host default that resolves to an a11ign path. The live state path is already behind an accessor; a state move is a constant and a unit file, not a sweep.

## The options

### A. Declare and stop (recommended)

Record the identity here (or promote it to an ADR), fix the repo About text, and change nothing else. The two live migrations -- the toolchain package name and the state directory -- each get their own ticket and pull request when they are ready, and both are already tracked (`docs/toolchain-coupling.md`; the state-dir guards above). The names already agree everywhere a user looks; what remains is either history (frozen), fixtures (fidelity), or a tracked migration.

### B. Move the board too

Rows move from `a11ign/a11ign` to a repo under `hey-proxie`. Bigger than a text change: every `A11-` reference (15,685), the `Closes` lines in CONTRIBUTING and the PR template, the acceptance records, and every historical link. The rows are the work's memory; moving them breaks the `Closes` trail. Not recommended now, and not without a decision on where future rows live.

### C. Sweep all 2,067 files

Rejected: it rewrites history (frozen by decision), lowers fixture fidelity (the fixtures mirror a real org), and touches the two live migrations in the wrong order -- the state directory would move with no migration step, and the toolchain dependency has no new package to move to yet.

## What a decision must settle

1. **The canonical user-facing name**: is `atomaut` the project name, with `agent-org` staying the package and CLI name (the constraint already set)?
2. **The repo About**: reworded to drop the a11ign sentence, or kept as history? (A one-field change via `gh api`.)
3. **The state directory**: does `~/.cache/a11ign` move, to what, and does old state migrate or get abandoned? User-visible; it needs a migration step and a decision on the unit file.
4. **The rows**: do they stay on `a11ign/a11ign`, or move? Until that is settled, the `Closes` line keeps pointing there.

## What is recommended

Option A. The split is a decision to write down, not a sweep to run. The install path already says `hey-proxie/atomaut` and `agent-org`; the legacy name is history, fixtures, or two tracked migrations. Declare the identity, fix the About text, and let the toolchain and state-dir migrations move when they are ready -- each on its own pull request, with tests. This page is the proposal; no code changes it.
