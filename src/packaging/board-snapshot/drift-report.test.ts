// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the fake code host's rows answer the board from a world held in memory (A11-160, step 8); the few cases that hand the snapshot a malformed answer do it through a `run` that returns a string, and nothing here calls or spawns gh (#1352, route (a))
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { fetchBoardItems } from "../../board/board-snapshot.ts";
import { forgetActivation } from "../../plugins/active.ts";
import { board, onBoard } from "./board-snapshot-fixture.ts";
import type { Restore, Step, ChunkListener } from "./drift-report.types.ts";

afterEach(() => forgetActivation());

/**
 * Captures `process.stderr` for the duration of `fn`, restoring it even when `fn` throws.
 * @param function_ the code whose stderr is captured
 */
function stderrDuring(function_: Step): string {
  let captured = "";
  runRestoringStderr(function_, redirectStderrTo((chunk) => {
    captured += chunk;
  }));
  return captured;
}

function redirectStderrTo(onChunk: ChunkListener): Restore {
  const original = process.stderr.write.bind(process.stderr);
  process.stderr.write = ((chunk: string | Uint8Array) => {
    onChunk(String(chunk));
    return true;
  }) as never;
  return () => {
    process.stderr.write = original as never;
  };
}

function runRestoringStderr(function_: Step, restore: Restore) {
  try {
    function_();
  } finally {
    restore();
  }
}

/**
 * A board with the one row, whose Status field offers the option names given.
 * `null` means the page does not carry the field, which is not an empty list: an empty list would report every name as missing.
 * @param statusOptions the Status option names the field offers, or `null` when the page does not carry the field
 */
function boardOffering(statusOptions: string[] | null) {
  const { world } = board();
  onBoard(world, 42, { title: "the row", status: "Ready" });
  world.reports.snapshot.project.statusOptions = statusOptions;
}

test("#1996: a board that does not offer `Done` is REPORTED as drift -- by fetchBoardItems, not the helper", () => {
  boardOffering(["Backlog", "Ready", "In progress", "Blocked", "Fleet-gated"]);
  const noted = stderrDuring(() => { fetchBoardItems({ fetchReady: () => [] }); });
  assert.match(noted, /does NOT offer "Done"/,
    "the live option list came back WITHOUT `Done` -- the exact state measured on the board 2026-09-22, "
    + "with 121 closed rows stranded because every settle was refused");
  assert.match(noted, /Repair is on the BOARD/,
    "and it names where the repair goes: the code is writing a correct name the field cannot accept");
  assert.doesNotMatch(noted, /DID NOT RUN/,
    "and it is the DRIFT branch, not the short-read branch -- `field` was supplied, so 'we could not ask' "
    + "would be a different and wrong answer");
});

test("#1996: a board that DOES offer `Done` reports nothing -- the control that stops a check crying wolf", () => {
  boardOffering(["Backlog", "Ready", "In progress", "Blocked", "Fleet-gated", "Done"]);
  const noted = stderrDuring(() => { fetchBoardItems({ fetchReady: () => [] }); });
  assert.doesNotMatch(noted, /does NOT offer/,
    "every name this code writes is on the board -- this is the state the row repaired the board INTO, "
    + "and a check that still complained here would be turned off within a day");
  assert.doesNotMatch(noted, /DID NOT RUN/, "and the check did run: `field` was supplied");
});

test("#1996: a page carrying NO `field` is a SHORT READ, never a clean board", () => {
  boardOffering(null);
  const noted = stderrDuring(() => { fetchBoardItems({ fetchReady: () => [] }); });
  assert.match(noted, /DID NOT RUN/,
    "a read that came back short must say so rather than pass as a board with no drift");
  assert.doesNotMatch(noted, /does NOT offer/,
    "and it must NOT wear the drift's clothes -- that is the failure `vocabularyDrift`'s own TypeError "
    + "guard refuses one level down");
});
