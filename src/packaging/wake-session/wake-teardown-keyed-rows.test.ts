/**
 * The host file is set FIRST, and the tool is imported AFTER it by the dynamic imports below: a keyed name is a member of a spare family only for a key the project declares (`familyMember`).
 */
import { test, after } from "node:test";
import type { DeclarationFile } from "../../index.types.ts";
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const SCRATCH = mkdtempSync(join(tmpdir(), "wake-teardown-keyed-"));
after(() => rmSync(SCRATCH, { recursive: true, force: true }));
const PROJECT = join(SCRATCH, "project");
cpSync(fileURLToPath(new URL("../fixtures/row-claim-file-overlap-rule/project", import.meta.url)), PROJECT, { recursive: true });
const DECLARATION = join(PROJECT, ".agent-org", "project.json");
const declared = JSON.parse(readFileSync(DECLARATION, "utf8")) as DeclarationFile;
declared.tracker.push({ key: "agent-org", repo: "a11ign/agent-org", board: { owner: "a11ign", number: 2 } });
writeFileSync(DECLARATION, JSON.stringify(declared));
const HOST_FILE = join(SCRATCH, "host.json");
writeFileSync(HOST_FILE, JSON.stringify({ schema: 1, home: SCRATCH, binDir: join(SCRATCH, "bin"), primary: "fixture",
  projects: [{ id: "fixture", checkout: PROJECT }], clones: { "agent-org": "/clones/agent-org" },
  gh: { workers: join(SCRATCH, "workers"), leads: join(SCRATCH, "leads"), leadsHeader: [], leadsWorkspaces: [] } }));
process.env.ATOMAUT_HOST = HOST_FILE;

const { isSpareRole } = await import("../../wake/merge-queue-wait.ts");
const { withScopedPrOwners } = await import("../../work-gate/pr-owners.ts");
const { ownerOfPr } = await import("../../work-gate/pr-orders/pr-gate-readings.ts");
const { homeProjectDeclaration } = await import("../../project/project-config.ts");

const AGENT_ORG = "a11ign/agent-org";
const KEYED = "worker-agent-org-522";
const UNKEYED = "worker-4874";

test("positive control: the fixture project DECLARES agent-org, so a keyed name is a spare-family member and not a stranger", () => {
  assert.equal(homeProjectDeclaration().tracker.find((t) => t.key === "agent-org")?.repo, AGENT_ORG);
  assert.deepEqual([KEYED, UNKEYED].map((label) => isSpareRole(label)), [true, true]);
});

test("agent-org#4893 (2): a red agent-org pull request with no label is OWNED by the keyed session holding the row it closes", () => {
  const rows = [{ number: 522, labels: [{ name: "in-progress" }, { name: `session:${KEYED}` }] }];
  const pr = { number: 713, repo: AGENT_ORG, headRefName: "agent/agent-org-deletes-its-agent-org-522", labels: [], closingIssuesReferences: [] };
  const [owned] = withScopedPrOwners([{ ...pr, body: "Closes agent-org#522" }], rows, { rowsRepo: AGENT_ORG });
  assert.deepEqual(ownerOfPr(owned), { session: KEYED, source: "closing-row" });

  const [other] = withScopedPrOwners([{ ...pr, body: "Closes agent-org#522" }], rows, { rowsRepo: "a11ign/a11ign" });
  assert.equal(ownerOfPr(other).source, "branch-row", "NEGATIVE CONTROL: read as the first tracker's rows the body line no longer names it, and only the branch suffix does");
});

