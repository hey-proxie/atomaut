import type { reportB4 } from "../../row-claim-program.ts";

/** The `claimed` reader `reportB4` takes: the rows already claimed, or `null` when they could not be read. */
export type ClaimedReader = NonNullable<NonNullable<Parameters<typeof reportB4>[1]>["claimed"]>;

/** The page state of a fake connection read: whether a further page exists. */
export type ConnectionPage = { hasNextPage?: boolean; };

/** The asking row of a fake code host: its number and the entries its Region declares. */
export type AskingRowFixture = { number: number; region: string[]; };

/** The fixture of `ghFor`: the asking row, the rows already claimed, the open pull requests, and whether the claimed read is refused. */
export type GhForFixture = { own: AskingRowFixture; claimedRows: any[]; prs?: any[]; claimedRefused?: boolean; };

/** A label of a fake row, by its name. */
export type LabelName = { name: string; };

/** A row a fake row is blocked by, by its number. */
export type BlockingNumber = { number: number; };

/** A file of a fake pull request, by its path. */
export type PullFile = { path: string; };
