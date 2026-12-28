/**
 * One clone's install, kept at its origin's lockfile (HEY-203).
 *
 * THE CLONE'S `node_modules` IS SHARED: reviewer trees link their packages from it and workers borrow it. Nothing moved a clone after it was made, so its install went stale
 * (`@a11ign/toolchain` 0.16.0 beside a lockfile that asks `^0.17.3`) and a worker's `check:changed` failed on tests that had nothing to do with its change.
 *
 * A REFRESH HAPPENS ONLY WHEN `origin/<base>`'s root lockfile differs from the one the last refresh installed, which `node_modules/.agent-org-clone-install.json` records by the lockfile's blob id.
 * A dot-file is not linked into review trees (`linkCloneEntries` skips them), and deleting the stamp costs one more install.
 *
 * IT NEVER DISCARDS WORK AND NEVER RACES ANOTHER MOVER. A clone whose tracked tree is dirty, or whose project declares a `beforeTick` (the work-tick's `primary:update` moves that one), is left alone and the line says why.
 * IT NEVER INSTALLS WHAT THE HOSTS' RULE REFUSES: the release-age check of `src/release-age/` runs first, and a held entry leaves the clone and the stamp as they were, so the next sweep tries again.
 * THE INSTALL IS NEVER CLEAN, for `update-primary.ts`'s reason: deleting `node_modules` pulls it from under every running tree.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { checkReleaseAge, excludeListOf, verdictLines } from "../../release-age/release-age.ts";
import type { Verdict } from "../../release-age/release-age.types.ts";
import { parseDefaultBranch } from "../worktree-ready/worktree.ts";
import type { Refresh, RefreshContext, RefreshDependencies, StampFields, StampLockfile, Target } from "./refresh.types.ts";

/** The stamp's path in `clone`: the blob of the lockfile installed, the commit it came from, and when. */
export const stampPath = (clone: string): string => join(clone, "node_modules", ".agent-org-clone-install.json");

/**
 * Refresh the clone of `repository` at `clone`, as far as it is allowed to and needs to be, over `dependencies`. A git or install failure is a `failed` refresh. The network and git errors before that, such as an unreachable origin, reject.
 * @param repository the repository's name, for the log
 * @param clone the clone's folder
 * @param dependencies the git, run, registry and clock seams
 * @returns what was done
 */
export async function refreshClone(repository: string, clone: string, dependencies: RefreshDependencies): Promise<Refresh> {
  const context = { repo: repository, clone, deps: dependencies };
  const ref = `origin/${parseDefaultBranch(await dependencies.git(clone, ["ls-remote", "--symref", "origin", "HEAD"]))}`;
  await dependencies.git(clone, ["fetch", "--quiet", "origin", ref.slice("origin/".length)]);
  const blob = await blobOf(context, ref);
  if (blob === null) return say("skipped", context, `${ref} has no root pnpm-lock.yaml`);
  const refused = await refusal(context, { ref, blob });
  return refused ?? install(context, { ref, blob });
}

/**
 * The blob id of `ref`'s root lockfile, or `null` when git cannot read it.
 * @param context the refresh's repository, clone and seams
 * @param ref the origin branch whose lockfile is read
 */
async function blobOf(context: RefreshContext, ref: string): Promise<string | null> {
  try {
    const out = await context.deps.git(context.clone, ["rev-parse", "--verify", "--quiet", `${ref}:pnpm-lock.yaml`]);
    return out.trim();
  } catch {
    return null;
  }
}

/**
 * Why the clone is not refreshed, or `null` when it is to be: the lockfile is current, a mover or work stands in the way, or a held entry does.
 * @param context the refresh's repository, clone and seams
 * @param target the lockfile at origin
 */
async function refusal(context: RefreshContext, target: Target): Promise<Refresh | null> {
  const stamp = await stampOf(context.clone);
  if (stamp?.lockfile === target.blob) return { kind: "current" };
  return (await standsAside(context, target)) ?? (await held(context, target));
}

/**
 * A skip when another mover declared for the clone, its tracked tree is dirty, or its HEAD holds commits origin lacks, naming why, or `null`.
 * @param context the refresh's repository, clone and seams
 * @param target the lockfile at origin; its `ref` is the origin branch
 */
async function standsAside(context: RefreshContext, target: Target): Promise<Refresh | null> {
  const declared = await context.deps.beforeTickOf(context.clone);
  if (declared !== null) return say("skipped", context, `a project whose checkout this is declares beforeTick \`${declared}\`, which moves it, and two movers must not race`);
  const status = await context.deps.git(context.clone, ["status", "--porcelain", "--untracked-files=no"]);
  const dirty = status.split("\n").filter((line) => line !== "").map((line) => line.slice(3));
  if (dirty.length > 0) return say("skipped", context, `the tracked tree is not clean (${dirty.join(", ")}), and the sweep never discards work`);
  return (await isOnlyOriginsCommits(context, target)) ? null : say("skipped", context, "HEAD holds commits origin does not, and detaching would leave them off any checked-out branch");
}

/**
 * Whether every commit of the clone's HEAD is already at origin, so that detaching at origin leaves none of them behind.
 * @param context the refresh's repository, clone and seams
 * @param target the lockfile at origin; its `ref` is the origin branch
 */
async function isOnlyOriginsCommits(context: RefreshContext, target: Target): Promise<boolean> {
  try {
    await context.deps.git(context.clone, ["merge-base", "--is-ancestor", "HEAD", target.ref]);
    return true;
  } catch {
    return false;
  }
}

/**
 * A hold when an entry the target lockfile adds to the installed one is inside the release-age window or the registry cannot say, or `null`.
 * @param context the refresh's repository, clone and seams
 * @param target the lockfile at origin; its `ref` is read, and so is its `pnpm-workspace.yaml`'s `minimumReleaseAgeExclude`, the list the frozen install applies (HEY-208)
 */
async function held(context: RefreshContext, target: Target): Promise<Refresh | null> {
  const { clone, deps } = context;
  const installed = await installedLockOf(deps, clone);
  const exclude = excludeListOf(await showOrNull(deps, clone, `${target.ref}:pnpm-workspace.yaml`));
  const verdict = await checkReleaseAge({ base: installed, head: await deps.git(clone, ["show", `${target.ref}:pnpm-lock.yaml`]), published: deps.published, now: deps.now(), exclude });
  return verdict.kind === "clear" ? null : say("held", context, `nothing is installed, and the next sweep tries again: ${reasonOf(verdict)}`);
}

/**
 * What the clone's installed lockfile says: its `node_modules` copy, else the one HEAD commits, else nothing.
 * @param dependencies the git seam
 * @param clone the clone's folder
 */
async function installedLockOf(dependencies: RefreshDependencies, clone: string): Promise<string> {
  try {
    return await readFile(join(clone, "node_modules", ".pnpm", "lock.yaml"), "utf8");
  } catch {
    return (await showOrNull(dependencies, clone, "HEAD:pnpm-lock.yaml")) ?? "";
  }
}

/**
 * What `git show` prints for `spec`, or `null` when git cannot show it.
 * @param dependencies the git seam
 * @param clone the clone's folder
 * @param spec the revision and path, as `git show` takes them
 */
async function showOrNull(dependencies: RefreshDependencies, clone: string, spec: string): Promise<string | null> {
  try {
    return await dependencies.git(clone, ["show", spec]);
  } catch {
    return null;
  }
}

/**
 * Why a verdict that is not clear holds the install: each held entry and when it passes, or that the registry could not be read.
 * @param verdict the release-age verdict
 */
function reasonOf(verdict: Verdict): string {
  if (verdict.kind === "unreadable") return verdictLines(verdict)[0];
  return verdict.held.map((entry) => `${entry.key} was published ${entry.published} and passes at ${entry.passesAt}`).join("; ");
}

/**
 * Detach the clone at the target, install frozen, and stamp it; a failed install is said and leaves no stamp.
 * @param context the refresh's repository, clone and seams
 * @param target the lockfile at origin: its `ref` to detach at and its `blob` to stamp
 */
async function install(context: RefreshContext, target: Target): Promise<Refresh> {
  const { clone, deps } = context;
  const commitOut = await deps.git(clone, ["rev-parse", target.ref]);
  const commit = commitOut.trim();
  await deps.git(clone, ["checkout", "--detach", "--quiet", target.ref]);
  const done = await deps.run(clone, deps.installArgv());
  if (done.status !== 0) return say("failed", context, `\`${deps.installArgv().join(" ")}\` exited ${done.status}: ${firstError(done.output)}; no stamp is written, so the next sweep retries`);
  await mkdir(dirname(stampPath(clone)), { recursive: true });
  const at = new Date(deps.now()).toISOString();
  await writeFile(stampPath(clone), `${JSON.stringify({ lockfile: target.blob, commit, at })}\n`);
  return say("refreshed", context, `${target.ref} at ${commit.slice(0, 9)}, lockfile ${target.blob.slice(0, 9)}`);
}

/**
 * The stamp of `clone`, or `null` when it is absent or not one.
 * @param clone the clone's folder
 * @returns the stamp's lockfile blob
 */
async function stampOf(clone: string): Promise<StampLockfile | null> {
  const stamp = await readStamp(clone);
  return typeof (stamp as StampFields | null)?.lockfile === "string" ? (stamp as StampLockfile) : null;
}

/**
 * What the stamp file of `clone` holds, parsed, or `null` when it is absent or not JSON.
 * @param clone the clone's folder
 */
async function readStamp(clone: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(stampPath(clone), "utf8"));
  } catch {
    return null;
  }
}

/** The first line of `output` that reads as an error, else its last line. */
function firstError(output: string): string {
  const lines = output.split("\n").map((line) => line.trim()).filter((line) => line !== "");
  return lines.find((line) => /err|fail/i.test(line)) ?? lines.at(-1) ?? "no output";
}

/**
 * The refresh `kind` for the log, with its line: `clone-install: <repo>: <kind>: <what>`.
 * @param kind what was done
 * @param context the refresh, of which the repository's name is read
 * @param what the reason, in words
 */
function say(kind: "refreshed" | "held" | "skipped" | "failed", context: Pick<RefreshContext, "repo">, what: string): Refresh {
  return { kind, line: `clone-install: ${context.repo}: ${kind}: ${what}` };
}
