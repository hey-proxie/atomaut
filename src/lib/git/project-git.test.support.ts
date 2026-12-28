/**
 * Test support: what `git` says of a fixture project that is a plain directory, so the fixture is made a repository by nobody (`stand-in-programs.test.support.ts`).
 */
import { readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

import type { StandIn } from "../stand-ins/stand-in-programs.test.support.types.ts";

/** `ls-files` and `ls-tree <ref> --` over every file under `root`, as if each were committed; any other question is not answered. `root` is the fixture's directory. */
export const committedProject = (root: string): StandIn => ({ file, args }) => {
  if (file !== "git") return undefined;
  if (args.includes("ls-files")) return { stdout: listed(trackedUnder(root), args) };
  return args.includes("ls-tree") ? { stdout: listed(rootEntries(root), args) } : undefined;
};

const listed = (lines: string[], commandArguments: string[]): string => lines.map((line) => `${line}${commandArguments.includes("-z") ? "\0" : "\n"}`).join("");

const trackedUnder = (root: string): string[] =>
  readdirSync(root, { recursive: true, encoding: "utf8" }).filter((path) => statSync(join(root, path)).isFile()).map((path) => relative(root, join(root, path)));

const rootEntries = (root: string): string[] =>
  readdirSync(root).map((name) => `${statSync(join(root, name)).isDirectory() ? "040000 tree" : "100644 blob"} ${"0".repeat(40)}\t${name}`);
