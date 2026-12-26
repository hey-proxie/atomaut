# fix(board): Respond answers a partial run whose ticket reads Completed

Closes HEY-206

https://linear.app/heyproxie/issue/HEY-206/fixboard-a-partial-ready-pr-run-whose-pr-has-changes-requested-cannot

Worked against the ticket as updated 2026-12-26T20:28:04.850Z

## What changed

A partial `ready-pr` run with an open pull request could not be answered once its ticket read Completed.

- **Respond** now accepts it, whoever completed the ticket, and the card offers it. Both read one predicate, `isCompletedWithPartialOpen`.
- **The queued round survives its start.** A run of step 1, with no recorded step, was dropped for its Done ticket.
- **`set_state` is honoured.** The route tells the board, which forgets what it last read of the ticket and reads it again at the next refresh. A run whose whole ticket merged keeps its record, so the board does not complete the ticket again and the person's move stands.

![respond-on-completed-partial](https://github.com/hey-proxie/atomaut/blob/6486fd16d017a8931974d85c748ff46695f74815/.acceptance/captures/respond-on-completed-partial.png?raw=true)

The capture is a throwaway board holding one such run: it reads Completed and offers Respond (the arrow).

## Proof

| Line of the ticket | Test |
|---|---|
| Done when: a test with that state accepts respond | `partial-pulls/respond-on-open-partial.test.ts`: "Respond queues a round on a partial run with a recorded step whose ticket is completed, and it starts", and the two cases beside it (no recorded step; completed by a person) |
| Expected: the state set by `set_state` is honoured | same file: "a ticket a person completed and then moved with set_state is read again at the next refresh" |

Those four fail on the base. So do the card offer test, the Respond acceptance in `queue-review-rounds.test.ts` and the route test in `tracker-write-moved.test.ts`. The kept behaviours "a Decisions change starts no round", "a whole-merged run keeps its record" and "a round nobody asked for is dropped on Done" pass on the base.

Mutation: I inverted or removed each new condition by hand and ran the five test files above and `pool-settled-drop.test.ts`: the predicate's five operands, the refusal, the card offer, the Decisions guard, the start-time drop conditions, what `set_state` forgets, the key's case, the refresh's reading of a forgotten state. Each turned a test red. `atomaut break-check` reports faults as not caught here: it ran 24 to 32 of the files that reach each changed file, and the faults I replayed by hand from its list are caught by these files.

`npm run check:changed` passed on the merge with `main` at 0378cbd76, and no test title is gone.

Pre-PR review: atomaut:clean-code-review ran on the whole diff; it changed: one doc comment in `pool-settled-drop.ts` that did not say when a Respond round is dropped on a Done ticket. A separate read-only review of the diff found three faults in my first version (a round could start on a merged pull request; `set_state` could lose the state of a partial run with closed pull requests; a refresh already reading could write the old state back). Each is corrected and has a test.

## Decisions made without a person

From the plan:

- Technical: the tracker's Completed is passed over in the refusal itself, not left to the put-back of a ticket completed early (A11-178), which does not act on a person's completion, on a tracker that cannot say who did it, or on step 1 while its pull request is open.
- Technical: A11-710's own board record is not on this machine, so which of these paths it took is not proven. Both match what the ticket describes, so both are handled and tested.
- Technical: `moved` is a dependency of the route and not a new read in the sweep, which would add tracker calls for runs that are over.
- Technical: the pool test is in a new file, so this work shares no test file with HEY-191.
- Product: Respond answers a partial run even when a person marked the ticket Done. Pressing Respond is the later word, and the alternative is a new ticket, which is the defect reported.
- Product: retry and close keep refusing, although the title lists them. The Expected and Done-when name only respond and `set_state`.

Added while building:

- Technical: a person's Respond round on a partial run is also dropped on a Done ticket once every pull request it names has merged or closed. The plan says Done does not drop such a round, meaning while there is something to answer. The board's watch already drops a round whose pull requests ended; this applies the same rule at the start, so no worker starts on a merged pull request.
- Technical: the predicate leaves out drafts. Respond on drafts is Approve, which does nothing on a Completed ticket, so offering it would be a button with no effect.
- Technical: a change of the Decisions still starts no round on such a run. Only a person's Respond passes over Completed.
- Technical: a partial run whose state the board does not know is asked about again even when its pull requests all closed, so a forgotten state does not stay unknown.
- Technical: `pool-tracker.ts` changes by three lines, although the plan kept out of it because HEY-448 holds it. The refresh has to note the queue before it asks the tracker.
- Technical: the route test is in `tracker-write-moved.test.ts`, because `tracker-write-route.test.ts` would pass the 500-line lint limit.

Outside-Region: src/ticket-mode/pool-tracker/pool-tracker.ts — a refresh in flight must not write back a state `set_state` made the board forget
Outside-Region: src/ticket-mode/queue/queue-transitions/recorded-reads.ts — which runs are asked about again, and which answers are recorded
Outside-Region: src/ticket-mode/queue/queue-transitions.ts — exports the new function
Outside-Region: src/ticket-mode/queue/queue-decisions.ts — keeps the automatic Decisions round as it was
Outside-Region: src/ticket-mode/board-routes/tracker-write-moved.test.ts — the route test, in a file of its own
Outside-Region: .changeset/respond-on-open-partial.md — the release note
Outside-Region: .acceptance/admin~hey-206-fixboard-a-partial-ready-pr-run-whose-pr-has.md — the Acceptance block
Outside-Region: .acceptance/captures/respond-on-completed-partial.png — the capture
