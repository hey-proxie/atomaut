/**
 * HEY-81: the closure requirements and the host drift walk find a `gh` spawn that follows a comment marker in a string.
 */
import assert from "node:assert/strict";
import type { ImportAfterGlobTree } from "./blank-comments-gh-readers.types.ts";
import { join } from "node:path";
import { test } from "node:test";
import { deriveClosureRequirements } from "../../acceptance-commands/command-classes-and-declarations.ts";
import { ghSpawnReachedFrom } from "../../host-units/host-drift-findings-and-notes.ts";
import { afterGlobString, ghSpawn, tree } from "./blank-comments-fixtures.ts";

test("the closure requirements find a gh spawn after a /* in a string", () => {
  const root = tree({ "entry.ts": afterGlobString(ghSpawn) });
  assert.deepEqual(deriveClosureRequirements(join(root, "entry.ts")).map(({ requirement, line }) => ({ requirement, line })), [{ requirement: "token", line: 2 }]);
});

/** An entry that reaches a `gh` spawn only through an import written after a `/*` in a string (HEY-88). */
function importAfterGlobString(): ImportAfterGlobTree {
  // eslint-disable-next-line unicorn/no-useless-template-literals -- the split spelling keeps this fixture from holding the text the repository scanner reads as a real call or import, so the template is not useless
  const root = tree({ "spawner.ts": `${ghSpawn}\n`, "entry.ts": afterGlobString(`im${"port"} "./spawner.ts";`) });
  return { entry: join(root, "entry.ts"), spawner: join(root, "spawner.ts") };
}

test("the closure requirements follow an import written after a /* in a string", () => {
  assert.deepEqual(deriveClosureRequirements(importAfterGlobString().entry).map((hit) => hit.requirement), ["token"]);
});

test("the host drift walk follows an import written after a /* in a string", () => {
  const { entry, spawner } = importAfterGlobString();
  assert.equal(ghSpawnReachedFrom(entry, { scripts: {} }), spawner);
});

test("the host drift walk finds a gh spawn after a /* in a string", () => {
  const entry = join(tree({ "entry.ts": afterGlobString(ghSpawn) }), "entry.ts");
  assert.equal(ghSpawnReachedFrom(entry, { scripts: {} }), entry);
});

