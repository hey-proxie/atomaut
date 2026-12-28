import type { Gh } from "../worker-state/index.types.ts";
import type { loadSeamModules } from "./worker-stop-hook.ts";

/** What Claude Code writes to a `Stop` hook's stdin; only the fields read here are typed. */
export type HookPayload = { stop_hook_active?: boolean };

/** A tracker as `project.json` declares it: the key a worker's name carries and the repository its rows live in. */
export type TrackerRef = { key: string; repo: string };

/** A pull request as `gh pr list --json number,state,headRefName,title,labels,body` prints it, with the `repo` it was listed from (the live read sets it). */
export type StopPr = { number?: number; state?: string; headRefName?: string; title?: string; labels?: (string | { name?: string })[]; body?: string; repo?: string };

/** The ownership question, as `pr-ownership.ts`'s `ownsPr` asks it; a seam so the pure half needs no project declaration. */
export type OwnsPr = (claim: { row: number; branch: null; session: string; trackerRepo: string; soleHolder: true }, pr: StopPr) => boolean;

/** Everything the hook reads from outside itself. `prs` THROWS when the board could not be read, which is not "no pull requests". `regionRepos` is the code repositories the row's `## Region` names, and THROWS when the row or its Region cannot be read. `gh` is what the bound writes the declaration through, and the two prefixes are the project's labels (`project-vocabulary.ts`), passed in so the pure half does not load the project. */
export type Seams = { session: string | null; trackers: readonly TrackerRef[]; stateDir: string; now: number; prs: (repository: string) => StopPr[]; regionRepos: (claim: { row: number; repo: string }) => string[]; owns: OwnsPr; gh: Gh; answerPrefix: string; sessionPrefix: string };

/** What the hook decides: the exit code, and the lines it says on stderr. */
export type HookResult = { code: 0 | 2; say: string[] };

/** The refusal count the hook keeps for a worker: the row it counts for, and how many refusals it has had. */
export type Count = { row: string; refusals: number };

/** What the hook is asked with: its payload, arguments, environment, and the seams to ask. */
export type StopAsk = { payload: HookPayload; argv: string[]; env: NodeJS.ProcessEnv; seams: SeamsSource };

/** The payload of a hook whose JSON is an object: the one field read, as a boolean. */
export type PayloadAccepted = { payload: HookPayload };

/** The payload of a hook that could not be read: why. */
export type PayloadUnreadable = { unreadable: string };

/** The result of reading the hook's payload. */
export type PayloadReading = PayloadAccepted | PayloadUnreadable;

/** The seams the hook is asked for, given its command-line arguments and environment. */
export type SeamsSource = (argv: string[], environment: NodeJS.ProcessEnv) => Promise<Seams>;

/** The options of {@link main}: the environment and the seams to run with. */
export type MainOptions = { argv?: string[]; env?: NodeJS.ProcessEnv; seams?: SeamsSource; };

/** The predicate that says a pull request is the row's deliverable. */
export type PrPredicate = (pr: StopPr) => boolean;

/** A row a worker holds: its tracker key, its number, and the repository its tracker lives in. */
export type ClaimedRow = { key: string; row: number; repo: string };

/** The repository and number of a row a claim names, as the Region scan reads it. */
export type RegionClaim = { repo: string; row: number };

/** The result of scanning the other repositories for a pull request the row owns. */
export type ScanResult = { owned: boolean; unread: string[] };

/** The count file as read, when its text could be read. */
export type CountFileText = { text: string };

/** The count file as read, when it is absent or cannot be read: its refusals, or `null` for unreadable. */
export type CountFileRefusals = { refusals: number | null };

/** The count file as read: its text, or its refusals when the file did not give text. */
export type CountFile = CountFileText | CountFileRefusals;

/** The Region's loaded seam modules, as {@link loadSeamModules} returns them. */
export type SeamModules = Awaited<ReturnType<typeof loadSeamModules>>;

/** The code the live project declaration gives each repository. */
export type ProjectCode = ReturnType<SeamModules["homeProjectDeclaration"]>["code"];

/** What the refusal bound settles on: the stopped session `session`, the state directory `stateDir`, the row's claim `claim`, the host's answers `seams`, the count file `countPath` and the row's count word `row`. */
export type RefusalStopBound = Readonly<{ session: string; stateDir: string; claim: ClaimedRow; seams: Seams; countPath: string; row: string; }>;

/** A comment as the row carries it: the fake numbers it, and its address is the one the fake renders. */
export type RowCommentSeed = { id: string; url: string; createdAt: string; body: string };

/** The operation the fake code host runs: it takes a request and answers. */
export type OperationHandler = (request: unknown) => unknown;

/** The pull requests a test seam overrides, when the repository lists them. */
export type PrsOverride = { prs?: StopPr[] };

/** A `BLOCKED` comment the worker left on the row: when it was made and the reason it gave. */
export type BlockedCommentSeed = { createdAt: number; reason: string };

/** The count of refusals a count file holds, as the test reads it back. */
export type WrittenCount = { refusals: number };
