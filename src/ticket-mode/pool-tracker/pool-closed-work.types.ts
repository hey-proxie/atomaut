import type { CodeHost } from "../../plugins/contracts/code-host.types.ts";
import type { ClosedWork } from "../../plugins/contracts/code-host/pull-reads.types.ts";
import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import type { PullState } from "../../plugins/contracts/tracker-records.types.ts";
import type { Offering } from "../../plugins/has-features.types.ts";
import type { ClosedWorkRecord } from "../brief-text/closed-work.types.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";

/** A pull request a run holds that has no posted record yet, with its ticket's key and the record it has, if any. */
export type Held = Readonly<{ key: string; url: string; record: ClosedWorkRecord | null; known: PullState | undefined }>;

/** A held pull request whose work is on record, so only its comment is owed. */
export type RecordedPull = Held & Readonly<{ record: ClosedWorkRecord }>;

/** A pool whose code host reads what a closed pull request held. */
export type ClosedWorkContext = PoolContext & Readonly<{ codeHost: Offering<CodeHost, "readClosedWork"> }>;

/** A pool whose tracker can post a comment. */
export type CommentingContext = PoolContext & Readonly<{ source: Offering<TicketSource, "comment"> }>;

/** The two files of a closed pull request in its ticket's folder: the `.json` record and the `.md` text. */
export type ClosedFiles = { json: string; md: string };

/** The code host's answer about a closed pull request: its work, or null, with the reason it gave when it threw. */
export type CodeHostAnswer = { work: ClosedWork | null; why: string };


/** The overrides a test gives the fake world of the closed-work tests: the ticket source fields that replace the fake ones. */
export type WorldOverrides = { over?: Partial<TicketSource> };
