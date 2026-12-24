# Burning down the lint debt

This repository's lint passes because what it already breaks is recorded, not absent: ESLINT'S BULK SUPPRESSIONS in `eslint-suppressions.json` hold every violation that existed when the file was made, and `eslint.config.ts` weakens no rule and turns off only the ones [still to adopt](#the-rules-still-to-adopt). The contract is in that file's header: "new code must pass every rule, and that file only shrinks, as each rule's reports are fixed." This page is the plan for shrinking it -- the debt as it stands, the order to burn it down, and what each ticket does. `npm run lint:report` prints these numbers live (`scripts/lint-report.ts`), so this page is a starting point, not the source of truth.

Audited at `a640c3c38` (main); run `npm run lint:report` for the current numbers.

## The rules still to adopt

`@hey-proxie/clean-code-lint` brought rules that this tree breaks 67,589 times. Recording that many reports would hide them, so the 152 rules are off, by name, in `lint-rules-to-adopt.json`, fewest reports first. Every other rule is on. A pull request that adopts a group fixes its reports and takes its rules off the list, and a test refuses a rule added to it.

To see a rule's reports: `npx eslint --rule '{"unicorn/no-for-loop": "error"}' src scripts plugins ui`.

The largest when the package was adopted:

| Rule | Reports |
|---|---|
| `clean-code/ts-types-in-types-file` | 23,196 |
| `unicorn/name-replacements` | 19,275 |
| `unicorn/consistent-boolean-name` | 2,879 |
| `unicorn/max-nested-calls` | 2,849 |
| `unicorn/no-await-expression-member` | 1,537 |
| `unicorn/consistent-function-scoping` | 1,418 |
| `unicorn/no-array-sort` | 1,309 |
| `unicorn/catch-error-name` | 1,073 |

## What the debt is

`eslint-suppressions.json` holds **73,255 suppressed instances across 2,929 files and 12 rules**. The debt is not spread evenly: two rules are 80% of it, and the other ten are the remaining 20%.

| Rule | Instances | Files | Share |
|---|---|---|---|
| `clean-code/ai-no-inline-comments` | 34,074 | 2,792 | 46.5% |
| `clean-code/jsdoc-names-every-parameter` | 24,706 | 2,138 | 33.7% |
| `jsdoc/no-types` | 4,203 | 253 | 5.7% |
| `clean-code/max-block-statements` | 2,657 | 849 | 3.6% |
| `clean-code/error-handling-is-one-thing` | 2,626 | 458 | 3.6% |
| `max-lines-per-function` | 2,566 | 837 | 3.5% |
| `max-params` | 905 | 472 | 1.2% |
| `max-depth` | 464 | 226 | 0.6% |
| `jsdoc/check-param-names` | 458 | 113 | 0.6% |
| `complexity` | 256 | 182 | 0.3% |
| `max-lines` | 193 | 193 | 0.3% |
| `clean-code/no-complex-condition` | 143 | 115 | 0.2% |

## The model

- **No rule is weakened, and only the rules still to adopt are off.** `eslint.config.ts` takes `@hey-proxie/clean-code-lint`'s `recommended`, `recommended-extended`, `typescript`, `ai`, `jsdoc` and `package-json` configs. Everything above is an `error`; the suppressions are what let the existing tree pass.
- **A burndown fixes one rule's reports, then prunes.** Fix the rule's violations (code changes), then run `npx eslint --prune-suppressions src scripts plugins ui`, which rewrites `eslint-suppressions.json` to drop the entries the fixes emptied. It only shrinks; it never grows.
- **One rule at a time, one ticket per rule.** The same shape as this repository's follow-up tickets for a rule still at `warn`: a dedicated ticket fixes one rule's reports, so a burndown reviews as "this rule's count went from N to 0" and nothing else.

## The order, smallest first

Each row is one ticket. "Approach" says whether the fix is mechanical (the rule tells you exactly what to change) or a judgment call; "Size" is the change's scale, not its instance count.

| # | Rule | Instances | Approach | Size |
|---|---|---|---|---|
| 1 | `clean-code/no-complex-condition` | 143 | judgment -- simplify each condition (named predicates, guard clauses) | small |
| 2 | `max-lines` | 193 | judgment -- split over-long files into modules | large, overlaps the giant-file splits |
| 3 | `complexity` | 256 | judgment -- decompose the highest-complexity functions | medium |
| 4 | `jsdoc/check-param-names` | 458 | mechanical -- correct each `@param` to the real parameter names | small |
| 5 | `max-depth` | 464 | judgment -- flatten nesting (extract, early returns) | medium |
| 6 | `max-params` | 905 | judgment -- fold parameter lists into an options object (touches call sites) | medium |
| 7 | `max-lines-per-function` | 2,566 | judgment -- decompose long functions | large |
| 8 | `clean-code/error-handling-is-one-thing` | 2,626 | judgment -- extract each `try` into a function of its own | medium |
| 9 | `clean-code/max-block-statements` | 2,657 | judgment -- extract over-long blocks into named functions | medium |
| 10 | `jsdoc/no-types` | 4,203 | mechanical -- drop type annotations from JSDoc (TypeScript already carries them) | large but low-risk |
| 11 | `clean-code/jsdoc-names-every-parameter` | 24,706 | mechanical -- add an `@param` for every parameter | very large, a codemod candidate |
| 12 | `clean-code/ai-no-inline-comments` | 34,074 | judgment -- remove or relocate each narrating comment | very large, highest-risk |

Smallest-first is a starting order, not a mandate. Two swaps are worth weighing:

- The two mechanical `jsdoc` rules (#4 and #10) are low-risk and tool-friendly, so they can be pulled earlier to bank an easy win even though #10 is mid-sized.
- `max-lines` (#2) is small by count, but every fix is a file split -- the same work as the giant-file cleanup -- so it may be better folded into those splits than done as its own ticket.

## The two giants

`jsdoc-names-every-parameter` (24,706) and `ai-no-inline-comments` (34,074) are 80% of the debt, and neither is burndownable one-ticket-each in the ordinary sense:

- **`jsdoc-names-every-parameter`** is mechanical -- every function's JSDoc must name each parameter -- so it is a codemod candidate: a script that adds the missing `@param` tags, reviewed as a diff. Even so, at 2,138 files it should be sub-ticketed (per directory, say), so no single review is enormous.
- **`ai-no-inline-comments`** is the opposite: each fix is a judgment call -- which narrating comment to delete, rename into, or lift to a JSDoc -- across 2,792 files. It cannot be codemodded safely and will take the longest. It may be worth deciding whether the rule's intent (code that explains itself) is better served by burning it down gradually, area by area, than by one push.

## What a burndown ticket does

1. Fixes every report of the rule -- the code changes, reviewed on their own.
2. Runs `npx eslint --prune-suppressions src scripts plugins ui`, so `eslint-suppressions.json` drops the rule's emptied entries.
3. Confirms `npm run lint` is still green and `npm run lint:report` shows the rule's count gone or reduced.

A ticket that fixes only some of a rule's reports still prunes what it fixed -- the file shrinks monotonically -- but a ticket's goal is to take its rule to zero, so the rule's entries leave the file entirely.

## `max-lines`, by responsibility

`max-lines` is not burned down as one ticket. It goes a few files at a time, each file split by what it does (HEY-336). The rules:

- At most 5 source files in a pull request, with their tests.
- Each new file holds one responsibility, and its name says which. No numbers, `part`, `helpers`, `utils` or `misc`.
- No re-export to keep an old path alive: importers move to the new file.
- Tests are divided by the behaviour they check, and named after it.
- The 500-line limit is firm. No file is left over it as a finished result, and no suppression is kept as an exception. A file with no honest division is raised on its ticket.

The first pull request split `src/gh-ledger.ts` into `src/gh-ledger/` and `src/install/doctor.ts` into `src/install/doctor/`, with their tests. Both old paths stay as the commands only. `max-lines` went from 197 to 193. A file that was not reached keeps its suppression until its pull request.

### The order for the rest

The files of the live product come first (`src/ticket-mode/`, `src/install/`, `src/plugins/`, `src/messaging/`, `plugins/`), roughly by lines times commits in the last three months, with files that share tests or importers together. Row mode and the older top-level tools follow, because ADR 0019 plans to delete much of that code: check that a file is still wanted before splitting it.

| Pull request | Source files |
|---|---|
| 2 | `src/ticket-mode/pool-watch/pool-watch.ts`, `src/ticket-mode/pool-reviewers/pool-reviewers.ts` |
| 3 | `src/ticket-mode/server.ts`, `src/ticket-mode/hook.ts` |
| 4 | `src/ticket-mode/worker-files/worker-files.ts`, `src/ticket-mode/settings/settings.ts` |
| 5 | `src/ticket-mode/pool-settle/pool-settle.ts`, `src/ticket-mode/pool-start/pool-start.ts`, `src/ticket-mode/pool-checks/pool-checks.ts` |
| 6 | `src/ticket-mode/queue/queue-entries-and-outcomes.ts`, `src/ticket-mode/queue/queue-transitions.ts`, `src/ticket-mode/board-view/pull-status-and-notes.ts`, `src/ticket-mode/board-view/view-types-and-filters.ts` |
| 7 | `src/install/service.ts`, `src/install/onboard.ts`, `src/install/update.ts` |
| 8 | `src/plugins/contracts/code-host.ts`, `src/plugins/contracts/code-host-rows.ts`, `src/plugins/conformance/code-host.ts`, `src/plugins/fakes/code-host.ts`, `src/plugins/fakes/code-host-rows.ts` |
| 9 | `plugins/atomic-reviewer/port.ts`, `plugins/linear/linear.ts`, `src/ticket-mode/after-merge/observe.ts`, `src/ticket-mode/pr-state-machine/pr-state-machine.ts`, `src/messaging/watch.ts` |
| 10 onwards | The list below, in order, at most five at a time |

An over-long test file goes with the source file it tests. `pool.test.ts` (8,324 lines) goes with pull requests 2 and 5, by behaviour, and the last of them leaves none of it over 500 lines. An over-long test file whose source is within the limit comes after the source files, ordered the same way.

Pull request 10 onwards (lines, commits in the three months to 2026-12-23):

1. `src/row-claim.ts` (3731, 59)
2. `src/pulls/pr-open.ts` (1781, 59)
3. `src/host-units.ts` (1290, 78)
4. `src/work-gate.ts` (655, 124)
5. `src/trace/trace.ts` (1588, 42)
6. `src/wake.ts` (629, 100)
7. `src/work-gate/org-health.ts` (1186, 43)
8. `src/trace/store.ts` (1265, 33)
9. `src/queue/ready-label-audit.ts` (2360, 17)
10. `src/work-gate/tick.ts` (638, 62)
11. `src/prune-worktrees.ts` (1395, 28)
12. `src/pulls/arm-pr.ts` (1283, 30)
13. `src/org-retro.ts` (716, 52)
14. `src/work-gate/pr-orders.ts` (663, 55)
15. `src/readings/dora.ts` (1326, 25)
16. `src/work-tick.ts` (932, 35)
17. `src/host-units/host-drift-findings-and-notes.ts` (1420, 22)
18. `src/host-units/shipped-unit-texts-and-declarations.ts` (1092, 26)
19. `src/host/host-config.ts` (841, 33)
20. `src/sessions/prompt-session.ts` (805, 33)
21. `src/claims/claim-stall.ts` (680, 37)
22. `src/board/board-truth-audit.ts` (922, 27)
23. `src/board/board-document.ts` (1265, 19)
24. `src/ci/ci-failure-class.ts` (675, 35)
25. `src/row-file/roadmap-and-milestone-checks.ts` (1574, 15)
26. `src/project/project-config.ts` (693, 34)
27. `src/close-rows-for-merged-pr.ts` (1010, 23)
28. `src/prune-tmp.ts` (1056, 20)
29. `src/work-gate/claim-stall-tick.ts` (694, 30)
30. `src/pulls/auto-arm-sweep.ts` (690, 30)
31. `src/work-gate/tick/tick-decisions-and-flags.ts` (1438, 14)
32. `src/routes/engineer-route.ts` (906, 22)
33. `src/work-gate/pr-orders/pr-gate-readings.ts` (1652, 12)
34. `src/wake/ci-class-and-spares.ts` (1143, 17)
35. `src/queue/queue-table.ts` (1099, 16)
36. `src/work-gate/reads/read-memo-and-exit.ts` (1218, 14)
37. `src/acceptance-commands/suite-and-checkout-commands.ts` (1412, 12)
38. `src/row-file/issue-body-and-region-checks.ts` (1204, 13)
39. `src/agents/worker-state.ts` (764, 20)
40. `src/wake/release-line-and-seats.ts` (937, 16)
41. `src/acceptance-commands/command-classes-and-declarations.ts` (1441, 10)
42. `src/work-gate/causes/rows-offer.ts` (647, 22)
43. `src/failures/class-repeat.ts` (606, 23)
44. `src/trace/aggregate.ts` (1034, 13)
45. `src/lib/walk-scope.ts` (760, 17)
46. `src/closes-mismatch-check.ts` (594, 21)
47. `src/agents/herdr-agents.ts` (523, 23)
48. `src/wake/merge-queue-wait.ts` (985, 12)
49. `src/acceptance-commands/acceptance-report-and-closure.ts` (1048, 11)
50. `src/row-reachability.ts` (712, 16)
51. `src/claim-stall/stall-causes-and-claim-readings.ts` (1030, 11)
52. `src/board/board-data.ts` (704, 16)
53. `src/host-units/gh-wrapper-and-notes.ts` (660, 17)
54. `src/failures/cause-declaration.ts` (741, 15)
55. `src/readings/wakes-per-row.ts` (678, 16)
56. `src/board/board-report.ts` (716, 15)
57. `src/board/board-snapshot.ts` (705, 15)
58. `src/agents/agent-tool-update.ts` (585, 18)
59. `src/wake/fyi-queue.ts` (738, 14)
60. `src/pulls/pr-hold-state.ts` (524, 19)
61. `src/pulls/pr-hold.ts` (660, 15)
62. `src/org-watch.ts` (697, 14)
63. `src/specs/region-paths.ts` (649, 15)
64. `src/row-claim/own-pr-health-rule.ts` (957, 10)
65. `src/row-claim/file-overlap-rule.ts` (598, 16)
66. `src/trunk/trunk-red.ts` (598, 14)
67. `src/org-health/fleet-build-readings.ts` (692, 12)
68. `src/trace/waterfall.ts` (743, 11)
69. `src/ticks/work-tick-health.ts` (540, 15)
70. `src/board/board-summary-check.ts` (589, 13)
71. `src/work-gate/causes/pr-reviews.ts` (540, 14)
72. `src/work-gate/causes/rows-answers.ts` (598, 12)
73. `src/blocking-impact.ts` (532, 13)
74. `src/org-health/sweep-readings.ts` (632, 10)
75. `src/worktree/stranded-branches.ts` (522, 12)
76. `src/shadow-window.ts` (517, 12)
77. `src/org-retro/retro-window-and-journal-patterns.ts` (672, 9)
78. `src/row-file/title-kind-and-label-refusals.ts` (603, 10)
79. `src/wake/session-endings.ts` (665, 9)
80. `src/wake/seat-reset.ts` (533, 11)
81. `src/board/board-schedule-liveness.ts` (517, 11)
82. `src/work-gate/causes/rows-claims.ts` (623, 9)
83. `src/board/board-snapshot-scope.ts` (590, 9)
84. `src/specs/spec-lint.ts` (654, 8)
85. `src/holds/waiting-condition.ts` (558, 9)
86. `src/org-retro/journal-stats-and-verdicts.ts` (626, 8)
87. `src/holds/wait-condition.ts` (516, 9)
