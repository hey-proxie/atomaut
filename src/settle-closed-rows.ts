#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: settle every CLOSED row the board still shows at a live Status -- keyed on the board, never on a PR
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { refuseUnknownFlags } from "./lib/cli-flags.ts";
import { settleBoardRows, settleClosedStatus, boardReadRefusal, shortReadRefusal, floorReadRefusal } from "./settle-closed-status.ts";
import type { SettleOutcome } from "./settle-closed-status.types.ts";
import type { ClosedRowWalk } from "./settle-closed-rows.types.ts";
import { rows } from "./plugins/rows.ts";
import { REPO } from "./project/project-identity.ts";
import { fetchBoardItems, PROJECT_NUMBER } from "./board/board-snapshot.ts";
import type { BoardItem } from "./board/board-snapshot.types.ts";
import { closeRowsExit, EXIT, LIVE_SETTLE_DEPS } from "./close-rows-for-merged-pr.ts";

export const LOG_PREFIX = "SETTLE-BOARD";

/**
 * This bounds how many pages one run walks, so a page that never stops advancing refuses instead of looping; it is not a cap on the population. When the walk reaches it, raise this number and never reintroduce a search, which GitHub caps at 1,000 results.
 */
const CLOSED_ROWS_MAX_PAGES = 50;

/**
 * It has no launch gate, since CI runs it from a plain clone and the gate refuses one; the snapshot it writes resolves from the git common dir, as every other board mutation does.
 * The token-carrying reads are imported here and injected into the pure decision module, so its Acceptance can run in the job with no token.
 * A board read the token cannot make (degraded) exits 0, since it must not turn trunk red for a ceiling it cannot lift.
 * The exit codes are the contract `close-rows-for-merged-pr.ts` defines, imported rather than restated.
 * `fetchReady` is replaced with an empty list, not removed, because the floor's population is the caller's choice, and `shortReadRefusal` checks the population this pass acts on.
 */
function main() {
  refuseUnknownFlags([], { entry: import.meta.url, command: "node packages/agent-org/src/settle-closed-rows.ts" });
  const items = readBoardItems();
  const boardedClosedRows = readBoardedClosedRows();
  refuseShortRead(items, boardedClosedRows);
  settleAndExit(items);
}

function readBoardItems(): BoardItem[] {
  try {
    return fetchBoardItems({ fetchReady: () => [] });
  } catch (error) {
    refuseBoardRead(error);
  }
}

function refuseBoardRead(cause: unknown): never {
  const { degraded, line } = boardReadRefusal(Error.isError(cause) ? cause.message : String(cause));
  console.error(line);
  process.exit(degraded ? EXIT.DONE : EXIT.CANNOT_ASK);
}

function readBoardedClosedRows(): number[] {
  try {
    return closedRowsOnProject();
  } catch (error) {
    refuseFloorRead(error);
  }
}

function refuseFloorRead(cause: unknown): never {
  const { line } = floorReadRefusal(Error.isError(cause) ? cause.message : String(cause));
  console.error(line);
  process.exit(EXIT.CANNOT_ASK);
}

function refuseShortRead(items: BoardItem[], boardedClosedRows: number[]) {
  const short = shortReadRefusal(items, boardedClosedRows);
  if (!short) {
    return;
  }

  console.error(`${LOG_PREFIX}: CANNOT ASK -- ${short}`);
  process.exit(EXIT.CANNOT_ASK);
}

function settleAndExit(items: BoardItem[]) {
  const { attempted, unsettled } = settleBoardRows(items, { settle: settleOne });
  const { code, lines } = closeRowsExit({ failed: [], unsettled }, LOG_PREFIX);
  for (const line of lines) console.error(line);
  console.log(`${LOG_PREFIX}: ${attempted.length - unsettled.length} of ${attempted.length} drifted row(s) `
    + `settled to Done.`);
  process.exit(code);
}

/**
 * The live settle for ONE row: the live mover, and the Status this pass ALREADY READ in place of a second
 * per-row read. `LIVE_SETTLE_DEPS.currentStatus` is `scopedStatus`, one `gh` request per row -- which is
 * exactly the read the board sweep above has already made for every row at once, so answering from it follows the rule to answer from data the caller already holds, never from a new read per row, and weakens nothing.
 * It never closes a row: it changes a Status and nothing else.
 * @param n the row to settle
 * @param heldStatus the Status the board sweep already read for this row, or null
 */
function settleOne(n: number, heldStatus: string | null): SettleOutcome {
  return settleClosedStatus(n, { ...LIVE_SETTLE_DEPS, currentStatus: () => heldStatus, prefix: LOG_PREFIX });
}

/**
 * The floor's independent population: every CLOSED row GitHub itself reports as an item on THIS Project,
 * walked page by page over `repository.issues(states: CLOSED)` -- narrowed to this Project PER ISSUE,
 * because that connection carries no `project:` search qualifier -- rather than by a client-side guess at
 * what `projectItems` means. `gh api graphql`, never `gh pr list`: this pass's population must not depend
 * on any PR existing, since reading a PR list is what makes a hand-closed row invisible.
 *
 * The code host's `closedRowPageOf` carries the query, the reasoning, the measurement and the per-page contract
 * (a page it cannot read to the end THROWS); this function is the walk over its pages, and it is the only thing
 * here that spends a token.
 *
 * The board read and this one fail differently, so they are separate, and one must stay loud.
 * It takes REPO and PROJECT_NUMBER from the modules that declare them, never a literal.
 */
export function closedRowsOnProject(): number[] {
  const [owner, name] = REPO.split("/", 2);
  let walk: ClosedRowWalk = { numbers: [], after: null, done: false };
  for (let page = 0; page < CLOSED_ROWS_MAX_PAGES && !walk.done; page++) {
    walk = readClosedRowPage(walk, owner, name);
  }
  if (!walk.done) {
    throw new Error(`settle-closed-rows: the closed-row read did not finish within ${CLOSED_ROWS_MAX_PAGES} `
      + `pages -- refusing to report a population that might still be paging. Raise CLOSED_ROWS_MAX_PAGES.`);
  }
  return walk.numbers;
}

function readClosedRowPage(walk: ClosedRowWalk, owner: string, name: string): ClosedRowWalk {
  const result = rows().closedRowPageOf({ owner, name, after: walk.after, projectNumber: PROJECT_NUMBER, run: rows().runnerWith({}) });
  const numbers = [...walk.numbers, ...result.numbers];
  if (!result.hasNextPage) return { numbers, after: walk.after, done: true };
  if (!result.endCursor || result.endCursor === walk.after) {
    throw new Error("settle-closed-rows: the closed-row page said there was a next page but gave no "
      + "cursor to advance to -- refusing to guess whether the board read is complete.");
  }
  return { numbers, after: result.endCursor, done: false };
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) main();
