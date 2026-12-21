# Wake on event

A worker only thinks when something wakes it. A worker that hands its own wake-up to a loop it wrote (`until ! pgrep -f capture_fleet.py`) can sleep for hours when the loop never ends (A11-229 slept for 11 hours on 2026-10-24: the pattern matched the loop's own command line). So a worker declares what it waits on and ends its turn, and the board does the waiting and prompts the worker's pane.

## What the worker writes

A `working` outcome may list the events it waits on, and by when:

```json
{ "kind": "working", "reason": "the capture runs on the fleet",
  "waitingOn": [ { "fleetJob": "<id>" } | { "ciRun": "<owner/repo>#<runId>" } | { "pullRequest": "<url>", "until": "merged|reviewed" } | { "ticket": "<KEY>", "until": "done" } | { "fleetLease": "<holder or label>" } | { "fleet": "free" } ],
  "until": "<ISO time>" }
```

- Each item has exactly one subject key. `until` is required on a `pullRequest` and a `ticket` item and refused on the others: there it names the event waited for. The top-level `until` is the deadline of the whole wait.
- `{ "fleetLease": "<holder or label>" }` is over when no lease in `lease list --json` has that exact `holder` (such as `fleet-jobs:<job id>`) or that exact `label` (a job's label is its ticket key, so `"A11-794"` works); a name that matches no lease is already over, and the wake says `no fleet lease is held by <name>`. `{ "fleet": "free" }` is over when no `capture` or `maintain` lease is held: `read` leases are shared with captures and do not count, a lease of a kind the board does not know counts as held, and the queue is ignored. **When only the boxes are needed, wait on the lease, not on the ticket:** a ticket wait queues the run behind the whole ticket, report included, while a lease wait keeps it in its pane and ends with the lease (HEY-248). A listing the board cannot trust (the client fails, the text is not JSON, there is no `leases` list, or a lease lacks a string `holder`, `kind` or `label`) is unreadable, never "ended". It works only on a host whose `tickets.fleetCommand` reaches the control plane.
- One to 20 items, repeats dropped. Items are checked for shape only when the file is written (`src/ticket-mode/wait-on/wait-parse.ts`); whether the job, run, pull request or ticket exists is the board's reading.
- With no top-level `until` the deadline is 3 hours after the outcome file's time, so a newer `working` outcome starts it again. There is no cap.
- `waitingOn` as a **string** is a different thing: free text naming background work the worker's own shell or Monitor holds (A11-236). The board cannot read it, so it only watches its bound. A plain `working` with neither is valid as before.
- The stop hook lets a declared `working` stop with no shell, Monitor or background agent running, since the board wakes the worker. A second stop on the same file after the board woke the worker is refused, as for any `working`.

## What the board does

For a running run whose agent is idle or done and whose note declares events:

1. **Reads them**, off the tick, at most once a minute per run, one call per item not yet over. An item that has finished or failed is never read again. A fleet job is the job service's client run with `job status <id> --json` (30-second timeout), and a fleet lease or a free fleet is the same client run with `lease list --json` (same timeout, same banner handling). The client is `tickets.fleetCommand`, an argv list that is `["fleet"]` unless the host says otherwise: a host whose client is a script in a checkout sets, for example, `["pnpm", "--silent", "--dir", "/root/control", "run", "fleet", "--"]`. The status is read past a banner: when the whole output is not JSON, it is read from the first line that starts with `{`; a CI run is the code host's `readCiRun`; a pull request is `readPullState` (and, until `reviewed`, `readReviewState`: an `APPROVED` or `CHANGES_REQUESTED` review on the current head finishes it, and `CHANGES_REQUESTED` is a finished review, not a failure); a ticket is the tracker's `stateTypes` (`completed` finishes it, `canceled` fails it). A read that says nothing, throws or runs out of time is **unreadable**: pending, never a failure, and the card says why. An item unreadable on 3 reads in a row (about 3 minutes) is said once in the board's log, `<KEY> cannot read its wait on <item>: <why>; it will wait to <deadline>`, with `: set tickets.fleetCommand to the job service's client` when the fleet client could not be started (the card says the same). The worker is not woken for it, since its next wait would be as unreadable: the declared time stays the upper bound.
2. **Judges** (`wait-verdict.ts`): all items finished means the wait is finished; any item failed means it failed at once, with the others still pending; otherwise it is pending.
3. **Wakes once.** On finished or failed it prompts the worker's pane (`herdr agent prompt`) with what happened per item: a job's state and where its results are, a run's conclusion, a pull request's or a ticket's state, the reason first on a failure. It tells the worker to act on it and not to declare the same wait again. The note's `woke` is written **before** the prompt is sent, so a restart or a repeated tick never sends it twice. A prompt herdr refuses is tried again on the next tick, up to 3 times, after which the run is marked Stalled with the refusal.
4. **At the deadline** with items still pending, it waits for a reading taken at or after the deadline, prompts the worker once with each pending item's progress (`woke.why` is `late`), and marks the run Stalled if it is still idle `tickets.stallMinutes` after that with nothing newer. No new setting: the existing one is the grace.

A worker that is woken for a finished or failed wait and then writes a `working` that declares only items it was just told had ended is **a repeat**: no wake is sent for it and the run is marked Stalled (`re-declared a wait that had already ended`), so a worker that ignores the prompt cannot loop the board.

A newer `working` outcome is a new note, with a fresh deadline and a fresh wake.

## A ticket wait lets the run go (A11-272)

A ticket can take hours or days, and a run left `running` that long holds a slot and its whole footprint: on 2026-10-25 A11-231 waited on A11-229 while A11-229 was held behind A11-231's files. So a `ticket` item is not waited on in the pane. Once the wait's reading is pending and finds a ticket not done, the board (`pool-ticket-wait.ts`, on the tick before slots are filled):

1. records that ticket as a blocker of this one in the tracker (`addBlockers`; a tracker that cannot, or refuses, is said in the log);
2. closes the run's workspace, as an update's drain does (a workspace herdr will not close is left running and tried again next tick);
3. queues the ticket again behind it (`requeueBehindBlocker`, `queue/queue-blocker-wait.ts`), with the Claude session its agent had, and `stoppedForBlocker` naming the tickets and the wait's other items.

The queue holds the run until the tracker reads each of those tickets completed or canceled (the wait's own reading's end), through the tracker's relation and, until the tracker lists it, through `stoppedForBlocker` itself, whose tickets the board reads at most once a minute. It never stacks on them, and merged pull requests that leave a ticket open do not let it go, so the worker is not resumed into the wait it declared. When they are done the run starts like any queued run, but it resumes its own session, so the worker that declared the wait is the one that carries on. A person can also end the wait before the ticket is done (HEY-248): removing the `blocks` relation through the board, or in the tracker once a read had listed it, or adding a decision to the ticket that the worker was not briefed with (`followTicketTexts`, any new decision releases every ticket the run waits on). The ticket leaves `stoppedForBlocker.keys` and is recorded in `stoppedForBlocker.released` with what ended the wait; the record stays, empty, so the run still resumes its own session and is not planned again. After a decision the board ignores the relation it recorded itself (`brokenBlockers`, `by: "decision"`) and leaves it in the tracker; a relation that was there before the wait keeps its ordinary rules. The resumed worker's brief opens with `## A wait you declared has ended`, naming the ticket and what ended the wait, and asks it not to declare the same wait again unless the Decisions still require the ticket to be done. Its brief lists the blockers and their pull requests. A ticket wait whose ticket is already done when first read is an ordinary declared wait, and the worker is woken for it as above. So is a batch's run, which its tickets share.

A run never holds its files against a ticket it waits on (`board-view/waits-on.ts`): a ticket its idle worker's note declares a wait on, the ticket whose run on the board has a pull request it waits on, and its blockers not yet done, each followed through the tickets those wait on. A worker woken from its wait, or at work again, holds its files as before. A fleet job or a CI run names no ticket, so a run parked on one still holds its files against the others.

## A wait cycle is found, broken and told once (A11-272)

A **wait cycle** is two or more tickets that each wait on another: through a blocker, through the files a run holds, or through a wait the idle worker declared. `board-view/wait-cycles.ts` reads the whole board as one graph (a ticket is a node; an edge says `A` cannot go on until `B` does, as `blocked-by`, `files` or `waits-on`) and returns each strongly connected group of tickets. The `files` edge counts the hold as it would be without the exemption above (`overlapHolders`), so the 2026-10-25 shape, a run waiting on the very ticket held behind its files, is a cycle even though the exemption lifts that hold. A fleet job and a CI run name no ticket and add no edge.

On every tick, before slots are filled, `releaseTicketWaits` finds the cycles and lets go, at once, each run in one whose idle worker declared a ticket wait on another ticket of the cycle: a ticket on the board in the same cycle is not done, so the wait's first reading is not needed. What it cannot release is named and left as it is: a pull request wait, a batch's shared run. A cycle of blockers alone, made only of `blocked-by` edges once those releases are done, goes to the planner (A11-497, `pool-cycle.ts`): the queued run of its smallest key is replaced by a planner round whose brief lists the cycle's tickets, their Decisions and its blocker relations; the round writes `cycle-decision.json` (`{ "from", "blocker", "reason" }`, which the Stop hook refuses unless it names one of those relations) and ends `planned`, or escalates on an item of the escalation list. The board then puts the seat back on the queue as it was and records the break on the run that waited (`brokenBlockers`), which no longer waits on that blocker, though the tracker still lists it; a second comment says which relation and why, and the freed run starts. On a machine with no planner a person must still remove one relation (F7, A11-495). Then `pool-wait-cycles.ts` tells the chairman's session, once: one tracker comment on the cycle's smallest key saying what the board did, that it asked the planner, or that a person must act, and a log line. It is posted once the board has done what it can (a workspace herdr will not close is told after it closes), and recorded in `tickets/wait-cycles.json` in the state folder only after the tracker took it, so a refused comment is tried again. A cycle the board no longer finds is removed from the record, so one that forms again is told again.

The cards name the cycle: a ticket in one reads `in a wait cycle: A11-229 → A11-231 → A11-229`, and the Runs page shows one banner for each cycle, which goes when the cycle does. A queued ticket held by an overlap with a run that has pushed no branch yet reads `Waits for A11-231 to push its branch: both touch ...`, naming the holder; one that can stack on the run it overlaps starts at once instead (A11-374).

## Evidence has a time budget (HEY-114)

A measurement a worker expects to take more than 45 minutes of wall clock is not run one run after another until the count is spent. The worker's brief (and the review round's) says, and the planner's brief says the same for a plan whose verification needs more than 45 minutes of sequential runs:

- **A stop rule.** Stop as soon as the result cannot change, for example when one side's worst run beats the other side's best by a margin. A ticket's "N runs" is a maximum, not a minimum, unless the ticket says the count itself is the point.
- **Parallel, or in CI.** Run in parallel up to the host's free memory and cores (`nproc`, `free -m`), or in CI where the repository has a workflow for it. A plan writes that form down.
- **The reason line.** The `reason` of the `working` outcome the worker declares for the wait says the expected duration and the stop rule.

The text is `src/ticket-mode/evidence-budget.ts`; `evidence-budget.test.ts` pins it in every brief that quotes it.

The board lists the wait: a running run whose `working` outcome declared an `until` more than 60 minutes ahead is a `long-wait` item in `needs_attention` (its key, the declared reason, the `until`), after `stalled` and before `idle-fill-cap`. It is a question and not a stall: the board cuts nothing, and a person or the owner reads the pane and either leaves the run or records the decision and stops it. An outcome with no `until` is not listed, because the 3 hours the board gives it is its own default; a run waiting on the person's session is already a `session-ask`. The operator run routes the item to a person and never acts on it.

## What each state reads like

| The run is | The card says |
| --- | --- |
| Waiting, inside the deadline (declared) | status **Waiting**, never In progress or Working. `Waiting on fleet job fj-123 (4 of 6 pages, about 20 min), until 16:30`; several items joined with `; `: `Waiting on fleet job fj-1 (done); CI run a11ign/x#9 (running, 3 of 5 jobs), until 16:30`; an unreadable item `(could not read it: <why>)`. The deadline is the `until` the outcome gave, else 3 hours after it (`board-view/wait-deadline.ts`), and a wait past it still says when it was due. Never Stalled, however long it has been idle. |
| Waiting on its own shell or Monitor (undeclared), inside the deadline | status **Waiting**: `Waiting on background work for 54 min: <waitingOn or reason>, until 16:30` (A11-236) |
| Waiting on its own shell or Monitor (undeclared), its transcript shows the work ended 3 minutes ago | `Stalled: background work gone since it said: <reason>`, status In progress, and the worker is prompted once (HEY-94) |
| Woken, no newer outcome yet | its reason, as any `working` note |
| Past the deadline, woken, still idle | `Stalled: waited past <deadline> on <what was pending> since it said: <reason>` |
| Declared a wait that had already ended | `Stalled: re-declared a wait that had already ended: <items> since it said: <reason>` |
| Its wake prompt was refused 3 times | `Stalled: could not wake the worker: <herdr's reason> since it said: <reason>` |

A11-85's rule (3 minutes with no background work marks the run Stalled and prompts the worker once) still holds for an undeclared wait. The board reads the run's transcript first, with the same `liveBackgroundWork` the Stop hook uses (`transcript-background.ts`), because the pane cannot show a background agent alone and counts `2 background tasks` without saying what they are; the pane is the fallback when no transcript is found. An undeclared wait whose transcript shows no shell, Monitor or agent running for 3 minutes is Stalled (`background work gone`), however long its note's deadline still has to run. A wait that only the pane reads as empty keeps waiting until its deadline, since the pane may be blind to an agent. A declared wait ignores both: the worker has nothing of its own running, and an empty pane is expected.

## Where it lives

`src/ticket-mode/wait-on/`: `wait-parse.ts` (the shape check), `wait-read.ts` (one reader per kind, over injected seams), `wait-verdict.ts` (pending, finished or failed, and each item's words), `wait-text.ts` (the card's line), `wait-note.ts` (what a waiting note looks like at a moment), `wait-watch.ts` (the polling), `wait-prompt.ts` (the prompt's words and its sending). The tick calls them from `watchStall` in `pool-watch.ts`.
