/**
 * `src/lib/source-reading/import-cycles.ts` (HEY-80): the components of an importer map, and the cycle that holds both sides. Each fixture is written as `[importer, imported]`, the direction a reader of
 * the source sees, and turned into the importer map the module takes.
 */
import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { pathToFileURL } from "node:url";

import { chainToRowMode, mixedCycles, rowModeEdges, seamDrift, stronglyConnectedComponents } from "./import-cycles.ts";
import type { Sides } from "./import-cycles.types.ts";

const SIDES: Sides = { isRowMode: (path) => path.startsWith("row/"), isTicketSide: (path) => path.startsWith("ticket/") };

function importerMap(edges: ReadonlyArray<readonly [string, string]>): Map<string, string[]> {
  const importers = new Map<string, string[]>();
  for (const [importer, imported] of edges) importers.set(imported, [...(importers.get(imported) ?? []), importer]);
  return importers;
}

function forwardMap(edges: ReadonlyArray<readonly [string, string]>): Map<string, string[]> {
  const forward = new Map<string, string[]>();
  for (const [importer, imported] of edges) forward.set(importer, [...(forward.get(importer) ?? []), imported]);
  return forward;
}

const sorted = (components: string[][]): string[][] => components.map((component) => component.toSorted((a, b) => (a < b ? -1 : Number(a > b)))).toSorted((a, b) => a[0].localeCompare(b[0]));

describe("stronglyConnectedComponents", () => {
  test("two cycles joined one way are two components, and a file in no cycle is its own", () => {
    const graph = importerMap([["a", "b"], ["b", "a"], ["b", "c"], ["c", "d"], ["d", "c"], ["e", "a"]]);
    assert.deepEqual(sorted(stronglyConnectedComponents(graph)), [["a", "b"], ["c", "d"], ["e"]]);
  });

  test("a cycle far deeper than recursion allows is one component", () => {
    const length = 50_000;
    const ring = importerMap(Array.from({ length }, (_, at) => [`m${at}`, `m${(at + 1) % length}`] as const));
    const components = stronglyConnectedComponents(ring);
    assert.deepEqual([components.length, components[0].length], [1, length]);
  });
});

describe("mixedCycles", () => {
  test("a cycle with both sides is reported with its ticket-side members and a chain of imports that closes it", () => {
    const graph = importerMap([["ticket/b", "row/gate"], ["row/gate", "shared/x"], ["shared/x", "ticket/a"], ["ticket/a", "ticket/b"], ["outside/test", "ticket/a"]]);
    const [cycle, ...more] = mixedCycles(graph, SIDES);
    assert.deepEqual(more, []);
    assert.deepEqual(cycle.ticketSide, ["ticket/a", "ticket/b"]);
    assert.deepEqual(cycle.chain, ["ticket/a", "ticket/b", "row/gate", "shared/x", "ticket/a"]);
  });

  test("the chain is the shortest one through both sides, so it names the edge to cut", () => {
    const graph = importerMap([["row/gate", "ticket/near"], ["ticket/near", "row/gate"], ["ticket/far", "ticket/near"], ["row/gate", "ticket/far"]]);
    assert.deepEqual(mixedCycles(graph, SIDES)[0].chain, ["ticket/near", "row/gate", "ticket/near"]);
  });

  test("an acyclic graph is not reported, though the two sides import each other's modules", () => {
    const graph = importerMap([["ticket/a", "row/gate"], ["row/gate", "ticket/leaf"], ["ticket/a", "ticket/leaf"]]);
    assert.deepEqual(mixedCycles(graph, SIDES), []);
  });

  test("a cycle of row mode alone, or of the ticket side alone, is not reported", () => {
    const graph = importerMap([["row/a", "row/b"], ["row/b", "shared/x"], ["shared/x", "row/a"], ["ticket/a", "ticket/b"], ["ticket/b", "ticket/a"], ["ticket/a", "row/a"]]);
    assert.deepEqual(mixedCycles(graph, SIDES), []);
  });
});

const SEAMS: ReadonlyArray<readonly [string, string]> = [["ticket/port", "shared/x"], ["shared/x", "row/gate"], ["ticket/port", "row/wake"], ["row/gate", "shared/behind"], ["shared/behind", "row/deep"]];
const LISTED = ["shared/x -> row/gate", "ticket/port -> row/wake"];

describe("rowModeEdges", () => {
  test("every import of row mode by a file the ticket side reaches, the shared files between included", () => {
    assert.deepEqual(rowModeEdges(forwardMap(SEAMS), SIDES), [{ importer: "shared/x", imported: "row/gate" }, { importer: "ticket/port", imported: "row/wake" }]);
  });

  test("a file no ticket-side module reaches, or one reached only through row mode, is not a seam", () => {
    const forward = forwardMap([["outside/a", "row/gate"], ["ticket/a", "row/gate"], ["row/gate", "outside/b"], ["outside/b", "row/deep"]]);
    assert.deepEqual(rowModeEdges(forward, SIDES), [{ importer: "ticket/a", imported: "row/gate" }]);
  });

  test("a cycle of shared files is walked once", () => {
    const forward = forwardMap([["ticket/a", "shared/x"], ["shared/x", "shared/y"], ["shared/y", "shared/x"], ["shared/y", "row/gate"]]);
    assert.deepEqual(rowModeEdges(forward, SIDES), [{ importer: "shared/y", imported: "row/gate" }]);
  });
});

describe("seamDrift", () => {
  test("a tree with exactly the listed seams has no drift", () => {
    const edges = rowModeEdges(forwardMap(SEAMS), SIDES);
    assert.deepEqual(seamDrift(edges, LISTED), { unlisted: [], cut: [] });
  });

  test("a new seam is unlisted", () => {
    const grown = rowModeEdges(forwardMap([...SEAMS, ["ticket/port", "row/new"]]), SIDES);
    assert.deepEqual(seamDrift(grown, LISTED), { unlisted: ["ticket/port -> row/new"], cut: [] });
  });

  test("a listed seam that is gone is cut, so it must leave the list", () => {
    const shrunk = rowModeEdges(forwardMap(SEAMS.filter(([, imported]) => imported !== "row/wake")), SIDES);
    assert.deepEqual(seamDrift(shrunk, LISTED), { unlisted: [], cut: ["ticket/port -> row/wake"] });
  });
});

describe("chainToRowMode", () => {
  test("the shortest chain from the entry to the first row-mode module", () => {
    const forward = forwardMap([["ticket/a", "shared/x"], ["shared/x", "shared/y"], ["shared/y", "row/far"], ["ticket/a", "shared/z"], ["shared/z", "row/near"]]);
    assert.deepEqual(chainToRowMode(forward, "ticket/a", SIDES.isRowMode), ["ticket/a", "shared/z", "row/near"]);
  });

  test("null when no depth of imports reaches row mode, cycles included", () => {
    const forward = forwardMap([["ticket/a", "shared/x"], ["shared/x", "ticket/a"], ["row/gate", "ticket/a"]]);
    assert.equal(chainToRowMode(forward, "ticket/a", SIDES.isRowMode), null);
  });
});

const installed = mkdtempSync(join(tmpdir(), "import-cycles-alone-"));
after(() => rmSync(installed, { recursive: true, force: true }));

test("the module imports only its types, so it resolves in an installed copy, which ships no scripts/", async () => {
  const copy = join(installed, "import-cycles.ts");
  copyFileSync(new URL("import-cycles.ts", import.meta.url), copy);
  const alone = await import(pathToFileURL(copy).href);
  const components = alone.stronglyConnectedComponents(importerMap([["a", "b"], ["b", "a"]]));
  assert.deepEqual(sorted(components), [["a", "b"]],
    "the module runs with no other file beside it");
});
