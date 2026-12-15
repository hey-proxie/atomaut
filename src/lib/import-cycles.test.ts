/**
 * `src/lib/import-cycles.ts` (HEY-80): the components of an importer map, and the cycle that holds both sides. Each fixture is written as `[importer, imported]`, the direction a reader of
 * the source sees, and turned into the importer map the module takes.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";

import { mixedCycles, stronglyConnectedComponents, type Sides } from "./import-cycles.ts";

const SIDES: Sides = { isRowMode: (path) => path.startsWith("row/"), isTicketSide: (path) => path.startsWith("ticket/") };

function importerMap(edges: ReadonlyArray<readonly [string, string]>): Map<string, string[]> {
  const importers = new Map<string, string[]>();
  for (const [importer, imported] of edges) importers.set(imported, [...(importers.get(imported) ?? []), importer]);
  return importers;
}

const sorted = (components: string[][]): string[][] => components.map((component) => [...component].sort()).sort((a, b) => a[0].localeCompare(b[0]));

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

test("the module imports nothing, so it resolves in an installed copy, which ships no scripts/", () => {
  assert.doesNotMatch(readFileSync(new URL("./import-cycles.ts", import.meta.url), "utf8"), /^import /m);
});
