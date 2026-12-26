import type { Ask } from "../../../trace/github-reads/conditional-github-reads.types.ts";

/**
 * a11ign#5169, THE WIRING OF #5128: `readPrs` AND `readOpenRows` ASK GITHUB LESS WHEN `gate.restConditional` IS ON, and are what they always were when it is not.
 *
 * WHY THE LISTING IS REST. A GraphQL `pr list` is charged by the page and the connections each pull request carries (1 point at 20, 7 at 100, measured
 * 2026-10-05, above), and a REST list of the same repository is a conditional GET: its `ETag` comes back `304` when nothing in it changed, which GitHub does
 * not charge to the primary limit (documented, NOT measured here; the live hour is what says). The REST list carries only what CHANGES a pull request's
 * detail (its head sha and `updated_at`), so it decides which pull requests' detail must be asked again, and everything else is kept.
 *
 * WHAT IS KEPT IS THE GRAPHQL ANSWER, NOT THE REST ONE (`gate-conditional/kept-reads.json`, beside the validators), because the gate reads
 * `statusCheckRollup`, `reviewDecision` and `mergeStateStatus` and the REST list has none of them. Three of those do NOT move `updated_at`: a check
 * finishing, a re-run, and `main` moving under a pull request (the #2209 conflict). So a kept detail is trusted only while (1) its head and `updatedAt` are
 * unchanged, (2) no check in its rollup is still running (`withChecksPending`, the one reader of that meaning) and (3) it is under
 * `KEPT_READ_MAX_AGE_MS` old. A pull request that fails any is asked again. (3) is the one place the flag makes a reading LATER than it was: a conflict is
 * seen up to ten minutes after `main` moved, where it was seen on the next tick.
 *
 * NOTHING HERE IS ALLOWED TO MAKE A READ WORSE THAN THE FLAG-OFF ONE. Every failure (the REST call, its parse, a view, a store that will not read) is said
 * on stderr and answered by the read as it always was; a list that fills its page may be cut, so it is asked as it always was too; and an answer is
 * NEVER KEPT UNLESS IT AGREES WITH THE LISTING IT WAS VALIDATED AGAINST (open rows), or EMPTY (pull
 * requests). That is what lets the first-wave rehearsal (`readWithFirstWaveTogether`, which answers every call `[]`) run these readers without a `[]` ever
 * being kept in place of a list.
 */
export type ConditionalReads = { ask: Ask; dir: string; now: number; repo: string; };

/** A repository's listed open pull request: its number, head and when it was last updated. */
export type Listed = { number: number; headRefOid: string; updatedAt: string; };

/** What a test stands in for the conditional reader with: the reader for a repository, or `null` for the real one. */
export type ConditionalSource = (repository: string | undefined) => ConditionalReads | null;

/** A failed `gh` call, as the process error carries it: its status, and what it printed. */
export type FailedCall = { status?: unknown; stdout?: unknown; stderr?: unknown; };

/** Asks GitHub for one path, reducing the answer with `reduce`. */
export type PageGetter = (path: string, reduce: (body: any) => any) => any;

/** Reads the pages through a getter. */
export type PagesReader = (get: PageGetter) => void;

/** The holder of the conditional source a test may stand in for the real reader with. */
export type ConditionalSourceHolder = { source: ConditionalSource | null; };
