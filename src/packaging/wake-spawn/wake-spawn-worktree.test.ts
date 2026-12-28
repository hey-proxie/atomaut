/**
 * #2405: A SPAWNED ENGINEER STARTS IN ITS ROW'S WORKTREE, BECAUSE THE SPAWNER CLAIMED THE ROW BEFORE ANY PANE EXISTED.
 *
 * Measured by the chairman watching `worker-6` on 2026-09-24: the pane opened in the primary checkout, which
 * `launchGate` refuses, and its order named `role-worker-6`, which did not exist. Driven through `deliver`, the
 * production entry, with the REAL `spawnClaimer` over a fake host (`exec` for git and row-claim, `exists` for the
 * filesystem) and a recording herdr, so the command lines the claim runs are pinned as well as its outcomes.
 *
 * THE SUCCESS CASE IS THE POSITIVE CONTROL for the refusal and failure cases below it: each of those is the same
 * fixture with ONE thing changed, and each asserts the row is UNCLAIMED again against the fake board -- which the
 * success case shows is not simply always true.
 *
 * The host file is set before the import below, so a project that declares no second tracker cannot move this file's verdict.
 * A spawn is refused before its claim unless the engineer brief is at an absolute path, and the fixture is shared with suites that never spawn, so the brief is written here.
 */
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, test } from "node:test";
import { fileURLToPath } from "node:url";

import type { DeclarationFile } from "../../index.types.ts";

const SCRATCH = mkdtempSync(join(tmpdir(), "wake-spawn-worktree-"));
after(() => rmSync(SCRATCH, { recursive: true, force: true }));
const PROJECT = join(SCRATCH, "project");
cpSync(fileURLToPath(new URL("../fixtures/row-claim-file-overlap-rule/project", import.meta.url)), PROJECT, { recursive: true });
const DECLARATION = join(PROJECT, ".agent-org", "project.json");
writeFileSync(join(PROJECT, ".agent-org", "roles", "engineer.md"), "# engineer brief (a fixture's one line)\n");
const declared = JSON.parse(readFileSync(DECLARATION, "utf8")) as DeclarationFile;
declared.tracker.push({ key: "agent-org", repo: "a11ign/agent-org", board: { owner: "a11ign", number: 2 } });
writeFileSync(DECLARATION, JSON.stringify(declared));
const HOST_FILE = join(SCRATCH, "host.json");
writeFileSync(HOST_FILE, JSON.stringify({ schema: 1, home: SCRATCH, binDir: join(SCRATCH, "bin"), primary: "fixture",
  projects: [{ id: "fixture", checkout: PROJECT }], clones: { "agent-org": "/clones/agent-org" },
  gh: { workers: join(SCRATCH, "workers"), leads: join(SCRATCH, "leads"), leadsHeader: [], leadsWorkspaces: [] } }));
process.env.ATOMAUT_HOST = HOST_FILE;
const { isSpareRole } = await import("../../wake/merge-queue-wait/spare-instances.ts");
const { forgetActivation } = await import("../../plugins/active.ts");
afterEach(() => forgetActivation());
const KEYED_ROLE = "worker-agent-org-481";

test("#4685: a keyed spare is a spare, and a name with an undeclared key is not", () => {
  const labels = ["worker-tooling", KEYED_ROLE, "worker-capture-481"];
  assert.deepEqual(labels.filter((label) => isSpareRole(label)), [KEYED_ROLE], "the undeclared key's look-alike is not a spare");
});
