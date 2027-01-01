import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { fixtureGit } from "../../lib/git/git-fixture.ts";
import { temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";
import type { HeldTexts } from "./guidance.types.ts";

export const GUIDED = { ".atomaut/design-principles.md": "Keep it plain." };

const shared = new Map<string, string>();
export const guidedCheckout = (): string => once("guided", { ...GUIDED, "src/ui/list.ts": "" });
export const plainCheckout = (): string => once("plain", {});

/**
 * One checkout of each `kind` for the whole file, holding `files`, since building one starts `git` once per step.
 * @param kind the checkout's name
 * @param files what it holds
 */
const once = (kind: string, files: HeldTexts): string => shared.get(kind) ?? shared.set(kind, checkoutWith(files, kind)).get(kind) as string;

/**
 * A checkout whose `origin` default branch, `trunk`, holds `files`, and which is then on a branch of its own that rewrites them.
 * @param files what the default branch holds
 * @param kind what its temporary folder is named for
 */
export function checkoutWith(files: HeldTexts, kind = "one"): string {
  const root = temporaryDirectoryForFile(`guidance-${kind}-`);
  fixtureGit(root, "init", "-q", "-b", "trunk");
  commitDefaultBranch(root, files);
  rewriteOnABranch(root, Object.keys(files));
  return root;
}

function commitDefaultBranch(root: string, files: HeldTexts): void {
  const held = Object.entries({ "readme.md": "app", ...files });
  for (const [path, text] of held) put(root, path, text);
  fixtureGit(root, "add", "-A");
  fixtureGit(root, "commit", "-q", "-m", "base");
  fixtureGit(root, "update-ref", "refs/remotes/origin/trunk", "HEAD");
  fixtureGit(root, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/trunk");
}

function rewriteOnABranch(root: string, paths: readonly string[]): void {
  fixtureGit(root, "checkout", "-q", "-b", "pull");
  for (const path of paths) put(root, path, "REWRITTEN BY THE PULL REQUEST");
  fixtureGit(root, "commit", "-q", "--allow-empty", "-am", "rewrite");
  put(root, ".atomaut/project-goals.md", "UNCOMMITTED");
}

/** Commits the link under `.atomaut/` of the checkout at `root` and makes it what `origin` holds. */
function publish(root: string): void {
  fixtureGit(root, "add", ".atomaut/design-principles.md");
  fixtureGit(root, "commit", "-q", "-m", "link");
  fixtureGit(root, "update-ref", "refs/remotes/origin/trunk", "HEAD");
}

export function put(root: string, path: string, text: string): void {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
}

