# Triage of held findings

[Back to the README](../../README.md). Part of [ticket mode](ticket-mode.md).

Workers write down what they find outside their ticket. The board files a few of these a day and holds the rest. A triage run judges what is held against the goal the project states. With `tickets.triage.act` on, the board then closes what has proof, files the rest grouped by cause, and queues what serves the goal.

**Off until chosen.** `enabled` starts runs. The separate `act` lets the board act on them: with it `false`, a run is recorded and changes nothing. Turn `act` on only after reading what a run says it would close. Verdicts recorded while it was off are acted on once it is on.

## Words

- **Note:** one held group, as `filings` lists it: one or more findings that say the same thing.
- **Serious note:** one marked `silent-failure` or `defect`, or one with no severity.
- **Verdict:** what a note is judged: `fixed`, `duplicate`, `out-of-date`, `file`, `small` or `unsure`.
- **Group:** the notes of one cause that would become one ticket.

## Turning it on

It is off until you add the block to the host file and state a goal. With no goal, no run starts.

```json
{ "tickets": { "triage": { "enabled": true, "goal": "Users must be able to trust every result. Wrong results first, then silent loss, then speed." } } }
```

| key | default | |
| --- | --- | --- |
| `tickets.triage.enabled` | `false` | lets the board start runs |
| `tickets.triage.goal` | none | what the project is for, in order of importance, at most 2,000 characters. A run judges by this text and nothing else |
| `tickets.triage.act` | `false` | lets the board act on what a run found |
| `tickets.triage.afterHours` | `12` | a run is due when a finding marked silent failure or defect has waited longer |
| `tickets.triage.heldNotes` | `20` | a run is due when this many notes are unjudged |
| `tickets.triage.whenIdle` | `true` | a run is also due when the board has free places, nothing can start and any note is unjudged |
| `tickets.triage.minHoursBetween` | `4` | the least time between the starts of two runs, and at least 24 after a run that judged nothing |
| `tickets.triage.maxUsd` | `12` | the most the Claude sessions of one run spend |
| `tickets.triage.filePerDay` | `12` | the most tickets triage files in one UTC day |
| `tickets.triage.queuePerDay` | `8` | the most of them it queues in one UTC day |

The board reads the host file's settings when it starts.

## When a run starts

The board looks every few minutes. A run starts when a note is unjudged and one of the three conditions above holds. There is at most one run at a time. None starts, and a running one asks no further session, while the queue is paused or an allowance, a login or the host's load holds new work back. A run that spent money and judged no note is followed by none for a day. A board none of whose clones can be read fails the run before any session.

Notes held for the escalation list, for another board, by a `tickets.filing.gather` rule or for the board's own next try are not judged, and neither are the board's own detector items.

A judged note is not judged again unless it gains a finding, or it was unsure (below). A note the run would close, but whose second reader could not run, or one whose proof could not be checked, is judged again by the next run that has something new.

## What a run does

1. It fetches each clone and lays its default branch out in a temporary folder, beside the notes, the open tickets and the pull requests merged in the last 30 days.
2. Headless Sonnet sessions judge the notes, about 47 each. They can read that folder and nothing else. They have no shell, no network and no connector.
3. The board checks each `fixed` and `out-of-date` itself: the pull request is merged, or the line is in the code. A second reader, `codex`, then reads each one and must agree.
4. A last session with no tools groups what is left by cause.

It needs `claude` and `codex` on the board's `PATH`. The second reader's tokens are recorded beside the dollars and are not in `maxUsd`.

## What the board does with the answer

Only with `act` on, and never while starts are held back. The board does it itself, in code, in this order, reading the held list again before each step:

1. **Closes** each `fixed` and `out-of-date` note whose proof it checked and the second reader agreed with, unless it is in an escalation item's area or the verdict is more than 7 days old (that one is judged again first). It is the dismissal `filing_dismiss` writes, with the reason `triage <time of the run>: <verdict>, <proof>`.
2. **Adds duplicates** of an open ticket to it as a decision, as `add_decision` with `findings` does, while that ticket has no run on the board.
3. **Files** the groups, the most important first, as `file_ticket` with `findings` does. A ticket names each note and the ticket it came from. A group of more than 50 findings or 50,000 characters becomes several tickets, `(1 of 2)` and so on. No tracker priority is set.
4. **Queues** the tickets that serve the goal, planned first, behind the work already waiting: they give way to a person's tickets and start after every waiting ticket that has a priority. Small notes are filed three or more together and never queued.

**Limits.** At most `filePerDay` tickets are filed and `queuePerDay` queued in one UTC day, and none is filed when the tracker is at its issue limit. `tickets.filing.dailyCap` is not spent. A note in an escalation item's area is still a person's. What a ceiling holds stays held with its verdict, and a later run files it without judging it again. A filing that fails leaves its notes held and is tried again the same way; one the tracker may have taken is looked for before it is filed again, and counts toward that day. A ticket that was filed but whose findings could not be marked is marked later, never filed twice.

**Unsure notes** get one more look: the judge says which pull request, ticket or file would settle it, the board fetches that from its own repositories and tracker, and the next run judges the note with it. Still unsure, it stays held for the owner.

## Opening a closed note again

`filing_reopen(id: "…", confirm: true)` opens a note triage closed in the last 30 days. It is held again, and triage does not close it a second time. A person's own dismissal is refused. When the run's files are gone, the answer gives the note's stored text to file with `file_ticket`.

## Reading the result

`check_in` has one line, right under `Held findings`:

| Line | Means |
| --- | --- |
| `Triage: off` | `tickets.triage.enabled` is not `true` |
| `Triage: on, but no goal is stated (tickets.triage.goal)` | no run starts until one is |
| `Triage: on, not run yet` | no run is recorded |
| `Triage: last ran 3 h 0 min ago: filed 4, closed 9, left 6 for you` | the counts are of notes: those in the tickets the last run filed, those it closed, and those that wait for you now |
| `Triage: last ran 3 h 0 min ago: would file 4, would close 9, left 6 for you` | `act` is off, so nothing was changed |
| `Triage: the last run failed 2 h 0 min ago: <reason>; the last good run ...` | a run that failed or was interrupted is said before the last good one |

A run that only did what an earlier one left, such as queueing, is not told as the last run. A stopped run that had a result is told with its own counts. A run that ended with failed steps says how many and the first. A note is **left for you** when it is still unsure after its second try or nothing would settle it, the second reader disagrees that it can be closed, it is in an escalation item's area, or acting on it cannot succeed. `check_in(detail: true)` lists these with what would settle each, and the closed notes that can still be opened again with their proof (with `act` off, the notes the last run would close). The board reads the triage record for `GET /api/filings` only when asked with `triage=1`, as `check_in` asks.

Grafana's **How work flows** has a Triage row with the same figures: see [monitoring](monitoring.md#how-work-flows).

`board_log(kind: "triage")` has one line when a run starts and one when it ends, with what it filed, queued and closed (or, with `act` off, would file and close) and what it cost.

The whole record is in `board.db`: the table `triage_runs` (35 days) has each run, its groups and its failures, and `triage_verdicts` has each note's verdict, proof, second look and text while the note is held, and 35 days for a closed one; `triage_filings` (35 days) has each ticket triage set out to file. To print the runs:

```bash
node -e 'const{DatabaseSync}=require("node:sqlite");for(const{value}of new DatabaseSync(process.argv[1],{readOnly:true}).prepare("SELECT value FROM triage_runs ORDER BY at").all())console.log(value)' <stateDir>/tickets/board.db
```
