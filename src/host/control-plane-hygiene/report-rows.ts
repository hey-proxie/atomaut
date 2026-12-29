/** The rows of the report: each accumulator's label, what was measured and the rule that decides it. */
import { humanMb } from "./disk-usage.ts";
import type { DistributionTrap } from "./distribution-trap.types.ts";
import type { Measured } from "./report-rows.types.ts";
import { temporaryQuotaRow } from "./temporary-quota.ts";

export function hygieneRows(measured: Measured): Array<[string, string, string]> {
  return [worktreeRow(measured.trees), nodeModulesRealRow(measured), nodeModulesSymlinkRow(measured), nodeModulesMissingRow(measured),
    venvRealRow(measured), distributionRow(measured.trap), runsRow(measured.runsBytes), temporaryQuotaRow(), diskFreeRow(measured.diskFreeKb)];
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
