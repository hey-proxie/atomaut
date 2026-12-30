// @ts-check
/**
 * `atomaut mcp`'s budget (HEY-143): what the host has free now and who holds it, from `GET /api/budget`.
 *
 * FOR THE PERSON'S SESSION. The hook refuses every tool of this server to a run, so a worker asks `atomaut budget`, which speaks to the jobserver's socket.
 */
import type { BudgetView, LeaseRead } from "../../ticket-mode/board-routes/budget-route.types.ts";
import { useWords } from "../../ticket-mode/jobserver/booking/lease-memory.ts";
import { gigabytes } from "../../ticket-mode/jobserver/budget.ts";
import { holderWords } from "../../ticket-mode/jobserver/resizing/elastic.ts";
import { waitingLine } from "../../ticket-mode/jobserver/waiting/waiting.ts";
import { actionTool } from "../action-tools/action-tool.ts";
import { detailText, fitLines } from "../cap.ts";
import type { Tool, ToolAnswer } from "../protocol.types.ts";
import { READ_ONLY } from "../read-tools/read-tool.ts";
import { DETAIL_SCHEMA, isDetailWanted, objectSchema } from "../tool-arguments.ts";
import type { Arguments } from "../tool-arguments.types.ts";
import type { BudgetDependencies } from "./budget-tool.types.ts";

/**
 * The budget tool, over the board of `dependencies`.
 * @param dependencies the board the tool reads
 */
export function budgetTools(dependencies: BudgetDependencies): Tool[] {
  const description = "How many parallel jobs and how much memory the host has free now (the jobserver's budget), whether it is calm, busy or under pressure and why, the leases that hold the rest, and the asks that wait for one. "
    + "detail: true answers the full record as JSON.";
  return [actionTool({ name: "budget", title: "Host budget", annotations: READ_ONLY, inputSchema: objectSchema({ detail: DETAIL_SCHEMA }), description }, (toolArguments) => budget(dependencies, toolArguments))];
}

/**
 * `budget(detail?)`, from `toolArguments`: the budget of the board of `dependencies` as it is now.
 * @param dependencies the board the tool reads
 * @param toolArguments the tool arguments: detail
 */
async function budget(dependencies: BudgetDependencies, toolArguments: Arguments): Promise<ToolAnswer> {
  const view = (await dependencies.board.read("/api/budget")) as BudgetView;
  return { text: isDetailWanted(toolArguments) ? detailText(view) : conciseBudget(view) };
}

/** The concise answer of `view`: the budget, why, each lease, and each ask that waits. PURE. */
export function conciseBudget(view: BudgetView): string {
  const { budget: now, leases, waiting = [] } = view;
  const head = `jobs=${now.jobs} memory=${gigabytes(now.memoryBytes)} state=${now.state ?? "unread"}; ${liveRunWords(view)}\n${now.reason}`;
  const lines = [...(leases.length === 0 ? ["no leases"] : leases.map(leaseLine)), ...waiting.map(waitingLine)];
  return fitLines(head, lines);
}

/** The live `runs` of a view and the cores they hold together (`runCores`), which an older board does not say. PURE. */
function liveRunWords({ runs, runCores }: BudgetView): string {
  const live = `${runs} live run${runs === 1 ? "" : "s"}`;
  const isUnsaid = runCores === undefined || runs + runCores === 0;
  if (isUnsaid) return live;
  return `${live} hold${runs === 1 ? "s" : ""} ${runCores} core${runCores === 1 ? "" : "s"}`;
}

/** One `lease`: the `name` it is for, the `unit` or `service` that holds it, its `jobs`, the `memoryBytes` it booked and the `usedBytes` its scope and process tree hold, and, for one that holds too little, its age (`heldMinutes`) and what it could hold (`couldHold`). PURE. */
const leaseLine = (lease: LeaseRead): string => {
  const { name, jobs, memoryBytes, usedBytes, heldMinutes, couldHold } = lease;
  const line = `${name} (${holderWords(lease)}): ${jobs} job${jobs === 1 ? "" : "s"}, ${gigabytes(memoryBytes)} booked, ${useWords(usedBytes)}`;
  return couldHold === undefined ? line : `${line}; held ${heldMinutes} min, could hold ${couldHold}`;
};
