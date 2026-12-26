# fix(board): the fix round of an open pull request starts before new work

Closes HEY-450

https://linear.app/heyproxie/issue/HEY-450/fixboard-the-fix-round-of-an-open-pull-request-starts-before-new-work

Worked against the ticket as updated 2026-12-26T20:47:33.586Z

## What changed

- **Order.** A queued run on an open pull request starts before every run that is not on one, unless that one's ticket is urgent (`start-order/order.ts`). Order among new tickets, and among rounds, is as before.
- **Learnt need.** A `run:round:` key asks the median of its newest five peaks, with 20% over, and fewer than three peaks are no history (`host-pressure/peaks.ts`). The five peaks of the incident give 5.9 GB instead of 10.3 GB.
- **Kept room.** Once a round that is ready to start does not fit the host, no new work after it starts in that pass (`queue-store/passed-over.ts`). Urgent tickets, talk sessions and rounds that fit still start. A held run's note reads `Waits behind HEY-439's round on an open pull request, which needs 5.9 GB`, and it is not listed as stalled.
- **`check_in`** names each round that has waited over 5 minutes, its pull requests and for what.

Both of the ticket's options for point 2 are done. The median alone would still not have fitted in the 5.0 GB that were free, and kept room alone would leave one heavy run setting every round's need.

## How it was verified

`npm run check:changed`, `pnpm ui:typecheck`, `pnpm ui:build` and the Acceptance block pass. The new cases were run against the base: those for new behaviour fail there, and those for kept behaviour pass.

| Claim | Test |
| --- | --- |
| A queued round starts before new tickets queued earlier; an urgent one before it | `start-order/open-pull-rounds.test.ts`, on the real pool |
| A round with a large learnt need starts next when small new tickets are behind it | same file, on the real pool |
| Order among new tickets is unchanged | `order.test.ts`, "a round starts before new work of every priority but urgent, and the new tickets keep their order" |
| Room holds back no urgent ticket, talk session or smaller round; a round held for its own reason keeps none | `start-order/open-pull-rounds.test.ts` |
| A batch is held or started whole | same file, the two batch cases |
| A run held for its own reason says that, not the round | `board-view/open-pull-rounds.test.ts` |
| Median, at least three peaks, 5.9 GB | `peaks.test.ts`, `admission.test.ts` |
| Not listed as stalled | `stalls/detect.test.ts` |
| `check_in` wording, the 5 minutes, the order of its list | `check-in-tool.test.ts` |

Broken on purpose: each condition in `open-pull-rounds.ts`, the order group, the place words, the peak rule, the assumed words, the note's two endings, the stall check and each `check_in` filter was removed or inverted, and a test went red. One stayed green (a batch with its slot being asked again whether it fits); a test was added for it.

A read-only subagent reviewed the diff for changed behaviour. It found that a batch could be split, and that the round note and the stall check could cover a run's own hold. Both are mended, with cases that fail on the earlier commit.

**Not checked live:** nothing was run against the live board. The behaviour rests on the tests above.

Pre-PR review: atomaut:clean-code-review ran on the whole diff; it changed: one stale module comment, and the name of the acceptance file (convention).

## Changed expectations in existing tests

They stated the old order:

- `order.test.ts`: the round now goes before a stopped run that has no pull request; a Decisions round passes a higher new ticket; the HEY-325 cases for a higher ticket, batch, blocked ticket, finding and files now start the round first; place reasons gain "before new tickets, as its pull request is open".
- `order.test.ts`: the HEY-325 case "passes no higher priority" is replaced by an urgent approved round going before an urgent new ticket with a run stacked on it.
- `pool-decisions-priority.test.ts`: a Decisions round now starts before a new ticket with a pull request stacked on it.

Tests-removed: 7 -- their titles stated the old order; each is reworded to the order HEY-450 asks for

## Decisions made without a person

From the plan:

- Technical: a round's need is the median of its kind's newest five peaks, because the second largest lets two heavy rounds set it for all.
- Technical: a round kind with fewer than 3 peaks uses the default need, because the median of one or two is still set by one heavy round.
- Technical: room is kept as well, because the lower figure would still not have fitted when HEY-439 waited.
- Technical: only round keys change. The ticket's Decision is about rounds. A round key of an unknown repository also needs 3 peaks.
- Technical: the room has no time limit, because a limit would contradict Wanted 2. The idle-board rule and the ends of live runs bound the wait.
- Technical: the kept room is worked out in each pass and not stored.
- Technical: it applies whenever the host refuses the round, for CPU or pressure as well as memory.
- Technical: `approvedRoundsAhead` stays, for the urgent case.
- Product: a round goes before a run the board stopped at work when that run has no open pull request.
- Product: among rounds, the earlier order stands: priority, kind, longest wait.
- Product: a smaller round may pass a larger one that does not fit.
- Product: `check_in` lists rounds in a part of their own.
- Product: the 5 minutes count from when the round was queued.

Made in this run:

- Product: a batch with an urgent ticket or a talk session that can start is not held, because a batch is one run.
- Product: a run held by a session, unread plan or blockers, CI spend, its repository or a paused step says that, not the round.
- Product: the note ends `, which needs 5.9 GB` for a memory or CPU figure, and `: host under pressure` otherwise, so both read as sentences.
- Technical: `open-pull-rounds.ts` also imports `isStepPaused`, beside `openPulls`. The plan limited its imports so that `ui/` can bundle it, and `step-stack.ts` is already sent to the browser.
- Technical: the pass-over rule moved to `queue-store/passed-over.ts`, because `queue.ts` passed the 500-line limit.
- Technical: the board figures still count a run held for a round as `blocked`, their word for one that waits on a queued ticket by priority.
- Technical: no page capture, since only the words of an existing card line change, in a state the board shows only under memory shortage.

Outside-Region: .acceptance/admin~hey-450-fixboard-the-fix-round-of-an-open-pull-request.md — the acceptance block
Outside-Region: .changeset/open-pull-rounds-first.md — the changeset
Outside-Region: src/ticket-mode/queue-store/passed-over.ts — moved out of queue.ts for the line limit
Outside-Region: src/ticket-mode/board-view/open-pull-rounds.types.ts — lint keeps types in a types file
Outside-Region: src/ticket-mode/start-order/open-pull-rounds.types.ts — the same, for the test's types
Outside-Region: src/mcp/check-in/check-in-tool.types.ts — the same, for the test's types

Screenshot pending
