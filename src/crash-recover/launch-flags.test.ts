import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import type { ResumeAction } from "../crash-recover.types.ts";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { seatStartFlags } from "../ticket-mode/liaison/seat-launch.ts";
import { agentArguments, HAIKU_AUTOCOMPACT_WINDOW_TOKENS } from "../worker-profile.ts";
import { withLaunchFlags } from "./launch-flags.ts";
import { planPaneActions } from "./pane-plan.ts";
import { agent, ports } from "./recovery-fixture.test.support.ts";

test("the production launch wiring takes the host path from host-config.ts, so a resumed pane is never typed without ATOMAUT_HOST (#1484)", async () => {
  const tool = temporaryDirectory("crash-tool-");
  mkdirSync(join(tool, "src"), { recursive: true });
  mkdirSync(join(tool, "src/ticket-mode/liaison"), { recursive: true });
  writeFileSync(join(tool, "src/ticket-mode/liaison/seat-launch.ts"), "export {};\n");
  writeFileSync(join(tool, "src/worker-profile.ts"), "export {};\n");
  mkdirSync(join(tool, "src/host"), { recursive: true });
  writeFileSync(join(tool, "src/host/host-config.ts"), "export function hostConfigPath() { return \"/fixture/tool/host.json\"; }\n");
  const wired = withLaunchFlags(ports({ checkouts: [tool] }).deps, tool);
  await wired.prepare();
  assert.equal(wired.hostPath(), "/fixture/tool/host.json", "the path comes from the tool's own host-config.ts, not a second copy of the resolution");
});

test("a resumed worker and a resumed seat get their flags from the tool's own modules, by the names those have today", async () => {
  const [seat, worker] = planPaneActions({
    agents: [agent("ceo"), agent("worker-5127")], seatProfiles: new Map([["ceo", { model: "opus" }]]),
    traced: new Map([["11111111-2222-3333-4444-555555555555", { model: "haiku", effort: "low" }]]),
  }) as ResumeAction[];
  const tool = fileURLToPath(new URL("../..", import.meta.url));
  const wired = withLaunchFlags(ports({ checkouts: [tool] }).deps, tool);
  await wired.prepare();
  assert.deepEqual(wired.flagsFor(worker), agentArguments({ kind: "claude", model: "haiku", effort: "low", autocompactWindow: HAIKU_AUTOCOMPACT_WINDOW_TOKENS }));
  assert.deepEqual(wired.flagsFor(seat), seatStartFlags({ model: "opus" }));
});
