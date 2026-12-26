// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh
/**
 * Nothing here spawns `gh` or reaches the network: every reader is injected, and the real reads are of the tool's own `host/` directory, a fixture project and a two-commit repository built in a temp directory. A checkout that changes under the test, or whose history depth someone else chose, is never read.
 */

import assert from "node:assert/strict";
import { readFileSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { PROJECT_ROOT } from "../host-units-project.ts";
import { SHIPPED_DIR, shippedUnitText, toolForm } from "../../host-units/shipped-unit-texts-and-declarations.ts";
import { unitState } from "../../host-units/host-drift-findings-and-notes.ts";
import { rowReviewSkillInstall } from "../../host-units.ts";
import { hostIdentityInstall, reviewerDoorInstall } from "../../host-units/gh-wrapper-and-notes.ts";
import { DECLARED_CLAUDE_MODELS } from "../../worker-profile.ts";
import { homeHostConfig, parseHostConfig } from "../../host/host-config.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { EffortSetting, GitStub } from "./index.types.ts";
import type { DirectoryBody, DirectoryMaker, IdentityLocations, SystemctlFailure } from "./host-units-fixture.types.ts";

/**
 * The keys of a project that has not turned the chairman-messaging units on. The tests that pin the units the tool ships pass this as `declaredKeys`, so a fixture that later declares `messaging` does not turn them red.
 */
export const WITHOUT_MESSAGING = new Set(["causes", "units"]);

/**
 * One shipped unit as it installs. The tool's units are rendered from `host/*.in` templates and the project's are read verbatim, so a unit is asked for by its installed name and not by a directory.
 *
 * @param unit the installed name of the unit, such as `a11ign-work-tick.timer`
 */
export const shippedText = (unit: string): string => {
  const text = shippedUnitText(unit);
  assert.ok(text !== null, `nothing ships a unit named ${unit}`);
  return text;
};

/**
 * A shipped unit with the install's placeholders filled in for a checkout at `/p`, as `host:install` would render it.
 *
 * @param name the file name of the unit in the shipped directory
 */
export const renderedUnit = (name: string): string => readFileSync(join(SHIPPED_DIR, name), "utf8")
  .replaceAll("@@checkout@@", "/p").replaceAll("@@binDir@@", "/b").replaceAll("@@home@@", "/h").replaceAll("@@workersDir@@", "/w");

/**
 * A shipped unit as the tool installs it: rendered, then run from `/tool` with its project at `/project`.
 *
 * @param name the file name of the unit in the shipped directory
 */
export const installedAsTool = (name: string): string => toolForm(name, renderedUnit(name), { tool: "/tool", checkout: "/project", beforeTicks: [] });

/**
 * Whether a unit holds this exact line. The fixture project's checkout is a temp path, so a line naming it is matched whole and not as a pattern.
 *
 * @param unit the text of the unit
 * @param line the exact line to look for
 */
export const hasLine = (unit: string, line: string): boolean => unit.split("\n").includes(line);

export const SYSTEMD_OK = () => "LANG=C\n";
export const NO_SYSTEMD = () => { throw new Error("systemctl: command not found"); };

/**
 * `systemctl` as a lookup table: {verb: {unit: answer}}. The real one writes the word to stdout and exits non-zero for inactive or disabled, so this throws with the word in `stdout`; a stub that only returned it would let a `catch`-less implementation pass and crash on a real host.
 *
 * @param answers the word systemctl gives for each verb and unit
 */
export const systemctlStub = (answers: Record<string, Record<string, string>>) => (commandArguments: string[]) => {
  if (commandArguments[0] === "show-environment") return "LANG=C\n";
  const word = answers[commandArguments[0]]?.[commandArguments[1]] ?? "unknown";
  if (word === "active" || word === "enabled") return `${word}\n`;
  const error: SystemctlFailure = new Error(`Command failed: systemctl ${commandArguments.join(" ")}`);
  error.stdout = `${word}\n`;
  throw error;
};

/** A host `settings.json` that satisfies every settings check: the permission posture and the declared effort entries. */
export const SATISFIED_SETTINGS = JSON.stringify({ permissions: { defaultMode: "bypassPermissions" },
  modelSettings: Object.fromEntries(Object.values(DECLARED_CLAUDE_MODELS).map((m) => [m.id, { effortLevel: m.effortLevel }])) });

export const settings = (json: string) => ({
  settingsPath: "/home/agent/.claude/settings.json",
  exists: (() => true) as never,
  read: (() => json) as never,
});

export const withEffort = (entries: Record<string, EffortSetting>) =>
  settings(JSON.stringify({ permissions: { defaultMode: "bypassPermissions" }, modelSettings: entries }));

/**
 * @param model the model the answer claims to come from
 */
export const answered = (model: string) => JSON.stringify({ type: "assistant", message: { model, role: "assistant" } });

/**
 * The roster `sessionModelDrift` reads, handed in. Left to default, it would read whatever project this runs from, and a seat that project declares would change a test's answer.
 *
 * @param declared the seat-to-model map, or null when the roster cannot be read
 */
export const rosterSeats = (declared: Record<string, string> | null) => () => declared;

/** The trackers beyond the first that `trackerKeys` reads, handed in so that no project's own declaration changes the answer: the one other tracker the org declares is `agent-org`. */
export const keys = { trackerKeys: () => ["agent-org"] };

export const sessionsDirectory = (files: Record<string, string>) => {
  const root = temporaryDirectory("host-units-2783-");
  for (const [relative, text] of Object.entries(files)) {
    mkdirSync(join(root, relative, ".."), { recursive: true });
    writeFileSync(join(root, relative), text);
  }
  return root;
};

/**
 * Runs `body` with the directory `makeDirectory` makes, and removes that directory afterwards, even when `body` throws.
 *
 * @param makeDirectory makes the directory
 * @param body the steps that use it, given the directory
 */
export const inTemporaryDirectory = (makeDirectory: DirectoryMaker, body: DirectoryBody): void => {
  const directory = makeDirectory();
  try {
    body(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
};

export const tierRows = (labelled: Record<number, readonly string[] | null>) => (row: number) => labelled[row] ?? null;

/**
 * A stub for `git log --diff-filter=D` that answers with a deleting commit: the answer for a unit the repository retired.
 */
export const RETIRED_HERE = () => "cafe1234cafe1234cafe1234cafe1234cafe1234\n";
export const NEVER_SHIPPED_HERE = () => "";

/**
 * The directory listings and the `git` stub that `orphanedUnits` reads. The `git` parameter is typed by the real signature, so a stub that reads its argument still typechecks.
 *
 * @param shipped the unit names the repository ships
 * @param installed the unit names installed on the host
 * @param git the stub for the history question, given the git arguments
 */
export const directories = (shipped: string[], installed: string[],
  git: GitStub = NEVER_SHIPPED_HERE) => ({
  shippedDir: "/shipped",
  installedDir: "/installed",
  readDir: ((d: string) => (d === "/shipped" ? shipped : installed)) as never,
  git,
});

export const staleWithIdentity = () => unitState("a11ign-work-tick.service", {
  exists: (() => true) as never,
  read: ((p: string) => (p.startsWith(SHIPPED_DIR)
    ? "[Service]\nEnvironment=HOME=/home/agent\n"
    : "[Service]\nEnvironment=HOME=/home/agent\nEnvironment=GH_CONFIG_DIR=/home/agent/workers/gh\n")) as never,
});

/**
 * A host whose identity files are in sync, built by the real installer over temp directories, so the fixture is what `host:install` produces. Nothing is written to the fixture's shipped directory, since the leads list is rendered from `host.json`. The reviewer's door and skill are installed into the fixture too, so `hostUnitDrift` never reads the real host's.
 *
 * @param where the temp directories and files the identity files are installed into
 * @param where.shippedDir the directory of the shipped units
 * @param where.scriptDir the directory the `gh` wrapper is installed into
 * @param where.workersDir the directory of the workers' identity files
 * @param where.leadsDir the directory the leads list is written into
 * @param where.gitConfigPath the git config file the credential helper is written into
 * @returns the deps `hostIdentityDrift` takes
 */
export const identityHost = (where: IdentityLocations) => {
  mkdirSync(where.scriptDir, { recursive: true });
  hostIdentityInstall({ ...where, out: () => {} });
  const reviewerBin = join(dirname(where.scriptDir), "reviewer-bin");
  reviewerDoorInstall({ reviewerBin, out: () => {} });
  const skillDirectory = join(dirname(where.scriptDir), "row-review-skill");
  rowReviewSkillInstall({ skillDir: skillDirectory, out: () => {} });
  writeFileSync(where.gitConfigPath, `[credential "https://github.com"]\n\thelper = \n`
    + `\thelper = !${where.scriptDir}/gh auth git-credential\n`);
  return { ...where, reviewerBin, skillDir: skillDirectory };
};

export const UNIT_BODY = (workingDirectory: string) => "[Unit]\nDescription=board report\n[Service]\n"
  + `WorkingDirectory=${workingDirectory}\nExecStart=/usr/bin/bash host/dispatch.sh\n`
  + "Environment=GH_CONFIG_DIR=/home/agent/workers/gh\n";
export const trustingEvery = (paths: string[]) => paths.map((path) => `[projects."${path}"]\ntrust_level = "trusted"\n`).join("\n");

const makeHostDirectories = (root: string) => {
  const directories = Object.fromEntries(["shipped", "installed", "bin", "repo", "workers", "leads"]
    .map((name) => [name, join(root, name)]));
  for (const directory of Object.values(directories)) mkdirSync(directory, { recursive: true });
  return directories;
};

const writeSatisfiedSettings = (root: string) => {
  const settingsPath = join(root, "settings.json");
  writeFileSync(settingsPath, SATISFIED_SETTINGS);
  return settingsPath;
};

const writeUnitPair = (directories: Record<string, string>, installedSuffix: string) => {
  const unit = "a11ign-board-report.service";
  writeFileSync(join(directories.shipped, unit), UNIT_BODY(directories.repo));
  writeFileSync(join(directories.installed, unit), UNIT_BODY(directories.repo) + installedSuffix);
};

const writePnpmHost = (directories: Record<string, string>) => {
  writeFileSync(join(directories.bin, "pnpm"), "");
  writeFileSync(join(directories.repo, "package.json"), JSON.stringify({ packageManager: "pnpm@10.0.0" }));
};

const readCodexConfig = () => trustingEvery(Object.values(homeHostConfig().clones ?? {}));

const hostReaders = () => {
  const readGhHosts = (() => { throw Object.assign(new Error("no hosts.yml"), { code: "ENOENT" }); }) as never;
  const codexDrift = { run: matchedCodex };
  return { readGhHosts, readCodexConfig, codexDrift };
};

/**
 * A host with a real shipped directory and a real installed one, because `hostUnitDrift` discovers the shipped set with the real `readdirSync`: a stub reads as an empty set and the pair under test never forms. The settings, identity files, `pnpm`, `gh` and `codex` are all pinned to a satisfied host, so the drift under test is exactly the one a caller writes.
 *
 * @param installedSuffix the text appended to the installed copy of the unit
 * @returns the deps bag, and the installed unit's path so a test can rewrite it
 */
export const hostWithOneUnit = (installedSuffix: string) => {
  const root = temporaryDirectory("host-units-2184-");
  const directories = makeHostDirectories(root);
  const settingsPath = writeSatisfiedSettings(root);
  writeUnitPair(directories, installedSuffix);
  const identity = identityHost({ shippedDir: directories.shipped, scriptDir: directories.bin, workersDir: directories.workers,
    leadsDir: directories.leads, gitConfigPath: join(root, "gitconfig") });
  writePnpmHost(directories);
  return { ...identity, installedDir: directories.installed, ...hostReaders(),
    settingsPath, systemctl: SYSTEMD_OK, program: join(directories.repo, "host/dispatch.sh"),
    pnpm: { path: directories.bin, repoRoot: directories.repo, version: () => "10.0.0\n" } };
};

/**
 * `codex` as a host whose CLI and daemon are one build answers it: the same version, the same feature defaults.
 *
 * @param _program the program being run, which this stub ignores
 * @param commandArguments the arguments; `features` asks for the feature defaults
 */
export const matchedCodex = (_program: string, commandArguments: string[]) => commandArguments[0] === "features"
  ? "shell_tool                               stable             true\n"
  : JSON.stringify({ status: "running", cliVersion: "0.162.0", appServerVersion: "0.162.0", managedCodexPath: "/daemon/codex" });
export const EXECUTABLE = 0o111;
export const PERMISSION_BITS = 0o777;
export const RWX_R_X_R_X = 0o755;

export const helperFile = (lines: string[]) => `[credential "https://github.com"]\n${lines.map((line) => `\thelper = ${line}\n`).join("")}`;
export const fixtureHostJson = () => JSON.parse(readFileSync(join(PROJECT_ROOT, ".agent-org/host.json"), "utf8")) as Record<string, unknown>;
export const hostWith = (extra: Record<string, unknown>) => parseHostConfig(JSON.stringify({ ...fixtureHostJson(), ...extra }), "toolVersion test host.json");
export const plainHost3443 = () => hostWith({});
