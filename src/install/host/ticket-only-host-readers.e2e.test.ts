/** HEY-149: the real programs, started on a ticket-only host with a working directory that holds a project of its own, refuse by name and start no `gh`. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { withoutKeys } from "../../lib/values/without-keys.ts";
import { freshDirectory, projectDirectory } from "./ticket-only-host-readers.test.support.ts";
import type { PathChoice, RecordingGh } from "./ticket-only-host-readers.types.ts";

const OUTSIDE_TRUNK = fileURLToPath(new URL("../../commands/outside/outside-trunk-cli.ts", import.meta.url));
const UPDATE_PRIMARY = fileURLToPath(new URL("../../update-primary.ts", import.meta.url));
const WORK_GATE = fileURLToPath(new URL("../../work-gate.ts", import.meta.url));
const PROJECT_ROLES = fileURLToPath(new URL("../../project/project-roles.ts", import.meta.url));

const hostFile = (): string => {
  const path = join(freshDirectory("host"), "host.json");
  writeFileSync(path, JSON.stringify({ clones: {}, tickets: { port: 4899 } }));
  return path;
};

/** A directory holding a `gh` that writes its arguments to `gh.log` and fails: a `gh` that started leaves a line. */
function recordingGh(): RecordingGh {
  const bin = freshDirectory("bin");
  const log = join(bin, "gh.log");
  writeFileSync(join(bin, "gh"), `#!/bin/sh\necho "$*" >> "${log}"\nexit 1\n`);
  chmodSync(join(bin, "gh"), 0o755);
  return { bin, log };
}

function runOnTicketOnlyHost(arguments_: string[], { path = process.env.PATH }: PathChoice = {}) {
  const home = freshDirectory("home");
  const environment = { ...withoutKeys(process.env, "ATOMAUT_TICKET", "GH_REPO"), ATOMAUT_HOST: hostFile(), HOME: home, PATH: path };
  const result = spawnSync(process.execPath, arguments_, { encoding: "utf8", env: environment, cwd: projectDirectory(), stdio: ["ignore", "pipe", "pipe"], timeout: 120_000 });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr, inHome: readdirSync(home, { recursive: true }) };
}

const REFUSAL = /REFUSED: .* needs a project, and this is a ticket-only host: its host file has a `tickets` block and names no `primary` and no projects/;

test("HEY-149: outside-trunk on a ticket-only host refuses by name, and does not read the working directory's switches", () => {
  const result = runOnTicketOnlyHost([OUTSIDE_TRUNK]);
  assert.notEqual(result.status, 0, result.stdout);
  assert.match(result.stderr, /TicketOnlyHostRefusal/);
  assert.match(result.stderr, REFUSAL);
  assert.doesNotMatch(result.stdout, /nothing ran/);
  assert.deepEqual(result.inHome, []);
});

test("HEY-149: primary:update on a ticket-only host refuses by name and does not run git", () => {
  const result = runOnTicketOnlyHost([UPDATE_PRIMARY]);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, REFUSAL);
  assert.doesNotMatch(result.stderr, /ENOENT/);
  assert.deepEqual(result.inHome, []);
});

test("HEY-149: primary:update --drift on a ticket-only host says it asked nothing", () => {
  const result = runOnTicketOnlyHost([UPDATE_PRIMARY, "--drift"]);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), JSON.stringify({ asked: false, drift: null }));
  assert.deepEqual(result.inHome, []);
});

test("HEY-149: a role-brief reader on a ticket-only host names the ticket-only host and `primary`, not `/.agent-org/project.json`", () => {
  const result = runOnTicketOnlyHost(["--input-type=module", "-e", `import { homeRolesDirectory } from ${JSON.stringify(PROJECT_ROLES)}; homeRolesDirectory();`]);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, REFUSAL);
  assert.match(result.stderr, /`primary`/);
  assert.doesNotMatch(result.stderr, /cannot be read/);
  assert.deepEqual(result.inHome, []);
});

test("HEY-149, HEY-488: work:gate on a ticket-only host refuses by name, starts no gh and writes nothing", () => {
  const { bin, log } = recordingGh();
  const result = runOnTicketOnlyHost([WORK_GATE], { path: `${bin}:${process.env.PATH}` });
  assert.equal(result.status, 2, result.stderr);
  assert.match(result.stderr, REFUSAL);
  assert.match(result.stderr, /REFUSED: `work:gate` /);
  assert.equal(existsSync(log) ? readFileSync(log, "utf8") : "", "", "a gh started");
  assert.deepEqual(result.inHome, []);
});
