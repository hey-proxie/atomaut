/**
 * The search for Chrome on this machine's real disk and PATH: a host without Chrome skips, and with CI=true it fails instead.
 */
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";

import { resolveChromeBinary } from "../../board/board-document.ts";
import type { ChromeProbe } from "./board-document-chrome-resolver.e2e.types.ts";

/**
 * #1551: THIS TEST ASSERTS THE MACHINE, so on a machine with no Chrome it has nothing real to find. The shared
 * `agents` host has none, and every local lab-suite run there showed this one red, which was not the change under test.
 *
 * The probe is the real resolver against real disk state. Only `exists` is wrapped, to record which install
 * locations it checked, so the skip names them; the resolver's own message names the PATH names it tried.
 */
function probeThisMachine(): ChromeProbe {
  const checked: string[] = [];
  try {
    return { found: resolveChromeBinary({ exists: (path: string) => { checked.push(path); return existsSync(path); } }) };
  } catch (error) {
    return { missing: `checked ${checked.join(", ")}; ${(error as Error).message}` };
  }
}

test("resolveChromeBinary finds the real Chrome on THIS machine, with no overrides", (context) => {
  const probe = probeThisMachine();
  if ("missing" in probe && process.env.CI !== "true" && !process.env.BOARD_DOCUMENT_CHROME) {
    context.skip(`no Chrome on this machine -- ${probe.missing} Not run, and not a pass; with CI=true this absence fails.`);
    return;
  }
  const found = resolveChromeBinary();
  assert.ok(found.length > 0, "resolveChromeBinary() returned nothing on a machine known to have Chrome");
});
