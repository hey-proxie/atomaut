import type { AfterMergeLine } from "../board-view/view-types-and-filters.ts";
import type { CheckRecord, CheckResult, ChecksFile, Runner } from "./check-record.types.ts";
import type { ObserveSpec } from "./observe/watch-model.types.ts";

/** A run as the seeding reads it: its ticket, when it finished, and the After-merge lines the board listed for it. */
/** A run as the seeding reads it: its ticket, when it finished, and the After-merge lines the board listed for it. */
export type ListedRun = Readonly<{ ticket: Readonly<{ key: string; url?: string }>; finishedAt?: number; afterMerge?: readonly AfterMergeLine[] }>;

/** One After-merge line as a plan's `## After-merge checks` section names it (`plan-section.ts`): the line quoted, who runs it, the escalation item of a person's, what the board watches for, and what would close it. */
/** One After-merge line as a plan's `## After-merge checks` section names it (`plan-section.ts`): the line quoted, who runs it, the escalation item of a person's, what the board watches for, and what would close it. */
export type PlannedCheck = Readonly<{ line: string; runner: Runner; escalation?: string; observe?: ObserveSpec; evidence: string; window?: number; ticket?: string; reads?: string }>;

/** A close a runner asks for: the result, its one line of evidence (or the reason, when superseded), and who closes it. */
/** A close a runner asks for: the result, its one line of evidence (or the reason, when superseded), and who closes it. */
export type CloseRequest = Readonly<{ result: CheckResult; evidence: string; by: Exclude<Runner, "ticket">; who?: string }>;

/** What a close or a follow-up comes to: the file with the check changed, or a refusal with the HTTP status it is answered with. */
/** What a close or a follow-up comes to: the file with the check changed, or a refusal with the HTTP status it is answered with. */
export type Transition = Readonly<{ ok: true; file: ChecksFile; check: CheckRecord }> | Readonly<{ ok: false; status: 400 | 404 | 409; error: string }>;

/** What stands against "no open check names the chairman's session or no owner, and every open org check is at most 3 days old or inside its week-long window" (A11-302): the ids of the open checks still on the retired runner, and of those past three days and outside their window. */
/** What stands against "no open check names the chairman's session or no owner, and every open org check is at most 3 days old or inside its week-long window" (A11-302): the ids of the open checks still on the retired runner, and of those past three days and outside their window. */
export type CheckAudit = Readonly<{ ok: boolean; unmigrated: readonly string[]; stale: readonly string[] }>;

/** The `now` and the checks planned for each ticket that a seeding is read with. */
export type Seeding = { now: number; planned?: ReadonlyMap<string, readonly PlannedCheck[]> };

/** The `now` and the checks planned for each ticket, as a seeded record is made with. */
export type PlannedSeeding = { now: number; planned: ReadonlyMap<string, readonly PlannedCheck[]> };

/** The close a check is made with: the runner's request, and the time of the close. */
export type CloseOptions = { request: CloseRequest; now: number };

/** How many org checks are open, and how many of them the pool bar counts as stale. */
export type OrgCounts = Readonly<{ open: number; stale: number }>;

/** How a test closes a check: its result, and when it closed. */
export type ClosedHow = { result?: CheckResult; at?: number };

/** Why a check's runs gave no result, in one line, and the time the board closes it. */
export type Unanswered = Readonly<{ evidence: string; now: number }>;
