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
import type { Git } from "../worktree-ready/index.types.ts";
import { parseDefaultBranch } from "../worktree-ready/worktree.ts";
import type { PublishedAt, Verdict } from "../../release-age/release-age.types.ts";

/** The stamp's path in `clone`: the blob of the lockfile installed, the commit it came from, and when. */
export const stampPath = (clone: string): string => join(clone, "node_modules", ".agent-org-clone-install.json");

/** What a refresh did, as one line for the log: `refreshed`, `held`, `skipped` or `failed`, and `current` (nothing to do, not logged). */
export type Refresh = Readonly<{ kind: "current" } | { kind: "refreshed" | "held" | "skipped" | "failed"; line: string }>;

/** The seams of a refresh: git in a checkout, a command run in one (its exit status and output), the registry, the clock, the `beforeTick` a project declares for a checkout, and the install command. */
export type RefreshDeps = Readonly<{
  git: Git;
  run: (cwd: string, argv: readonly string[]) => Promise<{ status: number | null; output: string }>;
  published: PublishedAt;
  now: () => number;
  beforeTickOf: (clone: string) => Promise<string | null> | string | null;
  installArgv: () => readonly string[];
}>;

/** What a refresh works on: the repository's name for the log, its clone, and the seams. */
type Ctx = Readonly<{ repo: string; clone: string; deps: RefreshDeps }>;

/** The lockfile at origin to install: its ref (`origin/main`) and its blob id. */
type Target = Readonly<{ ref: string; blob: string }>;

/**
 * Refresh the clone of `repo` at `clone`, as far as it is allowed to and needs to be, over `deps`. A git or install failure is a `failed` refresh. The network and git errors before that, such as an unreachable origin, reject.
 * @param repo the repository's name, for the log
 * @param clone the clone's folder
 * @param deps the git, run, registry and clock seams
 * @returns what was done
 */
export async function refreshClone(repo: string, clone: string, deps: RefreshDeps): Promise<Refresh> {
  const ctx = { repo, clone, deps };
  const ref = `origin/${parseDefaultBranch(await deps.git(clone, ["ls-remote", "--symref", "origin", "HEAD"]))}`;
  await deps.git(clone, ["fetch", "--quiet", "origin", ref.slice("origin/".length)]);
  const blob = await deps.git(clone, ["rev-parse", "--verify", "--quiet", `${ref}:pnpm-lock.yaml`]).then((out) => out.trim(), () => null);
  if (blob === null) return say("skipped", ctx, `${ref} has no root pnpm-lock.yaml`);
  const refused = await refusal(ctx, { ref, blob });
  return refused ?? install(ctx, { ref, blob });
}

/**
 * Why the clone is not refreshed, or `null` when it is to be: the lockfile is current, a mover or work stands in the way, or a held entry does.
 * @param ctx the refresh's repository, clone and seams
 * @param target the lockfile at origin
 */
async function refusal(ctx: Ctx, target: Target): Promise<Refresh | null> {
  if ((await stampOf(ctx.clone))?.lockfile === target.blob) return { kind: "current" };
  return (await standsAside(ctx, target)) ?? (await held(ctx, target));
}

/**
 * A skip when another mover declared for the clone, its tracked tree is dirty, or its HEAD holds commits origin lacks, naming why, or `null`.
 * @param ctx the refresh's repository, clone and seams
 * @param target the lockfile at origin; its `ref` is the origin branch
 */
async function standsAside(ctx: Ctx, target: Target): Promise<Refresh | null> {
  const declared = await ctx.deps.beforeTickOf(ctx.clone);
  if (declared !== null) return say("skipped", ctx, `a project whose checkout this is declares beforeTick \`${declared}\`, which moves it, and two movers must not race`);
  const dirty = (await ctx.deps.git(ctx.clone, ["status", "--porcelain", "--untracked-files=no"])).split("\n").filter((line) => line !== "").map((line) => line.slice(3));
  if (dirty.length > 0) return say("skipped", ctx, `the tracked tree is not clean (${dirty.join(", ")}), and the sweep never discards work`);
  return (await holdsOnlyOriginsCommits(ctx, target)) ? null : say("skipped", ctx, "HEAD holds commits origin does not, and detaching would leave them off any checked-out branch");
}

/**
 * Whether every commit of the clone's HEAD is already at origin, so that detaching at origin leaves none of them behind.
 * @param ctx the refresh's repository, clone and seams
 * @param target the lockfile at origin; its `ref` is the origin branch
 */
async function holdsOnlyOriginsCommits(ctx: Ctx, target: Target): Promise<boolean> {
  return ctx.deps.git(ctx.clone, ["merge-base", "--is-ancestor", "HEAD", target.ref]).then(() => true, () => false);
}

/**
 * A hold when an entry the target lockfile adds to the installed one is inside the release-age window or the registry cannot say, or `null`.
 * @param ctx the refresh's repository, clone and seams
 * @param target the lockfile at origin; its `ref` is read, and so is its `pnpm-workspace.yaml`'s `minimumReleaseAgeExclude`, the list the frozen install applies (HEY-208)
 */
async function held(ctx: Ctx, target: Target): Promise<Refresh | null> {
  const { clone, deps } = ctx;
  const installed = await readFile(join(clone, "node_modules", ".pnpm", "lock.yaml"), "utf8").catch(() => deps.git(clone, ["show", "HEAD:pnpm-lock.yaml"]).catch(() => ""));
  const exclude = excludeListOf(await deps.git(clone, ["show", `${target.ref}:pnpm-workspace.yaml`]).catch(() => null));
  const verdict = await checkReleaseAge({ base: installed, head: await deps.git(clone, ["show", `${target.ref}:pnpm-lock.yaml`]), published: deps.published, now: deps.now(), exclude });
  return verdict.kind === "clear" ? null : say("held", ctx, `nothing is installed, and the next sweep tries again: ${reasonOf(verdict)}`);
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
 * @param ctx the refresh's repository, clone and seams
 * @param target the lockfile at origin: its `ref` to detach at and its `blob` to stamp
 */
async function install(ctx: Ctx, target: Target): Promise<Refresh> {
  const { clone, deps } = ctx;
  const { ref, blob } = target;
  const commit = (await deps.git(clone, ["rev-parse", ref])).trim();
  await deps.git(clone, ["checkout", "--detach", "--quiet", ref]);
  const done = await deps.run(clone, deps.installArgv());
  if (done.status !== 0) return say("failed", ctx, `\`${deps.installArgv().join(" ")}\` exited ${done.status}: ${firstError(done.output)}; no stamp is written, so the next sweep retries`);
  await mkdir(dirname(stampPath(clone)), { recursive: true });
  await writeFile(stampPath(clone), `${JSON.stringify({ lockfile: blob, commit, at: new Date(deps.now()).toISOString() })}\n`);
  return say("refreshed", ctx, `${ref} at ${commit.slice(0, 9)}, lockfile ${blob.slice(0, 9)}`);
}

/**
 * The stamp of `clone`, or `null` when it is absent or not one.
 * @param clone the clone's folder
 * @returns the stamp's lockfile blob
 */
async function stampOf(clone: string): Promise<{ lockfile: string } | null> {
  const stamp: unknown = await readFile(stampPath(clone), "utf8").then((text) => JSON.parse(text), () => null);
  return typeof (stamp as { lockfile?: unknown } | null)?.lockfile === "string" ? (stamp as { lockfile: string }) : null;
}

/** The first line of `output` that reads as an error, else its last line. */
function firstError(output: string): string {
  const lines = output.split("\n").map((line) => line.trim()).filter((line) => line !== "");
  return lines.find((line) => /err|fail/i.test(line)) ?? lines.at(-1) ?? "no output";
}

/**
 * The refresh `kind` for the log, with its line: `clone-install: <repo>: <kind>: <what>`.
 * @param kind what was done
 * @param ctx the refresh, of which the repository's name is read
 * @param what the reason, in words
 */
function say(kind: "refreshed" | "held" | "skipped" | "failed", ctx: Pick<Ctx, "repo">, what: string): Refresh {
  return { kind, line: `clone-install: ${ctx.repo}: ${kind}: ${what}` };
}
