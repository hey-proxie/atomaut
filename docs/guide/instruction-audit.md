# The instruction audit

[Back to the README](../../README.md). See also [Troubleshooting](troubleshooting.md) for plain `atomaut doctor`.

`atomaut doctor --instructions` says which written rules of a repository are really enforced. Run it from anywhere inside the repository. It reads files, writes none and runs no test.

```bash
atomaut doctor --instructions           # the report
atomaut doctor --instructions --json    # the same data
```

It exits 0 when the audit ran, whatever it found, and 2 when it could not run: no `AGENTS.md`, `CLAUDE.md` or `SKILL.md`, or a register, or the briefs it names, that cannot be read. It takes no `--fix`. Plain `atomaut doctor` is unchanged.

## Sample output

```text
Instruction audit of /home/me/atomaut
Required check, as the register names it: gate in .github/workflows/ci.yml. The audit does not read branch protection.
enforced 1, partially enforced 18, judgment-based 2, unenforced 2, uncertain 1

enforced
  AGENTS.md:6 [changeset-names-root]  A changeset names `atomaut`
    held by test "every changeset of this repository can be versioned" (src/packaging/documentation/changeset-packages.test.ts); runs: CI job suite (.github/workflows/ci.yml), needed by gate
```

## The classes

| Class | Meaning |
|---|---|
| enforced | A verified check stops a pull request at the required check, for the whole rule. |
| partially enforced | It stops part of the rule, or only on one path. The line under the rule says which. |
| judgment-based | The register says why no check can decide it. |
| unenforced | No check is known, or the one named is off, only warns, is skipped, or blocks nothing. |
| uncertain | The rule is not in the register, its quote is gone from the source, or the enforcer could not be verified. |

## What is read

Every `AGENTS.md`, `CLAUDE.md` and `SKILL.md` of the repository (a skill's front matter is not read), and each further file an entry quotes.

A repository that generates briefs names, in its register, a module that renders them and the folder of the files that write them:

```json
"briefs": { "renderer": "src/install/instruction-audit/rendered-briefs.ts", "writtenIn": "src/ticket-mode" }
```

The module exports `renderedBriefs()`, a list of `{ name, text }`; this repository's renders the planner's, worker's and reviewer's briefs of a fixture ticket. Each rule of a brief is listed at the line of the file under `writtenIn` that holds the most runs of its words, and that file is the entry's `source`. Words several files hold alike go to the one that writes most of the rest of that brief, then the first by name, and words no file holds go to the renderer.

## What counts as a rule

A sentence of a list item or paragraph that holds "must", "never", "always", "only", "do not" or "don't" outside code, or starts with an imperative verb. Headings, tables and fenced code are not read. A rule written as a plain statement is found only when the register quotes it.

## The register

`instruction-enforcement.json` at the repository's root. It proposes; the audit verifies each entry and believes nothing it has not verified.

```json
{
  "requiredCheck": { "workflow": ".github/workflows/ci.yml", "job": "gate" },
  "entries": [
    { "id": "fix-lint", "source": "AGENTS.md", "quote": "Fix every lint error before you push.",
      "enforcer": { "kind": "ci-job", "job": "lint", "command": "npm run lint" },
      "part": "CI stops the pull request; nothing makes you fix it before the push" }
  ]
}
```

To add an entry, copy the rule's own words into `quote`, name the file in `source`, and give one enforcer. Quote the whole sentence when the check holds all of it: a quote of part of a sentence reads partially enforced. Add `part` to say what is not held.

| `kind` | Fields | Verified by |
|---|---|---|
| `lint` | `rule`, `file`, `sample`, `job`, `command` | ESLint resolves `rule` at `error` for `file` and reports it on `sample`, and the job's command is a gate. Files that `eslint-suppressions.json` excuses make it partial. |
| `test` | `file`, `title`, `job` | A test with that whole title is in `file`, is not skipped, is in the `include` list of the config the job gives `rstest run`, and that job is a gate. |
| `ci-job` | `job`, `command` | The workflow runs on pull requests; a line of a step starts with the command, with nothing after it that lets a failure pass (`\|\|`, `;`, a pipe, `&`, `set +e`, `continue-on-error`); the required job needs the job, runs `always()` and reads its result. A job or step `if:` makes it partial, and one that is never true on a pull request makes it advice. |
| `hook` | `command` | The ticket hook refuses the command. Always partial: it holds in a ticket run only. |
| `pr-open` | `command` (the arguments) | `pr:open create` refuses them. Always partial. |
| `judgment` | `reason` | Nothing to verify. Without a reason it is uncertain. |
| `none` | `reason` (optional) | Nothing: unenforced. |
| `break-check` | | Nothing: `break-check` is advice. |
| `unverifiable` | `reason` | Nothing: a check is known that the audit cannot try, so the rule is uncertain. |

A repository without a register is audited too: every rule reads uncertain.

## Risks and limits

- The audit checks that a named check exists, runs and can stop a pull request. It cannot check that the check is about the rule: a reviewer of the register does that.
- It does not run tests. That a listed test passes is proved by CI.
- A test is found only by a title written as a plain string, and a suite only as `rstest run --config <file>` with literal `include` and `exclude` lists and no file filter. A test under an `if`, or one that can skip itself, reads uncertain.
- A sentence is matched by its words. A rule rewritten to say the opposite around an unchanged quote still reads as held: review the register when you reword a rule.
- It does not read the code host's branch protection, so the required check is the one the register names.
- A `lint` entry loads the repository's own ESLint configuration, and `briefs` runs the module it names. Both are code of that repository: audit a repository you would lint and run.
- A brief is rendered for one fixture ticket, so a sentence only another state of a ticket gets (a stacked step, a stand-off) is not read.

## Checks the audit led to

Two rules the audit read as unenforced, or that no file stated, are now held by tests in `src/packaging/instruction-gaps/`:

| Rule | Test | Reads |
|---|---|---|
| A new ADR takes a number no other ADR has | `adr-numbers.test.ts` | enforced; the two ADRs numbered 0044 are the only exception |
| An `rm` target built from a variable is guarded | `guarded-rm.test.ts` | partially enforced: the commands in `AGENTS.md`, the skills and the briefs. A command typed in a session is not seen |

So that `check:changed` runs such a test before a push, a changed page under `docs/` selects the tests that list its folder.

## Configuration, retention and migration

The one setting is the register file. The audit stores nothing, so there is nothing to keep or expire. Nothing has to be migrated: an install or a repository with no register works as before.

## Planted faults

`node scripts/trials/instruction-faults.ts` plants five faults, each in its own copy of the checkout in a temporary folder, and prints what each check said of each fault. A check that already fails without the fault reads `not run`: for `check:changed`, which looks only at a change, the baseline is a harmless edit of the same place. It takes many minutes, since it asks `check:changed` of each; `--narrow` leaves that out, and `--fault "lint error"` plants one. The working tree is not written.

## Rollback

Remove `instruction-enforcement.json`: the audit then reads every rule as uncertain. Nothing else reads the file, and nothing blocks on the audit.
