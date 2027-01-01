# Merge queue batching

On the history recorded so far, testing up to three pull requests in one merge group does not clearly pay: it saves some runs when no two changes fail together, and costs more than it saves when, on top of the failures recorded, as many changes again fail only together with another. This page holds what the queue costs today, a simulator of the rules a batching queue would follow, a shadow report that replays the history through them, and the boundary a live batch would have to cross. **Live batching does not exist:** nothing here arms, merges, pushes or changes a setting, and the board starts none of it.

## The baseline

From a clone of atomaut, on the board's host, with `ATOMAUT_HOST` set as the board's units set it:

```bash
node scripts/trials/merge-batch.ts measure              # stored days and the newest merge groups
node scripts/trials/merge-batch.ts measure --offline    # stored days only, the code host is not asked
node scripts/trials/merge-batch.ts measure <state dir>  # another board's state folder
```

A live run reads the code host several times for each merge group, so it takes some minutes. It writes nothing.

Sample output, one repository:

```text
hey-proxie/atomaut
  stored days: 18, 2026-12-12 to 2026-12-29
  merged pull requests: 905, 0 with no approval (in no delay)
  removals from the queue: failed_checks 64, invalid_merge_commit 8, manual 37, merge_conflict 16
  last approval to first leaving the queue: median 7.0 min, p90 10.2 min (905 samples)
  last approval to merged: median 7.2 min, p90 13.7 min (905 samples)
  merge groups read: 50 since 2026-12-30T14:39:51Z; 0 not read, 0 still running
  runner minutes for each group: median 50 min, p90 52 min (50 samples)
  runner minutes of those groups: 2486, 2486 weighted
```

### What each figure rests on

- **Delay** comes from the merged pull requests in `tickets/retro-days.json`, which the board writes when `retro` reads its figures. A day is stored once it ended more than 24 hours earlier. A pull request that never merged is not in it.
- **It starts at the last approval.** The time the pull request was armed is stored nowhere, so a wait before arming is inside the delay.
- **First leaving** ends at the first removal after that approval, or at the merge. When a removed pull request entered the queue again is not stored.
- **Cost** is every run on the branch of a merge group, each job rounded up to a whole minute, as the CI ledger counts it. Weighted minutes use the ledger's weights. It is not an invoice.
- **The two cover different periods.** Cost is read from the newest 50 `merge_group` runs of a repository, which on a busy one is less than a day.
- A merge group is one head on a queue branch: a pull request queued again on an unmoved base takes the same branch.
- A group whose runs could not be read, or that lists none, or that is still running, is counted on its own line and is in no figure. A repository whose list is refused is said with the host's reason.

## The simulator

```bash
node scripts/trials/merge-batch.ts simulate               # every named scenario
node scripts/trials/merge-batch.ts simulate interaction   # one of them
```

The scenarios are `bad-middle`, `interaction`, `base-update`, `red-base`, `restart`, `flaky-runner`, `broken-runner`, `stale-approval` and `stack` (`src/merge-batch/scenarios.ts`). Their commits, checks and minutes are made up: what they print is an example, not a measurement.

Sample output, `simulate bad-middle`, shortened:

```text
bad-middle
    0 min  run 96d6fc704bab (m0 + #1@h1 + #2@h2 + #3@h3) on gate/ubuntu-latest, gate/macos-latest
   12 min  gate/ubuntu-latest of 96d6fc704bab: fail
  ...
   36 min  returned #2: fails alone; gate/ubuntu-latest "two breaks the build" on 7029d4bfd0c2. Repeat: git checkout m0 && git merge --no-ff h2 && pnpm test
   36 min  run fa70c7186fe8 (m0 + #1@h1 + #3@h3) on gate/ubuntu-latest, gate/macos-latest
  ...
   48 min  landed fa70c7186fe8
  landed: #1 #3
  waiting: #2, returned to its worker
  88 runner minutes over 48 minutes
```

### The rules

- **Candidate.** An exact commit: a base commit and the ordered heads on it. Its identity is their hash, and a pass belongs to that identity only.
- **Landing.** One function, `landing.ts`, lets a commit land. It takes an identity and refuses it unless the live base and heads still make it, every head is approved, every required check passed on every platform, and what each change depends on is under it.
- **Groups.** Up to three approved changes in queue order, on one branch, with no file in common. A change whose dependency is neither landed nor ahead of it in the group is passed over. The first change that cannot join ends the group, so none jumps ahead of it.
- **A failed group** is split: each change is tested alone, then each pair, on the current base. A change that fails alone is returned. When all pass alone, the later of the first failing pair is returned and both are named; when every pair passes too, the last is returned and all are named. A stacked change is always tested with what it is stacked on.
- **A base from outside** (one the queue neither started on nor landed) is tested on its own before a change is returned for failing alone on it. A base that fails blames nobody, and nothing goes to that branch until it moves.
- **A returned or stopped change** is released by a new, approved head.
- **What a worker gets back:** the candidate, the failing check, platform and test, whether the change failed alone or only with others, and the commands that repeat it.
- **A moved base or head** makes another candidate. A run that ends after the move is refused, and blames nothing. A base moves forward and keeps its history, as a protected branch does: a fault in an earlier commit is still there until a move reverts that commit (`reverts` on a scenario's base move).
- **A runner that did not start a job** gets one rerun of the same candidate. A second time stops the group, returns nothing to a worker, and lets the others go on.
- **A push** makes the approval stale, and the change leaves the group. A new approval takes it to the back of the queue.
- **A restart** keeps only the log. A run under way is lost and paid for, then run again. A landing begun and not recorded is looked up on the branch, and is not made again.

### What the simulator leaves out

- One candidate is under test at a time. GitHub's queue tests several merge groups at once, so the clock here is not its latency.
- A failing test on a sound base is taken as the change's fault. Only a job the runner did not start is treated as flaky: a test that fails at random is not told apart.
- It reads no repository and no code host. It decides on what a scenario says of each commit.

**No untested commit can land,** because a branch moves in one place only, after `landing.ts` has found a pass of every required check for the exact identity that the live base and heads make. `src/merge-batch/landing.test.ts` looks for a counterexample over 3000 seeded orders of pushes, approvals, base updates, restarts and failures, checking every landing against the recorded results. It finds none, and it does find one under each of two deliberately weakened rules. This speaks for the simulator: the live path is GitHub's queue, which is unchanged.

## The shadow report

```bash
node scripts/trials/merge-batch.ts shadow              # stored days, the newest merge groups and each pull request's files
node scripts/trials/merge-batch.ts shadow --offline    # stored days only
node scripts/trials/merge-batch.ts shadow <state dir>  # another board's state folder
```

Run it as `measure` is run. It is a command a person runs: it reads and prints, asks the code host for three reads only (`merge-batch-command.test.ts` holds it to them with a stand-in host), and the board never starts it. Nothing configures it and it keeps nothing.

A live run reads the files of every stored pull request one at a time, and took about 20 minutes for 1,052 of them on 2027-01-01. `--offline` reads no files, so no two changes are grouped and both rules print the same figures.

### What it replays

Each stored pull request arrives at its last approval. Each time the queue removed one for failed checks is one more change that fails alone, arriving one run earlier. Both rules get the same arrivals and run on the simulator, which differs between them in the group size only (1 or 3).

- **One run** takes the median from approval to merge of the pull requests the queue never removed, so it includes what GitHub waits as well as what CI takes: "hours of runs" is not testing time. It costs the median runner minutes of a merge group, whatever the size of the group.
- **Files** decide what can be grouped, by the names a pull request leaves: the old name of a renamed file is not read, so a change to it can be grouped with the rename. A list of 100 files or more may be cut short, so it counts as unknown, as does one that was not read: that change is grouped with none.
- **The range.** History cannot say whether two changes would have failed together. The low end is that none would. The high end adds, to the recorded failures, as many attempts again, each failing only together with one change whose files are known and arriving with it.

### What this board's history gave, 2027-01-01

hey-proxie/atomaut, 12 to 30 December 2026: 989 merged pull requests, 69 failed attempts, 7.2 min and 50 runner minutes a run, files known for 857. **These are projections**, except the first row.

| | Runs | Runner minutes | Hours of runs | Landed per hour of runs | Arrival to landing, median / p90 |
| --- | --- | --- | --- | --- | --- |
| Measured: the queue as it is | not read | not read | not read | not read | 7.4 / 14.6 min |
| No interaction, one at a time | 1058 | 52900 | 126.7 | 7.8 | 7.2 / 19.5 min |
| No interaction, up to three | 1011 | 50550 | 121.0 | 8.2 | 7.2 / 14.0 min |
| Interaction at 7.0%, one at a time | 1127 | 56350 | 134.9 | 7.3 | 7.2 / 24.1 min |
| Interaction at 7.0%, up to three | 1202 | 60100 | 143.9 | 6.9 | 8.9 / 43.1 min |

So groups of three would take between 4% fewer and 7% more runs, and move the p90 wait between 5.5 min less and 19.0 min more. The other three repositories (32, 2 and 29 pull requests) had no removal for failed checks and never had two approved changes waiting to be grouped: both rules give the same figures there.

### What the projection does not show

- **"One at a time" is not the queue as it is.** GitHub builds up to five entries at once; the replay tests one candidate at a time in both rules. Compare the two rules with each other, and today's queue with the measured row.
- A run that GitHub repeats for the entries behind a removed one is not counted, so today's runner minutes are higher than "one at a time".
- A removal for failed checks that was the runner's fault, or a test that fails at random, is replayed as a bad change.
- Dependencies, stacks and target branches are not stored: every change is independent and lands on one branch.
- Removals for other reasons (manual, merge conflict, invalid merge commit) are not replayed.

## The integration boundary

Live batching stops at GitHub's queue, and nothing in this repository can cross it.

- **Who lands.** `main` is protected by GitHub's merge queue (repository ruleset 24229105, read on 2027-01-01): required check `gate`, one approving review, `MERGE` method, `ALLGREEN` grouping, up to 5 entries built at once, 1 to 5 merged at once with a 5 minute wait, 60 minute check timeout.
- **What the board does.** It arms a pull request, watches it and answers a removal (`src/ticket-mode/pool-merge-queue/`, `plugins/github/merge-flow/`). It builds no merge commit and lands none.
- **What GitHub offers.** Each entry gets its own `merge_group` build, and "Merge limits do not combine `merge_group` builds" ([managing a merge queue](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/configuring-pull-request-merges/managing-a-merge-queue), read on 2027-01-01). No setting named there runs CI once for a group.
- **The nearest setting** is `grouping_strategy`. `HEADGREEN` ("Only merge non-failing pull requests" off) lets an entry that failed merge when the last of its group passed. It starts the same builds, and puts on `main` a commit that did not pass as itself, which the landing rule here refuses. It is not a way to batch under that rule.
- **So a live batch** would need either a batch build from GitHub, or a landing path of its own beside the queue, which would end the single authorized one. A `merge_group` job that reports `gate` as passed without testing would be the untested commit.

Before anyone builds it: a shadow report in which groups pay at both ends of the range, the owner's approval, and a decision on that landing path. There is no switch, because there is no live code to switch on.

## Risks of batching

- A failure that appears only together costs the split runs and holds the whole group until one change is to blame.
- Groups that share no file avoid most interactions, not all of them.
- A random test failure in a group blames a change that did nothing; the simulator does not tell it apart.

## Rollback

Delete `src/merge-batch/` and `scripts/trials/merge-batch.ts`, and put `changedFilesPageOf` back in `KEPT_FOR_THE_CONTRACT` (`src/ticket-port/ticket-port.test.ts`). Nothing else imports them, which `src/merge-batch/isolation.test.ts` checks. Nothing is stored, so there is nothing to migrate.
