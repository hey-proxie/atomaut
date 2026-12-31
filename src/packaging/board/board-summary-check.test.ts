/**
 * The instants in these tests are UTC and the asserted times are London wall-clock times: September is BST (UTC+1) and December is GMT.
 * The late-edition path passes "HH:MM" as the now argument and reads only `.stated`, so that spelling must keep working.
 * Nothing here reads GitHub or spawns `gh`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { requireSummaryIsFresh } from "../../board/board-document.ts";
import { exitCodeOf } from "../../lib/processes/command-end.ts";
import { inProcess } from "../../lib/stand-ins/in-process-command.test.support.ts";

test("#1345 CALLER: requireSummaryIsFresh ages a summary from its ONE injected instant -- 23:50 rendered at 00:30 London "
  + "publishes, and 22:00 at the same instant still refuses", async () => {
  const at = new Date("2026-09-13T23:30:00Z");
  const rendering = (text: string) => inProcess(() => exitCodeOf(() => requireSummaryIsFresh({ text }, "2026-09-14", at)));
  const fresh = await rendering("Written at 23:50 on 13 September.");
  assert.equal(fresh.status, 0, `a 40-minute-old summary must render; it was refused with: ${fresh.stderr}`);
  const stale = await rendering("Written at 22:00 on 13 September.");
  assert.equal(stale.status, 5);
  assert.match(stale.stderr, /written at 22:00 and London now reads 00:30 -- 150 minutes later/);
});
