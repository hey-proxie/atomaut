Each board writes its `atomaut doctor` rows to its own journal once a UTC day. A board with a log store gives its verifier run `<host>-doctor` for each host whose rows it holds, so a check about another host's doctor is decided without a person.

Closes HEY-653 — https://linear.app/heyproxie/issue/HEY-653/featticket-mode-a-verifier-run-on-the-log-stores-host-can-read-another

## What changed

- `src/ticket-mode/doctor-rows/`: the pass starts the doctor `/api/doctor` shares and does not wait. One line a row: `ticket:serve: doctor row: <name>: <ok|WARN|FAIL>: <detail> level=info`. The day written (and the last failure) is kept in `<stateDir>/tickets/doctor-rows.json`.
- `journal-runners.ts`: `<host>-doctor` for each host with a row from `atomaut-instance.service` in the last 48 hours; no ticket for one before that list has been read.
- `verifier-brief.ts`: how to read the rows, when a day's row counts, and that a missing row is never a pass.
- `ticket:journal` leaves a doctor row whole instead of cutting it at 300 characters, so a long `file waits` row keeps its minutes.
- Throwaway boards (`ticket:capture`, loop-load, the update check) set `ATOMAUT_DOCTOR_ROWS=off`: without it they ran a real doctor, and `request-thread-load.test.ts` started 211 programs against its limit of 150.

## How I verified it

- `pnpm run check:changed` on 7bc176887: passed, 6143 tests in 515 files (10 skipped), with lint, typecheck and typed lint.
- `ticket:journal`'s search and the doctor-host query are tested over the stand-in store, not a real one. On the real store both `agents` and `ai-server` log under `atomaut-instance.service`, which the query asks for.
- **Unchecked live:** no board has run this code yet, so no real doctor row has been written or read. The After-merge lines check that.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/doctor-rows/write.test.ts src/ticket-mode/doctor-rows/update-check.test.ts src/ticket-mode/pool/checks/pool-check-journal.test.ts src/ticket-mode/after-merge/sweep.test.ts src/ticket-mode/after-merge/verify/verifier-brief.test.ts src/mcp/logs/journal.test.ts
```

## Break check

`atomaut break-check` on the branch as it stood after the midnight fix (121 faults, 60 chosen, 59 tried, 56 caught):

| Where | Fault | First result | Now |
|---|---|---|---|
| failure-alerts/journal.ts:68 | drop the `"*"` of `hostsWith` | NOT CAUGHT | caught (own faults run) |
| journal-runners.ts:50 | drop the guard `if (!doctors.ok)` | NOT CAUGHT | caught (own faults run) |
| board-update-check-run.ts:29 | drop `[DOCTOR_ROWS_ENV]: "off"` | NO TEST | caught (own faults run) |
| loop-load-stand-ins.ts:153 | drop `[DOCTOR_ROWS_ENV]: "off"` | NOT RUN | caught (own faults run) |

A last fault for the change made after it (dropping the condition that leaves a doctor row whole) was caught: 1 tried, 1 caught.

Pre-PR review: atomaut:clean-code-review ran on the whole diff; it changed: two log messages that no longer said what happened.

A read-only review by a second agent found three things, each fixed: a doctor that ran over midnight counted for the new day; a failed doctor query also stopped the journal hosts from updating; and the update check's board ran the real doctor.

## After merge: how and by whom

- "`atomaut ticket:journal --host=agents --match="doctor row: file waits" --since=48h` on `ai-server` prints at least one matching line. A verifier run on `ai-server`, after a release with this change is installed on both hosts."
  - **Who:** run by an agent
  - **How:** a verifier run on ai-server, once a release with this change is installed on both hosts: atomaut ticket:journal --host=agents --match="doctor row: file waits" --since=48h prints at least one matching line.
- "HEY-595#1 reads closed in `atomaut ticket:checks HEY-595` on `ai-server`, with evidence from both hosts' `file waits` rows or from the person who closed it. A verifier run on `ai-server`, after a release with this change is installed on both hosts."
  - **Who:** run by an agent
  - **How:** a verifier run on ai-server, after the same release: atomaut ticket:checks HEY-595 reads HEY-595#1 closed, with evidence from both hosts' file waits rows or from the person who closed it.

## Decisions made without a person

- Technical: rows of a doctor that started before midnight UTC and ended after it are dropped and read again at the next pass. Logged after midnight, they would pass for the whole of the day before.
- Technical: a daily write can still join an `/api/doctor` read already under way (the plan shares that child). One begun in the minutes before midnight, by someone reading the doctor then, would be logged with the new day. Left as it is.
- Technical: a failed doctor's time is kept in the file too, so a restart does not retry sooner than an hour. A doctor the board's own stop cut is not a failure.
- Technical: `ticket:journal` leaves doctor rows whole (see above), which the plan had accepted as a cut; the acceptance line asks for both figures.
- Technical: the doctor-host list is read apart from the journal-host list, so one failing does not stop the other.
- Technical: `ATOMAUT_DOCTOR_ROWS=off` for throwaway boards.

Outside-Region: .changeset/doctor-rows-in-the-journal.md — the release note
Outside-Region: src/install/doctor/report.ts — the row's verdict word is shared with the report
Outside-Region: src/ticket-mode/server/instance.ts — the instance gives the pool its doctor
Outside-Region: src/ticket-mode/server/budget-waits-wiring.test.ts — tests that wiring
Outside-Region: src/ticket-mode/pool/pool-seams.types.ts — the pool's new seam
Outside-Region: src/ticket-mode/pool/checks/pool-check-journal.test.ts — the journal runners' tests
Outside-Region: src/ticket-mode/units-down/store.ts — exports the board's unit name
Outside-Region: src/mcp/logs/journal.test.ts — tests ticket:journal
Outside-Region: src/ticket-mode/capture-command/throwaway.ts — throwaway boards run no doctor
Outside-Region: src/ticket-mode/capture-command.test.ts — tests that
Outside-Region: scripts/loop/loop-load-stand-ins.ts — throwaway boards run no doctor
Outside-Region: src/ticket-mode/loop-load/loop-load-stand-ins.test.ts — tests that
Outside-Region: scripts/board-update-check/board-update-check-run.ts — throwaway boards run no doctor

Worked against the ticket as updated 2027-01-01T00:29:08.644Z

🤖 Generated with [Claude Code](https://claude.com/claude-code)
