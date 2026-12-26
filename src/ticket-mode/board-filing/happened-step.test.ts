// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the code host is an object in memory, and the release a temporary directory
/**
 * HEY-265: a finding that only asks for a step is dropped on proof that the step has happened, and kept on anything less
 */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { testEach } from "../../lib/test-each.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { RunEvent } from "../queue/run-log.ts";
import { happenedWords } from "./happened-step.ts";
import type { StepReads } from "./happened-step.types.ts";

const PULL = "https://github.com/hey-proxie/atomaut/pull/2561";
const OTHER_PULL = "https://github.com/hey-proxie/plugin/pull/2561";
const merged = (url: string): RunEvent => ({ kind: "merged", url, at: 1 });
const TITLE = "After #2561 merges, install it on the agents host";

const readsOf = (over: Partial<StepReads> = {}, holding: readonly string[] = ["HEY-1"]): StepReads => {
  const root = releaseWith(holding);
  return { runLog: { "HEY-1": [merged(PULL)] }, codeHost: {}, toolRoot: () => root, ...over };
};
/** A release of hey-proxie/atomaut that holds the changes of the tickets `keys`. */
function releaseWith(keys: readonly string[]): string {
  const root = temporaryDirectory("release-");
  mkdirSync(join(root, ".acceptance"));
  writeFileSync(join(root, "package.json"), JSON.stringify({ repository: { url: "git+https://github.com/hey-proxie/atomaut.git" } }));
  for (const key of keys) writeFileSync(join(root, ".acceptance", `${key.toLowerCase()}-a-change.md`), "");
  return root;
}

const titled = (title: string, over = {}) => ({ title, ...over });

test("HEY-265: a title that asks to install a merged pull request is dropped once the installed release holds it, with the reason", async () => {
  assert.equal(await happenedWords(readsOf(), titled(TITLE), ["atomaut"]), "the board: hey-proxie/atomaut #2561 is merged and in the installed release");
  assert.notEqual(await happenedWords(readsOf(), titled("Install the release after #2561 merges"), ["atomaut"]), null);
});

testEach("a title is kept when the step is not proven, or is not a step", [
  { name: "not in the installed release", reads: () => readsOf({}, []), title: TITLE },
  { name: "no known merge", reads: () => readsOf({ runLog: {} }), title: TITLE },
  { name: "two pull requests of that number in the run's repositories", reads: () => readsOf({ runLog: { "HEY-1": [merged(PULL)], "HEY-2": [merged(OTHER_PULL)] } }), title: TITLE },
  { name: "a ticket that merged two pull requests, of which the release may hold one", reads: () => readsOf({ runLog: { "HEY-1": [merged(PULL), merged(PULL.replace("2561", "2570"))] } }), title: TITLE },
  { name: "a defect that starts the same", reads: () => readsOf(), title: "After #2561 merges, the update fails on macOS" },
  { name: "other work on the thing named", reads: () => readsOf(), title: "After #2561 merges, update the host docs" },
], async ({ reads, title }) => {
  assert.equal(await happenedWords(reads(), titled(title), ["atomaut", "plugin"]), null);
});

test("HEY-265: a title is not read as a step when its run did not work in that repository, or its worker marked it a defect", async () => {
  assert.equal(await happenedWords(readsOf(), titled(TITLE), ["toolchain"]), null);
  assert.equal(await happenedWords(readsOf(), titled(TITLE, { severity: "defect" }), ["atomaut"]), null);
});

test("HEY-265: a declared merge is proven by the run log or by the code host, and a host that cannot say is no proof", async () => {
  const found = titled("Tell the docs team", { step: { after: PULL, needs: "merged" } });
  const hostSays = (readPullMerge: StepReads["codeHost"]["readPullMerge"]) => happenedWords(readsOf({ runLog: {}, codeHost: { readPullMerge } }), found, []);
  assert.equal(await happenedWords(readsOf(), found, []), "the board: hey-proxie/atomaut #2561 is merged");
  assert.equal(await hostSays(async () => ({ state: "merged", mergedAt: null, mergeCommit: null, closedAt: null })), "the board: hey-proxie/atomaut #2561 is merged");
  assert.equal(await hostSays(async () => ({ state: "open", mergedAt: null, mergeCommit: null, closedAt: null })), null);
  assert.equal(await hostSays(async () => null), null);
  assert.equal(await hostSays(async () => { throw new Error("502"); }), null);
});

test("HEY-265: a declared install of another repository's pull request is never proven here", async () => {
  const reads = readsOf({ runLog: { "HEY-1": [merged(OTHER_PULL)] } });
  assert.equal(await happenedWords(reads, titled("x", { step: { after: OTHER_PULL, needs: "installed" } }), []), null);
});
