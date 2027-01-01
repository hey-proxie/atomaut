# Evaluating a change to atomaut

`atomaut eval` says whether a candidate version of atomaut does better than a baseline on the same tickets. The rule is written in a plan before any run, and the answer is "insufficient evidence" whenever the runs do not show one.

This version holds the rule, an offline demo and the capture of past tickets as cases. Running the two versions and the blind judge are not built yet, so there is no live evaluation: `compare` reads a results file, and the only program that writes one today is `demo`. The worker eval ([run-eval](../run-eval.md)) is unchanged.

## Commands

```sh
atomaut eval capture <KEY>
atomaut eval capture --check <KEY or case folder>
atomaut eval demo [--out <folder>]
atomaut eval compare --results <results.json> --plan <plan.json> [--out <folder>]
```

None calls a model, and nothing runs unless you type one of them. `demo` and `compare` reach neither the tracker nor the code host; `capture` only reads them.

`demo` judges made-up runs: an improvement, a regression, a tie, a timeout and a missing revision. Every line it prints starts with `[simulated]`. With `--out`, each scenario's folder keeps `plan.json`, `results.json`, `report.md` and `report.json`.

`compare` prints the report in Markdown. With `--out` it writes `report.md` and `report.json` there, replacing files of those names. It exits 0 for a verdict, and 2 for `invalid` results or a command or file it refuses.

The start of the demo's first scenario:

```text
[simulated] === improvement: the candidate passes 8 cases the baseline fails ===
[simulated] # Evaluation (simulated)
[simulated] **Simulated results: no model ran, and nothing here measures atomaut.**
[simulated] Verdict: **better**
[simulated] - the pass rate changed by +20.0 points over 40 paired cases (8 better, 0 worse, sign test p = 0.0078)
```

## Cases

`capture` writes one past ticket to `<stateDir>/evals/cases/<KEY>/`. It reads the board's saved files of the ticket (the latest brief, the outcome log, the opened pull requests), the ticket's pull requests on the code host, and the tracker only when the board saved no text. A case is captured once: delete its folder to capture it again.

| path | holds |
|---|---|
| `case.json` | `version` 1, the ticket, its set (`development` or `holdout`), where its text came from and what is missing |
| `builder/` | all a builder is given: `ticket.md`, `files/` (the ticket's attachments) and `builder.json` (acceptance criteria, repository, pre-work commit, environment, provider, model, effort, budgets, check recipe) |
| `held-out/` | the merged diff, the tests it changed (`tests.diff`), its pull requests, review comments and later fixes |

- **The pre-work commit** is the parent of the oldest commit of the ticket's first pull request. Only that pull request's repository is captured.
- **The ticket's text** is `as-started` when the saved brief was read before the first pull request was opened; `saved-later` when a later round rewrote it (a review brief quotes the description), in which case its comments and attachments are left out; and `as-now` when none was saved, in which case today's description is taken with no attachment. A later text can hold what was learnt during the work, so report cases that are not `as-started` apart.
- **A later fix** is a commit made after the last of the ticket's pull requests merged whose message names the ticket's exact key, merge commits apart. A fix that does not name it, or that landed between two steps' merges, is not found. The code host's search gives the first hundred commits.
- **The check recipe** is the repository's `check:changed` script, else `test`, at the pre-work commit, run with pnpm, npm or yarn as `packageManager` or the lockfile says. With neither said, there is no recipe.
- **Left out:** an attachment that is not text, which cannot be redacted, and the parent ticket's files. Both are flagged.
- **Held-out names.** A pull request's address, `owner/name#7` or `#7`, and a later commit's sha (whole or from seven characters), named in the builder's files, are replaced by `[held out]`. An answer described in other words is not detected.
- **Secrets** (keys, tokens, private keys, assigned passwords, email addresses and the project's leak patterns) are replaced in every file, then each file is scanned again with its white space collapsed. A match that is left refuses the whole case. This finds secrets by their shape only.
- **The split** is a hash of the ticket key: about a third of the cases are `holdout`.

The folder is readable by its owner only (mode 700), and a case is never committed. The repository is public. Nothing deletes a case by itself.

`--check` prints what a case is missing and holds out, and refuses one whose `builder/` holds a secret or a held-out address.

## The plan

Copy `src/ticket-eval/default-plan.json`, edit it before the run, and keep it with the results. The defaults are stated guesses, not targets.

| key | default | meaning |
|---|---|---|
| `version` | 1 | the format of the plan |
| `primaryMetric` | `held-out-pass-rate` | the share of a case's trials whose held-out acceptance passes, averaged over the cases; the only metric so far |
| `minimumImprovement` | 0.1 | the smallest useful change, as a share: 10 points |
| `minimumCases` | 20 | the fewest paired cases a verdict is given on. 20 is a floor, not enough by itself |
| `trialsPerCase` | 3 | trials of each case in each arm |
| `maxMedianCostRise` | 0.2 | the most the median cost of a trial may rise |

The results carry the hash of the plan they were made under, and another plan is refused.

## The verdict

A case is one pair, however many trials it has. A timeout and a crash count as not passed. A case where either arm has fewer judged trials than the plan asks (a missing revision, a trial never started, a trial with no task commit recorded) is listed as inconclusive and is not paired.

| verdict | when |
|---|---|
| `invalid` | another plan; both arms one revision; results for an arm whose revision names no commit; a trial recorded twice, beyond the plan's number or for a case the run does not name; a case not run on identical task code |
| `insufficient evidence` | fewer paired cases than the plan asks, or neither of the three below, or a gain whose cost limit cannot be checked because a cost is unknown |
| `better` | the pass rate rose by at least the smallest useful change, more cases got better than worse, the exact two-sided sign test on the paired cases is below 0.05, no limit is broken, and all of this still holds had every inconclusive case gone against the candidate |
| `worse` | it fell by at least that much, by the same tests in the other direction |
| `no useful difference` | the 95% interval of the change (Student's t over the cases) lies inside the smallest useful change either way, the inconclusive cases could not move it out, and there are enough cases that a kind of case never seen is rarer than that change (29 for 10 points); or the gain is shown but a limit is broken |

The limits: no required check of a case may pass less often in the candidate than in the baseline, case by case, and the median cost may not rise by more than the plan allows.

## The results file

`version` 1; `mode` (`simulated` or `live`); `planSha`; `baseline` and `candidate`, each `{ ref, sha }` with a null `sha` for a revision that does not exist; `model`; `effort`; `cases`, every case the run set out to cover; and `trials`. A trial has `case`, `arm`, `trial`, `outcome` (`passed`, `failed`, `timeout`, `crashed`, `missing-revision`, `not-started`), `reason`, `taskCommit`, `checks` (name to true or false), `interventions`, `wallMs`, `tokens` and `costUsd`. An unknown figure is null, never 0. Unknown fields are refused. `demo --out` writes a full example.

The report pairs quality, interventions, elapsed time, tokens and cost. A case with an unknown figure on either side is left out of that figure's total, and counted. It also gives the spread between cases and the number of cases whose trials disagreed.

## Rollback

`compare` and `demo` write only under `--out`, and `capture` only under `<stateDir>/evals/cases/`. To roll back, remove the release that added them and delete that folder.
