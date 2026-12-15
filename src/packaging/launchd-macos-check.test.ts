/**
 * HEY-21: `.github/scripts/launchd-macos-check.ts` REGISTERS THE INSTANCE SERVICE THREE TIMES AGAINST LAUNCHD, AND ITS VERDICT CAN GO RED.
 *
 * The script runs on a macOS runner; here its logic (`runLaunchdCheck`) runs on any machine against a fake launchd that `start instance` and `stop instance` change as the real ones would: a map of the
 * loaded labels and the plist text each was loaded with. The fake takes the same three paths `loadLaunchd` does (bootstrap a label that is not loaded, `kickstart -k` one whose plist is the same,
 * `bootout` and `bootstrap` one whose plist differs), so a check that read the wrong thing would see the wrong answer. Each scenario of the ticket's Acceptance has a case, and the CONTROLS at the end
 * make the fake misbehave in one way each, to show the check goes red for it.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { LABEL, NOT_A_RUNNER, UNLOAD_POLLS, UNLOAD_POLL_MS, runLaunchdCheck, type CheckDeps, type RunResult } from "../../.github/scripts/launchd-macos-check.ts";

const UID = 501;
const GUI = `gui/${UID}`;
const ROOT = "/work/atomaut";
const TEMP = "/tmp/launchd-macos-x";
const HOME = "/Users/runner";
const MOVED = `${TEMP}/agent-org-moved`;
const HOST_FILE = `${TEMP}/agent-org-home/host.json`;
const PLIST = `${HOME}/Library/LaunchAgents/${LABEL}.plist`;
const NODE = "/usr/local/bin/node";

const ok = (stdout = ""): RunResult => ({ status: 0, stdout, stderr: "" });
const exited = (status: number, stderr = ""): RunResult => ({ status, stdout: "", stderr });

/** How the fake misbehaves. Each field is one control; the default is a launchd that works. */
type Faults = Partial<{
  noGuiDomain: boolean;
  /** `start instance` call numbers (1-based) that exit with the status, loading and writing nothing. */
  startFails: Record<number, number>;
  /** `start instance` exits 0 on this call and writes and loads nothing. */
  startDoesNothing: number;
  /** `start instance` run from the copy writes the plist the checkout would. */
  ignoresToolRoot: boolean;
  /** The plist's text carries a counter, so a repeat with the same tool root still differs. */
  plistDriftsEveryRun: boolean;
  /** A label loaded before the check starts. */
  loadedAtStart: boolean;
  /** `bootout` leaves the label loaded. */
  bootoutIgnored: boolean;
  /** `stop instance` leaves the label loaded for this many `launchctl print` calls (Infinity: for good). */
  stopLeavesLoadedFor: number;
  stopExit: number;
}>;

/** A launchd and a file system, as `startService` and `stopService` leave them, misbehaving as `faults` says. */
function fakeMac(faults: Faults = {}) {
  const loaded = new Map<string, string>();
  const files = new Map<string, string>();
  const calls: string[] = [];
  const said: string[] = [];
  const copies: string[] = [];
  const startEnvs: Record<string, string>[] = [];
  const launchd: string[] = [];
  let startCount = 0;
  let lingering = 0;
  let pauses = 0;
  if (faults.loadedAtStart) loaded.set(LABEL, "left by an earlier run");

  function run(file: string, args: readonly string[], env: Readonly<Record<string, string>> = {}): RunResult {
    calls.push(`${file === NODE ? "node" : file} ${args.join(" ")}`);
    if (file === "launchctl") return launchctl(args);
    assert.equal(file, NODE);
    const [bin, ...command] = args;
    if (command.join(" ") === "start instance") return startInstance(bin ?? "", { ...env });
    if (command.join(" ") === "stop instance") return stopInstance();
    throw new Error(`the fake was not told of agent-org ${command.join(" ")}`);
  }

  function startInstance(bin: string, env: Record<string, string>): RunResult {
    startCount += 1;
    startEnvs.push(env);
    const failure = faults.startFails?.[startCount];
    if (failure !== undefined) return exited(failure, "agent-org: launchctl bootstrap gui/501 failed: Bootstrap failed: 5: Input/output error");
    if (faults.startDoesNothing === startCount) return ok("started the instance service");
    loadPlistAsLoadLaunchdDoes(faults.ignoresToolRoot ? ROOT : bin.replace(/\/src\/bin\.ts$/, ""));
    return ok(`started the instance service (launchd ${LABEL})`);
  }

  function loadPlistAsLoadLaunchdDoes(toolRoot: string): void {
    const text = `<plist><string>${NODE}</string><string>${toolRoot}/src/bin.ts</string>${faults.plistDriftsEveryRun ? `<!-- ${startCount} -->` : ""}</plist>`;
    const previous = files.get(PLIST) ?? null;
    files.set(PLIST, text);
    if (!loaded.has(LABEL)) launchd.push("bootstrap");
    else launchd.push(...(previous === text ? ["kickstart -k"] : ["bootout", "bootstrap"]));
    loaded.set(LABEL, text);
  }

  function stopInstance(): RunResult {
    if (faults.stopExit !== undefined) return exited(faults.stopExit, "agent-org: launchctl disable failed");
    if (faults.stopLeavesLoadedFor !== undefined) lingering = faults.stopLeavesLoadedFor;
    else loaded.delete(LABEL);
    return ok("stopped the instance service");
  }

  function launchctl(args: readonly string[]): RunResult {
    const [verb, target] = args;
    if (verb === "print" && target === GUI) return faults.noGuiDomain ? exited(113, "Could not find domain for user gui: 501") : ok("domain = user");
    if (verb === "print" && target === `${GUI}/${LABEL}`) return printLabel();
    if (verb === "bootout" && target === `${GUI}/${LABEL}`) return bootoutLabel();
    throw new Error(`the fake launchd was not told of launchctl ${args.join(" ")}`);
  }

  function printLabel(): RunResult {
    dropLabelOnceLingeringEnds();
    const text = loaded.get(LABEL);
    return text === undefined ? exited(113, `Could not find service "${LABEL}" in domain for user gui: ${UID}`) : ok(`${LABEL} = {\n  arguments = ${text}\n}`);
  }

  function dropLabelOnceLingeringEnds(): void {
    if (lingering === 0) return;
    lingering -= 1;
    if (lingering === 0) loaded.delete(LABEL);
  }

  function bootoutLabel(): RunResult {
    if (!loaded.has(LABEL)) return exited(113);
    if (!faults.bootoutIgnored) loaded.delete(LABEL);
    return ok();
  }

  const deps: CheckDeps = {
    run, node: NODE, uid: UID, user: "runner", home: HOME, root: ROOT, tempDir: TEMP,
    copyTree: (from, to) => { copies.push(`${from} -> ${to}`); },
    readFile: (path) => files.get(path) ?? null,
    writeFile: (path, text) => { files.set(path, text); },
    say: (line) => said.push(line),
    pause: (ms) => { assert.equal(ms, UNLOAD_POLL_MS); pauses += 1; },
  };
  return { deps, loaded, files, calls, said, copies, startEnvs, launchd, pauses: () => pauses };
}

const starts = (calls: readonly string[]) => calls.filter((call) => call.endsWith("start instance"));
const lineWith = (said: readonly string[], text: string) => said.find((line) => line.includes(text));

test("HEY-21: a first registration succeeds on real launchd: start instance exits 0 and launchctl print finds the label in the user's gui domain", () => {
  const mac = fakeMac();
  assert.equal(runLaunchdCheck(mac.deps), 0);
  assert.equal(mac.launchd[0], "bootstrap", "the first registration is a bootstrap of a label that was not loaded");
  assert.ok(mac.said.includes(`launchd-macos: run 1 of 3 (first registration): agent-org start instance exited 0; ${LABEL} is loaded in ${GUI}`), mac.said.join("\n"));
  assert.equal(mac.calls[0], `launchctl print ${GUI}`, "the domain is asked about before anything is registered");
  assert.equal(starts(mac.calls)[0], `node ${ROOT}/src/bin.ts start instance`);
});

test("HEY-21: the check starts from an empty host file and a home of its own, so it writes nothing under ~/.agent-org", () => {
  const mac = fakeMac();
  runLaunchdCheck(mac.deps);
  assert.equal(mac.files.get(HOST_FILE), "{}\n");
  assert.equal(mac.startEnvs.length, 3);
  for (const env of mac.startEnvs) assert.deepEqual(env, { AGENT_ORG_HOST: HOST_FILE, AGENT_ORG_HOME: `${TEMP}/agent-org-home` });
});

test("HEY-21: a label an earlier run left loaded is booted out first, so the first registration is a first registration", () => {
  const mac = fakeMac({ loadedAtStart: true });
  assert.equal(runLaunchdCheck(mac.deps), 0);
  assert.ok(mac.calls.indexOf(`launchctl bootout ${GUI}/${LABEL}`) < mac.calls.findIndex((call) => call.endsWith("start instance")));
  assert.equal(mac.launchd[0], "bootstrap");
});

test("HEY-21: a repeat with the same plist succeeds: start instance exits 0, the plist is unchanged and the label is still loaded", () => {
  const mac = fakeMac();
  assert.equal(runLaunchdCheck(mac.deps), 0);
  assert.equal(mac.launchd[1], "kickstart -k", "the second run is the same-plist path");
  assert.ok(mac.said.includes("launchd-macos: run 2 of 3 (same plist): agent-org start instance exited 0; the label is still loaded"), mac.said.join("\n"));
  assert.equal(starts(mac.calls)[1], `node ${ROOT}/src/bin.ts start instance`);
});

test("HEY-21: a repeat with a changed plist succeeds: it is made from a copy of the tool, the plist names the copy, and launchctl print names it", () => {
  const mac = fakeMac();
  assert.equal(runLaunchdCheck(mac.deps), 0);
  assert.deepEqual(mac.copies, [`${ROOT} -> ${MOVED}`]);
  assert.equal(starts(mac.calls)[2], `node ${MOVED}/src/bin.ts start instance`);
  assert.deepEqual(mac.launchd.slice(2), ["bootout", "bootstrap"], "the third run is the changed-plist path");
  assert.ok(mac.files.get(PLIST)?.includes(`${MOVED}/src/bin.ts`), "the plist names the copy's program");
  assert.ok(mac.said.includes(`launchd-macos: run 3 of 3 (changed plist): agent-org start instance exited 0; the label is loaded from the new plist (${MOVED})`), mac.said.join("\n"));
});

test("HEY-21: the service is removed at the end: stop instance runs after the registrations and launchctl print no longer finds the label", () => {
  const mac = fakeMac();
  assert.equal(runLaunchdCheck(mac.deps), 0);
  assert.equal(mac.calls.findLast((call) => call.endsWith("stop instance")), `node ${ROOT}/src/bin.ts stop instance`);
  assert.ok(mac.calls.findIndex((call) => call.endsWith("stop instance")) > mac.calls.findLastIndex((call) => call.endsWith("start instance")));
  assert.equal(mac.loaded.has(LABEL), false);
  assert.ok(mac.said.includes(`launchd-macos: cleanup: agent-org stop instance exited 0; launchctl print no longer finds ${LABEL}`), mac.said.join("\n"));
  assert.equal(mac.said.at(-1), "launchd-macos: passed", "the verdict is the last line");
});

test("HEY-21: the service is removed even when a registration failed: run 2 fails, run 3 is not made, the cleanup runs and the result is exit 1", () => {
  const mac = fakeMac({ startFails: { 2: 1 } });
  assert.equal(runLaunchdCheck(mac.deps), 1);
  assert.equal(starts(mac.calls).length, 2, "no third registration after a failed second");
  assert.ok(mac.calls.some((call) => call.endsWith("stop instance")), "the cleanup ran");
  assert.equal(mac.loaded.has(LABEL), false);
  assert.equal(mac.said.at(-1), "launchd-macos: failed: run 2 of 3 (same plist): agent-org start instance exited 1");
  assert.ok(mac.said.some((line) => line.startsWith("    ") && line.includes("Bootstrap failed: 5")), "a failing agent-org call has its stderr printed under its step");
});

test("HEY-21: a runner with no gui domain fails the job and names the domain, and runs no registration", () => {
  const mac = fakeMac({ noGuiDomain: true });
  assert.equal(runLaunchdCheck(mac.deps), 1);
  assert.equal(mac.said.at(-1), `launchd-macos: failed: user runner (uid ${UID}) has no gui domain ${GUI}: Could not find domain for user gui: 501; no registration was run`);
  assert.deepEqual(mac.calls, [`launchctl print ${GUI}`], "nothing is run but the one question, so nothing passed without a registration");
  assert.equal(mac.copies.length, 0);
});

test("HEY-21: control: a start instance that exits 0 and loads nothing fails run 1", () => {
  const mac = fakeMac({ startDoesNothing: 1 });
  assert.equal(runLaunchdCheck(mac.deps), 1);
  assert.match(mac.said.at(-1) ?? "", /^launchd-macos: failed: run 1 of 3 \(first registration\): agent-org start instance exited 0 but launchctl print does not find io\.github\.agent-org\.instance in gui\/501$/);
});

test("HEY-21: control: a start instance that exits non-zero fails run 1, whatever launchd says", () => {
  const mac = fakeMac({ startFails: { 1: 5 } });
  assert.equal(runLaunchdCheck(mac.deps), 1);
  assert.equal(mac.said.at(-1), "launchd-macos: failed: run 1 of 3 (first registration): agent-org start instance exited 5");
  assert.equal(starts(mac.calls).length, 1);
});

test("HEY-21: control: a repeat that rewrites the plist is not a repeat with the same plist, and fails run 2", () => {
  const mac = fakeMac({ plistDriftsEveryRun: true });
  assert.equal(runLaunchdCheck(mac.deps), 1);
  assert.match(mac.said.at(-1) ?? "", /^launchd-macos: failed: run 2 of 3 \(same plist\): the plist at .* changed, so this was not a repeat with the same plist$/);
});

test("HEY-21: control: a start instance from the copy that leaves the plist as it was fails run 3", () => {
  const mac = fakeMac({ ignoresToolRoot: true });
  assert.equal(runLaunchdCheck(mac.deps), 1);
  assert.match(mac.said.at(-1) ?? "", /^launchd-macos: failed: run 3 of 3 \(changed plist\): the plist at .* does not name the copy \/tmp\/launchd-macos-x\/agent-org-moved/);
  assert.ok(mac.calls.some((call) => call.endsWith("stop instance")), "and the cleanup still ran");
});

test("HEY-21: control: a label that a bootout cannot remove is refused before any registration", () => {
  const mac = fakeMac({ loadedAtStart: true, bootoutIgnored: true });
  assert.equal(runLaunchdCheck(mac.deps), 1);
  assert.equal(starts(mac.calls).length, 0);
  assert.match(mac.said.at(-1) ?? "", /^launchd-macos: failed: clean start: io\.github\.agent-org\.instance is still loaded in gui\/501 after a bootout/);
  assert.equal(mac.pauses(), UNLOAD_POLLS, "it waited the whole 30 s first");
});

test("HEY-21: a label that launchd lets go of within the 30 s wait after stop instance passes", () => {
  const mac = fakeMac({ stopLeavesLoadedFor: 8 });
  assert.equal(runLaunchdCheck(mac.deps), 0, "launchd took 8 reads to let go of it");
  assert.ok(mac.pauses() >= 7 && mac.pauses() < UNLOAD_POLLS);
});

test("HEY-21: control: a label still loaded 30 s after stop instance fails the run", () => {
  const mac = fakeMac({ stopLeavesLoadedFor: Infinity });
  assert.equal(runLaunchdCheck(mac.deps), 1);
  assert.equal(mac.pauses(), UNLOAD_POLLS);
  assert.equal(UNLOAD_POLLS * UNLOAD_POLL_MS, 30_000);
  assert.equal(mac.said.at(-1), `launchd-macos: failed: cleanup: ${LABEL} is still loaded in ${GUI} 30 s after agent-org stop instance`);
});

test("HEY-21: control: a stop instance that exits non-zero fails the run, with its output under the cleanup line", () => {
  const mac = fakeMac({ stopExit: 1 });
  assert.equal(runLaunchdCheck(mac.deps), 1);
  assert.equal(mac.said.at(-1), "launchd-macos: failed: cleanup: agent-org stop instance exited 1");
  assert.ok(lineWith(mac.said, "launchctl disable failed")?.startsWith("    "));
});

test("HEY-21: the first failure is the verdict, and a later one does not replace it", () => {
  const mac = fakeMac({ startFails: { 1: 2 }, stopExit: 1 });
  assert.equal(runLaunchdCheck(mac.deps), 1);
  assert.equal(mac.said.at(-1), "launchd-macos: failed: run 1 of 3 (first registration): agent-org start instance exited 2");
  assert.ok(mac.said.some((line) => line.startsWith("launchd-macos: cleanup: agent-org stop instance exited 1")));
});

/** Runs `fn` with an empty scratch folder, and removes the folder after. */
function withScratch<T>(fn: (scratch: string) => T): T {
  const scratch = mkdtempSync(join(tmpdir(), "launchd-macos-entry-"));
  try {
    return fn(scratch);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

/** An environment whose PATH is the empty folder `scratch`, so `launchctl` is unreachable on every platform and the script never touches a real launchd. */
const withoutLaunchctl = (scratch: string) => ({ PATH: scratch, HOME: scratch, RUNNER_TEMP: scratch, GITHUB_ACTIONS: "true" });

/** The names under `scratch` that hold something: what the script made there. */
const madeUnder = (scratch: string) => readdirSync(scratch).filter((name) => readdirSync(join(scratch, name)).length > 0);

test("HEY-21: the script itself, run by plain node with no launchctl to find, fails naming the gui domain and runs no registration", () => withScratch((scratch) => {
  const script = fileURLToPath(new URL("../../.github/scripts/launchd-macos-check.ts", import.meta.url));
  const result = spawnSync(process.execPath, [script], { encoding: "utf8", env: withoutLaunchctl(scratch) });
  assert.equal(result.status, 1, result.stderr);
  assert.equal(result.stdout.trim().split("\n").length, 1, result.stdout);
  assert.match(result.stdout.trim(), /^launchd-macos: failed: user .* \(uid \d+\) has no gui domain gui\/\d+: .*; no registration was run$/);
  assert.deepEqual(madeUnder(scratch), [], "no host file, home or copy was made");
}));

test("HEY-21: the script refuses to run outside a GitHub Actions job, so it cannot replace a person's own instance service", () => withScratch((scratch) => {
  const script = fileURLToPath(new URL("../../.github/scripts/launchd-macos-check.ts", import.meta.url));
  const result = spawnSync(process.execPath, [script], { encoding: "utf8", env: { ...withoutLaunchctl(scratch), GITHUB_ACTIONS: "false" } });
  assert.equal(result.status, 1, result.stderr);
  assert.equal(result.stdout.trim(), NOT_A_RUNNER);
  assert.match(NOT_A_RUNNER, /no registration was run$/);
  assert.deepEqual(madeUnder(scratch), []);
}));
