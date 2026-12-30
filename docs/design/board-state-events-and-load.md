# How the board holds state, learns of changes and limits itself

For HEY-279, read at `5136ce941` on 2026-12-22 (UTC). "HEY" and "a11ign" are the two boards' hosts; a11ign's figures are the owner's (HEY-274).

## The answer

1. The six faults have five causes. Each goes with a step that ships alone: no rewrite.
2. State moves to one SQLite file, a row per ticket, with the board thread as its only writer.
3. Events are hints to read. Polling stays as the backstop.
4. One process with two threads stays. People's writes and the loops get separate queues.
5. A write carries a request id. The board measures its own load, and does not hold work for pressure it causes.

## Today's data flow

```mermaid
flowchart LR
  L[Linear] -->|polled, 2 min| B
  G[GitHub] -->|polled, 1 to 3 min| B
  H[herdr, host] -->|polled, 5 to 30 s| B
  P[People, agents] --> R[Request thread]
  R -->|writes, forwarded| B[Board thread: loops, writes, saves]
  B -->|whole queue, each change and each second| R
  B -->|whole file, each change| Q
  subgraph Q[queue.json]
    T[Truth: phase, order, holds, outcomes, run log, first-seen facts]
    C[Copy: ticket text, changed files]
    Y[History: briefed and planned texts]
    M[Metrics: CI runs]
  end
  B --> F[Metrics files: loop minutes, CI days, Linear calls]
```

On HEY at 16:45 the file was 3.66 MB. Finished tickets were 2.36 MB, CI runs 0.89, run logs 0.33, unfinished tickets 0.04. On a11ign, unfinished tickets were 0.3 of 11.0 MB.

## Which faults share a cause

Faults, by HEY-279's numbers: 1 whole-state saves, 2 constant re-reading, 3 one process, 4 unclear write results, 5 self-made pressure, 6 a stale view.

| Cause | Faults | Evidence |
| --- | --- | --- |
| The state is one value, saved and posted whole | 1, most of 5, part of 3 | a11ign wrote 46.5 MB/s, and 14 of 17 saves were identical |
| The board asks on timers and has no feed of changes | 2, and stale readings in 6 | #2568 (HEY-265) merged at 15:27:11 and was recorded at 15:28:46: merges are read from Linear's link, every 2 min |
| A write has no identity, and its caller waits on Linear | 4, the timeouts in 3 | The client gives up at 20 s; one Linear call can take 43 s (HEY-272) |
| The board does not measure its own load | Rest of 5 | `hold.ts` names a cause among the runs' processes only |
| A rule misread a correct reading | HEY-277 in 6 | The author check did not know the workers' App (fix: #2578) |

HEY-274 step 1 stops identical saves, but a change still writes the whole file: on HEY the board's threads wrote 48 MB from 16:49 to 16:54, about 13 files' worth.

**Fault 2's figure** of 2650 to 2860 calls an hour includes `herdr`, a local program. On HEY the GitHub plugin made 408 and 384 calls in the hours from 14:00 and 15:00. Linear had 210 in the 13 minutes after a restart at 16:41, in bursts. So the two are perhaps half, estimated from different hours.

## Where state lives

| Kind | Examples | Where | Kept |
| --- | --- | --- | --- |
| Truth | Phase, order, holds, outcomes, last tracker state, accepted writes | SQLite | Tickets for good; accepted writes 7 days |
| Truth, first seen | `pullStates`, `pullHeads`, `historyReadAt` | SQLite | With the ticket |
| Truth, run log | Events per ticket | SQLite, read on demand | ADR 0013's caps |
| Copy | Ticket text, changed files | SQLite, apart, with the time read | Until the ticket is settled; key, title, URL, branch stay |
| History | Briefed and planned texts | SQLite, read on demand | While something reads them |
| Metrics: CI | Runs and jobs per ticket | SQLite | Until the budget, the closing read (24 h) and the CI ledger are done; then totals, run ids and attempts |
| Metrics: load | Bytes, loop delay, calls | Memory, minute totals in files | 7 days |

- No later read gives first-seen facts back (`queue-store/readings.ts`), and the board decides from the run log (reruns, reroutes). So both are truth.
- **One database**, `tickets/board.db`, in WAL mode. The board thread is its only writer. Rows hold JSON; only searched fields get columns. A write is committed before its answer.
- **No objection to SQLite.** The board's Node (24.24.0) has it. HEY-274 step 2 checks its stability note.
- **`queue.json` stays, small,** in today's layout, for older releases. It holds `max`, each entry's `ticket.key`, `batch`, `phase`, `trackerState`, `closedByBoard`, `workspace` and `toolRoot`, and the run fields of `writers` and `publish`. Without them an older prune could delete live worktrees, and the update that installs step 1 could delete version folders in use (`queue-pins.ts`).

| Reader of `queue.json` outside the board thread | After step 1 |
| --- | --- |
| `worktree-hold.ts` (the prune), `settings-read.ts`, `settings-edit.ts` | The small file |
| `instance-queue.ts` (doctor, update, service, herdr move), `card-command.ts`, `scripts/evals/check-readiness.ts` | The database, read-only |
| `capture-command.ts`, `scripts/board-update-check/board-update-check.ts` (both write one) | Changed with the layout |

## Events and polling

| Source | By event | Still polled |
| --- | --- | --- |
| GitHub, host with a receiver (a11ign) | A stored delivery marks its pull request or commit to be read now | As today at first |
| herdr | An event on the tickets session's socket has the runs looked at at once (step 7) | The 30 s pass, as before |
| GitHub with no receiver (HEY), host | Nothing | As today |
| Linear | Nothing yet | State and text of the tickets updated since the last read, every 2 min; all of them every 20 min. Blockers, pull request states and the priority of unfinished runs, every 2 min |

- **An event only causes a read,** so losing, repeating or reordering one does no harm.
- **Polling slows only when events cover it.** One query reads a pull request's reviews, inline comments, statuses and mergeability, and `STORED_EVENTS` lacks inline comments, statuses and base pushes. Once they are stored, everything open is read every 20 min (`DEFAULT_RECONCILE_MINUTES`), unless the receiver's heartbeat is old.
- **The read after a merge delivery records the merge,** which today comes from Linear.
- **Linear's `updatedAt`** can be filtered on. A state or description change moves it. A comment, a new blocker and a new attachment do not always, and nothing read shows that a priority change does, so whatever depends on those keeps its read every 2 min (HEY-288).

## Queues, not processes

Reads already have their own thread (ADR 0014). People waited on Linear. A second process would not speed that up, and would split the one writer. So people's writes go before the loops' calls (HEY-272 step 1, #2572), and a write can be answered while its Linear call goes on (HEY-272 step 3).

## Safe repeats

- The MCP client makes one request id per tool call and sends it with every try. The board stores the id with the write before acting, and answers a repeat with the first result.
- An agent that calls again gets a new id; HEY-272 step 3 matches those on route, ticket and body.
- Creates in Linear carry their own id (#2572).

## The board's own load

- **Disk:** `write_bytes` in `/proc/<pid>/io`, against the disk's total in `/proc/diskstats`. The service's cgroup has no `io.stat` on HEY. The figure includes ended child programs (two reviewer checkouts: 107 MB at 16:48), so the threads' sum, the saves, is shown apart.
- **CPU:** the service cgroup's `cpu.stat`, against the host's.
- **The rule:** at half or more, the board is the cause. It raises `board-load` for the managing agent and does not hold work for that pressure (the owner's decision on HEY-274, 16:35). Other pressure still holds.

## Steps

| Step | Where | Removes |
| --- | --- | --- |
| 1. State in SQLite, small `queue.json` | HEY-274 step 2, planned again | 1, most of 5, part of 3 |
| 2. Accepted writes, request id | HEY-272 step 3 | 4, the timeouts in 3 |
| 3. Bytes written, the board's share, longest block | HEY-274 step 3 | Shows whether 1 and 3 are gone |
| 4. A hold names the board, and does not hold for it | New ticket | Rest of 5 |
| 5. Ticket mode reads GitHub's stored deliveries | New ticket | Stale readings in 6; 2 for GitHub once polling slows |
| 6. Linear is read by "updated since" | New ticket | 2 for Linear |
| 7. herdr's events have the runs looked at | HEY-281 | The wait of up to 30 s, and any start under way, before a stopped run is noticed |

Each ships alone; only step 4 needs another's code (step 3). Step 2 uses its own file until step 1 ships. Steps 1 to 4 come first: they stop lost writes and held work.

## What not to do

- A rewrite, a second process, or a file per ticket.
- Linear webhooks now: each host needs a public address and a secret.
- Raising the pressure marks to hide the board's load.
