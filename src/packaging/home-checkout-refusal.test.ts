// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh

/**
 * #3039: PROJECT RESOLUTION NEVER GUESSES.
 *
 * `resolveHomeCheckout` answered an unset `ATOMAUT_HOST` with `beside` -- the tool's `src` up three -- which in the standalone layout is
 * the home directory, and the program died one call later on `ENOENT: open '<home>/.agent-org/project.json'` (2026-10-02, 63 ticks): a
 * file nobody wrote, with the variable that was missing nowhere in the message. The set-but-unusable case already refused by name; this
 * is the unset case brought under the same rule, and the install-time half: `host:check` and `host:install` refuse a unit that would
 * start that way, reading it as the service manager would (its own `Environment=` lines, then its `<unit>.d/*.conf` drop-ins).
 *
 * The module resolves `HOME_CHECKOUT` at import, so a standalone tree with the variable unset cannot even be imported by a test. This file
 * therefore seeds the variable with a scratch host before its dynamic imports when (and only when) the ambient one has none, and drives
 * the functions with explicit arguments. Nothing here reaches the network or a real `gh`, since every host, project and unit directory is a temp directory.
 * The code host is the fake one, because `hostUnitDrift` also compares the routing wrapper, which belongs to the code host plugin.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { HostDirectoryInput } from "./home-checkout-refusal.types.ts";

const scratchDirectories: string[] = [];
test.after(() => {
  for (const directory of scratchDirectories) rmSync(directory, { recursive: true, force: true });
});

/** The smallest declaration the tool's modules read at import (their vocabulary): a project of nobody's, so nothing here is a11ign's. */
const DECLARATION = {
  schema: 1,
  tracker: [{ key: "", repo: "acme/widgets", board: { owner: "acme", number: 1 } }],
  code: [{ key: "", repo: "acme/widgets" }],
  units: { prefix: "acme-", boardReportWorkflow: "board.yml", own: [] },
  vocabulary: {
    labels: { backlog: "backlog", needsChairman: "needs:chairman", outOfRelease: "out-of-release", blocked: "blocked" },
    prefixes: { lane: "lane:", session: "session:", answer: "answer:" },
    milestones: { roadToVersionOne: "Road to one", outOfRelease: "Out of release" },
    lanesFile: "lanes.json",
    templateFields: { acceptance: "Acceptance", closes: "Closes", fleet: "Fleet" },
    fleetQuestion: "Does it need the fleet?",
    resources: [],
  },
};

function writeSeededHostFile(): string {
  const directory = scratch();
  const checkout = checkoutWithDeclaration();
  const hostFile = join(directory, "host.json");
  writeFileSync(hostFile, JSON.stringify({ schema: 1, primary: "p", projects: [{ id: "p", checkout }] }));
  return hostFile;
}

/** A checkout holding a declaration: `resolveHomeCheckout` asks of `beside` only that the file is there, and the seeded import reads it. */
function checkoutWithDeclaration(): string {
  const checkout = scratch();
  mkdirSync(join(checkout, ".agent-org"));
  writeFileSync(join(checkout, ".agent-org/project.json"), JSON.stringify(DECLARATION));
  return checkout;
}
/**
 * A fresh temporary directory, deleted after the run. The working directory the cases pass is one of these, outside any repository,
 * since a standalone tool answers the repository it runs in when that holds a declaration.
 */
function scratch(): string {
  const directory = mkdtempSync(join(tmpdir(), "home-checkout-refusal-"));
  scratchDirectories.push(directory);
  return directory;
}

const HOST_ENV = "ATOMAUT_HOST";
if (process.env[HOST_ENV] === undefined) process.env[HOST_ENV] = writeSeededHostFile();
const { ProjectDeclarationRefusal, resolveHomeCheckout } = await import("../project/project-config.ts");
const { hostUnitDrift, hostUnitsInstall, hostVariableAsRun, unitsWithoutHostEnvironment: unitsWithoutHostEnvironment } = await import("../host-units.ts");
const { parseHostConfig } = await import("../host/host-config.ts");
const { substituteCodeHost } = await import("../plugins/active.ts");
const { createFakeCodeHost } = await import("../plugins/fakes/code-host.ts");
substituteCodeHost(createFakeCodeHost());

test("the variable's name here is the one the tool reads", async () => {
  const { HOST_ENV: toolsHostEnvironment } = await import("../project/project-config.ts");
  assert.equal(toolsHostEnvironment, HOST_ENV);
});

for (const [what, environment] of [["unset", {}], ["empty", { [HOST_ENV]: "" }]] as const) {
  test(`${what} ${HOST_ENV} with no declaration beside the tool REFUSES by name, the path it would have guessed, and the remedy`, () => {
    const beside = scratch();
    assert.throws(() => resolveHomeCheckout({ env: environment, beside, cwd: scratch() }), (error: unknown) => {
      assert.ok(error instanceof ProjectDeclarationRefusal);
      assert.equal((error as any).field, HOST_ENV);
      assert.match(error.message, new RegExp(HOST_ENV));
      assert.ok(error.message.includes(beside), `the guessed path is not named:\n${error.message}`);
      assert.match(error.message, /host:install/);
      assert.match(error.message, /Environment=ATOMAUT_HOST=/);
      assert.doesNotMatch(error.message, /ENOENT/);
      return true;
    });
  });

  test(`POSITIVE CONTROL: ${what} ${HOST_ENV} with the declaration beside the tool answers beside, as the monorepo layout always did`, () => {
    const beside = checkoutWithDeclaration();
    assert.equal(resolveHomeCheckout({ env: environment, beside }), beside);
  });
}

test("POSITIVE CONTROL: a set variable still answers the host file's primary checkout, whatever is beside the tool", () => {
  const checkout = checkoutWithDeclaration();
  const hostFile = join(scratch(), "host.json");
  writeFileSync(hostFile, JSON.stringify({ schema: 1, primary: "p", projects: [{ id: "p", checkout }] }));
  assert.equal(resolveHomeCheckout({ env: { [HOST_ENV]: hostFile }, beside: scratch() }), checkout);
});

const TOOL = "/srv/acme/tool";
const UNIT = "acme-tick.service";
const unitWithoutHostEnvironment = `[Service]\nWorkingDirectory=${TOOL}\nExecStart=/usr/bin/node src/work-tick.ts\n`;
const unitWithHostEnvironment = `[Service]\nEnvironment=${HOST_ENV}=/srv/acme/repos/widgets/.agent-org/host.json\n${unitWithoutHostEnvironment.slice("[Service]\n".length)}`;

const host = parseHostConfig(JSON.stringify({
  schema: 1, home: "/srv/acme", binDir: "/srv/acme/bin", primary: "widgets", tool: TOOL,
  projects: [{ id: "widgets", checkout: "/srv/acme/repos/widgets" }],
  gh: { workers: "/srv/acme/workers", leads: "/srv/acme/leads", leadsHeader: ["acme leads"], leadsWorkspaces: [{ id: "w1", role: "lead" }] },
}), "acme host.json");
const units = { prefix: "acme-", boardReportWorkflow: "board.yml", own: [UNIT] };

test("host:check: an installed tool-form unit with the variable nowhere is reported, quoting the unit's name and the variable and no path first", () => {
  const found = unitsWithoutHostEnvironment(hostDirectory({ installed: unitWithoutHostEnvironment }));
  assert.equal(found.length, 1);
  assert.equal(found[0].unit, UNIT);
  assert.match(found[0].problem, new RegExp(HOST_ENV));
  assert.ok(found[0].detail.includes(UNIT) && found[0].detail.includes(HOST_ENV));
  assert.ok(!found[0].problem.startsWith("/"), found[0].problem);
});

test("host:check is part of hostUnitDrift, so `host:check` prints it", () => {
  const dependencies = { ...hostDirectory({ installed: unitWithoutHostEnvironment }), systemctl: () => "" };
  const mine = hostUnitDrift(dependencies).filter((finding) => finding.unit === UNIT && finding.problem.includes(HOST_ENV));
  assert.equal(mine.length, 1);
});

test("POSITIVE CONTROLS: the variable in the unit file, in a drop-in only (the chairman's hand fix), or in a quoted multi-assignment line is accepted", () => {
  assert.deepEqual(unitsWithoutHostEnvironment(hostDirectory({ installed: unitWithHostEnvironment })), []);
  assert.deepEqual(unitsWithoutHostEnvironment(hostDirectory({ installed: unitWithoutHostEnvironment,
    dropIns: { "agent-org-host.conf": `[Service]\nEnvironment=${HOST_ENV}=/h/host.json\n` } })), []);
  const quoted = `[Service]\nEnvironment=GH_REPO=a/b "${HOST_ENV}=/h/host.json"\n${unitWithoutHostEnvironment.slice("[Service]\n".length)}`;
  assert.deepEqual(unitsWithoutHostEnvironment(hostDirectory({ installed: quoted })), []);
});

test("POSITIVE CONTROL: a unit whose working directory is not the tool's (the monorepo form) is not this check's", () => {
  const monorepoForm = unitWithoutHostEnvironment.replace(TOOL, "/srv/acme/repos/widgets");
  assert.deepEqual(unitsWithoutHostEnvironment(hostDirectory({ installed: monorepoForm })), []);
});

test("the unit is read AS IT RUNS: an empty value, or a later bare `Environment=`, leaves the variable unset", () => {
  assert.equal(hostVariableAsRun([`Environment=${HOST_ENV}=\n`]), null);
  assert.equal(hostVariableAsRun([`Environment=${HOST_ENV}=/h/host.json\n`, "Environment=\n"]), null);
  assert.equal(hostVariableAsRun([`Environment=${HOST_ENV}=/a\n`, `Environment=${HOST_ENV}=/b\n`]), "/b");
  assert.equal(hostVariableAsRun([`Environment=OTHER_${HOST_ENV}=/a\n`]), null);
  assert.equal(unitsWithoutHostEnvironment(hostDirectory({ installed: unitWithHostEnvironment, dropIns: { "reset.conf": "[Service]\nEnvironment=\n" } })).length, 1);
});

function assertUnitInstalls(directory: ReturnType<typeof hostDirectory>) {
  const { effects, run } = install(directory);
  assert.deepEqual(run(), [UNIT]);
  assert.ok(effects.includes(`write ${join(directory.installedDir, UNIT)}`), effects.join("\n"));
}

/**
 * `hostUnitsInstall` with every effect recorded, so "REFUSES, writing nothing" is a count and not a claim.
 * @param directory the host directory that `hostDirectory` built
 */
function install(directory: ReturnType<typeof hostDirectory>) {
  const effects: string[] = [];
  const run = () => hostUnitsInstall({ ...directory, systemctl: (commandArguments: string[]) => { effects.push(`systemctl ${commandArguments.join(" ")}`); return ""; },
    write: (path: unknown) => { effects.push(`write ${String(path)}`); }, mkdir: (path: unknown) => { effects.push(`mkdir ${String(path)}`); },
    rm: (path: unknown) => { effects.push(`rm ${String(path)}`); }, out: () => {} } as never);
  return { effects, run };
}

/** A host directory: `installed` holds the unit as installed and each `dropIns` file in `<unit>.d/`; `shipped` is what the project ships. */
function hostDirectory({ installed, shipped = unitWithHostEnvironment, dropIns = {} }: HostDirectoryInput) {
  const root = scratch();
  const installedDirectory = join(root, "installed");
  const shippedDirectory = join(root, "shipped");
  const projectUnitsDirectory = join(root, "units");
  for (const directory of [installedDirectory, shippedDirectory, projectUnitsDirectory]) mkdirSync(directory);
  writeFileSync(join(projectUnitsDirectory, UNIT), shipped);
  if (installed !== undefined) writeFileSync(join(installedDirectory, UNIT), installed);
  if (Object.keys(dropIns).length > 0) mkdirSync(join(installedDirectory, `${UNIT}.d`));
  for (const [name, text] of Object.entries(dropIns)) writeFileSync(join(installedDirectory, `${UNIT}.d`, name), text);
  return { installedDir: installedDirectory, shippedDir: shippedDirectory, projectUnitsDir: projectUnitsDirectory, host, units };
}

test("host:install REFUSES a unit that would start without the variable, and writes nothing", () => {
  const directory = hostDirectory({ shipped: unitWithoutHostEnvironment });
  const { effects, run } = install(directory);
  assert.throws(run, (error: unknown) => Error.isError(error) && error.message.includes(UNIT) && error.message.includes(HOST_ENV));
  assert.deepEqual(effects, []);
  assert.equal(existsSync(join(directory.installedDir, UNIT)), false);
});

test("POSITIVE CONTROLS: the same unit with the variable in the unit file, or in a drop-in only, is installed", () => {
  for (const directory of [hostDirectory({ shipped: unitWithHostEnvironment }),
    hostDirectory({ shipped: unitWithoutHostEnvironment, dropIns: { "agent-org-host.conf": `[Service]\nEnvironment=${HOST_ENV}=/h/host.json\n` } })]) assertUnitInstalls(directory);
});

test("the leak scan's patterns import in a tree that holds no project and no project-config: `gate` scans BEFORE any project exists", () => {
  const directory = scratch();
  copyFileSync(fileURLToPath(new URL("../lib/guards/generic-leak-patterns.ts", import.meta.url)), join(directory, "generic-leak-patterns.ts"));
  const environment = { ...process.env };
  delete environment[HOST_ENV];
  const child = spawnSync(process.execPath, ["--input-type=module", "-e", `const { GENERIC_LEAK_PATTERNS } = await import(${JSON.stringify(join(directory, "generic-leak-patterns.ts"))}); console.log(GENERIC_LEAK_PATTERNS.length);`],
    { env: environment, encoding: "utf8", timeout: 30_000 });
  assert.equal(child.status, 0, child.stderr);
  assert.equal(child.stdout.trim(), "2");
});

test("`leak-patterns.ts` still answers the same two patterns, so no importer of it changed", async () => {
  const { GENERIC_LEAK_PATTERNS } = await import("../lib/leak-patterns.ts");
  const { GENERIC_LEAK_PATTERNS: own } = await import("../lib/guards/generic-leak-patterns.ts");
  assert.equal(GENERIC_LEAK_PATTERNS, own);
});
