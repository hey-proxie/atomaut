# Evaluating a change to atomaut

`atomaut eval` says whether a candidate version of atomaut does better than a baseline on the same tickets. The rule is written in a plan before any run, and the answer is "insufficient evidence" whenever the runs do not show one.

This version holds the rule and an offline demo. Capturing cases, running the two versions and the blind judge are not built yet, so there is no live evaluation: `compare` reads a results file, and the only program that writes one today is `demo`. The worker eval ([run-eval](../run-eval.md)) is unchanged.

## Commands

```sh
atomaut eval demo [--out <folder>]
atomaut eval compare --results <results.json> --plan <plan.json> [--out <folder>]
```

Neither calls a model, the tracker or the code host, and nothing runs unless you type one of them.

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

The command writes only under `--out`. To roll back, remove the release that added it.
