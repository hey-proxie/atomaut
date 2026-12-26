// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the repository's wrapper is RUN against a stub `gh-real` the test writes (`A11Y_GH_REAL`); no real `gh` starts and nothing reaches GitHub
/**
 * HEY-133: on the agents host the `gh` first on `PATH` is the identity wrapper, which sends a call with no `GH_CONFIG_DIR` to the workers' App when
 * `HERDR_WORKSPACE_ID` is set. A test run on a laid host leaves it nothing to route by.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { layTestHost } from "./test-host.ts";

const TEMPLATE = readFileSync(new URL("../../plugins/github/wrapper/gh", import.meta.url), "utf8");
/** The body `@@appDeclared@@` takes on a host that declares a workers App. Every other placeholder names a path that is not there. */
const WORKERS_APP = `case "$1" in workers) app_id=1; app_key=/nonexistent/workers.pem; app_inst=2 ;; *) return 1 ;; esac`;
const WRAPPER = TEMPLATE.replaceAll(/@@([A-Za-z0-9]+)@@/g, (_, name: string) => (name === "appDeclared" ? WORKERS_APP : `/nonexistent/${name}`));

/** What `path` holds, or nothing when no call has written it. */
const written = (path: string) => (existsSync(path) ? readFileSync(path, "utf8") : "");

/**
 * The agents host as a test run inherits it: the wrapper first on `PATH` as `gh`, a workers account and its App, and a ticket worker's workspace id.
 * `gh-real` is a stub that records the token it is handed, and every path the wrapper writes is under a temporary directory. `readPullRequest` goes
 * through a shell, so `gh` is whatever `PATH` finds first, as it is for a child of a test.
 */
function agentsHost() {
  const root = temporaryDirectory("test-host-gh-");
  const bin = join(root, "bin");
  const workers = join(root, "workers");
  const tokens = join(root, "tokens");
  for (const directory of [bin, join(workers, "gh"), tokens]) mkdirSync(directory, { recursive: true });
  writeFileSync(join(workers, "gh", "hosts.yml"), "github.com:\n    user: workers-account\n    oauth_token: not-a-token\n");
  writeFileSync(join(tokens, "workers.token"), `${Math.floor(Date.now() / 1000) + 3600} ghs_workers\n`);
  const reached = join(root, "reached");
  const ledger = join(root, "gh-calls.tsv");
  writeFileSync(join(bin, "gh"), WRAPPER, { mode: 0o755 });
  writeFileSync(join(bin, "gh-real"), `#!/bin/sh\necho "token=$GH_TOKEN args=$*" >> "${reached}"\n`, { mode: 0o755 });
  const environment: NodeJS.ProcessEnv = {
    PATH: `${bin}:${process.env.PATH}`, HOME: root, HERDR_WORKSPACE_ID: "w1", A11Y_GH_REAL: join(bin, "gh-real"), A11Y_WORKERS_DIR: workers,
    A11Y_LEADS_DIR: join(root, "leads"), A11Y_GH_LEDGER: ledger, A11Y_GH_READ_CACHE: "off", A11Y_APP_ROLES: "workers", A11Y_APP_TOKEN_DIR: tokens,
  };
  const readPullRequest = () => spawnSync("sh", ["-c", "gh api repos/o/r/pulls/77"], { env: environment, encoding: "utf8" });
  return { env: environment, readPullRequest, reached: () => written(reached), ledger: () => written(ledger) };
}

test("HEY-133: the control: a worker's environment reaches GitHub through the wrapper as the workers' App, and is ledgered", () => {
  const host = agentsHost();
  const call = host.readPullRequest();
  assert.equal(call.status, 0, call.stderr);
  assert.equal(host.reached(), "token=ghs_workers args=api repos/o/r/pulls/77\n");
  assert.match(host.ledger(), /\tapp:workers\t/);
});

test("HEY-133: after the test host is laid the same call is refused by the wrapper, so nothing reaches GitHub and no ledger line is written", () => {
  const host = agentsHost();
  const remove = layTestHost(host.env);
  const call = host.readPullRequest();
  remove();
  assert.equal(call.status, 1);
  assert.match(call.stderr, /^gh: refusing, no workspace id and no GH_CONFIG_DIR/);
  assert.deepEqual([host.reached(), host.ledger()], ["", ""]);
});
