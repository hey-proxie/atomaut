/**
 * The tests drive the gate's own functions, never a copy of them. The project is a recorded one: the host file is set FIRST and the tool imported AFTER it, because a keyed name is a member of a spare family only for a key the project declares. `familyNumber` returns `null` for a keyed name by design, since 730 alone would name the first tracker's row 730.
 */
import { test, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { DeclaredProject } from "./work-gate-closed-claim-keyed-pane.types.ts";

const SCRATCH = mkdtempSync(join(tmpdir(), "closed-claim-keyed-"));
after(() => rmSync(SCRATCH, { recursive: true, force: true }));
const PROJECT = join(SCRATCH, "project");
cpSync(fileURLToPath(new URL("../fixtures/row-claim-file-overlap-rule/project", import.meta.url)), PROJECT, { recursive: true });
const DECLARATION = join(PROJECT, ".agent-org", "project.json");
const declared = JSON.parse(readFileSync(DECLARATION, "utf8")) as DeclaredProject;
declared.tracker.push({ key: "agent-org", repo: "a11ign/agent-org", board: { owner: "a11ign", number: 2 } });
writeFileSync(DECLARATION, JSON.stringify(declared));
const HOST_FILE = join(SCRATCH, "host.json");
writeFileSync(HOST_FILE, JSON.stringify({ schema: 1, home: SCRATCH, binDir: join(SCRATCH, "bin"), primary: "fixture",
  projects: [{ id: "fixture", checkout: PROJECT }], clones: { "agent-org": "/clones/agent-org" },
  gh: { workers: join(SCRATCH, "workers"), leads: join(SCRATCH, "leads"), leadsHeader: [], leadsWorkspaces: [] } }));
process.env.ATOMAUT_HOST = HOST_FILE;

const { closedClaimDebris } = await import("../../work-gate/causes/rows-claims-closed.ts");
const { homeProjectDeclaration } = await import("../../project/project-config.ts");
const { forgetActivation } = await import("../../plugins/active.ts");
afterEach(() => forgetActivation());

const AGENT_ORG = "a11ign/agent-org";
const KEYED = "worker-agent-org-730";
const BARE = "worker-4877";
const idle = (label: string) => [{ label, status: "idle" }];

test("positive control: the fixture project DECLARES agent-org, so a keyed pane names a row and not a stranger", () => {
  assert.equal(homeProjectDeclaration().tracker.find((t) => t.key === "agent-org")?.repo, AGENT_ORG);
});

test("agent-org#757 a keyed pane's closed row is DEBRIS ten minutes after the close, as a bare-number one's is -- not a standing seat's day", () => {
  const closedAt = "2026-10-10T19:49:39Z";
  const row = (session: string) => ({ number: 730, closedAt, labels: ["in-progress", "started", `session:${session}`], repo: AGENT_ORG });
  const nowMs = Date.parse("2026-10-10T20:01:00Z");
  assert.deepEqual(closedClaimDebris([row(KEYED)], idle(KEYED), nowMs).strip.map((r) => r.number), [730], "idle keyed pane, past the worker grace: stripped");
  assert.deepEqual(closedClaimDebris([row(BARE)], idle(BARE), nowMs).strip.map((r) => r.number), [730], "the bare-number pane, as it already was");
  assert.deepEqual(closedClaimDebris([row(KEYED)], [{ label: KEYED, status: "working" }], nowMs).kept.map((r) => r.number), [730], "CONTROL: a working keyed pane may be mid-turn on it");
  assert.deepEqual(closedClaimDebris([row(KEYED)], idle(KEYED), Date.parse("2026-10-10T19:55:00Z")).kept.map((r) => r.number), [730], "CONTROL: inside the ten minutes it is held");
});
