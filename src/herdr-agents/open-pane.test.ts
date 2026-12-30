import assert from "node:assert/strict";
import { mkdirSync, statSync, utimesSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import type { HerdrRun } from "../agents/herdr-agents.types.ts";
import { present } from "../lib/present.ts";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { recordingHerdr } from "../packaging/wake/stand-ins-fixture.ts";
import { openPane, openPaneAsync } from "./open-pane.ts";
import { scripted } from "./scripted-herdr.test.support.ts";

const OPEN_ANSWER = (workspace: string | undefined, pane: string | undefined) => JSON.stringify({ result: { ...(pane !== undefined && { root_pane: { pane_id: pane } }), ...(workspace !== undefined && { workspace: { workspace_id: workspace } }) } });

const OPEN_CASES: [string, HerdrRun][] = [
  ["a pane opened", () => OPEN_ANSWER("w7", "w7:p1")],
  ["herdr refusing to create", () => { throw Object.assign(new Error("Command failed"), { stderr: "no room\n" }); }],
  ["a workspace with no pane id, which is closed", (arguments_) => (arguments_.includes("close") ? '{"type":"ok"}' : OPEN_ANSWER("w7", undefined))],
  ["a workspace with no pane id that will not close", (arguments_) => { if (arguments_.includes("close")) throw new Error("close refused"); return OPEN_ANSWER("w7", undefined); }],
  ["an answer naming neither", (arguments_) => (arguments_.includes("close") ? "{}" : OPEN_ANSWER(undefined, undefined))],
];

for (const [name, answer] of OPEN_CASES) {
  test(`openPaneAsync answers as openPane does for ${name}, with the same calls`, async () => {
    const sync = scripted(answer);
    const later = scripted(answer);
    const environment = { A11Y_REVIEWER_SESSION: "reviewer-1" };
    const expected = openPane(sync.sync, "reviewer-1", { env: environment, cwd: "/tree", session: "tickets" });
    const actual = await openPaneAsync(later.later, "reviewer-1", { env: environment, cwd: "/tree", session: "tickets" });
    assert.deepEqual(actual, expected);
    assert.deepEqual(later.calls, sync.calls);
  });
}

test("HEY-513: a session started again under its label has both its folders made young before herdr is asked for its workspace", async () => {
  const base = temporaryDirectory("async-pane-tmp-");
  const memory = { base: temporaryDirectory("async-pane-memory-"), preload: "/state/preload.cjs" };
  const folders = [base, memory.base].map((under) => join(under, "run-t-reviewer-1"));
  for (const folder of folders) {
    mkdirSync(folder, { mode: 0o700 });
    utimesSync(folder, new Date(0), new Date(0));
  }
  const before = Date.now() - 1000;
  const youngAtCreate: boolean[] = [];
  await openPaneAsync(async () => {
    youngAtCreate.push(...folders.map((folder) => statSync(folder).mtimeMs >= before));
    return "{}";
  }, "reviewer-1", { env: {}, tmpBase: base, memory });
  assert.deepEqual(youngAtCreate.slice(0, 2), [true, true]);
});

test("HEY-487: openPaneAsync gives the pane its memory folder, as openPane does", async () => {
  const base = temporaryDirectory("async-pane-tmp-");
  const memory = { base: temporaryDirectory("async-pane-memory-"), preload: "/state/preload.cjs" };
  const herdr = recordingHerdr();
  await openPaneAsync(async (commandArguments) => herdr.run(commandArguments), "reviewer-1", { env: {}, tmpBase: base, memory });
  const create = present(herdr.calls.find((commandArguments) => commandArguments.includes("create")), "the herdr call that creates the pane");
  assert.ok(create.includes(`ATOMAUT_MEMORY_FOLDER=${join(memory.base, "run-t-reviewer-1")}`), create.join(" "));
});
