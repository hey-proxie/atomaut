/**
 * Test support: the git calls of `git-repair.ts`, answered from a checkout's committed files held as plain data. `repair-git.e2e.test.ts` runs one list of cases
 * against this and git.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Git } from "./git-repair.ts";

/** What the stand-in git does beside reading: whether `fetch` and `fsck` succeed, and each call it was given, as one line. */
export type MemoryRepairGit = { git: Git; failing: Set<"fetch" | "fsck" | "checkout">; calls: string[] };

/**
 * The stand-in over `checkouts`: each folder, and the files its `HEAD` holds. A folder it does not know is no checkout. A test adds to it as it makes one.
 * @param checkouts the committed files of each checkout, by folder
 */
export function memoryRepairGit(checkouts: Readonly<Record<string, Readonly<Record<string, string>>>>): MemoryRepairGit {
  const failing: MemoryRepairGit["failing"] = new Set();
  const calls: string[] = [];
  const git: Git = (cwd, args) => {
    calls.push(args.join(" "));
    const head = checkouts[cwd];
    return head === undefined || failing.has(args[0] as "fetch") ? { ok: false, out: `fatal: ${args.join(" ")}` } : answer({ cwd, head }, args);
  };
  return { git, failing, calls };
}

function answer({ cwd, head }: { cwd: string; head: Readonly<Record<string, string>> }, args: string[]): { ok: boolean; out: string } {
  const [command] = args;
  const last = args[args.length - 1]!;
  if (command === "ls-files") return { ok: true, out: Object.keys(head).map((path) => `${path}\0`).join("") };
  if (command === "cat-file") return size(head[last.slice("HEAD:".length)]);
  if (command === "checkout") return restore(cwd, { path: last, text: head[last] });
  if (command === "fetch" || command === "fsck") return { ok: true, out: "" };
  return { ok: false, out: `the stand-in git does not answer ${args.join(" ")}` };
}

const size = (text: string | undefined): { ok: boolean; out: string } => (text === undefined ? { ok: false, out: "fatal: Not a valid object name" } : { ok: true, out: `${Buffer.byteLength(text)}\n` });

function restore(cwd: string, { path, text }: { path: string; text: string | undefined }): { ok: boolean; out: string } {
  if (text === undefined) return { ok: false, out: `error: pathspec '${path}' did not match any file(s) known to git` };
  writeFileSync(join(cwd, path), text);
  return { ok: true, out: "" };
}

/**
 * A checkout folder as a clone leaves it: each of `files` on disk, and an empty `.git/objects`.
 * @param folder the folder to lay
 * @param files the committed files, path to text
 */
export function layCheckout(folder: string, files: Readonly<Record<string, string>>): void {
  mkdirSync(join(folder, ".git", "objects"), { recursive: true });
  for (const [path, text] of Object.entries(files)) writeFileSync(join(folder, path), text);
}
