// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- `host:check` runs on a fixture machine whose `herdr` and `systemctl` are stubs, so nothing here reaches gh
/** #3539: `host:check` itself, run for real over the persistent seats. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { SeatHostOptions, UnitFinding } from "./persistent-seat-running.types.ts";
import { temporaryDirectory, temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";

const scratch = temporaryDirectoryForFile("seat-3539-");

const BRIEF = ".agent-org/roles/liaison.md";

/**
 * A roster with one persistent seat and the non-persistent roles that must NOT be read as seats.
 * @param name the file's name inside the scratch directory
 * @param live the sessions the roster lists, one object each
 */
function rosterFile(name: string, live: object[]): string {
  const path = join(scratch, name);
  writeFileSync(path, JSON.stringify({ live }));
  return path;
}
const ROSTER = rosterFile("sessions.json", [
  { name: "ceo", role: "ceo" },
  { name: "orchestrator", role: "orchestrator" },
  { name: "liaison", role: "liaison", persistent: true, brief: BRIEF },
  { name: "worker-capture", role: "engineer" },
  { name: "reviewer-3539", role: "reviewer" },
]);

const TOOL_ROOT = fileURLToPath(new URL("../../../", import.meta.url));

const FIXTURE_DIR = fileURLToPath(new URL("../fixtures/host-units/", import.meta.url));

function hostCheck(environment: ReturnType<typeof seatHost>, ...flags: string[]) {
  const done = spawnSync(process.execPath, [join(TOOL_ROOT, "src/commands/host-units-cli.ts"), ...flags], { encoding: "utf8", env: environment });
  assert.notEqual(done.stdout, "", `host-units.ts ${flags.join(" ")} wrote nothing (exit ${done.status}); stderr: ${done.stderr}`);
  return done;
}

/**
 * A project and a machine for `host:check` to read. The project is `host-units.test.ts`'s fixture (its units, scripts and declaration, with the roles directory declared, and the tool linked at
 * `packages/agent-org`) PLUS the roster this file is about, built here and not imported from `host-units-project.ts`, which sets `$ATOMAUT_HOST` for the whole
 * file and would point the routing test at a project with no roster. The machine is a temp HOME, a `host.json` (the declared one names this host's own paths, which a
 * runner does not have), a `systemctl` that answers (so the check does not depend on a user manager), and a `herdr` whose `workspace list` answers `labels` -- or
 * fails every call when `broken`.
 * @param labels the workspace labels the fake herdr lists
 * @param options how the fake machine behaves
 * @param options.broken whether every herdr call fails
 */
function seatHost(labels: string[], { broken = false }: SeatHostOptions = {}) {
  const root = temporaryDirectory("project-", scratch);
  const declaration = join(root, ".agent-org");
  mkdirSync(join(declaration, "roles"), { recursive: true });
  cpSync(join(FIXTURE_DIR, "units"), join(declaration, "units"), { recursive: true });
  cpSync(join(FIXTURE_DIR, "scripts"), join(root, "scripts"), { recursive: true });
  cpSync(join(FIXTURE_DIR, "package.json"), join(root, "package.json"));
  const projectFile = JSON.parse(readFileSync(join(FIXTURE_DIR, "project.json"), "utf8"));
  writeFileSync(join(declaration, "project.json"), JSON.stringify({ ...projectFile, roles: { dir: ".agent-org/roles" } }));
  cpSync(ROSTER, join(declaration, "roles/sessions.json"));
  mkdirSync(join(root, "packages"));
  symlinkSync(TOOL_ROOT, join(root, "packages/agent-org"), "dir");
  const home = temporaryDirectory("home-", scratch);
  const bin = join(home, "stub-bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "systemctl"), '#!/bin/sh\ncase "$*" in *is-enabled*) echo enabled;; *is-active*) echo active;; *) echo LANG=C;; esac\n', { mode: 0o755 });
  const body = JSON.stringify({ result: { workspaces: labels.map((label) => ({ label, agent_status: "idle" })), agents: [] } });
  writeFileSync(join(bin, "herdr"), broken ? "#!/bin/sh\nexit 1\n" : `#!/bin/sh\necho '${body}'\n`);
  chmodSync(join(bin, "herdr"), 0o755);
  const hostFile = join(declaration, "host.json");
  writeFileSync(hostFile, readFileSync(join(FIXTURE_DIR, "host.json"), "utf8").replace("@@PROJECT@@", () => root)
    .replace('"/home/agent"', () => JSON.stringify(home)).replace('"/home/agent/.local/bin"', () => JSON.stringify(join(home, ".local/bin"))));
  return { PATH: `${bin}:${process.env.PATH}`, HOME: home, ATOMAUT_HOST: hostFile };
}

test("2: `host:check` ITSELF fails with a line naming the absent seat, and shows none when every seat is present", () => {
  const absent = hostCheck(seatHost(["ceo", "orchestrator"]));
  assert.match(absent.stdout, /seat liaison: PERSISTENT SEAT NOT RUNNING/, absent.stderr);
  assert.equal(absent.status, 1, "the check's failing exit");
  const present = hostCheck(seatHost(["ceo", "orchestrator", "liaison"]));
  assert.doesNotMatch(present.stdout, /seat liaison/);
  const findings = JSON.parse(hostCheck(seatHost(["ceo", "orchestrator", "liaison"]), "--json").stdout).findings;
  assert.ok(findings.every((f: UnitFinding) => f.unit !== "seat liaison"));
  const unknown = hostCheck(seatHost([], { broken: true }));
  assert.match(unknown.stdout, /persistent seats: UNKNOWN/);
  assert.doesNotMatch(unknown.stdout, /seat liaison: PERSISTENT SEAT NOT RUNNING/, "an unreadable herdr is not an absent seat");
});
