/**
 * The fixtures of the `prune-worktrees` tests that start no program: a project declaration and host file, a primary checkout held in memory per case, and the steps that build trees in it.
 * The modules below resolve their project when they are imported, so the host is named before the `await import` lines, and only when the caller named none.
 * Every removal writes a line to a log, and a fixture must not write the host's log.
 */
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Primary } from "./prune-worktrees-fixture.types.ts";
import { memoryRepository } from "./worktree-git-memory.ts";

const base = mkdtempSync(join(tmpdir(), "prune-commits-only-"));
export const BASE = realpathSync(base);

/** The smallest declaration the tool's modules read at import: a project of nobody's, so nothing here is a11ign's (`prune-temporary-janitor.test.ts`'s). */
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

/** A host file naming that project, made here so no run of this file depends on the layout it sits in or on a variable the caller exported. */
const HOST = (() => {
  const project = join(BASE, "project");
  mkdirSync(join(project, ".agent-org"), { recursive: true });
  writeFileSync(join(project, ".agent-org", "project.json"), JSON.stringify(DECLARATION));
  const host = join(BASE, "host.json");
  writeFileSync(host, JSON.stringify({ schema: 1, primary: "p", projects: [{ id: "p", checkout: project }] }));
  return host;
})();
if (!process.env.ATOMAUT_HOST) process.env.ATOMAUT_HOST = HOST;
const prune = await import("../prune-worktrees-program.ts");
export const { formatAppliedReport, formatDryRunReport, ACTIVITY_WINDOW_MS, SALVAGE_REF_PREFIX } = prune;
export const { stampWorktree } = await import("../worktree/worktree-owner-program.ts");
const { REMOVAL_LOG_ENV } = await import("../worktree/worktree-removal.ts");

process.env[REMOVAL_LOG_ENV] = join(BASE, "worktree-removals");

export const NOBODY_CLAIMS = () => ({ refused: false as const });
export const OPEN = () => ({ closed: false as const, reason: "row is open, so the stamp is not stale (stub)" });
export const UNWRITABLE_LOG = () => { throw new Error("ENOSPC (simulated)"); };

/** Every fixture was built moments ago, so "past the ten-minute command window (#220)" is a `now` that far ahead, standing in for time passing. */
export const QUIET = () => Date.now() + ACTIVITY_WINDOW_MS + 60_000;
export const REMOVE_BY_REF = { removeByRef: true, claim: NOBODY_CLAIMS, rowsClosed: OPEN, pause: () => {} };


/**
 * The prune of `primary` with `dependencies`, asked of its stand-in.
 * @param primary the primary checkout to prune
 * @param dependencies the options the prune runs with
 */
export const pruneWorktrees = (primary: Primary, dependencies: NonNullable<Parameters<typeof prune.pruneWorktrees>[1]> = {}) =>
  prune.pruneWorktrees(primary.root, { git: primary.repo.git, ...dependencies });

/**
 * A tree with one commit `origin/main` lacks: tracked-clean, unmerged, on a branch that stays.
 * @param primary the primary checkout the tree is added to
 * @param name the tree's directory name, which also names its branch
 */
export function committedTree(primary: Primary, name: string) {
  const path = tree(primary, name);
  primary.repo.write(path, "work.txt", `real work in ${name}\n`);
  primary.repo.commit(path);
  return path;
}

/**
 * A tree on its own branch `agent/<name>`, cut from main's tip.
 * @param primary the primary checkout the tree is added to
 * @param name the tree's directory name, which also names its branch
 */
export function tree(primary: Primary, name: string) {
  return primary.repo.addTree(name, { branch: `agent/${name}` });
}

export const salvageRefs = (primary: Primary) => primary.repo.salvageRefs();
export const sha = (primary: Primary, refOrTree: string) => primary.repo.sha(refOrTree);

/**
 * A tree with a tracked edit and `count` intent-to-add entries (`git add -N`) under `pkg/`, which `git stash create` cannot carry.
 * @param primary the primary checkout the tree is added to
 * @param name the tree's directory name, which also names its branch
 * @param count how many intent-to-add entries the tree holds
 */
export function intentToAddTree(primary: Primary, name: string, count: number) {
  const path = tree(primary, name);
  primary.repo.write(path, "app.txt", "one\nan edit\n");
  const paths = Array.from({ length: count }, (_, i) => `pkg/ita-${i + 1}.txt`);
  for (const each of paths) primary.repo.intentToAdd(path, each);
  return { path, paths };
}

/** A fresh primary checkout with one tree under `name`, whose app.txt holds `content`: the edit the salvage cases pin. */
export function editedTree(name: string, content: string) {
  const primary = buildPrimary();
  const path = tree(primary, name);
  primary.repo.write(path, "app.txt", content);
  return { primary, path };
}

/** A primary with `origin/main` at its one commit, a tracked file to edit, and the real `.gitignore`'s rules so a stamp does not read dirty. */
export function buildPrimary(): Primary {
  const repository = memoryRepository();
  return { root: repository.root, tip: repository.sha("refs/remotes/origin/main"), repo: repository };
}
