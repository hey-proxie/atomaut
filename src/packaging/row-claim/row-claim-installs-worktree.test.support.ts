/** The fixtures the tests of `row-claim-installs-worktree.test.ts` share with the tests moved out of it. */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";

import type { ClaimTreeDependencies } from "../../row-claim.types.ts";
import { memoryClaimGit } from "../../row-claim/claim-git-memory.test.support.ts";
import { claimWithWorktree } from "../../row-claim/claim-writes/worktree-claim.ts";
import type { ClaimInScenario, Exec,RecordedCommand, RecorderOptions, RepositoryOptions } from "./row-claim-installs-worktree.types.ts";

export const ROW = 871;

export const SESSION = "worker-agent-org-871";

export const BRANCH = "agent/an-agent-org-worktree-is-provisioned-871";

export const memory = memoryClaimGit();

export const git = memory.git;

/**
 * Claims row 871 in `fx`'s checkout, the way the CLI does (`clone` + a relative worktree), with the claim and `npm` replaced by recorders.
 * The stamp is the claim's last act on the tree before the install, so a `node_modules` made there is one the tree had when the install looked.
 * @param fx the repository the claim is made in
 * @param options the fakes and settings of the claim
 * @param options.exec the command runner that stands in for the install and the probe
 * @param options.claimed whether the claim is made
 * @param options.order the list the steps are recorded into, in order
 * @param options.stamp what marks the tree before the install
 */
export function claimIn(fx: ReturnType<typeof repository>, { exec, claimed = true, order = [] as string[], stamp }: ClaimInScenario) {
  const claim = ((_n: number, _s: string, dependencies: ClaimTreeDependencies) => {
    order.push("claim");
    return claimed ? { claimed: true, statusMoved: true, seen: dependencies.worktree } : { claimed: false, reason: "lost the race" };
  }) as never;
  return claimWithWorktree(ROW, SESSION, { branch: BRANCH, worktree: "../wt-871", clone: fx.checkout, claim, stamp: stamp ?? (() => {}), exec,
    owner: () => null, run: memory.run(fx.checkout) });
}

export const PACKAGE_JSON = "{\"name\":\"probe\",\"version\":\"0.0.0\"}\n";

/** A checkout with an origin holding `main`, committing `pnpm-lock.yaml` only when `lockfile` is true. */
export function repository({ lockfile = true }: RepositoryOptions = {}) {
  const directory = mkdtempSync(resolve(tmpdir(), "row-claim-installs-"));
  const checkout = resolve(directory, "checkout");
  memory.clone(checkout, lockfile ? { "package.json": PACKAGE_JSON, "pnpm-lock.yaml": "lockfileVersion: '9.0'\n" } : { "package.json": PACKAGE_JSON });
  return { dir: directory, checkout, tree: resolve(directory, "wt-871") };
}

export function withRepository(options: Parameters<typeof repository>[0], check: (fx: ReturnType<typeof repository>) => void): void {
  const fx = repository(options);
  try {
    check(fx);
  } finally {
    rmSync(fx.dir, { recursive: true, force: true });
  }
}

/**
 * A fake `exec`: the install is the call whose argv names `install`, the probe is the one that runs `node --test`. A successful install makes
 * `node_modules/.bin/rstest` in the tree (as the real one does) unless `bin` is false; the probe's `node` is never really run.
 * @param calls the list each command run is recorded into
 * @param options the failure to raise on the install, whether the install leaves its binary, and the list each step is recorded into
 * @param options.order the list each step is recorded into, as `install` or `probe`
 * @param options.fail the error the install raises, if any
 * @param options.bin whether the install leaves `node_modules/.bin/rstest`
 */
export const recorder = (calls: RecordedCommand[], { order = [], fail, bin = true }: RecorderOptions = {}): Exec =>
  (command, arguments_, { cwd }) => {
    const isInstall = arguments_.includes("install");
    order.push(isInstall ? "install" : "probe");
    calls.push({ cmd: command, args: arguments_, cwd });
    if (isInstall && fail) throw fail;
    if (isInstall && bin) {
      mkdirSync(resolve(cwd, "node_modules", ".bin"), { recursive: true });
      writeFileSync(resolve(cwd, "node_modules", ".bin", "rstest"), "");
    }
    return "";
  };
