import assert from "node:assert/strict";
import { test } from "node:test";

import type { ProjectDeclaration } from "../../../project/project-config.types.ts";
import { readTrackers } from "./row-reads.ts";

const HOME = { key: "", repo: "o/product", board: { owner: "o", number: 1 } };
const TOOL = { key: "agent-org", repo: "o/tool", board: { owner: "o", number: 2 } };
const BODIES: Record<string, string> = {
  1: "## Region\n\n- src/app/\n",
  2: "## Region\n\n- docs/plans/\n",
  3: "No region here.\n",
};

const gh = ([path]: string[]) => ({ number: Number(path.split("/").at(-1)), body: BODIES[path.split("/").at(-1) ?? ""] });

/**
 * The class of each of the three rows: one with a releasable path, one with none, and one with no Region.
 * @param tracker the trackers the project declares, home first
 * @param dora the project's releasable paths
 */
function classesWith(tracker: ProjectDeclaration["tracker"], dora = [{ repo: "o/product", releasablePaths: ["src/"] }]) {
  const declaration = {
    tracker,
    code: [{ key: "", repo: "o/product" }, { key: "agent-org", repo: "o/tool" }],
    dora,
  } as unknown as ProjectDeclaration;
  return Object.fromEntries(readTrackers({ rows: [1, 2, 3], rowRepo: "o/product", declaration, gh }));
}

test("with no tracker declared for the tool, a row is classed by its Region, and an unreadable one is neither class", () => {
  assert.deepEqual(classesWith([HOME]), { 1: "product", 2: "org", 3: "unclassified" });
});

test("with no releasable path declared and no tracker for the tool, no readable row is classed as org", () => {
  assert.deepEqual(classesWith([HOME], []), { 1: "product", 2: "product", 3: "unclassified" });
});

test("with a tracker declared for the tool, a row is classed by the tracker it is filed in", () => {
  assert.deepEqual(classesWith([HOME, TOOL]), { 1: "product", 2: "org", 3: "unclassified" });
});
