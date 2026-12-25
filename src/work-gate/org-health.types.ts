import type { createFakeCodeHost } from "../plugins/fakes/code-host.ts";
import type { readAgents } from "../agents/herdr-agents.ts";
import type { readBoardGh } from "./org-health/board-truth-step.ts";
import type { RunCommand, LogLine } from "../org-health/index.types.ts";
import type { ReleaseRuns } from "../org-health/release-run-readings.types.ts";

/** The open rows and pull requests a ruling tick is read over, and the clock it runs at. */
export type RulingReads = { prsRead: any[] | null; openRowsRead: any[] | null; now: number; };

/** The seams of `rulingOrdersNow`: the rulings folder, the command runner and the log, each defaulted. */
export type RulingSeams = { stateDir?: string; run?: RunCommand; log?: LogLine; };

/** The reads `orgHealthTogether` makes together with the first wave: the repository, its open rows, the claimed rows' comments, the clock, and the hooks the reads report to. */
export type TogetherSeams = { repo: string; openRowsRead: any[] | null | undefined; claimedComments?: any[] | null; now: number; onReleaseRuns?: (runs: ReleaseRuns | null) => void; onBoardTruthOffers?: (count: number | null) => void; };

/** What the first wave of reads is made with: the together seams, the open rows (`null` when refused) and herdr's listing. */
export type FirstWaveSeams = { gh: TogetherSeams; openRowsRead: Parameters<typeof readBoardGh>[0]["openRowsRead"] | null; herdr: ReturnType<typeof readAgents> | null; };

/** A fixture row of the board-truth tests: its state, its comments with their authors, and the label events it carries. */
export type Fixture = { state?: string; comments: { body: string; createdAt: string; login?: string }[]; labelEvents?: { label: string; createdAt: string; actor: string }[] };

/** The state of an issue as the code host lists it. */
export type IssueState = { state: string };

/** The rows of the fake code host a board-truth test seeds. */
export type CodeWorld = ReturnType<typeof createFakeCodeHost>["rowsWorld"];
