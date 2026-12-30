/**
 * THE PUBLISHER'S HELPERS REACH A LEAF, NOT THE POOL (HEY-92). `publishing-helpers.ts` is imported by `code-host-slot.ts`, `fakes/dependencies.ts` and the install programs, so every test that reaches one of those selects on every change to
 * whatever the helpers import. They once imported all of `worker-files.ts` (1,300 lines, 83 modules) for `publishBriefText`, and `pool-outcome.ts` for `publishResult`: a change to either selected 67% of the suite.
 * The two functions live in `ticket-mode/brief-text/publish-protocol.ts`, which imports neither.
 *
 * The walk follows imports forward from the helpers and reads only the files it reaches, so it is no tree reader and `check:changed` selects it by its imports like any other test.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { loadSources, readImportsOf } from "../../../scripts/rstest/import-graph.ts";

const ROOT = fileURLToPath(new URL("../../..", import.meta.url));
const HELPERS = "src/plugins/handed-to-plugins/publishing-helpers.ts";
/** The leaf the helpers must reach instead. It is the control: a walk that read nothing would otherwise pass. */
const PROTOCOL = "src/ticket-mode/brief-text/publish-protocol.ts";
/** The two modules the publish protocol once sat in, and that no plugin helper may reach again. */
const POOL_SIDE = ["src/ticket-mode/worker-files/worker-files.ts", "src/ticket-mode/pool-settle/pool-outcome.ts"] as const;

/** The repo-relative files that `path` imports at run time. A file with no source on disk imports nothing. */
const importsOf = (path: string): string[] => loadSources(ROOT, [path]).flatMap((source) => readImportsOf(ROOT, source));

/** Every file `start` reaches by a runtime import, at any depth, each with the file it was first reached through (`start` has none). */
function closureOf(): ReadonlyMap<string, string | null> {
  const reached = new Map<string, string | null>([[HELPERS, null]]);
  let frontier = [HELPERS];
  while (frontier.length > 0) frontier = expandLevel(frontier, reached);
  return reached;
}

/** The files the `frontier` reaches by a runtime import that `reached` does not hold yet: each is recorded in `reached` with the file it was reached from, and they are the next frontier. */
function expandLevel(frontier: readonly string[], reached: Map<string, string | null>): string[] {
  const next: string[] = [];
  for (const from of frontier) {
    const fresh = importsOf(from).filter((file) => !reached.has(file));
    for (const target of fresh) {
      reached.set(target, from);
      next.push(target);
    }
  }
  return next;
}

/** How `path` was reached in `reached`, for a failure message: the files between, the walk's start first. */
function chainTo(reached: ReadonlyMap<string, string | null>, path: string): string {
  const parent = reached.get(path);
  return parent === null || parent === undefined ? path : `${chainTo(reached, parent)} -> ${path}`;
}

test("a publisher's helpers reach the publish protocol's leaf", () => {
  const reached = closureOf();
  assert.ok(reached.has(PROTOCOL), `${HELPERS} reaches ${reached.size} files and not ${PROTOCOL}: the walk read nothing, or the helpers moved`);
});

test("a publisher's helpers reach neither worker-files.ts nor pool-outcome.ts", () => {
  const reached = closureOf();
  const found = POOL_SIDE.filter((path) => reached.has(path)).map((path) => chainTo(reached, path));
  assert.deepEqual(found, [], `a change to either file selects every test that reaches ${HELPERS}`);
});
