/**
 * The instants in these tests are UTC and the asserted times are London wall-clock times: September is BST (UTC+1) and December is GMT.
 * The late-edition path passes "HH:MM" as the now argument and reads only `.stated`, so that spelling must keep working.
 * Nothing here reads GitHub or spawns `gh`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { requireSummaryIsFresh } from "../../board/board-document.ts";
import type { Restore } from "../board-snapshot/drift-report.types.ts";
import type { Captured, CapturedBody } from "./board-summary-check.types.ts";

function withCapturedExit(body: CapturedBody): void {
  const captured: Captured = { exits: [], errors: [] };
  const restore = stubExitAndConsoleError(captured);
  try {
    body(captured);
  } finally {
    restore();
  }
}

function stubExitAndConsoleError(captured: Captured): Restore {
  const realExit = process.exit;
  const realError = console.error;
  process.exit = ((code?: string | number) => { captured.exits.push(code); throw new Error(`exit ${code}`); }) as typeof process.exit;
  console.error = (...messages: unknown[]) => { captured.errors.push(messages.join(" ")); };
  return () => {
    process.exit = realExit;
    console.error = realError;
  };
}

test("#1345 CALLER: requireSummaryIsFresh ages a summary from its ONE injected instant -- 23:50 rendered at 00:30 London "
  + "publishes, and 22:00 at the same instant still refuses", () => {
  withCapturedExit(({ exits, errors }) => {
    const at = new Date("2026-09-13T23:30:00Z");
    requireSummaryIsFresh({ text: "Written at 23:50 on 13 September." }, "2026-09-14", at);
    assert.deepEqual(exits, [], `a 40-minute-old summary must render; it was refused with: ${errors.join(" | ")}`);
    assert.throws(() => requireSummaryIsFresh({ text: "Written at 22:00 on 13 September." }, "2026-09-14", at), /exit 5/);
    assert.match(errors.join("\n"), /written at 22:00 and London now reads 00:30 -- 150 minutes later/);
  });
});
