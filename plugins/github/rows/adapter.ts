// @ts-check

import type { GithubAdapterOptions, GithubTicketAdapter, RowsHelpers } from "../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";
import type { Decision, StateChange } from "../../../src/ticket-port/port.types.ts";
import type { Repository, Vocab } from "./adapter.types.ts";
import { addBlockerOf, postDecisionOf } from "./adapter/decision-and-blocker.ts";
import { readOpenItemsOf } from "./adapter/open-items.ts";
import { wasStateChanged } from "./adapter/state-change.ts";
import { stateTables } from "./adapter/states.ts";
import { subscriptions } from "./adapter/subscriptions.ts";
import { readItemOf } from "./adapter/ticket-item.ts";

/**
 * The adapter. `TicketPort` is the four operations ADR 0046 rules; `OpenItemsReader` is the bulk read `port.ts` explains and keeps apart.
 * It never spawns anything itself: `run` is handed in, with its timeout and call census, so a read made here is counted and bounded like the read it replaced.
 * Core's vocabulary arrives as `helpers`, which are asked when an adapter is built and never when the module loads, because a plugin imports core's types only.
 * @param options the `gh` seam (`run`), the scope (`owner/name`), and optionally the chairman logins and the Status write
 * @param helpers what core owns of row mode: the project's labels, board, waits and pool
 */
export function githubTicketAdapter(options: GithubAdapterOptions, helpers: RowsHelpers): GithubTicketAdapter {
  const repository = repositoryOf(options, helpers);
  return {
    readItem: (target) => readItemOf(repository, target),
    postDecision: (target, decision: Decision) => postDecisionOf(repository.run, target, decision),
    changeState: (target, change: StateChange) => wasStateChanged(repository, target, change),
    addBlocker: (target, blocker) => addBlockerOf(repository.run, target, blocker),
    readOpenItems: ({ onBudget } = {}) => readOpenItemsOf(repository, onBudget),
    ...subscriptions(),
  };
}

function repositoryOf(options: GithubAdapterOptions, helpers: RowsHelpers): Repository {
  const { run, scope, chairmanLogins = [] } = options;
  const [owner, name] = scope.split("/", 2);
  const vocab: Vocab = { labels: helpers.labels, tables: stateTables(helpers.labels), board: helpers.board, waits: helpers.waits, pool: helpers.pool };
  const moveStatus = options.moveStatus ?? statusMoverOf(run, scope, helpers);
  return { run, scope, owner, name, chairmanLogins, moveStatus, vocab };
}

function statusMoverOf(run: Repository["run"], scope: string, helpers: RowsHelpers): Repository["moveStatus"] {
  return (id: number, statusName: string) => {
    run(["project", "item-edit", String(helpers.board.number), "--owner", helpers.board.owner,
      "--url", `https://github.com/${scope}/issues/${id}`, "--field", "Status", "--value", statusName]);
  };
}

export type { GithubAdapterOptions, GithubTicketAdapter } from "../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";
