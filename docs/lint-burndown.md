# Burning down the lint debt

This repository's lint passes because what it already breaks is recorded, not absent: ESLINT'S BULK SUPPRESSIONS in `eslint-suppressions.json` hold every violation that existed when the file was made, and `eslint.config.ts` turns no rule off and weakens none. The contract is in that file's header: "new code must pass every rule, and that file only shrinks, as each rule's reports are fixed." This page is the plan for shrinking it -- the debt as it stands, the order to burn it down, and what each ticket does. `npm run lint:report` prints these numbers live (`scripts/lint-report.ts`), so this page is a starting point, not the source of truth.

Audited at `a640c3c38` (main); run `npm run lint:report` for the current numbers.

## What the debt is

`eslint-suppressions.json` holds **73,255 suppressed instances across 2,929 files and 12 rules**. The debt is not spread evenly: two rules are 80% of it, and the other ten are the remaining 20%.

| Rule | Instances | Files | Share |
|---|---|---|---|
| `clean-code-book/ai-no-inline-comments` | 34,074 | 2,792 | 46.5% |
| `clean-code-book/jsdoc-names-every-parameter` | 24,706 | 2,138 | 33.7% |
| `jsdoc/no-types` | 4,203 | 253 | 5.7% |
| `clean-code-book/max-block-statements` | 2,657 | 849 | 3.6% |
| `clean-code-book/error-handling-is-one-thing` | 2,626 | 458 | 3.6% |
| `max-lines-per-function` | 2,566 | 837 | 3.5% |
| `max-params` | 905 | 472 | 1.2% |
| `max-depth` | 464 | 226 | 0.6% |
| `jsdoc/check-param-names` | 458 | 113 | 0.6% |
| `complexity` | 256 | 182 | 0.3% |
| `max-lines` | 197 | 197 | 0.3% |
| `clean-code-book/no-complex-condition` | 143 | 115 | 0.2% |

## The model

- **No rule is off or weakened.** `eslint.config.ts` takes the clean-code-book plugin's `recommended`, `typescript`, `ai` and `jsdoc` configs as they are. Everything above is an `error`; the suppressions are what let the existing tree pass.
- **A burndown fixes one rule's reports, then prunes.** Fix the rule's violations (code changes), then run `npx eslint --prune-suppressions src scripts plugins ui`, which rewrites `eslint-suppressions.json` to drop the entries the fixes emptied. It only shrinks; it never grows.
- **One rule at a time, one ticket per rule.** The same shape as this repository's follow-up tickets for a rule still at `warn`: a dedicated ticket fixes one rule's reports, so a burndown reviews as "this rule's count went from N to 0" and nothing else.

## The order, smallest first

Each row is one ticket. "Approach" says whether the fix is mechanical (the rule tells you exactly what to change) or a judgment call; "Size" is the change's scale, not its instance count.

| # | Rule | Instances | Approach | Size |
|---|---|---|---|---|
| 1 | `clean-code-book/no-complex-condition` | 143 | judgment -- simplify each condition (named predicates, guard clauses) | small |
| 2 | `max-lines` | 197 | judgment -- split over-long files into modules | large, overlaps the giant-file splits |
| 3 | `complexity` | 256 | judgment -- decompose the highest-complexity functions | medium |
| 4 | `jsdoc/check-param-names` | 458 | mechanical -- correct each `@param` to the real parameter names | small |
| 5 | `max-depth` | 464 | judgment -- flatten nesting (extract, early returns) | medium |
| 6 | `max-params` | 905 | judgment -- fold parameter lists into an options object (touches call sites) | medium |
| 7 | `max-lines-per-function` | 2,566 | judgment -- decompose long functions | large |
| 8 | `clean-code-book/error-handling-is-one-thing` | 2,626 | judgment -- extract each `try` into a function of its own | medium |
| 9 | `clean-code-book/max-block-statements` | 2,657 | judgment -- extract over-long blocks into named functions | medium |
| 10 | `jsdoc/no-types` | 4,203 | mechanical -- drop type annotations from JSDoc (TypeScript already carries them) | large but low-risk |
| 11 | `clean-code-book/jsdoc-names-every-parameter` | 24,706 | mechanical -- add an `@param` for every parameter | very large, a codemod candidate |
| 12 | `clean-code-book/ai-no-inline-comments` | 34,074 | judgment -- remove or relocate each narrating comment | very large, highest-risk |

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
