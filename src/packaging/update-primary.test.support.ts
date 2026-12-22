/**
 * Split out of `src/packaging/update-primary.test.ts` so the test file and its support stay within 500 lines (max-lines burndown).
 * Moved: Asked, SHA, STAMP, buildablePrimary, driveMove, driveUpdate, git, gitAnswering, inTempDir, primaryAndOrigin, primaryWithDist, tick.
 */
// @ts-check

import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { sandboxGitEnv } from "../lib/git-env.ts";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { updatePrimary } from "../update-primary.ts";

export /** Makes `root` a primary that builds: a `.git` directory and a root `package.json` declaring `scripts.build`. A checkout without one is moved and not built (HEY-224). */
const buildablePrimary = (root: string) => {
  mkdirSync(join(root, ".git"));
  writeFileSync(join(root, "package.json"), JSON.stringify({ scripts: { build: "true" } }));
};

export /** Drives `updatePrimary` with a scripted `run`, recording every argv. */
function driveUpdate(reply: (args: string[]) => string) {
  const calls: string[][] = [];
  const root = mkdtempSync(join(tmpdir(), "a11y-primary-main-"));
  try {
    buildablePrimary(root);
    updatePrimary(root, (args) => { calls.push(args); return reply(args); }, () => {});
  } finally { rmSync(root, { recursive: true, force: true }); }
  return calls;
}

export type Asked = { range: string[]; pathspec: string[] };

export /**
 * Drives `updatePrimary` across a MOVED head: HEAD reads `old111` before the checkout and `new222` after,
 * and the shared `main` is already at `new222`. The changed-paths helper answers `changedAnswer`. Records
 * every git argv, every question put to the helper and every npm argv, and returns what was thrown rather
 * than throwing it.
 */
function driveMove(changedAnswer: string[], npm: (args: string[]) => void = () => {}) {
  const git: string[][] = [];
  const asked: Asked[] = [];
  const npmCalls: string[][] = [];
  let headReads = 0;
  let thrown: unknown;
  const root = mkdtempSync(join(tmpdir(), "a11y-primary-lockfile-"));
  try {
    buildablePrimary(root);
    const run = (args: string[]) => {
      git.push(args);
      if (args[0] === "rev-parse" && args[1] === "HEAD") return headReads++ === 0 ? "old111\n" : "new222\n";
      return args[0] === "rev-parse" ? "new222\n" : "";
    };
    const changed = (range: string[], pathspec: string[]) => { asked.push({ range, pathspec }); return changedAnswer; };
    try {
      updatePrimary(root, run, (_cwd, args) => { npmCalls.push(args); npm(args); }, changed);
    } catch (error) {
      thrown = error;
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
  return { git, asked, npmCalls, thrown };
}

export const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd, env: sandboxGitEnv(), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

export /** An origin with `a.txt`, and a clone of it standing at `origin/main`. `advance()` lands a newer commit on origin and fetches it. */
function primaryAndOrigin() {
  const base = mkdtempSync(join(tmpdir(), "a11y-primary-drift-"));
  const origin = join(base, "origin");
  const primary = join(base, "primary");
  mkdirSync(origin);
  git(origin, "init", "-q", "-b", "main");
  writeFileSync(join(origin, "a.txt"), "one\n");
  git(origin, "add", "a.txt");
  git(origin, "commit", "-q", "-m", "first");
  git(base, "clone", "-q", origin, primary);
  const advance = () => {
    writeFileSync(join(origin, "a.txt"), `${readFileSync(join(origin, "a.txt"), "utf8")}more\n`);
    git(origin, "commit", "-q", "-am", "newer");
    git(primary, "fetch", "-q", "origin");
  };
  return { base, origin, primary, advance };
}

export /**
 * #3566 -- THE BUILD RAN ON EVERY TICK, WHETHER OR NOT THE PRIMARY MOVED.
 *
 * Measured 2026-10-06 on a scratch clone at an idle host: `pnpm run build` with nothing changed took 11.6 to
 * 12.4 s of wall and 27.6 to 29.9 s of CPU, run by the `work-tick` unit's `ExecStartPre` 30 times an hour.
 * The skip needs all three of: HEAD unmoved, the last SUCCESSFUL build was of this sha, its output still there.
 */
const SHA = "abc123";

export const STAMP = join(".git", "primary-build-stamp.json");

export /** A primary checkout holding one built package (`packages/cli/dist`), unless `dist: false`. */
function primaryWithDist({ dist = true } = {}) {
  const root = mkdtempSync(join(tmpdir(), "a11y-primary-skip-"));
  buildablePrimary(root);
  if (dist) {
    mkdirSync(join(root, "packages", "cli", "dist"), { recursive: true });
    writeFileSync(join(root, "packages", "cli", "dist", "index.js"), "x");
  }
  return root;
}

export /** One tick of `primary:update` at `root`, returning how many builds it ran and how many it was asked for. */
function tick(root: string, { before = SHA, failBuild = false } = {}) {
  let builds = 0;
  const attempt = () => {
    updatePrimary(root, gitAnswering(before), () => { builds += 1; if (failBuild) throw new Error("boom"); }, () => []);
  };
  if (failBuild) assert.throws(attempt, /primary moved, but `pnpm run build` failed/);
  else attempt();
  return builds;
}

export /** A `run` that answers `before` to the first `rev-parse HEAD` (the checkout before the move) and `SHA` to everything else. */
function gitAnswering(before: string) {
  let heads = 0;
  return (args: string[]) => (args[0] === "rev-parse" && args[1] === "HEAD" && heads++ === 0 ? `${before}\n` : `${SHA}\n`);
}

export /** Runs `body` with a fresh directory made from `prefix`, and removes it. */
function inTempDir(prefix: string, body: (dir: string) => void) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  try {
    body(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
