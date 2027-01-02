# Evaluating a change to atomaut

`atomaut eval` says whether a candidate version of atomaut does better than a baseline on the same tickets. The rule is written in a plan before any run, and the answer is "insufficient evidence" whenever the runs do not show one.

It holds the rule, an offline demo, the capture of past tickets as cases, `calibrate`, which settles how each case is scored, `run`, which runs two versions of atomaut on those cases in sandboxes, a blind judge of two builds, and a pilot list of 20 merged tickets. The worker eval ([run-eval](../run-eval.md)) is unchanged.

## Commands

```sh
atomaut eval capture <KEY>
atomaut eval capture --check <KEY or case folder>
atomaut eval calibrate [--case <KEY>]... [--jobs <n>] [--again] [--out <folder>]
atomaut eval run --baseline <ref> --candidate <ref> [options]
atomaut eval demo [--out <folder>]
atomaut eval compare --results <results.json> --plan <plan.json> [--out <folder>]
```

Only `run --live` calls a model, and only with `tickets.evalLive` on. Nothing runs unless you type one of them. `demo` and `compare` reach neither the tracker nor the code host; `capture` only reads them; `calibrate` and `run` fetch a target repository's history and install its dependencies.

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

- **The pre-work commit** is the merge base of the base commit and the head of the ticket's first pull request: the commit the code host takes that pull request's diff from. For a branch that never merged main it is the parent of its oldest commit; for one that did, it is main as last merged, which can be newer than the day the work began. Only that pull request's repository is captured.
- **The ticket's text** is `as-started` when the saved brief was read before the first pull request was opened; `saved-later` when a later round rewrote it (a review brief quotes the description), in which case its comments and attachments are left out; and `as-now` when none was saved, in which case today's description is taken with no attachment. A later text can hold what was learnt during the work, so report cases that are not `as-started` apart.
- **A later fix** is a commit made after the last of the ticket's pull requests merged whose message names the ticket's exact key, merge commits apart. A fix that does not name it, or that landed between two steps' merges, is not found. The code host's search gives the first hundred commits.
- **The check recipe** is the repository's `check:changed` script, else `test`, at the pre-work commit, run with pnpm, npm or yarn as `packageManager` or the lockfile says. With neither said, there is no recipe.
- **Left out:** an attachment that is not text, which cannot be redacted, and the parent ticket's files. Both are flagged.
- **Held-out names.** A pull request's address, `owner/name#7` or `#7`, and a later commit's sha (whole or from seven characters), named in the builder's files, are replaced by `[held out]`. An answer described in other words is not detected.
- **Secrets** (keys, tokens, private keys, assigned passwords, email addresses and the project's leak patterns) are replaced in every file, then each file is scanned again with its white space collapsed. A match that is left refuses the whole case. This finds secrets by their shape only. A replacement in a line the merged diff needs (a context line, a removed line or a header, or one that loses a line, `.acceptance/` files apart) leaves a diff that does not apply: the case is written and flagged `merged-diff-redacted`, and cannot be scored.
- **The split** is a hash of the ticket key: about a third of the cases are `holdout`.

The folder is readable by its owner only (mode 700), and a case is never committed. The repository is public. Nothing deletes a case by itself.

`--check` prints what a case is missing and holds out, and refuses one whose `builder/` holds a secret or a held-out address.

## Calibration

A repository's whole check can fail in the sandbox on the merged work itself, because some tests need the host. Such a case says nothing of a version. `calibrate` measures each case before any trial and writes how it is scored to `held-out/scoring.json`, which no builder can read:

```sh
atomaut budget run --name=eval-calibrate -- atomaut eval calibrate
```

It makes two trees in the trial's sandbox, the **merged solution** and the **untouched base**, both with the held-out tests, and runs the same test files on both: the held-out ones and those `check:changed -- --plan` lists for the merged solution, or the whole suite where the plan says FALLBACK. rstest is run directly, with a JSON report and without spawn limits.

| group | merged solution | untouched base | use |
|---|---|---|---|
| target | passed | failed, skipped or not there | must pass in a trial |
| guard | passed | passed | must pass in a trial |
| set aside | failed, skipped or unsteady | any | not used, counted and named |

Both trees are then run again and judged as a trial is: the merged solution must pass and the base must fail. A test whose result changed between runs is set aside as `unsteady`, and the proof is made once more.

A case is **not scorable** when its merged diff does not apply to its pre-work commit, when no test fails on the base and passes on the merged solution, when a test of the ticket itself was set aside (its file is one the merged work changed, and the test is new or its source differs), when the proof fails, or when it could not be prepared or ran out of time. It stays in the table with that reason. A repository with no `scripts/rstest/rstest.config.ts` is calibrated by its whole recipe, and nothing is set aside.

Before a trial is scored, the listed test files and the runner's config are put back, so a builder that weakens or deletes a test changes nothing. What the scoring does not see:

- A break in a part the merged work does not reach is seen only by the required check, which also fails on the merged solution in most pilot cases.
- A helper or setup file that a builder changed stays as it left it, because it may be part of the solution.
- When only a helper of a held-out test file changed, a set-aside test that uses it is not recognised as the ticket's.
- Held-out tests import the names the merged work chose. A right solution with other names fails them.
- The tests run the builder's code, which could write the report they are judged by, as it could fake a check's exit status.
- In a file that did not pass as a whole on the merged solution, a hook that fails after its tests passed fails nothing.
- A test that is unsteady but agreed in every calibration run can fail a right solution.

The first line of each set-aside test's error is kept in `scoring.json`, with secrets, email addresses and paths taken out. The table never holds the line, only whether it names a cgroup or systemd, the suite slots, herdr or none of these, and the list of set-aside tests is grouped by that. While no scoring has a kept line the list is not grouped. A case scored before lines were kept gets them only with `--again`, and until then its tests are under "No error line is kept".

A case with a scoring is reported from it and not measured again, unless `--again` is given, so a stopped calibration goes on where it was. Calibrating every case takes hours, and one booking of the budget holds its cores for as long as it runs, so on a shared host measure a few cases at a time, each part its own `atomaut budget run --jobs=5` with `--case` for its cases, and print the whole table with one last run. `--jobs` follows the rule of `run`. `--out` writes `result.json` and `table.md`. Logs stay in `<stateDir>/evals/runs/`. It runs no builder, has no `--live` and logs no holdout use. It exits 0 when every case was settled, scorable or not, 2 for a refused command and 130 when cancelled.

Two more limits. A case that ran out of time or could not be prepared (a registry that did not answer, say) is also written down as not scorable: run it again with `--again`. And give `--jobs` 2 or more: with 1, a case whose run is the whole suite gets one worker and is likely to run out of time. A trial runs its case's tests with the workers the calibration used, up to 6, whatever the run's own `--jobs` says.

## Running two versions

```sh
atomaut budget run --name=eval -- atomaut eval run --baseline main --candidate HEAD
```

Each case is run `trialsPerCase` times in each arm, and the order of the arms alternates. With no `--live` the builder is a fake: a shell script (`--fake`, `true` by default) that calls no model. Its results say `simulated`, and they show that the machinery works, not that a version is better.

| option | default | meaning |
|---|---|---|
| `--baseline`, `--candidate` | required | commits of the atomaut checkout |
| `--case <KEY>` | every captured case | repeatable |
| `--set development\|holdout` | both | which cases |
| `--hypothesis <text>` | none | required when a holdout case is run |
| `--plan <plan.json>` | `default-plan.json` | the rule, written before the run |
| `--repo <folder>` | the checkout this command runs from | where the two revisions are read |
| `--jobs <n>` | the cores of `atomaut budget run`, else 1 | trials at a time, never more than those cores |
| `--out <folder>` | `<stateDir>/evals/runs/run-<time>-<pid>` | `results.json`, `report.md`, `report.json` and `logs/` |
| `--live --max-usd <n>` | off | a real Claude Code builder, which spends credits |
| `--model`, `--effort` | the board's saved choice | one pair for every trial of both arms |

**The arms.** Each revision is checked out, and its own `src/ticket-eval/run/arm-brief.ts` writes the brief from the same case. The brief carries no notes, plugins or lessons of the host: they can hold what was learnt from the ticket. A revision that does not exist is reported as `missing-revision`, one from before this entry point as `not-started` ("too old to be driven"), and two arms that name one commit are refused. Only what that file's brief takes from its checkout differs between the arms. A change elsewhere in atomaut (the board, the reviewer, the hooks) is not exercised.

**The task.** The builder's repository is one new commit made from the files of the pre-work commit, with no remote, no other object and no link to your checkout.

**Passing.** A case that was [calibrated](#calibration) is judged test by test: a trial passes when every target and every guard passes. A case never calibrated is judged by its whole check recipe: a trial passes when the recipe passes with the merged work's test files put over the builder's tree. Either way the recipe without them is recorded as a required check. A `--live` run refuses a case that was never calibrated, and the trials of a case that is not scorable are `not-started` with its reason, so the report lists the case and does not pair it. The report and `results.json` (`scoring`) say how many of the calibrated cases are scorable and how many tests were set aside. The install the recipe starts with is left out of both: the dependencies were installed before any builder ran, and the sandbox has no registry to repeat it from. A case whose held-out tests do not apply, which has none, or whose dependencies cannot be installed is `not-started`. Dependencies are installed with `--ignore-scripts`, so a package that builds itself in an install script does not work.

**Interventions** are counted as 1 when the builder ends with `needs-human`, else 0. The other ways a person steps in on the board are not simulated.

### What a builder can reach

Every command of a builder, the checks and the brief writer run in `bwrap`: an empty home, a cleared environment, no network beyond its own loopback (`localhost`), and one writable folder, the trial's own. pnpm is told there is no registry and to take the installed dependencies as they are. It can read the system's program folders and the node toolchain, and nothing else: not the other arm, the held-out tests, your checkouts, the state directory or a credential. The one exception to "no network" is the dependency install, which runs before any builder and without the case's held-out files. A host where `bwrap` cannot make a sandbox (macOS, or a kernel that refuses user namespaces) runs nothing.

A live builder's program, Claude Code itself, runs outside the sandbox, because it must reach the provider with your account. It starts in, and keeps its temporary files in, folders the sandbox cannot write, and no folder the sandbox can write is on its `PATH`. It is given no settings file, no MCP server and one tool, `Bash`, each command of which runs in the sandbox ([ADR 0031](../adr/0031-a-claude-reviewers-shell-commands-are-sandboxed-not-the-program.md)).

### Limits and stopping

- **Time:** each trial has the case's `trialMinutes`. Past it, the trial is a `timeout`.
- **Tokens:** no trial starts once `tickets.evalTokenCap` is spent. Trials already running finish. A builder that was stopped or crashed before printing its result has an unknown count, which adds nothing to this cap.
- **Dollars:** `--max-usd` is shared between the slots, and each builder is held to its share with `--max-budget-usd`. A trial whose cost is unknown is counted at its share.
- **Switch:** `tickets.evalLive` is read again before every trial of a live run.
- **Ctrl-C** ends the processes, removes the work folders and reports what ran. The rest is `not-started`, and the exit code is 130.
- **A killed run** leaves its folders and processes behind. The next `atomaut eval` command on the host ends and removes them, and says so.

A run exits 0 for a verdict, 2 for `invalid` results or a refused command, and 130 when cancelled.

Each use of a holdout case is appended to `<stateDir>/evals/holdout-uses.jsonl` with its hypothesis, and the report says how many times the set has been used on this host.

A run with a fake builder and one case ends like this:

```text
# Evaluation (simulated)

**Simulated results: no model ran, and nothing here measures atomaut.**

Verdict: **insufficient evidence**

- 0 paired cases, and the plan asks at least 20
```

### Risks

- A live run spends your account's quota, which the board's workers share.
- The builder's program holds your credential and is outside the sandbox. A fault in Claude Code that ran a command without its shell prefix would run it on the host.
- The target repository's install and check recipe are its own code. They run in the sandbox.
- The sandbox's checks have tests on a Linux host with `bwrap`. A CI runner that cannot make one skips them.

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

## The blind judge

`judgeBuilds` (`src/ticket-eval/judge/judge.ts`) says which of two builds of one task is better. No command calls it: `eval run` decides by the held-out tests alone, and its verdict never uses a judge. It is there for a caller that has two builds to choose between.

It takes the task tree both started from, each build's folder, label and whether it passed its checks, the task's criteria, the words to hide and the file the mapping is written to.

- **Checks first.** When one build passed its checks and the other did not, the passing one wins and no judge is asked.
- **What the judge reads:** the criteria and one diff for each build, against the task tree (`treeDiff`). Labels and folder paths are not part of it. The caller's `hide` words (version refs and shas, model names, authors), full model ids and signature lines (`Co-Authored-By`, `Generated with Claude Code`) are replaced by `[hidden]`, and so is each build's folder and the one that holds it. A word the caller does not name, or a maker described in other words, is not detected. A file a build's own `.gitignore` names is not in its diff, nor is anything in a `.git` or `node_modules` folder, nor a pipe or a socket. git never works in a build's folder: the files are copied out and staged by a repository of the judge's own, read byte for byte whatever the build's `.gitattributes` says.
- **Order:** chosen at random, and the judge is asked twice with it reversed. The same build both times wins. Anything else is a tie.
- **Inconclusive:** an answer that cannot be read, a judge that fails, or a diff over 200,000 characters. It is never read as a tie.
- **The mapping** of 1 and 2 to the labels is written to the caller's file. The judge's process starts in an empty folder of its own and is given no tool. Claude Code also reads the file an `@path` in its prompt names, so every `@` is sent as a full-width one.

`claudeJudge` is the real judge: Claude Code with no tool, no settings file and no MCP server. It asks only while `tickets.evalLive` is on, and each question is held to the caller's dollars and time. The diffs are untrusted text, so one that argues with the judge can sway it: prefer the checks.

## The pilot

[`evals/sets/pilot.json`](../../evals/sets/pilot.json) names 20 merged tickets of this repository, each with its base commit and pull request. Capture them on the host that ran the tickets (a case is private and is not committed):

```sh
for key in $(node -p 'require("./evals/sets/pilot.json").map((e) => e.ticket).join(" ")'); do atomaut eval capture "$key"; done
```

On 2027-01-01 all 20 captured on the board's host with nothing missing, 13 in the development set and 7 in holdout.

**Scored on 2027-01-01: 15 of the 20 cases are scorable.** The table, the reason for each of the other 5 and the tests that were set aside are in [`evals/pilot/`](../../evals/pilot/README.md). A run reports a case that is not scorable as not started, with its reason. A run's work folder must be short: with a long `TMPDIR`, tests fail with `ENAMETOOLONG`.

**No live trial of the pilot has been run.** It spends credits, and nobody has authorized it. To run it, turn `tickets.evalLive` on, then:

```sh
atomaut budget run --name=eval -- atomaut eval run --baseline <ref> --candidate <ref> --live --max-usd <dollars> \
  --hypothesis "<what is being tested>" $(node -p 'require("./evals/sets/pilot.json").map((e) => "--case " + e.ticket).join(" ")')
```

The cost below is a projection, not a measurement of this command. It scales the [measured cost of the worker eval's first set](../run-eval.md#the-measured-cost-of-the-first-set) (other tickets, Opus at medium effort): about 9.7M tokens and 25 minutes a trial.

| trials per case in each arm | trials | tokens | time, one at a time |
|---|---|---|---|
| 3, the default plan | 120 | about 1.16 billion | about 50 hours |
| 1 | 40 | about 390 million | about 17 hours |

Both are over the default `tickets.evalTokenCap`, so raise it for the run or it stops early. No dollar figure was measured: `--max-usd` is yours to choose. 20 cases is the default plan's floor, so one inconclusive case leaves too few for a verdict, and 20 may not be enough to show a difference at all.

## The results file

`version` 1; `mode` (`simulated` or `live`); `planSha`; `baseline` and `candidate`, each `{ ref, sha }` with a null `sha` for a revision that does not exist; `model`; `effort`; `cases`, every case the run set out to cover; `scoring`, when a case was calibrated, the counts `{ calibrated, scorable, setAside }`; and `trials`. A trial has `case`, `arm`, `trial`, `outcome` (`passed`, `failed`, `timeout`, `crashed`, `missing-revision`, `not-started`), `reason`, `taskCommit`, `checks` (name to true or false), `interventions`, `wallMs`, `tokens` and `costUsd`. An unknown figure is null, never 0. Unknown fields are refused. `demo --out` writes a full example.

The report pairs quality, interventions, elapsed time, tokens and cost. A case with an unknown figure on either side is left out of that figure's total, and counted. It also gives the spread between cases and the number of cases whose trials disagreed.

## Rollback

To stop live runs, leave `tickets.evalLive` out of the host file or set it to `false`. `compare` and `demo` write only under `--out`; `capture`, `calibrate` and `run` write under `<stateDir>/evals/` and under `--out` (`calibrate` writes `held-out/scoring.json` in each case, and deleting it makes the case uncalibrated), and `calibrate` and `run` keep its work folders under `TMPDIR`, which it removes. To roll back, remove `tickets.evalLive` from the host file, remove the release that added these commands and delete `<stateDir>/evals/cases/` and `<stateDir>/evals/runs/`.
