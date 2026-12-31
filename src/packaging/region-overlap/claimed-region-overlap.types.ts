import type { reportB4 } from "../../row-claim/command/claim-status-report/b4-report.ts";

/** The `claimed` reader `reportB4` takes: the rows already claimed, or `null` when they could not be read. */
export type ClaimedReader = NonNullable<NonNullable<Parameters<typeof reportB4>[1]>["claimed"]>;

/** The page state of a fake connection read: whether a further page exists. */
export type ConnectionPage = { hasNextPage?: boolean; };

/** The asking row of a fake code host: its number and the entries its Region declares. */
export type AskingRowFixture = { number: number; region: string[]; };

/** The fixture of `ghFor`: the asking row, the rows already claimed, the open pull requests, and whether the claimed read is refused. */
export type GhForFixture = { own: AskingRowFixture; claimedRows: ClaimedRowFixture[]; prs?: PullFixture[]; claimedRefused?: boolean; };

/** An already claimed row, in the `gh issue list --json` shape. */
export type ClaimedRowFixture = { number: number; labels: LabelName[]; body: string; blockedBy: BlockingConnection };

/** The rows a row is blocked by, as `gh` nests them. */
export type BlockingConnection = { nodes: BlockingNumber[] };

/** An open pull request of the second repository. */
export type PullFixture = { number: number; body: string; headRefName: string; files: PullFile[] };

/** A label of a fake row, by its name. */
export type LabelName = { name: string; };

/** A row a fake row is blocked by, by its number. */
export type BlockingNumber = { number: number; };

/** A file of a fake pull request, by its path. */
export type PullFile = { path: string; };
