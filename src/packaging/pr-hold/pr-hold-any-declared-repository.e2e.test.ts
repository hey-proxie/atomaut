// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the release runs over a fake `gh` first on PATH that keeps its state in a JSON file; the real one never runs
/** `releaseHoldViaModule` starts `pr-hold.ts` as a process of its own: the one case only a real child shows. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { releaseHoldViaModule } from "../../work-gate/org-health.ts";
import { BOTH_HELD, FIRST, KEYED, PR, heldPr } from "./pr-hold-any-declared-repository.test.support.ts";
import type { FakeState } from "./pr-hold-any-declared-repository.types.ts";

const EXECUTABLE = 0o755;

/**
 * Answers `pr-hold.ts`'s calls for the repository `--repo` names, or the first's when a call carries none (a real `gh` would use the working directory's). No fake code host can reach `releaseHoldViaModule`, which starts `pr-hold.ts` as a process of its own, so this gh runs the release through the real plugin.
 */
const FAKE_GH = String.raw`#!/usr/bin/env node
const fs = require("node:fs");
const file = process.env.FAKE_GH_STATE;
const state = JSON.parse(fs.readFileSync(file, "utf8"));
const args = process.argv.slice(2);
const flag = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null);
state.calls.push(args);
const save = () => fs.writeFileSync(file, JSON.stringify(state));
const pr = (state.repos[flag("--repo") ?? "${FIRST}"] ?? { prs: {} }).prs[args.find((a) => /^\d+$/.test(a))];
if (!pr) { save(); process.stderr.write("fake gh: no such pull request: " + args.join(" ")); process.exit(1); }
const json = flag("--json");
if (args[0] === "pr" && args[1] === "view") {
  process.stdout.write(JSON.stringify(json === "labels" ? { labels: pr.labels.map((name) => ({ name })) }
    : json === "comments" ? { comments: pr.comments.map((body) => ({ body })) }
    : { autoMergeRequest: pr.armed ? { enabledAt: "now" } : null, state: "OPEN" }));
} else if (args[0] === "pr" && args[1] === "edit") {
  if (args.includes("--remove-label")) pr.labels = pr.labels.filter((l) => l !== flag("--remove-label"));
  if (args.includes("--add-label")) pr.labels.push(flag("--add-label"));
} else if (args[0] === "pr" && args[1] === "comment") {
  pr.comments.push(flag("--body"));
} else if (args[0] === "pr" && args[1] === "merge") {
  pr.armed = args.includes("--auto");
} else { save(); process.stderr.write("fake gh: unexpected " + args.join(" ")); process.exit(1); }
save();
`;

function releaseThroughFakeGh(directory: string): FakeState {
  const state = join(directory, "state.json");
  writeFileSync(state, JSON.stringify({ repos: BOTH_HELD(), calls: [] }));
  writeFileSync(join(directory, "gh"), FAKE_GH);
  chmodSync(join(directory, "gh"), EXECUTABLE);
  process.env.PATH = `${directory}:${process.env.PATH}`;
  process.env.FAKE_GH_STATE = state;
  assert.equal(releaseHoldViaModule(Number(PR), "ceo", "agent-org"), true);
  const after = JSON.parse(readFileSync(state, "utf8")) as FakeState;
  assert.deepEqual(after.repos[FIRST].prs[PR], heldPr(), "the first repository's pull request of the same number is untouched");
  assert.ok(existsSync(state));
  return after;
}

/**
 * Puts the environment variable `key` back to `value`, or removes it when there was none.
 * @param key the name of the variable
 * @param value what it was before, or undefined when it was not set
 */
function restoreVariable(key: string, value: string | undefined): void {
  if (value === undefined) delete process.env[key];
  else process.env[key] = value;
}

test("THROUGH THE REAL RELEASE: `releaseHoldViaModule` given the key releases and re-arms `a11ign/agent-org`'s pull request and not the first's", () => {
  const directory = temporaryDirectory("pr-hold-3479-lift-");
  const previous = { PATH: process.env.PATH, FAKE_GH_STATE: process.env.FAKE_GH_STATE };
  try {
    const after = releaseThroughFakeGh(directory);
    assert.deepEqual(after.repos[KEYED].prs[PR], { labels: [], comments: [], armed: true });
  } finally {
    for (const [key, value] of Object.entries(previous)) restoreVariable(key, value);
  }
});
