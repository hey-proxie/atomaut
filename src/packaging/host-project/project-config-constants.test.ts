/**
 * The constants every importer reads are fixed when a module is loaded, so this file sets `$ATOMAUT_HOST` before it imports them, and it serves one project.
 * The reader itself is `project-config.test.ts`.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const DIRECTORY = mkdtempSync(join(tmpdir(), "project-config-constants-"));
after(() => rmSync(DIRECTORY, { recursive: true, force: true }));

mkdirSync(join(DIRECTORY, ".agent-org"));
writeFileSync(join(DIRECTORY, ".agent-org/project.json"), JSON.stringify({
  schema: 1,
  tracker: [{ key: "", repo: "acme-corp/widgets", board: { owner: "acme-corp", number: 7 } }],
  code: [{ key: "", repo: "acme-corp/widgets" }],
}));
const HOST_FILE = join(DIRECTORY, ".agent-org/host.json");
writeFileSync(HOST_FILE, JSON.stringify({ primary: "fixture", projects: [{ id: "fixture", checkout: DIRECTORY }] }));
process.env.ATOMAUT_HOST = HOST_FILE;

const { REPO } = await import("../../project/project-identity.ts");
const { PROJECT_OWNER, PROJECT_NUMBER } = await import("../../board-snapshot/board-project.ts");

test("the constants every importer reads are the declaration's values, read at import from the project the host file names", () => {
  assert.deepEqual({ REPO, PROJECT_OWNER, PROJECT_NUMBER }, { REPO: "acme-corp/widgets", PROJECT_OWNER: "acme-corp", PROJECT_NUMBER: 7 });
});
