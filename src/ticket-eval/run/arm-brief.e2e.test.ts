/**
 * The brief writer of this checkout, started as `eval run` starts it from each arm's: its request is a contract with older and newer versions.
 */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { runNode } from "../../lib/stand-ins/canary-run-fixture.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { ArmRequest } from "./arm-brief.types.ts";
import { ARM_ENTRY } from "./arms.ts";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));

test("the brief of a version 1 request is this version's own, naming the ticket and the trial's folders", () => {
  const root = temporaryDirectory("atomaut-test-arm-");
  const ticket = join(root, "ticket");
  mkdirSync(ticket);
  const request: ArmRequest = {
    version: 1, ticket: { key: "ABC-1", title: "sum adds", description: "Make sum add.", branch: "eval/abc-1" }, repo: "widgets",
    place: { folder: join(root, "folder"), ticketDir: ticket, clones: { widgets: join(root, "folder", "widgets") }, standIns: join(root, "bin") }, attachments: [], now: 0,
  };
  writeFileSync(join(root, "request.json"), JSON.stringify(request));
  const ran = runNode({ dir: root, env: { ...process.env, ATOMAUT_HOST: join(root, "no-host.json"), ATOMAUT_TICKET_HOST: join(root, "no-host.json") } }, ROOT, [ARM_ENTRY, join(root, "request.json")]);
  assert.equal(ran.status, 0, ran.output);
  const brief = readFileSync(join(ticket, "brief.md"), "utf8");
  assert.match(brief, /ABC-1: sum adds/);
  assert.ok(brief.includes("Make sum add.") && brief.includes(ticket));
});
