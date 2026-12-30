import assert from "node:assert/strict";
import { mkdirSync, statSync, utimesSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { present } from "../lib/present.ts";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { recordingHerdr } from "../packaging/wake/stand-ins-fixture.ts";
import type { OpenCase } from "./open-pane.test.types.ts";
import { openPaneAsync } from "./open-pane.ts";
import { scripted } from "./scripted-herdr.test.support.ts";

const OPEN_ANSWER = (workspace: string | undefined, pane: string | undefined) => JSON.stringify({ result: { ...(pane !== undefined && { root_pane: { pane_id: pane } }), ...(workspace !== undefined && { workspace: { workspace_id: workspace } }) } });

const CREATE_CALL = "--session tickets workspace create --label reviewer-1 --no-focus --cwd /tree --env DBUS_SESSION_BUS_ADDRESS=disabled: --env A11Y_REVIEWER_SESSION=reviewer-1";
const CLOSE_CALL = "--session tickets workspace close w7";
const NO_PANE = 'herdr\'s workspace for "reviewer-1" named no pane';
const NO_ROOM = Object.assign(new Error("Command failed"), { stderr: "no room\n" });

const OPEN_CASES: OpenCase[] = [
  { name: "a pane opened", herdr: () => OPEN_ANSWER("w7", "w7:p1"), answer: { pane: "w7:p1", workspace: "w7" }, calls: [CREATE_CALL] },
  { name: "herdr refusing to create", herdr: () => { throw NO_ROOM; }, answer: { refusal: 'herdr could not open a pane for "reviewer-1" (no room)', cause: NO_ROOM }, calls: [CREATE_CALL] },
  { name: "a workspace with no pane id, which is closed", herdr: (arguments_) => (arguments_.includes("close") ? '{"type":"ok"}' : OPEN_ANSWER("w7", undefined)),
    answer: { refusal: `${NO_PANE} -- the workspace it opened (w7) was closed` }, calls: [CREATE_CALL, CLOSE_CALL] },
  { name: "a workspace with no pane id that will not close", herdr: (arguments_) => { if (arguments_.includes("close")) throw new Error("close refused"); return OPEN_ANSWER("w7", undefined); },
    answer: { refusal: `${NO_PANE} -- AND the workspace it opened (w7) could NOT be closed (close refused): close it by hand, or that role reads \`unknown\` to every tick and is never woken again` }, calls: [CREATE_CALL, CLOSE_CALL] },
  { name: "an answer naming neither", herdr: () => OPEN_ANSWER(undefined, undefined), answer: { refusal: NO_PANE }, calls: [CREATE_CALL] },
];

for (const { name, herdr, answer, calls } of OPEN_CASES) {
  test(`openPaneAsync gives its answer and its herdr calls for ${name}`, async () => {
    const recorded = scripted(herdr);
    assert.deepEqual(await openPaneAsync(recorded.later, "reviewer-1", { env: { A11Y_REVIEWER_SESSION: "reviewer-1" }, cwd: "/tree", session: "tickets" }), answer);
    assert.deepEqual(recorded.calls.map((arguments_) => arguments_.join(" ")), calls);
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

test("HEY-487: openPaneAsync gives the pane its memory folder", async () => {
  const base = temporaryDirectory("async-pane-tmp-");
  const memory = { base: temporaryDirectory("async-pane-memory-"), preload: "/state/preload.cjs" };
  const herdr = recordingHerdr();
  await openPaneAsync(async (commandArguments) => herdr.run(commandArguments), "reviewer-1", { env: {}, tmpBase: base, memory });
  const create = present(herdr.calls.find((commandArguments) => commandArguments.includes("create")), "the herdr call that creates the pane");
  assert.ok(create.includes(`ATOMAUT_MEMORY_FOLDER=${join(memory.base, "run-t-reviewer-1")}`), create.join(" "));
});
