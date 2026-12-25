import type { PullRequestState } from "./gate-messages.types.ts";

/** What a held row or pull request resolves to: the session holding it, and the row it stands for (a pull request's `Closes`), or `null` when none is known. `repo` is the keyed tracker that row is in (absent for the home tracker's). */
export type Held = { holder: string; row: number | null; repo?: string };

/** `repo` is `#N in <repo>`, a pull request of that repository. `tracker` is the repository whose tracker a BARE row number belongs to (absent for the home tracker), which `refOfShelving` sets. */
export type Ref = { number: number; repo?: string; tracker?: string };

/**
 * What a deadlock needs and a holder does not: the open pull request a ref names (its display name and the rows it declares it closes), and the open rows a row waits on (`b4-cycle.ts`; the home
 * tracker's unless `tracker` names another's). `closingPrOf` is the holder's open pull request that closes `row`, with its review decision: `null` when the holder has none the gate can read (agent-org#1426).
 */
export type Waits = { prOf: (ref: Ref) => { pr: string; closes: number[] } | null; blockersOf: (row: number, tracker?: string) => number[]; closingPrOf: (row: number, holder: string, tracker?: string) => PullRequestState | null };

/** `waits` is absent on a resolver written without the edges (a test's table), which finds no deadlock. */
export type Resolver = ((ref: Ref) => Held | null) & { waits?: Waits };

/** `repo` is the repository whose tracker the row is in: absent for the home tracker's rows, and set for a keyed tracker's, whose reasons number ITS rows. */
export type Shelved = { number: number; reason: string; repo?: string };

/** The resolver's input: the rows and pull requests it reads, the trackers that keep them, and how a session and its closes are read. */
export type ResolverGiven = { rows: { number: number; blockedBy?: unknown }[]; prs: { number: number; repo?: string; reviewDecision?: string | null }[]; trackers?: Record<string, { number: number; blockedBy?: unknown }[]>; sessionOf: (item: any) => string | null; closesOf: (pr: any) => number[] };

/** A row a pull request closes, read for the holder that owns it, in the tracker the row lives in. */
export type ClosingRowInput = { row: number; holder: string; tracker?: string };
