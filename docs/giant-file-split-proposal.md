# Splitting the two giant files

**The 500-line limit is now firm ([`lint-burndown.md`](lint-burndown.md), HEY-336): the advice below to leave `row-claim.ts` whole, or to put it behind a re-export shim, no longer holds.**

This is a proposal, not a change. It answers "how would the two giant files be split, in what order, at what risk" so the split can be approved -- or declined -- before any code moves. Both files are already recorded, not hidden: each carries a `max-lines` entry in `eslint-suppressions.json`, and `docs/lint-burndown.md` sequences `max-lines` as ticket #2. Splitting is therefore optional organizational work, not a fix the lint is waiting on.

The two files, as they stand at `a640c3c38`:

| File | Lines | Shape | Consumers |
|---|---|---|---|
| `src/row-claim.ts` | 3,655 | 159 top-level declarations (131 functions, 22 constants, 6 types); 46 exported | 66 files: 61 test files + 5 production modules |
| `src/ticket-mode/pool/pool.test.ts` | 8,175 | 459 flat `test(...)` blocks, no section markers; a ~117-line shared import preamble | imported nowhere |

## `src/row-claim.ts`

### What it is

A standalone CLI, registered in `src/commands.ts:61` as `"row-claim": "row-claim.ts"` and entered through a `main()` guard at the foot of the file -- so it is run, not imported, by the command layer. It is also a library: its 46 exports are consumed by 66 files. Five of those are production modules, not tests:

- `src/close-rows-for-merged-pr/close-rows-for-merged-pr.ts:100` -- `moveProjectStatus`
- `src/merge-guard/claimed-row-rule.ts:39` -- `claimStatus`, `decideClaim`
- `src/row-file/row-file.ts:96` -- `fetchLabels`
- `src/row-file/roadmap-and-milestone-checks.ts`, `src/row-file/title-kind-and-label-refusals.ts`

The other 61 are test files, and they reach further than the name suggests: the 15 `src/row-claim*` tests, the `src/claim-stall*` and `src/work-gate*` families, sixteen `src/packaging/` tests, and readers like `src/packaging/seat-orders/liaison-seat.test.ts`, `src/readings/sweep-window.test.ts` and `src/agents/worker-state.test.ts` that take one export. The count holds every form of import -- 44 static imports on one line, 3 whose `import` statement spans lines, and 14 that load the module with a dynamic `await import()` -- and counts no file that only names the path: `src/claims/claim-labels.ts:15` quotes an import in a comment, and two `plugins/github/rows/` tests carry `"src/row-claim.ts"` as fixture data, none of them importers. A split therefore has a broad blast radius: it must keep all 46 exports working for 66 importers, or update every one of them.

There is already a `src/row-claim/` directory beside the file, holding a rules subsystem -- `blocked-by-rule.ts`, `runner-rule.ts`, `file-overlap-rule.ts`, `stale-rule-guard.ts` and siblings, each an independent module with its own shebang. That directory is the established direction for row-claim code; a split would extend it, not invent a new home.

### Why it is hard to split

The module is densely coupled. Reading the internal call graph, several functions reach deep into the file: `claimWithWorktree` references 22 other declarations, `writeRowLabels` 15, `worktreeTargetReason` 12, `preWriteChecks` and `walkedPastNote` 10 each. The clusters below are thematic, but they cross-link: the board writes call `decideClaim`, the worktree decisions call `reportB4`, the claim actions call `releaseRow` and `withLandedWrites`. The dependency-injection values (`defaultRun`, `defaultExec`, `claimGh`) are shared by every cluster, so they cannot live in just one.

### Proposed boundaries

One module per concern, each in `src/row-claim/`. The mapping is a proposal to be confirmed function-by-function during the split -- the call graph above has some noise from comments -- but the boundaries follow the file's own structure:

| Proposed module | Holds | Why there |
|---|---|---|
| `types.ts` | the 6 types (`IssueClaim`, `Tracker`, `WalkedPast`, `YieldVerdict`, `ClaimedRows`, `B4Ask`) and the shared constants (label prefixes, record markers, `NO_BOARD_DECLARED`) | pure, no behaviour; splits first |
| `board.ts` | label and board read/write: `fetchLabels`, `ensureLabelsExist`, `claimStatus`, `writeRowLabels`, `applyClaimLabels`, `labelSetForClaim`, `writeDeclineLabels`, `declineAddLabels`, `declineRemoveLabels`, `completeClaim`, `postClaimRecord`, `postBlockedByNoteIfAny`, `postReleaseRecord`, `fetchClaimComments`, `claimRecordFrom` | one concern: reading and writing the board's labels and records |
| `eligibility.ts` | the decision logic: `decideClaim`, `sessionEligibility`, `sessionEligibilityReason`, `persistentReason`, `testsFirstClaimReason`, `preWriteChecks`, `eligibilityWithBlockedBy`, `worktreeFlagsReason`, `trackerClaimRefusal` | one concern: deciding whether a row may be claimed |
| `b4.ts` | the chairman / walked-past logic: `b4Refusal`, `chairmanYield`, `chairmanYieldVerdict`, `holdersWalkedPast`, `walkedNames`, `lookupChairmanRows`, `lookupEmergencyRows`, `claimedRegionsReason`, `claimedRegionsVerdict`, `claimedRowsUnread`, `reportB4`, `claimedB4Line`, `chairmanYieldLine`, `emergencyRowsOf`, `chairmanRowsOf`, `readClaimedHalf`, `b4Lines` | one concern, with its own types (`B4Ask`, `YieldVerdict`, `ClaimedRows`, `WalkedPast`) |
| `worktree.ts` | worktree management: `claimWithWorktree`, `adoptWorktree`, `worktreeTargetReason`, `worktreeCleanliness`, `worktreeStatus`, `removeClaimedWorktree`, `undoCreatedWorktree`, `takenBack`, `liveWorktreeCount`, `worktreeCapReason`, `adoptFor`, `implicitAdoptSession`, `ownTreeRemedy`, `localBranchRemedy`, `installLockedDependencies`, `claimCloneFor` | one concern: the worktree a claim runs in |
| `git-reads.ts` | the git branch reads: `branchTaking`, `isOwnRowBranch`, `rowNumberOfBranch`, `gitRefExists`, `exitStatusOf`, `claimedBranchesOf`, `localBranchTip`, `localBranchReading`, `mergedIntoMain`, `worktreeHolding`, `branchTipIsUnpushed`, `rowBranchesOnOrigin`, `headBranchOf`, `adoptionReason` | one concern: reading git, mostly `defaultRun`-bound, few cross-cluster links |
| `actions.ts` | the claim / decline / dispatch / release actions: `claimRow`, `claimOrDispatch`, `dispatchRow`, `declineRow`, `releaseRow`, `moveProjectStatus` | one concern: the writes a claim makes |
| `ledger.ts` | the recordings and refusals: `recordPredecessorGone`, `predecessorGonePath`, `predecessorGoneReading`, `predecessorLivenessUnknown`, `recordClaimRefusal`, `claimRefusalKind`, `CLAIM_REFUSAL_TEXTS`, `recordConflict`, `latestCheckFor`, `checkLogPath`, `recordCheck`, `recordCheckSafely`, `recordHeldRow` | one concern: the failure and conflict ledgers |
| `report.ts` | the output: `claimRecordComment`, `claimLineFor`, `renderStatus`, `renderTrackerStatus`, `printClaimedRow`, `filedByLine`, `reportReachability`, `failureReport`, `landedWritesOf`, `withLandedWrites`, `reportFailure` | one concern: what a run prints and records |
| `tracker.ts` | the tracker config: `trackerFor`, `trackerOfKey`, `claimNames`, `undeclaredKeyHint` | one concern: resolving a tracker key |
| `cli.ts` | `main`, `usage`, `runDispatchOrClaim`, `runDeclineOrConflict`, `runDecline`, `runConflict`, `runStatus`, `trackerKeyOf`, `releaseFlags`, `ROW_CLAIM_FLAGS` | one concern: argument parsing and command dispatch |
| `row-claim.ts` (shrunk) | a re-export shim for all 46 exports, so the 66 importers keep working; `src/commands.ts` keeps pointing at it | the CLI entry and the stable import surface |

### Split order, safest first

1. `types.ts` -- pure, no behaviour to preserve.
2. The self-contained clusters: `ledger.ts`, `git-reads.ts`, `tracker.ts` (few cross-cluster links).
3. `report.ts`, then `board.ts`.
4. The interlinked core: `eligibility.ts`, `b4.ts`, `worktree.ts`.
5. `actions.ts`, then `cli.ts`.
6. Last, `row-claim.ts` becomes a pure re-export shim.

Each step extracts one module, keeps the shim re-exporting it, and runs `npm run lint`, `npm run typecheck`, the affected tests and `npm run check:changed` before the next. No importer is broken mid-split; the shim absorbs the movement until every importer is moved onto the new modules and the shim is finally deleted.

### Risk

High. The dense coupling means any cluster boundary cuts real dependencies; a careless split creates import cycles or changes behaviour. The five production importers and 61 test files make the blast radius wide. The re-export shim contains that radius, but it is a layer the file does not have today, and the whole exercise is reorganisation, not a fix.

### Recommendation

`row-claim.ts` is cohesive, widely depended on (66 importers) and already tracked by the `max-lines` suppression and the burndown plan. Splitting it is high-risk, organisation-only work. **The recommendation is to not split it now.** If the reorganisation is wanted, do it in the order above, one module per pull request, with the shim until every importer moves -- but treat it as optional, not owed.

## `src/ticket-mode/pool/pool.test.ts`

### What it is

8,175 lines and 459 flat `test(...)` blocks, with no named section markers, over a ~117-line shared import preamble of fixtures, fakes and helpers. It is imported nowhere -- rstest selects test files by path, never by import -- so splitting it has no production blast radius. The directory already uses the split pattern: `pool-settled-fixture.ts`, `pool-standoff-fixture.ts` and `safety-prompt-fixture.ts` are sibling fixtures the tests lean on.

### Thematic grouping

Grouping the 459 titles by what they exercise (a first pass; the exact home of each test is settled when it moves):

| Theme | ~Tests |
|---|---|
| batch / blocker / wait | 100 |
| stop / hook / park | 82 |
| herdr / session / spawn | 58 |
| reviewer / review / pull request | 57 |
| rebase / stack / branch | 41 |
| tracker / ticket / settings | 41 |
| outcome / transcript / token | 35 |
| worktree / writer / folder | 18 |
| safety / prompt | 4 |

### Proposed split

Extract the shared preamble into a `pool-test-helpers.ts` (fixtures and fake builders), following the existing `*-fixture.ts` pattern, then split the 459 tests into thematic `pool-*.test.ts` files along the table above -- roughly nine files, from four to a hundred tests each. Each file imports what it needs from the helper and the modules under test, so no file depends on another test file's state.

### Risk

Low to medium. There are no production importers. The real risks are extracting the preamble cleanly (the tests share module-level constants and fake builders) and the test-reuse cache, which is path-based, so new files are picked up with no action. The five-minute-per-test limit and the two suite slots are unaffected by how the tests are filed.

### Recommendation

Safe to split, but it too is reorganisation -- the file works and is tracked by the `max-lines` suppression. If it is wanted, split one theme per pull request, lowest-risk theme first.

## What is recommended

Neither split is urgent: both files are recorded in `eslint-suppressions.json` and sequenced in `docs/lint-burndown.md`. Of the two, `pool.test.ts` is the safe one to split if the reorganisation is valued -- one theme per pull request, no production risk. `row-claim.ts` is the risky one -- cohesive, 66 importers, dense coupling -- and the recommendation is to leave it alone unless the reorganisation is clearly wanted, in which case it goes module-by-module behind a re-export shim. This page is the proposal; no code changes it.
