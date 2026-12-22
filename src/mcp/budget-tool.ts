// @ts-check
/**
 * `atomaut mcp`'s budget (HEY-143): what the host has free now and who holds it, from `GET /api/budget`.
 *
 * FOR THE PERSON'S SESSION. The hook refuses every tool of this server to a run, so a worker asks `atomaut budget`, which speaks to the jobserver's socket.
 */
import type { BudgetView, LeaseRead } from "../ticket-mode/budget-route.ts";
import { gigabytes } from "../ticket-mode/jobserver/budget.ts";
import { holderWords } from "../ticket-mode/jobserver/elastic.ts";
import { actionTool } from "./action-tools.ts";
import { type Args, DETAIL_SCHEMA, objectSchema, wantsDetail } from "./args.ts";
import type { BoardClient } from "./board-client.ts";
import { detailText, fitLines } from "./cap.ts";
import type { Tool, ToolAnswer } from "./protocol.ts";
import { READ_ONLY } from "./read-tools.ts";

/** What `budget` needs: the board. */
export type BudgetDeps = Readonly<{ board: BoardClient }>;

/** The budget tool, over the board of `deps`. */
export function budgetTools(deps: BudgetDeps): Tool[] {
  const description = "How many parallel jobs and how much memory the host has free now (the jobserver's budget), whether it is calm, busy or under pressure and why, and the leases that hold the rest. "
    + "detail: true answers the full record as JSON.";
  return [actionTool({ name: "budget", title: "Host budget", annotations: READ_ONLY, inputSchema: objectSchema({ detail: DETAIL_SCHEMA }), description }, (args) => budget(deps, args))];
}

/** `budget(detail?)`, from `args`: the budget of the board of `deps` as it is now. */
async function budget(deps: BudgetDeps, args: Args): Promise<ToolAnswer> {
  const view = (await deps.board.read("/api/budget")) as BudgetView;
  return { text: wantsDetail(args) ? detailText(view) : conciseBudget(view) };
}

/** The concise answer of `view`: the budget, why, and each lease. PURE. */
export function conciseBudget(view: BudgetView): string {
  const { budget: now, runs, leases } = view;
  const head = `jobs=${now.jobs} memory=${gigabytes(now.memoryBytes)} state=${now.state ?? "unread"}; ${runs} live run${runs === 1 ? "" : "s"}\n${now.reason}`;
  return leases.length === 0 ? `${head}\nno leases` : fitLines(head, leases.map(leaseLine));
}

/** One lease: the `name` it is for, the `unit` or `service` that holds it, its `jobs` and `memoryBytes`, and, for one that holds too little, its age (`heldMinutes`) and what it could hold (`couldHold`). PURE. */
const leaseLine = ({ name, unit, service, jobs, memoryBytes, heldMinutes, couldHold }: LeaseRead): string => {
  const line = `${name} (${holderWords({ unit, ...(service === undefined ? {} : { service }) })}): ${jobs} job${jobs === 1 ? "" : "s"}, ${gigabytes(memoryBytes)}`;
  return couldHold === undefined ? line : `${line}; held ${heldMinutes} min, could hold ${couldHold}`;
};
