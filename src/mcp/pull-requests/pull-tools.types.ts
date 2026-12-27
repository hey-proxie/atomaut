import type { CheckFailure } from "../../ticket-mode/check-failures/read-failures.types.ts";
import type { PullRecord } from "../../plugins/contracts/code-host-pull-record.types.ts";
import type { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import type { createFakeTracker } from "../../plugins/fakes/tracker.ts";
import type { Unreadable } from "../../lib/unreadable.types.ts";
import type { QueueRun } from "../../ticket-mode/pull-routes/queue-run.types.ts";
import type { RecordHold } from "../../ticket-mode/pull-routes/pull-route.types.ts";
import type { BoardClient } from "../board/board-client.types.ts";
import type { Call } from "../board/fake-board.test.support.types.ts";

/** What the pull request tools need: the board. */
export type PullToolDependencies = Readonly<{ board: BoardClient }>;

/** What the close route answers that the tool reads. */
export type ClosedPull = Readonly<{ url: string; key: string; heading: string; branch: string; commits: number; files: number; filesComplete: boolean; successor?: string }>;

/** A pull request's record as the board answers it: `reviewGate` is what `review` would judge its checks as (HEY-329), absent when the board could not say; `failures` is there when asked for, and `queueRun` when a removal was for a failed check, unreadable when its run could not be read. */
export type BoardPullRecord = PullRecord & Readonly<{ reviewGate?: string; waitsForRunner?: string; paperworkHold?: RecordHold; failures?: readonly CheckFailure[]; queueRun?: QueueRun | Unreadable }>;

/** What the board answers to a review start: the sentence it says. */
export type ReviewAnswer = Readonly<{ said: string }>;

/** What a call of a pull request tool answers in a test: the text, whether it is a refusal, and the board's calls. */
export type PullCallResult = Readonly<{ text: string; isError?: boolean; calls: Call[] }>;

/** A pull request's record as `pr` gives it in detail: with the lists it dropped, and how many. */
export type DetailRecord = PullRecord & { omitted?: Record<string, { dropped: number }> };

/** The `failures` of a detailed `pr` answer. */
export type FailuresDetail = { failures: unknown };

/** Whether the paperwork's description was edited since the hold began, as a test gives it. */
export type EditedFlag = Readonly<{ edited: boolean }>;

/** The tracker and the code host a read-then-close test writes to and reads from. */
export type CloseWorld = Readonly<{ tracker: ReturnType<typeof createFakeTracker>; host: ReturnType<typeof createFakeCodeHost> }>;

/** The `pr` answer as JSON with `detail: true`: its changed files, its checks, and what it left out. */
export type PullDetailAnswer = { files: unknown[]; checks: unknown[]; omitted: Record<string, unknown> };
