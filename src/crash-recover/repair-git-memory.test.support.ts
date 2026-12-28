/**
 * Test support: the git calls of `git-repair.ts`, answered from a checkout's committed files held as plain data. `repair-git.e2e.test.ts` runs one list of cases
 * against this and git.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { present } from "../lib/present.ts";
import type { GitAnswer } from "./git-repair.types.ts";
import type { CheckoutHead, MemoryRepairGit, RestoreRequest } from "./repair-git-memory.types.ts";

/**
 * The stand-in over `checkouts`: each folder, and the files its `HEAD` holds. A folder it does not know is no checkout. A test adds to it as it makes one.
 * @param checkouts the committed files of each checkout, by folder
 */
export function memoryRepairGit(checkouts: Readonly<Record<string, Readonly<Record<string, string>>>>): MemoryRepairGit {
  const failing: MemoryRepairGit["failing"] = new Set();
  const calls: string[] = [];
  const git: MemoryRepairGit["git"] = (cwd, commandArguments) => {
    calls.push(commandArguments.join(" "));
    const head = checkouts[cwd];
    return head === undefined || failing.has(commandArguments[0] as "fetch") ? { ok: false, out: `fatal: ${commandArguments.join(" ")}` } : answer({ cwd, head }, commandArguments);
  };
  return { git, failing, calls };
}

function answer({ cwd, head }: CheckoutHead, commandArguments: string[]): GitAnswer {
  const [command] = commandArguments;
  if (command === "ls-files") return { ok: true, out: Object.keys(head).map((path) => `${path}\0`).join("") };
  if (command === "cat-file") return size(head[present(commandArguments.at(-1), "the last argument of the command").slice("HEAD:".length)]);
  if (command === "checkout") return restore(cwd, { path: present(commandArguments.at(-1), "the last argument of the command"), text: head[present(commandArguments.at(-1), "the last argument of the command")] });
  if (command === "fetch" || command === "fsck") return { ok: true, out: "" };
  return { ok: false, out: `the stand-in git does not answer ${commandArguments.join(" ")}` };
}

const size = (text: string | undefined): GitAnswer => (text === undefined ? { ok: false, out: "fatal: Not a valid object name" } : { ok: true, out: `${Buffer.byteLength(text)}\n` });

function restore(cwd: string, { path, text }: RestoreRequest): GitAnswer {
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
