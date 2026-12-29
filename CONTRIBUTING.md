# Contributing

Thanks for your interest in improving `atomaut`. This page is the short version of how to get a change landed. The full command reference is [AGENTS.md](AGENTS.md), and the board UI package has a guide of its own in [docs/guide/development.md](docs/guide/development.md).

## What this repository is

`atomaut` is an AI agent organisation as a tool: rows, claims, the board, the merge queue and the wake gate, run against the repository it is installed in. **The repository holds the tool only** — the organisation it drives lives in the project it is installed into, and no source file names that project.

## Before you start

- **Node 24 or newer.** Every source file is `.ts`, run by `node file.ts` with no loader; `tsx` is not a dependency and cannot become one.
- **pnpm**, the version `release.yml` pins. The lockfile is `pnpm-lock.yaml`.
- The [README](README.md) for what the tool does, and [AGENTS.md](AGENTS.md) for the workflow this page summarises.

## Set up

```sh
pnpm install
```

## While you work

```sh
npm run check:changed
```

One cached check of your change — the lint, the typecheck, the typed lint rules on the changed files and the tests your change selects — against the merge base with `origin/main`. Run it after each edit and before you push; it prints what it ran and why, and when it says FALLBACK it runs the whole suite and the whole lint itself (the typed rules still run over the changed files only). [AGENTS.md](AGENTS.md) explains the selection in full. The rest of the commands:

```sh
npm test          # the whole suite
npm run lint      # ESLint over src/, scripts/, plugins/ and ui/
npm run lint:types # the ESLint rules that need type information, over the whole tree
npm run typecheck # the whole program
```

**A test run never sees your machine's live host**: the runner copies a fixture project to a temporary directory, points `ATOMAUT_HOST` at it, and puts a refusing `gh` shim first on `PATH`. Do not add a test that reaches a real repository, a real tracker or the live host.

## The rules that only shrink

- ESLint with `@hey-proxie/clean-code-lint` over `src/`, `scripts/`, `plugins/` and `ui/`. What the tree already broke is in `eslint-suppressions.json`, **which only shrinks**: new code passes every rule. Fix a rule's reports, then run `npx eslint --prune-suppressions src scripts plugins ui` to drop the entries they leave.
- **A test starts a program, or makes a git repository, only through a shared helper** (`copiedRepository`, `fixtureGit`, `runNode`). The test files that still do it themselves are in `test-spawns.baseline.json`, **which only shrinks**: take a file off in the pull request that converts it.
- **There are two kinds of test file.** A unit test (`*.test.ts`) starts no program: hand the code under test the facts it decides from. A test that needs the real thing, such as git or a child process, is named `*.e2e.test.ts`, and may start up to 50 programs. GitHub's `suite` counts them as the tests run.
- **Files that started more when a limit came in** are held in `spawn-limits.baseline.json`, **which only shrinks**: `files` holds those over 50 programs, `light` the unit test files under it. To see your own count, run `ATOMAUT_SPAWN_LIMIT=1 pnpm exec rstest run --config scripts/rstest/rstest.config.ts <test files>` and read `.rstest/spawn-counts.json`.
- **Suite slots**: a test suite starts when the job server leases it its least cores and memory, and waits, saying why, until then; with no job server, one starts whenever none runs, and more when the machine has room. A run of 1 to 4 named test files is no suite and never waits for one. `node src/suite-slots/suite-slot-hold.ts report` says which suites run.

## Landing a change

1. **Branch, commit, push.** Conventional-commit messages with a scope — `fix(board):`, `docs(ci):`, `test:`.
2. **Carry a changeset when the change is what a project gets.** A pull request that changes `src/` carries a changeset (`pnpm run changeset add`); a docs-only pull request does not, and the changeset check only fires on `src/` paths. A changeset must name `atomaut`, and `npm run check:changed` checks it.
3. **Open the pull request against `main`** and fill in [`.github/PULL_REQUEST_TEMPLATE.md`](.github/PULL_REQUEST_TEMPLATE.md): what changes and why, the platform-first and net-lines answers, how you verified it, and anything a reviewer should be sceptical of. Name the row it closes (`Closes a11ign/a11ign#N`), or use the `Closes: none -- <reason>` opt-out when no row tracks it.
4. **`gate` goes green and a reviewer approves**, then the merge queue lands it. You do not merge it yourself.

## The release model, briefly

**A tag is the release**; nothing is published to a registry and a project pins a tag's tree. `main`'s `package.json` version and `CHANGELOG.md` lag the last tag by design. A merge that carries a changeset is cut into a release on its own, minutes after it lands; a merge without one is never tagged. The README's Releases section says how it works and why.
