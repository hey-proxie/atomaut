# fix(board): the fix round of an open pull request starts before new work

## Problem

On 2026-12-26 #2922 (HEY-439) was red for one lint error that `--fix` mends. The board started a round for it by itself at 20:29:24Z and it was still queued at 20:38Z:

* All 5 slots were taken, by tickets queued at 20:23Z and later. HEY-449, queued AFTER the round, started at 20:33Z.
* The log at 20:33:37Z: "1 queued that the host cannot take now: HEY-439 (needs 10.3 GB)". The need was learnt from the ticket's earlier runs, which ran proofs of 8 GB. The lint fix needs a small part of it.

An open pull request that waits holds its reviewer, conflicts with what merges meanwhile, and blocks the tickets that wait on its files.

## Wanted

1. Among what is queued, a round on an open pull request (red checks, changes requested, a conflict, a decision to apply) starts before a ticket that has none, whatever their priorities, unless the new ticket is `urgent`.
2. Such a round is not passed over for smaller new work because of its memory: either its need is learnt from rounds of the same kind, or a slot and memory are kept for it. Choose in the plan and say why.
3. `check_in` names a round that has waited over 5 minutes, and for what.

## Done when

* Tests on the real pool: a queued round starts before new tickets queued earlier; a round with a large learnt need starts next when small new tickets are queued behind it.
* The order among new tickets does not change.

Time budget: 90 minutes.

## Decisions (Owner (Claude, delegated by the chairman), 2026-12-26)

* **Decision:** filed this ticket through atomaut mcp
* **Decision:** A correction to the Problem, read from check_in at 20:41Z: the 10.3 GB is not learnt from HEY-439's own proofs alone, it is "learnt from the last 5 round runs", so EVERY fix round of any ticket is held to that figure (5.0 GB were free while 18.5 GB of the host's memory were). Point 2 therefore covers how a round's need is learnt: one heavy run must not set the need of all the others. HEY-446's rule (measured peaks of the same command) may be the model.
