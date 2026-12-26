// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- git is stood in for and pnpm is a function; nothing reaches the network or starts a program
/** Faults of the tool's checkout mover that no test caught: each would leave a server running a tree it cannot run. */
import "../packaging/host-units-project.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { dependencyDrift, installDependencies, updateTool } from "../update-tool-program.ts";

/** A git that answers the status, the tags and HEAD, and records what it was asked. */
function recordedGit() {
  const calls: string[][] = [];
  const run = (commandArguments: string[]): string => {
    calls.push(commandArguments);
    if (commandArguments[0] === "tag") return "v1.0.0\n";
    return commandArguments[0] === "rev-parse" ? "0123abc\n" : "";
  };
  return { run, calls };
}

test("a move that would delete a program an installed unit runs is held, and nothing is checked out", () => {
  const root = temporaryDirectory("update-tool-held-");
  mkdirSync(join(root, ".git"));
  const git = recordedGit();
  const said = updateTool(root, { run: git.run, lostByMove: () => [{ holder: "a11ign-work-tick.service", programs: ["src/work-tick.ts"] }] });
  assert.match(said, /^atomaut HELD at 0123abc, NOT moved to v1\.0\.0 \(host-install-pending\).*a11ign-work-tick\.service runs src\/work-tick\.ts/);
  assert.deepEqual(git.calls.filter((call) => call[0] === "checkout"), []);
});

test("a linked worktree is never detached: it is refused before anything is fetched", () => {
  const root = temporaryDirectory("update-tool-linked-");
  writeFileSync(join(root, ".git"), "gitdir: /elsewhere\n");
  const git = recordedGit();
  assert.throws(() => updateTool(root, { run: git.run }), /is not a primary checkout/);
  assert.deepEqual(git.calls, []);
});

/**
 * git for a release that declares `left-pad` at `^2.0.0`, over a checkout whose own tree declares none.
 * @param commandArguments git's arguments
 */
const declaresLeftPad = (commandArguments: string[]): string => {
  if (commandArguments[0] === "ls-tree") return "package.json\n";
  return commandArguments[0] === "show" && commandArguments[1]?.startsWith("refs/tags/") ? "{\"dependencies\":{\"left-pad\":\"^2.0.0\"}}" : "{}";
};

/**
 * An install whose fresh tree cannot be written after pnpm ran, so its `node_modules` cannot be renamed out of it; the tree is made writable again after.
 * @param root the tool's checkout
 */
function installThatCannotBeMovedIn(root: string): ReturnType<typeof installDependencies> {
  const fresh = `${root}-deps-v2.0.0`;
  const exec = () => { writeLeftPad(fresh, "2.0.0"); chmodSync(fresh, 0o555); };
  try {
    return installDependencies({ root, tag: "v2.0.0", run: declaresLeftPad, exec, pnpm: (commandArguments) => ({ command: "pnpm", args: commandArguments }) });
  } finally {
    chmodSync(fresh, 0o755);
  }
}

function writeLeftPad(folder: string, version: string): void {
  mkdirSync(join(folder, "node_modules", "left-pad"), { recursive: true });
  writeFileSync(join(folder, "node_modules", "left-pad", "package.json"), JSON.stringify({ version }));
}

test("a finished node_modules that cannot be moved in leaves the one that was there", () => {
  const root = join(temporaryDirectory("update-tool-swap-"), "tool");
  writeLeftPad(root, "1.0.0");
  assert.equal(installThatCannotBeMovedIn(root).state, "failed");
  const manifest = join(root, "node_modules", "left-pad", "package.json");
  assert.equal(JSON.parse(readFileSync(manifest, "utf8")).version, "1.0.0");
});

test("an installed dependency that cannot be read is not an absent one: the question throws", () => {
  const unreadable = (() => { throw Object.assign(new Error("EACCES: permission denied"), { code: "EACCES" }); }) as unknown as typeof readFileSync;
  assert.throws(() => dependencyDrift({ root: "/tool", tag: "v2.0.0", run: declaresLeftPad, read: unreadable }), /EACCES/);
});
