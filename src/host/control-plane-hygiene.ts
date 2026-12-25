#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: print every control-plane hygiene number fresh, measured by command, never typed once
/**
 * Read-only: it never deletes anything, and `runs/` is never touched by a script that does not answer to `orchestrator`.
 * The entry guard must compare with `pathToFileURL`: a string-concatenated `file://` URL does not percent-encode, so a path with a space never matches and `main` never runs.
 */
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, readFileSync, readdirSync, statfsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { refuseUnknownFlags } from "../lib/cli-flags.ts";
import { sandboxGitEnv as sandboxGitEnvironment } from "../lib/git-env.ts";
import type { WorkspacePackage } from "./control-plane-hygiene.types.ts";
import type { UserQuota } from "./control-plane-hygiene.types.ts";
import type { QuotaReading } from "./control-plane-hygiene.types.ts";
import type { Measured } from "./control-plane-hygiene.types.ts";
import type { DistributionTrap } from "./control-plane-hygiene.types.ts";
import type { MountOptionsRead, PackagesNamedIn, QuotaRead, QuotaVerdict, ReadQuota, UsedVerdict } from "./control-plane-hygiene.types.ts";

const REPO_ROOT = execFileSync("git", ["rev-parse", "--show-toplevel"],
  { encoding: "utf8", env: sandboxGitEnvironment() }).trim();

const TMP = "/tmp";
const KIB = 1024;
/** A user this far into its quota is CONSTRAINED before it is exhausted: a test that clones a worktree
 * needs tens of MB, and the next session's scratchpad needs more than that. */
const QUOTA_CONSTRAINED_AT = 0.9;
/**
 * No `quota`/`repquota` binary is installed on the host, so the quota is read the way those tools would: `quotactl_fd` (syscall 443, the same number on every architecture), asked
 * for Q_GETQUOTA (0x800007 << 8 | USRQUOTA) on an fd of the mount. It needs no privilege for one's own uid.
 * The struct opens with three u64s: hard limit and soft limit in 1 KiB blocks, then bytes in use.
 */
export const QUOTACTL_PY = [
  "import ctypes, json, os, struct, sys",
  "libc = ctypes.CDLL(None, use_errno=True)",
  "buf = ctypes.create_string_buffer(112)",
  "fd = os.open(sys.argv[1], os.O_RDONLY)",
  "if libc.syscall(443, fd, (0x800007 << 8) | 0, int(sys.argv[2]), buf) != 0:",
  "    print(json.dumps({'error': os.strerror(ctypes.get_errno())}))",
  "else:",
  "    hard, soft, used = struct.unpack_from('QQQ', buf.raw)",
  "    print(json.dumps({'hardKb': hard, 'softKb': soft, 'usedBytes': used}))",
].join("\n");

function main() {
  refuseUnknownFlags([], { entry: import.meta.url, command: "pnpm run hygiene:report" });

  const rows = hygieneRows(measureHygiene());
  printRows(rows);

  const refusal = undecidedRefusal(rows);
  if (refusal) {
    console.error(refusal);
    process.exit(1);
  }
  process.exit(0);
}

function measureHygiene(): Measured {
  const trees = worktrees(REPO_ROOT);
  const nmStates = trees.map((t) => linkState(join(t, "node_modules")));
  const venvStates = trees.map((t) => linkState(join(t, ".venv")));
  const nmRealBytes = trees.reduce((sum, t, i) => sum + (nmStates[i] === "real" ? du(join(t, "node_modules")) : 0), 0);
  const venvRealBytes = trees.reduce((sum, t, i) => sum + (venvStates[i] === "real" ? du(join(t, ".venv")) : 0), 0);
  const runsBytes = du(join(REPO_ROOT, "runs"));
  const diskFreeKb = diskFreeKbOf();
  const trap = distributionTrapReport(REPO_ROOT);
  return { trees, nmStates, venvStates, nmRealBytes, venvRealBytes, runsBytes, diskFreeKb, trap };
}

function diskFreeKbOf(): number {
  const diskFreeOut = execFileSync("df", ["-k", homedir()], { encoding: "utf8" }).trim().split("\n").pop() ?? "";
  return Number(diskFreeOut.trim().split(/\s+/, 4)[3]);
}

function hygieneRows(measured: Measured): Array<[string, string, string]> {
  return [worktreeRow(measured.trees), nodeModulesRealRow(measured), nodeModulesSymlinkRow(measured), nodeModulesMissingRow(measured),
    venvRealRow(measured), distributionRow(measured.trap), runsRow(measured.runsBytes), temporaryQuotaRow(), diskFreeRow(measured.diskFreeKb)];
}

function printRows(rows: Array<[string, string, string]>): void {
  const width = Math.max(...rows.map(([label]) => label.length));
  for (const [label, measured, rule] of rows) {
    console.log(`${label.padEnd(width)}  ${measured}`);
    console.log(`  ${rule}\n`);
  }
}

function worktreeRow(trees: string[]): [string, string, string] {
  return ["Worktrees registered", `${trees.length}`,
    "RULE: prune stale/fully-merged trees regularly; `git worktree remove` refuses a dirty tree by "
    + "design, which is the existing safety net. Manual practice today (dispatcher), no new command."];
}

function nodeModulesRealRow(measured: Measured): [string, string, string] {
  return ["node_modules — real (own install)", `${measured.nmStates.filter((s) => s === "real").length} of ${measured.trees.length}, ${humanMb(measured.nmRealBytes)}`,
    "DEFAULT since #57 (pnpm 3/6, #2300): a worktree gets its own with `pnpm install --frozen-lockfile` "
    + "(`corepack pnpm install --frozen-lockfile` where pnpm is not on PATH) -- hard-linked from one "
    + "content-addressed store, so an install costs seconds rather than a per-unit choice "
    + "between disk and staleness. The 2026-09-06 figure (25 trees at ~169 MB each, 3.4 GB) was taken when "
    + "an install was a full copy."];
}

function nodeModulesSymlinkRow(measured: Measured): [string, string, string] {
  return ["node_modules — symlinked to primary", `${measured.nmStates.filter((s) => s === "symlink").length} of ${measured.trees.length}`,
    "LEGACY, being retired: such a tree reads the PRIMARY's `dist` (#2181), and `pnpm install` refuses to "
    + "run through the link (`.pnpmfile.cjs`). `rm node_modules` (the link: no trailing slash, no -r) "
    + "then `pnpm install --frozen-lockfile`. Converting them is host housekeeping; this row only counts."];
}

function nodeModulesMissingRow(measured: Measured): [string, string, string] {
  return ["node_modules — missing (no install, no symlink)", `${measured.nmStates.filter((s) => s === "missing").length} of ${measured.trees.length}`,
    "EXPECTED for a worktree mid-setup (created but `pnpm install --frozen-lockfile` not yet run) or one "
    + "kept only for its git history. Not a defect on its own; becomes one only if a worktree is actually "
    + "being worked in this state, which this script cannot tell from the outside."];
}

function venvRealRow(measured: Measured): [string, string, string] {
  return [".venv — real (own copy)", `${measured.venvStates.filter((s) => s === "real").length} of ${measured.trees.length}, ${humanMb(measured.venvRealBytes)}`,
    "RULE: always symlink `.venv` to the primary's, never install a fresh one per worktree -- one real "
    + "copy (the primary's) is correct; any other is the accumulator to fix by hand if this count "
    + "ever exceeds 1."];
}

function distributionRow(trap: DistributionTrap): [string, string, string] {
  return ["Per-worktree `dist`, for packages another package imports by name",
    `${trap.exposed.length} of ${trap.importedByOthers} exposed (${trap.checked} packages checked)`,
    trap.protectedByRoot
      ? "VERIFIED, not assumed: the repo ROOT's own `prepare` script builds every package (#168) -- one "
        + "coordinated `tsc --build`, run automatically by `pnpm install` the identical way a per-package "
        + "`prepare` used to, but as ONE process instead of five racing each other. That guarantee is "
        + "global, so no individual package can be exposed while it holds."
      : `RULE VIOLATED — the root's own prepare no longer builds everything (#168's own guarantee is `
        + `broken): ${trap.exposed.map((p) => p.name).join(", ")} resolve into dist/ and are imported `
        + "by name elsewhere, with nothing left to build them at install time."];
}

function runsRow(runsBytes: number): [string, string, string] {
  return ["Local `runs/` copy", humanMb(runsBytes),
    "RULE (already the answer, restated so nobody re-derives it): KEEP — it is what lets this machine "
    + "read the corpus at all. Staleness, not size, is the risk; `pnpm run lab:inventory` reports how "
    + "stale a copy is. Never delete without `orchestrator` — it is a copy several tools read."];
}

function diskFreeRow(diskFreeKb: number): [string, string, string] {
  return ["Disk free", `${(diskFreeKb / (1024 * 1024)).toFixed(0)} GB`,
    "Informational only — not an accumulator, no rule needed at current scale."];
}

function humanMb(bytes: number) {
  return `${(bytes / (1024 * 1024)).toFixed(0)} MB`;
}

/** The `/tmp` quota row of the report. `read` is injectable so a test never touches the real host.
 * @returns
 */
export function temporaryQuotaRow(read: ReadQuota = readTemporaryQuota): [string, string, string] {
  const reading = read(TMP);
  const verdict = classifyTemporaryQuota(reading);
  const dfNote = reading.dfFreeBytes === null ? "" : `; df shows ${humanMb(reading.dfFreeBytes)} free`;
  return [`${TMP} user quota`, `${verdict.state} -- ${verdict.detail}${dfNote}`,
    "RULE: read the QUOTA, never `df` (#2220): at 80% and 3.1 GB free a 50 MB write was refused, and the "
    + "only symptom was unrelated test files that build git sandboxes under /tmp going red. EXHAUSTED or "
    + "CONSTRAINED means those reds are the host's, not the change's; clearing abandoned session scratchpads "
    + "under /tmp/claude-<uid> that no live session holds is a HOST act -- this report never deletes. NOT "
    + "MEASURABLE is not a pass: no quota and a fine quota are different answers."];
}

/**
 * What the host says about the quota on `path`, each part read separately so a part that could not be read is
 * `null` rather than a guess. The df figure is only the contrast, and the verdict never reads it. `exec` is injectable: a test that shells out to the real `/tmp` reports whatever
 * the host happens to be that minute.
 * @param path the directory whose mount is read
 * @param exec runs a host command, injectable for a test
 */
export function readTemporaryQuota(path: string = TMP, exec: typeof execFileSync = execFileSync): QuotaReading {
  const mount = mountOptionsOf(path, exec);
  if (mount.quotaError !== null) return { mountOptions: null, quota: null, quotaError: mount.quotaError, dfFreeBytes: null };
  const dfFreeBytes = dfFreeBytesOf(path);
  const { quota, quotaError } = quotaOf(path, exec);
  return { mountOptions: mount.mountOptions, quota, quotaError, dfFreeBytes };
}

function mountOptionsOf(path: string, exec: typeof execFileSync): MountOptionsRead {
  try {
    return { mountOptions: String(exec("findmnt", ["-no", "OPTIONS", "-T", path], { encoding: "utf8" })).trim(), quotaError: null };
  } catch (error) {
    return { mountOptions: null, quotaError: `findmnt failed: ${errorLine(error)}` };
  }
}

function dfFreeBytesOf(path: string): number | null {
  try {
    const fs = statfsSync(path);
    return fs.bavail * fs.bsize;
  } catch {
    return null;
  }
}

function quotaOf(path: string, exec: typeof execFileSync): QuotaRead {
  try {
    const output = exec("python3", ["-c", QUOTACTL_PY, path, String(process.getuid?.() ?? -1)], { encoding: "utf8" });
    return quotaFromOutput(String(output));
  } catch (error) {
    return { quota: null, quotaError: `python3 quotactl_fd failed: ${errorLine(error)}` };
  }
}

function quotaFromOutput(out: string): QuotaRead {
  const parsed = JSON.parse(out);
  return parsed.error ? { quota: null, quotaError: `quotactl_fd: ${parsed.error}` } : { quota: parsed, quotaError: null };
}

function errorLine(cause: unknown) {
  return String(Error.isError(cause) ? cause.message : cause).split("\n", 1)[0];
}

const notMeasurable = (why: string) => ({ state: ("NOT MEASURABLE" as const), detail: why });

/**
 * EXHAUSTED | CONSTRAINED | OK | NOT MEASURABLE, from the QUOTA alone. `dfFreeBytes` is deliberately never
 * consulted: a verdict that read it would reproduce the blindness this exists to fix. NOT MEASURABLE is not a
 * pass -- "no quota" and "quota fine" are different answers and only one of them is healthy.
 * It is a diagnostic for a host that has a quota, so a host without one reads NOT MEASURABLE.
 * @param reading the mount options, quota and df figure read for the path
 */
export function classifyTemporaryQuota(reading: QuotaReading): QuotaVerdict {
  if (reading.mountOptions === null) return notMeasurable(reading.quotaError ?? "the mount options could not be read");
  if (!reading.mountOptions.split(",").includes("usrquota")) return notMeasurable("the mount declares no usrquota");
  if (reading.quota === null) return notMeasurable(reading.quotaError ?? "the quota could not be read");
  const limits = [reading.quota.hardKb, reading.quota.softKb].filter((kb) => kb > 0);
  if (limits.length === 0) return notMeasurable("usrquota is on but no limit is set for this user");
  return usedVerdict(reading.quota, limits);
}

function usedVerdict(quota: UserQuota, limits: number[]): UsedVerdict {
  const limitBytes = Math.min(...limits) * KIB;
  const usedFraction = quota.usedBytes / limitBytes;
  const detail = `${humanMb(quota.usedBytes)} of ${humanMb(limitBytes)} used (${(usedFraction * 100).toFixed(0)}%)`;
  if (usedFraction >= 1) return { state: "EXHAUSTED", detail };
  return { state: usedFraction >= QUOTA_CONSTRAINED_AT ? "CONSTRAINED" : "OK", detail };
}

/**
 * The refusal MESSAGE, as a pure function of the rendered rows -- or `null` when every row has a real
 * decision. It names the undecided rows, so a reader does not have to re-scan the whole table above to find them.
 * @param rows the rendered rows: label, measurement and rule
 */
export function undecidedRefusal(rows: Array<[string, string, string]>): string | null {
  const undecided = rows.filter((row) => /we should clean|TODO|tidy/i.test(row[2]));
  if (undecided.length === 0) return null;
  return `REFUSING: ${undecided.length} row(s) have no recorded rule or decision, only an `
    + "intention -- that is a failed acceptance for this row by its own definition.\n"
    + `  ${undecided.map(([label]) => label).join(", ")}\n`
    + "Replace \"we should clean\"/\"TODO\"/\"tidy\" in the row(s) above with an actual rule: KEEP, DELETE, "
    + "or an explicit threshold -- the table's own job is to make that decision legible, not to defer it.";
}

/**
 * A package can only be exposed when the root's own prepare stops building every package: the guarantee is one global one, not one per package.
 * @param repositoryRoot the repository root whose packages are checked
 */
export function distributionTrapReport(repositoryRoot: string) {
  const packages = workspacePackages(repositoryRoot);
  const needed = packagesImportedByName(repositoryRoot, packages);
  const protectedByRoot = rootPrepareBuildsEverything(repositoryRoot);
  const exposed = protectedByRoot ? [] : packages.filter((p) => needed.has(p.name) && p.rootExportsDist);
  return { checked: packages.length, importedByOthers: needed.size, exposed, protectedByRoot };
}

/**
 * Every workspace package name, and whether its OWN root export actually resolves into `dist/` at all --
 * read from each package's own package.json under `packages/`, never hand-listed. The second field
 * matters: `nvda-worker`'s bare import resolves through `exports["."]` straight to `src/index.mjs`
 * (ADR 0031, no build step by design), so it needs no install-time build guarantee at all -- flagging it
 * on "resolves into dist/" alone was this check's own first false positive.
 * @param repositoryRoot the repository root whose `packages/` directory is read
 */
export function workspacePackages(repositoryRoot: string) {
  const directory = join(repositoryRoot, "packages");
  const directoriesWithPackageJson = readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(join(directory, entry.name, "package.json")));
  return directoriesWithPackageJson.map((entry) => {
    const packageJson = JSON.parse(readFileSync(join(directory, entry.name, "package.json"), "utf8"));
    const rootExport = packageJson.exports?.["."] ?? packageJson.main ?? "";
    const isRootExportsDistribution = /(^|\/)dist\//.test(typeof rootExport === "string" ? rootExport : JSON.stringify(rootExport));
    return { dir: entry.name, name: packageJson.name, rootExportsDist: isRootExportsDistribution };
  });
}

/** Does the REPO ROOT's own `prepare` script build every workspace package? #168: per-package
 * `prepare: tsc --build` scripts used to provide the "dist/ exists after a plain pnpm install" guarantee
 * this check verifies -- and they RACED against each other during `pnpm install`, because three packages
 * (`cli`, `judge`, `scorer`) all reference `evidence` in their own `tsconfig.json`, so npm firing all
 * five workspaces' `prepare` scripts at once could start multiple CONCURRENT `tsc --build` processes all
 * writing to `packages/evidence/dist/*` -- reproducing exactly `ci/ts`'s "wcag.d.ts is not a module"
 * symptom, a declaration file caught mid-write by a second process. The guarantee now comes from ONE
 * place instead: the root's own `prepare` (which npm also runs automatically on `pnpm install`, the
 * identical lifecycle hook, just at the top level rather than per-workspace) runs the SAME coordinated
 * `tsc --build` `pnpm run build` already uses everywhere else -- one process, so there is nothing left to
 * race with itself.
 * @param repositoryRoot the repository root whose own `package.json` is read
 */
export function rootPrepareBuildsEverything(repositoryRoot: string) {
  const packageJson = JSON.parse(readFileSync(join(repositoryRoot, "package.json"), "utf8"));
  const prepare = packageJson.scripts?.prepare ?? "";
  const build = packageJson.scripts?.build ?? "";
  return Boolean(build) && (prepare.includes("pnpm run build") || prepare.includes(build));
}

/**
 * Which packages are imported by their BARE root specifier (`from "@a11ign/name"`, no subpath)
 * from source elsewhere in the repo -- that is the shape CLAUDE.md's own dist-resolution incident was
 * about, because a bare specifier resolves through the package's `exports`/`main` field, which for a
 * TypeScript package points into `dist/`. A SUBPATH specifier -- shaped like `@a11ign/lab/src/x.mjs`
 * or `@a11ign/screenreader-worker/error-text` -- is deliberately excluded: this repo uses that shape specifically
 * to reach raw `.mjs` source with no build step at all (ADR 0031), so flagging it would be a false
 * positive -- checked against the real repo while building this, which is what found the false positives
 * a cruder "does the name appear" search produced first.
 * An exit of 1 from `git grep` means nothing matched, an empty result rather than an error.
 * @param repositoryRoot the repository root that is searched
 * @param packages the workspace packages whose bare names are searched for
 */
export function packagesImportedByName(repositoryRoot: string, packages: WorkspacePackage[]) {
  const bareQuoted = packages.map((p) => `from "${p.name}"`);
  const grepArguments = ["grep", "-l", "-F", ...bareQuoted.flatMap((pattern) => ["-e", pattern])];
  const rgOut = filesMatchingGrep(repositoryRoot, grepArguments);
  return packagesNamedIn({ repoRoot: repositoryRoot, packages, rgOut });
}

function filesMatchingGrep(repositoryRoot: string, grepArguments: string[]): string[] {
  try {
    return execFileSync("git", grepArguments, { cwd: repositoryRoot, encoding: "utf8", env: sandboxGitEnvironment() }).split("\n").filter(Boolean);
  } catch {
    return [];
  }
}

function packagesNamedIn({ repoRoot, packages, rgOut }: PackagesNamedIn): Set<string> {
  const needed: Set<string> = new Set();
  for (const packageJson of packages) {
    const pattern = `from "${packageJson.name}"`;
    if (rgOut.some((f) => !f.startsWith(`packages/${packageJson.dir}/`)
      && readFileSync(join(repoRoot, f), "utf8").includes(pattern))) {
      needed.add(packageJson.name);
    }
  }
  return needed;
}

/** real | symlink | missing, for a path that is meant to hold either a real directory or a symlink to
 * one -- `node_modules` and `.venv` are both this shape across this repo's worktrees.
 * @param path the path to classify
 */
export function linkState(path: string) {
  if (!existsSync(path)) return "missing";
  return lstatSync(path).isSymbolicLink() ? "symlink" : "real";
}

/** Every registered worktree, real path and branch -- `git worktree list --porcelain`, not a glob, so a
 * worktree living outside the usual sibling-directory convention is still counted.
 * @param repositoryRoot the repository whose worktrees are listed
 */
export function worktrees(repositoryRoot = REPO_ROOT) {
  const out = execFileSync("git", ["worktree", "list", "--porcelain"],
    { cwd: repositoryRoot, encoding: "utf8", env: sandboxGitEnvironment() });
  const paths: string[] = [];
  for (const line of out.split("\n")) {
    if (line.startsWith("worktree ")) paths.push(line.slice("worktree ".length));
  }
  return paths;
}

function du(path: string) {
  if (!existsSync(path)) return 0;
  return duKilobytes(path) * 1024;
}

function duKilobytes(path: string): number {
  try {
    const out = execFileSync("du", ["-sk", path], { encoding: "utf8" });
    return Number(out.split("\t", 1)[0]);
  } catch {
    return 0;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
