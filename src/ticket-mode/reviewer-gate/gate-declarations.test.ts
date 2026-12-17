/**
 * The reviewer gate refuses the hosts it refused before it left row mode (HEY-91): a project whose role briefs or roster of sessions cannot be read. Each case loads the gate in a child process, on a
 * copy of a fixture project broken one way.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";

import { tmpDir } from "../../lib/tmp-fixture.ts";

const PROJECT = fileURLToPath(new URL("../../packaging/fixtures/row-claim-file-overlap-rule/project", import.meta.url));
const PORT = new URL("../reviewer-port.ts", import.meta.url).href;
const LOAD = `const port = await import(${JSON.stringify(PORT)}); await port.loadReviewerGate(); console.log(port.reviewerRefusal() ?? "loads");`;
const CHILD_TIMEOUT_MS = 30_000;
const ROSTER = ".agent-org/roles/sessions.json";

/** A host file in `root` whose primary is the project in `checkout`. */
const primaryHost = (root: string, checkout: string) => ({ schema: 1, home: root, binDir: join(root, "bin"), primary: "fixture", projects: [{ id: "fixture", checkout }],
  gh: { workers: join(root, "workers"), leads: join(root, "leads"), leadsHeader: [], leadsWorkspaces: [] } });

/** A host file in `root` with no `primary`: the ticket board's own, on a machine that runs nothing else. */
const ticketOnlyHost = (root: string) => ({ clones: { demo: join(root, "demo") }, stateDir: join(root, "state"), tickets: {} });

interface Setup {
  host?: (root: string, checkout: string) => object;
  ticket?: string;
}

/** The gate's refusal, or `loads`, on a copy of the fixture project after `spoil` has broken it: under the host file `host` makes, in a run of the ticket `ticket` when one is given. */
function refusalOf(spoil: (checkout: string) => void, { host = primaryHost, ticket }: Setup = {}): string {
  const root = tmpDir("gate-declarations-");
  const checkout = join(root, "project");
  cpSync(PROJECT, checkout, { recursive: true });
  spoil(checkout);
  const hostPath = join(root, "host.json");
  writeFileSync(hostPath, JSON.stringify(host(root, checkout)));
  const env = { PATH: process.env.PATH, HOME: root, AGENT_ORG_HOST: hostPath, ...(ticket === undefined ? {} : { AGENT_ORG_TICKET: ticket }) };
  const child = spawnSync(process.execPath, ["--input-type=module", "-e", LOAD], { env, cwd: root, encoding: "utf8", timeout: CHILD_TIMEOUT_MS });
  assert.equal(child.status, 0, child.stderr);
  return child.stdout.trim();
}

function declareNoRoles(checkout: string): void {
  const path = join(checkout, ".agent-org/project.json");
  const declaration = JSON.parse(readFileSync(path, "utf8"));
  delete declaration.roles;
  writeFileSync(path, JSON.stringify(declaration));
}

describe("the reviewer gate's refusal", () => {
  test("a whole project loads the gate, the control for the cases below", () => {
    assert.equal(refusalOf(() => {}), "loads");
  });

  test("a project that declares no `roles` is refused", () => {
    assert.match(refusalOf(declareNoRoles), /field `roles` REFUSED/);
  });

  test("a project whose role briefs' folder is not there is refused", () => {
    assert.match(refusalOf((checkout) => rmSync(join(checkout, ".agent-org/roles"), { recursive: true })), /field `roles\.dir` REFUSED/);
  });

  test("a project with no roster of sessions is refused", () => {
    assert.match(refusalOf((checkout) => rmSync(join(checkout, ROSTER))), /ENOENT.*sessions\.json/);
  });

  test("a roster that is not JSON is refused", () => {
    assert.match(refusalOf((checkout) => writeFileSync(join(checkout, ROSTER), "{")), /JSON/);
  });

  test("a roster with no list of live sessions is refused", () => {
    assert.match(refusalOf((checkout) => writeFileSync(join(checkout, ROSTER), "{}")), /has no `live` list of sessions/);
  });

  test("a ticket worker's run on a host with no `primary`, which has no project to read, is refused", () => {
    assert.match(refusalOf(() => {}, { host: ticketOnlyHost, ticket: "HEY-1" }), /this is a ticket-only host: its host file has a `tickets` block and names no `primary`/); // HEY-149: names the host, not `/.agent-org/project.json`
  });
});
