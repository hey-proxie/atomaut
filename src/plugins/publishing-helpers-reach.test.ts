/**
 * THE PUBLISHER'S HELPERS REACH A LEAF, NOT THE POOL (HEY-92). `publishing-helpers.ts` is imported by `code-host-slot.ts`, `fakes/deps.ts` and the install programs, so every test that reaches one of those selects on every change to
 * whatever the helpers import. They once imported all of `worker-files.ts` (1,300 lines, 83 modules) for `publishBriefText`, and `pool-outcome.ts` for `publishResult`: a change to either selected 67% of the suite.
 * The two functions live in `ticket-mode/publish-protocol.ts`, which imports neither.
 *
 * The walk follows imports forward from the helpers and reads only the files it reaches, so it is no tree reader and `check:changed` selects it by its imports like any other test.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { loadSources, readImportsOf } from "../../scripts/rstest/import-graph.ts";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const HELPERS = "src/plugins/publishing-helpers.ts";
/** The leaf the helpers must reach instead. It is the control: a walk that read nothing would otherwise pass. */
const PROTOCOL = "src/ticket-mode/publish-protocol.ts";
/** The two modules the publish protocol once sat in, and that no plugin helper may reach again. */
const POOL_SIDE = ["src/ticket-mode/worker-files.ts", "src/ticket-mode/pool-outcome.ts"] as const;

/** Every file `start` reaches by a runtime import, at any depth, and the first file it was reached through. */
function closureOf(start: string): ReadonlyMap<string, string | null> {
  const reached = new Map<string, string | null>([[start, null]]);
  const queue = [start];
  for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
    for (const source of loadSources(ROOT, [next])) {
      for (const target of readImportsOf(ROOT, source)) {
        if (reached.has(target)) continue;
        reached.set(target, next);
        queue.push(target);
      }
    }
  }
  return reached;
}

/** How `path` was reached from the start of the walk, for a failure message: the files between, start first. */
function chainTo(reached: ReadonlyMap<string, string | null>, path: string): string {
  const chain: string[] = [];
  for (let at: string | null | undefined = path; at !== null && at !== undefined; at = reached.get(at)) chain.unshift(at);
  return chain.join(" -> ");
}

test("a publisher's helpers reach the publish protocol's leaf", () => {
  const reached = closureOf(HELPERS);
  assert.ok(reached.has(PROTOCOL), `${HELPERS} reaches ${reached.size} files and not ${PROTOCOL}: the walk read nothing, or the helpers moved`);
});

test("a publisher's helpers reach neither worker-files.ts nor pool-outcome.ts", () => {
  const reached = closureOf(HELPERS);
  const found = POOL_SIDE.filter((path) => reached.has(path)).map((path) => chainTo(reached, path));
  assert.deepEqual(found, [], `a change to either file selects every test that reaches ${HELPERS}`);
});
