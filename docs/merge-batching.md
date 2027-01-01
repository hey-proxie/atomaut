# Merge queue batching

Whether testing up to three pull requests in one merge group would pay is not yet known. This page starts with what the queue costs today. **Live batching does not exist:** nothing here arms, merges, pushes or changes a setting, and the board starts none of it.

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
  merge groups read: 47 since 2026-12-30T14:39:51Z; 0 not read, 0 still running
  runner minutes for each group: median 50 min, p90 54 min (47 samples)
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

### Rollback

Delete `src/merge-batch/` and `scripts/trials/merge-batch.ts`. Nothing else imports them, which `src/merge-batch/isolation.test.ts` checks.
