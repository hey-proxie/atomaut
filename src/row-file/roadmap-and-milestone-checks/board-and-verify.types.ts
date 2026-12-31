import type { rows } from "../../plugins/rows.ts";
import type { fetchLabels as fetchIssueLabels } from "../../row-claim/claim-writes/claim-release-and-decline/row-read.ts";
import type { Tracker } from "../issue-body-and-region-checks.types.ts";
import type { defaultRun } from "../issue-body-and-region-checks/command-run.ts";
import type { fetchIssueBoardStatus } from "../title-kind-and-label-refusals/filing-read-back.ts";
import type { ensureLabelsOn, moveTrackerStatus } from "./board-writes.ts";

/** The row a boarding is asked for: its number, URL, boarding, session, lanes and milestone, and the tracker it lives in. */
export type BoardingFiling = {
  issueNumber: number; url: string; boarding: { label: string; status: string; };
  session: string | null; laneLabels: string[]; milestone: string | null;
  releaseLabel: string | null; kindLabel: string | null; lead?: string; tracker?: Tracker;
};

/** The `gh` calls and writes a boarding makes, each one injectable. */
export type BoardingSteps = {
  run: typeof defaultRun; fetchBoardStatus: typeof fetchIssueBoardStatus;
  fetchLabels: typeof fetchIssueLabels; moveStatus: typeof moveTrackerStatus;
  ensureLabels: typeof ensureLabelsOn;
};

/** The outcome of a boarding: confirmed, or the refusal naming what is missing. */
export type BoardResult = { ok: true; } | { ok: false; message: string; };

/** The row being boarded. `allLabels` is derived before the first step that can fail, so every refusal can name the labels it skipped. */
export type BoardedRow = Required<BoardingFiling> & { allLabels: string[]; asked: ReturnType<ReturnType<typeof rows>["argumentsRunOf"]> };

/** The facts the item-add rung's refusal is written from. */
export type BoardAddFacts = {
  url: string; boarding: { status: string; label: string; }; tracker: Tracker;
  allLabels: string[]; repairLabels: string; lead: string;
};
