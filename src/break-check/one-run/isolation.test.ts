/** HEY-439: the variables a run of the tests is not given */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { closedEnvironment, isolationOf } from "./isolation.ts";

test("HEY-439: only the tool's variables that name a path are taken out, with the ways to the manager and the ssh agent", () => {
  const environment = { ATOMAUT_HOST: "/h/host.json", AGENT_ORG_HOME: "~/o", ATOMAUT_TICKET: "HEY-1", OTHER_HOME: "/h", HOME: "/h" };
  const ways = ["-u", "DBUS_SESSION_BUS_ADDRESS", "-u", "XDG_RUNTIME_DIR", "-u", "SSH_AUTH_SOCK"];
  assert.deepEqual(closedEnvironment(environment, "/home", "/tmp"), [...ways, "-u", "ATOMAUT_HOST", "-u", "AGENT_ORG_HOME", "HOME=/home", "TMPDIR=/tmp",
    "COREPACK_HOME=/h/.cache/node/corepack", "COREPACK_ENABLE_NETWORK=0", "pnpm_config_verify_deps_before_run=false", "npm_config_verify_deps_before_run=false"]);
});

const folderOf = (environment: NodeJS.ProcessEnv): string | undefined => closedEnvironment(environment, "/home", "/tmp").find((change) => change.startsWith("COREPACK_HOME="));

test("HEY-505: a run is told the person's corepack cache, by corepack's own order", () => {
  assert.equal(folderOf({ COREPACK_HOME: "/own", XDG_CACHE_HOME: "/xdg", HOME: "/h" }), "COREPACK_HOME=/own");
  assert.equal(folderOf({ XDG_CACHE_HOME: "/xdg", HOME: "/h" }), "COREPACK_HOME=/xdg/node/corepack");
  assert.equal(folderOf({ HOME: "/h" }), "COREPACK_HOME=/h/.cache/node/corepack");
  assert.equal(folderOf({}), `COREPACK_HOME=${join(homedir(), ".cache/node/corepack")}`);
});

const pnpmHomeOf = (environment: NodeJS.ProcessEnv): string | undefined => closedEnvironment(environment, "/home", "/tmp").find((change) => change.startsWith("PNPM_HOME="));

test("HEY-505: a run is told the person's pnpm home, by pnpm's own order, and none that is not there", () => {
  const home = temporaryDirectory("break-check-pnpm-home-");
  const own = join(home, "own");
  const xdg = join(home, "xdg");
  const usual = join(home, process.platform === "darwin" ? "Library" : ".local/share", "pnpm");
  for (const folder of [own, join(xdg, "pnpm"), usual]) mkdirSync(folder, { recursive: true });
  assert.equal(pnpmHomeOf({ PNPM_HOME: own, XDG_DATA_HOME: xdg, HOME: home }), `PNPM_HOME=${own}`);
  assert.equal(pnpmHomeOf({ XDG_DATA_HOME: xdg, HOME: home }), `PNPM_HOME=${join(xdg, "pnpm")}`);
  assert.equal(pnpmHomeOf({ HOME: home }), `PNPM_HOME=${usual}`);
  assert.equal(pnpmHomeOf({ PNPM_HOME: join(home, "none"), HOME: home }), undefined);
});

test("HEY-661: a run is given nothing that signs `gh` in", () => {
  const environment = { HOME: "/h", GH_TOKEN: "a", GITHUB_TOKEN: "b", GH_CONFIG_DIR: "/h/gh", GH_ENTERPRISE_TOKEN: "c", GITHUB_ENTERPRISE_TOKEN: "d", HERDR_WORKSPACE_ID: "w1", ATOMAUT_GH_ROLE: "worker" };
  const changes = closedEnvironment(environment, "/home", "/tmp");
  const unset = changes.filter((_, at) => changes[at - 1] === "-u");
  assert.deepEqual(unset.filter((name) => Object.hasOwn(environment, name)), ["GH_TOKEN", "GITHUB_TOKEN", "GH_ENTERPRISE_TOKEN", "GITHUB_ENTERPRISE_TOKEN", "GH_CONFIG_DIR", "HERDR_WORKSPACE_ID", "ATOMAUT_GH_ROLE"]);
});

test("HEY-661: a sandbox is given the host's list of locks, over its own /proc", async () => {
  const directory = temporaryDirectory("isolation-");
  mkdirSync(join(directory, "copy-0", ".git", "objects", "info"), { recursive: true });
  writeFileSync(join(directory, "copy-0", ".git", "objects", "info", "alternates"), `${directory}/objects\n`);
  const words = await isolationOf({ directory, root: directory, job: 0, isSandboxed: true, folder: "", linked: { packages: [], paths: [] } });
  assert.match(words.join(" "), / --proc \/proc .*--ro-bind-try \/proc\/locks \/proc\/locks /);
});

test("HEY-533: a further job's folders leave the stand-in as it is, since runs may be reading it", async () => {
  const directory = temporaryDirectory("isolation-");
  const job = { directory, root: directory, isSandboxed: false, folder: "", linked: { packages: [], paths: [] } };
  await isolationOf({ ...job, job: 0 });
  const standIn = join(directory, "stand-ins", "systemd-run");
  writeFileSync(standIn, "read by a run");
  await isolationOf({ ...job, job: 1 });
  assert.equal(readFileSync(standIn, "utf8"), "read by a run");
});
