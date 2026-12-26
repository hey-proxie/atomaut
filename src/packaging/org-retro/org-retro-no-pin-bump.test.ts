// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- `retroClasses` is only listed (no class's `read` is called, so no default seam reaches `gh`), and `buildReport` and `renderReport` read nothing.
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildReport, retroClasses } from "../../org-retro/journal-stats-and-verdicts.ts";
import { renderReport } from "../../org-retro.ts";
import { CANARY_STATE_FILE } from "../../org-health/claim-and-tick-readings.ts";
import { emptyCanaryState } from "../../org-health/fleet-build-readings.ts";
import { withMachineryFlag } from "../../org-health.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";

const NOW = Date.parse("2026-10-12T12:00:00Z");
const BASE = { merged: [], openPrs: [], journal: "", ledger: "", turns: [], handFixes: null };
const RETIRED_FLAG = "retro.pinBump";

test("a canary state that still records the retired flag ON adds no retrospective class: the read is gone, not switched off", () => {
  const stateDirectory = temporaryDirectory("no-pin-bump-state-");
  const canaryState = withMachineryFlag(emptyCanaryState(), { name: RETIRED_FLAG, on: true });
  writeFileSync(join(stateDirectory, CANARY_STATE_FILE), JSON.stringify(canaryState));
  const names = retroClasses({ now: NOW, stateDir: stateDirectory }).map((cls) => cls.name);
  assert.ok(names.includes("dora") && names.includes("merged lists"), `positive control: the classes still read are listed (${names.join(", ")})`);
  assert.deepEqual(names.filter((name) => /pin|bump/i.test(name)), [], "no class is about the pin or a bump");
});

test("a report handed a stray pin/bump reading prints no pin/bump line, and is the report without it", () => {
  const without = renderReport(buildReport(BASE, NOW));
  const stray = { ...BASE, pinBump: { pinRows: 3, repos: [] } } as typeof BASE;
  assert.equal(renderReport(buildReport(stray, NOW)), without);
  assert.doesNotMatch(without, /pin or bump|Renovate PRs/i);
  assert.ok(without.length > 0, "positive control: the report itself is not empty");
});
