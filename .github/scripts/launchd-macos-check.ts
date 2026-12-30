/**
 * THE INSTANCE SERVICE REGISTERED THREE TIMES AGAINST REAL LAUNCHD (HEY-21, for A11-224). `src/install/service/service-launchd.test.ts` stubs `launchctl`, so nothing in the suite shows that launchd itself accepts a first
 * registration, a repeat with the same plist (`kickstart -k`) or a repeat with a changed plist (`bootout`, wait, `bootstrap`). This script runs the real `atomaut start instance` three times on a macOS
 * runner and reads launchd's own answer after each. `.github/workflows/launchd-macos.yml` runs it.
 *
 * Its logic is `runLaunchdCheck`, over seams (`CheckDependencies`), so `src/packaging/launchd-macos/launchd-macos-check.test.ts` drives it on Linux against a fake launchd. The entry at the bottom wires the real ones.
 *
 * THE STEPS, one `launchd-macos: ` line each:
 *   1. the user's gui domain exists (`launchctl print gui/<uid>`), else it fails, names the domain, and runs no registration;
 *   2. a clean start: the host file `{}` and the home are the check's own, and a label a previous run left is booted out;
 *   3. run 1 of 3, the first registration;  4. run 2 of 3, the same plist;  5. run 3 of 3, the same checkout copied elsewhere, so the plist's program path differs;
 *   6. cleanup, which always runs once step 1 passed: `atomaut stop instance`, then `launchctl print` no longer finds the label;
 *   7. the verdict, `launchd-macos: passed` (exit 0) or `launchd-macos: failed: <the first failure>` (exit 1), always the last line.
 *
 * Usage: node .github/scripts/launchd-macos-check.ts, in a GitHub Actions job only: it replaces and then stops the real instance service of the user it runs as, so it refuses when GITHUB_ACTIONS is not `true`.
 */

import { mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import type { CheckDependencies, RunResult } from "./launchd-macos-check/check-dependencies.types.ts";
import { realDependencies } from "./launchd-macos-check/real-dependencies.ts";
import { StepFailed } from "./launchd-macos-check/step-failed.ts";

/** The launchd label of the `instance` service (`launchdUnit` in `src/install/service.ts`). */
export const LABEL = "io.github.atomaut.instance";
export const SAY_PREFIX = "launchd-macos: ";
/** `launchctl bootout` exits with these when the label is not loaded (3: no such process, 113: could not find service). */
const NOT_LOADED = new Set([3, 113]);
/** `stopLaunchd` does not wait for the bootout, and launchd gives a job 20 s to exit: the label is read every 250 ms for 30 s. */
export const UNLOAD_POLLS = 120;
export const UNLOAD_POLL_MS = 250;
/** The check replaces and then disables the REAL instance service of the user it runs as, so it refuses to run anywhere but a hosted runner's job. */
export const NOT_A_RUNNER = `${SAY_PREFIX}failed: this check registers and then stops the instance service of the user running it, so it runs only in a GitHub Actions job (GITHUB_ACTIONS=true); no registration was run`;

export function main(): void {
  if (process.env.GITHUB_ACTIONS !== "true") {
    console.log(NOT_A_RUNNER);
    process.exit(1);
  }
  const root = realpathSync(join(dirname(fileURLToPath(import.meta.url)), "..", ".."));
  const tempDir = mkdtempSync(join(realpathSync(process.env.RUNNER_TEMP || tmpdir()), "launchd-macos-"));
  const code = runLaunchdCheck(realDependencies(root, tempDir));
  process.exit(code);
}

/**
 * Runs the three registrations and the cleanup.
 * @param deps What the check touches outside itself.
 * @returns the exit code: 0 when every step held, 1 otherwise
 */
export function runLaunchdCheck(deps: CheckDependencies): number {
  const check = new LaunchdCheck(deps);
  return check.run();
}

class LaunchdCheck {
  private readonly deps: CheckDependencies;
  private readonly gui: string;
  private readonly target: string;
  private readonly plistPath: string;
  private readonly hostFile: string;
  private readonly env: Readonly<Record<string, string>>;
  private failure: string | null = null;

  constructor(dependencies: CheckDependencies) {
    this.deps = dependencies;
    this.gui = `gui/${dependencies.uid}`;
    this.target = `${this.gui}/${LABEL}`;
    this.plistPath = join(dependencies.home, "Library", "LaunchAgents", `${LABEL}.plist`);
    const agentOrgHome = join(dependencies.tempDir, "agent-org-home");
    this.hostFile = join(agentOrgHome, "host.json");
    this.env = { ATOMAUT_HOST: this.hostFile, ATOMAUT_HOME: agentOrgHome };
  }

  run(): number {
    const domainFailure = this.guiFailure();
    if (domainFailure !== null) {
      this.failure = domainFailure;
      return this.verdict();
    }
    this.failure = this.registrationFailure();
    const stopFailure = this.cleanupFailure();
    this.failure ??= stopFailure;
    return this.verdict();
  }

  private guiFailure(): string | null {
    try {
      this.requireGuiDomain();
      return null;
    } catch (error) {
      return (error as Error).message;
    }
  }

  private registrationFailure(): string | null {
    try {
      this.registrations();
      return null;
    } catch (error) {
      return (error as Error).message;
    }
  }

  private registrations(): void {
    this.cleanStart();
    this.firstRegistration();
    this.samePlist();
    this.changedPlist();
  }

  private cleanupFailure(): string | null {
    try {
      this.cleanup();
      return null;
    } catch (error) {
      return (error as Error).message;
    }
  }

  private requireGuiDomain(): void {
    const printed = this.launchctl("print", this.gui);
    if (printed.status === 0) {
      this.say(`${this.gui} exists for user ${this.deps.user} (uid ${this.deps.uid})`);
      return;
    }
    const said = (printed.stderr || printed.stdout).trim().split("\n", 1)[0] || `launchctl exited ${printed.status}`;
    throw new StepFailed(`user ${this.deps.user} (uid ${this.deps.uid}) has no gui domain ${this.gui}: ${said}; no registration was run`);
  }

  private cleanStart(): void {
    this.deps.writeFile(this.hostFile, "{}\n");
    const booted = this.launchctl("bootout", this.target);
    if (booted.status !== 0 && !NOT_LOADED.has(booted.status)) {
      throw new StepFailed(`clean start: launchctl bootout ${this.target} exited ${booted.status}: ${(booted.stderr || booted.stdout).trim()}`);
    }
    if (!this.waitUnloaded()) throw new StepFailed(`clean start: ${LABEL} is still loaded in ${this.gui} after a bootout, so a first registration cannot be told from a repeat`);
    this.say(`clean start: ${LABEL} is not loaded in ${this.gui}; host file ${this.hostFile} is {}`);
  }

  private firstRegistration(): void {
    const what = "first registration";
    this.startInstance(1, what, this.deps.root);
    this.requireLoaded(1, what);
    this.say(`run 1 of 3 (${what}): atomaut start instance exited 0; ${LABEL} is loaded in ${this.gui}`);
  }

  private samePlist(): void {
    const what = "same plist";
    const before = this.deps.readFile(this.plistPath);
    if (before === null) throw new StepFailed(`run 2 of 3 (${what}): run 1 left no plist at ${this.plistPath}`);
    this.startInstance(2, what, this.deps.root);
    if (this.deps.readFile(this.plistPath) !== before) throw new StepFailed(`run 2 of 3 (${what}): the plist at ${this.plistPath} changed, so this was not a repeat with the same plist`);
    this.requireLoaded(2, what);
    this.say(`run 2 of 3 (${what}): atomaut start instance exited 0; the label is still loaded`);
  }

  private changedPlist(): void {
    const what = "changed plist";
    const moved = join(this.deps.tempDir, "agent-org-moved");
    const before = this.deps.readFile(this.plistPath);
    this.deps.copyTree(this.deps.root, moved);
    this.startInstance(3, what, moved);
    this.requireRewrittenPlist(moved, before, what);
    this.requireLoadedFromPlist(moved, what);
    this.say(`run 3 of 3 (${what}): atomaut start instance exited 0; the label is loaded from the new plist (${moved})`);
  }

  private requireRewrittenPlist(moved: string, before: string | null, what: string): void {
    const after = this.deps.readFile(this.plistPath);
    if (after === before || after === null || !after.includes(moved)) throw new StepFailed(`run 3 of 3 (${what}): the plist at ${this.plistPath} does not name the copy ${moved}, so the tool root did not change it`);
  }

  private requireLoadedFromPlist(moved: string, what: string): void {
    const printed = this.launchctl("print", this.target);
    if (printed.status !== 0) throw new StepFailed(`run 3 of 3 (${what}): atomaut start instance exited 0 but launchctl print does not find ${LABEL} in ${this.gui}`);
    if (!printed.stdout.includes(moved)) throw new StepFailed(`run 3 of 3 (${what}): ${LABEL} is loaded, but launchctl print does not name ${moved}, so it was not loaded from the new plist`);
  }

  /** Stops the instance service and waits for launchd to stop listing it. Runs whatever the registrations did. */
  private cleanup(): void {
    const stopped = this.agentOrg(this.deps.root, "stop", "instance");
    const gone = this.waitUnloaded();
    if (stopped.status === 0 && gone) {
      this.say(`cleanup: atomaut stop instance exited 0; launchctl print no longer finds ${LABEL}`);
      return;
    }
    this.say(`cleanup: atomaut stop instance exited ${stopped.status}; ${gone ? `launchctl print no longer finds ${LABEL}` : `launchctl print still finds ${LABEL}`}`);
    this.show(stopped);
    if (stopped.status !== 0) throw new StepFailed(`cleanup: atomaut stop instance exited ${stopped.status}`);
    throw new StepFailed(`cleanup: ${LABEL} is still loaded in ${this.gui} ${(UNLOAD_POLLS * UNLOAD_POLL_MS) / 1000} s after atomaut stop instance`);
  }

  /** Says the last line of the run. @returns the exit code */
  private verdict(): number {
    this.say(this.failure === null ? "passed" : `failed: ${this.failure}`);
    return this.failure === null ? 0 : 1;
  }

  /** Runs `atomaut start instance` from `root` for run `number`, which must exit 0.
   * @param number The number of the run, from 1 to 3.
   * @param what What the run is, in words.
   * @param root The checkout the instance is started from.
   */
  private startInstance(number: number, what: string, root: string): void {
    const started = this.agentOrg(root, "start", "instance");
    if (started.status === 0) return;
    this.say(`run ${number} of 3 (${what}): atomaut start instance exited ${started.status}`);
    this.show(started);
    throw new StepFailed(`run ${number} of 3 (${what}): atomaut start instance exited ${started.status}`);
  }

  private requireLoaded(number: number, what: string): void {
    if (!this.isLoaded()) throw new StepFailed(`run ${number} of 3 (${what}): atomaut start instance exited 0 but launchctl print does not find ${LABEL} in ${this.gui}`);
  }

  /** Waits for launchd to stop listing the label. @returns whether it is gone */
  private waitUnloaded(): boolean {
    for (let polls = 0; polls <= UNLOAD_POLLS; polls += 1) {
      if (!this.isLoaded()) return true;
      if (polls < UNLOAD_POLLS) this.deps.pause(UNLOAD_POLL_MS);
    }
    return false;
  }

  private isLoaded(): boolean {
    return this.launchctl("print", this.target).status === 0;
  }

  /** `atomaut <args>` from the checkout at `root`, with the check's own host and home.
   * @param root The checkout the command runs from.
   * @param args The arguments after `src/bin.ts`.
   */
  private agentOrg(root: string, ...args: string[]): RunResult {
    return this.deps.run(this.deps.node, [join(root, "src", "bin.ts"), ...args], this.env);
  }

  /**
   * Prints what a failing `atomaut` call said, under its step's line.
   * @param result The result of the call.
   */
  private show(result: RunResult): void {
    for (const line of `${result.stdout}\n${result.stderr}`.split("\n")) if (line.trim() !== "") this.deps.say(`    ${line}`);
  }

  private say(line: string): void {
    this.deps.say(`${SAY_PREFIX}${line}`);
  }

  private launchctl(...arguments_: string[]): RunResult {
    return this.deps.run("launchctl", arguments_);
  }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) main();
