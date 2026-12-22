#!/usr/bin/env node
// @ts-check
// command: close the issues a merged PR declared, because a bot merge does not close them itself
// CLOSE THE ROWS A MERGED PR DECLARED, BECAUSE GITHUB DOES NOT DO IT FOR A BOT MERGE -- #298, unit 1d.
//
// ## The measurement
//
// `Closes #N` in a PR body is the tracker's whole closing mechanism under the pipeline. GitHub honours it
// AS THE ACTOR THAT MERGED, and under auto-arm that actor is `github-actions[bot]`. Measured 2026-09-07,
// after `issues: write` was added to `auto-arm.yml` at 11:04:36Z:
//
//   target  state   merged by              PR    armed
//   #310    OPEN    github-actions[bot]    #320  10:27Z  (pre-fix)
//   #321    OPEN    github-actions[bot]    #346  11:40Z  (36 MINUTES POST-FIX)
//   #326    CLOSED  DanBeckDev             #334
//   #331    CLOSED  DanBeckDev             #335
//
// **Three of three bot merges failed to close; two of two human merges closed**, with the permission
// present in the file. So `issues: write` was not the lever, and the pipeline must close rows itself.
//
// THE MECHANISM IS A HYPOTHESIS AND IS DELIBERATELY NOT RELIED ON. It may be that a merge performed under
// `GITHUB_TOKEN` cannot close a referenced issue at all, the way GitHub already stops `GITHUB_TOKEN`
// events cascading into new workflow runs. Nobody here has read documentation saying so, and this
// repository's record is full of mechanisms that were reasoned, sounded right, and were wrong. This fix
// works whether or not that explanation is true, which is why it was preferred over arguing the cause.
//
// ## Why it cannot close a row whose work did not land
//
// `close-merged-rows.mjs` -- which is in the tree and which NOTHING INVOKES -- deliberately refuses rather
// than closes, and its reason is right: *"closing needs the sha and a sentence, which is the dispatcher's
// to write, and a tool that closed rows automatically would eventually close one whose work did not
// actually land."* That reasoning assumed a human dispatcher merged. Under the pipeline nobody merges, so
// the premise is gone -- but the RISK it names is real and is answered here rather than dropped:
//
//   - It runs on `pull_request: types: [closed]`, gated on `merged == true` and `base.ref == 'main'`, so
//     a closed-unmerged PR closes nothing.
//   - It closes only the issues GITHUB ITSELF resolved as that PR's `closingIssuesReferences` -- not a
//     regex over the body. That is the exact set GitHub would have closed, so this restores the intended
//     behaviour rather than inventing a broader one. A `#123` mentioned in prose is not a closing
//     reference and is not touched.
//   - Every closure comments the PR number and the MERGE SHA first, so the sentence the header asks for
//     is on the row, and `git` can be asked what actually landed.
//
// ## Reporting
//
// Five outcomes and they must never collapse (the fifth, #2822, is `closed FROM THE BODY'S DECLARATION`, below).
// `NONE DECLARED` is not a failure -- most PRs close nothing
// -- but it must be distinguishable from `declared and closed`, or a job that resolved no references
// would report success having done nothing, which is this repository's most-recorded defect. An issue
// somebody already closed by hand is reported as `ALREADY CLOSED` rather than silently skipped.
//
// ## #776/#791: "ALREADY CLOSED" IS NOT ONLY "SOMEBODY CLOSED IT BY HAND, UNRELATED TO THIS PR"
//
// GitHub applies a PR body's `Closes #N` NATIVELY -- at merge, before any workflow even starts -- whenever
// the merging actor is a HUMAN. This file's own opening measurement (#298) is precisely the mirror case:
// three of three BOT merges left their rows open, which is why this script exists at all. It never
// followed that the opposite is also true -- a human merge closes the row before this script's own
// `gh issue close` call ever runs, so by the time `closingIssuesReferences` is read, the row already
// reads `state: CLOSED` and lands in `already`, not `close`.
//
// Measured 2026-09-09: #677, #577 and #752, closed one second after their PRs (#769/#766/#783, all merged
// by a human account) merged -- ALL after #776 (this file's own #754 fix) was already on `main`. Each
// row's `closed` timeline event carried `commit_id: null` and the human merger as `actor` -- GitHub's own
// signature for a closing-KEYWORD resolution, distinct from this script's `gh issue close` (which shows
// `github-actions[bot]` and a comment). None of the three had its claim labels stripped, because
// `stripClaimLabels` was called only inside the `close` loop.
//
// So `already`'s rows are stripped too now, exactly like `close`'s -- a row's claim is exactly as stale
// whether GitHub closed it natively one second before this script asked, or this script closed it itself.
//
// ## #2822: WHEN GITHUB RESOLVED NOTHING, THE BODY'S OWN DECLARATION IS THE PLAN
//
// From 2026-09-30T09:12Z GitHub stopped resolving `closingIssuesReferences` for every new PR, and
// `closes-mismatch-check.ts` was made to PASS that repo-wide case with a warning (the chairman's ruling) on
// the promise that THIS job closes the declared rows anyway. A guard that passes while this job still read
// only GitHub's answer would merge every PR and close no row -- the #298 failure again. So: when
// `closingIssuesReferences` is EMPTY and the body has line-start `Closes #N` lines, those are the plan
// (`declaredRowsFromBody`), each closure says it was closed FROM THE DECLARATION because GitHub resolved
// none, and it is reported as its own outcome. It never fires when GitHub resolved ANY row (a partial
// resolution is GitHub's answer, not an outage), and `Closes: none` and prose mentions close nothing.
//
// ## agent-org#750: A `Closes: none` THAT NAMES ITS OWN ROW CLOSES THAT ROW AND FILES WHAT IT LEFT
//
// A holder whose last Done-when items come after the merge (a host run, a comment) wrote `Closes: none -- <the row, and what is still to do>` and the row stayed open
// and claimed (#475 and #560, 2026-10-10). When GitHub resolved nothing and the body names no `Closes #N`, a `Closes: none` line whose reason names the row the PR's own
// branch was built for (`closesNoneOwnRow`) is the row's deliverable merging: the row closes as built, and what the reason says is left is its verify row
// (`planLeftoverVerifyRow`). A `Closes: none` that names no row of its own (docs and tests) is untouched, as is a row nobody holds (`planClosesNone`).
//
// Exit codes are the contract:
//   0  every declared row is closed -- by this run or already
//   1  one or more could not be closed. NAMED, never counted.
//   2  a lookup failed. INCONCLUSIVE, never "fine".
//   3  every row closed, but one or more Statuses did not move for a cause OTHER than an unreadable Project
//      (#1299). A run whose every refusal is `project-unreadable` exits 0 with a DEGRADED line: see `closeRowsExit`.
//
//   node packages/agent-org/src/close-rows-for-merged-pr.ts <pr-number>
// The token-carrying half, imported HERE (an entry point) and injected, so the pure module stays pure.
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
// RELATIVE, never a package specifier such as `@scope/worker-fleet/cli-flags`: this job runs with `actions/checkout` and
// nothing else -- no `pnpm install`, no build -- so the package specifier would resolve to a `dist/` that does
// not exist there. #330 and #331 are what that circular bootstrap costs. `cli-flags.ts` imports only
// `node:path`, `node:fs` and `node:url`.
// #804: A LEAF IMPORT, safe under the identical no-`pnpm install`/no-build constraint the rest of this header
// names -- `claim-labels.ts` imports nothing at all, so it cannot be part of a cycle. This replaced two
// rounds of "duplicate the constant locally instead" (#754 for CLAIM_LABEL/STARTED_LABEL, #782 for
// READY_LABEL): each was individually defensible against the immediate risk (row-claim.ts's heavy import
// graph; a cycle back through ready-label-audit.ts) but the accumulation was itself the fact-stated-twice
// shape this repo names as its own most expensive recurring defect -- three copies of four literals is
// worse than the cycle either duplicate was solving. See claim-labels.ts's own header for the full story.
import { labelsToStrip } from "./claim-label-strip.ts";
// #2202: `waiting-condition.ts` imports NOTHING, so it is import-safe under this header's no-`pnpm install`/no-build
// constraint for the same reason `claim-labels.ts` is: it cannot be part of a cycle.
// #2036/#1053: THE LEAK GUARD, IN THE SPAWN HELPER. This file now sends a `--body` -- the orphaned-row
// report -- and `tracker-writer-population.test.ts` refuses a body-sending script that does not reach this
// module through its import closure. Guarded in `gh` rather than at the one call site, the way
// `row-claim.ts`, `carry-branch.ts` and `stranded-branches.ts` do it, so every call added tomorrow is
// covered too. IMPORT-SAFE under this header's no-`pnpm install`/no-build constraint: `leak-patterns.ts`
// imports nothing at all, so it cannot be part of a cycle -- the identical argument `claim-labels.ts`
// carries above.
// A11-160: the code host runs `gh`; this file asks it for the operations below and keeps the policy (what a refusal means, which rows are ours to close).
// #4641: a closed build row whose Done-when named a live reading gets its verify row filed in the same turn.
import { main } from "./close-rows-for-merged-pr-m2.ts";
export { EXIT, LIVE_SETTLE_DEPS, closeRowsExit, closesNoneOwnRow, fileVerifyRowsFor, liveClosureEffects, liveIsPullRequest, liveReadBuildRow, liveVerifyEffects, logRateLimit, planClosesNone, rateLimitLine, reportOrphanedRow, rowNumberFromBranch, verifyOutcomeLine } from "./close-rows-for-merged-pr-m2.ts";
export type { ClosesNonePlan } from "./close-rows-for-merged-pr-m2.ts";
export { applyClosurePlan, closingComment, closurePlan, declaredRowsFromBody, liveLookupDeclaredRow, liveOrphanEffects, orphanedRowReport, owedNote, planForMergedPr, pullRequestNotRowLine, rateLimitHeaders, stripClaimLabels } from "./close-rows-for-merged-pr-m1.ts";
export type { ClosureBasis, ClosureEffects } from "./close-rows-for-merged-pr-m1.ts";

// #3883: `labelsToStrip` and the strip itself live in `claim-label-strip.ts`, a leaf the work gate can import; re-exported so every caller here is unchanged.
export { labelsToStrip };

// The entry guard `merge-guard.ts` uses: a bare `file://` + argv[1] comparison misreads a path with a
// space in it and a symlinked checkout, and reports the module as imported when it was run.
if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) main();
