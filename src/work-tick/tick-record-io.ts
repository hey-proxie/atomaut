/**
 * The tick record's standing comment: the row it lives on, named or created once, and the calls that read, post and edit that comment.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { RowsRun } from "../plugins/contracts/code-host-rows.ts";
import { HOME_SETTINGS, PROJECT_DECLARATION_PATH } from "../project/project-config.ts";
import { BACKLOG_LABEL, LANE_PREFIX, OUT_OF_RELEASE_LABEL } from "../project/project-vocabulary.ts";
import { createRow, editComment, keyedCommentsOf, postRowComment } from "../ticket-port/approved-unqueued-reads.ts";
import { TICK_RECORD_MARKER, TICK_RECORD_ROW_TITLE, readTickRecordState, standingRowFor, tickRecordRowBody } from "../ticks/work-tick-health.ts";
import type { RecordIo } from "../ticks/work-tick-health.types.ts";
import { ghRun } from "./code-host-runner.ts";
import type { GhCommandRunner, TickRecordRefusal, TickRecordRow } from "./tick-record-io.types.ts";

/**
 * THE TICK RECORD ROW IS CREATED ON THE BOARDING PATH (agent-org#1229, a11ign#5275). A bare `gh issue create` with `lane:ceo` alone never reached Project 1, and the
 * gate's `row-off-board` order then asked for a Status the sanctioned `row-file --board` refuses to give a standing record (no Region, Acceptance or Open-check). The
 * labels are what `row-file` writes for a Backlog row: the gate's `settleOffBoardRows` boards a row whose one state label names a Status, so this row is boarded at
 * Backlog by the next tick past the grace and no order is sent; `out-of-release` is its release declaration, and `lane:ceo` keeps it from being claimed as work.
 */
export const TICK_RECORD_ROW_LABELS: readonly string[] = [`${LANE_PREFIX}ceo`, BACKLOG_LABEL, OUT_OF_RELEASE_LABEL];

/**
 * Runs one of the code host's commands with its arguments, through `ghRun`.
 * @param commandArguments the command's arguments
 */
const runGh: GhCommandRunner = (commandArguments) => ghRun()(commandArguments);

/**
 * The standing comment through the ticket port's argument builders and `ghRun`. The row is the declared `units.tickRecordIssue`, else the one this tick created before, else
 * one created NOW, once, `lane:ceo` and not `ready` so it is never offered as work (`standingRowFor`); it is never found by title. `{ refusal }` when it can be neither named
 * nor created, which is a refused write like any other (never a wake). Asked only when a write is due, so an ordinary tick reads and creates nothing.
 * @param statePath @returns {RecordIo | { refusal: string }}
 */
export function tickRecordIo(statePath: string): RecordIo | TickRecordRefusal {
  const declared = declarationTextOrRefusal();
  if (typeof declared !== "string") return declared;
  const target = standingRowFor({ declarationText: declared, state: readTickRecordState(statePath), statePath,
    create: (repository) => createTickRecordRow(repository, runGh) });
  if ("refusal" in target) return target;
  return recordIoOf(target, runGh);
}

function declarationTextOrRefusal(): string | TickRecordRefusal {
  try {
    return readFileSync(join(HOME_SETTINGS, PROJECT_DECLARATION_PATH), "utf8");
  } catch (error) {
    return { refusal: `the project declaration could not be read (${String((error as any)?.message ?? error).split("\n", 1)[0]})` };
  }
}

function recordIoOf({ repo, issue }: TickRecordRow, run: RowsRun): RecordIo {
  return {
    find: () => keyedCommentsOf({ repo, row: issue, marker: TICK_RECORD_MARKER, since: "1970-01-01T00:00:00Z", run }).at(-1)?.id ?? null,
    post: (body) => {
      postRowComment({ repo, row: issue, body, run });
      return null;
    },
    edit: (id, body) => editComment({ repo, id, body, run }),
  };
}

/**
 * Create the tick's standing row in `repo` with {@link TICK_RECORD_ROW_LABELS}; answers its number.
 * @param repository the repository the row is created in
 * @param run the runner of the code host's calls
 */
export function createTickRecordRow(repository: string, run: GhCommandRunner): number {
  return createRow({ repo: repository, title: TICK_RECORD_ROW_TITLE, labels: [...TICK_RECORD_ROW_LABELS], body: tickRecordRowBody(), run });
}
