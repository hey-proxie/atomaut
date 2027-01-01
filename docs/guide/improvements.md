# Improvements: the problems that repeat

`atomaut improve` ranks the problems that keep coming back, tests a change to the worker's brief that is meant to lower one, and lists the attempts made. `rank` and `list` only read the board's files: they ask no model and no code host. Nothing on the board runs any of them.

A model writes the patch only when the host file turns that on. Publishing a draft is not built yet. [The checklist](../continuous-improvement/HEY-642.md) says what is left.

## Commands

```bash
atomaut improve rank            # the last 28 days
atomaut improve rank --days=14  # 1 to 35, the days the record keeps
atomaut improve list            # every attempt on record
atomaut improve propose --problem=send-back:acceptance --patch=criteria.patch --hypothesis='Checking each criterion lowers acceptance misses.'
atomaut improve propose --problem=send-back:acceptance --live --max-usd=20   # a model writes the patch
```

A sample of `rank`, made up to show the form (no figure in it is a measurement):

```text
Repeated problems, 2026-12-01 to 2026-12-29. These are associations, not causes.
Impact: the median human minutes of a ticket with the problem less the median without it, an estimate from acts on the board: those at most 10 min apart are one stretch, counted from 2 min before its first.
1. send-back:acceptance: sent back: acceptance
   score 36, 3 tickets: T-1, T-2, T-3
   human minutes +12, review rounds +2, cost +$4
   shares 3 tickets with send-back:untested
Not ranked:
  send-back:other, 3 tickets: the reviewer's reason names no cause
```

## What is ranked

- **A problem** is a reviewer's send-back reason or a daily lesson. Its fingerprint is `send-back:<reason>` or `lesson:<repository>:<id>`.
- **Tickets** is the number of different tickets with it in the period. Under 3, it is shown and not ranked. So are `other` and a send-back with no reason, which name no cause.
- A lesson keeps only its 10 newest runs, so one that cites 10 reads `at least`, and its other tickets are counted as without it.
- **Cost** compares what could be priced, and reads `priced spend only` when some spend could not be read or priced. A source that was not read is named above the list.
- **Impact** is the median of a ticket with the problem less the median of a ticket without it, in human minutes. If minutes are unknown for any ranked problem, the whole list uses extra review rounds and says so. A ticket's minutes are known only when it started after the board began to keep what a person did, and within the 35 days the record keeps.
- **Score** is tickets times impact. An impact of 0 or less scores 0. A figure that cannot be known reads `unknown`.
- Two problems that share tickets are both listed: a shared ticket does not prove a shared cause.

## The ledger

`<stateDir>/tickets/improvements/ledger.jsonl` gets a line when an attempt starts and one when it ends. An attempt with no end line is listed as interrupted. After a live attempt that did not help, its problem waits 30 days, which `rank` says; the same patch is not tried again on the same problem. A simulated attempt blocks neither. `propose` writes it.

## Testing a patch

`propose` takes one ranked problem and a patch, a person's or a model's. It is simulated unless it says `--live --max-usd=<n>`, and a simulated attempt calls no model and measures nothing: it shows that the patch is accepted and the chain runs. A live one also needs `tickets.evalLive` ([judging a change](evaluation.md)).

| Word | Meaning |
| --- | --- |
| `--problem` | a fingerprint `rank` lists as ranked |
| `--patch` | a unified diff against the `HEAD` of the atomaut checkout. Left out, a model writes the patch |
| `--hypothesis` | what the change is expected to do, logged with the use of the holdout set. It goes with `--patch`: a model gives its own |
| `--days` | the ranked period, 28 when not given |
| `--plan` | the evaluation plan, `default-plan.json` when not given |
| `--repo` | the atomaut checkout the patch is against. It is only read. Name it when the installed tool is a release, which is no git checkout |
| `--live --max-usd=<n>` | real trials, and the most they may spend |

An example patch, labelled as one and not a measured gain, adds to step 3 of the brief: "Check each criterion by running something, and write down what it showed."

### The setting

```json
{ "tickets": { "improvements": { "enabled": true, "maxUsd": 20 } } }
```

Absent, everything it allows is off.

| Key | Default | Meaning |
| --- | --- | --- |
| `enabled` | `false` | a model may write the patch. With it off, `--patch` still tests your own |
| `draftPulls` | `false` | a qualified proposal may be published as a draft. Needs `enabled`. Nothing reads it yet |
| `perWeek` | `1` | the live attempts that may start in any 7 days while `enabled` is true; with it off, 1 |
| `maxUsd` | none, required with `enabled` | the most one attempt may spend. While `enabled` is true `--max-usd` can lower it, never raise it |

A key it does not have is ignored by the board, and `propose` refuses it by name.

### A patch a model writes

With `enabled` true, `propose` with no `--patch` asks a model for the patch. Asking costs money, so it needs `--live --max-usd=<n>` and `tickets.evalLive`, and a simulated one is refused.

- The model (`sonnet`, through headless `claude` on the board's account) is given no tool. The question holds the problem's name and count, the lesson's text when it is one, and the brief's source. No case, no ticket of the evidence and no path of the board is in it.
- It answers with a sentence of the brief, the text to add after it and a hypothesis. The tool makes the patch, which passes the same check as yours. The sentence must be in the file exactly once.
- The question may spend $2 at most, out of the attempt's limit; the evaluation gets what is left. A question that does not say what it cost is taken to have used its limit, and the attempt's cost reads unknown.
- Once asked, the attempt counts against the weekly limit and makes its problem wait like any other live one, also when no trial ran: an answer that cannot be read, a passage that may not be proposed, equal briefs.
- A run that never started, or says it cost 0, spent nothing: it counts against no limit, and the same inputs are not tried again.
- The model starts in an empty temporary folder, since `claude` is told the folder it is in.
- `enabled` is read again before the model is asked and before the evaluation, so setting it false stops the next stage. `tickets.evalLive` still stops a live run between trials.

The folder keeps what the model printed in `answer.txt`.

### What a patch may change

One passage of at most 600 characters, added inside one text of `src/ticket-mode/worker-files/work-brief.ts`. Both versions of the file are parsed, so a removed or reworded rule, a second passage, a new `${`, a change to code, a rename, a link, a mode change and any other file are refused. That is what keeps the evaluator, the cases, the holdout set, the approval gates and the budgets out of a proposal's reach. The evaluator that runs is the installed tool's.

### What is run

- The candidate is a commit in a throwaway clone. Your checkout, its branches and its remotes are not touched.
- The cases are every captured holdout case but those of any ticket on record that showed the problem.
- Both versions first write a brief for one made-up ticket. Equal briefs end the attempt as `not exercised`.
- Fewer cases than the plan's `minimumCases` ends it before any trial.

### How an attempt ends

| Verdict | When |
| --- | --- |
| `qualified` | live, better, no broken limit, and a plan no laxer than `default-plan.json` in any field |
| `rejected` | live, and worse or a broken limit |
| `inconclusive` | no useful difference, insufficient evidence, too few cases, not exercised, interrupted, or a failed evaluation |
| `simulated` | the trials were simulated |

An attempt that stopped before any trial and before any question to a model (too few cases, not exercised, or briefs that could not be written) makes nothing wait, blocks no patch and counts against no limit, since nothing was spent. A live one is not made again on the same commit, cases and plan, so change one of them first; that includes briefs that failed for a fault of the machine. An attempt that started any trial counts in full, however it ended. Live attempts are off by default. One attempt is under way on a host at a time, and `perWeek` live attempts may start in any 7 days, 1 unless the setting says otherwise.

Until the sandbox can run merged work on a repository (HEY-654), a live attempt on atomaut's own cases ends inconclusive.

### The folder

Each attempt is kept in `<stateDir>/tickets/improvements/<id>/`, readable by its owner only, and `propose` prints its path:

```text
inconclusive: too few cases: 12 holdout cases are free of the evidence, and the plan asks at least 20
proposal: /home/me/.cache/atomaut/tickets/improvements/2027-01-01T00-00-00-000Z-4242
```

(The lines above are made up to show the form.) It holds `proposal.md` (hypothesis, evidence, paired results, limitations, costs, rollback), `proposal.json`, `patch.diff`, `plan.json`, and, when trials ran, `results.json` and `report.md`. It can hold case names and run logs, so treat it as private. Nothing is published from it.

Folders are removed 180 days after their last change, and the clone of a killed attempt, by the next `atomaut improve` command. The ledger stays. Removing `tickets/improvements/` forgets every attempt.

## Risks and rollback

- A change can come to fit a worn holdout set.
- A ranked problem is an association, not a cause.
- Added text can argue with a rule already in the brief. Only a person reading it can catch that.

`propose` changes nothing outside its folder, the ledger and the holdout log, so there is nothing to roll back after it.
