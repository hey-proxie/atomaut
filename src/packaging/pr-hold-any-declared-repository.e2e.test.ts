// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the release runs over a fake `gh` first on PATH that keeps its state in a JSON file; the real one never runs
/** `releaseHoldViaModule` starts `pr-hold.ts` as a process of its own: the one case only a real child shows. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../lib/tmp-fixture.ts";
import { releaseHoldViaModule } from "../work-gate/org-health.ts";
import { BOTH_HELD, FIRST, KEYED, PR, heldPr, type Repos } from "./pr-hold-any-declared-repository.test.support.ts";

/**
 * Answers `pr-hold.ts`'s calls for the repository `--repo` names, or the first's when a call carries none (a real `gh` would use the working directory's). No fake code host can reach `releaseHoldViaModule`, which starts `pr-hold.ts` as a process of its own, so this gh runs the release through the real plugin.
 */
const EXECUTABLE = 0o755;

const FAKE_GH = `#!/usr/bin/env node
const fs = require("node:fs");
const file = process.env.FAKE_GH_STATE;
const state = JSON.parse(fs.readFileSync(file, "utf8"));
const args = process.argv.slice(2);
const flag = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null);
state.calls.push(args);
const save = () => fs.writeFileSync(file, JSON.stringify(state));
const pr = (state.repos[flag("--repo") ?? "${FIRST}"] ?? { prs: {} }).prs[args.find((a) => /^\\d+$/.test(a))];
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


type FakeState = { repos: Repos; calls: string[][] };

function releaseThroughFakeGh(dir: string): FakeState {
  const state = join(dir, "state.json");
  writeFileSync(state, JSON.stringify({ repos: BOTH_HELD(), calls: [] }));
  writeFileSync(join(dir, "gh"), FAKE_GH);
  chmodSync(join(dir, "gh"), EXECUTABLE);
  process.env.PATH = `${dir}:${process.env.PATH}`;
  process.env.FAKE_GH_STATE = state;
  assert.equal(releaseHoldViaModule(Number(PR), "ceo", "agent-org"), true);
  const after = JSON.parse(readFileSync(state, "utf8")) as FakeState;
  assert.deepEqual(after.repos[FIRST].prs[PR], heldPr(), "the first repository's pull request of the same number is untouched");
  assert.ok(existsSync(state));
  return after;
}

test("THROUGH THE REAL RELEASE: `releaseHoldViaModule` given the key releases and re-arms `a11ign/agent-org`'s pull request and not the first's", () => {
  const dir = temporaryDirectory("pr-hold-3479-lift-");
  const previous = { PATH: process.env.PATH, FAKE_GH_STATE: process.env.FAKE_GH_STATE };
  try {
    const after = releaseThroughFakeGh(dir);
    assert.deepEqual(after.repos[KEYED].prs[PR], { labels: [], comments: [], armed: true });
  } finally {
    Object.entries(previous).forEach(([key, value]) => { if (value === undefined) delete process.env[key]; else process.env[key] = value; });
  }
});
