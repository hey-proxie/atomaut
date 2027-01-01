# Improvements: the problems that repeat

`atomaut improve` ranks the problems that keep coming back, and lists the attempts made to improve on them. Both commands only read the board's files: they ask no model and no code host, and write nothing. Nothing on the board runs them.

Testing a proposed change is not built yet. [The checklist](../continuous-improvement/HEY-642.md) says what is left.

## Commands

```bash
atomaut improve rank            # the last 28 days
atomaut improve rank --days=14  # 1 to 35, the days the record keeps
atomaut improve list            # every attempt on record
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

`<stateDir>/tickets/improvements/ledger.jsonl` gets a line when an attempt starts and one when it ends. An attempt with no end line is listed as interrupted. After a live attempt that did not help, its problem waits 30 days, which `rank` says; the same patch is not tried again on the same problem. A simulated attempt blocks neither. No command writes the ledger yet.
