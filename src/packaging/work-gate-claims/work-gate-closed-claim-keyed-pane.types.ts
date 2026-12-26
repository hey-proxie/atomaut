/** A seat the workspace list gives, with its status. */
export type Agent = { label: string; status: string };

/** The project file's declaration, as the test reads and extends it: its trackers. */
export type DeclaredProject = { tracker: { key: string; repo: string; board: { owner: string; number: number } }[] };

/** One row of a tracker's world: `state` decides whether it comes back as a closed claim, and its labels and comments carry `session`. `repo` is the tracker it is of (absent: the home one). */
export type IssueRow = { number: number; state: "OPEN" | "CLOSED"; session: string; repo?: string; };

/** The fields `issueRow` takes, with the state typed as the row's own. */
export type IssueRowInput = { number: number; state: IssueRow["state"]; session: string; repo?: string };

/** What the closed-claim read asked of the code host: the tracker it was aimed at (`undefined`: the home one) and the row numbers. */
export type Asked = { aim: string | undefined; numbers: number[] };

/** The reads the fake code host refuses, and whether it must not be asked at all. */
export type TrackersOptions = { refuse?: (string | undefined)[]; unasked?: boolean };

/** The options of `ordersOf`: where each line the gate writes is said, and the reads the fake code host refuses or is kept from. */
export type OrdersOptions = TrackersOptions & { log?: (line: string) => void };

/** A release order for a closed claim, as the stall pass hands it on. */
export type ClosedClaimOrder = { session: string; subject: string; causeKey: string; release?: { row: number; tracker?: string; session: string; why: string; interrupt?: boolean;
  branch: string | null; worktree: string | null } };

/** What the stall pass returns for the closed claims: its orders. */
export type ClaimStallsResult = { claimStalls: ClosedClaimOrder[] };

/** The next comment id the fake code host hands out. */
export type NextId = () => number;
