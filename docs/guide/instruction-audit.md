# The instruction audit

[Back to the README](../../README.md).

`atomaut doctor --instructions` says which written rules of a repository are really enforced. Run it from anywhere inside the repository. It reads files, writes none and runs no test.

```bash
atomaut doctor --instructions           # the report
atomaut doctor --instructions --json    # the same data
```

It exits 0 when the audit ran, whatever it found, and 2 when it could not run: no `AGENTS.md` or `CLAUDE.md`, or a register that cannot be read. It takes no `--fix`. Plain `atomaut doctor` is unchanged.

## Sample output

```text
Instruction audit of /home/me/atomaut
Required check, as the register names it: gate in .github/workflows/ci.yml. The audit does not read branch protection.
enforced 7, partially enforced 13, judgment-based 2, unenforced 2, uncertain 0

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

To add an entry, copy the rule's own words into `quote`, name the file in `source`, and give one enforcer. Add `part` when it holds less than the whole rule.

| `kind` | Fields | Verified by |
|---|---|---|
| `lint` | `rule`, `file`, `sample`, `job`, `command` | ESLint resolves `rule` at `error` for `file` and reports it on `sample`, and the job's command is a gate. Files that `eslint-suppressions.json` excuses make it partial. |
| `test` | `file`, `title`, `job` | A test with that whole title is in `file`, is not skipped, is in the `include` list of the config the job gives `rstest run`, and that job is a gate. |
| `ci-job` | `job`, `command` | A step of the job runs the command, the required job needs the job and reads its result, and no `continue-on-error` or `\|\| true` lets it pass. A job or step `if:` makes it partial. |
| `hook` | `command` | The ticket hook refuses the command. Always partial: it holds in a ticket run only. |
| `pr-open` | `command` (the arguments) | `pr:open create` refuses them. Always partial. |
| `judgment` | `reason` | Nothing to verify. Without a reason it is uncertain. |
| `none` | `reason` (optional) | Nothing: unenforced. |
| `break-check` | | Nothing: `break-check` is advice. |

A repository without a register is audited too: every rule reads uncertain.

## Risks and limits

- The audit checks that a named check exists, runs and can stop a pull request. It cannot check that the check is about the rule: a reviewer of the register does that.
- It does not run tests. That a listed test passes is proved by CI.
- A test is found only by a title written as a plain string, and a suite only as `rstest run --config <file>` with a literal `include` list. Anything else reads uncertain.
- It does not read the code host's branch protection, so the required check is the one the register names.
- A `lint` entry loads the repository's own ESLint configuration, which is code of that repository. Audit a repository you would lint.

## Rollback

Remove `instruction-enforcement.json`: the audit then reads every rule as uncertain. Nothing else reads the file, and nothing blocks on the audit.
