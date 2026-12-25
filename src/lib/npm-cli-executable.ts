/**
 * COPIED FROM `scripts/npm-cli-executable.ts` at cd4bdb7dc (#2658, child 3g of #69; ADR 0040, decision 4): the tool's own copy, so `agent-org` imports nothing outside its package.
 * The product keeps its original and the two can drift, with no cross-repository pin: `agent-org-outward-edges.test.ts` compares them.
 * CHANGED FROM THE ORIGINAL, 100 NAMED LINES: `pathDerivedCandidate`'s walk over `PATH`, now one chain that finds the executable instead of a loop; `pnpmCliInvocation` split into `parentPnpmInvocation` and `pathPnpmInvocation`; and its comments, which this repository's lint wants in blocks on declarations.
 * ==== end of copy header ====
 */
// @ts-check
import { existsSync, realpathSync } from "node:fs";
import { join, dirname, delimiter } from "node:path";

/**
 * Callers never spawn `npx`, `npm` or a `.cmd` file, and never through a shell: CVE-2024-27980 makes Node refuse to spawn a `.cmd` directly, so this returns the argv for npm's own CLI script under `process.execPath`.
 * A unit test pins this argv only; the consumer gate on a real `windows-2022` runner is what proves the spawn.
 * @param name `npx` or `npm`, the command to run
 * @param args the arguments `npx` or `npm` would receive
 */
export function npmCliInvocation(name: "npx" | "npm", args: string[]): { command: string; args: string[]; } {
  return { command: process.execPath, args: [resolveNpmCliScript(name), ...args] };
}

/**
 * The error names every candidate tried: a bare "not found" sends nobody anywhere, and a guard that explains nothing gets bypassed.
 * @param name `npx` or `npm`
 */
export function resolveNpmCliScript(name: "npx" | "npm"): string {
  const candidates = npmCliScriptCandidates(name);
  const found = candidates.find((path) => existsSync(path));
  if (!found) {
    throw new Error(`could not find npm's own ${cliScriptName(name)} beside this Node install -- tried:\n`
      + candidates.map((path) => `  ${path}`).join("\n"));
  }
  return found;
}

function cliScriptName(name: "npx" | "npm"): string {
  return name === "npx" ? "npx-cli.js" : "npm-cli.js";
}

/**
 * Windows and POSIX keep npm's `bin/` in different places beside `node`, so both layouts are tried, Windows first.
 * Exported so the unit test asserts the exact candidates without repeating the path join.
 * @param name `npx` or `npm`
 */
export function npmCliScriptCandidates(name: "npx" | "npm"): string[] {
  const script = cliScriptName(name);
  const nodeDir = dirname(process.execPath);
  const fixed = [
    join(nodeDir, "node_modules", "npm", "bin", script),
    join(nodeDir, "..", "lib", "node_modules", "npm", "bin", script),
  ];
  const fromPath = pathDerivedCandidate(name, script);
  return fromPath === null ? fixed : [...fixed, fromPath];
}

/**
 * Debian and Ubuntu package npm away from `node`, with `/usr/bin/npm` a symlink to the CLI script, so the PATH executable, symlinks resolved, is the script or sits beside it.
 * Tried last so the two fixed layouts keep their order.
 * @param name `npx` or `npm`
 * @param script the CLI script's file name
 */
function pathDerivedCandidate(name: "npx" | "npm", script: string): string | null {
  const executable = (process.env.PATH ?? "").split(delimiter)
    .filter((dir) => dir !== "").map((dir) => join(dir, name)).find((path) => existsSync(path));
  if (executable === undefined) return null;
  const real = realpathSync(executable);
  return real.endsWith(script) ? real : join(dirname(real), script);
}

/**
 * pnpm is not always on PATH: it may be reached through corepack, or through a shim that a CI runner puts there.
 * Each route ends in an argv that runs with no shell, so CVE-2024-27980 never applies.
 * @param args the arguments for pnpm
 */
export function pnpmCliInvocation(args: string[]): { command: string; args: string[]; } {
  const fromParent = parentPnpmInvocation(args);
  if (fromParent !== null) return fromParent;
  return pathPnpmInvocation(args);
}

/**
 * pnpm names its own script in `npm_execpath` when it started this process, so nothing is searched for and no other pnpm can be picked up by mistake.
 * @param args the arguments for pnpm
 */
function parentPnpmInvocation(args: string[]): { command: string; args: string[]; } | null {
  const fromParent = process.env.npm_execpath ?? "";
  if (/pnpm\.c?js$/.test(fromParent) && existsSync(fromParent)) {
    return { command: process.execPath, args: [fromParent, ...args] };
  }
  return null;
}

function pathPnpmInvocation(arguments_: string[]): { command: string; args: string[]; } {
  const shim = onPath("pnpm");
  if (shim !== null) return shimInvocation(shim, join("node_modules", "pnpm", "bin", "pnpm.cjs"), arguments_);
  const corepack = onPath("corepack");
  if (corepack !== null) {
    return shimInvocation(corepack, join("node_modules", "corepack", "dist", "corepack.js"), ["pnpm", ...arguments_]);
  }
  throw new Error("could not find pnpm: `npm_execpath` is not a pnpm script, and neither `pnpm` nor `corepack` "
    + "is on PATH. `packageManager` in the root package.json names the version -- `corepack enable` or "
    + "`pnpm/action-setup` provides it.");
}

function onPath(name: string): string | null {
  for (const dir of (process.env.PATH ?? "").split(delimiter)) {
    const found = dir === "" ? null : candidateOnPath({ dir, name });
    if (found !== null) return found;
  }
  return null;
}

/**
 * On Windows the shim is `name.cmd`, which `existsSync` finds only when the extension is named, so both spellings are tried.
 * @param given the directory and the command name
 * @param given.dir a directory from PATH
 * @param given.name the executable's name, such as `pnpm`
 */
function candidateOnPath({ dir, name }: { dir: string; name: string; }): string | null {
  for (const candidate of [join(dir, name), join(dir, `${name}.cmd`)]) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

/**
 * A `.cmd` shim is never spawned (CVE-2024-27980), so the package script it wraps runs under `process.execPath`, found beside the shim or beside `node`.
 * @param shim the `pnpm` or `corepack` executable found on PATH
 * @param script the wrapped script, relative to the shim's directory or to `node`'s
 * @param args the arguments for the script
 */
function shimInvocation(shim: string, script: string, args: string[]): { command: string; args: string[]; } {
  if (!shim.endsWith(".cmd")) return { command: shim, args };
  const found = [join(dirname(shim), script), join(dirname(process.execPath), script)].find((path) => existsSync(path));
  if (found === undefined) throw new Error(`${shim} is a .cmd shim and its script ${script} is not beside it or beside node`);
  return { command: process.execPath, args: [found, ...args] };
}
