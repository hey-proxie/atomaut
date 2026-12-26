/** Runs one `gh` command from its arguments, and gives its stdout back. */
export type Run = (commandArguments: string[]) => string;
/** One red Actions check of an open pull request, as the rollup carries it. */
export type RedCheck = { name: string; detailsUrl: string; completedAt?: string };
/** An open pull request with red checks: `ref` is the order's own subject (`pr-7`, `pr-agent-org#7`), `repo` is `owner/name`. */
export type RedPr = { ref: string; repo: string; number: number; checks: RedCheck[]; headBehind?: boolean };
/** `file` is the source file the failure names (`null` when the log names none): it decides whether a match is outside the PR's diff, so it is part of the key unless the step is setup. */
export type FailureSignature = { check: string; step: string; line: string; file: string | null };
/** `prs` are the orders' subjects; `noted` the same pull requests as `owner/name#n`, which is how an incident row names them. */
export type SharedGroup = { key: string; signature: FailureSignature; prs: string[]; noted: string[] };
/** An order held back for a shared failure, until its incident row says otherwise. */
export type HeldOrder = { subject: string; session: string; key: string };
/** An order let out of the hold, with the reason its incident row gave and the failing job's own line. */
export type ReleasedOrder = { subject: string; session: string; key: string; why: "closed" | "unrecorded"; line: string };
/**
 * What the rows say about a group: hold it (no row yet, or an open row), or release it because its row was closed or could not be filed (a hold with no row behind it is
 * exactly the hold #5098 forbids).
 */
export type Standing = { hold: true } | { hold: false; why: ReleasedOrder["why"]; row?: number };
/** The standing of a group that is released. */
export type ReleasedStanding = Extract<Standing, { hold: false }>;
/** What the hold reads from an order: its cause, subject, session, discriminator and prompt. */
export type OrderLike = { cause?: string; subject?: string; session?: string; discriminator?: string; prompt?: string };
/** The keyed failures of the tick, and the pull requests whose checks could not be read. */
export type KeyedCauses = { keyed: Map<string, { signature: FailureSignature; prs: Set<string> }>; unshared: Set<string> };
/** The state the hold carries through one tick. */
export type HoldState = { groupOf: Map<string, SharedGroup>; standingFor: (group: SharedGroup) => Standing; held: HeldOrder[]; freed: ReleasedOrder[] };
/** The inputs of {@link holdSharedFailures}: the red pull requests, the gh reader, the refused ones and the standing of each group. */
export type SharedHoldOptions = { prs: readonly RedPr[]; run: Run; refused?: readonly string[]; standing?: StandingOf };
/** What {@link holdSharedFailures} gives back: the orders that go out, the held and released ones, and the groups. */
export type SharedHoldResult<Order> = { orders: Order[]; held: HeldOrder[]; released: ReleasedOrder[]; groups: SharedGroup[] };
/** The inputs of the grouping of one tick: the red pull requests, the gh reader and the refused ones. */
export type GroupsOfOrdersInput = { prs: readonly RedPr[]; run: Run; refused: readonly string[] };
/** The groups of one tick, and the group each pull request belongs to. */
export type OrderGroups = { groups: SharedGroup[]; groupOf: Map<string, SharedGroup> };
/** Reads the failure signature of one red check, or gives `null`. */
export type SignatureReader = (check: RedCheck) => FailureSignature | null;
/** The files a pull request changes, or `null` when unknown. */
export type ChangedFilesOf = (pr: RedPr) => readonly string[] | null;
/** The files a pull request changes, found by its ref, or `null` when unknown. */
export type ChangedFilesAt = (ref: string) => readonly string[] | null;
/** A group before its refused pull requests are taken out: its key, signature and the refs whose failure is outside their diff. */
export type SharedCandidate = { key: string; signature: FailureSignature; refs: string[] };
/** What the incident rows say about a group. */
export type StandingOf = (group: SharedGroup) => Standing;
/** The repository and job id of a check's job. */
export type JobRef = { repo: string; jobId: string };
