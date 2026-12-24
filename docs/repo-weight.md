# Repo weight: what the pack holds, and why it stays

Measured on `main` at `175b5a0d6`. This records a finding, not a change: the repository is heavier than a tool repository needs to be, and this page says where the weight lives, why it is there, and why the only fix -- a history rewrite -- costs more than the weight.

## What is on disk

`git count-objects -vH` reports one pack of 294.44 MiB holding 84,184 objects, no garbage and nothing prune-packable -- `git gc` is already optimal, and there is nothing to reclaim locally. `git rev-list --count 175b5a0d6` counts 8,190 commits on `main`. A fresh clone pays for the whole pack once; that is the entire cost, not a per-fetch one.

The working tree is modest beside it, and its largest tracked files are deliberate. `ui/captures/` holds 253 PNGs (~32 MiB) the UI tests read as fixtures. `eslint-suppressions.json` is 700 KB of generated lint debt, which `docs/lint-burndown.md` sequences. The largest source file is `src/ticket-mode/pool/pool.test.ts` at 564 KB, tracked by the split proposal in #2475. `node_modules/` is ignored, since #931.

## What makes the pack heavy

The blob sizes below are uncompressed content sizes (`git cat-file --batch-check` over `git rev-list --objects --all`); the pack compresses them, so the packed share of each is smaller -- but the ranking holds.

**The release commits' changelog copies -- 1,334 blobs, ~784 MiB.** The release model writes each release's section into `CHANGELOG.md` on the release commit its tag points at, a commit on no branch; the copy on `main` stops at 0.2.0, 8 KB, and says so. Each tag's copy is the cumulative changelog -- 1.1 MiB at `v0.422.4`, 832 KiB at `v0.300.0` -- and `git show v<version>:CHANGELOG.md` is the documented way to read any release's changelog, which the `main` pointer page says too. 167 of those blobs are 1 MiB or larger. Every release adds one more copy of a file that only grows.

**node_modules -- 2,216 blobs, ~87 MiB.** `node_modules/` went into every tag from v0.155.5 (2,278 files per tag, as `.gitignore`'s own comment records), and `npm install` of such a tag failed (#931). The directory is ignored since, so it cannot recur, but the tags that caught it keep the blobs: a 49.6 MiB `@rspack/binding-linux-x64-gnu/rspack.linux-x64-gnu.node` and an 8.7 MiB `typescript.js` among them. Binaries compress poorly, so their packed share is a large part of the 87 MiB.

**Comparison artifacts -- 286 blobs, ~41 MiB.** The `comparison/` directory is gone from the tree, but its PNGs stay in history: 286 blobs totalling ~41 MiB, the largest `comparison/runs-draining-390.png` at 1.2 MiB.

## The options

**Do nothing -- the recommendation.** The weight is a one-time clone cost, and both large contributors are understood: the changelog copies are the release model's own storage, and the node_modules accident is closed. Local cleanup is already optimal.

**Rewrite history -- not worth it.** `git filter-repo` rewrites every commit SHA: existing clones, open pull requests, the merge queue and every project pinning `github:hey-proxie/atomaut#semver:^0.1.0` would have to re-resolve, and the release tags' commits would change identity. Purging the changelog blobs destroys the documented way to read the changelog. Purging only node_modules recovers most of 87 MiB and still rewrites everything.

**Shallow or partial clone -- a consumer-side lever, not a repository fix.** If the 294 MiB clone ever becomes a real cost to consumers, the fix belongs in how the toolchain fetches the pin (a partial clone with a blob filter, say), not in this repository's history.

## Verdict

No action. The repository's weight is the release model's changelog copies (~784 MiB uncompressed), one pre-#931 node_modules accident (~87 MiB), and the gone `comparison/` directory's artifacts (~41 MiB); all three are understood history -- the recurrence path is closed, local cleanup is optimal, and the only remaining fix, a destructive rewrite, would cost more than the weight it removes.
