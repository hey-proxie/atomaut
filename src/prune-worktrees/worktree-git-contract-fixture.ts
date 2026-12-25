/**
 * TEST SUPPORT for the contract of `WorktreeGit`: the steps that arrange a repository, taken in a real one (`gitScene`) as the in-memory one takes them
 * (`memoryRepository`), and the run of one list of cases against both, so the stand-in cannot drift from git.
 */
import { realpathSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fixtureGit } from "../lib/git-fixture.ts";
import { temporaryDirectoryForFile } from "../lib/tmp-fixture.ts";
import { cliWorktreeGit } from "./worktree-git-cli.ts";
import { memoryRepository, type MemoryRepository } from "./worktree-git-memory.ts";
import { BASE_FILES, MAIN } from "./worktree-git-memory-state.ts";

/** The steps the contract's cases arrange a repository with. */
export type Scene = Pick<MemoryRepository, "root" | "git" | "addTree" | "write" | "commit" | "intentToAdd" | "stage" | "mergeIntoMain" | "cherryPickIntoMain" | "forgetMain" | "deleteRef">;

/**
 * Runs `cases` against a real repository and against the in-memory one. Each world is arranged once and shared by its cases, which run in order.
 *
 * @param arrange takes the steps in a new repository, and returns what the cases name
 * @param cases each case's name, and what it asserts of the repository and of what `arrange` returned
 */
export function contract<Facts>(arrange: (scene: Scene) => Facts, cases: [string, (scene: Scene, facts: Facts) => void][]): void {
  const worlds: [string, Scene][] = [["git", gitScene()], ["memory", memoryRepository(temporaryDirectoryForFile("prune-contract-memory-"))]];
  for (const [world, scene] of worlds) {
    const facts = arrange(scene);
    for (const [name, check] of cases) test(`${world}: ${name}`, () => check(scene, facts));
  }
}

function gitScene(): Scene {
  const root = realpathSync(temporaryDirectoryForFile("prune-contract-git-"));
  fixtureGit(root, "init", "--quiet", "-b", "main");
  for (const [file, content] of Object.entries(BASE_FILES)) writeFileSync(join(root, file), content);
  fixtureGit(root, "add", ...Object.keys(BASE_FILES));
  fixtureGit(root, "commit", "-q", "-m", "base");
  fixtureGit(root, "update-ref", MAIN, "HEAD");
  return { root, git: cliWorktreeGit(root), ...treeSteps(root), ...mainSteps(root) };
}

function treeSteps(root: string): Pick<Scene, "addTree" | "write" | "commit" | "intentToAdd" | "stage"> {
  return {
    addTree: (name, { branch = `agent/${name}`, at = MAIN } = {}) => {
      const path = join(root, name);
      fixtureGit(root, "worktree", "add", "--quiet", ...(branch === null ? ["--detach"] : ["-b", branch]), path, at);
      return path;
    },
    ...fileSteps(),
  };
}

function fileSteps(): Pick<Scene, "write" | "commit" | "intentToAdd" | "stage"> {
  return {
    write: (path, file, content) => write(join(path, file), content),
    commit: (path) => commitAll(path),
    intentToAdd: (path, file) => intentToAdd(path, file),
    stage: (path, file) => { fixtureGit(path, "add", file); },
  };
}

function intentToAdd(path: string, file: string): void {
  write(join(path, file), "not yet added\n");
  fixtureGit(path, "add", "-N", file);
}

function write(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

function commitAll(path: string): string {
  fixtureGit(path, "add", "-A");
  fixtureGit(path, "commit", "-q", "-m", "work");
  return fixtureGit(path, "rev-parse", "HEAD").trim();
}

function mainSteps(root: string): Pick<Scene, "mergeIntoMain" | "cherryPickIntoMain" | "forgetMain" | "deleteRef"> {
  const moved = () => {
    fixtureGit(root, "update-ref", MAIN, "HEAD");
    return fixtureGit(root, "rev-parse", "HEAD").trim();
  };
  return {
    mergeIntoMain: (commit) => { fixtureGit(root, "merge", "--no-ff", "--quiet", "-m", "merge", commit); return moved(); },
    cherryPickIntoMain: (commit) => { fixtureGit(root, "cherry-pick", commit); return moved(); },
    forgetMain: () => { fixtureGit(root, "update-ref", "-d", MAIN); },
    deleteRef: (ref) => { fixtureGit(root, "update-ref", "-d", ref); },
  };
}
