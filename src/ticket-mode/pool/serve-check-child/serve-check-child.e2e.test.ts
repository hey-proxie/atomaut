/**
 * The serve check's calls hold the loop of the process that makes them: the old in-process check does, the check through the child does not (HEY-38).
 * `systemctl` and `tailscale` are stand-ins on `PATH` that each take 300 ms, and the test fails unless they are what ran.
 */
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { defaultServiceDependencies, unitFor } from "../../../install/service.ts";
import { runNode } from "../../../lib/stand-ins/canary-run-fixture.ts";
import { temporaryDirectory } from "../../../lib/temporary-fixture.ts";
import { TAILSCALE_OPT_IN_ENV } from "../../../plugins/programs/real-seams.ts";
import type { BeforeAndAfter, StandInHost } from "./serve-check-child.e2e.types.ts";

const STATUS = JSON.stringify({ BackendState: "Running", Self: { DNSName: "agents.tail1234.ts.net.", TailscaleIPs: ["100.64.0.7"] } });
const SERVE = JSON.stringify({ TCP: { 9443: { HTTPS: true } }, Web: { "agents.tail1234.ts.net:9443": { Handlers: { "/": { Proxy: "http://127.0.0.1:4748" } } } } });

const MEASURE = join(dirname(fileURLToPath(import.meta.url)), "serve-check-measure-fixture.ts");

test("HEY-38: the serve check made in this process holds its loop, and the one made in the child does not, with the same checks", (context) => {
  const { directory, environment } = standInHost();
  registerUi(environment);
  const run = runNode({ dir: directory, env: { ...process.env, ...environment } }, directory, [MEASURE, join(directory, "calls.log")]);
  assert.equal(run.status, 0, run.output);
  const printed = run.output.split("\n").find((line) => line.startsWith('{"before"')) ?? "null";
  const { before, after } = JSON.parse(printed) as BeforeAndAfter;
  context.diagnostic(`holds of the loop: ${before.holds.length} before, ${after.holds.length} after`);
  assert.deepEqual(before.checks, [{ service: "ui", state: "present", port: 9443 }]);
  assert.deepEqual(after.checks, before.checks);
  assert.deepEqual(before.calls, ["systemctl --user is-active atomaut-ui.service", "tailscale status --json", "tailscale serve status --json"]);
  assert.deepEqual(after.calls, before.calls, "the child ran the stand-ins and nothing else");
  assert.equal(before.holds.length, before.calls.length);
  assert.deepEqual(after.holds, []);
});

/** A temporary home whose host file serves `ui` on Tailscale, with the stand-ins first on `PATH`. */
function standInHost(): StandInHost {
  const directory = temporaryDirectory("serve-check-");
  standIn(join(directory, "systemctl"), "echo active");
  standIn(join(directory, "tailscale"), `if [ "$1" = status ]; then echo '${STATUS}'; else echo '${SERVE}'; fi`);
  const host = join(directory, "host.json");
  writeFileSync(host, JSON.stringify({ clones: { a: "/src/a" }, stateDir: join(directory, "state"), tickets: { serve: "tailscale", uiPort: 4748 } }));
  return { directory, environment: { HOME: directory, ATOMAUT_HOST: host, PATH: `${directory}:${process.env.PATH}`, [TAILSCALE_OPT_IN_ENV]: "1" } };
}

/** A shell program at `path` that notes its call in `calls.log` beside it, takes 300 ms and answers with `body`. */
function standIn(path: string, body: string): void {
  writeFileSync(path, `#!/bin/sh\necho "$(basename "$0") $*" >> "$(dirname "$0")/calls.log"\nsleep 0.3\n${body}\n`);
  chmodSync(path, 0o755);
}

/** Registers the `ui` unit of the host `environment` names, so its serve is checked. */
function registerUi(environment: Record<string, string>): void {
  const unit = unitFor("ui", { ...defaultServiceDependencies(), env: environment, home: environment.HOME }).path;
  mkdirSync(dirname(unit), { recursive: true });
  writeFileSync(unit, "");
}
