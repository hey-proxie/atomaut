# Triage of held findings

[Back to the README](../../README.md). Part of [ticket mode](ticket-mode.md).

Workers write down what they find outside their ticket. The board files a few of these a day and holds the rest. A triage run judges what is held against the goal the project states, and records what it would file and close.

**A run changes nothing.** It files, closes and queues no ticket, and every note stays held. `tickets.triage.act` can only be `false`: acting is not built yet.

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
| `tickets.triage.act` | `false` | only `false` is taken |
| `tickets.triage.afterHours` | `12` | a run is due when a finding marked silent failure or defect has waited longer |
| `tickets.triage.heldNotes` | `20` | a run is due when this many notes are unjudged |
| `tickets.triage.whenIdle` | `true` | a run is also due when the board has free places, nothing can start and any note is unjudged |
| `tickets.triage.minHoursBetween` | `4` | the least time between the starts of two runs, and at least 24 after a run that judged nothing |
| `tickets.triage.maxUsd` | `12` | the most the Claude sessions of one run spend |

The board reads the host file's settings when it starts.

## When a run starts

The board looks every few minutes. A run starts when a note is unjudged and one of the three conditions above holds. There is at most one run at a time. None starts, and a running one asks no further session, while the queue is paused or an allowance, a login or the host's load holds new work back. A run that spent money and judged no note is followed by none for a day. A board none of whose clones can be read fails the run before any session.

Notes held for the escalation list, for another board, by a `tickets.filing.gather` rule or for the board's own next try are not judged, and neither are the board's own detector items.

A judged note is not judged again unless it gains a finding. A note the run would close, but whose second reader could not run, or one whose proof could not be checked, is judged again by the next run that has something new.

## What a run does

1. It fetches each clone and lays its default branch out in a temporary folder, beside the notes, the open tickets and the pull requests merged in the last 30 days.
2. Headless Sonnet sessions judge the notes, about 47 each. They can read that folder and nothing else. They have no shell, no network and no connector.
3. The board checks each `fixed` and `out-of-date` itself: the pull request is merged, or the line is in the code. A second reader, `codex`, then reads each one and must agree.
4. A last session with no tools groups what is left by cause.

It needs `claude` and `codex` on the board's `PATH`. The second reader's tokens are recorded beside the dollars and are not in `maxUsd`.

## Reading the result

`board_log(kind: "triage")` has one line when a run starts and one when it ends, with what it would file and close, what it left held and what it cost.

The whole record is in `board.db`: the table `triage_runs` (35 days) has each run, its groups and its failures, and `triage_verdicts` has each note's verdict, proof, second look and text while the note is held. To print the runs:

```bash
node -e 'const{DatabaseSync}=require("node:sqlite");for(const{value}of new DatabaseSync(process.argv[1],{readOnly:true}).prepare("SELECT value FROM triage_runs ORDER BY at").all())console.log(value)' <stateDir>/tickets/board.db
```
