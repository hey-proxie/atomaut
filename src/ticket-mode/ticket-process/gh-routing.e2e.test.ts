/** HEY-711: a `gh` call in a ticket process goes out as the same call from its run's shell: the repository's wrapper, rendered with declared Apps, run with the environment the process's command is given */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { testEach } from "../../lib/test-each.ts";
import { HOST, parse, renderedFor } from "../../packaging/reviewer/reviewer-app-role.test.support.ts";
import { commandEnvironment } from "./command-environment.ts";
import { specWith } from "./process.test.support.ts";

const appOf = (role: string) => ({ mode: "github-apps", appId: `id-${role}`, keyPath: `/nonexistent-711/${role}.pem` });

/** A host with an App for the workers and one for the scheduler, a cached token for each, a stub `gh-real` that says which it was given, and the environment of a worker's run on it. */
function hostOfARun() {
  const root = temporaryDirectory("ticket-process-gh-");
  const gh = { ...HOST.gh, workers: join(root, "workers"), leads: join(root, "leads") };
  for (const directory of [join(gh.workers, "gh"), gh.leads, join(root, "tokens")]) mkdirSync(directory, { recursive: true });
  writeFileSync(join(gh.workers, "gh", "hosts.yml"), "github.com:\n    user: a-worker\n    oauth_token: not-a-token\n");
  const inAnHour = Math.floor(Date.now() / 1000) + 3600;
  for (const role of ["workers", "scheduler"]) writeFileSync(join(root, "tokens", `${role}.token`), `${inAnHour} token-of-${role}\n`);
  writeFileSync(join(root, "gh-real"), `#!/bin/sh\necho "token=\${GH_TOKEN:-none}"\n`, { mode: 0o755 });
  const wrapper = join(root, "gh");
  const identity = { workers: appOf("workers"), scheduler: appOf("scheduler") };
  const host = parse({ gh, github: { identity } });
  writeFileSync(wrapper, renderedFor(host), { mode: 0o755 });
  const run = { PATH: process.env.PATH ?? "", HOME: root, GH_CONFIG_DIR: join(gh.workers, "gh"), HERDR_WORKSPACE_ID: "w9", HERDR_SOCKET_PATH: join(root, "no-herdr.sock") };
  const stubs = { A11Y_GH_REAL: join(root, "gh-real"), A11Y_APP_TOKEN_DIR: join(root, "tokens"), A11Y_GH_READ_CACHE: "off" };
  return { wrapper, run, stubs };
}

testEach("HEY-711: a gh call with the environment a ticket process's command gets is sent as the same call from its run's shell, and is not refused", [
  { name: "a worker's run, as the workers and not as the scheduler", own: {}, token: "token-of-workers" },
  { name: "a run with a configuration of its own, as that account", own: { GH_CONFIG_DIR: "/nonexistent-711/own/gh" }, token: "none" },
  { name: "a run that declares its role, as that App", own: { ATOMAUT_GH_ROLE: "scheduler" }, token: "token-of-scheduler" },
], ({ own, token }) => {
  const { wrapper, run, stubs } = hostOfARun();
  const environment = { ...commandEnvironment(specWith(), { ...run, ...own }), ...stubs };
  const call = spawnSync("sh", [wrapper, "pr", "view", "711"], { encoding: "utf8", env: environment, input: "" });
  assert.deepEqual([call.status, call.stdout, call.stderr], [0, `token=${token}\n`, ""]);
});
