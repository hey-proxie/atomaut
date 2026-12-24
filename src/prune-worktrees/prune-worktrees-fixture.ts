/**
 * The fixtures of the `prune-worktrees` tests: one disposable base with a project declaration and host file, a primary checkout per case, and the git helpers that build trees in it.
 * The modules below resolve their project when they are imported, so the host is named before the `await import` lines, and only when the caller named none.
 * Every removal writes a line to a log, and a fixture must not write the host's log.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { copiedRepository } from "../lib/copied-repository-fixture.ts";

export const BASE = realpathSync(mkdtempSync(join(tmpdir(), "prune-commits-only-")));

/** The smallest declaration the tool's modules read at import: a project of nobody's, so nothing here is a11ign's (`prune-tmp-janitor.test.ts`'s). */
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
export const { pruneWorktrees, formatAppliedReport, formatDryRunReport, ACTIVITY_WINDOW_MS, SALVAGE_REF_PREFIX } = await import("../prune-worktrees.ts");
export const { stampWorktree } = await import("../worktree/worktree-owner.ts");
const { REMOVAL_LOG_ENV } = await import("../worktree/worktree-removal.ts");
export const { sandboxGitEnv } = await import("../lib/git-env.ts");

process.env[REMOVAL_LOG_ENV] = join(BASE, "worktree-removals");

export const PRUNE_CLI = fileURLToPath(new URL("../prune-worktrees.ts", import.meta.url));
export const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, env: sandboxGitEnv(), encoding: "utf8" });
export const NOBODY_CLAIMS = () => ({ refused: false as const });
export const OPEN = () => ({ closed: false as const, reason: "row is open, so the stamp is not stale (stub)" });
export const UNWRITABLE_LOG = () => { throw new Error("ENOSPC (simulated)"); };

/** Every fixture was built moments ago, so "past the ten-minute command window (#220)" is a `now` that far ahead, standing in for time passing. */
export const QUIET = () => Date.now() + ACTIVITY_WINDOW_MS + 60_000;
export const REMOVE_BY_REF = { removeByRef: true, claim: NOBODY_CLAIMS, rowsClosed: OPEN, pause: () => {} };

export type Primary = { root: string, tip: string };

/**
 * The same, with one commit `origin/main` lacks: tracked-clean, unmerged, on a branch that stays.
 * @param primary the primary checkout the tree is added to
 * @param name the tree's directory name, which also names its branch
 */
export function committedTree(primary: Primary, name: string) {
  const path = tree(primary, name);
  writeFileSync(join(path, "work.txt"), `real work in ${name}\n`);
  git(path, "add", "work.txt");
  git(path, "commit", "-q", "-m", "not on origin/main");
  return path;
}

/**
 * A tree on its own branch `agent/<name>`, cut from main's tip.
 * @param primary the primary checkout the tree is added to
 * @param name the tree's directory name, which also names its branch
 */
export function tree(primary: Primary, name: string) {
  const path = join(primary.root, name);
  git(primary.root, "worktree", "add", "--quiet", "-b", `agent/${name}`, path, primary.tip);
  return path;
}

export const salvageRefs = (primary: Primary) =>
  git(primary.root, "for-each-ref", "--format=%(refname) %(objectname)", SALVAGE_REF_PREFIX).split("\n").filter((line) => line !== "").map((line) => line.split(" "));
export const sha = (cwd: string, rev: string) => git(cwd, "rev-parse", "--verify", rev).trim();
/**
 * `git` as `pruneWorktrees` runs it, so a test can make exactly one command fail.
 * @param cmd the program to run
 * @param args its arguments
 * @param opts how it is run
 * @param opts.cwd the directory it runs in
 */
export const realRun = (cmd: string, args: string[], opts: { cwd: string }) => execFileSync(cmd, args, { ...opts, env: sandboxGitEnv(), encoding: "utf8" });

/**
 * A tree with a tracked edit and `count` intent-to-add entries (`git add -N`) under `pkg/`, which `git stash create` cannot carry.
 * @param primary the primary checkout the tree is added to
 * @param name the tree's directory name, which also names its branch
 * @param count how many intent-to-add entries the tree holds
 */
export function intentToAddTree(primary: Primary, name: string, count: number) {
  const path = tree(primary, name);
  writeFileSync(join(path, "app.txt"), "one\nan edit\n");
  const paths = Array.from({ length: count }, (_, i) => `pkg/ita-${i + 1}.txt`);
  mkdirSync(join(path, "pkg"));
  for (const p of paths) writeFileSync(join(path, p), "not yet added\n");
  git(path, "add", "-N", ...paths);
  return { path, paths };
}

/** A fresh primary checkout with one tree under `name`, whose app.txt holds `content`: the edit the salvage cases pin. */
export function editedTree(name: string, content: string) {
  const primary = buildPrimary();
  const path = tree(primary, name);
  writeFileSync(join(path, "app.txt"), content);
  return { primary, path };
}

/** A primary with `origin/main` at its one commit, a tracked file to edit, and the real `.gitignore`'s rules so a stamp does not read dirty. */
export const buildPrimary: () => Primary = copiedRepository("prune-commits-only-primary-", (root) => {
  commitBaseIn(root);
  const tip = git(root, "rev-parse", "HEAD").trim();
  git(root, "update-ref", "refs/remotes/origin/main", tip);
  return { root, tip };
});

function commitBaseIn(root: string) {
  git(root, "init", "--quiet", "-b", "main");
  git(root, "config", "user.email", "t@example.invalid");
  git(root, "config", "user.name", "Fixture");
  writeFileSync(join(root, ".gitignore"), "node_modules\n.a11y-owner\n");
  writeFileSync(join(root, "app.txt"), "one\n");
  git(root, "add", ".gitignore", "app.txt");
  git(root, "commit", "-q", "-m", "base");
}

