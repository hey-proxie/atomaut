import type { scopeTick } from "../../work-gate/tick/tick-decisions-and-flags.ts";

/** A declared code repository: its key (empty for the primary repository) and its name. */
export type Code = { key: string, repo: string };

/** Each declared repository's open pull requests (number and the files each changes), or an `Error` where its list cannot be read. */
export type PrsByRepository = Record<string, { number: number; files: string[] }[] | Error>;

/** The per-tick reads the tests stub: deliberately partial, since the real reads return more fields. */
export type Readings = NonNullable<NonNullable<Parameters<typeof scopeTick>[1]>["readings"]>;

/** A gate order as these tests read it: its cause and the row or pull request it concerns. */
export type Order = { cause: string, discriminator: string };

/** A row or pull request known by its number. */
export type NumberedRow = { number: number };

/** A Ready row known by its number and its body. */
export type BodiedRow = { number: number; body: string };

/** A pull request known by its number and the files it changes. */
export type PullRequestFiles = { number: number; files: string[] };

/** A call the fake world recorded: the arguments it was run with and the repository it was aimed at. */
export type WorldCall = { args: string[]; repo: string | undefined };

/** The arguments `assertOverlapShelved` takes: the primary's tick, the row, the repository it overlaps and that repository's position. */
export type OverlapShelvedArguments = { tick: ReturnType<typeof scopeTick>; row: NumberedRow; code: Code; index: number };

/** The arguments `assertUnreadableRepositoryFailsOpen` takes: the Ready rows, every repository's pull requests and the unreadable repository. */
export type UnreadableRepositoryArguments = { rows: BodiedRow[]; prs: PrsByRepository; code: Code; index: number };

/** The arguments `assertIntactRowsShelved` takes: the primary's tick, the Ready rows and the unreadable repository. */
export type IntactRowsArguments = { tick: ReturnType<typeof scopeTick>; rows: NumberedRow[]; code: Code };
