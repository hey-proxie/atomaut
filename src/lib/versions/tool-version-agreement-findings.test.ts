/**
 * HEY-173: THE FINDING `host:check` PRINTS. Apart from `tool-version-agreement-installed.test.ts` because `host-drift-findings-and-notes.ts` reads the host's history, which the acceptance job lacks.
 */
import assert from "node:assert/strict";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";

import { toolVersionFindings } from "../../host-units/host-drift-findings-and-notes/tool-version-findings.ts";
import { standInForFile } from "../../lib/stand-ins/stand-in-programs.test.support.ts";
import { temporaryDirectory } from "../temporary-fixture.ts";
import { agreement, readFacts } from "./tool-version-agreement-program.ts";

after(standInForFile(function noCheckoutThere() { return { status: 128 }; }));

const MINUTE = 60_000;
const NOW = Date.parse("2026-12-18T12:00:00Z");

test("toolVersionFindings is empty for current at the newest release beside a stale checkout", () => {
  const root = temporaryDirectory("tool-version-findings-");
  const folder = join(root, "tool", "versions", "v0.300.0");
  mkdirSync(join(folder, "src"), { recursive: true });
  writeFileSync(join(folder, "src", "bin.ts"), "");
  const link = join(root, "tool", "current");
  symlinkSync(folder, link);
  const { runners } = readFacts({ tool: join(root, "stale-checkout"), projects: [] }, { now: NOW, cycle: () => 29 * MINUTE, installed: link });
  const result = agreement({ now: NOW, tags: ["v0.299.0", "v0.300.0"], newestCutAt: NOW - 40 * MINUTE, runners, cycleMs: 29 * MINUTE });
  assert.deepEqual(toolVersionFindings({ now: NOW, result }), []);
});
