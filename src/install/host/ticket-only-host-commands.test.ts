// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- each program runs as a child process of its own on a temporary host file and a temporary HOME; nothing here reaches `gh`, `herdr`, `systemctl` or a tracker
/**
 * HEY-101: A TICKET-ONLY HOST IS VALID FOR EVERY COMMAND, NOT ONLY FOR A TICKET RUN.
 *
 * A host file with a `tickets` block, no `primary` and no projects used to be valid only while `ATOMAUT_TICKET` was set, so `update`'s host install step
 * (`host:install --unattended`) and `messaging:listen` died at import with `field primary REFUSED: it is missing`. Each test runs the real program (but for `start listener`, which HEY-373 runs in this process, on a stated platform) with
 * `ATOMAUT_TICKET` out of its environment and `HOME` in a temporary directory:
 *
 *  1. update's host install step passes on a ticket-only host, and says it installed nothing.
 *  2. `messaging:listen` never shows the `primary` refusal (HEY-374: with no `tickets.messaging` it says OFF, says where messaging is set, and exits 0), and neither do `start` and `status`.
 *  3. A row-mode host file with no `primary` refuses as before, in the host install step and in `messaging:listen`.
 *  4. `isTicketOnlyHost` is a test of the file's shape alone.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { withoutKeys } from "../../lib/values/without-keys.ts";
import { isTicketOnlyHost } from "../../project/project-config.ts";
import { main } from "../service.ts";
import { defaultServiceDependencies } from "../service.ts";
import { hostInstallUpkeep } from "./host-install.ts";
import type { EnvironmentWork } from "./ticket-only-host-commands.types.ts";

const CHECKOUT = fileURLToPath(new URL("../../..", import.meta.url));
const LISTEN = fileURLToPath(new URL("../../messaging/listen.ts", import.meta.url));
const WATCH = fileURLToPath(new URL("../../messaging/watch.ts", import.meta.url));
const SERVICE_CLI = fileURLToPath(new URL("../service/service-cli.ts", import.meta.url));

const scratch = mkdtempSync(join(tmpdir(), "ticket-only-host-commands-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

/** A new name in the scratch directory, `<prefix>-<n>`, numbered from 0 in the order the names are asked for. */
const numbered = (() => {
  let count = 0;
  return (prefix: string): string => join(scratch, `${prefix}-${count++}`);
})();

const hostFile = (host: unknown): string => {
  const directory = numbered("host");
  mkdirSync(directory);
  const path = join(directory, "host.json");
  writeFileSync(path, JSON.stringify(host));
  return path;
};

const TICKET_ONLY = { clones: {}, tickets: { port: 4899 } };
/** A row-mode host that lost its `primary`: it keeps its `projects` and its `tickets`. */
const ROW_MODE_NO_PRIMARY = { schema: 1, home: "/home/agent", projects: [{ id: "app", checkout: "/home/agent/projects/app" }], clones: {}, tickets: { port: 4899 } };
const PRIMARY_REFUSAL = /field `primary` REFUSED: it is missing/;

/** `hostInstallUpkeep` on `host`, against a tool directory whose `current` is this checkout, as the real step runs `<tool>/current/src/bin.ts`. */
function hostInstallStep(host: string) {
  const tool = numbered("tool");
  mkdirSync(tool);
  symlinkSync(CHECKOUT, join(tool, "current"));
  return withEnvironment({ ATOMAUT_TICKET: undefined, HOME: freshHome() }, () => hostInstallUpkeep(tool, { env: { ATOMAUT_HOST: host } }));
}

/** Runs `run` with `variables` set in this process's environment (`undefined` removes one), then puts every one back: `runProgram` adds its env to this process's. */
function withEnvironment<T>(variables: Record<string, string | undefined>, run: EnvironmentWork<T>): T {
  const saved = Object.fromEntries(Object.keys(variables).map((key) => [key, process.env[key]]));
  try {
    setEnvironment(variables);
    return run();
  } finally {
    setEnvironment(saved);
  }
}

function setEnvironment(variables: Record<string, string | undefined>): void {
  for (const [key, value] of Object.entries(variables)) {
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
}

function runOnHost(program: string, arguments_: string[], host: string) {
  const result = spawnSync(process.execPath, [program, ...arguments_], { encoding: "utf8", env: childEnvironment(host), stdio: ["ignore", "pipe", "pipe"], timeout: 60_000 });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

/** `start listener` on `host`, on a machine that states it is Linux and whose service manager must not be asked (HEY-373: on a Mac this test replaced the user's own listener). */
async function startListenerOnLinux(host: string) {
  const errors: string[] = [];
  const dependencies = { ...defaultServiceDependencies(), platform: "linux" as const, env: childEnvironment(host), home: freshHome(), run: () => assert.fail("no service manager is asked") };
  const status = await main(["start", "listener"], dependencies, { out: { log: () => undefined, error: (line: string) => { errors.push(line); } } });
  return { status, stderr: errors.join("\n") };
}

/** A new directory whose `.agent-org/project.json` is not a declaration: what a blank checkout root would be read against. */
function directoryHoldingAProjectFile(): string {
  const cwd = numbered("cwd");
  mkdirSync(join(cwd, ".agent-org"), { recursive: true });
  writeFileSync(join(cwd, ".agent-org", "project.json"), "not a declaration");
  return cwd;
}

/**
 * The environment a child runs in: this process's, without a ticket run's variable, with the host file named and `HOME` in the scratch directory.
 * @param host the host file's path
 */
function childEnvironment(host: string): NodeJS.ProcessEnv {
  return { ...withoutKeys(process.env, "ATOMAUT_TICKET"), ATOMAUT_HOST: host, HOME: freshHome() };
}

/** A new empty directory in the scratch directory, for a child's `HOME`. */
function freshHome(): string {
  const home = numbered("home");
  mkdirSync(home);
  return home;
}

test("HEY-101: update's host install step passes on a ticket-only host, and says it installed nothing", () => {
  const upkeep = hostInstallStep(hostFile(TICKET_ONLY));
  assert.deepEqual(upkeep.failed, []);
  assert.ok(upkeep.said.some((line) => line.startsWith("host install: nothing installed, this is a ticket-only host")), upkeep.said.join("\n"));
});

test("HEY-374: messaging:listen on a ticket-only host with no tickets.messaging says OFF, says where messaging is set, and does not refuse for the primary", () => {
  const host = hostFile(TICKET_ONLY);
  const result = runOnHost(LISTEN, [], host);
  assert.equal(result.status, 0, result.stderr);
  assert.ok(result.stdout.includes(`messaging: OFF (no messaging is set in ${host}); nothing to listen for.`), result.stdout);
  assert.match(result.stdout, /A ticket-only host sets messaging in its host file's tickets\.messaging/);
  assert.doesNotMatch(result.stderr, PRIMARY_REFUSAL);
});

test("HEY-101: messaging:watch on a ticket-only host is OFF and reads no project from the directory it runs in", () => {
  const cwd = directoryHoldingAProjectFile();
  const result = spawnSync(process.execPath, [WATCH], { encoding: "utf8", env: childEnvironment(hostFile(TICKET_ONLY)), cwd, stdio: ["ignore", "pipe", "pipe"], timeout: 60_000 });
  assert.equal(result.status, 0, result.stderr);
  assert.doesNotMatch(result.stderr, /project\.json|REFUSED/);
});

test("HEY-101: start and status on a ticket-only host never refuse for the primary", async () => {
  const host = hostFile(TICKET_ONLY);
  const started = await startListenerOnLinux(host);
  assert.equal(started.status, 2, started.stderr);
  assert.match(started.stderr, /the listener service runs on macOS/);
  assert.doesNotMatch(started.stderr, PRIMARY_REFUSAL);
  const status = runOnHost(SERVICE_CLI, ["status", "instance"], host);
  assert.doesNotMatch(status.stderr, PRIMARY_REFUSAL);
});

test("HEY-101: a row-mode host with no primary still refuses, in the host install step and in messaging:listen", () => {
  const host = hostFile(ROW_MODE_NO_PRIMARY);
  const upkeep = hostInstallStep(host);
  assert.ok(upkeep.failed.length > 0, "the host install step fails");
  assert.match(upkeep.failed.join("\n"), PRIMARY_REFUSAL);
  const listen = runOnHost(LISTEN, [], host);
  assert.notEqual(listen.status, 0);
  assert.match(listen.stderr, PRIMARY_REFUSAL);
});

test("isTicketOnlyHost: the host file's shape alone, with no ATOMAUT_TICKET in sight", () => {
  withEnvironment({ ATOMAUT_TICKET: undefined }, () => {
    assert.equal(isTicketOnlyHost(hostFile({ tickets: {}, clones: {} })), true);
    assert.equal(isTicketOnlyHost(hostFile({ tickets: {}, projects: [] })), true);
    assert.equal(isTicketOnlyHost(hostFile({ primary: "p", projects: [], tickets: {} })), false);
    assert.equal(isTicketOnlyHost(hostFile({ projects: [{ id: "p" }], tickets: {} })), false);
    assert.equal(isTicketOnlyHost(hostFile({ clones: {} })), false);
    assert.equal(isTicketOnlyHost(join(scratch, "missing.json")), false);
  });
});
