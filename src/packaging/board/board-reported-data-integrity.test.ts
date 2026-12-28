/**
 * Guard triage 4 of 6 (#906): extracted from `board-style.test.ts` (retired) rather than deleted along
 * with it. The rest of that file policed WORDING, CAPS and SECTION DETAIL — a class of defect a reader
 * catches faster than a build does, per the CI Reset's own risk acceptance. These two did not: they catch
 * the board's own DATA being wrong (a duplicated or silently-dropped record), which is exactly the
 * "wrong in the product" bar the kept set (group 1) uses, not the retiring "org shape" bar this row
 * otherwise applies. See docs/operational-lessons.md, "Guard triage 4 of 6", for the rest of the file's
 * reasoning and what else it asserted.
 * The check must refuse at push, not at render: the 08:00 job runs unattended, so a refusal there is a missing edition.
 * A kind named in REPORTED_KINDS with no directory is a phantom: it adds an empty list to every count, and nothing says why it is empty.
 */
import { declareWalkScope } from "../../lib/walk-scope.ts";

import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { HOME_CHECKOUT } from "../../project/project-config.ts";
import type { OrderedEntry } from "./board-reported-data-integrity.types.ts";

/**
 * This guard reads only `docs` and `.agent-org`, so a diff that cannot reach them need not run this file. Undeclared means unbounded: the selector runs an undeclared guard on every pull request.
 * `declareWalkScope` observes what this file actually reads and fails it if anything lands outside the scope, so a scope that is too narrow is loud. `.agent-org` is in the scope because importing `repo-identity.mjs` reads `.agent-org/project.json`, so a change to it must reach this file.
 */
export const WALK_SCOPE = ["docs", ".agent-org"];
await declareWalkScope(import.meta.url);

const REPO = HOME_CHECKOUT;

test("no two recorded entries share an identity or an order", () => {
  for (const [kind, identity] of [["gates", "command"], ["achievements", "issue"]] as const) {
    assertUniqueEntries(kind, identity);
  }
});

function assertUniqueEntries(kind: string, identity: string) {
  const directory = path.join(REPO, "docs/board/reported", kind);
  if (!existsSync(directory)) return;
  const { byIdentity, byOrder } = indexEntries(kind, identity, readEntries(directory));
  for (const [id, files] of byIdentity) {
    assert.equal(files.length, 1,
      `${kind}: ${files.length} files carry ${identity} ${JSON.stringify(id)} — ${files.join(", ")}. `
      + "Editing an identity writes a new file and leaves the old one, and BOTH are read, so the "
      + "document would quote the same measurement twice. Delete the stale file.");
  }
  for (const [order, files] of byOrder) {
    assert.equal(files.length, 1,
      `${kind}: ${files.length} files share order ${order} — ${files.join(", ")}. The tie-break `
      + "between them is the filename, which is not a decision anybody made about what the board reads.");
  }
}

function readEntries(directory: string) {
  return readdirSync(directory).filter((f) => f.endsWith(".json"))
    .map((f) => ({ file: f, body: JSON.parse(readFileSync(path.join(directory, f), "utf8")) }));
}

function indexEntries(kind: string, identity: string, entries: ReturnType<typeof readEntries>) {
  const byIdentity = new Map<string, string[]>();
  const byOrder = new Map<number, string[]>();
  for (const { file, body } of entries) {
    addToIndex(byIdentity, String(body[identity]), file);
    addOrderedEntry(byOrder, body.order, { kind, file });
  }
  return { byIdentity, byOrder };
}

function addOrderedEntry(byOrder: Map<number, string[]>, order: number, { kind, file }: OrderedEntry) {
  addToIndex(byOrder, order, file);
  assert.ok(typeof order === "number",
    `${kind}/${file} has no numeric order. An entry with no place in the sequence is appended `
    + "silently, and the document renders in that order — so it would move what the board reads "
    + "without anybody choosing to");
}

function addToIndex<Key>(index: Map<Key, string[]>, key: Key, file: string) {
  index.set(key, [...(index.get(key) ?? []), file]);
}

test("every entry directory on disk is named in REPORTED_KINDS", async () => {
  const { REPORTED_KINDS, reported } = await import("../../board/board-data.ts");
  const root = path.join(REPO, "docs/board/reported");
  const onDisk = readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory()).map((entry) => entry.name);

  for (const kind of onDisk) {
    assert.ok((REPORTED_KINDS as string[]).includes(kind),
      `docs/board/reported/${kind}/ holds records that nothing reads: it is not in REPORTED_KINDS, so `
      + "`reported()` returns no key for it and the edition renders that section empty without failing. "
      + "Add it to the constant, or delete the directory — evidence that exists and is never read is "
      + "worse than evidence that is absent, because absence is visible");
  }
  const built = reported();
  for (const kind of REPORTED_KINDS as string[]) {
    assert.ok(onDisk.includes(kind) || (built as Record<string, unknown>)[kind] !== undefined,
      `REPORTED_KINDS names ${kind}, which has no directory and no key in reported()`);
  }
});
